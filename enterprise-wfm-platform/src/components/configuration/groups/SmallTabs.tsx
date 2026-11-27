/** The smaller tabs of a group: shrinkage categories, manual coverage windows, and the history of changes. */
import { LoadState, TableSkeleton } from '../../common/loading';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, CoverageWindow, DOW, GroupDto, ShrinkageCategory } from '../../../services/api';
import { Banner, Btn, Empty, Field, Input, Select, Table } from '../../forecasting/ui';
import { useApi } from '../../forecasting/hooks';
import { Confirm, FIELD_LABEL, HistoryRow, Site, showValue, when } from './shared';

import { t as tx } from '../../../i18n';
const BAR = ['var(--brand)', '#4F6F8F', '#2F7D5A', '#B7791F', '#8A6FA8', '#C84A4A', '#737373', '#5C9EAD'];

export const ShrinkageTab: React.FC<{ group: GroupDto; canWrite: boolean }> = ({ group, canWrite }) => {
  const [tick, setTick] = useState(0);
  const cats = useApi<ShrinkageCategory[]>(`/config/groups/${group.id}/shrinkage-categories`, [tick]);
  const [f, setF] = useState<{ name: string; pct: number } | null>(null);
  const [del, setDel] = useState<ShrinkageCategory | null>(null);
  const [error, setError] = useState('');
  if (cats.data === null) return <LoadState state={cats} what="the shrinkage categories" skeleton={<TableSkeleton rows={3} cols={3} />}>{() => null}</LoadState>;
  const list = cats.data;
  const total = Math.round(list.reduce((s, c) => s + c.pct, 0) * 100) / 100;
  const act = async (fn: () => Promise<unknown>, after: () => void) => { setError(''); try { await fn(); after(); setTick((t) => t + 1); } catch (e: any) { setError(e.message); setDel(null); } };

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-[#6B6B6B]">{list.length === 0 ? <>{tx("a.SmallTabs.noCategoriesSoStaffingUses")}{' '}<b>{group.shrinkagePercent}%</b>{' '}{tx("a.SmallTabs.fromTheGroupSSettings")}</> : <>{tx("a.SmallTabs.staffingUsesThe")}{' '}<b>{total}%</b>{' '}{tx("a.SmallTabs.totalOfTheseCategoriesInstead", { shrinkagePercent: group.shrinkagePercent })}</>}</p>
      {list.length > 0 && (
        <>
          <div className="flex h-3 rounded overflow-hidden bg-[#F5F5F0] border border-[#E5E5E0]" role="img" aria-label={tx("a.SmallTabs.shrinkageInTotal", { total })}>
            {list.map((c, i) => <div key={c.id} title={`${c.name} ${c.pct}%`} style={{ width: `${(c.pct / Math.max(total, 100)) * 100}%`, background: BAR[i % BAR.length] }} />)}
          </div>
          <Table head={['Category', 'Percent', '']} right={[1, 2]}>
            {list.map((c, i) => (
              <tr key={c.id}>
                <td className="p-2.5"><span className="inline-block w-2.5 h-2.5 rounded-sm me-2 align-middle" style={{ background: BAR[i % BAR.length] }} />{tx(c.name)}</td>
                <td className="p-2.5 text-end font-mono">{c.pct}%</td>
                <td className="p-2.5 text-end">{canWrite && <button aria-label={tx("a.SmallTabs.delete", { name: c.name })} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setDel(c)}><Trash2 className="w-4 h-4" /></button>}</td>
              </tr>
            ))}
            <tr className="bg-[#FAFAF8] font-semibold"><td className="p-2.5">{tx("a.SmallTabs.total")}</td><td className="p-2.5 text-end font-mono">{total}%</td><td /></tr>
          </Table>
        </>
      )}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {canWrite && (f ? (
        <div className="border border-[#E5E5E0] rounded-lg p-3 bg-[#FAFAF8] space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-start">
            <div className="col-span-2"><Field label={tx("a.SmallTabs.name")}><Input autoFocus value={tx(f.name)} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tx("a.SmallTabs.eGTraining")} /></Field></div>
            <Field label={tx("a.SmallTabs.percent")}><Input type="number" min={0} max={90} value={f.pct} onChange={(e) => setF({ ...f, pct: Number(e.target.value) })} /></Field>
          </div>
          <div className="flex gap-2"><Btn variant="primary" disabled={!f.name.trim()} onClick={() => act(() => api(`/config/groups/${group.id}/shrinkage-categories`, { method: 'POST', body: f }), () => setF(null))}>{tx("a.SmallTabs.add")}</Btn><Btn onClick={() => setF(null)}>{tx("a.SmallTabs.cancel")}</Btn></div>
        </div>
      ) : <div><Btn onClick={() => setF({ name: '', pct: 5 })}><Plus className="w-3.5 h-3.5" />{tx("a.SmallTabs.addCategory")}</Btn></div>)}
      {del && <Confirm title={tx("a.SmallTabs.delete2", { name: del.name })} confirmLabel={tx("a.SmallTabs.deleteCategory")} danger onCancel={() => setDel(null)} onConfirm={() => act(() => api(`/config/groups/${group.id}/shrinkage-categories/${del.id}`, { method: 'DELETE' }), () => setDel(null))}>
        <p>{tx("a.SmallTabs.staffingForWillCount", { name: group.name })}{' '}{Math.round((total - del.pct) * 100) / 100}{tx("a.SmallTabs.shrinkage")}{list.length === 1 ? tx("a.SmallTabs.andFallBackToThe", { shrinkagePercent: group.shrinkagePercent }) : ''}{' '}{tx("a.SmallTabs.fromNowOn")}</p>
      </Confirm>}
    </div>
  );
};

