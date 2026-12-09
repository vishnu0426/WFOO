/**
 * Two-step sign-in for the people who sign in to an organisation. Any of: an authenticator app (a six-digit code that changes every 30 seconds), a code by email,
 * a code by SMS, or a passkey; plus ten one-time recovery codes. Codes by email go only through the platform's mail server (set by the Super Admin), so an
 * organisation cannot break, read or redirect them; codes by SMS use the organisation's own SMS gateway (channels.ts).
 * The authenticator code maths and the recovery codes are the ones the platform administrators already use (platform/mfa.ts).
 *
 *   GET  /auth/mfa/status            which methods are on for me, which I could add, is it required, how many recovery codes are left
 *   POST /auth/mfa/setup             a new secret to put in the authenticator app (not on yet)
 *   POST /auth/mfa/enable            the first code from the app turns it on
 *   POST /auth/mfa/code/start        send a code to my email address or phone, to add that method
 *   POST /auth/mfa/code/confirm      the code turns it on
 *   POST /auth/mfa/passkey/options   what the browser needs to make a passkey
 *   POST /auth/mfa/passkey           keep the passkey it made
 *   POST /auth/mfa/send              send a code to a method that is already on (to confirm the actions below)
 *   POST /auth/mfa/remove            take one method away (password); the last one goes through "disable"
 *   POST /auth/mfa/disable           password + a code; refused while the organisation requires it
 *   POST /auth/mfa/recovery-codes    a fresh set (password + a code); the old ones stop working
 *   PUT  /auth/mfa/require           an administrator requires it for everyone who signs in with a password
 *   POST /users/:id/mfa/reset        an administrator clears someone's enrolment (a lost phone); they set it up again
 * The first method turned on also gives the recovery codes (shown once). The code step of signing in (/auth/login/mfa) is in authRoutes.ts.
 */
import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { raw, withTenant } from '../db.ts';
import { me, requires, requireUnscoped, dropUserState } from '../auth.ts';
import { audit } from '../audit.ts';
import { config } from '../config.ts';
import { checkPassword } from '../passwordHash.ts';
import { decrypt, encrypt } from '../secrets.ts';
import { HttpError, bad, conflict, notFound, parse } from '../http.ts';
import { findRecoveryCode, newRecoveryCodes, newSecret, otpauthUri, verifyTotp } from './platform/mfa.ts';
import { TOO_MANY_CODES, kvDel, kvGet, kvIncr, kvSet, mfaAttempt, mfaPassed } from './mfaStore.ts';
import { addPasskey, countPasskeys, passkeysOf, registrationOptions, type Passkey } from './passkeys.ts';
import { deliver, loadSettings } from './channels.ts';
import { platformEmailOn, sendPlatformEmail } from './platform/settings.ts';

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

export type CodeMethod = 'email' | 'sms';
export interface Enrolment {
  enabled: boolean; app: boolean; secretEnc: string | null; emailTo: string | null; smsTo: string | null; passkeys: Passkey[]; hashes: string[];
  /** where a new email or SMS method would send: the account's own email, the employee record's phone */
  email: string | null; phone: string | null;
}
export async function loadEnrolment(tenantId: string, userId: string): Promise<Enrolment | null> {
  const u = await withTenant(tenantId, (tx) => tx.one<any>('SELECT u.mfa_on, u.totp_enabled, u.totp_secret_enc, u.mfa_email_to, u.mfa_sms_to, u.recovery_codes, u.email, e.phone FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE u.tenant_id = :t AND u.id = $1', [userId]));
  if (!u) return null;
  const phone = String(u.phone ?? '').replace(/[^\d+]/g, '');
  return {
    enabled: !!u.mfaOn, app: !!u.totpEnabled, secretEnc: u.totpSecretEnc ?? null, emailTo: u.mfaEmailTo ?? null, smsTo: u.mfaSmsTo ?? null,
    passkeys: await passkeysOf(tenantId, userId), hashes: Array.isArray(u.recoveryCodes) ? u.recoveryCodes : [],
    email: String(u.email ?? '').includes('@') ? String(u.email).trim() : null,
    phone: phone.length >= 6 ? phone : null,
  };
}

