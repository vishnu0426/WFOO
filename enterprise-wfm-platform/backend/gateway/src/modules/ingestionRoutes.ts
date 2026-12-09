/**
 * Staged data ingestion (Rule 7: a file never mutates live data directly).
 *
 *   1 upload + parse/validate   -> import_jobs + import_rows (staged, nothing live changes)
 *   2 diff                      -> every valid row is NEW, UPDATE or UNCHANGED against live interval_history
 *   3 quality audit             -> gaps, outliers, zero days, future dates: rows flagged, issues recorded
 *   4 atomic commit             -> one transaction; previous values are kept on each row
 *   5 rollback                  -> restores exactly what the commit changed (refused if a later import overwrote it)
 *
 * Live feed: POST /data/ingest and NATS wfm.<tenant>.ingest.interval write interval rows directly (small, idempotent upserts).
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires, type Principal } from '../auth.ts';
import { audit } from '../audit.ts';
import { notify } from '../notify.ts';
import { HttpError, bad, conflict, notFound, parse } from '../http.ts';
import { dropCache, publish } from '../infra.ts';
import { learnFromNewData } from './forecast/learning.ts';
import { maxGapMin } from './integrations/schedule.ts';
import { presetById } from './integrations/presets.ts';
import { pullSupport } from './integrations/pullRules.ts';
import { feedState, isOpenAt, nextStep, sourceKind, openMinutesBetween, type FeedState, type Window } from './feedHealth.ts';
import { TEMPLATE_CSV, detectFormat, normalise, parseCsv, type ChannelNote, type DateFormat, type QueueRef } from './csv.ts';
import { slotMover, trailingOffset, validZone } from './zoneShift.ts';

export const ingestion = Router();

const INTERVAL_TYPES = ['HISTORICAL_VOLUME', 'HISTORICAL_AHT', 'ACTUALS'] as const;
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export const Upload = z.object({
  dataType: z.enum([...INTERVAL_TYPES, 'EMPLOYEES', 'TEAMS', 'SKILLS', 'AVAILABILITY', 'TIME_OFF', 'SCHEDULES']).default('HISTORICAL_VOLUME'),
  fileName: z.string().min(1).max(200),
  csv: z.string().min(1),
  queueId: z.string().optional(),                       // when the file has no queue column
  intervalMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(15),
  dateFormat: z.enum(['iso', 'mdy', 'dmy']).default('iso'),
  /** The time zone the file's times are in (an IANA name). Left out = the organisation's own zone, so nothing is moved. */
  timeZone: z.string().min(1).max(64).optional(),
  /** What to do with an interval that already has data: true replaces it, false leaves it. Left out = replace (how files from connectors have always behaved); the upload screen always sends it. */
  overwrite: z.boolean().optional(),
  /** Answer straight away and check the file after: the job shows in the history list and the person is told when it is ready. */
  background: z.boolean().optional(),
});

const jobDto = (j: any) => ({
  id: j.id, tenantId: j.tenantId, dataType: j.dataType, sourceType: j.sourceType, fileName: j.fileName, fileSizeKb: j.fileSizeKb, status: j.status,
  totalRecords: j.totalRecords, validRecords: j.validRecords, warningRecords: j.warningRecords, errorRecords: j.errorRecords,
  createdRecords: j.createdRecords, updatedRecords: j.updatedRecords, skippedRecords: j.skippedRecords,
  createdAt: j.createdAt, createdBy: j.createdBy, completedAt: j.completedAt, canRollback: j.canRollback, isRolledBack: j.isRolledBack, summary: j.summary, options: j.options ?? {},
});

const tenantTz = (tx: Tx) => tx.one<{ timezone: string }>('SELECT timezone FROM tenants WHERE id = :t').then((r) => r?.timezone ?? 'UTC');

// ---------------------------------------------------------------- 1-3: stage, diff, audit

/** The staging half of ingestion (stage -> diff -> quality audit), factored out so a connector's historical backfill
 * (Integration Station) can stage a pull exactly like a human's CSV upload, review included, instead of writing
 * interval_history directly. `p`/`req` carry through to the audit log same as the HTTP path. */
function precheck(b: z.infer<typeof Upload>): number {
  if (!(INTERVAL_TYPES as readonly string[]).includes(b.dataType)) throw new HttpError(501, 'NOT_IMPLEMENTED', `${b.dataType} imports arrive with the workforce module. Interval history (HISTORICAL_VOLUME, HISTORICAL_AHT, ACTUALS) is available now.`);
  const bytes = Buffer.byteLength(b.csv);
  if (bytes > MAX_IMPORT_BYTES) throw new HttpError(413, 'TOO_LARGE', 'File exceeds 50MB; split it into several files');
  if (b.timeZone !== undefined && !validZone(b.timeZone)) throw bad(`'${b.timeZone}' is not a time zone we know. Pick one from the list (for example Africa/Nairobi).`);
  return bytes;
}

