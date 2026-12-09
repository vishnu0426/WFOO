import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { loadEnrolment, maskTo, readUserMfaToken, secondFactor, sendCode, signUserMfaToken } from './userMfa.ts';
import { assertionOptions, checkAssertion, siteOf } from './passkeys.ts';
import { effectiveFor } from './themeRoutes.ts';
import crypto from 'node:crypto';
import { checkPassword, hashPassword } from '../passwordHash.ts';
import { z } from 'zod';
import { withTenant, withWorkspace, raw, type Tx } from '../db.ts';
import { ALL_PERMISSIONS, DEFAULT_PERMISSIONS, ROLES, dropUserState, dropUserScope, requireUnscoped, me, permissionsFor, requires, revokeToken, signToken, getTenantEnabledModules, PERMISSION_TO_MODULE, type Principal, type Role } from '../auth.ts';
import { checkNewPassword } from '../passwordPolicy.ts';
import { config } from '../config.ts';
import { audit } from '../audit.ts';
import { HttpError, bad, notFound, parse } from '../http.ts';
import { dropCache, redis } from '../infra.ts';
import { discoveryOn, DISCOVERY_OFF_MSG, ORG_REQUIRED_MSG, ORG_UNKNOWN_MSG, validOrgCode } from './orgLogin.ts';
import { assertCapacity } from './licensing/service.ts';

export const publicAuth = Router();
export const authed = Router();

const DUMMY_HASH = '$2b$12$bDvbNw7qj/0du6DHal8lJumzGh/JvA/5XCy91sJfOuCVHATP9E73G';   // a cost-12 hash of nothing anyone knows: a sign-in for a name that does not exist still costs one comparison
const Login = z.object({ tenant: z.string().optional(), workspace: z.string().optional(), username: z.string().min(1), password: z.string().min(1), mfaCapable: z.boolean().optional() });   // mfaCapable: this app can ask for the two-step code

type WorkspaceMemberRow = {
  id: string; name: string; code: string; slug: string; description: string; timezone: string; currency: string;
  status: 'ACTIVE' | 'ARCHIVED'; isDefault: boolean; role: Role; employeeId: string | null; memberCount: number;
};

const workspaceDto = (w: WorkspaceMemberRow) => ({
  id: w.id, name: w.name, code: w.code, slug: w.slug, description: w.description, timezone: w.timezone, currency: w.currency,
  status: w.status, role: w.role, isDefault: w.isDefault, employeeId: w.employeeId, memberCount: w.memberCount,
});

async function workspacesFor(tenantId: string, userId: string): Promise<WorkspaceMemberRow[]> {
  return withTenant(tenantId, async (tx) => {
    const user = await tx.one<{ role: string }>('SELECT role FROM users WHERE tenant_id = :t AND id = $1', [userId]);
    const isOrgAdmin = user?.role === 'WFM_ADMIN';

    return tx.q<WorkspaceMemberRow>(
      `SELECT w.id, w.name, w.code, w.slug, w.description, w.timezone, w.currency, w.status,
              coalesce(m.is_default, false) AS is_default,
              coalesce(m.role, $2) AS role,
              m.employee_id AS employee_id,
              (SELECT count(*)::int FROM workspace_members x
               WHERE x.tenant_id = w.tenant_id AND x.workspace_id = w.id AND x.status = 'ACTIVE') AS member_count
       FROM workspaces w
       LEFT JOIN workspace_members m ON m.workspace_id = w.id AND m.tenant_id = w.tenant_id AND m.user_id = $1 AND m.status = 'ACTIVE'
       WHERE w.tenant_id = :t AND w.status = 'ACTIVE'
         AND ($3::boolean = true OR m.user_id IS NOT NULL)
       ORDER BY coalesce(m.is_default, false) DESC, w.is_default DESC, w.name`,
      [userId, user?.role || 'AGENT', isOrgAdmin]
    );
  });
}

function chooseWorkspace(list: WorkspaceMemberRow[], selector?: string): WorkspaceMemberRow {
  if (!list.length) throw new HttpError(403, 'NO_WORKSPACE', 'You do not have access to an active workspace in this organisation.');
  if (selector) {
    const s = selector.toLowerCase();
    const found = list.find((w) => w.id === selector || w.slug.toLowerCase() === s || w.code.toLowerCase() === s);
    if (!found) throw new HttpError(403, 'WORKSPACE_FORBIDDEN', 'You do not have access to that workspace.');
    return found;
  }
  return list.find((w) => w.isDefault) ?? list.find((w) => w.status === 'ACTIVE') ?? list[0];
}

/** The regions and sites a person is limited to, by name; `restricted` is false for someone who sees the whole organisation. */
export async function accessOf(tenantId: string, workspaceId: string, userId: string, inTx?: Tx) {
  const read = async (tx: Tx) => {
    const rows = await tx.q<{ scopeType: string; scopeId: string; name: string | null }>(
      `SELECT u.scope_type, u.scope_id, coalesce(s.name, r.name, o.name) AS name FROM user_scopes u LEFT JOIN sites s ON u.scope_type = 'SITE' AND s.id = u.scope_id LEFT JOIN regions r ON u.scope_type = 'REGION' AND r.id = u.scope_id LEFT JOIN org_groups o ON u.scope_type = 'ORG_GROUP' AND o.id = u.scope_id
       WHERE u.tenant_id = :t AND u.user_id = $1 ORDER BY name`, [userId]);
    return {
      restricted: rows.length > 0,
      regions: rows.filter((x) => x.scopeType === 'REGION').map((x) => ({ id: x.scopeId, name: x.name ?? 'Deleted region' })),
      sites: rows.filter((x) => x.scopeType === 'SITE').map((x) => ({ id: x.scopeId, name: x.name ?? 'Deleted site' })),
      orgGroups: rows.filter((x) => x.scopeType === 'ORG_GROUP').map((x) => ({ id: x.scopeId, name: x.name ?? 'Deleted group' })),
    };
  };
  return inTx ? read(inTx) : withWorkspace(tenantId, workspaceId, read);
}

