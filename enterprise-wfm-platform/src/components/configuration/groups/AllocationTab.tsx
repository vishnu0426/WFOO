/**
 * Allocation of agents' time between queues: what share of each person's planned work goes to each queue of this group. The numbers do not change routing or the staffing the forecast
 * needs; they are checked against it (the 100% rule, queues with work and nobody on them, people versus work per queue) and the checks are shown at the top.
 * Edited in the table and saved together; a person can have at most 100% in all.
 */
import { LoadState, TableSkeleton } from '../../common/loading';
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { api, download, GroupDto, Team } from '../../../services/api';
import { Banner, Btn, Empty, Input, Select } from '../../forecasting/ui';
import { useApi } from '../../forecasting/hooks';
import { Confirm, useDebounced } from './shared';

import { t as tx } from '../../../i18n';
import { loc } from '../../../i18n/locale';
type Page = {
  enabled: boolean; group: { id: string; name: string };
  queues: { id: string; name: string; channel: string; people: number; fte: number }[];
  summary: { people: number; withSplit: number };
  total: number; limit: number; offset: number;
  items: { id: string; employeeNumber: string; name: string; teamName: string | null; split: Record<string, number>; total: number }[];
};
type Edits = Record<string, Record<string, string>>;      // person -> queue -> what is typed (blank = none)

const num = (s: string | undefined) => { const n = Number((s ?? '').trim()); return s === undefined || s.trim() === '' || !Number.isFinite(n) ? 0 : n; };

type Health = { people: number; complete: number; partial: number; unallocated: number; alerts: { level: 'error' | 'warn' | 'info'; code: string; text: string }[];
  shares: { id: string; name: string; workShare: number | null; allocatedShare: number | null; fte: number }[] };

/** The allocation checked: how many people have all of their time placed, what is wrong, and each queue's share of the people next to its share of the work. */
const HealthCard: React.FC<{ groupId: string; tick: number }> = ({ groupId, tick }) => {
  const h = useApi<Health>(`/config/groups/${groupId}/allocation/health`, [tick]);
  const d = h.data;
  if (!d || d.people === 0) return null;
  const tone = { error: 'border-[#E8B4B4] bg-[#FDF3F3] text-[#8F2D2D]', warn: 'border-[#E8D49C] bg-[#FFF9E8] text-[#8F6200]', info: 'border-[#D5DDE8] bg-[#F3F6FA] text-[#44546A]' } as const;
  const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
  return (
    <div className="space-y-2" data-testid="allocation-health">
      <div className="flex flex-wrap gap-2 text-[12px]">
        <span className="rounded border border-[#E5E5E0] px-2.5 py-1"><b>{d.complete}</b>{' '}{tx("a.AllocationTab.ofAt100", { people: d.people })}</span>
        {d.partial > 0 && <span className="rounded border border-[#E8D49C] bg-[#FFF9E8] px-2.5 py-1 text-[#8F6200]"><b>{d.partial}</b>{' '}{tx("a.AllocationTab.under100")}</span>}
        {d.unallocated > 0 && <span className="rounded border border-[#E5E5E0] px-2.5 py-1 text-[#6B6B6B]"><b>{d.unallocated}</b>{' '}{tx("a.AllocationTab.notAllocated")}</span>}
      </div>
      {d.alerts.map((a, i) => <div key={i} className={`rounded border px-3 py-2 text-[12px] ${tone[a.level]}`} role={a.level === 'error' ? 'alert' : undefined}>{a.text}</div>)}
      {d.shares.some((x) => x.workShare !== null) && (
        <table className="text-[12px]"><thead className="text-[#6B6B6B]"><tr><th className="pe-4 text-start font-semibold">{tx("a.AllocationTab.queue")}</th><th className="pe-4 text-end font-semibold">{tx("a.AllocationTab.shareOfTheWorkNext")}</th><th className="pe-4 text-end font-semibold">{tx("a.AllocationTab.shareOfAllocatedPeople")}</th><th className="text-end font-semibold">FTE</th></tr></thead>
          <tbody>{d.shares.map((x) => <tr key={x.id}><td className="pe-4">{x.name}</td><td className="pe-4 text-end">{pct(x.workShare)}</td><td className="pe-4 text-end">{pct(x.allocatedShare)}</td><td className="text-end">{x.fte}</td></tr>)}</tbody></table>
      )}
    </div>
  );
};

