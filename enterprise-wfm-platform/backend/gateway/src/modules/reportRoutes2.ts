/**
 * The report builder and the data access for BI tools.
 *   Builder   GET /adhoc/datasets, POST /adhoc/run, POST /adhoc/csv, GET/POST /adhoc/saved, PUT/DELETE /adhoc/saved/:id          (needs report:build; sharing needs report:share)
 *   Export    GET /export/datasets, /export/ping, /export/:dataset, /export/:dataset/totals, /export/:dataset/changes,
 *             GET /export/live/adherence, /export/live/staffing
 *   OData     GET /odata, /odata/$metadata, /odata/:dataset            (Power BI, Excel and Grafana's OData readers; the API key is the password)
 * Export and OData are the licensed BI access: a person needs report:bi, an API key needs the Reporting licence and the dataset's read scope.
 * Everything uses the fixed datasets in reportBuilder.ts: nothing a caller sends is ever put into the SQL as text.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { raw, withTenant } from '../db.ts';
import { authenticate, getTenantEnabledModules, me, permsOf, requires, type Principal } from '../auth.ts';
import { audit } from '../audit.ts';
import { HttpError, bad, isoDay, notFound, parse } from '../http.ts';
import { todayIn } from './forecast/service.ts';
import { compileReport, DATASETS, dataset, FUNCS, GRAINS, OPS, shapeRows, SpecError, toCsv, type Dataset, type Spec } from './reportBuilder.ts';
import { DATASET_NEEDS, may, mayReadDataset, recordExport, runSpec, savedFor, tzOf } from './reporting/service.ts';
import { computeLite, coverageFor } from './intradayRoutes.ts';

export const adhoc = Router();
export const warehouse = Router();
export const odata = Router();
const uuid = z.string().uuid();
const day = z.string().regex(isoDay);

const refuse = (d: Dataset) => new HttpError(403, 'FORBIDDEN', `Your role is not allowed to read ${d.label} (needs ${DATASET_NEEDS[d.id] ?? 'workforce:read'}).`);
const compile = (spec: Spec) => { try { return compileReport(spec); } catch (e) { if (e instanceof SpecError) throw bad(e.message); throw e; } };

const SpecZ = z.object({
  dataset: z.string().max(40), columns: z.array(z.string().max(40)).max(40).optional(),
  filters: z.array(z.object({ col: z.string().max(40), op: z.enum(OPS), value: z.unknown().optional() })).max(20).optional(),
  groupBy: z.array(z.string().max(40)).max(6).optional(),
  measures: z.array(z.object({ fn: z.enum(FUNCS), col: z.string().max(40).optional(), over: z.string().max(40).optional(), as: z.string().max(40).optional() })).max(8).optional(),
  dateGrain: z.array(z.object({ col: z.string().max(40), grain: z.enum(GRAINS) })).max(6).optional(),
  chart: z.enum(['table', 'bar', 'line']).optional(),
  sort: z.array(z.object({ col: z.string().max(40), dir: z.enum(['asc', 'desc']).optional() })).max(4).optional(), limit: z.number().int().optional(),
});

// ---------------------------------------------------------------- the builder

adhoc.get('/datasets', requires('report:build'), async (req, res) => {
  const out = [];
  for (const d of DATASETS) if (await mayReadDataset(me(req), d.id)) out.push({ id: d.id, label: d.label, about: d.about, columns: d.cols.map(({ id, label, type }) => ({ id, label, type })) });
  res.json({ datasets: out, ops: OPS, functions: FUNCS, grains: GRAINS });
});

adhoc.post('/run', requires('report:build'), async (req, res) => {
  res.json(await runSpec(me(req), parse(SpecZ, req.body) as Spec));
});

adhoc.post('/csv', requires('report:build'), async (req, res) => {
  const p = me(req), spec = parse(SpecZ, req.body) as Spec;
  const r = await runSpec(p, spec);
  await recordExport(p.tenantId, { actor: p.name, channel: 'SCREEN', report: `builder:${spec.dataset}`, format: 'CSV', rows: r.rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8').setHeader('Content-Disposition', `attachment; filename="report-${spec.dataset}.csv"`).send(toCsv(r.rows, r.columns));
});

const SavedBody = z.object({
  name: z.string().trim().min(1).max(80), spec: SpecZ,
  visibility: z.enum(['PRIVATE', 'ROLES', 'EVERYONE']).default('PRIVATE'), sharedRoles: z.array(z.string().max(40)).max(60).default([]),
});

/** Only the owner, or someone who manages reports, may change or delete a saved report. */
const mayChange = async (p: Principal, ownerId: string | null) => ownerId === p.userId || may(p, 'report:manage');

