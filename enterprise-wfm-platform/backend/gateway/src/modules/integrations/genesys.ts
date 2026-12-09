/**
 * Genesys Cloud: call totals per queue per 15 minutes (history) and agents' current status (real-time adherence).
 *
 * Honesty note: built from Genesys's region list and the field names in its published SDK, and tested against stand-in answers. It has NOT been run against a real
 * Genesys organisation. The metric names (nOffered, tHandle, tAbandon) and that durations are in milliseconds are not confirmed by those sources.
 *
 * Sign-in is OAuth client credentials. Queues are matched to ours by the connector's own matching, then name, code or alias; agents by matching, then e-mail address.
 * Times arrive in UTC and are moved to the organisation's time zone, which is how interval history is stored.
 */
import { withTenant, withWorkspace } from '../../db.ts';
import { safeFetch } from '../../netGuard.ts';
import { slotMover } from '../zoneShift.ts';
import { ingestLive, LiveRows } from '../ingestionRoutes.ts';
import { ingestAgentEvents } from '../intradayRoutes.ts';
import { backfillLabel, backfillStart } from './backfillWindow.ts';
import { oauthToken, type FetchFn } from './engine.ts';
import { genesysDomain } from './genesysRegions.ts';
import { queueResolver, stageBackfillRows, type RunSummary } from './runner.ts';

const DAY = 86_400_000, QUARTER = 900_000;
const realFetch: FetchFn = (url, init) => safeFetch(url, { ...(init as any), signal: AbortSignal.timeout(30_000) }) as any;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- talking to Genesys

export interface GenesysClient { get(path: string): Promise<any>; post(path: string, body: unknown): Promise<any> }