async function sessionFor(tenantId: string, userId: string, workspaceId?: string) {
  const [tenant] = await raw<{ id: string; name: string; code: string; timezone: string; currency: string; fourEyes: boolean }>('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  const user = await withTenant(tenantId, (tx) => tx.one<any>('SELECT id, username, display_name, email, role, custom_role, employee_id, must_change_password, default_workspace_id FROM users WHERE tenant_id = :t AND id = $1', [userId]));
  if (!user) throw notFound('User');
  const list = await workspacesFor(tenantId, userId);
  const active = workspaceId ? list.find((w) => w.id === workspaceId) : chooseWorkspace(list);
  if (!active) throw new HttpError(403, 'WORKSPACE_FORBIDDEN', 'You do not have access to that workspace.');
  const role = active.role;
  const perms = [...(await permissionsFor(tenantId, user.customRole ?? role))].sort();
  const roleName = user.customRole ? (await withTenant(tenantId, (tx) => tx.one<{ name: string }>('SELECT name FROM custom_roles WHERE tenant_id = :t AND code = $1', [user.customRole])))?.name ?? null : null;
  const enabledModules = await getTenantEnabledModules(tenantId);
  const org = { id: tenant.id, name: tenant.name, code: tenant.code, timezone: tenant.timezone, currency: tenant.currency, fourEyes: tenant.fourEyes };
  const workspace = workspaceDto(active);
  return {
    user: {
      id: user.id, userName: user.displayName, username: user.username, email: user.email, role, roleName,
      tenantId, tenantName: tenant.name, employeeId: active.employeeId ?? user.employeeId,
      orgId: tenantId, orgName: tenant.name, workspaceId: active.id, workspaceName: active.name,
    },
    tenant: org,
    organization: org,
    workspace,
    workspaces: list.map(workspaceDto),
    permissions: perms,
    /** signed in with a temporary password: the app must ask for a new one before anything else */
    mustChangePassword: !!user.mustChangePassword,
    enabledModules,
    /** what they are limited to, when they are not allowed to see the whole organisation */
    access: await accessOf(tenantId, active.id, userId),
    /** two-step sign-in: on for this person, required by the organisation, and whether they must still set it up before anything else */
    mfa: await (async () => { const e = await loadEnrolment(tenantId, userId); const req = !!(tenant as any).requireMfa; const agent = (await withTenant(tenantId, (tx) => tx.one<any>('SELECT role FROM users WHERE tenant_id = :t AND id = $1', [userId])))?.role === 'AGENT'; return { enabled: !!e?.enabled, required: req, setupRequired: req && !e?.enabled && !agent }; })(),
  };
}

/** A person replaces their own password. Needs the current one, applies the password rules, clears the temporary flag and returns a fresh session. */
export async function changeOwnPassword(p: Principal, req: Request, currentPassword: string, newPassword: string) {
  const limitKey = `wfm:pwchange:${p.userId}`;
  if ((Number(await redis.get(limitKey).catch(() => 0)) || 0) >= 5) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Try again in 15 minutes.');
  const user = await withTenant(p.tenantId, (tx) => tx.one<any>('SELECT id, username, display_name, role, password_hash FROM users WHERE tenant_id = :t AND id = $1', [p.userId]));
  if (!user || !(await checkPassword(currentPassword, user.passwordHash))) {
    await redis.multi().incr(limitKey).expire(limitKey, 900).exec().catch(() => {});
    throw bad('Current password is incorrect.');
  }
  const problem = checkNewPassword(newPassword, { current: currentPassword, username: user.username });
  if (problem) throw bad(problem);
  await withTenant(p.tenantId, async (tx) => {
    await tx.exec('UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now() WHERE tenant_id = :t AND id = $1', [p.userId, await hashPassword(newPassword, 12)]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'USER', entityId: p.userId, entityName: user.username, diffSummary: p.mustChangePassword ? 'Replaced a temporary password' : 'Changed their own password' });
  });
  await redis.del(limitKey).catch(() => {});
  await dropUserState(p.tenantId, p.userId);
  if (p.mustChangePassword) await revokeToken(p);          // a temporary-password session ends here; the fresh token below replaces it. A voluntary change leaves the current session alone.
  const token = signToken({ userId: user.id, tenantId: p.tenantId, workspaceId: p.workspaceId, role: p.role, name: user.displayName, username: user.username });
  return { token, ...(await sessionFor(p.tenantId, user.id, p.workspaceId)) };
}


// ---------------------------------------------------------------- signing in without knowing the organisation code

/** A few lookups per address per quarter of an hour: enough for a person, too few for someone guessing codes or email addresses. */
async function allow(req: Request, what: string, max: number) {
  const key = `wfm:${what}:${req.ip}`;
  const n = Number(await redis.get(key).catch(() => 0)) || 0;
  if (n >= max) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many tries from this device. Wait a few minutes and try again.');
  await redis.multi().incr(key).expire(key, 900).exec().catch(() => {});
}