export const AllocationTab: React.FC<{ group: GroupDto; canWrite: boolean; onChange: () => void }> = ({ group, canWrite, onChange }) => {
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unassigned' | 'assigned'>('all');
  const [limit] = useState(50);
  const [offset, setOffset] = useState(0);
  const search = useDebounced(q.trim());
  useEffect(() => { setOffset(0); }, [search, filter]);
  const page = useApi<Page>(`/config/groups/${group.id}/allocation?q=${encodeURIComponent(search)}&filter=${filter}&limit=${limit}&offset=${offset}`, [tick]);
  const [edits, setEdits] = useState<Edits>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applySplit, setApplySplit] = useState<Record<string, string>>({});
  const [applyTeams, setApplyTeams] = useState<Set<string>>(new Set());
  const teams = useApi<Team[]>(applying ? '/workforce/teams?fields=pick' : null, [applying]);
  const data = page.data;
  const queues = data?.queues ?? [];

  /** What a person's cells show: what was typed, else what is saved. */
  const cell = (id: string, queueId: string, saved: Record<string, number>) => edits[id]?.[queueId] ?? (saved[queueId] !== undefined ? String(saved[queueId]) : '');
  const totalOf = (id: string, saved: Record<string, number>) => Math.round(queues.reduce((t, x) => t + num(cell(id, x.id, saved)), 0) * 100) / 100;
  const edited = Object.keys(edits);
  const overLimit = useMemo(() => {
    if (!data) return [] as string[];
    return edited.filter((id) => { const p = data.items.find((x) => x.id === id); return p ? totalOf(id, p.split) > 100 : false; });
  }, [edits, data]);
  const bad = (s: string) => s.trim() !== '' && (!Number.isFinite(Number(s)) || Number(s) < 0 || Number(s) > 100);
  const anyBad = edited.some((id) => Object.values(edits[id]).some(bad));

  const set = (id: string, queueId: string, v: string) => setEdits((e) => ({ ...e, [id]: { ...(e[id] ?? {}), [queueId]: v } }));
  const discard = () => setEdits({});
  const save = async () => {
    if (!data) return;
    setBusy(true); setError('');
    try {
      const entries = edited.map((id) => {
        const saved = data.items.find((x) => x.id === id)?.split ?? {};
        return { employeeId: id, split: queues.map((x) => ({ queueId: x.id, percent: num(cell(id, x.id, saved)) })).filter((s) => s.percent > 0) };
      });
      for (let i = 0; i < entries.length; i += 200) await api(`/config/groups/${group.id}/allocation`, { method: 'PUT', body: { entries: entries.slice(i, i + 200) } });
      setEdits({}); setTick((t) => t + 1); onChange();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const applyToPicked = async () => {
    setBusy(true); setError('');
    try {
      await api(`/config/groups/${group.id}/allocation/apply`, { method: 'POST', body: { employeeIds: [...picked], teamIds: [...applyTeams], split: queues.map((x) => ({ queueId: x.id, percent: num(applySplit[x.id]) })).filter((s) => s.percent > 0) } });
      setApplying(false); setPicked(new Set()); setApplyTeams(new Set()); setApplySplit({}); setEdits({}); setTick((t) => t + 1); onChange();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const applyTotal = queues.reduce((t, x) => t + num(applySplit[x.id]), 0);

  const from = !data || data.total === 0 ? 0 : offset + 1, to = data ? Math.min(offset + limit, data.total) : 0;
  const allOnPage = !!data && data.items.length > 0 && data.items.every((p) => picked.has(p.id));

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-[#525252] max-w-3xl">{tx("a.AllocationTab.setWhatPercentageOfEach")}</p>
      <HealthCard groupId={group.id} tick={tick} />
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      <LoadState state={page} what="the allocation" skeleton={<TableSkeleton rows={6} cols={6} />}>
        {(d) => d.queues.length === 0 ? <Empty title={tx("a.AllocationTab.thisGroupHasNoQueues")}>{tx("a.AllocationTab.addAQueueOnThe")}</Empty> : (
          <>
            <div className="flex flex-wrap gap-2 text-[12px]">
              {d.queues.map((x) => <span key={x.id} className="rounded border border-[#E5E5E0] bg-[#FAFAF8] px-2.5 py-1"><span className="font-semibold text-[#171717]">{x.name}</span> <span className="text-[#6B6B6B]">{tx("a.AllocationTab.fteFrom", { fte: x.fte, people: x.people })}{' '}{x.people === 1 ? 'person' : 'people'}</span></span>)}
              <span className="rounded border border-[#E5E5E0] px-2.5 py-1 text-[#6B6B6B]">{tx("a.AllocationTab.ofPeopleHaveASplit", { withSplit: d.summary.withSplit, people: d.summary.people })}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative"><Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-[#6B6B6B]" /><Input className="!ps-8 w-64" placeholder={tx("a.AllocationTab.searchPeople")} aria-label={tx("a.AllocationTab.searchPeople")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <Select className="!w-auto" aria-label={tx("a.AllocationTab.show")} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">{tx("a.AllocationTab.everyone")}</option><option value="unassigned">{tx("a.AllocationTab.withoutASplit")}</option><option value="assigned">{tx("a.AllocationTab.withASplit")}</option></Select>
              {canWrite && <Btn onClick={() => setApplying(true)}>{picked.size > 0 ? tx("a.AllocationTab.setTheSameSplitFor", { size: picked.size }) : tx("a.AllocationTab.setTheSameSplitFor2")}</Btn>}
              <Btn onClick={() => download(`/config/groups/${group.id}/allocation/export`, `allocation-${group.code || 'group'}.csv`).catch((e: any) => setError(e.message))}>{tx("a.AllocationTab.exportToAFile")}</Btn>
            </div>

            {d.items.length === 0 ? <Empty title={tx("a.AllocationTab.nobodyMatches")}>{tx("a.AllocationTab.changeTheSearchOrThe")}</Empty> : (
              <div className="overflow-x-auto border border-[#E5E5E0] rounded">
                <table className="w-full text-[13px]">
                  <thead className="bg-[#FAFAF8] text-start text-[12px] text-[#6B6B6B]">
                    <tr>
                      {canWrite && <th className="p-2 w-8"><input type="checkbox" aria-label={tx("a.AllocationTab.selectEveryoneOnThisPage")} checked={allOnPage} onChange={(e) => setPicked(e.target.checked ? new Set([...picked, ...d.items.map((p) => p.id)]) : new Set([...picked].filter((id) => !d.items.some((p) => p.id === id))))} /></th>}
                      <th className="p-2 font-semibold">{tx("a.AllocationTab.person")}</th><th className="p-2 font-semibold">{tx("a.AllocationTab.team")}</th>
                      {d.queues.map((x) => <th key={x.id} className="p-2 font-semibold text-end whitespace-nowrap">{x.name} %</th>)}
                      <th className="p-2 font-semibold text-end">{tx("a.AllocationTab.total")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((p) => {
                      const total = totalOf(p.id, p.split), over = total > 100, dirty = !!edits[p.id];
                      return (
                        <tr key={p.id} className={`border-t border-[#F0F0EB] ${dirty ? 'bg-[#FFFCF2]' : ''}`}>
                          {canWrite && <td className="p-2"><input type="checkbox" aria-label={tx("a.AllocationTab.select", { name: p.name })} checked={picked.has(p.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); e.target.checked ? n.add(p.id) : n.delete(p.id); return n; })} /></td>}
                          <td className="p-2"><div className="font-medium text-[#171717]">{p.name}</div><div className="text-[11px] font-mono text-[#6B6B6B]">{p.employeeNumber}</div></td>
                          <td className="p-2 text-[#525252]">{p.teamName ?? tx("a.AllocationTab.noTeam")}</td>
                          {d.queues.map((x) => {
                            const v = cell(p.id, x.id, p.split);
                            return <td key={x.id} className="p-1.5 text-end"><input inputMode="decimal" aria-label={tx("a.AllocationTab.percent", { name: p.name, name2: x.name })} disabled={!canWrite || busy} value={v} placeholder="–"
                              onChange={(e) => set(p.id, x.id, e.target.value)} className={`w-16 rounded border px-2 py-1 text-end font-mono text-[13px] disabled:bg-[#FAFAF8] ${bad(v) ? 'border-[#BC3F3F]' : 'border-[#E5E5E0]'}`} /></td>;
                          })}
                          <td className={`p-2 text-end font-mono whitespace-nowrap ${over ? 'text-[#BC3F3F] font-semibold' : total === 0 ? 'text-[#9A9A94]' : 'text-[#171717]'}`}>{total === 0 ? '–' : `${total}%`}{over && <div className="text-[11px] font-sans">{tx("a.AllocationTab.over100")}</div>}{!over && total > 0 && total < 100 && <div className="text-[11px] font-sans text-[#6B6B6B]">{Math.round((100 - total) * 100) / 100}{tx("a.AllocationTab.notAssigned")}</div>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#6B6B6B]">
              <span>{d.total === 0 ? tx("a.AllocationTab.noPeople") : `${from}–${to} of ${d.total.toLocaleString(loc())}`}</span>
              <div className="flex gap-1">
                <Btn disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label={tx("a.AllocationTab.previousPage")}><ChevronLeft className="w-3.5 h-3.5" /></Btn>
                <Btn disabled={offset + limit >= d.total} onClick={() => setOffset(offset + limit)} aria-label={tx("a.AllocationTab.nextPage")}><ChevronRight className="w-3.5 h-3.5" /></Btn>
              </div>
            </div>

            {edited.length > 0 && (
              <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 rounded border border-[#E9D9B4] bg-[#FFF8E6] px-3 py-2 text-[13px]">
                <span>{edited.length} {edited.length === 1 ? 'person' : 'people'}{' '}{tx("a.AllocationTab.changedNotSavedYet")}{overLimit.length > 0 && <span className="text-[#BC3F3F]">{' '}{tx("a.AllocationTab.over100FixBeforeSaving", { length: overLimit.length })}</span>}{anyBad && <span className="text-[#BC3F3F]">{' '}{tx("a.AllocationTab.aPercentageIsNotA")}</span>}</span>
                <span className="flex gap-2"><Btn onClick={discard} disabled={busy}>{tx("a.AllocationTab.discard")}</Btn><Btn variant="primary" onClick={save} disabled={busy || overLimit.length > 0 || anyBad}>{busy ? tx("a.AllocationTab.saving") : tx("a.AllocationTab.saveChanges")}</Btn></span>
              </div>
            )}

            {applying && (
              <Confirm title={tx("a.AllocationTab.setTheSameSplitFor3")} confirmLabel={tx("a.AllocationTab.apply")} busy={busy} disabled={applyTotal > 100 || (picked.size === 0 && applyTeams.size === 0)} onCancel={() => setApplying(false)} onConfirm={applyToPicked}>
                <p className="text-[13px] text-[#525252]">{tx("a.AllocationTab.whateverTheyHaveNowIs")}</p>
                <div className="mt-2">
                  <div className="text-[12px] font-semibold text-[#171717]">{tx("a.AllocationTab.who")}</div>
                  <div className="text-[12px] text-[#6B6B6B]">{picked.size} {picked.size === 1 ? 'person' : 'people'}{' '}{tx("a.AllocationTab.tickedInTheTable")}{applyTeams.size ? `, plus everyone in this group who is in the ${applyTeams.size} ${applyTeams.size === 1 ? 'team' : 'teams'} below` : ''}.</div>
                  <div className="mt-1 max-h-32 overflow-y-auto border border-[#E5E5E0] rounded divide-y divide-[#F0F0EB]">
                    {teams.data === null ? <div className="p-2 text-[12px] text-[#6B6B6B]">{tx("a.AllocationTab.loadingTeams")}</div> : teams.data.length === 0 ? <div className="p-2 text-[12px] text-[#6B6B6B]">{tx("a.AllocationTab.noTeams")}</div> : teams.data.map((t) => (
                      <label key={t.id} className="flex items-center gap-2 px-2 py-1.5 text-[13px] cursor-pointer"><input type="checkbox" checked={applyTeams.has(t.id)} onChange={(e) => setApplyTeams((x) => { const n = new Set(x); e.target.checked ? n.add(t.id) : n.delete(t.id); return n; })} />{t.name}</label>
                    ))}
                  </div>
                </div>
                <div className="mt-2 space-y-1.5">
                  {d.queues.map((x) => (
                    <label key={x.id} className="flex items-center justify-between gap-3 text-[13px]"><span>{x.name}</span>
                      <input inputMode="decimal" aria-label={`${x.name} percent`} value={applySplit[x.id] ?? ''} placeholder="–" onChange={(e) => setApplySplit((s) => ({ ...s, [x.id]: e.target.value }))} className={`w-20 rounded border px-2 py-1 text-end font-mono ${bad(applySplit[x.id] ?? '') ? 'border-[#BC3F3F]' : 'border-[#E5E5E0]'}`} /></label>
                  ))}
                </div>
                <p className={`mt-2 text-[12px] ${applyTotal > 100 ? 'text-[#BC3F3F]' : 'text-[#6B6B6B]'}`}>{tx("a.AllocationTab.total")}{' '}{Math.round(applyTotal * 100) / 100}%{applyTotal > 100 ? tx("a.AllocationTab.moreThan100") : applyTotal === 0 ? tx("a.AllocationTab.thisClearsTheirSplit") : ''}</p>
              </Confirm>
            )}
          </>
        )}
      </LoadState>
    </div>
  );
};
