/**
 * HR system link: tells a payroll / HR system when an absence is recorded, changed or cancelled, so leave balances there stay right without anyone entering it twice.
 *
 *   GET  /hr/settings            the connection, the leave-code map, how many people are linked, and which providers can be used
 *   PUT  /hr/settings            where messages go (https address and a token, kept encrypted) and whether the link is on
 *   PUT  /hr/map                 our activity -> the HR system's leave code
 *   GET  /hr/links, PUT /hr/links   a person -> their id in the HR system (set in bulk by employee number)
 *   GET  /hr/outbox, POST /hr/outbox/:id/retry   what was sent or held back, and why
 *   POST /hr/test                send a test message to the address
 *
 * Delivery is a signed-less JSON POST with a bearer token to the address the administrator gives (any HR system or an integration service in front of it). A vendor-specific connector (for
 * example ADP's marketplace API) needs that vendor's partner access and is not offered until it can be tested against a real account.
 * Messages wait in an outbox, are retried with growing waits, and are held back (not lost) when a person has no HR id or an activity has no leave code.
 */
import { Router } from 'express';
import { z } from 'zod';
import { raw, withTenant, type Tx } from '../db.ts';
import { me, requires, type Principal } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, notFound, parse } from '../http.ts';
import { encrypt } from '../secrets.ts';
import { assertHrUrl, sendHr } from './hrSend.ts';
import { afterAttempt, buildPayload, resolveAbsence, syncWords, TIME_OFF_TYPES, type Absence, type SyncAction, type SyncState } from './hrSyncCore.ts';

export const hr = Router();
const uuid = z.string().uuid();

const PROVIDERS = [
  { id: 'GENERIC', label: 'Any HR system (JSON over HTTPS)', available: true, note: 'Messages are POSTed as JSON with a bearer token to the address you give.' },
  { id: 'ADP', label: 'ADP', available: false, note: 'Needs ADP marketplace partner access and credentials, so it cannot be offered or tested yet. Use the generic link with ADP\'s integration service in front.' },
];

async function connection(orgId: string) {
  const [c] = await raw<any>('SELECT * FROM hr_connections WHERE org_id = $1', [orgId]);
  return c ?? null;
}
const mapOf = async (orgId: string) => new Map((await raw<any>('SELECT time_off_type, code FROM hr_leave_map WHERE org_id = $1', [orgId])).map((r) => [r.timeOffType as string, r.code as string]));
const linksOf = async (orgId: string, ids: string[]) => new Map((await raw<any>('SELECT employee_id, external_id FROM hr_links WHERE org_id = $1 AND employee_id = ANY($2::uuid[])', [orgId, ids])).map((r) => [r.employeeId as string, r.externalId as string]));

/**
 * Record that an absence was recorded, changed or cancelled, for the HR system. Does nothing when no link is switched on. Returns the outbox row (and so the state the request history shows).
 * Written inside the caller's transaction, so the message exists if and only if the change does.
 */
export async function queueAbsence(tx: Tx, p: Principal, action: SyncAction, a: Absence, previousType?: string | null): Promise<{ id: string; state: SyncState } | null> {
  const [c] = await tx.q<any>('SELECT enabled, url FROM hr_connections WHERE org_id = $1', [p.tenantId]);
  if (!c?.enabled || !c.url) return null;
  const codes = new Map((await tx.q<any>('SELECT time_off_type, code FROM hr_leave_map WHERE org_id = $1', [p.tenantId])).map((r) => [r.timeOffType as string, r.code as string]));
  const links = new Map((await tx.q<any>('SELECT employee_id, external_id FROM hr_links WHERE org_id = $1 AND employee_id = $2', [p.tenantId, a.employeeId])).map((r) => [r.employeeId as string, r.externalId as string]));
  const r = resolveAbsence(a, links, codes, previousType);
  const payload = r.state === 'PENDING' ? buildPayload(action, a, r, p.name) : { absenceId: a.id, held: r.why };
  const row = await tx.one<{ id: string }>(
    'INSERT INTO hr_outbox (org_id, time_off_id, employee_id, action, payload, state, why) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7) RETURNING id',
    [p.tenantId, a.id, a.employeeId, action, JSON.stringify(payload), r.state, r.why]);
  return { id: row!.id, state: r.state };
}

// ---------------------------------------------------------------- delivery