export async function stageImport(p: Principal, req: import('express').Request | null, b: z.infer<typeof Upload>, existingId?: string) {
  const bytes = precheck(b);
  const matrix = parseCsv(b.csv);
  if (matrix.length < 2) throw bad('The file has a header but no data rows');
  if (matrix.length > 1_000_001) throw bad('More than 1,000,000 rows; split the file');

  const job = await withTenant(p.tenantId, async (tx) => {
    await tx.exec("SET LOCAL statement_timeout = '240s'");   // a stuck query fails with an error instead of leaving the screen loading forever
    const queues = await tx.q<QueueRef>('SELECT id, name, code, aht_default, aliases, channel FROM queues WHERE tenant_id = :t');
    const orgZone = await tenantTz(tx);
    const norm = normalise(matrix, { queue: b.queueId, intervalMin: b.intervalMinutes, dateFormat: b.dateFormat as DateFormat, queues, fileZone: b.timeZone ?? null, targetZone: orgZone });
    const options = JSON.stringify({ queueId: b.queueId, intervalMinutes: b.intervalMinutes, dateFormat: b.dateFormat, timeZone: b.timeZone ?? null, orgZone, overwrite: b.overwrite, background: !!existingId || undefined });
    const j = existingId
      ? await tx.one<any>(`UPDATE import_jobs SET total_records = $2, options = $3 WHERE tenant_id = :t AND id = $1 AND status = 'VALIDATING' RETURNING id`, [existingId, norm.rowsRead, options])
      : await tx.one<any>(
        `INSERT INTO import_jobs (tenant_id, data_type, file_name, file_size_kb, status, total_records, options, created_by)
         VALUES (:t, $1, $2, $3, 'VALIDATING', $4, $5, $6) RETURNING id`,
        [b.dataType, b.fileName, Math.ceil(bytes / 1024), norm.rowsRead, options, p.name]);
    if (!j) throw conflict('This import was discarded while it was being checked.');
    const id = j!.id as string;

    // stage rows: valid rows, then the (capped) error rows so the planner can see exactly what was rejected
    const errs = norm.errors.slice(0, 5000);
    for (let i = 0; i < norm.records.length; i += 5000) {
      const c = norm.records.slice(i, i + 5000);
      await tx.exec(
        `INSERT INTO import_rows (tenant_id, job_id, line, row_status, queue_id, day, slot, volume, aht_sec, abandoned)
         SELECT :t, $1, * FROM unnest($2::int[], $3::text[], $4::uuid[], $5::date[], $6::smallint[], $7::int[], $8::int[], $9::int[])`,
        [id, c.map((r) => r.line), c.map(() => 'VALID'), c.map((r) => r.queueId), c.map((r) => r.day), c.map((r) => r.slot), c.map((r) => r.volume), c.map((r) => r.ahtSec), c.map((r) => r.abandoned)]);
    }
    if (errs.length) {
      await tx.exec(
        `INSERT INTO import_rows (tenant_id, job_id, line, row_status, message) SELECT :t, $1, * FROM unnest($2::int[], $3::text[], $4::text[])`,
        [id, errs.map((e) => e.line), errs.map(() => 'ERROR'), errs.map((e) => e.message)]);
    }

    // diff against live data
    // (two plain statements instead of a self-join: the planner has no statistics for rows staged a moment ago,
    // and a self-join with a LEFT JOIN can then choose a plan that never finishes on a large file)
    await tx.exec(`UPDATE import_rows SET action = 'NEW' WHERE job_id = $1 AND row_status <> 'ERROR'`, [id]);
    await tx.exec(
      `UPDATE import_rows r SET action = CASE WHEN h.volume = r.volume AND h.aht_sec = r.aht_sec AND (r.abandoned IS NULL OR h.abandoned IS NOT DISTINCT FROM r.abandoned) THEN 'UNCHANGED' ELSE 'UPDATE' END
       FROM interval_history h WHERE r.job_id = $1 AND r.row_status <> 'ERROR' AND h.queue_id = r.queue_id AND h.day = r.day AND h.slot = r.slot`, [id]);

    const quality = await qualityAudit(tx, id, queues, norm.channelNotes, b.timeZone && b.timeZone !== orgZone ? { from: b.timeZone, to: orgZone } : null);
    const [d] = await tx.q<any>(
      `SELECT count(*) FILTER (WHERE action = 'NEW')::int AS new_rows, count(*) FILTER (WHERE action = 'UPDATE')::int AS updated_rows,
              count(*) FILTER (WHERE action = 'UNCHANGED')::int AS unchanged_rows, count(*) FILTER (WHERE row_status = 'VALID')::int AS valid,
              count(*) FILTER (WHERE row_status = 'WARNING')::int AS warnings, count(*) FILTER (WHERE row_status = 'ERROR')::int AS errors
       FROM import_rows WHERE job_id = $1`, [id]);
    const perQueue = await tx.q<any>(
      `SELECT q.name AS queue, min(r.day)::text AS first_day, max(r.day)::text AS last_day, count(DISTINCT r.day)::int AS days, count(*)::int AS intervals, sum(r.volume)::int AS contacts
       FROM import_rows r JOIN queues q ON q.id = r.queue_id WHERE r.job_id = $1 AND r.row_status <> 'ERROR' GROUP BY q.name ORDER BY q.name`, [id]);
    const summary = { columns: norm.columns, diff: { new: d.newRows, updated: d.updatedRows, unchanged: d.unchangedRows }, perQueue, quality };
    const status = d.valid + d.warnings === 0 ? 'FAILED' : 'READY';
    await tx.exec(
      `UPDATE import_jobs SET status = $2, valid_records = $3, warning_records = $4, error_records = $5, summary = $6 WHERE tenant_id = :t AND id = $1`,
      [id, status, d.valid, d.warnings, d.errors, JSON.stringify(summary)]);
    await audit(tx, p, req, { action: 'IMPORT', entityType: 'IMPORT_JOB', entityId: id, entityName: b.fileName, diffSummary: `staged ${d.valid + d.warnings} valid rows, ${d.errors} rejected`, reason: 'File staged for review' });
    return tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
  });
  return jobDto(job);
}

