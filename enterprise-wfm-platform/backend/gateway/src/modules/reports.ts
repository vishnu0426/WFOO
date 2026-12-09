/**
 * Reports.
 *   GET  /catalog, POST /view (screen), POST /run (older table shape), POST /export (CSV, Excel, PDF; large ones in the background)
 *   GET  /filters, /dashboard, /definitions, /mine, /exports (who took data out), /jobs, /jobs/:id/download
 *   Saved filters and stars: GET /views/:report, POST /views, DELETE /views/:id
 *   Timetables: GET/POST /schedules, PUT/DELETE /schedules/:id, POST /schedules/:id/run-now, GET /schedules/:id/runs, GET /runs/:id/download
 *   POST /contact-results: measured answered, answered-within-target and speed of answer, from the phone system
 *
 * A ready report needs report:read plus the permission for its data. A timetabled report runs as the person who set it up, with what they may see on the day it runs.
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { raw, scopeStore, withTenant } from '../db.ts';
import { groupScopeFor, me, permsOf, requires, requiresAny, type Principal, type Role } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, HttpError, isoDay, notFound, parse } from '../http.ts';
import { publish } from '../infra.ts';
import { notify } from '../notify.ts';
import { nextRun, RANGES } from './reportTime.ts';
import { queueMessage } from './channels.ts';
import { assertSafeUrl } from './developer.ts';
import { CATALOG, branding, fileName, formatAllowed, makeFile, may, MIME, recordExport, reportById, reportNeeds, resolveParams, runReport, runSpec, savedFor, toTable, tzOf, type Format, type RunInput, type Table } from './reporting/service.ts';
import { matches } from './reporting/math.ts';
import { MAX_ROWS } from './reporting/core.ts';

export const reports = Router();
const uuid = z.string().uuid();
const anyReport = requiresAny('report:read', 'workforce:read', 'schedule:read', 'forecast:read', 'intraday:read', 'data:read');   // which report is checked inside
const rangeLabel = (r: string) => r.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const InputShape = {
  groupId: uuid.nullable().optional(), teamId: uuid.nullable().optional(), employeeId: uuid.nullable().optional(), queueId: uuid.nullable().optional(),
  range: z.enum(RANGES).nullable().optional(), from: z.string().regex(isoDay).nullable().optional(), to: z.string().regex(isoDay).nullable().optional(),
  grain: z.enum(['day', 'week', 'month']).nullable().optional(), by: z.string().max(30).nullable().optional(), compare: z.boolean().optional(),
};
const RunBody = z.object({ report: z.string().max(80), ...InputShape }).refine((b) => b.report.startsWith('ADHOC:') || b.range || (b.from && b.to), { message: 'Give a named range or both dates' });

/** A ready or saved report as one table, with what it is called and the dates it covered. */
async function tableOf(p: Principal, report: string, input: RunInput) {
  if (report.startsWith('ADHOC:')) {
    const saved = (await withTenant(p.tenantId, (tx) => savedFor(tx, p, parse(uuid, report.slice(6)))))[0];
    if (!saved) throw notFound('Saved report');
    const out = await runSpec(p, saved.spec);
    const today = new Date().toISOString().slice(0, 10);
    return { id: 'report', label: saved.name, title: saved.name, from: today, to: today, tz: out.tz, table: toTable(out.columns, out.rows), keys: out.columns.map((c) => c.id), rows: out.rows as any[], pdf: true };
  }
  const r = await runReport(p, report, input);
  return { id: r.report, label: r.label, title: r.label, from: r.from, to: r.to, tz: r.tz, table: toTable(r.columns, r.rows), keys: r.columns.map((c) => c.key), rows: r.rows as any[], pdf: formatAllowed(r.report, 'PDF') };
}

const send = (res: Response, format: Format, name: string, file: Buffer) => void res.setHeader('Content-Type', MIME[format]).setHeader('Content-Disposition', `attachment; filename="${name}"`).send(file);

// ---------------------------------------------------------------- what there is

reports.get('/catalog', anyReport, async (req, res) => {
  const p = me(req), have = await permsOf(p);
  const mine = CATALOG.filter((r) => reportNeeds(p, r.needs).every((x) => have.has(x)));
  const extra = p.apiKey ? { saved: [], favourites: [] } : await withTenant(p.tenantId, async (tx) => ({
    saved: have.has('report:read') ? (await savedFor(tx, p)).filter((s) => s.spec?.dataset).map((s) => ({ id: s.id, name: s.name, createdBy: s.createdBy })) : [],
    favourites: (await tx.q<{ report: string }>(`SELECT report FROM report_views WHERE tenant_id = :t AND user_id = $1 AND name = ''`, [p.userId])).map((r) => r.report),
  }));
  res.json({
    reports: mine.map((r) => ({ id: r.id, area: r.area, label: r.label, help: r.help, how: r.how, pdf: r.pdf !== false, filters: r.filters, grains: r.grains ?? [], by: r.by ?? [], groupRequired: !!r.groupRequired, future: !!r.future })),
    ranges: RANGES.map((r) => ({ id: r.toString(), label: rangeLabel(r) })),
    ...extra,
  });
});

reports.get('/definitions', requires('report:read'), (_req, res) => { res.json(CATALOG.map((r) => ({ id: r.id, area: r.area, label: r.label, how: r.how }))); });

