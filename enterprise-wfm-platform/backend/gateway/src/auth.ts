/**
 * Authentication (JWT), role-based access control and the tenant context of a request.
 * The role -> permission matrix is stored per tenant (seeded from DEFAULT_PERMISSIONS) and cached in Redis.
 */
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { HttpError } from './http.ts';
import { cached, key, redis } from './infra.ts';
import { resolveDefaultWorkspaceId, scopeStore, withTenant, withWorkspace, raw } from './db.ts';

export const PERMISSION_TO_MODULE: Record<string, string> = {
  'forecast:read': 'FORECASTING',
  'forecast:create': 'FORECASTING',
  'forecast:adjust': 'FORECASTING',
  'forecast:submit': 'FORECASTING',
  'forecast:approve': 'FORECASTING',
  'forecast:publish': 'FORECASTING',
  'forecast:delete': 'FORECASTING',
  'schedule:read': 'SCHEDULING',
  'schedule:generate': 'SCHEDULING',
  'schedule:edit': 'SCHEDULING',
  'schedule:approve': 'SCHEDULING',
  'schedule:publish': 'SCHEDULING',
  'intraday:read': 'INTRADAY',
  'intraday:act': 'INTRADAY',
  'self:use': 'EMPLOYEE_SELF_SERVICE',
  'report:build': 'REPORTING',           // ready reports are for everyone; the builder and BI access are the licensed parts
  'report:bi': 'REPORTING',
};

export async function getTenantEnabledModules(tenantId: string): Promise<string[]> {
  const rows = await raw<any>(
    `SELECT DISTINCT lm.module_code
     FROM wfm.license_modules lm
     JOIN wfm.licenses l ON l.id = lm.license_id
     WHERE l.tenant_id = $1 AND l.status IN ('ACTIVE', 'GRACE_PERIOD', 'PROVISIONING') AND lm.enabled = true`,
    [tenantId]
  ).catch(() => []);
  return rows.map((r: any) => r.moduleCode || r.module_code).filter((m: any) => typeof m === 'string' && m.length > 0);
}

export const ROLES = ['WFM_ADMIN', 'WFM_MANAGER', 'FORECAST_PLANNER', 'SCHEDULER', 'SUPERVISOR_RTA', 'ANALYST', 'AGENT'] as const;
export type Role = (typeof ROLES)[number];

export interface Principal { userId: string; tenantId: string; workspaceId: string; role: Role; /** a custom role's code, when the person has one: it decides their permissions, `role` stays the built-in base */ permRole?: string; name: string; username: string; jti: string; /** signed in with a temporary password: only changing it is allowed until they do */ mustChangePassword?: boolean; /** the organisation requires two-step sign-in and this person has not set it up: only the set-up screen is open until they do */ mfaSetupRequired?: boolean; /** an API key, not a person: it holds exactly these permissions and nothing its role would give */ scopes?: string[]; apiKey?: boolean; /** the WFM groups at the sites and regions this person is limited to; absent for someone who sees the whole organisation */ groupScope?: string[] }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { principal?: Principal; requestId?: string }
  }
}

const ALL = [
  'config:read', 'config:write', 'data:read', 'data:import', 'data:rollback',
  'forecast:read', 'forecast:create', 'forecast:adjust', 'forecast:submit', 'forecast:approve', 'forecast:publish', 'forecast:delete',
  'workforce:read', 'workforce:write', 'schedule:read', 'schedule:generate', 'schedule:edit', 'schedule:approve', 'schedule:publish',
  'intraday:read', 'intraday:act', 'audit:read', 'users:read', 'users:write', 'self:use', 'requests:approve',
  'report:read', 'report:build', 'report:share', 'report:schedule', 'report:manage', 'report:bi', 'pay:read',
  'organization:read', 'organization:write', 'workspace:read', 'workspace:create', 'workspace:write', 'workspace:members',
] as const;
export type Permission = (typeof ALL)[number];
export const ALL_PERMISSIONS: readonly string[] = ALL;

const readOnly = ALL.filter((p) => p.endsWith(':read') && p !== 'pay:read');   // pay is never part of "may look at everything"

/** Approval and publishing are separate from creating and editing, so they can be given to different people. */
export const DEFAULT_PERMISSIONS: Record<Role, readonly string[]> = {
  WFM_ADMIN: ALL,
  WFM_MANAGER: ALL.filter((p) => p !== 'users:write'),
  FORECAST_PLANNER: ['config:read', 'data:read', 'data:import', 'forecast:read', 'forecast:create', 'forecast:adjust', 'forecast:submit', 'workforce:read', 'schedule:read', 'intraday:read', 'self:use', 'report:read', 'report:build'],
  SCHEDULER: ['config:read', 'data:read', 'forecast:read', 'workforce:read', 'workforce:write', 'schedule:read', 'schedule:generate', 'schedule:edit', 'schedule:publish', 'intraday:read', 'self:use', 'report:read', 'report:build'],
  SUPERVISOR_RTA: ['config:read', 'data:read', 'forecast:read', 'workforce:read', 'schedule:read', 'intraday:read', 'intraday:act', 'self:use', 'requests:approve', 'report:read', 'report:build'],
  ANALYST: [...new Set([...readOnly, 'audit:read', 'self:use', 'report:build'])],
  AGENT: ['self:use'],
};