const plainError = (e: unknown) => (e instanceof HttpError ? e.message : 'Something went wrong while processing the file. Try again, or split it into smaller files.');
async function tell(p: Principal, title: string, body: string, jobId: string) {
  if (!p.userId) return;
  await withTenant(p.tenantId, (tx) => notify(tx, [p.userId], { kind: 'INFO', title, body, data: { jobId } })).catch((e) => console.error('[import] could not notify', e));
}
/** Checks the file after the answer has gone back. The staging is one transaction: it either all happens or the job says why not. */
async function stageInBackground(p: Principal, req: import('express').Request, b: z.infer<typeof Upload>, id: string) {
  try {
    const job = await stageImport(p, req, b, id);
    await tell(p, job.status === 'READY' ? 'Your file is ready to review' : 'Your file could not be imported', `${b.fileName}: ${job.validRecords + job.warningRecords} rows can be saved, ${job.errorRecords} rejected.`, id);
  } catch (e) {
    console.error('[import] staging failed', e);
    const empty = { columns: [], diff: { new: 0, updated: 0, unchanged: 0 }, perQueue: [], quality: { score: 0, issues: [] }, error: plainError(e) };
    await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE import_jobs SET status = 'FAILED', summary = $2 WHERE tenant_id = :t AND id = $1`, [id, JSON.stringify(empty)])).catch(() => undefined);
    await tell(p, 'Your file could not be imported', `${b.fileName}: ${plainError(e)}`, id);
  }
}

ingestion.post('/imports', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(Upload, req.body);
  if (!b.background) return void res.status(201).json(await stageImport(p, req, b));
  const bytes = precheck(b);
  const job = await withTenant(p.tenantId, (tx) => tx.one<any>(
    `INSERT INTO import_jobs (tenant_id, data_type, file_name, file_size_kb, status, total_records, options, created_by)
     VALUES (:t, $1, $2, $3, 'VALIDATING', 0, $4, $5) RETURNING *`, [b.dataType, b.fileName, Math.ceil(bytes / 1024), JSON.stringify({ background: true, startedAt: new Date().toISOString() }), p.name]));
  res.status(202).json(jobDto(job));
  setImmediate(() => void stageInBackground(p, req, b, job!.id));
});

/** Reads the start of a file and says what its settings probably are, so the upload screen can pre-fill them. Writes nothing. */
const Detect = z.object({ fileName: z.string().min(1).max(200), sample: z.string().min(1).max(1024 * 1024) });
ingestion.post('/imports/detect', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(Detect, req.body);
  const matrix = parseCsv(b.sample);
  if (matrix.length < 2) throw bad('The file has a header but no data rows');
  const queues = await withTenant(p.tenantId, (tx) => tx.q<QueueRef>('SELECT id, name, code, aht_default, aliases, channel FROM queues WHERE tenant_id = :t'));
  res.json(detectFormat(matrix, b.fileName, queues));
});

/** Flags suspicious rows (kept importable) and records one issue per finding. */
async function qualityAudit(tx: Tx, jobId: string, queues: QueueRef[], channelNotes: ChannelNote[] = [], shifted: { from: string; to: string } | null = null) {
  const name = (id: string) => queues.find((q) => q.id === id)?.name ?? id;
  const issues: { severity: 'ERROR' | 'WARNING' | 'INFO'; entityId: string; entityName: string; issue: string; impact: string; fix: string }[] = [];

  if (shifted) issues.push({ severity: 'INFO', entityId: jobId, entityName: 'Time zone', issue: `Times were read as ${shifted.from} and moved to ${shifted.to}, the organisation's time zone`,
    impact: 'Intervals near midnight can land on the previous or next day, and a day can look shorter or longer at a daylight-saving change.', fix: 'If the file was really exported in the organisation\'s zone, go back and choose that zone.' });
  for (const n of channelNotes) {
    const q = queues.find((x) => x.id === n.queueId);
    const message = n.queueChannel === null ? `Channel '${n.fileValue}' is not one we know` : `Channel '${n.fileValue}' does not match the queue's channel (${(q?.channel ?? '').toLowerCase()})`;
    await tx.exec(`UPDATE import_rows SET row_status = 'WARNING', message = $3 WHERE job_id = $1 AND row_status = 'VALID' AND line = ANY($2::int[])`, [jobId, n.lines, message]);
    issues.push({ severity: 'WARNING', entityId: n.queueId, entityName: q?.name ?? 'Queue', issue: `${n.rows.toLocaleString()} rows say '${n.fileValue}' for a queue whose channel is ${(q?.channel ?? 'unknown').toLowerCase()}${n.queueChannel === null ? ' (not a channel we recognise)' : ''}`,
      impact: 'Chat, email and voice are staffed differently. Volumes from the wrong channel in one queue give the wrong staffing.', fix: 'Check that the file is for this queue, or change the queue\'s channel in Configuration › WFM Groups. The rows are still imported.' });
  }

  const cov = await tx.q<any>(
    `SELECT queue_id, count(DISTINCT day)::int AS days, count(*)::int AS n, min(day)::text AS first_day, max(day)::text AS last_day
     FROM import_rows WHERE job_id = $1 AND row_status <> 'ERROR' GROUP BY queue_id`, [jobId]);
  for (const c of cov) {
    const missing = c.days * 96 - c.n;
    if (missing > 0) issues.push({ severity: 'WARNING', entityId: c.queueId, entityName: name(c.queueId), issue: `${missing.toLocaleString()} of ${(c.days * 96).toLocaleString()} expected 15-minute intervals are missing (${c.firstDay} to ${c.lastDay})`,
      impact: 'Gaps are filled with the same-weekday baseline when forecasting, which slightly blurs the intraday pattern.', fix: 'Re-export the missing intervals from the ACD, or accept the gaps.' });
    if (c.days < 28) issues.push({ severity: 'INFO', entityId: c.queueId, entityName: name(c.queueId), issue: `Only ${c.days} days of history in this file`,
      impact: 'Models need at least 4-8 weeks to be scored reliably; a year or more lets them learn holidays and yearly patterns.', fix: 'Add earlier history if you have it.' });
  }

  // medians per queue and slot are computed first (at most queues x 96 rows) and passed back as literals: joining a grouped
  // subquery to a freshly staged table let the planner re-run the aggregate per row, which stalled large uploads for good
  const meds = await tx.q<{ queueId: string; slot: number; m: number }>(
    `SELECT queue_id, slot, percentile_cont(0.5) WITHIN GROUP (ORDER BY volume)::float8 AS m FROM import_rows WHERE job_id = $1 AND row_status <> 'ERROR' GROUP BY queue_id, slot`, [jobId]);
  const outliers = meds.length ? await tx.exec(
    `UPDATE import_rows r SET row_status = 'WARNING', message = 'Volume is more than 5x the usual for this interval'
     FROM unnest($2::uuid[], $3::int[], $4::float8[]) AS med(queue_id, slot, m)
     WHERE r.job_id = $1 AND r.queue_id = med.queue_id AND r.slot = med.slot AND r.row_status = 'VALID' AND r.volume > 20 AND r.volume > 5 * med.m`,
    [jobId, meds.map((x) => x.queueId), meds.map((x) => x.slot), meds.map((x) => x.m)]) : 0;
  if (outliers) issues.push({ severity: 'WARNING', entityId: jobId, entityName: 'Volume outliers', issue: `${outliers.toLocaleString()} intervals are more than 5x their usual volume`,
    impact: 'Outlier days are detected and replaced by the forecaster, but a wrong export could still skew AHT and intraday shape.', fix: 'Check the flagged rows; import anyway if they are real (a campaign or outage).' });

  const ahtBad = await tx.exec(`UPDATE import_rows SET row_status = 'WARNING', message = 'Handle time over 1 hour' WHERE job_id = $1 AND row_status = 'VALID' AND aht_sec > 3600`, [jobId]);
  if (ahtBad) issues.push({ severity: 'WARNING', entityId: jobId, entityName: 'Handle time', issue: `${ahtBad.toLocaleString()} intervals report an average handle time over one hour`,
    impact: 'Very long AHT inflates staffing requirements.', fix: 'Confirm the AHT unit is seconds and not minutes or milliseconds.' });

  const zero = await tx.q<any>(`SELECT queue_id, count(*)::int AS n FROM (SELECT queue_id, day FROM import_rows WHERE job_id = $1 AND row_status <> 'ERROR' GROUP BY queue_id, day HAVING sum(volume) = 0) z GROUP BY queue_id`, [jobId]);
  for (const z of zero) issues.push({ severity: 'WARNING', entityId: z.queueId, entityName: name(z.queueId), issue: `${z.n} whole days with zero contacts`,
    impact: 'A full day of zeros usually means the feed was down, not that nobody called. Zeros pull the forecast down.', fix: 'Remove those days from the file or mark them as an outage event.' });

  const future = await tx.exec(`UPDATE import_rows SET row_status = 'WARNING', message = 'Date is in the future' WHERE job_id = $1 AND row_status = 'VALID' AND day > current_date`, [jobId]);
  if (future) issues.push({ severity: 'WARNING', entityId: jobId, entityName: 'Future dates', issue: `${future.toLocaleString()} rows are dated in the future`, impact: 'Future rows are not history; they will be treated as actuals.', fix: 'Check the date format (day/month order) in the file.' });

  for (const i of issues) {
    await tx.exec(
      `INSERT INTO data_quality_issues (tenant_id, job_id, severity, category, entity_id, entity_name, issue, impact, remediation) VALUES (:t, $1, $2, 'FORECAST', $3, $4, $5, $6, $7)`,
      [jobId, i.severity, i.entityId, i.entityName, i.issue, i.impact, i.fix]);
  }
  const score = Math.max(0, 100 - issues.filter((i) => i.severity === 'ERROR').length * 25 - issues.filter((i) => i.severity === 'WARNING').length * 8);
  return { score, issues: issues.map((i) => ({ severity: i.severity, entity: i.entityName, issue: i.issue, impact: i.impact, fix: i.fix })) };
}