/** The choices for the filter bar, for people who may read reports but not the configuration screens. */
reports.get('/filters', requires('report:read'), async (req, res) => {
  const p = me(req), q = parse(z.object({ groupId: uuid.optional(), q: z.string().max(80).optional() }), req.query);
  res.json(await withTenant(p.tenantId, async (tx) => ({
    groups: await tx.q('SELECT id, name FROM wfm_groups WHERE tenant_id = :t ORDER BY name'),
    teams: await tx.q('SELECT id, name FROM teams WHERE tenant_id = :t ORDER BY name'),
    queues: await tx.q('SELECT id, name, wfm_group_id AS group_id FROM queues WHERE tenant_id = :t AND ($1::uuid IS NULL OR wfm_group_id = $1) ORDER BY name', [q.groupId ?? null]),
    people: (await may(p, 'workforce:read')) ? await tx.q(
      `SELECT id, first_name || ' ' || last_name || ' (' || employee_number || ')' AS name FROM employees WHERE tenant_id = :t AND ($1::uuid IS NULL OR primary_group_id = $1)
          AND ($2::text IS NULL OR (first_name || ' ' || last_name || ' ' || employee_number) ILIKE '%' || $2 || '%') ORDER BY last_name, first_name LIMIT 50`, [q.groupId ?? null, q.q?.trim() || null]) : [],
  })));
});

// ---------------------------------------------------------------- run

reports.post('/view', anyReport, async (req, res) => {
  const p = me(req), b = parse(RunBody, req.body);
  let r;
  if (b.report.startsWith('ADHOC:')) {                      // a saved builder report, shown like any other
    const saved = (await withTenant(p.tenantId, (tx) => savedFor(tx, p, parse(uuid, b.report.slice(6)))))[0];
    if (!saved) throw notFound('Saved report');
    const out = await runSpec(p, saved.spec), today = new Date().toISOString().slice(0, 10);
    const columns = out.columns.map((c) => ({ key: c.id, label: c.label, type: c.type === 'number' || c.type === 'date' ? c.type : 'text' }));
    const axis = columns.find((c) => c.type !== 'number'), series = columns.filter((c) => c.type === 'number').slice(0, 4);
    const chart = (saved.spec.chart === 'bar' || saved.spec.chart === 'line') && axis && series.length ? { type: saved.spec.chart, x: axis.key, series: series.map((c) => ({ key: c.key, label: c.label })) } : undefined;
    r = { columns, rows: out.rows as any[], truncated: out.truncated, chart, report: b.report, label: saved.name, from: today, to: today, tz: out.tz, generatedAt: new Date().toISOString(), how: 'A report made in the builder: it shows the stored rows that match its filters at the time it is run.' };
  } else r = await runReport(p, b.report, b);
  const total = r.rows.length;
  res.json({ ...r, rows: r.rows.slice(0, 2000), total, shown: Math.min(total, 2000) });
});

/** The older shape: column names and rows as lists. Also gives a file with ?format=csv|pdf|xlsx. */
reports.post('/run', anyReport, async (req, res) => {
  const p = me(req), b = parse(RunBody, req.body), format = String(req.query.format ?? '').toUpperCase();
  if (format && !['CSV', 'PDF', 'XLSX'].includes(format)) throw bad('Choose csv, pdf or xlsx.');
  const out = await tableOf(p, b.report, b);
  if (format) {
    if (format === 'PDF' && !out.pdf) throw bad('Payroll reports are CSV only.');
    const file = await makeFile(p.tenantId, format as Format, out, out.table);
    await recordExport(p.tenantId, { actor: p.name, channel: p.apiKey ? 'API' : 'SCREEN', report: b.report, format, rows: out.table.rows.length });
    return send(res, format as Format, fileName(out.id, out.from, out.to, format as Format), file);
  }
  res.json({ report: b.report, label: out.label, from: out.from, to: out.to, columns: out.table.columns, total: out.table.rows.length, rows: out.table.rows.slice(0, 500) });
});

reports.post('/export', anyReport, async (req, res) => {
  const p = me(req), b = parse(z.object({ report: z.string().max(80), format: z.enum(['CSV', 'XLSX', 'PDF']), background: z.boolean().default(false), ...InputShape }), req.body);
  const make = async () => {
    const out = await tableOf(p, b.report, b);
    if (b.format === 'PDF' && !out.pdf) throw bad('Payroll reports are CSV or Excel only.');
    const file = await makeFile(p.tenantId, b.format, out, out.table);
    return { out, file };
  };
  if (!b.background) {
    const { out, file } = await make();
    await recordExport(p.tenantId, { actor: p.name, channel: p.apiKey ? 'API' : 'SCREEN', report: b.report, format: b.format, rows: out.table.rows.length });
    return send(res, b.format, fileName(out.id, out.from, out.to, b.format), file);
  }
  if (p.apiKey) throw bad('Background exports are for people, not API keys.');
  const def = reportById(b.report);
  if (!def && !b.report.startsWith('ADHOC:')) throw bad('There is no such report.');
  const title = def?.label ?? 'Saved report';
  const job = await withTenant(p.tenantId, async (tx) => {
    const running = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM report_jobs WHERE tenant_id = :t AND user_id = $1 AND status = 'RUNNING' AND created_at > now() - interval '30 minutes'`, [p.userId]))!.n;
    if (running >= 3) throw bad('Three exports are already being made for you. Wait for one to finish.');
    return (await tx.one<{ id: string }>('INSERT INTO report_jobs (tenant_id, user_id, report, title, params, format) VALUES (:t, $1, $2, $3, $4::jsonb, $5) RETURNING id', [p.userId, b.report, title, JSON.stringify(b), b.format]))!;
  });
  setImmediate(() => void (async () => {
    try {
      const { out, file } = await make();
      await withTenant(p.tenantId, async (tx) => {
        await tx.exec(`UPDATE report_jobs SET status = 'DONE', row_count = $2, file = $3, title = $4, finished_at = now() WHERE tenant_id = :t AND id = $1`, [job.id, out.table.rows.length, file.toString('base64'), out.title]);
        await notify(tx, [p.userId], { kind: 'INFO', title: 'Your report is ready', body: `${out.title} (${b.format}), ${out.table.rows.length} rows. Download it under Reports, Library.`, data: { jobId: job.id } });
      });
      await recordExport(p.tenantId, { actor: p.name, channel: 'JOB', report: b.report, format: b.format, rows: out.table.rows.length });
    } catch (e) {
      await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE report_jobs SET status = 'FAILED', error = $2, finished_at = now() WHERE tenant_id = :t AND id = $1`, [job.id, String((e as Error).message).slice(0, 500)])).catch(() => {});
    }
  })());
  res.status(202).json({ jobId: job.id });
});

