/**
 * Two-step sign-in for the people who sign in to an organisation: an authenticator app (a six-digit code that changes every 30 seconds) and ten one-time recovery codes.
 * The code maths and the recovery codes are the ones the platform administrators already use (platform/mfa.ts).
 *
 *   GET  /auth/mfa/status            is it on for me, is it required, how many recovery codes are left
 *   POST /auth/mfa/setup             a new secret to put in the authenticator app (not on yet)
 *   POST /auth/mfa/enable            the first code from the app turns it on and gives the recovery codes (shown once)
 *   POST /auth/mfa/disable           password + a code; refused while the organisation requires it
 *   POST /auth/mfa/recovery-codes    a fresh set (password + a code); the old ones stop working
 *   PUT  /auth/mfa/require           an administrator requires it for everyone who signs in with a password
 *   POST /users/:id/mfa/reset        an administrator clears someone's enrolment (a lost phone); they set it up again
 * The code step of signing in (/auth/login/mfa) is in authRoutes.ts, where the rest of sign-in is.
 */
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { raw, withTenant } from '../db.ts';
import { me, requires, requireUnscoped, dropUserState } from '../auth.ts';
import { audit } from '../audit.ts';
import { config } from '../config.ts';
import { checkPassword } from '../passwordHash.ts';
import { decrypt, encrypt } from '../secrets.ts';
import { HttpError, bad, conflict, notFound, parse } from '../http.ts';
import { findRecoveryCode, mfaFailed, mfaLocked, mfaPassed, newRecoveryCodes, newSecret, otpauthUri, verifyTotp } from './platform/mfa.ts';

/** A five-minute pass between the password step and the code step of signing in. It is good for nothing else. */
export function signUserMfaToken(userId: string, tenantId: string, workspace?: string): string {
  return jwt.sign({ purpose: 'mfa', tid: tenantId, ws: workspace ?? null }, config.jwtSecret, { subject: userId, audience: 'tenant-mfa', expiresIn: '5m' });
}
export function readUserMfaToken(token: string): { userId: string; tenantId: string; workspace?: string } {
  try {
    const d = jwt.verify(token, config.jwtSecret, { audience: 'tenant-mfa' }) as jwt.JwtPayload;
    if (d.purpose !== 'mfa' || !d.sub || !d.tid) throw new Error('bad');
    return { userId: String(d.sub), tenantId: String(d.tid), workspace: d.ws ? String(d.ws) : undefined };
  } catch { throw new HttpError(401, 'UNAUTHENTICATED', 'The sign-in step expired. Start again.'); }
}

export interface Enrolment { enabled: boolean; secretEnc: string | null; hashes: string[] }
export async function loadEnrolment(tenantId: string, userId: string): Promise<Enrolment | null> {
  const u = await withTenant(tenantId, (tx) => tx.one<any>('SELECT totp_enabled, totp_secret_enc, recovery_codes FROM users WHERE tenant_id = :t AND id = $1', [userId]));
  return u ? { enabled: !!u.totpEnabled, secretEnc: u.totpSecretEnc ?? null, hashes: Array.isArray(u.recoveryCodes) ? u.recoveryCodes : [] } : null;
}

/**
 * Is this code right for this person: an authenticator code, or (when `recovery`) one of the recovery codes, which is then used up. Too many wrong codes lock it for ten minutes.
 * Returns how it was proved, or null.
 */
export async function secondFactor(tenantId: string, userId: string, code: string, recovery = true): Promise<'authenticator app' | 'recovery code' | null> {
  if (mfaLocked(userId)) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Wait 10 minutes and try again.');
  const e = await loadEnrolment(tenantId, userId);
  if (!e || !e.enabled || !e.secretEnc) return null;
  if (verifyTotp(decrypt(e.secretEnc), code)) { mfaPassed(userId); return 'authenticator app'; }
  if (recovery) {
    const i = findRecoveryCode(e.hashes, code);
    if (i >= 0) {
      const left = e.hashes.filter((_, k) => k !== i);
      await withTenant(tenantId, (tx) => tx.exec('UPDATE users SET recovery_codes = $2::jsonb WHERE tenant_id = :t AND id = $1', [userId, JSON.stringify(left)]));
      mfaPassed(userId);
      return 'recovery code';
    }
  }
  mfaFailed(userId);
  return null;
}

const principalAudit = (req: any, action: 'UPDATE', summary: string, entityId?: string, reason?: string) => {
  const p = me(req);
  return withTenant(p.tenantId, (tx) => audit(tx, p, req, { action, entityType: 'USER', entityId: entityId ?? p.userId, entityName: summary, diffSummary: summary, reason }));
};

export const mfaRoutes = Router();

mfaRoutes.get('/auth/mfa/status', async (req, res) => {
  const p = me(req);
  const e = await loadEnrolment(p.tenantId, p.userId);
  const [t] = await raw<any>('SELECT require_mfa FROM tenants WHERE id = $1', [p.tenantId]);
  res.json({ enabled: !!e?.enabled, required: !!(t?.requireMfa ?? t?.require_mfa), recoveryCodesLeft: e?.hashes.length ?? 0 });
});