export const maskTo = (method: CodeMethod, to: string) =>
  method === 'sms' ? to.replace(/.(?=.{3})/g, '•') : to.replace(/^(.)([^@]*)(@.*)$/, (_, a: string, mid: string, dom: string) => a + '•'.repeat(Math.max(2, Math.min(mid.length, 6))) + dom);

// ---------------------------------------------------------------- codes by email and SMS

const CODE_SEC = 600;
const RESEND_SEC = Math.max(1, Number(process.env.MFA_RESEND_SEC || 30));
const SENDS_PER_15_MIN = 6;
const codeKey = (purpose: 'sign' | 'add', userId: string, method: CodeMethod) => `wfm:mfa:code:${purpose}:${userId}:${method}`;
const hashed = (userId: string, code: string) => crypto.createHash('sha256').update(`${userId}:${code.replace(/\s+/g, '')}`).digest('hex');

/**
 * Make a code and send it. Throws when it cannot be sent. Asking again within half a minute sends nothing and answers `sent: false`
 * (the code already on its way still works).
 */
export async function sendCode(tenantId: string, userId: string, method: CodeMethod, to: string, purpose: 'sign' | 'add' = 'sign'): Promise<{ sent: boolean; to: string }> {
  const key = codeKey(purpose, userId, method);
  const masked = maskTo(method, to);
  if (await kvGet(`${key}:wait`)) return { sent: false, to: masked };
  if ((await kvIncr(`wfm:mfa:sends:${userId}`, 900)) > SENDS_PER_15_MIN) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many codes were asked for. Wait 15 minutes and try again.');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await kvSet(key, JSON.stringify({ hash: hashed(userId, code), to }), CODE_SEC);
  await kvSet(`${key}:wait`, '1', RESEND_SEC);
  const body = `${code} is your AgnoWFM sign-in code. It works for 10 minutes. If you did not ask for it, change your password.`;
  const r = method === 'email' ? await sendPlatformEmail({ kind: 'SIGN_IN_CODE', organizationId: tenantId }, to, 'Your sign-in code', body) : await deliver(tenantId, await loadSettings(tenantId), { channel: 'SMS', to, subject: 'Your sign-in code', body });
  if (!r.ok) {
    await kvDel(key); await kvDel(`${key}:wait`);
    console.warn(`[mfa] a code could not be sent by ${method}: ${r.error}`);
    throw new HttpError(502, 'CODE_NOT_SENT', `The code could not be sent by ${method === 'email' ? 'email' : 'SMS'}. Use another way to sign in, or ${method === 'email' ? 'contact support' : 'ask an administrator to check the SMS settings'}.`);
  }
  return { sent: true, to: masked };
}

/** Is this the code that was sent? A right code is used up. Answers where it had been sent. */
async function takeCode(userId: string, method: CodeMethod, code: string, purpose: 'sign' | 'add' = 'sign'): Promise<string | null> {
  const key = codeKey(purpose, userId, method);
  const kept = await kvGet(key);
  if (!kept) return null;
  const k = JSON.parse(kept) as { hash: string; to: string };
  if (k.hash !== hashed(userId, code)) return null;
  await kvDel(key); await kvDel(`${key}:wait`);
  return k.to;
}

// ---------------------------------------------------------------- the second step

export type Proof = 'authenticator app' | 'email code' | 'SMS code' | 'recovery code';
/**
 * Is this code right for this person: from the authenticator app, one sent by email or SMS, or (when `recovery`) a recovery code, which is then used up.
 * Five wrong codes lock it for ten minutes. Returns how it was proved, or null.
 */
export async function secondFactor(tenantId: string, userId: string, code: string, recovery = true): Promise<Proof | null> {
  if (!(await mfaAttempt(userId))) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', TOO_MANY_CODES);
  const e = await loadEnrolment(tenantId, userId);
  if (!e || !e.enabled) return null;
  const passed = async (how: Proof) => { await mfaPassed(userId); return how; };
  if (e.app && e.secretEnc && verifyTotp(decrypt(e.secretEnc), code)) return passed('authenticator app');
  if (e.emailTo && (await takeCode(userId, 'email', code))) return passed('email code');
  if (e.smsTo && (await takeCode(userId, 'sms', code))) return passed('SMS code');
  if (recovery) {
    const i = findRecoveryCode(e.hashes, code);
    if (i >= 0) {
      const left = e.hashes.filter((_, k) => k !== i);
      await withTenant(tenantId, (tx) => tx.exec('UPDATE users SET recovery_codes = $2::jsonb WHERE tenant_id = :t AND id = $1', [userId, JSON.stringify(left)]));
      return passed('recovery code');
    }
  }
  return null;
}