reports.get('/jobs', requires('report:read'), async (req, res) => {
  const p = me(req);
  res.json(await withTenant(p.tenantId, async (tx) => {
    await tx.exec(`UPDATE report_jobs SET status = 'FAILED', error = 'The server stopped before this finished. Ask for it again.', finished_at = now() WHERE tenant_id = :t AND status = 'RUNNING' AND created_at < now() - interval '30 minutes'`);
    await tx.exec(`DELETE FROM report_jobs WHERE tenant_id = :t AND created_at < now() - interval '7 days'`);
    return tx.q('SELECT id, title, format, status, row_count, error, created_at FROM report_jobs WHERE tenant_id = :t AND user_id = $1 ORDER BY created_at DESC LIMIT 20', [p.userId]);
  }));
});

reports.get('/jobs/:id/download', requires('report:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const j = await withTenant(p.tenantId, (tx) => tx.one<any>('SELECT title, format, file, created_at FROM report_jobs WHERE tenant_id = :t AND id = $1 AND user_id = $2', [id, p.userId]));
  if (!j?.file) throw notFound('Report file');
  const day = new Date(j.createdAt).toISOString().slice(0, 10);
  send(res, j.format, fileName(j.title, day, day, j.format), Buffer.from(j.file, 'base64'));
});

reports.get('/exports', requires('report:manage'), async (req, res) => {
  res.json(await withTenant(me(req).tenantId, (tx) => tx.q('SELECT at, actor, channel, report, format, row_count, error FROM report_exports WHERE tenant_id = :t ORDER BY at DESC LIMIT 200')));
});

// ---------------------------------------------------------------- saved filters and stars