mfaRoutes.post('/auth/mfa/setup', async (req, res) => {
  const p = me(req);
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (e?.enabled) throw conflict('Two-step sign-in is already on for your account.');
  const secret = newSecret();
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET totp_secret_enc = $2 WHERE tenant_id = :t AND id = $1', [p.userId, encrypt(secret)]));
  const [t] = await raw<any>('SELECT name FROM tenants WHERE id = $1', [p.tenantId]);
  res.json({ secret, otpauthUri: otpauthUri(secret, `${p.username}@${t?.name ?? 'organisation'}`, 'AgnoWFM') });
});

mfaRoutes.post('/auth/mfa/enable', async (req, res) => {
  const p = me(req), b = parse(z.object({ code: z.string().trim().min(6).max(10) }), req.body);
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (!e?.secretEnc || e.enabled) throw bad('Start the setup again to get a new key.');
  if (mfaLocked(p.userId) || !verifyTotp(decrypt(e.secretEnc), b.code)) { mfaFailed(p.userId); throw bad('That code is not correct. Check the time on your phone and try the next code.'); }
  mfaPassed(p.userId);
  const codes = newRecoveryCodes();
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET totp_enabled = true, totp_enabled_at = now(), recovery_codes = $2::jsonb WHERE tenant_id = :t AND id = $1', [p.userId, JSON.stringify(codes.hashes)]));
  await principalAudit(req, 'UPDATE', 'Two-step sign-in turned on');
  await dropUserState(p.tenantId, p.userId);
  res.json({ ok: true, recoveryCodes: codes.plain });
});

async function passwordOk(tenantId: string, userId: string, password: string): Promise<boolean> {
  const u = await withTenant(tenantId, (tx) => tx.one<any>('SELECT password_hash FROM users WHERE tenant_id = :t AND id = $1', [userId]));
  return !!u?.passwordHash && (await checkPassword(password, u.passwordHash));
}

mfaRoutes.post('/auth/mfa/disable', async (req, res) => {
  const p = me(req), b = parse(z.object({ password: z.string().min(1), code: z.string().trim().min(6).max(24) }), req.body);
  const [t] = await raw<any>('SELECT require_mfa FROM tenants WHERE id = $1', [p.tenantId]);
  if (t?.requireMfa ?? t?.require_mfa) throw bad('Your organisation requires two-step sign-in, so it cannot be turned off. Ask an administrator to lift the requirement first.');
  if (!(await passwordOk(p.tenantId, p.userId, b.password)) || !(await secondFactor(p.tenantId, p.userId, b.code))) { throw bad('The password or the code is not correct.'); }
  await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_enabled_at = NULL, recovery_codes = '[]'::jsonb WHERE tenant_id = :t AND id = $1`, [p.userId]));
  await principalAudit(req, 'UPDATE', 'Two-step sign-in turned off');
  await dropUserState(p.tenantId, p.userId);
  res.json({ ok: true });
});

mfaRoutes.post('/auth/mfa/recovery-codes', async (req, res) => {
  const p = me(req), b = parse(z.object({ password: z.string().min(1), code: z.string().trim().min(6).max(24) }), req.body);
  if (!(await passwordOk(p.tenantId, p.userId, b.password)) || !(await secondFactor(p.tenantId, p.userId, b.code, false))) throw bad('The password or the code from your authenticator app is not correct.');
  const codes = newRecoveryCodes();
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET recovery_codes = $2::jsonb WHERE tenant_id = :t AND id = $1', [p.userId, JSON.stringify(codes.hashes)]));
  await principalAudit(req, 'UPDATE', 'New recovery codes made');
  res.json({ ok: true, recoveryCodes: codes.plain });
});

mfaRoutes.put('/auth/mfa/require', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), b = parse(z.object({ required: z.boolean(), reason: z.string().trim().min(3, 'Say why.').max(300) }), req.body);
  if (b.required) {
    // turning it on before the person doing so has set it up themselves would lock them out
    const e = await loadEnrolment(p.tenantId, p.userId);
    if (!e?.enabled) throw bad('Set up two-step sign-in on your own account first, then require it for everyone.');
  }
  await raw('UPDATE tenants SET require_mfa = $2 WHERE id = $1', [p.tenantId, b.required]);
  await principalAudit(req, 'UPDATE', b.required ? 'Two-step sign-in required for everyone' : 'Two-step sign-in no longer required', p.tenantId, b.reason);
  res.json({ ok: true });
});

mfaRoutes.post('/users/:id/mfa/reset', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), id = parse(z.string().uuid(), req.params.id), b = parse(z.object({ reason: z.string().trim().min(3, 'Say why.').max(300) }), req.body);
  if (id === p.userId) throw bad('Use "Turn off" on your own account, or ask another administrator.');
  const u = await withTenant(p.tenantId, (tx) => tx.one<any>('SELECT username FROM users WHERE tenant_id = :t AND id = $1', [id]));
  if (!u) throw notFound('User');
  await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_enabled_at = NULL, recovery_codes = '[]'::jsonb WHERE tenant_id = :t AND id = $1`, [id]));
  await principalAudit(req, 'UPDATE', `Two-step sign-in cleared for ${u.username}`, id, b.reason);
  await dropUserState(p.tenantId, id);
  res.json({ ok: true });
});