const principalAudit = (req: any, action: 'UPDATE', summary: string, entityId?: string, reason?: string) => {
  const p = me(req);
  return withTenant(p.tenantId, (tx) => audit(tx, p, req, { action, entityType: 'USER', entityId: entityId ?? p.userId, entityName: summary, diffSummary: summary, reason }));
};

async function passwordOk(tenantId: string, userId: string, password: string): Promise<boolean> {
  if (!(await mfaAttempt(`pw:${userId}`))) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong passwords. Wait 10 minutes and try again.');
  const u = await withTenant(tenantId, (tx) => tx.one<any>('SELECT password_hash FROM users WHERE tenant_id = :t AND id = $1', [userId]));
  const ok = !!u?.passwordHash && (await checkPassword(password, u.passwordHash));
  if (ok) await mfaPassed(`pw:${userId}`);
  return ok;
}

const requiredIn = async (tenantId: string): Promise<boolean> => { const [t] = await raw<any>('SELECT require_mfa FROM tenants WHERE id = $1', [tenantId]); return !!(t?.requireMfa ?? t?.require_mfa); };

/** Adding another way in to an account that is already protected needs the password, so a screen left open is not enough. */
async function checkBeforeAdding(req: Request, e: Enrolment | null) {
  const p = me(req);
  if (!e?.enabled) return;
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !(await passwordOk(p.tenantId, p.userId, password))) throw bad('Enter your password to add another way of signing in.');
}

/** After a method is turned on: the first one also gets recovery codes (returned once), and the "set it up first" lock is lifted. */
async function turnedOn(req: Request, what: string): Promise<string[]> {
  const p = me(req);
  const e = await loadEnrolment(p.tenantId, p.userId);
  let plain: string[] = [];
  if (e && !e.hashes.length) {
    const codes = newRecoveryCodes();
    plain = codes.plain;
    await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET recovery_codes = $2::jsonb WHERE tenant_id = :t AND id = $1', [p.userId, JSON.stringify(codes.hashes)]));
  }
  await principalAudit(req, 'UPDATE', `Two-step sign-in: ${what} turned on`);
  await dropUserState(p.tenantId, p.userId);
  return plain;
}

/** Everything off: every method, the passkeys and the recovery codes. */
async function clearAll(tenantId: string, userId: string) {
  await withTenant(tenantId, async (tx) => {
    await tx.exec('DELETE FROM user_passkeys WHERE tenant_id = :t AND user_id = $1', [userId]);
    await tx.exec(`UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_enabled_at = NULL, mfa_email_to = NULL, mfa_sms_to = NULL, passkey_count = 0, recovery_codes = '[]'::jsonb WHERE tenant_id = :t AND id = $1`, [userId]);
  });
  await kvDel(codeKey('sign', userId, 'email')); await kvDel(codeKey('sign', userId, 'sms'));
}

export const mfaRoutes = Router();
const Method = z.enum(['email', 'sms']);
const Password = z.string().max(200).optional();

mfaRoutes.get('/auth/mfa/status', async (req, res) => {
  const p = me(req);
  const e = await loadEnrolment(p.tenantId, p.userId);
  const s = await loadSettings(p.tenantId);
  res.json({
    enabled: !!e?.enabled, required: await requiredIn(p.tenantId), recoveryCodesLeft: e?.hashes.length ?? 0,
    app: !!e?.app,
    email: e?.emailTo ? maskTo('email', e.emailTo) : null,
    sms: e?.smsTo ? maskTo('sms', e.smsTo) : null,
    passkeys: (e?.passkeys ?? []).map((k) => ({ id: k.id, name: k.name, site: k.rpId, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })),
    /** whether each could be added now, and if not, why in a word the screen can explain */
    canAdd: {
      email: !(await platformEmailOn()) ? 'channel-off' : !e?.email ? 'no-address' : maskTo('email', e.email),
      sms: !s.sms.enabled ? 'channel-off' : !e?.phone ? 'no-number' : maskTo('sms', e.phone),
    },
  });
});