reports.get('/views/:report', requires('report:read'), async (req, res) => {
  const p = me(req);
  res.json(await withTenant(p.tenantId, (tx) => tx.q(`SELECT id, name, params FROM report_views WHERE tenant_id = :t AND user_id = $1 AND report = $2 AND name <> '' ORDER BY name`, [p.userId, String(req.params.report)])));
});
reports.post('/views', requires('report:read'), async (req, res) => {
  const p = me(req), b = parse(z.object({ report: z.string().max(80), name: z.string().trim().min(1).max(60), params: z.object(InputShape) }), req.body);
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    if ((await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM report_views WHERE tenant_id = :t AND user_id = $1', [p.userId]))!.n >= 200) throw bad('You have 200 saved views. Delete one first.');
    return tx.one(`INSERT INTO report_views (tenant_id, user_id, report, name, params) VALUES (:t, $1, $2, $3, $4::jsonb)
                   ON CONFLICT (user_id, report, name) DO UPDATE SET params = EXCLUDED.params RETURNING id, name, params`, [p.userId, b.report, b.name, JSON.stringify(b.params)]);
  }));
});
reports.delete('/views/:id', requires('report:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const n = await withTenant(p.tenantId, (tx) => tx.exec(`DELETE FROM report_views WHERE tenant_id = :t AND id = $1 AND user_id = $2`, [id, p.userId]));
  if (!n) throw notFound('Saved view');
  res.json({ ok: true });
});
reports.put('/favourites/:report', requires('report:read'), async (req, res) => {
  const p = me(req), report = String(req.params.report).slice(0, 80), b = parse(z.object({ on: z.boolean() }), req.body);
  await withTenant(p.tenantId, (tx) => b.on
    ? tx.exec(`INSERT INTO report_views (tenant_id, user_id, report, name) VALUES (:t, $1, $2, '') ON CONFLICT (user_id, report, name) DO NOTHING`, [p.userId, report])
    : tx.exec(`DELETE FROM report_views WHERE tenant_id = :t AND user_id = $1 AND report = $2 AND name = ''`, [p.userId, report]));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- overview

interface Tile { id: string; label: string; value: number | string | null; previous?: number | null; type: string; report: string; params: RunInput; good?: 'up' | 'down'; note?: string }

reports.get('/dashboard', requires('report:read'), async (req, res) => {
  const p = me(req), q = parse(z.object({ groupId: uuid.optional(), range: z.enum(['LAST_7_DAYS', 'LAST_WEEK', 'THIS_WEEK', 'LAST_MONTH', 'YESTERDAY']).default('LAST_7_DAYS') }), req.query);
  const have = await permsOf(p), can = (id: string) => reportNeeds(p, reportById(id)!.needs).every((x) => have.has(x));
  const groupId = q.groupId ?? null, tiles: Tile[] = [], attention: { text: string; report: string; params: RunInput }[] = [];
  let trend: { title: string; x: string; series: { key: string; label: string }[]; rows: unknown[] } | null = null;
  // only messages written for people are shown on a tile; anything else (a database fault, say) is logged and said plainly
  const run = async (id: string, input: RunInput) => { try { return await runReport(p, id, input); } catch (e) { if (!(e instanceof HttpError)) console.error(`[reports] overview ${id}`, e); return { error: e instanceof HttpError ? e.message : 'This figure could not be worked out. Your administrator can find the reason in the server log.' } as const; } };
  const base: RunInput = { groupId, range: q.range, compare: true };
  const tile = async (report: string, input: RunInput, wanted: { id: string; label: string; summary: string; good?: 'up' | 'down' }[]) => {
    if (!can(report)) return null;
    const r = await run(report, input);
    for (const w of wanted) {
      const s = 'error' in r ? undefined : r.summary?.find((x) => x.label.startsWith(w.summary));
      tiles.push({ id: w.id, label: w.label, value: s?.value ?? null, previous: s?.previous ?? null, type: s?.type ?? 'text', report, params: { ...input, compare: false }, good: w.good,
        ...('error' in r ? { note: r.error } : s?.value === null || s === undefined ? { note: r.notes?.[0] ?? 'No figures for this period.' } : {}) });
    }
    return 'error' in r ? null : r;
  };

  const adh = await tile('ADHERENCE', { ...base, by: 'team' }, [{ id: 'adherence', label: 'Schedule adherence', summary: 'Adherence', good: 'up' }]);
  if (adh) {
    for (const r of adh.rows.filter((x) => typeof x.adherence === 'number' && (x.adherence as number) < 85).slice(0, 5)) attention.push({ text: `${r.team}: adherence ${r.adherence}%`, report: 'ADHERENCE', params: { groupId, range: q.range, by: 'person', teamId: (r._teamId as string) ?? null } });
    if (adh.chart?.rows?.length) trend = { title: 'Schedule adherence', x: adh.chart.x, series: adh.chart.series, rows: adh.chart.rows };
  }
  await tile('FORECAST_ACTUAL', base, [{ id: 'accuracy', label: 'Forecast accuracy', summary: 'Accuracy', good: 'up' }]);
  await tile('SHRINKAGE', { ...base, grain: 'week' }, [{ id: 'shrinkage', label: 'Actual shrinkage', summary: 'Actual', good: 'down' }, { id: 'planned', label: 'Planned shrinkage', summary: 'Planned' }]);
  const sl = await tile('SERVICE_LEVEL', base, [{ id: 'sl', label: 'Service level', summary: 'Service level', good: 'up' }, { id: 'abandon', label: 'Abandoned', summary: 'Abandoned', good: 'down' }]);
  if (!trend && sl?.chart && sl.rows.length) trend = { title: 'Contacts', x: sl.chart.x, series: sl.chart.series, rows: sl.rows };
  await tile('CONFORMANCE', base, [{ id: 'conformance', label: 'Conformance', summary: 'Conformance', good: 'up' }]);
  if (can('COVERAGE') && groupId) {
    await tile('COVERAGE', { groupId, range: 'NEXT_7_DAYS' }, [{ id: 'coverage', label: 'Cover, next 7 days', summary: 'Covered', good: 'up' }]);
    const gaps = await run('STAFFING_GAPS', { groupId, range: 'NEXT_7_DAYS', by: 'short' });
    if (!('error' in gaps)) for (const g of [...gaps.rows].sort((a, b) => Number(b.hours) - Number(a.hours)).slice(0, 5)) attention.push({ text: `Short on ${g.date}, ${g.from}-${g.to}: up to ${g.people} people`, report: 'STAFFING_GAPS', params: { groupId, range: 'NEXT_7_DAYS' } });
  }
  if (have.has('workforce:read')) {
    const n = await withTenant(p.tenantId, (tx) => tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM time_off o JOIN employees e ON e.id = o.employee_id WHERE o.tenant_id = :t AND o.status = 'REQUESTED' AND ($1::uuid IS NULL OR e.primary_group_id = $1)`, [groupId]));
    if (n!.n) attention.push({ text: `${n!.n} time off ${n!.n === 1 ? 'request is' : 'requests are'} waiting for a decision`, report: 'TIME_OFF', params: { groupId, range: 'NEXT_14_DAYS' } });
  }
  res.json({ range: q.range, tiles, attention, trend, coverageNeedsGroup: can('COVERAGE') && !groupId });
});

/** What anyone who can sign in may see about themself. */
reports.get('/mine', requires('self:use'), async (req, res) => {
  const p = me(req);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const u = await tx.one<{ employeeId: string | null }>('SELECT employee_id FROM users WHERE tenant_id = :t AND id = $1', [p.userId]);
    if (!u?.employeeId) return { linked: false };
    const adherence = await tx.q(`SELECT day::text AS day, scheduled_min, adherent_min, CASE WHEN scheduled_min > 0 THEN round(100.0 * adherent_min / scheduled_min, 1)::float END AS percent
                                    FROM adherence_daily WHERE tenant_id = :t AND employee_id = $1 AND day >= current_date - 28 ORDER BY day`, [u.employeeId]);
    const worked = await tx.q(`SELECT day::text AS day, round((sum(extract(epoch FROM (clock_out - clock_in))) / 3600)::numeric, 2)::float AS hours FROM attendance_punches
                                WHERE tenant_id = :t AND employee_id = $1 AND day >= current_date - 28 AND clock_out IS NOT NULL GROUP BY day ORDER BY day`, [u.employeeId]);
    const scheduled = await tx.q(`SELECT s.day::text AS day, round(sum(s.length_slots) / 4.0, 2)::float AS hours FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id
                                   WHERE s.tenant_id = :t AND s.employee_id = $1 AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through) AND s.day >= current_date - 28 AND s.day < current_date GROUP BY s.day ORDER BY s.day`, [u.employeeId]);
    return { linked: true, adherence, worked, scheduled };
  }));
});

// ---------------------------------------------------------------- measured contact results

const ResultRow = z.object({ queue: z.string().min(1).max(200), date: z.string().regex(isoDay), time: z.string().regex(/^([01]?\d|2[0-3]):(00|15|30|45)$/, 'times are on a quarter hour, like 09:15'),
  answered: z.number().int().min(0), answeredInTarget: z.number().int().min(0), asaSec: z.number().min(0).max(100_000).nullable().default(null) })
  .refine((r) => r.answeredInTarget <= r.answered, { message: 'answered within target cannot be more than answered' });

reports.post('/contact-results', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(z.object({ rows: z.array(z.unknown()).min(1).max(20_000) }), req.body);
  const errors: { index: number; message: string }[] = [];
  const good: { index: number; r: z.infer<typeof ResultRow> }[] = [];
  b.rows.forEach((x, index) => { const r = ResultRow.safeParse(x); if (r.success) good.push({ index, r: r.data }); else errors.push({ index, message: r.error.issues[0].message }); });
  const updated = await withTenant(p.tenantId, async (tx) => {
    const queues = await tx.q<{ id: string; name: string; code: string | null }>('SELECT id, name, code FROM queues WHERE tenant_id = :t');
    const find = new Map<string, string>(queues.flatMap((q) => [[q.name.toLowerCase(), q.id], ...(q.code ? [[q.code.toLowerCase(), q.id] as [string, string]] : [])] as [string, string][]));
    let n = 0;
    for (const { index, r } of good) {
      const queueId = find.get(r.queue.trim().toLowerCase());
      if (!queueId) { errors.push({ index, message: `There is no queue "${r.queue}"` }); continue; }
      const [h, m] = r.time.split(':').map(Number);
      const done = await tx.exec('UPDATE interval_history SET answered = $4, answered_in_target = $5, asa_sec = $6 WHERE tenant_id = :t AND queue_id = $1 AND day = $2::date AND slot = $3', [queueId, r.date, h * 4 + m / 15, r.answered, r.answeredInTarget, r.asaSec]);
      if (done) n++; else errors.push({ index, message: 'There is no contact history for that queue and time yet: import the history first' });
    }
    if (n) await audit(tx, p, req, { action: 'IMPORT', entityType: 'CONTACT_RESULTS', entityId: 'contact-results', entityName: 'Measured contact results', after: { updated: n, rejected: errors.length } });
    return n;
  });
  res.json({ updated, rejected: errors.length, errors: errors.sort((a, b2) => a.index - b2.index).slice(0, 50) });
});

// ---------------------------------------------------------------- the logo on PDF reports

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO = 300_000;                                                          // characters of the data URL: a small logo, not a photograph
reports.get('/branding', anyReport, async (req, res) => { const b = await branding(me(req).tenantId); res.json({ name: b.name, logo: b.logo }); });
reports.put('/branding', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(z.object({ logo: z.string().nullable() }), req.body);
  if (b.logo !== null) {
    if (!LOGO.test(b.logo)) throw bad('The logo must be a PNG or JPEG picture.');
    if (b.logo.length > MAX_LOGO) throw bad('The logo is too large. Use a small picture, under about 200 KB.');
  }
  await raw('UPDATE tenants SET logo = $2 WHERE id = $1', [p.tenantId, b.logo]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'ORGANISATION_LOGO', entityId: p.tenantId, entityName: 'Logo on PDF reports', after: { hasLogo: b.logo !== null } }));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- timetable

const Recipients = z.object({ emails: z.array(z.string().email()).max(30).default([]), roles: z.array(z.string().max(60)).max(20).default([]), webhooks: z.array(z.string().url().max(500)).max(5).default([]) });
const Condition = z.object({ column: z.string().min(1).max(60), op: z.enum(['<', '<=', '>', '>=', '=']), value: z.number() });
const ScheduleBody = z.object({
  name: z.string().trim().min(2).max(80), report: z.string().max(80), groupId: uuid.nullable().default(null), range: z.enum(RANGES),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']), dayOfWeek: z.number().int().min(0).max(6).nullable().default(null), dayOfMonth: z.number().int().min(1).max(31).nullable().default(null),
  hour: z.number().int().min(0).max(23), timezone: z.string().max(60).optional(), recipients: Recipients, enabled: z.boolean().default(true), format: z.enum(['CSV', 'PDF', 'BOTH', 'XLSX']).default('CSV'),
  params: z.object({ teamId: uuid.nullable().optional(), queueId: uuid.nullable().optional(), employeeId: uuid.nullable().optional(), grain: z.enum(['day', 'week', 'month']).nullable().optional(), by: z.string().max(30).nullable().optional() }).default({}),
  condition: Condition.nullable().default(null),
})
  .refine((b) => b.format === 'CSV' || b.format === 'XLSX' || formatAllowed(b.report, 'PDF'), { message: 'Payroll reports are CSV only', path: ['format'] }).refine((b) => b.frequency !== 'WEEKLY' || b.dayOfWeek !== null, { message: 'Say which day of the week', path: ['dayOfWeek'] })
  .refine((b) => b.frequency !== 'MONTHLY' || b.dayOfMonth !== null, { message: 'Say which day of the month', path: ['dayOfMonth'] })
  .refine((b) => b.recipients.emails.length + b.recipients.roles.length + b.recipients.webhooks.length > 0, { message: 'Say who should get it', path: ['recipients'] });

/** A webhook address is a secret: only its host is shown again. */
const maskHook = (u: string) => { try { return `${new URL(u).origin}/…`; } catch { return '…'; } };
const sDto = (r: any) => ({ id: r.id, name: r.name, report: r.report, groupId: r.wfmGroupId, groupName: r.groupName ?? null, range: r.rangeName, frequency: r.frequency, dayOfWeek: r.dayOfWeek, dayOfMonth: r.dayOfMonth, hour: r.hour, timezone: r.timezone,
  recipients: { emails: r.recipients.emails ?? [], roles: r.recipients.roles ?? [], webhooks: (r.recipients.webhooks ?? []).map(maskHook) }, params: r.params ?? {}, condition: r.condition ?? null,
  enabled: r.enabled, format: r.format, nextRunAt: r.nextRunAt, lastRunAt: r.lastRunAt, createdBy: r.createdBy });
const S_SQL = `SELECT s.*, g.name AS group_name FROM report_schedules s LEFT JOIN wfm_groups g ON g.id = s.wfm_group_id WHERE s.org_id = $1`;

/** Someone who manages reports sees and changes every timetable; anyone else only their own. */
async function scheduleOf(p: Principal, id: string) {
  const [s] = await raw<any>(`${S_SQL} AND s.id = $2`, [p.tenantId, id]);
  if (!s || (!(await may(p, 'report:manage')) && s.createdActor?.userId !== p.userId)) throw notFound('Report schedule');
  return s;
}

/** Refuse a timetable the person setting it up could not run themself. */
async function checkSchedulable(p: Principal, b: z.infer<typeof ScheduleBody>) {
  if (b.report.startsWith('ADHOC:')) {
    const s = (await withTenant(p.tenantId, (tx) => savedFor(tx, p, parse(uuid, b.report.slice(6)))))[0];
    if (!s) throw notFound('Saved report');
    await runSpec(p, { ...s.spec, limit: 1 });
  } else {
    const def = reportById(b.report);
    if (!def) throw bad('There is no such report.');
    if (!(await may(p, ...reportNeeds(p, def.needs)))) throw new HttpError(403, 'FORBIDDEN', `Your role is not allowed to run "${def.label}".`);
    if (def.groupRequired && !b.groupId) throw bad(`Choose a WFM group for "${def.label}".`);
  }
  for (const hook of b.recipients.webhooks) { await assertSafeUrl(hook); if (!hook.startsWith('https://')) throw bad('Webhook addresses must start with https://'); }
}

reports.get('/schedules', requires('report:schedule'), async (req, res) => {
  const p = me(req), all = await may(p, 'report:manage');
  res.json((await raw<any>(`${S_SQL} AND ($2::boolean OR s.created_actor->>'userId' = $3) ORDER BY s.created_at DESC`, [p.tenantId, all, p.userId])).map(sDto));
});

const columnsOf = (b: z.infer<typeof ScheduleBody>) => [b.name, b.report, b.groupId, b.range, b.frequency, b.dayOfWeek, b.dayOfMonth, b.hour];

reports.post('/schedules', requires('report:schedule'), async (req, res) => {
  const p = me(req), b = parse(ScheduleBody, req.body);
  await checkSchedulable(p, b);
  const tz = b.timezone ?? (await withTenant(p.tenantId, (tx) => tzOf(tx, b.groupId)));
  const next = nextRun(new Date(), { frequency: b.frequency, dayOfWeek: b.dayOfWeek, dayOfMonth: b.dayOfMonth, hour: b.hour, timezone: tz });
  const [row] = await raw<any>(
    `INSERT INTO report_schedules (org_id, name, report, wfm_group_id, range_name, frequency, day_of_week, day_of_month, hour, timezone, recipients, enabled, next_run_at, created_by, created_actor, format, params, condition)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
    [p.tenantId, ...columnsOf(b), tz, JSON.stringify(b.recipients), b.enabled, next, p.name, JSON.stringify(p), b.format, JSON.stringify(b.params), b.condition ? JSON.stringify(b.condition) : null]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'CREATE', entityType: 'REPORT_SCHEDULE', entityId: row.id, entityName: b.name, after: sDto(row) }));
  res.status(201).json(sDto(row));
});