let busy = false;
/** Send what is due. Each message is leased (its next attempt pushed out) before it is sent, so one gateway sends it and a crash only delays it. */
export async function deliverDueHr(): Promise<number> {
  if (busy) return 0;
  busy = true;
  try {
    const due = await raw<any>(
      `UPDATE hr_outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '3 minutes'
        WHERE id IN (SELECT id FROM hr_outbox WHERE state = 'PENDING' AND next_attempt_at <= now() ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 20) RETURNING *`);
    await Promise.all(due.map(async (m) => {
      const c = await connection(m.orgId);
      if (!c?.enabled || !c.url) { await raw(`UPDATE hr_outbox SET state = 'FAILED', last_error = 'The HR link is switched off' WHERE id = $1`, [m.id]); return; }
      const r = await sendHr(c, m.payload);
      const next = afterAttempt(m.attempts, r.ok);
      await raw(`UPDATE hr_outbox SET state = $2, last_error = $3, sent_at = CASE WHEN $2 = 'SENT' THEN now() ELSE sent_at END, next_attempt_at = now() + ($4 || ' seconds')::interval WHERE id = $1`, [m.id, next.state, r.error, String(next.waitSec ?? 0)]);
    }));
    return due.length;
  } catch (e) { console.error('[hr sync]', (e as Error).message); return 0; } finally { busy = false; }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startHrSync() { if (timer) return; timer = setInterval(() => void deliverDueHr(), 5000); timer.unref(); }
export const stopHrSync = () => { if (timer) clearInterval(timer); timer = null; };

// ---------------------------------------------------------------- settings

hr.get('/settings', requires('config:read'), async (req, res) => {
  const orgId = me(req).tenantId;
  const [c, map, links, outbox] = await Promise.all([
    connection(orgId), mapOf(orgId),
    raw<any>('SELECT count(*)::int AS n FROM hr_links WHERE org_id = $1', [orgId]),
    raw<any>(`SELECT state, count(*)::int AS n FROM hr_outbox WHERE org_id = $1 AND created_at > now() - interval '30 days' GROUP BY state`, [orgId]),
  ]);
  res.json({
    providers: PROVIDERS, provider: c?.provider ?? 'GENERIC', url: c?.url ?? '', hasToken: !!c?.token, enabled: !!c?.enabled,
    types: TIME_OFF_TYPES, map: TIME_OFF_TYPES.map((t) => ({ type: t, code: map.get(t) ?? '' })), linked: links[0]?.n ?? 0,
    last30Days: Object.fromEntries(outbox.map((r: any) => [r.state, r.n])),
  });
});

hr.put('/settings', requires('config:write'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ url: z.string().trim().max(500), token: z.string().max(500).optional(), enabled: z.boolean() }), req.body);
  if (b.url) { try { await assertHrUrl(b.url); } catch (e) { throw bad((e as Error).message); } }
  if (b.enabled && !b.url) throw bad('Give the address messages should be sent to before switching the link on.');
  const now = await connection(p.tenantId);
  const token = b.token === undefined ? now?.token ?? '' : b.token === '' ? '' : encrypt(b.token);        // blank keeps nothing when sent as '', undefined keeps what is there
  await raw(
    `INSERT INTO hr_connections (org_id, provider, url, token, enabled, updated_by, updated_at) VALUES ($1, 'GENERIC', $2, $3, $4, $5, now())
     ON CONFLICT (org_id) DO UPDATE SET url = $2, token = $3, enabled = $4, updated_by = $5, updated_at = now()`, [p.tenantId, b.url, token, b.enabled, p.name]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'HR_LINK', entityId: p.tenantId, entityName: 'HR system', after: { url: b.url, enabled: b.enabled, tokenChanged: b.token !== undefined }, diffSummary: b.enabled ? 'HR link switched on' : 'HR link saved (off)' }));
  res.json({ ok: true });
});

hr.put('/map', requires('config:write'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ map: z.array(z.object({ type: z.enum(TIME_OFF_TYPES), code: z.string().trim().max(40) })).max(20) }), req.body);
  for (const m of b.map) {
    if (m.code) await raw('INSERT INTO hr_leave_map (org_id, time_off_type, code) VALUES ($1, $2, $3) ON CONFLICT (org_id, time_off_type) DO UPDATE SET code = $3', [p.tenantId, m.type, m.code]);
    else await raw('DELETE FROM hr_leave_map WHERE org_id = $1 AND time_off_type = $2', [p.tenantId, m.type]);
  }
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'HR_LINK', entityId: p.tenantId, entityName: 'HR leave codes', after: b.map }));
  res.json({ ok: true });
});

