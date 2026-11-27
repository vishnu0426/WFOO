/**
 * Ad hoc reports and the data-warehouse export.
 *   Reports    GET /adhoc/datasets, POST /adhoc/run, POST /adhoc/csv, GET/POST /adhoc/saved, DELETE /adhoc/saved/:id
 *   Export     GET /export/datasets, GET /export/:dataset?from&to&format=ndjson|csv     (for a warehouse or BI tool; works with an API key that has the dataset's read scope)
 * Both use the fixed datasets in reportBuilder.ts: nothing a caller sends is ever put into the SQL as text.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.ts';
import { me, permissionsFor, requires, requiresAny } from '../auth.ts';
import { audit } from '../audit.ts';
import { HttpError, bad, isoDay, notFound, parse } from '../http.ts';
import { compileReport, DATASETS, dataset, FUNCS, OPS, shapeRows, SpecError, toCsv, type Spec } from './reportBuilder.ts';

export const adhoc = Router();
export const warehouse = Router();
const uuid = z.string().uuid();

/** What a person needs to be allowed to read each dataset (an API key needs the same scope). */
const NEEDS: Record<string, string> = { employees: 'workforce:read', shifts: 'schedule:read', time_off: 'workforce:read', history: 'data:read', adherence: 'intraday:read', forecast: 'forecast:read' };
async function mayRead(req: any, ds: string): Promise<boolean> {
  const p = me(req), need = NEEDS[ds] ?? 'workforce:read';
  const have = p.scopes ? new Set<string>(p.scopes) : await permissionsFor(p.tenantId, p.role);
  return have.has(need);
}
const refuse = (ds: string) => new HttpError(403, 'FORBIDDEN', `Your role is not allowed to read ${dataset(ds)?.label ?? ds} (needs ${NEEDS[ds] ?? 'workforce:read'}).`);

const SpecZ = z.object({
  dataset: z.string().max(40), columns: z.array(z.string().max(40)).max(40).optional(),
  filters: z.array(z.object({ col: z.string().max(40), op: z.enum(OPS), value: z.unknown().optional() })).max(20).optional(),
  groupBy: z.array(z.string().max(40)).max(6).optional(),
  measures: z.array(z.object({ fn: z.enum(FUNCS), col: z.string().max(40).optional(), as: z.string().max(40).optional() })).max(8).optional(),
  sort: z.array(z.object({ col: z.string().max(40), dir: z.enum(['asc', 'desc']).optional() })).max(4).optional(), limit: z.number().int().optional(),
});

async function run(tenantId: string, spec: Spec) {
  let compiled;
  try { compiled = compileReport(spec); } catch (e) { if (e instanceof SpecError) throw bad(e.message); throw e; }
  const rows = await withTenant(tenantId, (tx) => tx.q<Record<string, unknown>>(compiled.sql, compiled.params));
  return { columns: compiled.columns, ...shapeRows(rows, compiled.columns, compiled.limit), limit: compiled.limit };
}

adhoc.get('/datasets', requires('workforce:read'), async (req, res) => {
  const out = [];
  for (const d of DATASETS) if (await mayRead(req, d.id)) out.push({ id: d.id, label: d.label, about: d.about, columns: d.cols.map(({ id, label, type }) => ({ id, label, type })) });
  res.json({ datasets: out, ops: OPS, functions: FUNCS });
});

adhoc.post('/run', requires('workforce:read'), async (req, res) => {
  const spec = parse(SpecZ, req.body) as Spec;
  if (!(await mayRead(req, spec.dataset))) throw refuse(spec.dataset);
  res.json(await run(me(req).tenantId, spec));
});

adhoc.post('/csv', requires('workforce:read'), async (req, res) => {
  const spec = parse(SpecZ, req.body) as Spec;
  if (!(await mayRead(req, spec.dataset))) throw refuse(spec.dataset);
  const r = await run(me(req).tenantId, spec);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8').setHeader('Content-Disposition', `attachment; filename="report-${spec.dataset}.csv"`).send(toCsv(r.rows, r.columns));
});

