/**
 * The shape every ready report has, and the few rules they all share: which people a filter means, which team a day's figures belong to (the team the person was in
 * then), how days are put into weeks and months, and how a share is worked out (nothing to divide by gives "no figure", never 0 or 100).
 */
import type { Tx } from '../../db.ts';

export type ColumnType = 'text' | 'number' | 'percent' | 'date' | 'hours' | 'money';
export interface Column { key: string; label: string; type: ColumnType }
export type Row = Record<string, string | number | null>;
export interface Summary { label: string; value: number | string | null; type: ColumnType; /** what it was in the period before, when asked for */ previous?: number | null }
export interface Chart { type: 'line' | 'bar'; x: string; series: { key: string; label: string }[]; rows?: Row[] }
export interface Result { columns: Column[]; rows: Row[]; summary?: Summary[]; chart?: Chart; notes?: string[]; truncated?: boolean }

export type Grain = 'day' | 'week' | 'month';
export type Filter = 'group' | 'team' | 'employee' | 'queue';
export interface Params { from: string; to: string; groupId: string | null; teamId: string | null; employeeId: string | null; queueId: string | null; grain: Grain; by: string }
export interface Ctx extends Params { tx: Tx; tenantId: string; weekStart: number; /** may see pay rates and amounts */ money: boolean }

export interface Report {
  id: string; area: 'Staffing' | 'Adherence' | 'Attendance' | 'Forecast' | 'Shrinkage' | 'Service' | 'Time off' | 'Shifts' | 'Pay' | 'Audit';
  label: string; help: string; /** how every figure is worked out, in plain words */ how: string;
  /** all of these are needed, on top of report:read */ needs: string[];
  filters: Filter[]; grains?: Grain[]; by?: { id: string; label: string }[];
  /** the report needs one WFM group chosen */ groupRequired?: boolean;
  pdf?: boolean;
  /** looks ahead rather than back, so it opens on the coming days */ future?: boolean;
  run: (c: Ctx) => Promise<Result>;
}

export const MAX_ROWS = 20_000;
export const r1 = (n: number) => Math.round(n * 10) / 10;
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const pct = (part: number, whole: number): number | null => (whole > 0 ? r1((100 * part) / whole) : null);
export const sum = <T>(rows: T[], f: (r: T) => number | null | undefined) => rows.reduce((n, r) => n + (f(r) ?? 0), 0);
export const col = (key: string, label: string, type: ColumnType = 'text'): Column => ({ key, label, type });

export function limitRows(rows: Row[]): { rows: Row[]; truncated: boolean } {
  return rows.length > MAX_ROWS ? { rows: rows.slice(0, MAX_ROWS), truncated: true } : { rows, truncated: false };
}

/** SQL for the first day of the day, pay week or month holding `expr`. `weekStart` is Monday 0 ... Sunday 6 (a number from our own settings, never from the caller). */
export function bucketSql(expr: string, grain: Grain, weekStart: number): string {
  if (grain === 'month') return `date_trunc('month', ${expr})::date`;
  if (grain === 'week') return `(${expr} - ((extract(isodow FROM ${expr})::int - 1 - ${Number(weekStart) % 7} + 7) % 7))`;
  return `${expr}`;
}
export const grainLabel = (g: Grain) => (g === 'day' ? 'Date' : g === 'week' ? 'Week starting' : 'Month starting');

/** The team the person `e` was in on the day `dayExpr`. */
export const teamOnSql = (dayExpr: string) => `(SELECT th.team_id FROM employee_team_history th WHERE th.employee_id = e.id AND th.from_day <= ${dayExpr} ORDER BY th.from_day DESC LIMIT 1)`;

export interface Person { id: string; employeeNumber: string; name: string; teamId: string | null; team: string; groupId: string | null; group: string; status: string; weeklyContractHours: number | null; workDaysPerWeek: number | null }
/** The people a filter means. Team and group are the ones at the end of the period. */
export async function people(c: Ctx, opt: { activeOnly?: boolean } = {}): Promise<Person[]> {
  return c.tx.q<any>(
    `SELECT e.id, e.employee_number, e.first_name || ' ' || e.last_name AS name, tm.id AS team_id, coalesce(tm.name, '') AS team, e.primary_group_id AS group_id, coalesce(g.name, '') AS "group", e.status,
            e.weekly_contract_hours::float8 AS weekly_contract_hours, e.work_days_per_week::int AS work_days_per_week
       FROM employees e LEFT JOIN teams tm ON tm.id = ${teamOnSql('$4::date')} LEFT JOIN wfm_groups g ON g.id = e.primary_group_id
      WHERE e.tenant_id = :t AND ($1::uuid IS NULL OR e.primary_group_id = $1) AND ($2::uuid IS NULL OR tm.id = $2) AND ($3::uuid IS NULL OR e.id = $3)
        AND (NOT $5::boolean OR e.status = 'ACTIVE')
      ORDER BY e.last_name, e.first_name`, [c.groupId, c.teamId, c.employeeId, c.to, !!opt.activeOnly]) as Promise<Person[]>;
}

/** A filter on `e` (an employees row) for one day's figures: group, team on that day, and person. Parameters are $first, $first+1, $first+2. */
export const peopleWhere = (dayExpr: string, first: number) =>
  `($${first}::uuid IS NULL OR e.primary_group_id = $${first}) AND ($${first + 1}::uuid IS NULL OR ${teamOnSql(dayExpr)} = $${first + 1}) AND ($${first + 2}::uuid IS NULL OR e.id = $${first + 2})`;
export const peopleParams = (c: Ctx) => [c.groupId, c.teamId, c.employeeId];

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export function bucketOf(day: string, grain: Grain, weekStart: number): string {
  if (grain === 'month') return `${day.slice(0, 7)}-01`;
  if (grain === 'week') { const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; return addDays(day, -((dow - weekStart + 7) % 7)); }
  return day;
}
export const hhmm = (slot: number) => `${String(Math.floor(slot / 4) % 24).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;

/** Group rows by a key, keeping first-seen order. */
export function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = key(r); const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
  return m;
}
