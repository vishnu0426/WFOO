/**
 * The ad hoc report builder: a person picks a dataset, the columns, filters, grouping and totals; this turns that into one parameterised SQL query. Pure (no database), so the safety of it is tested alone.
 *
 * Safety is by construction: every table and column in the SQL comes from the fixed datasets below (a name the caller sends is looked up, never pasted in), and every value the caller sends is a bound
 * parameter. Each dataset reads only tables that are limited to the organisation (and to the sites a signed-in person may see) by the database itself, and is also filtered by the organisation in the query.
 */
export type ColType = 'text' | 'number' | 'date' | 'bool';
export interface Col { id: string; label: string; type: ColType; sql: string }
export interface Dataset {
  id: string; label: string; about: string; from: string; tenant: string; cols: Col[];
  /** for the warehouse export: the date column used to take it in slices, and a stable order */
  dateCol?: string; orderBy: string;
}
const c = (id: string, label: string, type: ColType, sql: string): Col => ({ id, label, type, sql });

export const DATASETS: Dataset[] = [
  {
    id: 'employees', label: 'People', about: 'One row per person: team, group, status, contract and dates.',
    from: 'employees e LEFT JOIN teams tm ON tm.id = e.team_id LEFT JOIN wfm_groups g ON g.id = e.primary_group_id', tenant: 'e.tenant_id', orderBy: 'e.employee_number',
    cols: [c('employee_number', 'Employee number', 'text', 'e.employee_number'), c('name', 'Name', 'text', "e.first_name || ' ' || e.last_name"), c('team', 'Team', 'text', 'tm.name'), c('group', 'WFM group', 'text', 'g.name'),
      c('status', 'Status', 'text', 'e.status'), c('hire_date', 'Hire date', 'date', 'e.hire_date'), c('termination_date', 'Last working day', 'date', 'e.termination_date'), c('weekly_contract_hours', 'Contract hours a week', 'number', 'e.weekly_contract_hours'),
      c('location', 'Location', 'text', 'e.location')],
  },
  {
    id: 'shifts', label: 'Shifts', about: 'One row per person per day on a schedule: template, start and length. Filter on schedule status to see only published schedules.',
    from: 'schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id JOIN employees e ON e.id = s.employee_id LEFT JOIN teams tm ON tm.id = e.team_id LEFT JOIN wfm_groups g ON g.id = v.wfm_group_id LEFT JOIN shift_templates t ON t.id = s.template_id',
    tenant: 's.tenant_id', dateCol: 's.day', orderBy: 's.day, e.employee_number',
    cols: [c('day', 'Day', 'date', 's.day'), c('employee_number', 'Employee number', 'text', 'e.employee_number'), c('employee', 'Employee', 'text', "e.first_name || ' ' || e.last_name"), c('team', 'Team', 'text', 'tm.name'), c('group', 'WFM group', 'text', 'g.name'),
      c('template', 'Shift template', 'text', 't.name'), c('start_slot', 'Start (15-minute slot)', 'number', 's.start_slot'), c('hours', 'Hours', 'number', 's.length_slots / 4.0'), c('schedule', 'Schedule', 'text', 'v.name'), c('schedule_status', 'Schedule status', 'text', 'v.status')],
  },
  {
    id: 'time_off', label: 'Time off', about: 'One row per request: type, dates, days and status.',
    from: 'time_off o JOIN employees e ON e.id = o.employee_id LEFT JOIN teams tm ON tm.id = e.team_id', tenant: 'o.tenant_id', dateCol: 'o.start_day', orderBy: 'o.start_day, e.employee_number',
    cols: [c('employee_number', 'Employee number', 'text', 'e.employee_number'), c('employee', 'Employee', 'text', "e.first_name || ' ' || e.last_name"), c('team', 'Team', 'text', 'tm.name'), c('type', 'Type', 'text', 'o.type'), c('status', 'Status', 'text', 'o.status'),
      c('start_day', 'From', 'date', 'o.start_day'), c('end_day', 'To', 'date', 'o.end_day'), c('days', 'Days', 'number', '(o.end_day - o.start_day + 1)'), c('source', 'Entered by', 'text', 'o.source'), c('after_the_fact', 'Recorded after the day', 'bool', 'o.recorded_after_the_fact')],
  },
  {
    id: 'history', label: 'Contact history', about: 'Imported contacts per queue per 15 minutes: volume, handling time, abandoned.',
    from: 'interval_history h JOIN queues q ON q.id = h.queue_id LEFT JOIN wfm_groups g ON g.id = q.wfm_group_id', tenant: 'h.tenant_id', dateCol: 'h.day', orderBy: 'h.day, h.slot, q.name',
    cols: [c('day', 'Day', 'date', 'h.day'), c('slot', 'Interval (15-minute slot)', 'number', 'h.slot'), c('queue', 'Queue', 'text', 'q.name'), c('channel', 'Channel', 'text', 'q.channel'), c('group', 'WFM group', 'text', 'g.name'),
      c('volume', 'Contacts', 'number', 'h.volume'), c('aht_sec', 'Handling time (s)', 'number', 'h.aht_sec'), c('abandoned', 'Abandoned', 'number', 'h.abandoned')],
  },
  {
    id: 'adherence', label: 'Adherence by day', about: 'One row per person per judged day: scheduled and adherent minutes.',
    from: 'adherence_daily a JOIN employees e ON e.id = a.employee_id LEFT JOIN wfm_groups g ON g.id = a.wfm_group_id', tenant: 'a.tenant_id', dateCol: 'a.day', orderBy: 'a.day, e.employee_number',
    cols: [c('day', 'Day', 'date', 'a.day'), c('employee_number', 'Employee number', 'text', 'e.employee_number'), c('employee', 'Employee', 'text', "e.first_name || ' ' || e.last_name"), c('team', 'Team', 'text', 'a.team'), c('group', 'WFM group', 'text', 'g.name'),
      c('scheduled_min', 'Scheduled minutes', 'number', 'a.scheduled_min'), c('adherent_min', 'Adherent minutes', 'number', 'a.adherent_min'), c('adherence_pct', 'Adherence %', 'number', 'CASE WHEN a.scheduled_min > 0 THEN round(100.0 * a.adherent_min / a.scheduled_min, 1) END')],
  },
  {
    id: 'forecast', label: 'Published forecast', about: 'The published short-term forecast per queue per 15 minutes (adjusted volume where it was adjusted).',
    from: "forecast_intervals f JOIN forecast_versions v ON v.id = f.version_id AND v.status = 'PUBLISHED' AND v.kind = 'SHORT' JOIN queues q ON q.id = f.queue_id LEFT JOIN wfm_groups g ON g.id = q.wfm_group_id", tenant: 'f.tenant_id', dateCol: 'f.day', orderBy: 'f.day, f.slot, q.name',
    cols: [c('day', 'Day', 'date', 'f.day'), c('slot', 'Interval (15-minute slot)', 'number', 'f.slot'), c('queue', 'Queue', 'text', 'q.name'), c('group', 'WFM group', 'text', 'g.name'), c('forecast', 'Forecast contacts', 'number', 'coalesce(f.manual, f.volume)'),
      c('low', 'Low estimate', 'number', 'f.p10'), c('high', 'High estimate', 'number', 'f.p90'), c('aht_sec', 'Handling time (s)', 'number', 'f.aht_sec')],
  },
];
export const dataset = (id: string) => DATASETS.find((d) => d.id === id);