adhoc.get('/saved', requires('workforce:read'), async (req, res) => {
  res.json(await withTenant(me(req).tenantId, (tx) => tx.q('SELECT id, name, spec, created_by, created_at FROM adhoc_reports WHERE tenant_id = :t ORDER BY name')));
});
adhoc.post('/saved', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(z.object({ name: z.string().trim().min(1).max(80), spec: SpecZ }), req.body);
  if (!(await mayRead(req, b.spec.dataset))) throw refuse(b.spec.dataset);
  try { compileReport(b.spec as Spec); } catch (e) { if (e instanceof SpecError) throw bad(e.message); throw e; }
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    const r = await tx.one<any>('INSERT INTO adhoc_reports (tenant_id, name, spec, created_by) VALUES (:t, $1, $2::jsonb, $3) RETURNING id, name, spec', [b.name, JSON.stringify(b.spec), p.name]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'ADHOC_REPORT', entityId: r!.id, entityName: b.name, after: b.spec });
    return r;
  }));
});
adhoc.delete('/saved/:id', requires('workforce:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const r = await tx.one<any>('DELETE FROM adhoc_reports WHERE tenant_id = :t AND id = $1 RETURNING name', [id]);
    if (!r) throw notFound('Report');
    await audit(tx, p, req, { action: 'DELETE', entityType: 'ADHOC_REPORT', entityId: id, entityName: r.name });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- warehouse export

const PAGE = 20_000, MAX_DAYS = 31, MAX_ROWS = 2_000_000;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

const ANY_READ = requiresAny('workforce:read', 'data:read', 'schedule:read', 'intraday:read', 'forecast:read');       // which dataset is checked inside
warehouse.get('/datasets', ANY_READ, async (req, res) => {
  const out = [];
  for (const d of DATASETS) if (await mayRead(req, d.id)) out.push({ id: d.id, label: d.label, about: d.about, sliceBy: d.dateCol ? 'from and to (at most 31 days a request)' : 'the whole table', columns: d.cols.map(({ id, type }) => ({ id, type })) });
  res.json({ datasets: out, formats: ['ndjson', 'csv'], note: 'Take a table in slices: call once per day range, and keep the last "to" you took. Rows are in a fixed order.' });
});

warehouse.get('/:dataset', ANY_READ, async (req, res) => {
  const p = me(req), d = dataset(String(req.params.dataset));
  if (!d) throw notFound('Dataset');
  if (!(await mayRead(req, d.id))) throw refuse(d.id);
  const q = parse(z.object({ from: z.string().regex(isoDay).optional(), to: z.string().regex(isoDay).optional(), format: z.enum(['ndjson', 'csv']).default('ndjson') }), req.query);
  const filters: Spec['filters'] = [];
  const dateId = d.dateCol ? d.cols.find((c) => c.sql === d.dateCol)?.id : undefined;
  if (d.dateCol) {
    if (!q.from || !q.to) throw bad(`${d.label} is taken in slices: give from and to (YYYY-MM-DD).`);
    if (q.to < q.from) throw bad('to is before from.');
    if (days(q.from, q.to) > MAX_DAYS) throw bad(`At most ${MAX_DAYS} days a request. Ask again for the next slice.`);
    filters.push({ col: dateId!, op: 'between', value: [q.from, q.to] });
  }
  const spec: Spec = { dataset: d.id, filters, limit: 1 };
  const base = compileReport(spec);
  const sql = base.sql.replace(/ LIMIT \d+$/, '');
  const csv = q.format === 'csv';
  res.setHeader('Content-Type', csv ? 'text/csv; charset=utf-8' : 'application/x-ndjson').setHeader('Content-Disposition', `attachment; filename="${d.id}${q.from ? `-${q.from}-${q.to}` : ''}.${csv ? 'csv' : 'ndjson'}"`);
  if (csv) res.write(toCsv([], base.columns).replace(/\r\n$/, '\r\n'));
  let offset = 0, total = 0;
  for (;;) {                                                           // a page at a time, each its own short transaction: a slow reader never holds the database
    const rows = await withTenant(p.tenantId, (tx) => tx.q<Record<string, unknown>>(`${sql} LIMIT ${PAGE} OFFSET ${offset}`, base.params));
    if (!rows.length) break;
    const shaped = shapeRows(rows, base.columns, PAGE + 1).rows;
    res.write(csv ? toCsv(shaped, base.columns).split('\r\n').slice(1).join('\r\n') : shaped.map((r) => JSON.stringify(r)).join('\n') + '\n');
    total += rows.length; offset += rows.length;
    if (rows.length < PAGE) break;
    if (total >= MAX_ROWS) { if (!csv) res.write(JSON.stringify({ _truncated: true, rows: total }) + '\n'); break; }
  }
  res.end();
  void audit;
});