type WindowKind = 'MANUAL' | 'DEFAULT' | 'FLOOR';
const KIND_TEXT: Record<WindowKind, { title: string; blurb: string; empty: string; hint: string }> = {
  MANUAL: { title: 'Fixed staffing (no forecast)', blurb: 'Weekly windows that say how many people are needed, for schedules built without a forecast.', empty: 'No fixed staffing windows', hint: 'Add windows if you want to build schedules without a forecast.' },
  DEFAULT: { title: 'Hours that are not forecast', blurb: 'In these hours the forecast is ignored (also on imported forecasts) and this many people are planned instead. Use it for quiet night hours or hours with no forecast.', empty: 'No hours set aside', hint: 'Every hour follows the forecast until you add a window here.' },
  FLOOR: { title: 'Minimum staffing', blurb: 'The plan never goes below this many people in these hours, whatever the forecast needs. A separate safety floor, for example two people on the phones at all times.', empty: 'No minimum set', hint: 'The plan follows the forecast alone until you add a minimum.' },
};

export const CoverageTab: React.FC<{ group: GroupDto; canWrite: boolean }> = ({ group, canWrite }) => (
  <div className="space-y-8">
    {(['DEFAULT', 'FLOOR', 'MANUAL'] as WindowKind[]).map((k) => <WindowsEditor key={k} group={group} canWrite={canWrite} kind={k} />)}
  </div>
);