hr.get('/links', requires('config:read'), async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(80).default(''), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
  res.json(await raw<any>(
    `SELECT e.id AS employee_id, e.employee_number, e.first_name || ' ' || e.last_name AS name, l.external_id FROM hr_links l JOIN employees e ON e.id = l.employee_id
      WHERE l.org_id = $1 AND ($2 = '' OR concat_ws(' ', e.first_name, e.last_name, e.employee_number, l.external_id) ILIKE '%' || $2 || '%') ORDER BY e.last_name, e.first_name LIMIT $3`, [me(req).tenantId, q.q, q.limit]));
});

hr.put('/links', requires('config:write'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ rows: z.array(z.object({ employeeNumber: z.string().trim().min(1).max(60), externalId: z.string().trim().max(80) })).min(1).max(5000) }), req.body);
  const emps = await raw<any>('SELECT id, employee_number FROM employees WHERE tenant_id = $1 AND employee_number = ANY($2::text[])', [p.tenantId, b.rows.map((r) => r.employeeNumber)]);
  const idOf = new Map(emps.map((e: any) => [e.employeeNumber as string, e.id as string]));
  const taken = new Map((await raw<any>('SELECT employee_id, external_id FROM hr_links WHERE org_id = $1', [p.tenantId])).map((r) => [r.externalId as string, r.employeeId as string]));
  const unmatched: string[] = [], clashes: string[] = [];
  let set = 0, cleared = 0;
  for (const r of b.rows) {
    const id = idOf.get(r.employeeNumber);
    if (!id) { unmatched.push(r.employeeNumber); continue; }
    if (!r.externalId) { await raw('DELETE FROM hr_links WHERE org_id = $1 AND employee_id = $2', [p.tenantId, id]); cleared++; continue; }
    if (taken.has(r.externalId) && taken.get(r.externalId) !== id) { clashes.push(`${r.employeeNumber} (HR id ${r.externalId} already belongs to someone else)`); continue; }
    await raw('INSERT INTO hr_links (org_id, employee_id, external_id) VALUES ($1, $2, $3) ON CONFLICT (org_id, employee_id) DO UPDATE SET external_id = $3', [p.tenantId, id, r.externalId]);
    taken.set(r.externalId, id); set++;
  }
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'HR_LINK', entityId: p.tenantId, entityName: 'HR links', diffSummary: `${set} linked, ${cleared} cleared, ${unmatched.length} not found, ${clashes.length} clashes` }));
  res.json({ set, cleared, unmatched, clashes });
});

hr.get('/outbox', requires('config:read'), async (req, res) => {
  const q = parse(z.object({ state: z.enum(['PENDING', 'SENT', 'FAILED', 'NOT_LINKED', 'NOT_MAPPED']).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
  const rows = await raw<any>(
    `SELECT o.id, o.action, o.state, o.why, o.attempts, o.last_error, o.created_at, o.sent_at, o.payload, e.first_name || ' ' || e.last_name AS name FROM hr_outbox o LEFT JOIN employees e ON e.id = o.employee_id
      WHERE o.org_id = $1 AND ($2::text IS NULL OR o.state = $2) ORDER BY o.created_at DESC LIMIT $3`, [me(req).tenantId, q.state ?? null, q.limit]);
  res.json(rows.map((r) => ({ ...r, words: syncWords(r.state) })));
});

hr.post('/outbox/:id/retry', requires('config:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const [m] = await raw<any>(`UPDATE hr_outbox SET state = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = $1 AND org_id = $2 AND state IN ('FAILED') RETURNING id`, [id, p.tenantId]);
  if (!m) throw notFound('A failed message');
  void deliverDueHr();
  res.json({ ok: true });
});

hr.post('/test', requires('config:write'), async (req, res) => {
  const p = me(req);
  const c = await connection(p.tenantId);
  if (!c?.url) throw bad('Save the address first.');
  const r = await sendHr(c, { event: 'hr.ping', message: 'This is a test from the WFM platform.', by: p.name });
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'HR_LINK', entityId: p.tenantId, entityName: 'HR system', diffSummary: r.ok ? 'Test message sent' : `Test message failed: ${r.error}` }));
  res.json(r);
});