export function genesysClient(connectorId: string, config: Record<string, any>, fetchImpl: FetchFn = realFetch, pause = sleep): GenesysClient {
  const domain = genesysDomain(config.region);
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    let token: string;
    try { token = await oauthToken(`${connectorId}|${domain}|${config.clientId}`, `https://login.${domain}/oauth/token`, config.clientId, config.clientSecret, fetchImpl); }
    catch (e: any) { throw new Error(`Genesys did not accept the sign-in. Check the client ID, the secret and the region. (${String(e.message).slice(0, 200)})`); }
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(`https://api.${domain}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (res.ok) return res.json();
      if (res.status === 429 && attempt < 3) { await pause(5_000 * (attempt + 1)); continue; }      // too many requests: wait and try again
      const text = (await res.text()).slice(0, 300);
      if (res.status === 403) throw new Error(`The Genesys OAuth client is not allowed to read this. Give its role view access to conversation analytics, queues and users. (${text})`);
      throw new Error(`Genesys answered ${res.status} to ${path.split('?')[0]}: ${text}`);
    }
  };
  return { get: (path) => call('GET', path), post: (path, body) => call('POST', path, body) };
}

async function pages(client: GenesysClient, path: string): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; page <= 500; page++) {
    const r = await client.get(`${path}${path.includes('?') ? '&' : '?'}pageSize=100&pageNumber=${page}`);
    if (!Array.isArray(r?.entities)) throw new Error('Genesys sent a list in a shape this connector does not know (no "entities").');
    out.push(...r.entities);
    if (!r.entities.length || page >= (r.pageCount ?? page)) break;
  }
  return out;
}

// ---------------------------------------------------------------- queues and totals

/** Which Genesys media types count for one of our queues. A Genesys queue can take several; ours has one channel. */
const MEDIA: Record<string, string[]> = { VOICE: ['voice', 'callback'], CHAT: ['chat'], EMAIL: ['email'], MESSAGING: ['message'] };

export interface OurQueue { id: string; name: string; channel: string }
export interface QueueMatch { byGenesysId: Map<string, OurQueue>; unmatched: string[]; answeredOnly: string[] }

async function matchQueues(connector: any, config: Record<string, any>, client: GenesysClient): Promise<QueueMatch> {
  const theirs = await pages(client, `/api/v2/routing/queues${config.divisionId ? `?divisionId=${encodeURIComponent(config.divisionId)}` : ''}`);
  const { queues, maps } = await withWorkspace(connector.tenantId, connector.workspaceId, async (tx) => ({
    queues: await tx.q<any>('SELECT id, name, code, aliases, channel, volume_basis FROM queues WHERE tenant_id = :t'),
    maps: await tx.q<any>(`SELECT source_id, target_id FROM integration_entity_maps WHERE tenant_id = :t AND connector_id = $1 AND entity_type = 'queue' AND target_id IS NOT NULL`, [connector.id]),
  }));
  const resolve = queueResolver<any>(queues), byId = new Map<string, any>(queues.map((q: any) => [q.id, q]));
  const chosen = new Map<string, string>(maps.map((m: any) => [m.sourceId, m.targetId]));
  const out: QueueMatch = { byGenesysId: new Map(), unmatched: [], answeredOnly: [] };
  for (const g of theirs) {
    const via = chosen.get(g.id) ?? chosen.get(g.name);
    const q = (via ? byId.get(via) : undefined) ?? resolve(g.name ?? '');
    if (!q) { out.unmatched.push(g.name); continue; }
    out.byGenesysId.set(g.id, { id: q.id, name: q.name, channel: q.channel });
    if (q.volumeBasis === 'ANSWERED') out.answeredOnly.push(q.name);
  }
  return out;
}

export interface GenesysRow { queue: string; day: string; time: string; volume: number; ahtSec?: number; abandoned: number }

/** The aggregate answer as our rows: one per queue and 15 minutes of the organisation's clock, adding up media types and Genesys queues that share one of ours. */
export function aggregateRows(response: any, match: Map<string, OurQueue>, orgZone: string): GenesysRow[] {
  if (response?.results !== undefined && !Array.isArray(response.results)) throw new Error('Genesys sent totals in a shape this connector does not know.');
  const mover = slotMover(null, orgZone);
  const sums = new Map<string, { queue: string; day: string; slot: number; offered: number; abandoned: number; handled: number; handleMs: number }>();
  for (const result of response?.results ?? []) {
    const q = match.get(result?.group?.queueId);
    if (!q || !(MEDIA[q.channel] ?? []).includes(String(result.group.mediaType).toLowerCase())) continue;
    for (const d of result.data ?? []) {
      const start = Date.parse(String(d.interval).split('/')[0]);
      if (!Number.isFinite(start)) throw new Error(`Genesys sent a time this connector could not read: ${String(d.interval).slice(0, 80)}`);
      const day = new Date(start).toISOString().slice(0, 10), minute = Math.floor((start % DAY) / 60_000);
      const at = mover.moveFromOffset(day, minute, 0);
      const key = `${q.id}|${at.day}|${at.slot}`;
      const s = sums.get(key) ?? sums.set(key, { queue: q.id, day: at.day, slot: at.slot, offered: 0, abandoned: 0, handled: 0, handleMs: 0 }).get(key)!;
      for (const m of d.metrics ?? []) {
        const count = Number(m.stats?.count ?? 0);
        if (m.metric === 'nOffered') s.offered += count;
        if (m.metric === 'tAbandon') s.abandoned += count;
        if (m.metric === 'tHandle') { s.handled += count; s.handleMs += Number(m.stats?.sum ?? 0); }
      }
    }
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return [...sums.values()].filter((s) => s.offered > 0 || s.abandoned > 0).map((s) => ({
    queue: s.queue, day: s.day, time: `${pad(Math.floor(s.slot / 4))}:${pad((s.slot % 4) * 15)}`, volume: s.offered, abandoned: s.abandoned,
    ...(s.handled > 0 && s.handleMs > 0 ? { ahtSec: Math.max(1, Math.round(s.handleMs / s.handled / 1000)) } : {}),
  }));
}

async function totals(client: GenesysClient, match: Map<string, OurQueue>, orgZone: string, fromMs: number, toMs: number): Promise<GenesysRow[]> {
  const response = await client.post('/api/v2/analytics/conversations/aggregates/query', {
    interval: `${new Date(fromMs).toISOString()}/${new Date(toMs).toISOString()}`, granularity: 'PT15M', groupBy: ['queueId', 'mediaType'], metrics: ['nOffered', 'tHandle', 'tAbandon'],
  });
  return aggregateRows(response, match, orgZone);
}

const orgZoneOf = (tenantId: string) => withTenant(tenantId, (tx) => tx.one<{ timezone: string }>('SELECT timezone FROM tenants WHERE id = :t')).then((r) => r?.timezone ?? 'UTC');
const nothingMatched = (m: QueueMatch) => `No Genesys queue matches one of yours${m.unmatched.length ? ` (for example '${m.unmatched[0]}')` : ''}. Give your queue the same name, add the Genesys name as an alias, or use queue matching.`;
const IDENTITY = ['day', 'time', 'volume', 'ahtSec', 'abandoned'].map((f) => ({ targetField: f, sourcePath: f, transform: null }));

/**
 * A normal run re-reads the last 48 hours and saves them (writing an interval again replaces it). "Load history" reads from a chosen day a week at a time and stages it
 * for review, like every other history load.
 */
export async function pullGenesysHistory(connector: any, config: Record<string, any>, opts: { backfill?: boolean; fromDay?: string; fetchImpl?: FetchFn; now?: number } = {}): Promise<RunSummary> {
  const client = genesysClient(connector.id, config, opts.fetchImpl);
  const match = await matchQueues(connector, config, client);
  if (!match.byGenesysId.size) throw new Error(nothingMatched(match));
  const orgZone = await orgZoneOf(connector.tenantId);
  const now = opts.now ?? Date.now(), to = Math.ceil(now / QUARTER) * QUARTER;
  const skipped = match.unmatched.length ? `. ${match.unmatched.length} Genesys queue${match.unmatched.length === 1 ? ' is' : 's are'} not matched and left out` : '';

  if (!opts.backfill) {
    const rows = await totals(client, match.byGenesysId, orgZone, to - 2 * DAY, to);
    let saved = 0, rejected = 0;
    for (let i = 0; i < rows.length; i += 5000) {
      const r = await ingestLive(connector.tenantId, LiveRows.parse({ rows: rows.slice(i, i + 5000).map(({ queue, ...r }) => ({ ...r, queueId: queue })) }).rows, { record: false });
      saved += r.accepted; rejected += r.errors.length;
    }
    return { rowsIn: rows.length, rowsOk: saved, rowsRejected: rejected, message: rows.length ? `${saved} intervals saved from the last 48 hours${skipped}` : `Genesys had no calls for the last 48 hours${skipped}` };
  }

  const today = new Date(now).toISOString().slice(0, 10);
  const window = backfillStart(today, opts.fromDay, 8);
  if ('error' in window) throw new Error(window.error);
  let buffer: GenesysRow[] = [], read = 0, staged = 0, jobs = 0;
  const flush = async () => {
    if (!buffer.length) return;
    const out = await stageBackfillRows(connector, buffer as any, today, { label: `${connector.name}-history-${today}${jobs ? `-part${jobs + 1}` : ''}`, maps: IDENTITY });
    jobs++; staged += out.rowsMapped; buffer = [];
  };
  // one day early, so a zone ahead of UTC still gets the start of its first day
  for (let from = Date.parse(`${window.start}T00:00:00Z`) - DAY; from < to; from += 7 * DAY) {
    const rows = (await totals(client, match.byGenesysId, orgZone, from, Math.min(from + 7 * DAY, to))).filter((r) => r.day >= window.start);
    read += rows.length; buffer.push(...rows);
    if (buffer.length >= 100_000) await flush();
  }
  await flush();
  const span = backfillLabel(today, window.start);
  if (!jobs) return { rowsIn: 0, rowsOk: 0, rowsRejected: 0, partial: true, message: `Genesys had no calls for ${span}${skipped}` };
  return { rowsIn: read, rowsOk: staged, rowsRejected: 0, message: `Loaded ${staged.toLocaleString()} intervals from ${span} into ${jobs} staged import${jobs === 1 ? '' : 's'} for review${skipped}` };
}

// ---------------------------------------------------------------- agent status

/** On queue, the routing status says what the person is doing (idle, on a call...); off queue, their presence does (Break, Meal, Offline...). */
export function agentState(user: any): { state: string; reason: string; since: string | null } | null {
  const routing = user?.routingStatus?.status as string | undefined;
  if (routing && routing !== 'OFF_QUEUE') return { state: 'On Queue', reason: routing, since: user.routingStatus.startTime ?? null };
  const presence = user?.presence?.presenceDefinition?.systemPresence as string | undefined;
  return presence ? { state: presence, reason: '', since: user.presence.modifiedDate ?? null } : null;
}

async function matchAgents(connector: any, users: any[]) {
  const { employees, maps } = await withWorkspace(connector.tenantId, connector.workspaceId, async (tx) => ({
    employees: await tx.q<any>('SELECT id, employee_number, email FROM employees WHERE tenant_id = :t'),
    maps: await tx.q<any>(`SELECT source_id, target_id FROM integration_entity_maps WHERE tenant_id = :t AND connector_id = $1 AND entity_type = 'employee' AND target_id IS NOT NULL`, [connector.id]),
  }));
  const byId = new Map<string, any>(employees.map((e: any) => [e.id, e]));
  const byEmail = new Map<string, any>(employees.filter((e: any) => e.email).map((e: any) => [String(e.email).toLowerCase(), e]));
  const chosen = new Map<string, string>(maps.map((m: any) => [String(m.sourceId).toLowerCase(), m.targetId]));
  const matched: { user: any; employee: any }[] = [], unmatched: string[] = [];
  for (const user of users) {
    const email = String(user.email ?? '').toLowerCase();
    const via = chosen.get(String(user.id).toLowerCase()) ?? chosen.get(email);
    const employee = (via ? byId.get(via) : undefined) ?? (email ? byEmail.get(email) : undefined);
    if (employee) matched.push({ user, employee }); else unmatched.push(user.email ?? user.name ?? user.id);
  }
  return { matched, unmatched };
}

const USERS = '/api/v2/users?expand=presence,routingStatus&state=active';
const LOOK_BACK = 12 * 3_600_000;

/** Reads everyone's status now and saves only what changed since the last look. */
export async function pullGenesysAgents(connector: any, config: Record<string, any>, opts: { fetchImpl?: FetchFn; now?: number } = {}): Promise<RunSummary> {
  const users = await pages(genesysClient(connector.id, config, opts.fetchImpl), USERS);
  const { matched, unmatched } = await matchAgents(connector, users);
  if (!matched.length) throw new Error(`None of the ${users.length} Genesys users matches an employee. Employees need the same e-mail address, or use employee matching.`);
  const now = opts.now ?? Date.now();
  const last = new Map((await withTenant(connector.tenantId, (tx) => tx.q<any>(
    `SELECT DISTINCT ON (employee_id) employee_id, state, reason, at FROM agent_state_events WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) AND at > $2::timestamptz ORDER BY employee_id, at DESC`,
    [matched.map((m) => m.employee.id), new Date(now - LOOK_BACK).toISOString()]))).map((r: any) => [r.employeeId, r]));
  const events = matched.flatMap(({ user, employee }) => {
    const s = agentState(user);
    if (!s) return [];
    const prev: any = last.get(employee.id);
    if (prev && prev.state === s.state && (prev.reason ?? '') === s.reason) return [];
    const since = s.since ? Date.parse(s.since) : NaN;
    const usable = Number.isFinite(since) && since <= now && since > now - LOOK_BACK && (!prev || since > new Date(prev.at).getTime());
    return [{ employeeNumber: employee.employeeNumber as string, state: s.state, reason: s.reason || undefined, at: new Date(usable ? since : now).toISOString() }];
  });
  let rejected = 0;
  for (let i = 0; i < events.length; i += 2000) rejected += (await ingestAgentEvents(connector.tenantId, events.slice(i, i + 2000))).errors.length;
  // rowsOk counts the people read, so a quiet minute is not shown as a feed that has stopped
  return { rowsIn: users.length, rowsOk: matched.length, rowsRejected: rejected, message: `${events.length - rejected} status change${events.length - rejected === 1 ? '' : 's'} saved for ${matched.length} people${unmatched.length ? `. ${unmatched.length} Genesys users are not matched to an employee` : ''}` };
}

// ---------------------------------------------------------------- test button

/** Signs in and reads a little, saving nothing, so the setup can be checked before the first run. */
export async function testGenesys(connector: any, config: Record<string, any>, opts: { fetchImpl?: FetchFn; now?: number } = {}) {
  const client = genesysClient(connector.id, config, opts.fetchImpl);
  const problems: string[] = [];
  const some = (list: string[]) => list.slice(0, 5).map((n) => `'${n}'`).join(', ');
  if (connector.preset === 'GENESYS_CLOUD_AGENTS') {
    const users = await pages(client, USERS);
    const { matched, unmatched } = await matchAgents(connector, users);
    if (unmatched.length) problems.push(`${unmatched.length} Genesys users are not matched to an employee, for example ${some(unmatched)}. Give the employee the same e-mail address, or use employee matching.`);
    const sample = matched.slice(0, 5).map(({ user, employee }) => ({ employee: employee.employeeNumber, ...(agentState(user) ?? { state: 'no status sent', reason: '' }) }));
    return { columns: ['employee', 'state', 'reason'], rowCount: matched.length, sample, problems, summary: `Signed in. ${matched.length} of ${users.length} Genesys users match an employee. Nothing was saved.` };
  }
  const match = await matchQueues(connector, config, client);
  if (!match.byGenesysId.size) problems.push(nothingMatched(match));
  else if (match.unmatched.length) problems.push(`Not matched, so left out: ${some(match.unmatched)}${match.unmatched.length > 5 ? ` and ${match.unmatched.length - 5} more` : ''}.`);
  if (match.answeredOnly.length) problems.push(`${some(match.answeredOnly)} count${match.answeredOnly.length === 1 ? 's' : ''} "answered calls only", but Genesys sends all offered calls. Set the queue to count every call, or abandoned callers are counted twice.`);
  const to = Math.ceil((opts.now ?? Date.now()) / QUARTER) * QUARTER;
  const rows = match.byGenesysId.size ? await totals(client, match.byGenesysId, await orgZoneOf(connector.tenantId), to - DAY, to) : [];
  if (match.byGenesysId.size && !rows.length) problems.push('Genesys answered, but with no calls for the matched queues in the last 24 hours.');
  const names = new Map([...match.byGenesysId.values()].map((q) => [q.id, q.name]));
  const sample = rows.slice(0, 5).map((r) => ({ ...r, queue: names.get(r.queue) ?? r.queue }));
  return { columns: ['queue', 'day', 'time', 'volume', 'ahtSec', 'abandoned'], rowCount: rows.length, sample, problems, summary: `Signed in. ${match.byGenesysId.size} Genesys queues match yours; ${rows.length} intervals in the last 24 hours. Nothing was saved.` };
}
