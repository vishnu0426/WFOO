/** Running a report: who may, with which filters, over which dates; turning the answer into a file; and keeping a record of what left the system. */
import { raw, withTenant, type Tx } from '../../db.ts';
import { permsOf, type Principal } from '../../auth.ts';
import { bad, HttpError } from '../../http.ts';
import { payWeekFor } from '../payWeek.ts';
import { toPdf } from '../reportPdf.ts';
import { RANGES, resolveRange, type Range } from '../reportTime.ts';
import { compileReport, shapeRows, SpecError, type Spec } from '../reportBuilder.ts';
import { addDays, daysBetween, type Column, type Params, type Report, type Result, type Row, type Grain } from './core.ts';
import { agentTime, coverage, forecastActual, roster, serviceLevel, skillCover, staffingGaps } from './catalogStaffing.ts';
import { absence, adherence, attendance, auditReport, conformance, exceptions, hours, leaveBalances, payroll, shiftTrades, shrinkageReport, timeOff } from './catalogPeople.ts';
import { toXlsx } from './xlsx.ts';

export const CATALOG: Report[] = [coverage, staffingGaps, skillCover, roster, adherence, exceptions, conformance, attendance, absence, forecastActual, shrinkageReport, serviceLevel, agentTime, timeOff, leaveBalances, shiftTrades, hours, payroll, auditReport];
export const reportById = (id: string) => CATALOG.find((r) => r.id === id);

export const may = async (p: Principal, ...perms: string[]) => { const have = await permsOf(p); return perms.every((x) => have.has(x)); };
/** API keys keep working with the data scope they have; a person also needs to be allowed into reports at all. */
export const reportNeeds = (p: Principal, needs: string[]) => (p.scopes ? needs : ['report:read', ...needs]);
export async function requireReport(p: Principal, def: Report) {
  if (!(await may(p, ...reportNeeds(p, def.needs)))) throw new HttpError(403, 'FORBIDDEN', `Your role is not allowed to run "${def.label}" (needs ${reportNeeds(p, def.needs).join(', ')}).`);
}

export interface RunInput {
  groupId?: string | null; teamId?: string | null; employeeId?: string | null; queueId?: string | null;
  range?: string | null; from?: string | null; to?: string | null; grain?: Grain | null; by?: string | null; compare?: boolean;
}

export const tzOf = async (tx: Tx, groupId: string | null) => (await tx.one<{ timezone: string }>(groupId ? 'SELECT timezone FROM wfm_groups WHERE tenant_id = :t AND id = $1' : 'SELECT timezone FROM tenants WHERE id = :t', groupId ? [groupId] : []))?.timezone ?? 'UTC';

/** The dates meant: a named range worked out today in the report's time zone, else the two dates given. */
export async function resolveParams(tx: Tx, input: RunInput): Promise<{ params: Params; weekStart: number; tz: string }> {
  const groupId = input.groupId || null;
  const weekStart = (await payWeekFor(tx, groupId)).start, tz = await tzOf(tx, groupId);
  let from = input.from ?? '', to = input.to ?? '';
  if (input.range) {
    if (!(RANGES as readonly string[]).includes(input.range)) throw bad('That date range is not known.');
    ({ from, to } = resolveRange(input.range as Range, new Date(), tz, weekStart));
  }
  if (!from || !to) throw bad('Give a named range or both dates');
  if (to < from) throw bad('The end date is before the start date');
  if (daysBetween(from, to) > 400) throw bad('A report covers at most 400 days. Choose a shorter period.');
  return { params: { from, to, groupId, teamId: input.teamId || null, employeeId: input.employeeId || null, queueId: input.queueId || null, grain: input.grain ?? 'day', by: input.by ?? '' }, weekStart, tz };
}

export interface Ran extends Result { report: string; label: string; from: string; to: string; tz: string; generatedAt: string; how: string }

export async function runReport(p: Principal, id: string, input: RunInput): Promise<Ran> {
  const def = reportById(id);
  if (!def) throw bad('There is no such report.');
  await requireReport(p, def);
  if (def.groupRequired && !input.groupId) throw bad(`Choose a WFM group for "${def.label}".`);
  const money = await may(p, 'pay:read');
  return withTenant(p.tenantId, async (tx) => {
    const { params, weekStart, tz } = await resolveParams(tx, input);
    if (!params.by) params.by = def.by?.[0].id ?? '';
    else if (!def.by?.some((b) => b.id === params.by)) throw bad('That way of showing the report is not offered.');
    if (!input.grain && def.grains) params.grain = def.grains[0];
    const ctx = { ...params, tx, tenantId: p.tenantId, weekStart, money };
    const result = await def.run(ctx);
    if (input.compare && result.summary?.length) {
      const len = daysBetween(params.from, params.to);
      try {
        const before = await def.run({ ...ctx, from: addDays(params.from, -len), to: addDays(params.from, -1) });
        for (const s of result.summary) { const v = before.summary?.find((x) => x.label === s.label)?.value; s.previous = typeof v === 'number' ? v : null; }
      } catch { /* the earlier period has nothing to compare (no published schedule, say): the figures are shown without it */ }
    }
    return { ...result, report: def.id, label: def.label, from: params.from, to: params.to, tz, generatedAt: new Date().toISOString(), how: def.how };
  });
}

// ---------------------------------------------------------------- saved builder reports, run like any other

export interface Saved { id: string; name: string; spec: Spec; visibility: 'PRIVATE' | 'ROLES' | 'EVERYONE'; sharedRoles: string[]; createdBy: string | null; createdById: string | null }