export const OPS = ['=', '!=', '>', '>=', '<', '<=', 'contains', 'in', 'between', 'is_null', 'not_null'] as const;
export const FUNCS = ['count', 'sum', 'avg', 'min', 'max'] as const;
export const MAX_ROWS = 10_000;
export interface Spec {
  dataset: string; columns?: string[];
  filters?: { col: string; op: (typeof OPS)[number]; value?: unknown }[];
  groupBy?: string[]; measures?: { fn: (typeof FUNCS)[number]; col?: string; as?: string }[];
  sort?: { col: string; dir?: 'asc' | 'desc' }[]; limit?: number;
}
export interface Compiled { sql: string; params: unknown[]; columns: { id: string; label: string; type: ColType }[]; limit: number }

export class SpecError extends Error {}

/** Turn a spec into SQL with `$n` for every value and `:t` for the organisation. Throws SpecError (a plain-words message) for anything not allowed. */
export function compileReport(spec: Spec): Compiled {
  const ds = dataset(spec.dataset);
  if (!ds) throw new SpecError(`There is no dataset "${String(spec.dataset).slice(0, 40)}".`);
  const byId = new Map(ds.cols.map((x) => [x.id, x]));
  const col = (id: string, what: string): Col => { const x = byId.get(id); if (!x) throw new SpecError(`"${String(id).slice(0, 40)}" is not a column of ${ds.label} (${what}).`); return x; };
  const params: unknown[] = [];
  const bind = (v: unknown) => { params.push(v); return `$${params.length}`; };

  const where: string[] = [`${ds.tenant} = :t`];
  for (const f of spec.filters ?? []) {
    const x = col(f.col, 'filter');
    if (!OPS.includes(f.op)) throw new SpecError(`"${String(f.op).slice(0, 20)}" is not a comparison you can use.`);
    const val = (v: unknown) => {
      if (x.type === 'number') { const n = Number(v); if (v === '' || v === null || !Number.isFinite(n)) throw new SpecError(`${x.label}: "${String(v).slice(0, 30)}" is not a number.`); return n; }
      if (x.type === 'date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new SpecError(`${x.label}: dates look like 2026-11-26.`); return String(v); }
      if (x.type === 'bool') return v === true || v === 'true';
      return String(v);
    };
    switch (f.op) {
      case 'is_null': where.push(`${x.sql} IS NULL`); break;
      case 'not_null': where.push(`${x.sql} IS NOT NULL`); break;
      case 'contains': if (x.type !== 'text') throw new SpecError(`${x.label}: "contains" is for text.`); where.push(`${x.sql} ILIKE '%' || ${bind(String(f.value ?? '').replace(/[\\%_]/g, (m) => '\\' + m))} || '%'`); break;
      case 'in': { const list = Array.isArray(f.value) ? f.value : String(f.value ?? '').split(',').map((s) => s.trim()).filter(Boolean); if (!list.length || list.length > 200) throw new SpecError(`${x.label}: give between 1 and 200 values.`); where.push(`${x.sql} IN (${list.map((v) => bind(val(v))).join(', ')})`); break; }
      case 'between': { const v = Array.isArray(f.value) ? f.value : []; if (v.length !== 2) throw new SpecError(`${x.label}: "between" needs two values.`); where.push(`${x.sql} BETWEEN ${bind(val(v[0]))} AND ${bind(val(v[1]))}`); break; }
      default: where.push(`${x.sql} ${f.op} ${bind(val(f.value))}`);
    }
  }

  const grouped = (spec.groupBy?.length ?? 0) > 0 || (spec.measures?.length ?? 0) > 0;
  const out: { id: string; label: string; type: ColType; sql: string }[] = [];
  const group: string[] = [];
  if (grouped) {
    for (const g of spec.groupBy ?? []) { const x = col(g, 'group by'); out.push({ id: x.id, label: x.label, type: x.type, sql: x.sql }); group.push(x.sql); }
    const measures = spec.measures?.length ? spec.measures : [{ fn: 'count' as const }];
    measures.forEach((m, i) => {
      if (!FUNCS.includes(m.fn)) throw new SpecError(`"${String(m.fn).slice(0, 20)}" is not a total you can use.`);
      const id = (m.as && /^[a-z][a-z0-9_ ]{0,40}$/i.test(m.as) ? m.as.trim() : '') || (m.fn === 'count' && !m.col ? 'rows' : `${m.fn}_${m.col ?? i}`);
      if (m.fn === 'count' && !m.col) { out.push({ id, label: m.as?.trim() || 'Rows', type: 'number', sql: 'count(*)' }); return; }
      const x = col(m.col ?? '', 'total');
      if ((m.fn === 'sum' || m.fn === 'avg') && x.type !== 'number') throw new SpecError(`${x.label}: ${m.fn} needs a number column.`);
      out.push({ id, label: m.as?.trim() || `${m.fn[0].toUpperCase()}${m.fn.slice(1)} of ${x.label.toLowerCase()}`, type: m.fn === 'count' || m.fn === 'sum' || m.fn === 'avg' ? 'number' : x.type, sql: m.fn === 'avg' ? `round(avg(${x.sql})::numeric, 2)` : `${m.fn}(${x.sql})` });
    });
  } else {
    const ids = spec.columns?.length ? spec.columns : ds.cols.map((x) => x.id);
    for (const id of ids) { const x = col(id, 'column'); out.push({ id: x.id, label: x.label, type: x.type, sql: x.sql }); }
  }
  if (new Set(out.map((o) => o.id)).size !== out.length) throw new SpecError('A column or total appears twice.');

  const order: string[] = [];
  for (const s of spec.sort ?? []) {
    const i = out.findIndex((o) => o.id === s.col);
    if (i === -1) throw new SpecError(`Sort by one of the columns shown; "${String(s.col).slice(0, 40)}" is not.`);
    order.push(`${i + 1} ${s.dir === 'desc' ? 'DESC' : 'ASC'}`);
  }
  const limit = Math.max(1, Math.min(MAX_ROWS, Math.floor(spec.limit ?? 1000)));
  const sql = `SELECT ${out.map((o, i) => `${o.sql} AS c${i + 1}`).join(', ')} FROM ${ds.from} WHERE ${where.join(' AND ')}${group.length ? ` GROUP BY ${group.join(', ')}` : ''} ORDER BY ${order.length ? order.join(', ') : group.length ? group.map((_, i) => i + 1).join(', ') : ds.orderBy} LIMIT ${limit + 1}`;
  return { sql, params, columns: out.map(({ id, label, type }) => ({ id, label, type })), limit };
}

/** Rows come back as c1, c2 ...; give them the column ids, and say when there were more than the limit. */
export function shapeRows(rows: Record<string, unknown>[], cols: Compiled['columns'], limit: number): { rows: Record<string, unknown>[]; truncated: boolean } {
  const truncated = rows.length > limit;
  return { truncated, rows: rows.slice(0, limit).map((r) => Object.fromEntries(cols.map((x, i) => [x.id, r[`c${i + 1}`] ?? null]))) };
}

const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : /^[=+\-@]/.test(s) ? `'${s}` : s; };   // a text starting = + - @ must not run as a formula in a spreadsheet
export function toCsv(rows: Record<string, unknown>[], cols: Compiled['columns']): string {
  return '﻿' + [cols.map((x) => cell(x.label)).join(','), ...rows.map((r) => cols.map((x) => cell(r[x.id])).join(','))].join('\r\n') + '\r\n';
}
