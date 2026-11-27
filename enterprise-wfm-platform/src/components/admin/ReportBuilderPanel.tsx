/**
 * Alerts & Reports › Report builder. Pick a dataset, the columns, filters, grouping and totals; see the rows; save the report to run again; download the rows as a spreadsheet file.
 * Below it, how to take whole tables into a data warehouse or BI tool (the export is in slices of days, with an API key that has the right read scope).
 */
import React, { useState } from 'react';
import { api, download } from '../../services/api';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Col = { id: string; label: string; type: 'text' | 'number' | 'date' | 'bool' };
type DS = { id: string; label: string; about: string; columns: Col[] };
type Filter = { col: string; op: string; value: string };
type Measure = { fn: string; col: string };
type Spec = { dataset: string; columns?: string[]; filters?: { col: string; op: string; value?: unknown }[]; groupBy?: string[]; measures?: { fn: string; col?: string }[]; limit?: number };
type Result = { columns: Col[]; rows: Record<string, unknown>[]; truncated: boolean; limit: number };
type Saved = { id: string; name: string; spec: Spec };
const OPS: [string, string][] = [['=', 'is'], ['!=', 'is not'], ['>', 'is more than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'], ['contains', 'contains'], ['in', 'is one of (comma separated)'], ['between', 'is between (two values, comma separated)'], ['is_null', 'is empty'], ['not_null', 'is not empty']];
const FN: [string, string][] = [['count', 'Count rows'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Smallest'], ['max', 'Largest']];

export const ReportBuilderPanel: React.FC = () => {
  const cat = useApi<{ datasets: DS[] }>('/adhoc/datasets');
  const [tick, setTick] = useState(0);
  const saved = useApi<Saved[]>('/adhoc/saved', [tick]);
  const [ds, setDs] = useState('');
  const [cols, setCols] = useState<string[] | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [groupBy, setGroupBy] = useState<string[]>([]);
  const [measures, setMeasures] = useState<Measure[]>([]);
  const [res, setRes] = useState<Result | null>(null);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = cat.data?.datasets.find((x) => x.id === (ds || cat.data?.datasets[0]?.id));
  if (!cat.data) return <Card title={tx("a.ReportBuilderPanel.reportBuilder")}>{cat.error ? <Banner kind="err">{cat.error}</Banner> : <p className="text-[13px] text-[#6B6B6B]">{tx("a.ReportBuilderPanel.loading")}</p>}</Card>;
  if (!d) return <Card title={tx("a.ReportBuilderPanel.reportBuilder")}><p className="text-[13px] text-[#6B6B6B]">{tx("a.ReportBuilderPanel.yourRoleCannotReadAny")}</p></Card>;
  const chosen = cols ?? d.columns.map((c) => c.id);
  const num = d.columns.filter((c) => c.type === 'number');
  const grouped = groupBy.length > 0 || measures.length > 0;
  const spec = (): Spec => ({
    dataset: d.id, columns: grouped ? undefined : chosen, groupBy: groupBy.length ? groupBy : undefined, limit: 1000,
    measures: grouped ? (measures.length ? measures : [{ fn: 'count', col: '' }]).map((m) => (m.fn === 'count' ? { fn: 'count' } : { fn: m.fn, col: m.col })) : undefined,
    filters: filters.filter((f) => f.col).map((f) => ({ col: f.col, op: f.op, value: f.op === 'in' ? f.value.split(',').map((x) => x.trim()).filter(Boolean) : f.op === 'between' ? f.value.split(',').map((x) => x.trim()) : f.value })),
  });
  const run = async () => { setBusy(true); setNotice(null); try { setRes(await api<Result>('/adhoc/run', { method: 'POST', body: spec() })); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); setRes(null); } finally { setBusy(false); } };
  const load = (s: Spec) => {
    setDs(s.dataset); setCols(s.columns ?? null); setGroupBy(s.groupBy ?? []);
    setMeasures((s.measures ?? []).map((m) => ({ fn: m.fn, col: m.col ?? '' })));
    setFilters((s.filters ?? []).map((f) => ({ col: f.col, op: f.op, value: Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '') }))); setRes(null);
  };
  const csv = async () => { try { await download('/adhoc/csv', `report-${d.id}.csv`, { method: 'POST', body: spec() }); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } };
  const toggle = (id: string) => setCols(chosen.includes(id) ? chosen.filter((x) => x !== id) : d.columns.map((c) => c.id).filter((x) => chosen.includes(x) || x === id));

  return (
    <div className="space-y-4" data-testid="report-builder">
      {notice && <Banner kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Banner>}
      <Card title={tx("a.ReportBuilderPanel.reportBuilder")} sub={tx("a.ReportBuilderPanel.buildAReportFromYour")}>
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <div className="space-y-3">
            <Field label={tx("a.ReportBuilderPanel.reportOn")} hint={d.about}><Select value={d.id} onChange={(e) => { setDs(e.target.value); setCols(null); setFilters([]); setGroupBy([]); setMeasures([]); setRes(null); }}>{cat.data.datasets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
            {saved.data && saved.data.length > 0 && (
              <Field label={tx("a.ReportBuilderPanel.savedReports")}><Select value="" onChange={(e) => { const s = saved.data!.find((x) => x.id === e.target.value); if (s) { load(s.spec); setName(s.name); } }}><option value="">{tx("a.ReportBuilderPanel.openOne")}</option>{saved.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>)}
            {!grouped && (
              <div><div className="text-[12px] font-semibold mb-1">{tx("a.ReportBuilderPanel.columns")}</div>
                <div className="max-h-48 overflow-auto space-y-1">{d.columns.map((c) => <label key={c.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} />{c.label}</label>)}</div></div>)}
          </div>
          <div className="space-y-3">
            <div><div className="text-[12px] font-semibold mb-1">{tx("a.ReportBuilderPanel.onlyRowsWhere")}</div>
              {filters.map((f, i) => (
                <div key={i} className="mb-1.5 flex flex-wrap items-center gap-2">
                  <Select className="!w-48" value={f.col} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, col: e.target.value } : x)))}><option value="">{tx("a.ReportBuilderPanel.column")}</option>{d.columns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>
                  <Select className="!w-56" value={f.op} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, op: e.target.value } : x)))}>{OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                  {f.op !== 'is_null' && f.op !== 'not_null' && <Input className="!w-56" value={f.value} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} placeholder={tx("a.ReportBuilderPanel.valueDatesAs202611")} />}
                  <button className="text-[12px] underline text-[#BC3F3F]" onClick={() => setFilters(filters.filter((_, k) => k !== i))}>{tx("a.ReportBuilderPanel.remove")}</button>
                </div>))}
              <Btn onClick={() => setFilters([...filters, { col: '', op: '=', value: '' }])}>{tx("a.ReportBuilderPanel.addACondition")}</Btn>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><div className="text-[12px] font-semibold mb-1">{tx("a.ReportBuilderPanel.groupByOptional")}</div>
                <div className="max-h-28 overflow-auto space-y-1">{d.columns.filter((c) => c.type !== 'number').map((c) => <label key={c.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={groupBy.includes(c.id)} onChange={(e) => setGroupBy(e.target.checked ? [...groupBy, c.id] : groupBy.filter((x) => x !== c.id))} />{c.label}</label>)}</div></div>
              <div><div className="text-[12px] font-semibold mb-1">{tx("a.ReportBuilderPanel.totalsOptional")}</div>
                {measures.map((m, i) => (
                  <div key={i} className="mb-1.5 flex items-center gap-2">
                    <Select className="!w-36" value={m.fn} onChange={(e) => setMeasures(measures.map((x, k) => (k === i ? { ...x, fn: e.target.value } : x)))}>{FN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                    {m.fn !== 'count' && <Select className="!w-44" value={m.col} onChange={(e) => setMeasures(measures.map((x, k) => (k === i ? { ...x, col: e.target.value } : x)))}><option value="">{tx("a.ReportBuilderPanel.of")}</option>{(m.fn === 'min' || m.fn === 'max' ? d.columns : num).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select>}
                    <button className="text-[12px] underline text-[#BC3F3F]" onClick={() => setMeasures(measures.filter((_, k) => k !== i))}>{tx("a.ReportBuilderPanel.remove")}</button>
                  </div>))}
                <Btn onClick={() => setMeasures([...measures, { fn: 'count', col: '' }])}>{tx("a.ReportBuilderPanel.addATotal")}</Btn></div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Btn variant="primary" disabled={busy} onClick={() => void run()}>{tx("a.ReportBuilderPanel.showTheReport")}</Btn>
              <Btn disabled={busy} onClick={() => void csv()}>{tx("a.ReportBuilderPanel.downloadAsASpreadsheetFile")}</Btn>
              <Input className="!w-48" value={name} onChange={(e) => setName(e.target.value)} placeholder={tx("a.ReportBuilderPanel.nameToSaveIt")} />
              <Btn disabled={busy || !name.trim()} onClick={() => void (async () => { try { await api('/adhoc/saved', { method: 'POST', body: { name: name.trim(), spec: spec() } }); setTick((x) => x + 1); setNotice({ kind: 'ok', text: tx("a.ReportBuilderPanel.saved") }); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } })()}>{tx("a.ReportBuilderPanel.save")}</Btn>
            </div>
          </div>
        </div>
      </Card>
      {res && (
        <Card title={`${res.rows.length} ${res.rows.length === 1 ? 'row' : 'rows'}`} sub={res.truncated ? tx("a.ReportBuilderPanel.showingTheFirstNarrowIt", { limit: res.limit }) : undefined}>
          <div className="overflow-auto max-h-[28rem] border border-[#E5E5E0] rounded">
            <table className="w-full text-[12px]"><thead className="sticky top-0 bg-[#FAFAF8] text-[#6B6B6B]"><tr>{res.columns.map((c) => <th key={c.id} className={`p-2 font-semibold ${c.type === 'number' ? 'text-end' : 'text-start'}`}>{c.label}</th>)}</tr></thead>
              <tbody>{res.rows.map((r, i) => <tr key={i} className="border-t border-[#F0F0EB]">{res.columns.map((c) => <td key={c.id} className={`p-2 ${c.type === 'number' ? 'text-end' : ''}`}>{r[c.id] === null ? '' : String(r[c.id]).slice(0, 10) === String(r[c.id]) && c.type === 'date' ? String(r[c.id]) : c.type === 'date' ? String(r[c.id]).slice(0, 10) : String(r[c.id])}</td>)}</tr>)}</tbody></table>
          </div>
        </Card>)}
      <Card title={tx("a.ReportBuilderPanel.dataExportForAWarehouse")} sub={tx("a.ReportBuilderPanel.takeWholeTablesASlice")}>
        <div className="text-[13px] space-y-1.5 max-w-3xl">
          <p>{tx("a.ReportBuilderPanel.createAnApiKeyUnder")}</p>
          <pre className="rounded bg-[#FAFAF8] border border-[#E5E5E0] p-2 text-[12px] overflow-x-auto">GET /api/v1/export/shifts?from=2026-11-01&to=2026-11-30&format=ndjson{'\n'}Authorization: Bearer wfm_&lt;id&gt;_&lt;secret&gt;</pre>
          <p>{tx("a.ReportBuilderPanel.tables")}{' '}{cat.data.datasets.map((x) => x.label).join(', ')}. Each call returns up to 31 days; keep the last <code>to</code>{' '}{tx("a.ReportBuilderPanel.youTookAndAskFor")}{' '}<code>ndjson</code>{' '}{tx("a.ReportBuilderPanel.oneJsonRowALine")}{' '}<code>csv</code>. <code>GET /api/v1/export/datasets</code>{' '}{tx("a.ReportBuilderPanel.listsTheColumns")}</p>
        </div>
      </Card>
    </div>
  );
};