reports.put('/schedules/:id', requires('report:schedule'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const before = await scheduleOf(p, id);
  // a webhook sent back as shown (masked) means "keep the one saved"
  const sent = Array.isArray(req.body?.recipients?.webhooks) ? req.body.recipients.webhooks as string[] : [];
  const saved = (before.recipients.webhooks ?? []) as string[];
  const hooks = sent.map((h) => saved.find((x) => maskHook(x) === h) ?? h);
  const b = parse(ScheduleBody, { ...req.body, recipients: { ...req.body?.recipients, webhooks: hooks } });
  await checkSchedulable(p, b);
  const tz = b.timezone ?? (await withTenant(p.tenantId, (tx) => tzOf(tx, b.groupId)));
  const next = b.enabled ? nextRun(new Date(), { frequency: b.frequency, dayOfWeek: b.dayOfWeek, dayOfMonth: b.dayOfMonth, hour: b.hour, timezone: tz }) : null;
  const [row] = await raw<any>(
    `UPDATE report_schedules SET name = $3, report = $4, wfm_group_id = $5, range_name = $6, frequency = $7, day_of_week = $8, day_of_month = $9, hour = $10, timezone = $11, recipients = $12, enabled = $13, next_run_at = $14, format = $15, params = $16, condition = $17
      WHERE id = $1 AND org_id = $2 RETURNING *`,
    [id, p.tenantId, ...columnsOf(b), tz, JSON.stringify(b.recipients), b.enabled, next, b.format, JSON.stringify(b.params), b.condition ? JSON.stringify(b.condition) : null]);
  if (!row) throw notFound('Report schedule');
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'UPDATE', entityType: 'REPORT_SCHEDULE', entityId: id, entityName: b.name, before: sDto(before), after: sDto(row) }));
  res.json(sDto(row));
});