const WindowsEditor: React.FC<{ group: GroupDto; canWrite: boolean; kind: WindowKind }> = ({ group, canWrite, kind }) => {
  const [tick, setTick] = useState(0);
  const text = KIND_TEXT[kind];
  const windows = useApi<CoverageWindow[]>(`/config/groups/${group.id}/coverage-windows?kind=${kind}`, [tick]);
  const [f, setF] = useState<{ dayOfWeek: number; startTime: string; endTime: string; headcount: number } | null>(null);
  const [del, setDel] = useState<CoverageWindow | null>(null);
  const [error, setError] = useState('');
  if (windows.data === null) return <LoadState state={windows} what="the coverage windows" skeleton={<TableSkeleton rows={3} cols={4} />}>{() => null}</LoadState>;
  const list = [...windows.data].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  const act = async (fn: () => Promise<unknown>, after: () => void) => { setError(''); try { await fn(); after(); setTick((t) => t + 1); } catch (e: any) { setError(e.message); setDel(null); } };

  return (
    <div className="space-y-3">
      <h3 className="text-[14px] font-semibold">{tx(text.title)}</h3>
      <p className="text-[12px] text-[#6B6B6B]">{text.blurb}</p>
      {list.length === 0 ? <Empty title={text.empty}>{tx(text.hint)}</Empty> : (
        <Table head={['Day', 'Window', 'People needed', '']} right={[2, 3]}>
          {list.map((w) => (
            <tr key={w.id}>
              <td className="p-2.5">{DOW[w.dayOfWeek]}</td>
              <td className="p-2.5 font-mono text-[12px]">{w.startTime}–{w.endTime}</td>
              <td className="p-2.5 text-end">{w.headcount}</td>
              <td className="p-2.5 text-end">{canWrite && <button aria-label={`Delete ${DOW[w.dayOfWeek]} ${w.startTime}-${w.endTime}`} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setDel(w)}><Trash2 className="w-4 h-4" /></button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {canWrite && (f ? (
        <div className="border border-[#E5E5E0] rounded-lg p-3 bg-[#FAFAF8] space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-start">
            <Field label={tx("a.SmallTabs.day")}><Select value={f.dayOfWeek} onChange={(e) => setF({ ...f, dayOfWeek: Number(e.target.value) })}>{DOW.map((d, n) => <option key={d} value={n}>{d}</option>)}</Select></Field>
            <Field label={tx("a.SmallTabs.start")}><Input type="time" step={900} value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
            <Field label={tx("a.SmallTabs.end")}><Input type="time" step={900} value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
            <Field label={tx("a.SmallTabs.peopleNeeded")}><Input type="number" min={0} max={500} value={f.headcount} onChange={(e) => setF({ ...f, headcount: Number(e.target.value) })} /></Field>
          </div>
          {f.endTime === f.startTime && <p className="text-[12px] text-[#BC3F3F]">{tx("a.SmallTabs.theEndMustBeAfter")}</p>}
          {f.endTime < f.startTime && f.endTime !== '' && <p className="text-[12px] text-[#6B6B6B]">{tx('This window runs through midnight: it is kept as the evening of the chosen day plus the morning after.')}</p>}
          <div className="flex gap-2"><Btn variant="primary" disabled={f.endTime === f.startTime || !f.endTime} onClick={() => act(() => api(`/config/groups/${group.id}/coverage-windows`, { method: 'POST', body: { ...f, kind } }), () => setF(null))}>{tx("a.SmallTabs.add")}</Btn><Btn onClick={() => setF(null)}>{tx("a.SmallTabs.cancel")}</Btn></div>
        </div>
      ) : <div><Btn onClick={() => setF({ dayOfWeek: 0, startTime: '09:00', endTime: '17:00', headcount: 1 })}><Plus className="w-3.5 h-3.5" />{tx("a.SmallTabs.addWindow")}</Btn></div>)}
      {del && <Confirm title={tx("a.SmallTabs.deleteThisWindow")} confirmLabel={tx("a.SmallTabs.deleteWindow")} danger onCancel={() => setDel(null)} onConfirm={() => act(() => api(`/config/groups/${group.id}/coverage-windows/${del.id}`, { method: 'DELETE' }), () => setDel(null))}>
        <p>{DOW[del.dayOfWeek]} {del.startTime}–{del.endTime}, {del.headcount} {del.headcount === 1 ? 'person' : 'people'}.</p>
      </Confirm>}
    </div>
  );
};

export const HistoryTab: React.FC<{ group: GroupDto; sites: Site[]; tick: number }> = ({ group, sites, tick }) => {
  const rows = useApi<HistoryRow[]>(`/config/groups/${group.id}/history`, [tick]);
  if (rows.data === null) return <LoadState state={rows} what="the history" skeleton={<TableSkeleton rows={5} cols={2} />}>{() => null}</LoadState>;
  if (!rows.data.length) return <Empty title={tx("a.SmallTabs.noChangesRecordedYet")}>{tx("a.SmallTabs.changesToThisGroupAnd")}</Empty>;
  return (
    <ol className="divide-y divide-[#E5E5E0] border border-[#E5E5E0] rounded-lg">
      {rows.data.map((r) => (
        <li key={r.id} className="p-3 space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-[13px]"><span className="font-semibold">{r.actor}</span> <span className="text-[#525252]">{r.action === 'CREATE' ? 'created' : r.action === 'DELETE' ? 'deleted' : r.action === 'IMPORT' ? 'imported' : 'changed'} {r.what.toLowerCase()}</span></div>
            <div className="text-[11px] text-[#6B6B6B]">{when(r.at)}</div>
          </div>
          {r.summary && <div className="text-[12px] text-[#525252]">{r.summary}</div>}
          {r.changes.length > 0 && <ul className="text-[12px] text-[#171717] space-y-0.5">{r.changes.map((c) => <li key={c.field}><span className="text-[#6B6B6B]">{FIELD_LABEL[c.field] ?? c.field}:</span> {showValue(c.field, c.from, sites)} → <b>{showValue(c.field, c.to, sites)}</b></li>)}</ul>}
          {r.reason && <div className="text-[12px] italic text-[#525252]">“{r.reason}”</div>}
        </li>
      ))}
    </ol>
  );
};