/** What the sign-in screen needs before anyone types: whether there is only one organisation (then no code is needed), and whether email lookup is on. */
publicAuth.get('/auth/login-options', async (req, res) => {
  await allow(req, 'login-options', 60);                 // anyone can ask, so it is limited like the other lookups
  const tenants = await raw<{ code: string; name: string }>('SELECT code, name FROM tenants ORDER BY name');
  // the organisation's name is only given out while lookups are switched on (LOGIN_DISCOVERY=false keeps it private; the sign-in screen then asks for the code)
  res.json({ singleOrganisation: tenants.length === 1 && discoveryOn() ? { code: tenants[0].code, name: tenants[0].name } : null, discovery: discoveryOn() });
});

/** Is this a real organisation code? Used when the code comes from a link, a web address or the last sign-in on the device. Says only its name. */
publicAuth.get('/auth/org/:code', async (req, res) => {
  await allow(req, 'org', 60);
  const code = String(req.params.code ?? '');
  const t = validOrgCode(code) ? (await raw<{ code: string; name: string }>('SELECT code, name FROM tenants WHERE lower(code) = lower($1)', [code.trim()]))[0] : undefined;
  if (!t) throw new HttpError(404, 'ORG_UNKNOWN', ORG_UNKNOWN_MSG);
  res.json({ code: t.code, name: t.name });
});

/** The organisation's appearance for the sign-in page (colour, font, product name, logo), so it looks like theirs before anyone signs in. 404 for an unknown code, like the lookup above. */
publicAuth.get('/auth/org/:code/theme', async (req, res) => {
  await allow(req, 'org', 60);
  const code = String(req.params.code ?? '');
  const t = validOrgCode(code) ? (await raw<{ id: string }>('SELECT id FROM tenants WHERE lower(code) = lower($1)', [code.trim()]))[0] : undefined;
  if (!t) throw new HttpError(404, 'ORG_UNKNOWN', ORG_UNKNOWN_MSG);
  const { effective, logo } = await effectiveFor(t.id);
  res.json({ brand: effective.brand, font: effective.font, productName: effective.productName, mode: effective.mode, textSize: effective.textSize, language: effective.language, logo });
});

/**
 * "Find my organisation": the person types their work email (or username) and gets the organisations that have an active account for it, to choose from.
 * It does reveal that an account exists to whoever asks, so it is rate limited and can be switched off with LOGIN_DISCOVERY=false.
 */
publicAuth.post('/auth/discover', async (req, res) => {
  if (!discoveryOn()) throw new HttpError(404, 'NOT_AVAILABLE', DISCOVERY_OFF_MSG);
  const b = parse(z.object({ identifier: z.string().trim().min(3).max(120) }), req.body);
  await allow(req, 'discover', 15);
  const id = b.identifier.toLowerCase(), normalized = id.replace(/[^a-z0-9._-]+/g, '');
  const found: { code: string; name: string }[] = [];
  for (const t of await raw<{ id: string; code: string; name: string }>('SELECT id, code, name FROM tenants ORDER BY name')) {
    const hit = await withTenant(t.id, (tx) => tx.one<{ id: string }>(`SELECT id FROM users WHERE tenant_id = :t AND status = 'ACTIVE' AND (lower(email) = $1 OR lower(username) = $1 OR lower(username) = $2) LIMIT 1`, [id, normalized]));
    if (hit) found.push({ code: t.code, name: t.name });
  }
  res.json({ organisations: found });
});