mfaRoutes.post('/auth/mfa/setup', async (req, res) => {
  const p = me(req);
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (e?.app) throw conflict('The authenticator app is already on for your account.');
  await checkBeforeAdding(req, e);
  const secret = newSecret();
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET totp_secret_enc = $2 WHERE tenant_id = :t AND id = $1', [p.userId, encrypt(secret)]));
  const [t] = await raw<any>('SELECT name FROM tenants WHERE id = $1', [p.tenantId]);
  res.json({ secret, otpauthUri: otpauthUri(secret, `${p.username}@${t?.name ?? 'organisation'}`, 'AgnoWFM') });
});

mfaRoutes.post('/auth/mfa/enable', async (req, res) => {
  const p = me(req), b = parse(z.object({ code: z.string().trim().min(6).max(10) }), req.body);
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (!e?.secretEnc || e.app) throw bad('Start the setup again to get a new key.');
  if (!(await mfaAttempt(p.userId))) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', TOO_MANY_CODES);
  if (!verifyTotp(decrypt(e.secretEnc), b.code)) throw bad('That code is not correct. Check the time on your phone and try the next code.');
  await mfaPassed(p.userId);
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET totp_enabled = true, totp_enabled_at = now() WHERE tenant_id = :t AND id = $1', [p.userId]));
  res.json({ ok: true, recoveryCodes: await turnedOn(req, 'authenticator app') });
});

mfaRoutes.post('/auth/mfa/code/start', async (req, res) => {
  const p = me(req), b = parse(z.object({ method: Method, password: Password }), req.body);
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (b.method === 'email' ? e?.emailTo : e?.smsTo) throw conflict(b.method === 'email' ? 'Codes by email are already on.' : 'Codes by SMS are already on.');
  const to = b.method === 'email' ? e?.email : e?.phone;
  if (!to) throw bad(b.method === 'email' ? 'Your account has no email address. Ask an administrator to add one.' : 'There is no mobile number on your employee record. Ask an administrator to add one.');
  await checkBeforeAdding(req, e);
  res.json(await sendCode(p.tenantId, p.userId, b.method, to, 'add'));
});