// ---------------------------------------------------------------- review

/** A background job cut off by a restart would otherwise show as working for ever. Its transaction rolled back, so live data is untouched. */
async function releaseStalled(tx: Tx) {
  await tx.exec(`UPDATE import_jobs SET status = 'FAILED', summary = coalesce(summary, '{}'::jsonb) || '{"error":"The check was interrupted. Upload the file again."}'::jsonb
                  WHERE tenant_id = :t AND status = 'VALIDATING' AND options->>'background' = 'true' AND (options->>'startedAt')::timestamptz < now() - interval '30 minutes'`);
  await tx.exec(`UPDATE import_jobs SET status = 'READY' WHERE tenant_id = :t AND status = 'IMPORTING' AND (options->>'commitStartedAt')::timestamptz < now() - interval '30 minutes'`);
}

ingestion.get('/imports', requires('data:read'), async (req, res) => {
  await withTenant(me(req).tenantId, releaseStalled);
  res.json((await withTenant(me(req).tenantId, (tx) => tx.q<any>('SELECT * FROM import_jobs WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 100'))).map(jobDto));
});

ingestion.get('/imports/:id', requires('data:read'), async (req, res) => {
  const id = String(req.params.id);
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const j = await tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
    if (!j) throw notFound('Import job');
    const errors = await tx.q('SELECT line, message FROM import_rows WHERE job_id = $1 AND row_status = \'ERROR\' ORDER BY line LIMIT 100', [id]);
    const warnings = await tx.q(
      `SELECT r.line, r.message, q.name AS queue, r.day::text AS day, r.slot, r.volume FROM import_rows r LEFT JOIN queues q ON q.id = r.queue_id WHERE r.job_id = $1 AND r.row_status = 'WARNING' ORDER BY r.line LIMIT 100`, [id]);
    const sample = await tx.q(
      `SELECT r.line, q.name AS queue, r.day::text AS day, r.slot, r.volume, r.aht_sec, r.abandoned, r.action, r.row_status AS status, r.prev_volume
       FROM import_rows r JOIN queues q ON q.id = r.queue_id WHERE r.job_id = $1 AND r.row_status <> 'ERROR' ORDER BY (r.action = 'UPDATE') DESC, r.line LIMIT 40`, [id]);
    return { ...jobDto(j), errors, warnings, sample };
  });
  res.json(out);
});