publicAuth.post('/auth/login', async (req, res) => {
  const b = parse(Login, req.body);
  // brute-force guard: 10 failures per client + username per 15 minutes
  const limitKey = `wfm:login:${req.ip}:${b.username.toLowerCase()}`;
  const tries = Number(await redis.get(limitKey).catch(() => 0)) || 0;
  if (tries >= 10) {
    const left = Math.max(1, Number(await redis.ttl(limitKey).catch(() => 900)) || 900);
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `Too many failed sign-ins. Try again in ${Math.ceil(left / 60)} minute${Math.ceil(left / 60) === 1 ? '' : 's'}.`, { retryAfterSec: left });
  }

  const tenants = await raw<{ id: string; code: string }>('SELECT id, code FROM tenants');
  const tenant = b.tenant ? tenants.find((t) => t.code.toLowerCase() === b.tenant!.toLowerCase()) : tenants.length === 1 ? tenants[0] : undefined;
  if (!tenant) throw b.tenant ? new HttpError(400, 'ORG_UNKNOWN', ORG_UNKNOWN_MSG) : new HttpError(400, 'ORG_REQUIRED', ORG_REQUIRED_MSG);

  // a username is derived from the employee number with anything outside a-z0-9._- stripped (see selfAdmin's /logins),
  // so "1002@agnoshin.com" (the employee number, easy to type by habit) and "1002agnoshin.com" (the real username)
  // look almost identical -- accept either, rather than let that trip someone up every time they sign in
  const normalized = b.username.toLowerCase().replace(/[^a-z0-9._-]+/g, '');
  let user = await withTenant(tenant.id, (tx) => tx.one<any>('SELECT * FROM users WHERE tenant_id = :t AND (lower(username) = lower($1) OR lower(username) = $2)', [b.username, normalized]));
  // a work email works as a username too, so the person who found their organisation by email can carry on with it; only when it names exactly one account
  if (!user && b.username.includes('@')) {
    const byEmail = await withTenant(tenant.id, (tx) => tx.q<any>('SELECT * FROM users WHERE tenant_id = :t AND lower(email) = lower($1) LIMIT 2', [b.username.trim()]));
    if (byEmail.length === 1) user = byEmail[0];
  }
  // an organisation can require single sign-on; the administrator keeps a password so a broken identity provider cannot lock everyone out
  const sso = await withTenant(tenant.id, (tx) => tx.one<{ enabled: boolean; passwordLogin: boolean }>('SELECT enabled, password_login FROM sso_providers WHERE tenant_id = :t'));
  if (sso?.enabled && !sso.passwordLogin && user && user.role !== 'WFM_ADMIN') throw new HttpError(403, 'SSO_REQUIRED', 'Your organisation uses single sign-on. Use the single sign-on button.');
  // always run one bcrypt comparison, so the time taken does not tell an outsider whether the username exists
  const compared = await checkPassword(b.password, user?.passwordHash ?? DUMMY_HASH);
  const ok = user && user.status === 'ACTIVE' && compared;
  if (!ok) {
    await redis.multi().incr(limitKey).expire(limitKey, 900).exec().catch(() => {});
    // failed attempts are evidence for security reviews: record them (and the lock-out) against the account when there is one
    if (user) await withTenant(tenant.id, (tx) => audit(tx, { userId: user.id, tenantId: tenant.id, workspaceId: user.defaultWorkspaceId ?? '', role: user.role, name: user.displayName, username: user.username, jti: '' }, req, { action: 'LOGIN_FAILED', entityType: 'USER', entityId: user.id, entityName: user.username, after: { reason: user.status !== 'ACTIVE' ? 'account disabled' : 'wrong password', attempt: tries + 1 } })).catch(() => {});
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }
  await redis.del(limitKey).catch(() => {});
  // an app with no screen for the code (the employee portal, the phone app) must not be sent a "code needed" answer it cannot act on
  if (user.mfaOn && !b.mfaCapable) throw new HttpError(400, 'MFA_NOT_SUPPORTED', 'This account uses two-step sign-in, which this app cannot ask for yet. Sign in with the administrator app, or ask an administrator to clear it.');
  if (user.mfaOn) { res.json({ mfaRequired: true, mfaToken: signUserMfaToken(user.id, tenant.id, b.workspace), ...(await secondStepFor(req, tenant.id, user.id)) }); return; }
  await finishLogin(req, res, tenant, user, b.workspace);
});

/** The rest of signing in, once the password (and the code, when two-step sign-in is on) is right: choose the workspace, record the sign-in, issue the token. */
async function finishLogin(req: Request, res: Response, tenant: { id: string }, user: any, workspaceSel: string | undefined, method = 'password') {
  const workspace = chooseWorkspace(await workspacesFor(tenant.id, user.id), workspaceSel);
  const role = workspace.role;
  await withWorkspace(tenant.id, workspace.id, async (tx) => {
    await tx.exec('UPDATE users SET last_login_at = now() WHERE tenant_id = :t AND id = $1', [user.id]);
    if (!user.defaultWorkspaceId) await tx.exec('UPDATE users SET default_workspace_id = $2 WHERE tenant_id = :t AND id = $1', [user.id, workspace.id]);
    await audit(tx, { userId: user.id, tenantId: tenant.id, workspaceId: workspace.id, role, name: user.displayName, username: user.username, jti: '' }, req, { action: 'LOGIN', entityType: 'USER', entityId: user.id, entityName: user.username });
  });
  const token = signToken({ userId: user.id, tenantId: tenant.id, workspaceId: workspace.id, role, name: user.displayName, username: user.username, mustChangePassword: !!user.mustChangePassword });
  res.json({ token, ...(await sessionFor(tenant.id, user.id, workspace.id)) });
  void method;
}

/**
 * Which ways this person can prove the second step from where they are. When the only way is a code that has to be sent, it is sent now, so an app that only knows how
 * to ask for a code still works. A recovery code is always accepted and is not listed.
 */
async function secondStepFor(req: Request, tenantId: string, userId: string) {
  const e = await loadEnrolment(tenantId, userId);
  const site = siteOf(req);
  const methods = [
    ...(site && e?.passkeys.some((k) => k.rpId === site.rpId) ? ['passkey' as const] : []),
    ...(e?.app ? ['app' as const] : []),
    ...(e?.emailTo ? ['email' as const] : []),
    ...(e?.smsTo ? ['sms' as const] : []),
  ];
  const hints = { ...(e?.emailTo ? { email: maskTo('email', e.emailTo) } : {}), ...(e?.smsTo ? { sms: maskTo('sms', e.smsTo) } : {}) };
  let sent: 'email' | 'sms' | null = null, sendError: string | null = null;
  const first = methods[0];
  if (e && (first === 'email' || first === 'sms')) {
    try { await sendCode(tenantId, userId, first, (first === 'email' ? e.emailTo : e.smsTo)!); sent = first; } catch (err: any) { sendError = err instanceof HttpError ? err.message : 'The code could not be sent.'; }
  }
  return { methods, hints, sent, sendError };
}

const Step = z.object({ mfaToken: z.string().min(10) });
/** The account behind a sign-in that is waiting for its second step. */
async function waitingUser(mfaToken: string) {
  const t = readUserMfaToken(mfaToken);
  const user = await withTenant(t.tenantId, (tx) => tx.one<any>('SELECT * FROM users WHERE tenant_id = :t AND id = $1', [t.userId]));
  if (!user || user.status !== 'ACTIVE' || !user.mfaOn) throw new HttpError(401, 'INVALID_CODE', 'That code is not correct.');
  return { t, user };
}