reports.delete('/schedules/:id', requires('report:schedule'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const s = await scheduleOf(p, id);
  await raw('DELETE FROM report_schedules WHERE id = $1 AND org_id = $2', [id, p.tenantId]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'DELETE', entityType: 'REPORT_SCHEDULE', entityId: id, entityName: s.name }));
  res.json({ ok: true });
});

reports.post('/schedules/:id/run-now', requires('report:schedule'), async (req, res) => {
  res.json(await runSchedule(await scheduleOf(me(req), parse(uuid, req.params.id))));
});

reports.get('/schedules/:id/runs', requires('report:schedule'), async (req, res) => {
  const s = await scheduleOf(me(req), parse(uuid, req.params.id));
  const rows = await raw<any>(`SELECT r.id, r.status, r.row_count, r.error, r.delivery_note, r.ran_at, r.sent_to, r.period_start::text AS period_start, r.period_end::text AS period_end, (r.file IS NOT NULL) AS has_csv, (r.pdf IS NOT NULL) AS has_pdf, (r.xlsx IS NOT NULL) AS has_xlsx
                                 FROM report_runs r WHERE r.schedule_id = $1 AND r.org_id = $2 ORDER BY r.ran_at DESC LIMIT 60`, [s.id, me(req).tenantId]);
  res.json(rows.map((r) => ({ id: r.id, status: r.status, rows: r.rowCount, error: r.error, note: r.deliveryNote, ranAt: r.ranAt, sentTo: r.sentTo, from: r.periodStart, to: r.periodEnd, hasCsv: r.hasCsv, hasPdf: r.hasPdf, hasXlsx: r.hasXlsx })));
});