ingestion.delete('/imports/:id', requires('data:import'), async (req, res) => {
  const p = me(req), id = String(req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const j = await tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
    if (!j) throw notFound('Import job');
    if (['COMPLETED', 'COMPLETED_WITH_WARNINGS', 'ROLLED_BACK', 'IMPORTING'].includes(j.status)) throw conflict('A committed import cannot be discarded; roll it back instead.');
    await tx.exec('DELETE FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'IMPORT_JOB', entityId: id, entityName: j.fileName, reason: 'Staged import discarded' });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- 4: atomic commit

const Commit = z.object({ overwrite: z.boolean().optional(), background: z.boolean().optional() });

export async function commitImport(p: Principal, req: import('express').Request | null, id: string, cb: z.infer<typeof Commit>, expected: 'READY' | 'IMPORTING') {
  const out = await withTenant(p.tenantId, async (tx) => {
    await tx.exec("SET LOCAL statement_timeout = '240s'");
    const j = await tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1 FOR UPDATE', [id]);
    if (!j) throw notFound('Import job');
    if (j.status !== expected) throw conflict(`Only a job that passed validation can be committed (this one is ${j.status}).`);
    await tx.exec(`UPDATE import_jobs SET status = 'IMPORTING' WHERE tenant_id = :t AND id = $1`, [id]);
    // what to do with intervals that already have data: the choice made now, else the one made at upload, else replace (how it always was)
    const overwrite = cb.overwrite ?? (typeof j.options?.overwrite === 'boolean' ? j.options.overwrite : true);
    let kept = 0;
    if (!overwrite) {
      // leave them as they are: they count as already in history, so a roll-back has nothing to put back for them
      kept = await tx.exec(`UPDATE import_rows SET action = 'UNCHANGED' WHERE job_id = $1 AND row_status <> 'ERROR' AND action = 'UPDATE'`, [id]);
    }
    await tx.exec(`UPDATE import_jobs SET options = coalesce(options, '{}'::jsonb) || jsonb_build_object('overwrite', $2::boolean, 'keptExisting', $3::int) WHERE tenant_id = :t AND id = $1`, [id, overwrite, kept]);

    // remember what is about to be replaced, so rollback is exact
    await tx.exec(`UPDATE import_rows SET was_new = true WHERE job_id = $1 AND row_status <> 'ERROR' AND action = 'NEW'`, [id]);
    await tx.exec(
      `UPDATE import_rows r SET was_new = false, prev_volume = h.volume, prev_aht_sec = h.aht_sec, prev_abandoned = h.abandoned
       FROM interval_history h WHERE r.job_id = $1 AND r.row_status <> 'ERROR' AND r.action = 'UPDATE' AND h.queue_id = r.queue_id AND h.day = r.day AND h.slot = r.slot`, [id]);
    const tz = await tenantTz(tx);
    await tx.exec(
      `INSERT INTO interval_history (tenant_id, queue_id, day, slot, starts_at, volume, aht_sec, abandoned, source, import_job_id)
       SELECT :t, r.queue_id, r.day, r.slot, ((r.day::timestamp + make_interval(mins => r.slot * 15)) AT TIME ZONE $2), r.volume, r.aht_sec, r.abandoned, 'IMPORT', $1
       FROM import_rows r WHERE r.job_id = $1 AND r.row_status <> 'ERROR' AND r.action IN ('NEW','UPDATE')
       ON CONFLICT (queue_id, day, slot) DO UPDATE SET volume = EXCLUDED.volume, aht_sec = EXCLUDED.aht_sec, abandoned = coalesce(EXCLUDED.abandoned, interval_history.abandoned),
              starts_at = EXCLUDED.starts_at, source = 'IMPORT', import_job_id = EXCLUDED.import_job_id`, [id, tz]);
    const [c] = await tx.q<any>(
      `SELECT count(*) FILTER (WHERE action = 'NEW')::int AS created, count(*) FILTER (WHERE action = 'UPDATE')::int AS updated,
              count(*) FILTER (WHERE action = 'UNCHANGED' OR row_status = 'ERROR')::int AS skipped FROM import_rows WHERE job_id = $1`, [id]);
    const status = j.warningRecords > 0 || j.errorRecords > 0 ? 'COMPLETED_WITH_WARNINGS' : 'COMPLETED';
    await tx.exec(
      `UPDATE import_jobs SET status = $2, created_records = $3, updated_records = $4, skipped_records = $5, completed_at = now(), can_rollback = true WHERE tenant_id = :t AND id = $1`,
      [id, status, c.created, c.updated, c.skipped]);
    await audit(tx, p, req, { action: 'IMPORT', entityType: 'IMPORT_JOB', entityId: id, entityName: j.fileName, reason: 'Committed to live history', after: { created: c.created, updated: c.updated, skipped: c.skipped, keptExisting: kept, overwrite, status } });
    return tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
  });
  await dropCache(p.tenantId, 'holdout:*'); await dropCache(p.tenantId, 'aht:*');
  publish(p.tenantId, ['data', 'imported'], { jobId: id, by: p.name });
  learnFromNewData(p.tenantId);
  return jobDto(out);
}

ingestion.post('/imports/:id/commit', requires('data:import'), async (req, res) => {
  const p = me(req), id = String(req.params.id), cb = parse(Commit, req.body ?? {});
  if (!cb.background) return void res.json(await commitImport(p, req, id, cb, 'READY'));
  const job = await withTenant(p.tenantId, (tx) => tx.one<any>(
    `UPDATE import_jobs SET status = 'IMPORTING', options = (coalesce(options, '{}'::jsonb) - 'commitError') || jsonb_build_object('commitStartedAt', now())
      WHERE tenant_id = :t AND id = $1 AND status = 'READY' RETURNING *`, [id]));
  if (!job) throw conflict('Only a job that passed validation can be committed.');
  res.status(202).json(jobDto(job));
  setImmediate(() => void commitImport(p, req, id, cb, 'IMPORTING')
    .then((done) => tell(p, 'Your import is saved', `${done.fileName}: ${done.createdRecords} intervals added, ${done.updatedRecords} replaced.`, id))
    .catch(async (e) => {
      console.error('[import] commit failed', e);
      await withTenant(p.tenantId, (tx) => tx.exec(`UPDATE import_jobs SET status = 'READY', options = coalesce(options, '{}'::jsonb) || jsonb_build_object('commitError', $2::text) WHERE tenant_id = :t AND id = $1 AND status = 'IMPORTING'`, [id, plainError(e)])).catch(() => undefined);
      await tell(p, 'Your import was not saved', `${job.fileName}: ${plainError(e)}`, id);
    }));
});

// ---------------------------------------------------------------- 5: rollback

ingestion.post('/imports/:id/rollback', requires('data:rollback'), async (req, res) => {
  const p = me(req), id = String(req.params.id);
  const reason = parse(z.object({ reason: z.string().min(3, 'is required') }), req.body).reason;
  const out = await withTenant(p.tenantId, async (tx) => {
    const j = await tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1 FOR UPDATE', [id]);
    if (!j) throw notFound('Import job');
    if (!j.canRollback || j.isRolledBack) throw conflict('This import cannot be rolled back.');
    const [{ n }] = await tx.q<{ n: number }>(
      `SELECT count(*)::int AS n FROM import_rows r JOIN interval_history h ON h.queue_id = r.queue_id AND h.day = r.day AND h.slot = r.slot
       WHERE r.job_id = $1 AND r.action IN ('NEW','UPDATE') AND h.import_job_id IS DISTINCT FROM r.job_id`, [id]);
    if (n > 0) throw conflict(`${n.toLocaleString()} of these intervals were changed again by a later import or live feed. Roll those back first.`);
    const removed = await tx.exec(
      `DELETE FROM interval_history h USING import_rows r WHERE r.job_id = $1 AND r.was_new AND h.queue_id = r.queue_id AND h.day = r.day AND h.slot = r.slot`, [id]);
    const restored = await tx.exec(
      `UPDATE interval_history h SET volume = r.prev_volume, aht_sec = r.prev_aht_sec, abandoned = r.prev_abandoned, source = 'RESTORED', import_job_id = NULL
       FROM import_rows r WHERE r.job_id = $1 AND r.action = 'UPDATE' AND NOT coalesce(r.was_new, false) AND h.queue_id = r.queue_id AND h.day = r.day AND h.slot = r.slot`, [id]);
    await tx.exec(`UPDATE import_jobs SET status = 'ROLLED_BACK', is_rolled_back = true, can_rollback = false WHERE tenant_id = :t AND id = $1`, [id]);
    await audit(tx, p, req, { action: 'ROLLBACK', entityType: 'IMPORT_JOB', entityId: id, entityName: j.fileName, reason, diffSummary: `${removed} intervals removed, ${restored} restored` });
    return tx.one<any>('SELECT * FROM import_jobs WHERE tenant_id = :t AND id = $1', [id]);
  });
  await dropCache(p.tenantId, 'holdout:*'); await dropCache(p.tenantId, 'aht:*');
  res.json(jobDto(out));
});

// ---------------------------------------------------------------- coverage, quality, template

ingestion.get('/coverage', requires('data:read'), async (req, res) => {
  res.json(await withTenant(me(req).tenantId, (tx) => tx.q(
    // from the daily rollup (one row per queue per day, kept exact by triggers on interval_history), not from every interval row
    `SELECT q.id AS queue_id, q.name, q.channel, min(h.day)::text AS first_day, max(h.day)::text AS last_day, count(h.day)::int AS days, coalesce(sum(h.intervals), 0)::int AS intervals,
            greatest(0, count(h.day) * 96 - coalesce(sum(h.intervals), 0))::int AS missing_intervals,
            coalesce(sum(h.volume) FILTER (WHERE h.day = current_date), 0)::int AS volume_today
     FROM queues q LEFT JOIN interval_daily h ON h.queue_id = q.id WHERE q.tenant_id = :t GROUP BY q.id ORDER BY q.name`)));
});

ingestion.get('/quality', requires('data:read'), async (req, res) => {
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const live: any[] = [];
    const cov = await tx.q<any>(
      `SELECT q.id, q.name, max(h.day)::text AS last_day, (current_date - max(h.day))::int AS stale_days, count(h.day)::int AS days,
              greatest(0, count(h.day) * 96 - coalesce(sum(h.intervals), 0))::int AS missing
       FROM queues q LEFT JOIN interval_daily h ON h.queue_id = q.id WHERE q.tenant_id = :t GROUP BY q.id, q.name`);
    for (const c of cov) {
      if (c.days === 0) live.push({ id: `nohist-${c.id}`, severity: 'WARNING', category: 'FORECAST', entityId: c.id, entityName: c.name, issue: 'No interval history', impactDescription: 'A forecast cannot be created for this queue.', suggestedRemediation: 'Import history or connect the live feed.', createdAt: new Date().toISOString() });
      else {
        if (c.staleDays > 2) live.push({ id: `stale-${c.id}`, severity: 'WARNING', category: 'FORECAST', entityId: c.id, entityName: c.name, issue: `Newest data is ${c.staleDays} days old (${c.lastDay})`, impactDescription: 'Forecasts start from the last complete day, so they are extrapolating further than they should.', suggestedRemediation: 'Check the ACD feed or import the latest days.', createdAt: new Date().toISOString() });
        if (c.missing > 0) live.push({ id: `gaps-${c.id}`, severity: 'INFO', category: 'FORECAST', entityId: c.id, entityName: c.name, issue: `${c.missing.toLocaleString()} intervals missing inside the history`, impactDescription: 'Gaps are filled with the same-weekday baseline.', suggestedRemediation: 'Re-export the missing intervals.', createdAt: new Date().toISOString() });
      }
    }
    const clock = await feedClock(tx);
    if (clock.lastAcceptedAt && clock.directSilentOpenMin > clock.lateAfterMin) live.push({ id: 'feed-late', severity: 'WARNING', category: 'FEED', entityId: 'direct-feed', entityName: 'Direct feed', issue: `No data for ${Math.round(clock.directSilentOpenMin)} minutes while the queues were open`, impactDescription: 'Live coverage and the accuracy checks are working from older numbers.', suggestedRemediation: 'Check that the phone system is still sending. See Data Management › Data Feeds.', createdAt: new Date().toISOString() });
    const stored = await tx.q<any>(`SELECT id, severity, category, entity_id, entity_name, issue, impact AS impact_description, remediation AS suggested_remediation, created_at FROM data_quality_issues WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 100`);
    return [...live, ...stored];
  });
  res.json(out);
});

ingestion.get('/import-template', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="interval-history-template.csv"');
  res.send(TEMPLATE_CSV);
});

// ---------------------------------------------------------------- live feed

const LiveRow = z.object({
  queue: z.string().optional(), queueId: z.string().optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.number().int().min(0).max(95).optional(), time: z.string().optional(),
  volume: z.number().int().min(0), ahtSec: z.number().positive().optional(), abandoned: z.number().int().min(0).nullish(),
  timeZone: z.string().min(1).max(64).optional(),
});
// timeZone: the zone the sender's days and times are in (for one row, or for the whole message). Without it, and without an offset on the time, they are taken as the organisation's own.
export const LiveRows = z.object({ rows: z.array(LiveRow).min(1).max(5000), timeZone: z.string().min(1).max(64).optional() });

export type FeedSource = 'API' | 'NATS';

/** `record: false` is for connectors, which keep their own run history instead of counting as the direct feed.
 * `dryRun` checks the rows exactly as a real message would be checked, but saves nothing and leaves no receipt (the "send a test row" button). */
export async function ingestLive(tenantId: string, input: z.infer<typeof LiveRows>['rows'], opts: { source?: FeedSource; dryRun?: boolean; record?: boolean; timeZone?: string } = {}): Promise<{ accepted: number; errors: { index: number; message: string }[] }> {
  return withTenant(tenantId, async (tx) => {
    const queues = await tx.q<QueueRef>('SELECT id, name, code, aht_default FROM queues WHERE tenant_id = :t');
    const errors: { index: number; message: string }[] = [];
    const rows: { queueId: string; day: string; slot: number; volume: number; aht: number; ab: number | null }[] = [];
    const orgZone = await tenantTz(tx);
    const movers = new Map<string, ReturnType<typeof slotMover>>();
    const moverFor = (zone: string | null) => movers.get(zone ?? '') ?? movers.set(zone ?? '', slotMover(zone, orgZone)).get(zone ?? '')!;
    input.forEach((r, index) => {
      const ref = r.queueId ? queues.find((q) => q.id === r.queueId) : queues.find((q) => q.name.toLowerCase() === (r.queue ?? '').toLowerCase() || q.code.toLowerCase() === (r.queue ?? '').toLowerCase());
      if (!ref) return errors.push({ index, message: `Unknown queue '${r.queue ?? r.queueId}'` });
      let slot = r.slot;
      if (slot === undefined && r.time) { const m = /^(\d{1,2}):(\d{2})/.exec(r.time); if (m) slot = Math.floor((+m[1] * 60 + +m[2]) / 15); }
      if (slot === undefined || slot < 0 || slot > 95) return errors.push({ index, message: 'Give a slot (0-95) or a time like 09:15' });
      const zone = r.timeZone ?? opts.timeZone ?? null;
      if (zone && !validZone(zone)) return errors.push({ index, message: `'${zone}' is not a time zone we know. Use a name such as UTC or Asia/Kolkata.` });
      const offset = r.slot === undefined && r.time ? trailingOffset(r.time) : null;      // "09:15+05:30" or "09:15Z" says its own
      const at = offset !== null ? moverFor(null).moveFromOffset(r.day, slot * 15, offset) : moverFor(zone).move(r.day, slot * 15);
      rows.push({ queueId: ref.id, day: at.day, slot: at.slot, volume: r.volume, aht: Math.round(r.ahtSec ?? ref.ahtDefault), ab: r.abandoned ?? null });
    });
    if (!opts.dryRun && opts.record !== false) {
      await tx.exec(
        `INSERT INTO feed_receipts (tenant_id, source, rows_received, rows_accepted, rows_rejected, errors) VALUES (:t, $1, $2, $3, $4, $5)`,
        [opts.source ?? 'API', input.length, rows.length, errors.length, JSON.stringify(errors.slice(0, 50).map((e) => ({ index: e.index, queue: input[e.index]?.queue ?? input[e.index]?.queueId ?? '', message: e.message })))]);
      await tx.exec(`DELETE FROM feed_receipts WHERE tenant_id = :t AND received_at < now() - interval '30 days'`);
    }
    if (rows.length && !opts.dryRun) {
      // the last row for an interval wins (one statement cannot update the same row twice)
      const last = [...new Map(rows.map((r) => [`${r.queueId}|${r.day}|${r.slot}`, r])).values()];
      await tx.exec(
        `INSERT INTO interval_history (tenant_id, queue_id, day, slot, starts_at, volume, aht_sec, abandoned, source)
         SELECT :t, x.q, x.d, x.s, ((x.d::timestamp + make_interval(mins => x.s * 15)) AT TIME ZONE $1), x.v, x.a, x.b, 'LIVE'
         FROM unnest($2::uuid[], $3::date[], $4::int[], $5::int[], $6::int[], $7::int[]) AS x(q, d, s, v, a, b)
         ON CONFLICT (queue_id, day, slot) DO UPDATE SET volume = EXCLUDED.volume, aht_sec = EXCLUDED.aht_sec, abandoned = coalesce(EXCLUDED.abandoned, interval_history.abandoned), source = 'LIVE'`,
        [orgZone, last.map((r) => r.queueId), last.map((r) => r.day), last.map((r) => r.slot), last.map((r) => r.volume), last.map((r) => r.aht), last.map((r) => r.ab)]);
    }
    return { accepted: rows.length, errors };
  });
}

/** A message that could not even be read (wrong shape) still leaves a receipt, so it shows up as a rejection instead of vanishing. */
export async function recordFeedRejection(tenantId: string, source: FeedSource, message: string) {
  await withTenant(tenantId, (tx) => tx.exec(
    `INSERT INTO feed_receipts (tenant_id, source, rows_received, rows_accepted, rows_rejected, errors) VALUES (:t, $1, 1, 0, 1, $2)`,
    [source, JSON.stringify([{ index: 0, queue: '', message }])]));
}

ingestion.post('/ingest', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(LiveRows, req.body);
  const r = await ingestLive(p.tenantId, b.rows, { source: 'API', timeZone: b.timeZone });
  if (r.accepted) { await dropCache(p.tenantId, 'holdout:*'); publish(p.tenantId, ['data', 'actuals'], { accepted: r.accepted }); learnFromNewData(p.tenantId); }
  res.json(r);
});