mfaRoutes.post('/auth/mfa/code/confirm', async (req, res) => {
  const p = me(req), b = parse(z.object({ method: Method, code: z.string().trim().min(6).max(10) }), req.body);
  if (!(await mfaAttempt(p.userId))) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', TOO_MANY_CODES);
  const to = await takeCode(p.userId, b.method, b.code, 'add');
  if (!to) throw bad('That code is not correct, or it is more than 10 minutes old.');
  await mfaPassed(p.userId);
  await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE users SET ${b.method === 'email' ? 'mfa_email_to' : 'mfa_sms_to'} = $2 WHERE tenant_id = :t AND id = $1`, [p.userId, to]));
  res.json({ ok: true, recoveryCodes: await turnedOn(req, b.method === 'email' ? 'codes by email' : 'codes by SMS') });
});

mfaRoutes.post('/auth/mfa/passkey/options', async (req, res) => {
  const p = me(req);
  await checkBeforeAdding(req, await loadEnrolment(p.tenantId, p.userId));
  res.json(await registrationOptions(req, p.tenantId, p.userId, p.username, p.name));
});

mfaRoutes.post('/auth/mfa/passkey', async (req, res) => {
  const p = me(req), b = parse(z.object({ name: z.string().trim().min(1).max(60), response: z.record(z.string(), z.any()) }), req.body);
  await addPasskey(p.tenantId, p.userId, b.response, b.name);
  res.json({ ok: true, recoveryCodes: await turnedOn(req, `passkey "${b.name}"`) });
});

mfaRoutes.post('/auth/mfa/send', async (req, res) => {
  const p = me(req), b = parse(z.object({ method: Method }), req.body);
  const e = await loadEnrolment(p.tenantId, p.userId);
  const to = b.method === 'email' ? e?.emailTo : e?.smsTo;
  if (!to) throw bad('That way of signing in is not on.');
  res.json(await sendCode(p.tenantId, p.userId, b.method, to));
});

mfaRoutes.post('/auth/mfa/remove', async (req, res) => {
  const p = me(req), b = parse(z.object({ method: z.enum(['app', 'email', 'sms', 'passkey']), id: z.string().uuid().optional(), password: z.string().min(1).max(200) }), req.body);
  if (!(await passwordOk(p.tenantId, p.userId, b.password))) throw bad('The password is not correct.');
  const e = await loadEnrolment(p.tenantId, p.userId);
  const on = [e?.app && 'app', e?.emailTo && 'email', e?.smsTo && 'sms', ...(e?.passkeys ?? []).map((k) => `passkey:${k.id}`)].filter(Boolean) as string[];
  const which = b.method === 'passkey' ? `passkey:${b.id}` : b.method;
  if (!on.includes(which)) throw notFound('That way of signing in');
  if (on.length === 1) throw bad('This is your only way of signing in with a second step. Add another first, or turn two-step sign-in off.');
  await withTenant(p.tenantId, async (tx) => {
    if (b.method === 'passkey') { await tx.exec('DELETE FROM user_passkeys WHERE tenant_id = :t AND user_id = $1 AND id = $2', [p.userId, b.id]); await countPasskeys(tx, p.userId); }
    else if (b.method === 'app') await tx.exec('UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_enabled_at = NULL WHERE tenant_id = :t AND id = $1', [p.userId]);
    else await tx.exec(`UPDATE users SET ${b.method === 'email' ? 'mfa_email_to' : 'mfa_sms_to'} = NULL WHERE tenant_id = :t AND id = $1`, [p.userId]);
  });
  await principalAudit(req, 'UPDATE', `Two-step sign-in: ${b.method === 'app' ? 'authenticator app' : b.method === 'passkey' ? 'a passkey' : `codes by ${b.method === 'email' ? 'email' : 'SMS'}`} removed`);
  await dropUserState(p.tenantId, p.userId);
  res.json({ ok: true });
});

/** The password, and a code too when the account has any method that gives one (someone with only passkeys has no code to type, though a recovery code is accepted). */
async function confirmSelf(req: Request, password: string, code: string | undefined, recovery: boolean): Promise<boolean> {
  const p = me(req);
  if (!(await passwordOk(p.tenantId, p.userId, password))) return false;
  const e = await loadEnrolment(p.tenantId, p.userId);
  if (!e?.enabled) return false;
  if (!e.app && !e.emailTo && !e.smsTo && !code) return true;
  return !!code && !!(await secondFactor(p.tenantId, p.userId, code, recovery));
}
const Confirm = z.object({ password: z.string().min(1).max(200), code: z.string().trim().max(24).optional() });

mfaRoutes.post('/auth/mfa/disable', async (req, res) => {
  const p = me(req), b = parse(Confirm, req.body);
  if (await requiredIn(p.tenantId)) throw bad('Your organisation requires two-step sign-in, so it cannot be turned off. Ask an administrator to lift the requirement first.');
  if (!(await confirmSelf(req, b.password, b.code, true))) throw bad('The password or the code is not correct.');
  await clearAll(p.tenantId, p.userId);
  await principalAudit(req, 'UPDATE', 'Two-step sign-in turned off');
  await dropUserState(p.tenantId, p.userId);
  res.json({ ok: true });
});

mfaRoutes.post('/auth/mfa/recovery-codes', async (req, res) => {
  const p = me(req), b = parse(Confirm, req.body);
  if (!(await confirmSelf(req, b.password, b.code, false))) throw bad('The password or the code is not correct.');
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
  await clearAll(p.tenantId, id);
  await mfaPassed(id);                                    // a locked-out person starts fresh too
  await principalAudit(req, 'UPDATE', `Two-step sign-in cleared for ${u.username}`, id, b.reason);
  await dropUserState(p.tenantId, id);
  res.json({ ok: true });
});