reports.get('/runs/:id/download', requires('report:schedule'), async (req, res) => {
  const p = me(req);
  const [r] = await raw<any>('SELECT schedule_id, report, file, pdf, xlsx, period_start::text AS period_start, period_end::text AS period_end FROM report_runs WHERE id = $1 AND org_id = $2', [parse(uuid, req.params.id), p.tenantId]);
  if (!r) throw notFound('Report file');
  await scheduleOf(p, r.scheduleId);
  const format = (String(req.query.format ?? 'csv').toUpperCase()) as Format;
  const data = format === 'PDF' ? r.pdf && Buffer.from(r.pdf, 'base64') : format === 'XLSX' ? r.xlsx && Buffer.from(r.xlsx, 'base64') : r.file && Buffer.from(r.file, 'utf8');
  if (!data) throw notFound(`${format} file`);
  send(res, format, fileName(r.report.startsWith('ADHOC:') ? 'report' : r.report, r.periodStart, r.periodEnd, format), data);
});

/** The person a timetable runs as: as they are today, so someone who has left or lost access stops receiving. */
async function ownerOf(s: any): Promise<Principal> {
  const actor = s.createdActor as Principal;
  const u = await withTenant(s.orgId, (tx) => tx.one<{ status: string; role: Role; customRole: string | null }>('SELECT status, role, custom_role FROM users WHERE tenant_id = :t AND id = $1', [actor.userId]));
  if (!u || u.status !== 'ACTIVE') throw new Error('The person who set this up no longer has an active account. Someone else needs to set it up again.');
  return { ...actor, role: u.role, permRole: u.customRole ?? undefined };
}