// ---------------------------------------------------------------- feed health

/** Checks a message the way the live feed would, without saving anything. Lets whoever sets up the phone system confirm their message is right. */
ingestion.post('/ingest/check', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(LiveRows, req.body);
  res.json(await ingestLive(p.tenantId, b.rows, { dryRun: true, timeZone: b.timeZone }));
});

const FeedSettings = z.object({ lateAfterMin: z.number().int().min(5).max(1440) });
ingestion.put('/ingest/settings', requires('data:import'), async (req, res) => {
  const p = me(req), b = parse(FeedSettings, req.body);
  await withTenant(p.tenantId, async (tx) => {
    const set = [b.lateAfterMin, p.name];
    if (!await tx.exec('UPDATE feed_settings SET late_after_min = $1, updated_by = $2, updated_at = now() WHERE tenant_id = :t', set))
      await tx.exec('INSERT INTO feed_settings (tenant_id, late_after_min, updated_by) VALUES (:t, $1, $2)', set);
  });
  res.json({ lateAfterMin: b.lateAfterMin });
});

/** How long the feed has been silent, counted only while queues were open, plus whether they are open right now. Shared by the status page and Data Quality. */
async function feedClock(tx: Tx, groupId: string | null = null) {
  const lateAfterMin = (await tx.one<{ lateAfterMin: number }>('SELECT late_after_min FROM feed_settings WHERE tenant_id = :t'))?.lateAfterMin ?? 30;
  const tz = await tenantTz(tx);
  const windows = await tx.q<Window>('SELECT open_slot AS open, close_slot AS close FROM queues WHERE tenant_id = :t AND ($1::uuid IS NULL OR wfm_group_id = $1)', [groupId]);
  const last = await tx.one<{ at: Date | null }>(`SELECT max(received_at) FILTER (WHERE rows_accepted > 0) AS at FROM feed_receipts WHERE tenant_id = :t`);
  const now = new Date();
  return {
    lateAfterMin, tz, windows, now, lastAcceptedAt: last?.at ?? null, closedNow: !isOpenAt(now, tz, windows),
    directSilentOpenMin: last?.at ? openMinutesBetween(new Date(last.at), now, tz, windows, lateAfterMin) : 0,
  };
}