/** "Send me a code" by email or SMS, during sign-in. */
publicAuth.post('/auth/login/mfa/send', async (req, res) => {
  const b = parse(Step.extend({ method: z.enum(['email', 'sms']) }), req.body);
  const { t, user } = await waitingUser(b.mfaToken);
  const to: string | null = b.method === 'email' ? user.mfaEmailTo : user.mfaSmsTo;
  if (!to) throw bad('That way of signing in is not on.');
  res.json(await sendCode(t.tenantId, user.id, b.method, to));
});

publicAuth.post('/auth/login/mfa/passkey', async (req, res) => {
  const b = parse(Step, req.body);
  const { t, user } = await waitingUser(b.mfaToken);
  res.json(await assertionOptions(req, t.tenantId, user.id));
});

/** The second step: a code (authenticator app, email, SMS or a recovery code), or the browser's answer to a passkey request. */
publicAuth.post('/auth/login/mfa', async (req, res) => {
  const b = parse(Step.extend({ code: z.string().trim().min(6).max(24).optional(), passkey: z.record(z.string(), z.any()).optional() }), req.body);
  if (!b.code && !b.passkey) throw bad('Enter the code.');
  const { t, user } = await waitingUser(b.mfaToken);
  const how = b.passkey ? ((await checkAssertion(t.tenantId, user.id, b.passkey)) ? 'passkey' : null) : await secondFactor(t.tenantId, user.id, b.code!);
  if (!how) {
    await withTenant(t.tenantId, (tx) => audit(tx, { userId: user.id, tenantId: t.tenantId, workspaceId: user.defaultWorkspaceId ?? '', role: user.role, name: user.displayName, username: user.username, jti: '' }, req, { action: 'LOGIN_FAILED', entityType: 'USER', entityId: user.id, entityName: user.username, diffSummary: b.passkey ? 'passkey not accepted' : 'wrong two-step code' }));
    throw new HttpError(401, 'INVALID_CODE', b.passkey ? 'The passkey was not accepted. Try again or use another way.' : 'That code is not correct.');
  }
  await finishLogin(req, res, { id: t.tenantId }, user, t.workspace, how);
});

const CompleteEmergencyReset = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(8, 'Password must be at least 8 characters'),
});

// Lets the set-password page greet the person and refuse a dead link before they type anything.
publicAuth.post('/auth/emergency-reset/check', async (req, res) => {
  const b = parse(z.object({ token: z.string().min(10) }), req.body);
  const [row] = await raw<any>(
    `SELECT u.username, u.display_name, t.name AS tenant_name, t.code AS tenant_code, r.expires_at
     FROM wfm.emergency_password_resets r JOIN wfm.users u ON u.id = r.user_id JOIN wfm.tenants t ON t.id = r.tenant_id
     WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now()`,
    [crypto.createHash('sha256').update(b.token).digest('hex')]
  );
  if (!row) return res.json({ valid: false });
  res.json({ valid: true, username: row.username, name: row.displayName ?? row.display_name, organisation: row.tenantName ?? row.tenant_name, code: row.tenantCode ?? row.tenant_code, expiresAt: row.expiresAt ?? row.expires_at });
});

