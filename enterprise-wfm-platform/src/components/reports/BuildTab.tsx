/**
 * Reports › Build: pick what to report on, the columns, conditions, grouping and totals; see the rows and a chart; save it for yourself or share it. A ready starting point can be
 * picked instead of starting from nothing. Anyone may open a shared report; only its owner (or a report manager) can change or delete it.
 */
import React, { useState } from 'react';
import { api, download } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Select } from '../forecasting/ui';
import { LoadFailed, Waiting } from '../common/loading';
import { ResultChart, show, type Catalog, type Column, type Row } from './shared';

type Col = { id: string; label: string; type: 'text' | 'number' | 'date' | 'bool' };
type DS = { id: string; label: string; about: string; columns: Col[] };
type Filter = { col: string; op: string; value: string };
type Measure = { fn: string; col: string; over: string };
type Spec = {
  dataset: string; columns?: string[]; filters?: { col: string; op: string; value?: unknown }[]; groupBy?: string[]; measures?: { fn: string; col?: string; over?: string }[];
  dateGrain?: { col: string; grain: string }[]; chart?: 'table' | 'bar' | 'line'; sort?: { col: string; dir?: 'asc' | 'desc' }[]; limit?: number;
};
type Saved = { id: string; name: string; spec: Spec; visibility: 'PRIVATE' | 'ROLES' | 'EVERYONE'; sharedRoles: string[]; createdBy: string | null; mine: boolean; canChange: boolean };
type Ran = { columns: { id: string; label: string; type: Col['type'] }[]; rows: Row[]; truncated: boolean; limit: number; tz: string };