ingestion.get('/ingest/status', requires('data:read'), async (req, res) => {
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    const clock = await feedClock(tx);
    const { lateAfterMin } = clock;
    const d = await tx.one<any>(
      `SELECT count(*)::int AS receipts, max(received_at) AS last_attempt_at, max(received_at) FILTER (WHERE rows_accepted > 0) AS last_received_at,
              coalesce(sum(rows_received) FILTER (WHERE received_at > now() - interval '24 hours'), 0)::int AS received_24h,
              coalesce(sum(rows_rejected) FILTER (WHERE received_at > now() - interval '24 hours'), 0)::int AS rejected_24h,
              coalesce(sum(rows_accepted) FILTER (WHERE received_at > now() - interval '24 hours'), 0)::int AS accepted_24h
       FROM feed_receipts WHERE tenant_id = :t`);
    const direct = {
      state: feedState({ everReceived: d!.receipts > 0, minutesSilent: d!.lastReceivedAt ? clock.directSilentOpenMin : null, lateAfterMin, received24h: d!.received24h, rejected24h: d!.rejected24h, closedNow: clock.closedNow }),
      lastReceivedAt: d!.lastReceivedAt, lastAttemptAt: d!.lastAttemptAt, accepted24h: d!.accepted24h, rejected24h: d!.rejected24h,
    };
    const conns = await tx.q<any>(
      `SELECT c.id, c.name, c.category, c.method, c.preset, c.status, c.backfill_status, c.config, c.wfm_group_id, c.schedule_min, c.schedule_at, c.schedule_days, c.next_run_at, c.last_received_at, c.last_error,
              r.started_at AS last_run_at, r.status AS last_run_status, r.message AS last_run_message,
              (SELECT max(started_at) FROM integration_runs x WHERE x.connector_id = c.id AND x.status <> 'FAILED') AS last_ok_run_at,
              (SELECT count(*)::int FROM integration_files f WHERE f.connector_id = c.id AND f.status = 'NEEDS_ATTENTION') AS files_need_attention
       FROM integration_connectors c
       LEFT JOIN LATERAL (SELECT started_at, status, message FROM integration_runs x WHERE x.connector_id = c.id ORDER BY started_at DESC LIMIT 1) r ON true
       WHERE c.tenant_id = :t ORDER BY c.name`);
    const connectors = [];
    for (const c of conns.filter((x) => presetById(x.preset)?.writesTo === 'interval_history')) {   // this page is about forecast history only: agent state, HR and CRM connectors live in Integration Station
      const scheduled = c.scheduleMin !== null;
      let state: FeedState;
      if (c.status === 'DRAFT') state = 'NOT_SET_UP';
      else if (c.status === 'PAUSED') state = 'PAUSED';
      else if (c.status === 'ERROR' || c.lastRunStatus === 'FAILED') state = 'FAILING';
      else if (scheduled) {
        // a polled source is judged on its polls: nothing new in a file folder is fine, a missed poll is not
        const silent = c.lastOkRunAt ? (Date.now() - new Date(c.lastOkRunAt).getTime()) / 60_000 : null;
        state = feedState({ everReceived: !!c.lastOkRunAt, minutesSilent: silent, lateAfterMin: Math.max(lateAfterMin, 2 * maxGapMin({ everyMin: c.scheduleMin, at: c.scheduleAt ?? null, days: c.scheduleDays ?? null })) });
      } else {
        const cc = c.wfmGroupId ? await feedClock(tx, c.wfmGroupId) : clock;
        const silentOpen = c.lastReceivedAt ? openMinutesBetween(new Date(c.lastReceivedAt), cc.now, cc.tz, cc.windows, lateAfterMin) : null;
        state = feedState({ everReceived: !!c.lastReceivedAt, minutesSilent: silentOpen, lateAfterMin, closedNow: cc.closedNow });
      }
      const kind = sourceKind(c.preset);
      const canPull = pullSupport(presetById(c.preset), c.config ?? {}).canPull;
      connectors.push({ id: c.id, name: c.name, kind, status: c.status, backfillStatus: c.backfillStatus,
        nextStep: nextStep({ kind, status: c.status, backfillStatus: c.backfillStatus, scheduled, canPull, everReceived: !!(c.lastReceivedAt || c.lastRunAt) }), category: c.category, method: c.method, preset: c.preset, lastReceivedAt: c.lastReceivedAt, lastError: c.lastRunStatus === 'FAILED' ? (c.lastRunMessage ?? c.lastError) : c.lastError, state, scheduleMin: c.scheduleMin, scheduleAt: c.scheduleAt ?? null, scheduleDays: c.scheduleDays ?? null, nextRunAt: c.nextRunAt, lastRunAt: c.lastRunAt, lastRunStatus: c.lastRunStatus, filesNeedAttention: c.filesNeedAttention });
    }
    const recent = await tx.q<any>(`SELECT received_at, source, rows_received, rows_accepted, rows_rejected FROM feed_receipts WHERE tenant_id = :t ORDER BY received_at DESC LIMIT 10`);
    const rejects = await tx.q<any>(
      `SELECT r.received_at, r.source, e->>'queue' AS queue, (e->>'index')::int AS row_index, e->>'message' AS message
       FROM feed_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.errors) e WHERE r.tenant_id = :t ORDER BY r.received_at DESC, row_index LIMIT 100`);
    return { lateAfterMin, closedNow: clock.closedNow, timezone: clock.tz, direct, connectors, recent, rejects };
  }));
});
