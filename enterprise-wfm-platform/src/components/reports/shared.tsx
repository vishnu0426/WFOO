/**
 * What every Reports screen shares: the shapes the server sends, how a figure is written, the filter bar, and a result drawn as figures, a chart and a table.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '../forecasting/hooks';
import { Field, Input, Kpi, KpiRow, Select, Banner, Empty } from '../forecasting/ui';
import { loc } from '../../i18n/locale';

export type ColType = 'text' | 'number' | 'percent' | 'date' | 'hours' | 'money' | 'bool';
export interface Column { key: string; label: string; type: ColType }
export type Row = Record<string, any>;
export interface ReportInfo { id: string; area: string; label: string; help: string; how: string; pdf: boolean; filters: string[]; grains: string[]; by: { id: string; label: string }[]; groupRequired: boolean; future: boolean }
export interface Catalog { reports: ReportInfo[]; ranges: { id: string; label: string }[]; saved: { id: string; name: string; createdBy: string | null }[]; favourites: string[] }
export interface Result {
  report: string; label: string; from: string; to: string; tz: string; generatedAt: string; how: string;
  columns: Column[]; rows: Row[]; summary?: { label: string; value: number | string | null; type: ColType; previous?: number | null }[];
  chart?: { type: 'line' | 'bar'; x: string; series: { key: string; label: string }[]; rows?: Row[] }; notes?: string[]; truncated?: boolean; total: number; shown: number;
}
export interface Params { groupId?: string | null; teamId?: string | null; employeeId?: string | null; queueId?: string | null; range?: string | null; from?: string | null; to?: string | null; grain?: string | null; by?: string | null; compare?: boolean }
export interface Choices { groups: { id: string; name: string }[]; teams: { id: string; name: string }[]; queues: { id: string; name: string }[]; people: { id: string; name: string }[] }

export const COLORS = ['#2F7D5A', '#4F6F8F', '#B7791F', '#C84A4A', '#7A5C99'];

export function show(v: unknown, type: ColType): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'date') return String(v).slice(0, 10);
  if (type === 'bool') return v === true || v === 'true' ? 'Yes' : 'No';
  if (typeof v !== 'number') return String(v);
  const n = v.toLocaleString(loc('en'), { maximumFractionDigits: 2 });
  return type === 'percent' ? `${n}%` : type === 'money' ? v.toLocaleString(loc('en'), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n;
}
const numeric = (t: ColType) => t === 'number' || t === 'percent' || t === 'hours' || t === 'money';

export const whenText = (d: string | null | undefined) => (d ? new Date(d).toLocaleString(loc('en'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** The filters a report offers. Everything is optional except where the report says a group is needed. */
export const FilterBar: React.FC<{ report: ReportInfo | null; ranges: { id: string; label: string }[]; value: Params; onChange: (p: Params) => void }> = ({ report, ranges, value, onChange }) => {
  const [find, setFind] = useState('');
  const choices = useApi<Choices>(`/reports/filters?${new URLSearchParams({ ...(value.groupId ? { groupId: value.groupId } : {}), ...(find.length > 1 ? { q: find } : {}) })}`, [value.groupId, find]);
  const set = (patch: Params) => onChange({ ...value, ...patch });
  const has = (f: string) => !report || report.filters.includes(f);
  const custom = !value.range;
  const shownRanges = ranges.filter((r) => report?.future || !r.id.startsWith('NEXT'));
  return (
    <div className="flex flex-wrap items-end gap-3" data-testid="report-filters">
      <Field label="Dates">
        <Select className="!w-auto" value={value.range ?? ''} onChange={(e) => set(e.target.value ? { range: e.target.value, from: null, to: null } : { range: null })}>
          {shownRanges.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          <option value="">Choose dates…</option>
        </Select>
      </Field>
      {custom && <><Field label="From"><Input type="date" className="!w-auto" value={value.from ?? ''} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label="To"><Input type="date" className="!w-auto" value={value.to ?? ''} onChange={(e) => set({ to: e.target.value })} /></Field></>}
      {has('group') && <Field label="WFM group">
        <Select className="!w-auto" value={value.groupId ?? ''} onChange={(e) => set({ groupId: e.target.value || null, queueId: null, employeeId: null })}>
          <option value="">{report?.groupRequired ? 'Choose a group…' : 'All groups'}</option>
          {choices.data?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select></Field>}
      {report && has('team') && <Field label="Team"><Select className="!w-auto" value={value.teamId ?? ''} onChange={(e) => set({ teamId: e.target.value || null })}><option value="">All teams</option>{choices.data?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>}
      {report && has('queue') && <Field label="Queue"><Select className="!w-auto" value={value.queueId ?? ''} onChange={(e) => set({ queueId: e.target.value || null })}><option value="">All queues</option>{choices.data?.queues.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>}
      {report && has('employee') && (choices.data?.people.length ?? 0) > 0 && <>
        <Field label="Find a person"><Input className="!w-36" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or number" /></Field>
        <Field label="Person"><Select className="!w-56" value={value.employeeId ?? ''} onChange={(e) => set({ employeeId: e.target.value || null })}>
          <option value="">Everyone</option>
          {value.employeeId && !choices.data?.people.some((p) => p.id === value.employeeId) && <option value={value.employeeId}>Chosen person</option>}
          {choices.data?.people.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select></Field></>}
      {report && report.grains.length > 1 && <Field label="Show by"><Select className="!w-auto" value={value.grain ?? report.grains[0]} onChange={(e) => set({ grain: e.target.value })}>{report.grains.map((g) => <option key={g} value={g}>{g === 'day' ? 'Day' : g === 'week' ? 'Week' : 'Month'}</option>)}</Select></Field>}
      {report && report.by.length > 1 && <Field label="Break down"><Select className="!w-auto" value={value.by ?? report.by[0].id} onChange={(e) => set({ by: e.target.value })}>{report.by.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</Select></Field>}
    </div>
  );
};

export const ResultChart: React.FC<{ chart: NonNullable<Result['chart']>; rows: Row[] }> = ({ chart, rows }) => {
  const data = (chart.rows ?? rows).slice(0, 200);
  if (data.length < 2 && chart.type === 'line') return null;
  const C = chart.type === 'bar' ? BarChart : LineChart;
  return (
    <div className="h-64" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <C data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#EEEEE8" vertical={false} />
          <XAxis dataKey={chart.x} tick={{ fontSize: 11, fill: '#6B6B6B' }} />
          <YAxis tick={{ fontSize: 11, fill: '#6B6B6B' }} width={44} />
          <Tooltip />
          {chart.series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {chart.series.map((s, i) => (chart.type === 'bar'
            ? <Bar key={s.key} dataKey={s.key} name={s.label} fill={COLORS[i % COLORS.length]} isAnimationActive={false} />
            : <Line key={s.key} dataKey={s.key} name={s.label} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />))}
        </C>
      </ResponsiveContainer>
    </div>
  );
};

const PAGE = 100;

export const ResultView: React.FC<{ result: Result; onDrill?: (row: Row) => ((() => void) | null) }> = ({ result, onDrill }) => {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); setSort(null); setQ(''); }, [result]);
  const rows = useMemo(() => {
    let list = result.rows;
    const needle = q.trim().toLowerCase();
    if (needle) list = list.filter((r) => result.columns.some((c) => String(r[c.key] ?? '').toLowerCase().includes(needle)));
    if (sort) list = [...list].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
    return list;
  }, [result, q, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  return (
    <div className="space-y-4" data-testid="report-result">
      <div className="text-[12px] text-[#6B6B6B]">{result.from} to {result.to} · times in {result.tz} · worked out {whenText(result.generatedAt)}</div>
      {result.notes?.map((n) => <Banner key={n} kind="info">{n}</Banner>)}
      {!!result.summary?.length && (
        <KpiRow>{result.summary.map((s) => {
          const change = typeof s.value === 'number' && typeof s.previous === 'number' ? Math.round((s.value - s.previous) * 100) / 100 : null;
          return <Kpi key={s.label} label={s.label} value={show(s.value, s.type)} sub={change === null ? undefined : change === 0 ? 'Same as the period before' : `${change > 0 ? '▲' : '▼'} ${show(Math.abs(change), s.type === 'percent' ? 'number' : s.type)}${s.type === 'percent' ? ' points' : ''} on the period before`} />;
        })}</KpiRow>)}
      {result.chart && <ResultChart chart={result.chart} rows={result.rows} />}
      {result.rows.length === 0 ? <Empty title="Nothing to show for these filters">Try other dates or a different group.</Empty> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input className="!w-64" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Search these rows" aria-label="Search these rows" />
            <div className="text-[12px] text-[#6B6B6B]">{rows.length.toLocaleString(loc('en'))} {rows.length === 1 ? 'row' : 'rows'}{result.total > result.shown ? ` · the screen holds the first ${result.shown.toLocaleString(loc('en'))} of ${result.total.toLocaleString(loc('en'))}; download for all of them` : ''}{result.truncated ? ' · the report was cut short: narrow the filters' : ''}</div>
          </div>
          <div className="overflow-auto max-h-[32rem] border border-[#E5E5E0] rounded-lg">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-[#FAFAF8] text-[#6B6B6B]">
                <tr>{result.columns.map((c) => <th key={c.key} className={`p-2 font-semibold ${numeric(c.type) ? 'text-end' : 'text-start'}`} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  <button className="font-semibold hover:text-[#171717]" onClick={() => setSort(sort?.key === c.key ? (sort.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}>{c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button></th>)}</tr>
              </thead>
              <tbody>{rows.slice(page * PAGE, (page + 1) * PAGE).map((r, i) => {
                const drill = onDrill?.(r) ?? null;
                return <tr key={i} className="border-t border-[#F0F0EB]">{result.columns.map((c, k) => <td key={c.key} className={`p-2 ${numeric(c.type) ? 'text-end tabular-nums' : ''}`}>
                  {k === 0 && drill ? <button className="underline text-start" onClick={drill}>{show(r[c.key], c.type)}</button> : show(r[c.key], c.type)}</td>)}</tr>;
              })}</tbody>
            </table>
          </div>
          {pages > 1 && <div className="flex items-center gap-3 text-[12px]">
            <button className="underline disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button className="underline disabled:opacity-40" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button></div>}
        </>)}
      <details className="text-[12px] text-[#525252]"><summary className="cursor-pointer font-semibold">How this is worked out</summary><p className="mt-1 max-w-3xl">{result.how}</p></details>
    </div>
  );
};