export const signToken = (p: Omit<Principal, 'jti'>): string =>
  jwt.sign({ tid: p.tenantId, wid: p.workspaceId, role: p.role, name: p.name, username: p.username, ...(p.mustChangePassword ? { mcp: true } : {}) }, config.jwtSecret, { subject: p.userId, expiresIn: config.jwtTtl as jwt.SignOptions['expiresIn'], jwtid: randomUUID() });

/** The only requests a temporary-password session may make: see who it is, sign out, and choose a new password. */
const ALLOWED_WHILE_TEMPORARY = /^\/api\/v1\/auth\/(me|logout|change-password)(\/|\?|$)/;
/** What a person who must still set up two-step sign-in may reach: who they are, signing out, and the set-up itself. */
const ALLOWED_WHILE_MFA_SETUP = /^\/api\/v1\/auth\/(me|logout|mfa)(\/|\?|$)/;

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    // header only: a token in the URL ends up in logs, browser history and Referer headers (the WebSocket upgrade is checked separately in ws.ts)
    const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!raw) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in required');
    // an API key (wfm_<id>_<secret>) is another system reading from the platform; anything else is a signed-in person's token
    const p = raw.startsWith('wfm_') ? await (await import('./modules/developer.ts')).principalFromApiKey(raw) : await principalFromToken(raw);
    if (!p.apiKey) p.groupScope = await groupScopeFor(p.tenantId, p.workspaceId, p.userId);
    req.principal = p;
    // a temporary password only opens the way to choosing a new one
    if (p.mustChangePassword && !ALLOWED_WHILE_TEMPORARY.test(req.originalUrl)) throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', 'Choose a new password before you continue.');
    if (p.mfaSetupRequired && !ALLOWED_WHILE_MFA_SETUP.test(req.originalUrl)) throw new HttpError(403, 'MFA_SETUP_REQUIRED', 'Your organisation requires two-step sign-in. Set it up to continue.');
    scopeStore.run({ tenantId: p.tenantId, orgId: p.tenantId, workspaceId: p.workspaceId, ...(p.groupScope ? { groupScope: p.groupScope } : {}) }, next);
  } catch (e) { next(e instanceof HttpError ? e : new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired session')); }
}

export async function principalFromToken(token: string): Promise<Principal> {
  const d = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
  if (d.aud === 'platform' || !d.tid || !d.role) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Platform tokens cannot be used on tenant routes');
  }
  if (await redis.get(`wfm:denied:${d.jti}`).catch(() => null)) throw new HttpError(401, 'UNAUTHENTICATED', 'Session ended');
  const workspaceId = typeof d.wid === 'string' && d.wid ? d.wid : await resolveDefaultWorkspaceId(d.tid);
  // a token outlives the account it was issued to: look at the account itself (a few seconds of cache) so disabling someone, changing
  // their role or making them choose a new password takes effect on the session they already have
  const st = await cached<{ status: string; role: Role; customRole: string | null; mcp: boolean; roles: Record<string, Role>; mfaNeeded: boolean } | null>(key(String(d.tid), 'userstate', String(d.sub)), 5, () =>
    withTenant(String(d.tid), (tx) => tx.one<any>(
      `SELECT u.status, u.role, u.custom_role, u.must_change_password AS mcp,
              (coalesce((SELECT t.require_mfa FROM tenants t WHERE t.id = u.tenant_id), false) AND NOT u.mfa_on AND u.role <> 'AGENT'
                AND NOT coalesce((SELECT s.enabled AND NOT s.password_login FROM sso_providers s WHERE s.tenant_id = u.tenant_id), false)) AS mfa_needed,
              coalesce((SELECT jsonb_object_agg(m.workspace_id::text, m.role) FROM workspace_members m WHERE m.tenant_id = u.tenant_id AND m.user_id = u.id AND m.status = 'ACTIVE'), '{}'::jsonb) AS roles
       FROM users u WHERE u.tenant_id = :t AND u.id = $1`, [String(d.sub)])));
  if (!st || st.status !== 'ACTIVE') throw new HttpError(401, 'UNAUTHENTICATED', 'Session ended');
  return { userId: String(d.sub), tenantId: d.tid, workspaceId, role: st.roles?.[workspaceId] ?? st.role, ...(st.customRole ? { permRole: st.customRole } : {}), name: d.name, username: d.username, jti: String(d.jti), mustChangePassword: st.mcp === true, mfaSetupRequired: st.mfaNeeded === true };
}