/** Run one schedule now: make the report, keep the file, deliver it, and set the next time. Failures are recorded, never thrown at the timer. */
export async function runSchedule(s: any) {
  const now = new Date();
  let status: 'OK' | 'FAILED' | 'SKIPPED' = 'OK', error: string | null = null, note: string | null = null, file: string | null = null, pdf: string | null = null, xlsx: string | null = null, rows = 0, sent = 0, range = { from: '', to: '' };
  try {
    const owner = await ownerOf(s);
    const groupScope = await groupScopeFor(s.orgId, owner.workspaceId, owner.userId);
    // everything below sees exactly what the owner sees, sites and regions included
    await scopeStore.run({ tenantId: s.orgId, orgId: s.orgId, workspaceId: owner.workspaceId, ...(groupScope ? { groupScope } : {}) }, async () => {
      const params = (await withTenant(s.orgId, (tx) => resolveParams(tx, { groupId: s.wfmGroupId, range: s.rangeName }))).params;
      range = { from: params.from, to: params.to };
      const out = await tableOf(owner, s.report, { ...(s.params ?? {}), groupId: s.wfmGroupId, range: s.rangeName });
      let table: Table = out.table;
      if (s.condition) {
        const key = out.keys.includes(s.condition.column) ? s.condition.column : null;
        if (!key) throw new Error(`The report has no column "${s.condition.column}" to check.`);
        const keep = out.rows.map((r, i) => [r, i] as const).filter(([r]) => matches(r[key] === null ? null : Number(r[key]), s.condition.op, s.condition.value)).map(([, i]) => out.table.rows[i]);
        const words = `${out.table.columns[out.keys.indexOf(key)]} ${s.condition.op} ${s.condition.value}`;
        if (!keep.length) { status = 'SKIPPED'; note = `Nothing sent: no row has ${words}.`; return; }
        table = { columns: out.table.columns, rows: keep };
        note = `Sent because ${keep.length} ${keep.length === 1 ? 'row has' : 'rows have'} ${words}.`;
      }
      rows = table.rows.length;
      if (rows > MAX_ROWS) throw new Error('The report is too long to send. Narrow its filters.');
      const wantPdf = (s.format === 'PDF' || s.format === 'BOTH') && out.pdf, wantXlsx = s.format === 'XLSX', wantCsv = !wantXlsx && (s.format !== 'PDF' || !out.pdf);
      const info = { ...out, title: s.name };
      if (wantCsv) file = (await makeFile(s.orgId, 'CSV', info, table)).toString('utf8');
      if (wantPdf) pdf = (await makeFile(s.orgId, 'PDF', info, table)).toString('base64');
      if (wantXlsx) xlsx = (await makeFile(s.orgId, 'XLSX', info, table)).toString('base64');
      const attachments = [
        ...(file ? [{ name: fileName(out.id, range.from, range.to, 'CSV'), type: 'text/csv', content: file }] : []),
        ...(pdf ? [{ name: fileName(out.id, range.from, range.to, 'PDF'), type: 'application/pdf', content: pdf, encoding: 'base64' as const }] : []),
        ...(xlsx ? [{ name: fileName(out.id, range.from, range.to, 'XLSX'), type: MIME.XLSX, content: xlsx, encoding: 'base64' as const }] : []),
      ];
      const emails = new Set<string>(s.recipients.emails ?? []);
      if (s.recipients.roles?.length) for (const u of await withTenant(s.orgId, (tx) => tx.q<{ email: string | null }>(`SELECT email FROM users WHERE tenant_id = :t AND status = 'ACTIVE' AND email IS NOT NULL AND coalesce(custom_role, role) = ANY($1::text[])`, [s.recipients.roles]))) if (u.email) emails.add(u.email);
      const summary = `${out.label}, ${range.from} to ${range.to}: ${rows} row${rows === 1 ? '' : 's'}.${note ? ` ${note}` : ''}`;
      for (const to of emails) {
        await queueMessage(s.orgId, { channel: 'EMAIL', to, subject: `${s.name}: ${range.from} to ${range.to}`, body: `${summary}\n\n${attachments.length === 1 ? 'The file is' : 'The files are'} attached. ${attachments.length === 1 ? 'It is' : 'They are'} also kept under Reports.`, attachment: attachments, ref: `report:${s.name}` });
        sent++;
      }
      // Slack or Teams get a short note, never the figures' file: a channel is read by people the report's permissions know nothing about
      for (const hook of s.recipients.webhooks ?? []) {
        try {
          await assertSafeUrl(hook);
          const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `${s.name}: ${summary} Open Reports in AgnoWFM to see it.` }), redirect: 'error', signal: AbortSignal.timeout(10_000) });
          if (!r.ok) throw new Error(`answered ${r.status}`);
          sent++;
        } catch (e) { note = `${note ? `${note} ` : ''}The message to ${maskHook(hook)} failed (${(e as Error).message}).`; }
      }
      await recordExport(s.orgId, { actor: owner.name, channel: 'EMAIL', report: s.report, format: s.format, rows });
    });
  } catch (e: any) { status = 'FAILED'; error = String(e?.message ?? e).slice(0, 500); }
  const next = s.enabled ? nextRun(now, { frequency: s.frequency, dayOfWeek: s.dayOfWeek, dayOfMonth: s.dayOfMonth, hour: s.hour, timezone: s.timezone }) : null;
  const [run] = await raw<any>(`INSERT INTO report_runs (org_id, schedule_id, report, period_start, period_end, status, row_count, error, file, pdf, xlsx, sent_to, delivery_note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [s.orgId, s.id, s.report, range.from || null, range.to || null, status, rows, error, file, pdf, xlsx, sent, note]);
  await raw('UPDATE report_schedules SET last_run_at = now(), next_run_at = $2 WHERE id = $1', [s.id, next]);
  await raw(`DELETE FROM report_runs WHERE schedule_id = $1 AND id NOT IN (SELECT id FROM report_runs WHERE schedule_id = $1 ORDER BY ran_at DESC LIMIT 60)`, [s.id]);   // keep the last 60 runs
  if (status === 'OK') publish(s.orgId, ['report', 'ready'], { schedule: s.name, report: s.report, from: range.from, to: range.to, rows, runId: run.id });
  return { status, error, note, rows, sentTo: sent, from: range.from, to: range.to, runId: run.id };
}

let busy = false, timer: ReturnType<typeof setInterval> | null = null;
async function runDue() {
  if (busy) return;
  busy = true;
  try {
    const due = await raw<any>(`UPDATE report_schedules SET next_run_at = now() + interval '15 minutes' WHERE id IN (SELECT id FROM report_schedules WHERE enabled AND next_run_at <= now() ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT 5) RETURNING *`);
    for (const s of due) { try { await runSchedule(s); } catch (e) { console.error('[reports]', s.name, (e as Error).message); } }
  } catch (e) { console.error('[reports]', (e as Error).message); } finally { busy = false; }
}
/** Check the timetable every 30 seconds. Several gateways can run this: each schedule is taken by one. */
export function startReportTimer() { if (timer) return; timer = setInterval(runDue, 30_000); timer.unref(); }
export const stopReportTimer = () => { if (timer) clearInterval(timer); timer = null; };