async function checkSaved(p: Principal, b: z.infer<typeof SavedBody>, before?: { visibility: string; sharedRoles: string[] }) {
  const d = dataset(b.spec.dataset);
  if (d && !(await mayReadDataset(p, d.id))) throw refuse(d);
  compile(b.spec as Spec);
  const same = before && before.visibility === b.visibility && [...before.sharedRoles].sort().join() === [...b.sharedRoles].sort().join();
  if (b.visibility !== 'PRIVATE' && !same && !(await may(p, 'report:share'))) throw new HttpError(403, 'FORBIDDEN', 'Your role is not allowed to share reports with other people (needs report:share).');
  if (b.visibility === 'ROLES' && !b.sharedRoles.length) throw bad('Choose at least one role to share with.');
}

adhoc.get('/saved', requires('report:read'), async (req, res) => {
  const p = me(req);
  const list = await withTenant(p.tenantId, (tx) => savedFor(tx, p));
  const manager = await may(p, 'report:manage');
  const out = [];
  for (const s of list) if (await mayReadDataset(p, s.spec.dataset)) out.push({ ...s, mine: s.createdById === p.userId, canChange: manager || s.createdById === p.userId });
  res.json(out);
});

adhoc.post('/saved', requires('report:build'), async (req, res) => {
  const p = me(req), b = parse(SavedBody, req.body);
  await checkSaved(p, b);
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    if (await tx.one('SELECT 1 FROM adhoc_reports WHERE tenant_id = :t AND lower(name) = lower($1) AND created_by_id = $2', [b.name, p.userId])) throw new HttpError(409, 'DUPLICATE', 'You already have a report with that name.');
    const r = await tx.one<any>(
      `INSERT INTO adhoc_reports (tenant_id, name, spec, created_by, created_by_id, visibility, shared_roles) VALUES (:t, $1, $2::jsonb, $3, $4, $5, $6) RETURNING id, name, spec, visibility, shared_roles`,
      [b.name, JSON.stringify(b.spec), p.name, p.userId, b.visibility, b.visibility === 'ROLES' ? b.sharedRoles : []]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'ADHOC_REPORT', entityId: r!.id, entityName: b.name, after: b });
    return r;
  }));
});

adhoc.put('/saved/:id', requires('report:build'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(SavedBody, req.body);
  const before = (await withTenant(p.tenantId, (tx) => savedFor(tx, p, id)))[0];
  if (!before) throw notFound('Report');
  if (!(await mayChange(p, before.createdById))) throw new HttpError(403, 'FORBIDDEN', 'Only the person who made this report, or someone who manages reports, can change it. Save your own copy instead.');
  await checkSaved(p, b, before);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const r = await tx.one<any>(
      `UPDATE adhoc_reports SET name = $2, spec = $3::jsonb, visibility = $4, shared_roles = $5, updated_at = now() WHERE tenant_id = :t AND id = $1 RETURNING id, name, spec, visibility, shared_roles`,
      [id, b.name, JSON.stringify(b.spec), b.visibility, b.visibility === 'ROLES' ? b.sharedRoles : []]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'ADHOC_REPORT', entityId: id, entityName: b.name, before, after: b });
    return r;
  }));
});