/** The WFM groups a person may see, from the regions and sites they are limited to; undefined when they are not limited. A few seconds of cache, dropped when the limits change. */
export async function groupScopeFor(tenantId: string, workspaceId: string, userId: string): Promise<string[] | undefined> {
  const ids = await cached<string[] | null>(key(tenantId, 'userscope', userId, workspaceId), 5, () => withWorkspace(tenantId, workspaceId, async (tx) => {
    const sc = await tx.q<{ scopeType: string; scopeId: string }>('SELECT scope_type, scope_id FROM user_scopes WHERE tenant_id = :t AND user_id = $1', [userId]);
    if (!sc.length) return null;
    const groups = await tx.q<{ id: string }>(
      `SELECT g.id FROM wfm_groups g LEFT JOIN sites s ON s.id = g.site_id AND s.tenant_id = g.tenant_id WHERE g.tenant_id = :t AND (g.site_id = ANY($1::uuid[]) OR s.region_id = ANY($2::uuid[])
          OR g.id IN (SELECT o.wfm_group_id FROM org_group_groups o WHERE o.tenant_id = :t AND o.org_group_id = ANY($3::uuid[])))`,
      [sc.filter((x) => x.scopeType === 'SITE').map((x) => x.scopeId), sc.filter((x) => x.scopeType === 'REGION').map((x) => x.scopeId), sc.filter((x) => x.scopeType === 'ORG_GROUP').map((x) => x.scopeId)]);
    return groups.map((x) => x.id);
  }));
  return ids ?? undefined;
}
export async function dropUserScope(tenantId: string, userId: string): Promise<void> {
  const pat = key(tenantId, 'userscope', userId, '*');
  const keys = await redis.keys(pat).catch(() => [] as string[]);
  if (keys.length) await redis.del(...keys).catch(() => {});
}
/** Routes that change what the whole organisation looks like (sites, regions, people with access, organisation-wide rules) are for people who see all of it. */
export function requireUnscoped(req: Request): void {
  if (req.principal?.groupScope) throw new HttpError(403, 'FORBIDDEN', 'Your access is limited to some sites. Ask someone with access to the whole organisation to do this.');
}

/** Forget the cached account state so a change (disable, role, password reset) applies to open sessions at once. */
export async function dropUserState(tenantId: string, userId: string): Promise<void> {
  await redis.del(key(tenantId, 'userstate', userId)).catch(() => {});
}

export async function revokeToken(p: Principal): Promise<void> {
  await redis.set(`wfm:denied:${p.jti}`, '1', 'EX', 12 * 3600).catch(() => {});
}

/** What this caller holds: an API key's own scopes, else the permissions of their custom role or, without one, of their built-in role. */
export const permsOf = async (p: Principal): Promise<Set<string>> => (p.scopes ? new Set(p.scopes) : permissionsFor(p.tenantId, p.permRole ?? p.role));

export async function permissionsFor(tenantId: string, role: string): Promise<Set<string>> {
  const list = await cached<string[]>(key(tenantId, 'perms', role), 600, async () => {
    const rawPerms = await withTenant(tenantId, async (tx) =>
      (await tx.q<{ permission: string }>('SELECT permission FROM role_permissions WHERE tenant_id = :t AND role = $1', [role])).map((r) => r.permission)
    );

    const [hasLic] = await raw<any>('SELECT id FROM wfm.licenses WHERE tenant_id = $1', [tenantId]).catch(() => []);
    if (!hasLic) {
      return rawPerms;
    }

    const enabledModules = await getTenantEnabledModules(tenantId);
    const enabledSet = new Set(enabledModules);

    return rawPerms.filter((p) => {
      const requiredModule = PERMISSION_TO_MODULE[p];
      return !requiredModule || enabledSet.has(requiredModule);
    });
  });
  return new Set(list);
}

/** Route guard: the signed-in role must hold every listed permission. */
export const requires = (...perms: Permission[]) => async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const p = req.principal;
    if (!p) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in required');
    const have = await permsOf(p);
    const missing = perms.filter((x) => !have.has(x));
    if (missing.length) throw new HttpError(403, 'FORBIDDEN', `Your role (${p.role}) is not allowed to do this (needs ${missing.join(', ')}).`, { missing });
    next();
  } catch (e) { next(e); }
};

/** Route guard: at least one of the listed permissions is enough. */
export const requiresAny = (...perms: Permission[]) => async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const p = req.principal;
    if (!p) throw new HttpError(401, "UNAUTHENTICATED", "Sign in required");
    const have = await permsOf(p);
    if (!perms.some((x) => have.has(x))) throw new HttpError(403, "FORBIDDEN", `Your role (${p.role}) is not allowed to do this (needs one of ${perms.join(", ")}).`, { anyOf: perms });
    next();
  } catch (e) { next(e); }
};

export const me = (req: Request): Principal => {
  if (!req.principal) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in required');
  return req.principal;
};