/** Which saved reports a person may open: their own, those shared with everyone or with their role, and all of them for someone who manages reports. */
export async function savedFor(tx: Tx, p: Principal, id?: string): Promise<Saved[]> {
  const manager = await may(p, 'report:manage');
  return tx.q<any>(
    `SELECT id, name, spec, visibility, shared_roles, created_by, created_by_id FROM adhoc_reports
      WHERE tenant_id = :t AND ($4::uuid IS NULL OR id = $4) AND ($1::boolean OR created_by_id = $2 OR visibility = 'EVERYONE' OR (visibility = 'ROLES' AND $3 = ANY(shared_roles)))
      ORDER BY name`, [manager, p.userId, p.permRole ?? p.role, id ?? null]) as Promise<Saved[]>;
}

/** What a person needs to be allowed to read each builder dataset (an API key needs the same scope). */
export const DATASET_NEEDS: Record<string, string> = {
  employees: 'workforce:read', shifts: 'schedule:read', time_off: 'workforce:read', history: 'data:read', adherence: 'intraday:read', forecast: 'forecast:read',
  punches: 'workforce:read', exceptions: 'intraday:read', leave_years: 'workforce:read', swaps: 'schedule:read', offers: 'schedule:read', agent_states: 'intraday:read', audit: 'audit:read', pay_rates: 'pay:read',
};
export async function mayReadDataset(p: Principal, ds: string): Promise<boolean> {
  return may(p, DATASET_NEEDS[ds] ?? 'workforce:read');
}

export async function runSpec(p: Principal, spec: Spec) {
  if (!(await mayReadDataset(p, spec.dataset))) throw new HttpError(403, 'FORBIDDEN', `Your role is not allowed to read this data (needs ${DATASET_NEEDS[spec.dataset]}).`);
  return withTenant(p.tenantId, async (tx) => {
    const tz = await tzOf(tx, null), weekStart = (await payWeekFor(tx, null)).start;
    let compiled;
    try { compiled = compileReport(spec, { tz, weekStart }); } catch (e) { if (e instanceof SpecError) throw bad(e.message); throw e; }
    const rows = await tx.q<Record<string, unknown>>(compiled.sql, compiled.params);
    return { columns: compiled.columns, ...shapeRows(rows, compiled.columns, compiled.limit), limit: compiled.limit, tz };
  });
}

// ---------------------------------------------------------------- files

export interface Table { columns: string[]; rows: (string | number)[][] }
export const toTable = (columns: Column[] | { id: string; label: string }[], rows: Row[] | Record<string, unknown>[]): Table => ({
  columns: columns.map((c) => c.label),
  rows: rows.map((r: any) => columns.map((c: any) => { const v = r[c.key ?? c.id]; return v === null || v === undefined ? '' : typeof v === 'number' || typeof v === 'string' ? v : String(v); })),
});

const csvCell = (v: unknown) => { const s = String(v ?? ''); const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };   // text that starts with = would be run as a formula by a spreadsheet
export const tableCsv = (t: Table) => [t.columns.map(csvCell).join(','), ...t.rows.map((r) => r.map(csvCell).join(','))].join('\n');

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
export async function branding(orgId: string): Promise<{ name: string; logo: string | null }> {
  const [t] = await raw<{ name: string; logo: string | null }>('SELECT name, logo FROM tenants WHERE id = $1', [orgId]);
  return { name: t?.name ?? '', logo: t?.logo ?? null };
}
const stamp = (d: Date, tz: string) => { try { return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(d) + ` (${tz})`; } catch { return d.toISOString(); } };

export type Format = 'CSV' | 'XLSX' | 'PDF';
export const MIME: Record<Format, string> = { CSV: 'text/csv; charset=utf-8', XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', PDF: 'application/pdf' };

export async function makeFile(orgId: string, format: Format, info: { title: string; label: string; from: string; to: string; tz: string }, t: Table): Promise<Buffer> {
  if (format === 'CSV') return Buffer.from(tableCsv(t), 'utf8');
  if (format === 'XLSX') return toXlsx(info.title, t.columns, t.rows);
  if (t.rows.length > 5000) throw bad('This report is too long for a PDF (over 5,000 rows). Download it as Excel or CSV.');
  const b = await branding(orgId);
  const logo = b.logo && LOGO.test(b.logo) ? Buffer.from(b.logo.slice(b.logo.indexOf(',') + 1), 'base64') : null;
  return toPdf({ title: info.title, subtitle: `${info.label} · ${info.from} to ${info.to}`, orgName: b.name, logo, columns: t.columns, rows: t.rows, generatedAt: stamp(new Date(), info.tz) });
}

export const fileName = (id: string, from: string, to: string, format: Format) => `${id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}-${from}-to-${to}.${format.toLowerCase()}`;

/** Payroll is a data export, not a document to read, so it has no PDF. */
export const formatAllowed = (reportId: string, format: Format) => format !== 'PDF' || reportById(reportId)?.pdf !== false;

/** A record of who took data out, and how. A failure to record must not lose the report the person asked for. */
export async function recordExport(tenantId: string, x: { actor: string; channel: 'SCREEN' | 'EMAIL' | 'API' | 'ODATA' | 'JOB'; report: string; format: string; rows: number; error?: string | null }) {
  try {
    await withTenant(tenantId, (tx) => tx.exec('INSERT INTO report_exports (tenant_id, actor, channel, report, format, row_count, error) VALUES (:t, $1, $2, $3, $4, $5, $6)', [x.actor, x.channel, x.report, x.format, x.rows, x.error ?? null]));
  } catch (e) { console.error('[reports] export not recorded', (e as Error).message); }
}