adhoc.delete('/saved/:id', requires('report:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const before = (await withTenant(p.tenantId, (tx) => savedFor(tx, p, id)))[0];
  if (!before) throw notFound('Report');
  if (!(await mayChange(p, before.createdById))) throw new HttpError(403, 'FORBIDDEN', 'Only the person who made this report, or someone who manages reports, can delete it.');
  await withTenant(p.tenantId, async (tx) => {
    await tx.exec('DELETE FROM adhoc_reports WHERE tenant_id = :t AND id = $1', [id]);
    await tx.exec("DELETE FROM report_schedules WHERE org_id = :t AND report = $1", [`ADHOC:${id}`]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'ADHOC_REPORT', entityId: id, entityName: before.name });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- BI access: who

async function biAccess(req: Request, _res: Response, next: NextFunction) {
  try {
    const p = me(req);
    if (p.scopes) {
      const [lic] = await raw('SELECT id FROM wfm.licenses WHERE tenant_id = $1 LIMIT 1', [p.tenantId]);
      if (lic && !(await getTenantEnabledModules(p.tenantId)).includes('REPORTING')) throw new HttpError(403, 'NOT_LICENSED', 'BI data access is part of the Reporting licence, which this organisation does not have.');
    } else if (!(await permsOf(p)).has('report:bi')) {
      throw new HttpError(403, 'FORBIDDEN', 'Your role is not allowed to use BI data access (needs report:bi).');
    }
    next();
  } catch (e) { next(e); }
}

async function readable(p: Principal, id: string): Promise<Dataset> {
  const d = dataset(id);
  if (!d) throw notFound('Dataset');
  if (!(await mayReadDataset(p, d.id))) throw refuse(d);
  return d;
}
const dateColumn = (d: Dataset) => (d.dateCol ? d.cols.find((c) => c.sql === d.dateCol)?.id : undefined);

// ---------------------------------------------------------------- warehouse export

const PAGE = 20_000, MAX_DAYS = 31, MAX_ROWS = 2_000_000;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/** The columns of each dataset that can be added up. Percentages are left out: they are worked out from the two totals. */
export const ADDITIVE: Record<string, string[]> = {
  shifts: ['hours'], time_off: ['days'], history: ['volume', 'abandoned', 'answered', 'answered_in_target'], adherence: ['scheduled_min', 'adherent_min'],
  forecast: ['forecast'], punches: ['hours'], exceptions: ['minutes'], swaps: [], offers: [], agent_states: [], audit: [],
};
/** Datasets whose changed days are recorded (see migration 114). */
const TRACKED = new Set(['history', 'shifts', 'time_off', 'adherence', 'forecast', 'employees', 'punches', 'agent_states', 'exceptions']);

warehouse.use(biAccess);

warehouse.get('/datasets', async (req, res) => {
  const out = [];
  for (const d of DATASETS) {
    if (!(await mayReadDataset(me(req), d.id))) continue;
    out.push({ id: d.id, label: d.label, about: d.about, sliceBy: d.dateCol ? `from and to (at most ${MAX_DAYS} days a request)` : 'the whole table', dateColumn: dateColumn(d) ?? null, totals: ADDITIVE[d.id] ?? null, tracksChanges: TRACKED.has(d.id), columns: d.cols.map(({ id, type }) => ({ id, type })) });
  }
  res.json({ datasets: out, formats: ['ndjson', 'csv'], note: 'Take a table in slices: call once per day range. To keep a copy up to date, ask /export/{dataset}/changes?since=... and reload only the days it lists.' });
});

/** "Test connection": the key is good, who it belongs to and what it can read. */
warehouse.get('/ping', async (req, res) => {
  const p = me(req);
  const [t] = await raw<{ name: string }>('SELECT name FROM tenants WHERE id = $1', [p.tenantId]);
  const can = [];
  for (const d of DATASETS) if (await mayReadDataset(p, d.id)) can.push(d.id);
  res.json({ ok: true, organisation: t?.name ?? '', signedInAs: p.name, datasets: can, time: new Date().toISOString() });
});

warehouse.get('/live/adherence', async (req, res) => {
  const p = me(req), q = parse(z.object({ groupId: uuid }), req.query);
  if (!(await may(p, 'intraday:read'))) throw new HttpError(403, 'FORBIDDEN', 'Live adherence needs intraday:read.');
  const tz = await withTenant(p.tenantId, async (tx) => { if (!(await tx.one('SELECT 1 FROM wfm_groups WHERE tenant_id = :t AND id = $1', [q.groupId]))) throw notFound('Group'); return tzOf(tx, q.groupId); });
  const r = await computeLite(p.tenantId, q.groupId, todayIn(tz));
  res.json({
    asOf: new Date().toISOString(), timezone: tz,
    agents: r.agents.map((a) => ({ employeeNumber: a.employeeNumber, name: a.name, team: a.team, scheduled: a.scheduled, actual: a.actual, status: a.status, outMinutes: a.outMinutes, dayPercent: a.dayPercent })),
  });
});

warehouse.get('/live/staffing', async (req, res) => {
  const p = me(req), q = parse(z.object({ groupId: uuid }), req.query);
  if (!(await may(p, 'intraday:read'))) throw new HttpError(403, 'FORBIDDEN', 'Live staffing needs intraday:read.');
  const c = await coverageFor(p.tenantId, { groupId: q.groupId });
  if (!c.ready) return void res.json({ asOf: new Date().toISOString(), ready: false, reason: c.reason, intervals: [] });
  res.json({ asOf: new Date().toISOString(), ready: true, day: c.day, timezone: c.timezone, intervals: c.slots.map((s: any) => ({ time: s.time, forecast: s.forecast, actual: s.actual ?? null, required: s.required, scheduled: s.scheduled })) });
});

warehouse.get('/:dataset/totals', async (req, res) => {
  const p = me(req), d = await readable(p, String(req.params.dataset));
  const sums = ADDITIVE[d.id], date = dateColumn(d);
  if (!sums || !date) throw bad(`${d.label} has no daily totals: take its rows instead.`);
  const q = parse(z.object({ from: day, to: day, per: z.enum(GRAINS).default('day'), by: z.string().max(120).optional() }), req.query);
  if (q.to < q.from) throw bad('to is before from.');
  if (days(q.from, q.to) > 366) throw bad('At most 366 days of totals a request.');
  const by = (q.by ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const spec: Spec = { dataset: d.id, filters: [{ col: date, op: 'between', value: [q.from, q.to] }], groupBy: [date, ...by], dateGrain: [{ col: date, grain: q.per }], measures: [{ fn: 'count' }, ...sums.map((c) => ({ fn: 'sum' as const, col: c, as: c }))], limit: 10_000 };
  const r = await runSpec(p, spec);
  await recordExport(p.tenantId, { actor: p.name, channel: 'API', report: `totals:${d.id}`, format: 'JSON', rows: r.rows.length });
  res.json({ dataset: d.id, per: q.per, from: q.from, to: q.to, truncated: r.truncated, rows: r.rows });
});

warehouse.get('/:dataset/changes', async (req, res) => {
  const p = me(req), d = await readable(p, String(req.params.dataset));
  if (!TRACKED.has(d.id)) throw bad(`Changes are not recorded for ${d.label}: reload it whole.`);
  const q = parse(z.object({ since: z.string().datetime({ offset: true }) }), req.query);
  const r = await withTenant(p.tenantId, async (tx) => ({
    // the next "since" is set a little back, so a change that was still being saved while this ran is not missed
    asOf: (await tx.one<{ t: string }>(`SELECT to_char((now() - interval '2 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t`))!.t,
    days: (await tx.q<{ day: string }>('SELECT day::text AS day FROM bi_changes WHERE tenant_id = :t AND dataset = $1 AND changed_at > $2::timestamptz ORDER BY day', [d.id, q.since])).map((x) => x.day),
  }));
  const whole = !d.dateCol;
  res.json({ dataset: d.id, since: q.since, nextSince: r.asOf, reloadWholeTable: whole && r.days.length > 0, days: whole ? [] : r.days, note: 'For each day listed, delete your rows for that day and load it again: this covers added, changed and deleted rows.' });
});

warehouse.get('/:dataset', async (req, res) => {
  const p = me(req), d = await readable(p, String(req.params.dataset));
  const q = parse(z.object({ from: day.optional(), to: day.optional(), format: z.enum(['ndjson', 'csv']).default('ndjson') }), req.query);
  const filters: Spec['filters'] = [];
  const dateId = dateColumn(d);
  if (dateId) {
    if (!q.from || !q.to) throw bad(`${d.label} is taken in slices: give from and to (YYYY-MM-DD).`);
    if (q.to < q.from) throw bad('to is before from.');
    if (days(q.from, q.to) > MAX_DAYS) throw bad(`At most ${MAX_DAYS} days a request. Ask again for the next slice.`);
    filters.push({ col: dateId, op: 'between', value: [q.from, q.to] });
  }
  const base = compile({ dataset: d.id, filters, limit: 1 });
  const sql = base.sql.replace(/ LIMIT \d+$/, '');
  const csv = q.format === 'csv';
  res.setHeader('Content-Type', csv ? 'text/csv; charset=utf-8' : 'application/x-ndjson').setHeader('Content-Disposition', `attachment; filename="${d.id}${q.from ? `-${q.from}-${q.to}` : ''}.${csv ? 'csv' : 'ndjson'}"`);
  if (csv) res.write(toCsv([], base.columns));
  let offset = 0, total = 0, error: string | null = null;
  try {
    for (;;) {                                                           // a page at a time, each its own short transaction: a slow reader never holds the database
      const rows = await withTenant(p.tenantId, (tx) => tx.q<Record<string, unknown>>(`${sql} LIMIT ${PAGE} OFFSET ${offset}`, base.params));
      if (!rows.length) break;
      const shaped = shapeRows(rows, base.columns, PAGE + 1).rows;
      res.write(csv ? toCsv(shaped, base.columns).split('\r\n').slice(1).join('\r\n') : shaped.map((r) => JSON.stringify(r)).join('\n') + '\n');
      total += rows.length; offset += rows.length;
      if (rows.length < PAGE) break;
      if (total >= MAX_ROWS) { if (!csv) res.write(JSON.stringify({ _truncated: true, rows: total }) + '\n'); break; }
    }
  } catch (e) { error = (e as Error).message.slice(0, 200); throw e; } finally {
    await recordExport(p.tenantId, { actor: p.name, channel: 'API', report: d.id, format: q.format.toUpperCase(), rows: total, error });
  }
  res.end();
});

// ---------------------------------------------------------------- OData v4 (read only)

const ODATA_PAGE = 5000;
const EDM = { text: 'Edm.String', number: 'Edm.Double', date: 'Edm.Date', bool: 'Edm.Boolean' } as const;
const baseUrl = (req: Request) => `${(process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')}${req.baseUrl}`;

// Power BI and Excel sign in with "Basic": the password is the API key (the user name is ignored). Only API keys are accepted here, never a person's session.
odata.use((req, res, next) => {
  const h = req.headers.authorization ?? '';
  const key = h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString('utf8').split(':').slice(1).join(':') : h.replace(/^Bearer\s+/i, '');
  if (!key.startsWith('wfm_')) { res.setHeader('WWW-Authenticate', 'Basic realm="AgnoWFM data feed"'); return next(new HttpError(401, 'UNAUTHENTICATED', 'Give an API key as the password.')); }
  req.headers.authorization = `Bearer ${key}`;
  res.setHeader('OData-Version', '4.0');
  void authenticate(req, res, next);
});
odata.use(biAccess);

odata.get('/', async (req, res) => {
  const value = [];
  for (const d of DATASETS) if (await mayReadDataset(me(req), d.id)) value.push({ name: d.id, kind: 'EntitySet', url: d.id });
  res.json({ '@odata.context': `${baseUrl(req)}/$metadata`, value });
});

odata.get('/$metadata', async (req, res) => {
  const list = [];
  for (const d of DATASETS) if (await mayReadDataset(me(req), d.id)) list.push(d);
  const types = list.map((d) => `<EntityType Name="${d.id}_row"><Key><PropertyRef Name="row_id"/></Key><Property Name="row_id" Type="Edm.Int64" Nullable="false"/>${d.cols.map((c) => `<Property Name="${c.id}" Type="${EDM[c.type]}"/>`).join('')}</EntityType>`).join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="utf-8"?><edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices><Schema Namespace="AgnoWFM" xmlns="http://docs.oasis-open.org/odata/ns/edm">${types}<EntityContainer Name="Data">${list.map((d) => `<EntitySet Name="${d.id}" EntityType="AgnoWFM.${d.id}_row"/>`).join('')}</EntityContainer></Schema></edmx:DataServices></edmx:Edmx>`);
});

/** The part of $filter that is understood: comparisons joined by "and". Anything else is refused, never ignored. */
export function odataFilter(text: string, d: Dataset): NonNullable<Spec['filters']> {
  const OP: Record<string, '=' | '!=' | '>' | '>=' | '<' | '<='> = { eq: '=', ne: '!=', gt: '>', ge: '>=', lt: '<', le: '<=' };
  const out: NonNullable<Spec['filters']> = [];
  const re = /\s*\(*\s*([a-z_]+)\s+(eq|ne|gt|ge|lt|le)\s+('(?:[^']|'')*'|\d{4}-\d{2}-\d{2}|-?\d+(?:\.\d+)?|true|false)\s*\)*\s*(and\b|$)/y;
  let at = 0;
  while (at < text.length) {
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m || !d.cols.some((c) => c.id === m[1])) throw bad('Only comparisons (eq, ne, gt, ge, lt, le) joined by "and" are supported in $filter.');
    const v = m[3];
    out.push({ col: m[1], op: OP[m[2]], value: v.startsWith("'") ? v.slice(1, -1).replace(/''/g, "'") : v });
    at = re.lastIndex;
  }
  return out;
}

odata.get('/:dataset', async (req, res) => {
  const p = me(req), d = await readable(p, String(req.params.dataset));
  const q = req.query as Record<string, string | undefined>;
  const whole = (v: string | undefined, fallback: number) => { if (v === undefined) return fallback; const n = Number(v); if (!Number.isInteger(n) || n < 0) throw bad('$top and $skip are whole numbers.'); return n; };
  const skip = whole(q.$skip, 0), top = whole(q.$top, Number.MAX_SAFE_INTEGER), take = Math.min(top, ODATA_PAGE);
  if (skip > MAX_ROWS) throw bad(`At most ${MAX_ROWS} rows can be paged through. Narrow it with $filter on a date.`);
  const select = q.$select ? q.$select.split(',').map((s) => s.trim()).filter((s) => s && s !== 'row_id') : undefined;
  const base = compile({ dataset: d.id, columns: select, filters: q.$filter ? odataFilter(String(q.$filter), d) : [], limit: 1 });
  const bare = base.sql.replace(/ LIMIT \d+$/, '');
  const { rows, count } = await withTenant(p.tenantId, async (tx) => ({
    rows: take ? await tx.q<Record<string, unknown>>(`${bare} LIMIT ${take + 1} OFFSET ${skip}`, base.params) : [],
    count: q.$count === 'true' ? Number((await tx.one<{ n: string }>(`SELECT count(*) AS n FROM (${bare}) x`, base.params))!.n) : null,
  }));
  const value = rows.slice(0, take).map((r, i) => ({ row_id: skip + i + 1, ...Object.fromEntries(base.columns.map((c, j) => { const v = r[`c${j + 1}`] ?? null; return [c.id, v !== null && c.type === 'number' ? Number(v) : v]; })) }));
  const body: Record<string, unknown> = { '@odata.context': `${baseUrl(req)}/$metadata#${d.id}`, ...(count === null ? {} : { '@odata.count': count }), value };
  if (rows.length > take && top > take) {
    const next = new URLSearchParams(Object.entries(q).filter(([, v]) => typeof v === 'string') as [string, string][]);
    next.set('$skip', String(skip + take));
    if (q.$top !== undefined) next.set('$top', String(top - take));
    body['@odata.nextLink'] = `${baseUrl(req)}/${d.id}?${next}`;
  }
  await recordExport(p.tenantId, { actor: p.name, channel: 'ODATA', report: d.id, format: 'JSON', rows: value.length });
  res.json(body);
});