publicAuth.post('/auth/emergency-reset/complete', async (req, res) => {
  const b = parse(CompleteEmergencyReset, req.body);
  const tokenHash = crypto.createHash('sha256').update(b.token).digest('hex');
  const [resetRow] = await raw<any>(
    `SELECT * FROM wfm.emergency_password_resets 
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
    [tokenHash]
  );
  if (!resetRow) {
    throw bad('Invalid or expired emergency reset link');
  }

  const targetUserId = resetRow.userId ?? resetRow.user_id;
  const targetTenantId = resetRow.tenantId ?? resetRow.tenant_id;
  const [target] = await raw<any>('SELECT username FROM wfm.users WHERE id = $1 AND tenant_id = $2', [targetUserId, targetTenantId]);
  const problem = checkNewPassword(b.newPassword, { username: target?.username });
  if (problem) throw bad(problem);
  const hash = await hashPassword(b.newPassword, 12);
  await raw(
    `UPDATE wfm.users SET password_hash = $1, status = 'ACTIVE', must_change_password = false WHERE id = $2 AND tenant_id = $3`,
    [hash, targetUserId, targetTenantId]
  );
  await raw(
    `UPDATE wfm.emergency_password_resets SET used_at = now() WHERE id = $1`,
    [resetRow.id]
  );

  res.json({ ok: true, message: 'Password reset successfully. You may now sign in with your new password.' });
});

authed.get('/auth/me', async (req, res) => { const p = me(req); res.json(await sessionFor(p.tenantId, p.userId, p.workspaceId)); });
authed.post('/auth/logout', async (req, res) => { await revokeToken(me(req)); res.json({ ok: true }); });
authed.post('/auth/change-password', async (req, res) => {
  const b = parse(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(100) }), req.body);
  res.json(await changeOwnPassword(me(req), req, b.currentPassword, b.newPassword));
});

authed.post('/auth/switch-workspace', async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ workspaceId: z.string().uuid() }), req.body);
  const workspace = chooseWorkspace(await workspacesFor(p.tenantId, p.userId), b.workspaceId);
  const token = signToken({ userId: p.userId, tenantId: p.tenantId, workspaceId: workspace.id, role: workspace.role, name: p.name, username: p.username });
  await withWorkspace(p.tenantId, workspace.id, async (tx) => {
    await tx.exec('UPDATE users SET default_workspace_id = $2 WHERE tenant_id = :t AND id = $1', [p.userId, workspace.id]);
    await tx.exec('UPDATE workspace_members SET is_default = false WHERE tenant_id = :t AND user_id = $1', [p.userId]);
    await tx.exec(
      `INSERT INTO workspace_members (tenant_id, workspace_id, user_id, role, status, is_default)
       VALUES (:t, $2, $1, $3, 'ACTIVE', true)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET is_default = true, status = 'ACTIVE', updated_at = now()`,
      [p.userId, workspace.id, workspace.role]
    );
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SESSION', entityId: p.jti, entityName: 'Workspace switch', diffSummary: `Switched to ${workspace.name}` });
  });
  res.json({ token, ...(await sessionFor(p.tenantId, p.userId, workspace.id)) });
});

// ---------------------------------------------------------------- users (admin)

const NewUser = z.object({
  username: z.string().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'may only contain letters, numbers, dot, dash and underscore'),
  displayName: z.string().min(1).max(120),
  email: z.string().email().optional(),
  role: z.string().max(60),
  employeeId: z.string().uuid().optional(),
  password: z.string().min(8, 'must be at least 8 characters'),
});
const UserPatch = z.object({
  displayName: z.string().min(1).max(120).optional(), email: z.string().email().nullable().optional(),
  role: z.string().max(60).optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional(), password: z.string().min(8).optional(),
});

authed.get('/users', requires('users:read'), async (req, res) => {
  const p = me(req);
  res.json(await withTenant(p.tenantId, (tx) => tx.q(
    `SELECT u.id, u.username, u.display_name AS user_name, u.email, coalesce(u.custom_role, u.role) AS role, u.status, u.employee_id, u.created_at, u.last_login_at, u.mfa_on AS mfa,
            coalesce((SELECT string_agg(coalesce(s.name, r.name, o.name, '?'), ', ' ORDER BY coalesce(s.name, r.name, o.name)) FROM user_scopes x LEFT JOIN sites s ON x.scope_type = 'SITE' AND s.id = x.scope_id
                      LEFT JOIN regions r ON x.scope_type = 'REGION' AND r.id = x.scope_id LEFT JOIN org_groups o ON x.scope_type = 'ORG_GROUP' AND o.id = x.scope_id WHERE x.tenant_id = u.tenant_id AND x.user_id = u.id), '') AS access
     FROM users u WHERE u.tenant_id = :t ORDER BY u.username`)));
});

/** Who can see what: the regions and sites a user is limited to. None listed means the whole organisation. */
authed.get('/users/:id/access', requires('users:read'), async (req, res) => {
  const p = me(req), id = parse(z.string().uuid(), req.params.id);
  res.json(await accessOf(p.tenantId, p.workspaceId, id));
});
authed.put('/users/:id/access', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), id = parse(z.string().uuid(), req.params.id);
  const b = parse(z.object({ regionIds: z.array(z.string().uuid()).max(100).default([]), siteIds: z.array(z.string().uuid()).max(500).default([]), orgGroupIds: z.array(z.string().uuid()).max(500).default([]) }), req.body);
  if (id === p.userId) throw bad('You cannot change your own access. Ask another administrator.');
  const out = await withTenant(p.tenantId, async (tx) => {
    const u = await tx.one<any>('SELECT username FROM users WHERE tenant_id = :t AND id = $1', [id]);
    if (!u) throw notFound('User');
    const regions = b.regionIds.length ? await tx.q<any>('SELECT id FROM regions WHERE tenant_id = :t AND id = ANY($1::uuid[])', [b.regionIds]) : [];
    const sites = b.siteIds.length ? await tx.q<any>('SELECT id FROM sites WHERE tenant_id = :t AND id = ANY($1::uuid[])', [b.siteIds]) : [];
    const orgs = b.orgGroupIds.length ? await tx.q<any>('SELECT id FROM org_groups WHERE tenant_id = :t AND id = ANY($1::uuid[])', [b.orgGroupIds]) : [];
    if (regions.length !== new Set(b.regionIds).size || sites.length !== new Set(b.siteIds).size || orgs.length !== new Set(b.orgGroupIds).size) throw bad('One of those regions, sites or organizational groups does not exist.');
    const before = await tx.q<any>('SELECT scope_type, scope_id FROM user_scopes WHERE tenant_id = :t AND user_id = $1', [id]);
    await tx.exec('DELETE FROM user_scopes WHERE tenant_id = :t AND user_id = $1', [id]);
    for (const r of new Set(b.regionIds)) await tx.exec(`INSERT INTO user_scopes (tenant_id, user_id, scope_type, scope_id, created_by) VALUES (:t, $1, 'REGION', $2, $3)`, [id, r, p.name]);
    for (const s of new Set(b.siteIds)) await tx.exec(`INSERT INTO user_scopes (tenant_id, user_id, scope_type, scope_id, created_by) VALUES (:t, $1, 'SITE', $2, $3)`, [id, s, p.name]);
    for (const o of new Set(b.orgGroupIds)) await tx.exec(`INSERT INTO user_scopes (tenant_id, user_id, scope_type, scope_id, created_by) VALUES (:t, $1, 'ORG_GROUP', $2, $3)`, [id, o, p.name]);
    const after = await accessOf(p.tenantId, p.workspaceId, id, tx);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'USER', entityId: id, entityName: u.username, before: { scopes: before.length }, after: { regions: after.regions.map((x) => x.name), sites: after.sites.map((x) => x.name), orgGroups: after.orgGroups.map((x) => x.name) },
      diffSummary: after.restricted ? 'access limited to some sites, regions or organizational groups' : 'access widened to the whole organisation' });
    return after;
  });
  await dropUserScope(p.tenantId, id);
  await dropUserState(p.tenantId, id);
  res.json(out);
});

authed.post('/users', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), b = parse(NewUser, req.body);
  const created = await withTenant(p.tenantId, async (tx) => {
    await assertCapacity(tx, p.tenantId, 'USERS', 1);
    const r = await userRole(tx, b.role);
    const u = await tx.one<any>(
      `INSERT INTO users (tenant_id, username, display_name, email, role, password_hash, employee_id, must_change_password, default_workspace_id, custom_role)
       VALUES (:t, $1, $2, $3, $4, $5, $6, $7::boolean, $8, $9)
       RETURNING id, username, display_name AS user_name, email, role, status, employee_id`,
      [b.username, b.displayName, b.email ?? null, r.role, await hashPassword(b.password, 12), b.employeeId ?? null, config.forcePasswordChange, p.workspaceId || null, r.customRole]);
    if (p.workspaceId) {
      await tx.exec(
        `INSERT INTO workspace_members (tenant_id, workspace_id, user_id, employee_id, role, is_default)
         VALUES (:t, $1, $2, $3, $4, true) ON CONFLICT DO NOTHING`,
        [p.workspaceId, u!.id, b.employeeId ?? null, r.role]);
    }
    await audit(tx, p, req, { action: 'CREATE', entityType: 'USER', entityId: u!.id, entityName: b.username, after: { username: b.username, role: b.role, workspaceId: p.workspaceId } });
    return u;
  });
  res.status(201).json(created);
});

authed.patch('/users/:id', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), b = parse(UserPatch, req.body), id = String(req.params.id);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT id, username, display_name, email, role, custom_role, status FROM users WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('User');
    const r = b.role ? await userRole(tx, b.role) : null;
    if (id === p.userId && (b.role && b.role !== (before.customRole ?? before.role) || b.status === 'DISABLED')) throw bad('You cannot change your own role or disable your own account');
    if (before.status === 'DISABLED' && b.status === 'ACTIVE') {
      await assertCapacity(tx, p.tenantId, 'USERS', 1);
    }
    const hash = b.password ? await hashPassword(b.password, 12) : null;
    const after = await tx.one<any>(
      `UPDATE users SET display_name = coalesce($2, display_name), email = CASE WHEN $3::boolean THEN $4 ELSE email END, role = coalesce($5, role),
              status = coalesce($6, status), password_hash = coalesce($7, password_hash), must_change_password = must_change_password OR $8::boolean,
              custom_role = CASE WHEN $5::text IS NULL THEN custom_role ELSE $9 END WHERE tenant_id = :t AND id = $1
       RETURNING id, username, display_name AS user_name, email, role, status`,
      [id, b.displayName ?? null, b.email !== undefined, b.email ?? null, r?.role ?? null, b.status ?? null, hash, !!hash && id !== p.userId && config.forcePasswordChange, r?.customRole ?? null]);   // a password set by an administrator is temporary; setting your own is not
    if (r) await tx.exec('UPDATE workspace_members SET role = $2, updated_at = now() WHERE tenant_id = :t AND user_id = $1', [id, r.role]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'USER', entityId: id, entityName: before.username, before: { role: before.role, status: before.status }, after: { role: after!.role, status: after!.status, passwordReset: !!b.password } });
    return after;
  });
  await dropUserState(p.tenantId, id);
  res.json(out);
});

// ---------------------------------------------------------------- RBAC matrix

type CustomRole = { id: string; code: string; name: string; description: string; baseRole: Role };
const customRoles = (tx: Tx) => tx.q<CustomRole & { users: number }>(
  `SELECT c.id, c.code, c.name, c.description, c.base_role, (SELECT count(*)::int FROM users u WHERE u.tenant_id = c.tenant_id AND u.custom_role = c.code) AS users
     FROM custom_roles c WHERE c.tenant_id = :t ORDER BY c.name`);

/** A role as sent by a screen: a built-in name, or a custom role's code. Gives what to store on the user. */
async function userRole(tx: Tx, value: string): Promise<{ role: Role; customRole: string | null }> {
  if ((ROLES as readonly string[]).includes(value)) return { role: value as Role, customRole: null };
  const c = await tx.one<{ baseRole: Role }>('SELECT base_role FROM custom_roles WHERE tenant_id = :t AND code = $1', [value]);
  if (!c) throw bad('That role does not exist.');
  return { role: c.baseRole, customRole: value };
}

authed.get('/rbac/matrix', requires('users:read'), async (req, res) => {
  const p = me(req);
  const enabledModules = await getTenantEnabledModules(p.tenantId);
  const enabledSet = new Set(enabledModules);
  const licensed = (perm: string) => !enabledModules.length || !PERMISSION_TO_MODULE[perm] || enabledSet.has(PERMISSION_TO_MODULE[perm]);

  const { rows, custom } = await withTenant(p.tenantId, async (tx) => ({
    rows: await tx.q<{ role: string; permission: string }>('SELECT role, permission FROM role_permissions WHERE tenant_id = :t'),
    custom: await customRoles(tx),
  }));
  const roles = [...ROLES, ...custom.map((c) => c.code)];
  const byRole: Record<string, string[]> = Object.fromEntries(roles.map((r) => [r, [] as string[]]));
  for (const r of rows) if (licensed(r.permission)) byRole[r.role]?.push(r.permission);
  res.json({ roles, custom, permissions: ALL_PERMISSIONS.filter(licensed), matrix: byRole, defaults: DEFAULT_PERMISSIONS });
});

const PermList = z.array(z.string().refine((x) => ALL_PERMISSIONS.includes(x), 'unknown permission')).max(100);
const RoleBody = z.object({
  name: z.string().trim().min(2).max(60), description: z.string().trim().max(300).default(''),
  baseRole: z.enum(ROLES).refine((r) => r !== 'WFM_ADMIN', 'A custom role cannot be based on the administrator role'),
});
const nameTaken = (name: string) => bad(`There is already a role called "${name}".`);

authed.post('/rbac/roles', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), b = parse(RoleBody.extend({ copyFrom: z.string().max(60).optional() }), req.body);
  const made = await withTenant(p.tenantId, async (tx) => {
    if ((await customRoles(tx)).length >= 50) throw bad('An organisation can have at most 50 custom roles.');
    if (await tx.one('SELECT 1 FROM custom_roles WHERE tenant_id = :t AND lower(name) = lower($1)', [b.name])) throw nameTaken(b.name);
    const code = `C_${randomBytes(6).toString('hex').toUpperCase()}`;
    const from = b.copyFrom ?? b.baseRole;
    const perms = (await tx.q<{ permission: string }>('SELECT permission FROM role_permissions WHERE tenant_id = :t AND role = $1', [from])).map((r) => r.permission);
    await tx.exec('INSERT INTO custom_roles (tenant_id, code, name, description, base_role, created_by) VALUES (:t, $1, $2, $3, $4, $5)', [code, b.name, b.description, b.baseRole, p.name]);
    for (const perm of perms) await tx.exec('INSERT INTO role_permissions (tenant_id, role, permission) VALUES (:t, $1, $2)', [code, perm]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'ROLE', entityId: code, entityName: b.name, after: { baseRole: b.baseRole, copiedFrom: from, permissions: perms } });
    return { code, name: b.name, description: b.description, baseRole: b.baseRole, users: 0 };
  });
  await dropCache(p.tenantId, 'perms:*');
  res.status(201).json(made);
});

authed.patch('/rbac/roles/:code', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), code = String(req.params.code), b = parse(z.object({ name: z.string().trim().min(2).max(60), description: z.string().trim().max(300).default('') }), req.body);
  await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT name, description FROM custom_roles WHERE tenant_id = :t AND code = $1', [code]);
    if (!before) throw notFound('Role');
    if (await tx.one('SELECT 1 FROM custom_roles WHERE tenant_id = :t AND lower(name) = lower($1) AND code <> $2', [b.name, code])) throw nameTaken(b.name);
    await tx.exec('UPDATE custom_roles SET name = $2, description = $3 WHERE tenant_id = :t AND code = $1', [code, b.name, b.description]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'ROLE', entityId: code, entityName: b.name, before, after: b });
  });
  res.json({ code, ...b });
});

authed.delete('/rbac/roles/:code', requires('users:write'), async (req, res) => {
  requireUnscoped(req);
  const p = me(req), code = String(req.params.code);
  await withTenant(p.tenantId, async (tx) => {
    const c = await tx.one<{ name: string }>('SELECT name FROM custom_roles WHERE tenant_id = :t AND code = $1', [code]);
    if (!c) throw notFound('Role');
    const used = (await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE tenant_id = :t AND custom_role = $1', [code]))!.n;
    if (used) throw bad(`${used} ${used === 1 ? 'person has' : 'people have'} this role. Give them another role first.`);
    await tx.exec('DELETE FROM role_permissions WHERE tenant_id = :t AND role = $1', [code]);
    await tx.exec('DELETE FROM custom_roles WHERE tenant_id = :t AND code = $1', [code]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'ROLE', entityId: code, entityName: c.name });
  });
  await dropCache(p.tenantId, 'perms:*');
  res.json({ ok: true });
});

authed.put('/rbac/matrix/:role', requires('users:write'), async (req, res) => {
  const p = me(req), role = String(req.params.role);
  const perms = parse(z.object({ permissions: PermList }), req.body).permissions;
  if (role === 'WFM_ADMIN' && !['users:read', 'users:write'].every((x) => perms.includes(x))) throw bad('WFM_ADMIN must keep users:read and users:write, otherwise nobody can manage access');
  await withTenant(p.tenantId, async (tx) => {
    let name = role;
    if (!(ROLES as readonly string[]).includes(role)) {
      const c = await tx.one<{ name: string }>('SELECT name FROM custom_roles WHERE tenant_id = :t AND code = $1', [role]);
      if (!c) throw notFound('Role');
      name = c.name;
    }
    const before = (await tx.q<{ permission: string }>('SELECT permission FROM role_permissions WHERE tenant_id = :t AND role = $1', [role])).map((r) => r.permission);
    // a permission the licence hides is not on the screen, so saving the screen must not take it away
    const enabled = new Set(await getTenantEnabledModules(p.tenantId));
    const kept = enabled.size ? before.filter((x) => PERMISSION_TO_MODULE[x] && !enabled.has(PERMISSION_TO_MODULE[x])) : [];
    await tx.exec('DELETE FROM role_permissions WHERE tenant_id = :t AND role = $1', [role]);
    for (const perm of new Set([...perms, ...kept])) await tx.exec('INSERT INTO role_permissions (tenant_id, role, permission) VALUES (:t, $1, $2)', [role, perm]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'ROLE', entityId: role, entityName: name, before, after: perms });
  });
  await dropCache(p.tenantId, 'perms:*');
  res.json({ role, permissions: perms });
});