const OPS: [string, string][] = [['=', 'is'], ['!=', 'is not'], ['>', 'is more than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'], ['contains', 'contains'], ['in', 'is one of (comma separated)'], ['between', 'is between (two values, comma separated)'], ['period', 'is within (moves with today)'], ['is_null', 'is empty'], ['not_null', 'is not empty']];
const FN: [string, string][] = [['count', 'Count rows'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Smallest'], ['max', 'Largest'], ['percent', 'Percentage']];

const STARTERS: { name: string; spec: Spec }[] = [
  { name: 'Adherence by team and week', spec: { dataset: 'adherence', groupBy: ['team', 'day'], dateGrain: [{ col: 'day', grain: 'week' }], measures: [{ fn: 'percent', col: 'adherent_min', over: 'scheduled_min' }], filters: [{ col: 'day', op: 'period', value: 'LAST_MONTH' }] } },
  { name: 'Contacts and abandoned by queue', spec: { dataset: 'history', groupBy: ['queue'], measures: [{ fn: 'sum', col: 'volume' }, { fn: 'percent', col: 'abandoned', over: 'volume' }], filters: [{ col: 'day', op: 'period', value: 'LAST_MONTH' }], chart: 'bar' } },
  { name: 'Scheduled hours by team', spec: { dataset: 'shifts', groupBy: ['team'], measures: [{ fn: 'sum', col: 'hours' }], filters: [{ col: 'day', op: 'period', value: 'THIS_WEEK' }, { col: 'schedule_status', op: '=', value: 'PUBLISHED' }], chart: 'bar' } },
  { name: 'Time off days by type and month', spec: { dataset: 'time_off', groupBy: ['start_day', 'type'], dateGrain: [{ col: 'start_day', grain: 'month' }], measures: [{ fn: 'sum', col: 'days' }], filters: [{ col: 'status', op: '=', value: 'APPROVED' }] } },
];

export const BuildTab: React.FC = () => {
  const { can } = useForecast();
  const cat = useApi<{ datasets: DS[] }>('/adhoc/datasets');
  const reports = useApi<Catalog>('/reports/catalog');
  const roles = useApi<{ roles?: string[]; custom?: { code: string; name: string }[] }>(can('users:read') ? '/rbac/matrix' : null);
  const [tick, setTick] = useState(0);
  const saved = useApi<Saved[]>('/adhoc/saved', [tick]);
  const [ds, setDs] = useState('');
  const [cols, setCols] = useState<string[] | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [groupBy, setGroupBy] = useState<string[]>([]);
  const [grains, setGrains] = useState<Record<string, string>>({});
  const [measures, setMeasures] = useState<Measure[]>([]);
  const [chart, setChart] = useState<'table' | 'bar' | 'line'>('table');
  const [res, setRes] = useState<Ran | null>(null);
  const [current, setCurrent] = useState<Saved | null>(null);
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Saved['visibility']>('PRIVATE');
  const [sharedRoles, setSharedRoles] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!cat.data) return cat.error ? <LoadFailed what="the report builder" error={cat.error} reload={cat.reload} /> : <Waiting what="the report builder" shape="table" reload={cat.reload} />;
  const d = cat.data.datasets.find((x) => x.id === (ds || cat.data!.datasets[0]?.id));
  if (!d) return <Card title="Report builder"><p className="text-[13px] text-[#6B6B6B]">Your role cannot read any data to report on.</p></Card>;
  const chosen = cols ?? d.columns.map((c) => c.id);
  const num = d.columns.filter((c) => c.type === 'number');
  const grouped = groupBy.length > 0 || measures.length > 0;
  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const spec = (): Spec => ({
    dataset: d.id, columns: grouped ? undefined : chosen, groupBy: groupBy.length ? groupBy : undefined, chart, limit: 1000,
    dateGrain: groupBy.filter((g) => grains[g] && grains[g] !== 'day').map((g) => ({ col: g, grain: grains[g] })),
    measures: grouped ? (measures.length ? measures : [{ fn: 'count', col: '', over: '' }]).map((m) => (m.fn === 'count' ? { fn: 'count' } : m.fn === 'percent' ? { fn: 'percent', col: m.col, over: m.over } : { fn: m.fn, col: m.col })) : undefined,
    filters: filters.filter((f) => f.col).map((f) => ({ col: f.col, op: f.op, value: f.op === 'in' || f.op === 'between' ? list(f.value) : f.value })),
  });
  const clear = () => { setCols(null); setFilters([]); setGroupBy([]); setGrains({}); setMeasures([]); setChart('table'); setRes(null); };
  const load = (s: Spec) => {
    setDs(s.dataset); setCols(s.columns ?? null); setGroupBy(s.groupBy ?? []); setChart(s.chart ?? 'table');
    setGrains(Object.fromEntries((s.dateGrain ?? []).map((g) => [g.col, g.grain])));
    setMeasures((s.measures ?? []).map((m) => ({ fn: m.fn, col: m.col ?? '', over: m.over ?? '' })));
    setFilters((s.filters ?? []).map((f) => ({ col: f.col, op: f.op, value: Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '') }))); setRes(null);
  };
  const act = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); setNotice(null); try { await fn(); if (ok) setNotice({ kind: 'ok', text: ok }); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } finally { setBusy(false); } };
  const run = () => act(async () => { setRes(null); setRes(await api<Ran>('/adhoc/run', { method: 'POST', body: spec() })); });
  const body = () => ({ name: name.trim(), spec: spec(), visibility, sharedRoles: visibility === 'ROLES' ? sharedRoles : [] });
  const save = (asNew: boolean) => act(async () => {
    const r = await api<{ id: string }>(asNew || !current ? '/adhoc/saved' : `/adhoc/saved/${current.id}`, { method: asNew || !current ? 'POST' : 'PUT', body: body() });
    setCurrent({ ...(current ?? { createdBy: null }), id: r.id, ...body(), mine: true, canChange: true } as Saved); setTick((x) => x + 1);
  }, 'Saved. It is listed in the Library.');
  const toggle = (id: string) => setCols(chosen.includes(id) ? chosen.filter((x) => x !== id) : d.columns.map((c) => c.id).filter((x) => chosen.includes(x) || x === id));

  const columns: Column[] = res?.columns.map((c) => ({ key: c.id, label: c.label, type: c.type })) ?? [];
  const axis = columns.find((c) => c.type !== 'number'), series = columns.filter((c) => c.type === 'number').slice(0, 4);
  const allRoles: [string, string][] = [...['WFM_MANAGER', 'FORECAST_PLANNER', 'SCHEDULER', 'SUPERVISOR_RTA', 'ANALYST'].map((r) => [r, r.replace(/_/g, ' ').toLowerCase()] as [string, string]), ...(roles.data?.custom ?? []).map((c) => [c.code, c.name] as [string, string])];

  return (
    <div className="space-y-4" data-testid="report-builder">
      {notice && <Banner kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Banner>}
      <Card title="Start from">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="A ready starting point"><Select className="!w-64" value="" onChange={(e) => { const s = STARTERS[Number(e.target.value)]; if (s && cat.data!.datasets.some((x) => x.id === s.spec.dataset)) { clear(); load(s.spec); setName(s.name); setCurrent(null); setVisibility('PRIVATE'); } else if (s) setNotice({ kind: 'err', text: 'Your role cannot read the data that starting point uses.' }); }}>
            <option value="">Choose…</option>{STARTERS.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</Select></Field>
          {(saved.data?.length ?? 0) > 0 && <Field label="A saved report"><Select className="!w-64" value={current?.id ?? ''} onChange={(e) => { const s = saved.data!.find((x) => x.id === e.target.value); if (s) { load(s.spec); setName(s.name); setCurrent(s); setVisibility(s.visibility); setSharedRoles(s.sharedRoles); } }}>
            <option value="">Choose…</option>{saved.data!.map((s) => <option key={s.id} value={s.id}>{s.name}{s.mine ? '' : ` (${s.createdBy ?? 'shared'})`}</option>)}</Select></Field>}
          <Btn onClick={() => { clear(); setName(''); setCurrent(null); setVisibility('PRIVATE'); setSharedRoles([]); }}>Start empty</Btn>
        </div>
      </Card>
      <Card title="Build the report" sub="Choose the data, then narrow, group and total it.">
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <div className="space-y-3">
            <Field label="Report on" hint={d.about}><Select value={d.id} onChange={(e) => { setDs(e.target.value); clear(); setCurrent(null); }}>{cat.data.datasets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
            {!grouped && (
              <div><div className="text-[12px] font-semibold mb-1">Columns</div>
                <div className="max-h-48 overflow-auto space-y-1">{d.columns.map((c) => <label key={c.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} />{c.label}</label>)}</div></div>)}
          </div>
          <div className="space-y-3">
            <div><div className="text-[12px] font-semibold mb-1">Only rows where</div>
              {filters.map((f, i) => {
                const patch = (p: Partial<Filter>) => setFilters(filters.map((x, k) => (k === i ? { ...x, ...p } : x)));
                return (
                  <div key={i} className="mb-1.5 flex flex-wrap items-center gap-2">
                    <Select className="!w-48" aria-label="Column" value={f.col} onChange={(e) => patch({ col: e.target.value })}><option value="">Column…</option>{d.columns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>
                    <Select className="!w-56" aria-label="Comparison" value={f.op} onChange={(e) => patch({ op: e.target.value, value: e.target.value === 'period' ? 'LAST_7_DAYS' : f.op === 'period' ? '' : f.value })}>{OPS.filter(([v]) => v !== 'period' || d.columns.find((c) => c.id === f.col)?.type === 'date').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                    {f.op === 'period' ? <Select className="!w-48" aria-label="Period" value={f.value} onChange={(e) => patch({ value: e.target.value })}>{reports.data?.ranges.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select>
                      : f.op !== 'is_null' && f.op !== 'not_null' && <Input className="!w-56" aria-label="Value" value={f.value} onChange={(e) => patch({ value: e.target.value })} placeholder="Value (dates as 2026-11-26)" />}
                    <button className="text-[12px] underline text-[#BC3F3F]" onClick={() => setFilters(filters.filter((_, k) => k !== i))}>Remove</button>
                  </div>);
              })}
              <Btn onClick={() => setFilters([...filters, { col: '', op: '=', value: '' }])}>Add a condition</Btn>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><div className="text-[12px] font-semibold mb-1">Group by (optional)</div>
                <div className="max-h-40 overflow-auto space-y-1">{d.columns.filter((c) => c.type !== 'number').map((c) => <div key={c.id} className="flex items-center gap-2 text-[13px]">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={groupBy.includes(c.id)} onChange={(e) => setGroupBy(e.target.checked ? [...groupBy, c.id] : groupBy.filter((x) => x !== c.id))} />{c.label}</label>
                  {c.type === 'date' && groupBy.includes(c.id) && <Select className="!w-28 !py-0.5" aria-label={`${c.label} by`} value={grains[c.id] ?? 'day'} onChange={(e) => setGrains({ ...grains, [c.id]: e.target.value })}><option value="day">by day</option><option value="week">by week</option><option value="month">by month</option></Select>}
                </div>)}</div></div>
              <div><div className="text-[12px] font-semibold mb-1">Totals (optional)</div>
                {measures.map((m, i) => {
                  const patch = (p: Partial<Measure>) => setMeasures(measures.map((x, k) => (k === i ? { ...x, ...p } : x)));
                  return (
                    <div key={i} className="mb-1.5 flex flex-wrap items-center gap-2">
                      <Select className="!w-36" aria-label="Total" value={m.fn} onChange={(e) => patch({ fn: e.target.value })}>{FN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                      {m.fn !== 'count' && <Select className="!w-40" aria-label="Of" value={m.col} onChange={(e) => patch({ col: e.target.value })}><option value="">of…</option>{(m.fn === 'min' || m.fn === 'max' ? d.columns : num).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>}
                      {m.fn === 'percent' && <Select className="!w-40" aria-label="As a share of" value={m.over} onChange={(e) => patch({ over: e.target.value })}><option value="">as a share of…</option>{num.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>}
                      <button className="text-[12px] underline text-[#BC3F3F]" onClick={() => setMeasures(measures.filter((_, k) => k !== i))}>Remove</button>
                    </div>);
                })}
                <Btn onClick={() => setMeasures([...measures, { fn: 'count', col: '', over: '' }])}>Add a total</Btn></div>
            </div>
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <Field label="Draw as"><Select className="!w-32" value={chart} onChange={(e) => setChart(e.target.value as 'table' | 'bar' | 'line')}><option value="table">Table</option><option value="bar">Bar chart</option><option value="line">Line chart</option></Select></Field>
              <Btn variant="primary" disabled={busy} onClick={() => void run()}>Show the report</Btn>
              <Btn disabled={busy} onClick={() => void act(() => download('/adhoc/csv', `report-${d.id}.csv`, { method: 'POST', body: spec() }))}>Download CSV</Btn>
            </div>
          </div>
        </div>
      </Card>
      {res && (
        <Card title={`${res.rows.length} ${res.rows.length === 1 ? 'row' : 'rows'}`} sub={res.truncated ? `Showing the first ${res.limit}; add a condition to narrow it.` : undefined}>
          {chart !== 'table' && axis && series.length > 0 && <ResultChart chart={{ type: chart, x: axis.key, series: series.map((c) => ({ key: c.key, label: c.label })) }} rows={res.rows} />}
          <div className="overflow-auto max-h-[28rem] border border-[#E5E5E0] rounded">
            <table className="w-full text-[12px]"><thead className="sticky top-0 bg-[#FAFAF8] text-[#6B6B6B]"><tr>{columns.map((c) => <th key={c.key} className={`p-2 font-semibold ${c.type === 'number' ? 'text-end' : 'text-start'}`}>{c.label}</th>)}</tr></thead>
              <tbody>{res.rows.map((r, i) => <tr key={i} className="border-t border-[#F0F0EB]">{columns.map((c) => <td key={c.key} className={`p-2 ${c.type === 'number' ? 'text-end' : ''}`}>{show(r[c.key], c.type)}</td>)}</tr>)}</tbody></table>
          </div>
        </Card>)}
      <Card title="Save and share" sub={current && !current.canChange ? 'This report belongs to someone else: you can save your own copy.' : 'People still need their own permission for the data to see the rows.'}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Name"><Input className="!w-64" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            {can('report:share') && <Field label="Who can open it"><Select className="!w-48" value={visibility} onChange={(e) => setVisibility(e.target.value as Saved['visibility'])}><option value="PRIVATE">Only me</option><option value="ROLES">Chosen roles</option><option value="EVERYONE">Everyone with reports</option></Select></Field>}
            {current?.canChange && <Btn variant="primary" disabled={busy || !name.trim()} onClick={() => void save(false)}>Save changes</Btn>}
            <Btn disabled={busy || !name.trim()} onClick={() => void save(true)}>{current ? 'Save as a copy' : 'Save'}</Btn>
            {current?.canChange && <button className="text-[12px] underline text-[#BC3F3F]" onClick={() => confirm(`Delete “${current.name}”? Its timetables are deleted too.`) && void act(async () => { await api(`/adhoc/saved/${current.id}`, { method: 'DELETE' }); setCurrent(null); setName(''); setTick((x) => x + 1); }, 'Deleted.')}>Delete</button>}
          </div>
          {visibility === 'ROLES' && can('report:share') && <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]">{allRoles.map(([k, l]) => <label key={k} className="flex items-center gap-1 capitalize"><input type="checkbox" checked={sharedRoles.includes(k)} onChange={() => setSharedRoles(sharedRoles.includes(k) ? sharedRoles.filter((x) => x !== k) : [...sharedRoles, k])} />{l}</label>)}</div>}
          <p className="text-[12px] text-[#6B6B6B]">To send a saved report on a timetable, go to Administration, Alerts & Messaging, Scheduled reports.</p>
        </div>
      </Card>
    </div>
  );
};
