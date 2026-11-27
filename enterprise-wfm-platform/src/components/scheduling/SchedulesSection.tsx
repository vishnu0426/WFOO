/**
 * Scheduling › All Schedules. Every schedule version across every WFM group, not just the one selected at the top of
 * the page — the scheduling equivalent of Forecasting › Forecasts. Click one to open it on the Schedule Timeline.
 * Drafts and archived schedules can be deleted, one at a time or several at once. A published schedule cannot: publish a newer one and it is archived.
 */
import { Waiting } from '../common/loading';
import React, { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, dayYear, ScheduleVersion, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Empty, Field, Input, Pill, Select, Table } from '../forecasting/ui';
import { MultiSelect } from '../common/MultiSelect';

import { t as tx } from '../../i18n';
const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived' };
const STATUS_TONE: Record<string, 'good' | 'neutral'> = { PUBLISHED: 'good', DRAFT: 'neutral', ARCHIVED: 'neutral' };
const updated = (v: ScheduleVersion) => v.publishedAt ?? v.createdAt;
const NOT_PUBLISHED = 'A published schedule cannot be deleted. Publish a newer one first; this one is then archived and can be deleted.';

export const SchedulesSection: React.FC<{ open: (v: ScheduleVersion) => void; onChanged?: () => void }> = ({ open, onChanged }) => {
  const { groups, can } = useForecast();
  const [tick, setTick] = useState(0);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  // the filters are applied by the server and the list comes a page at a time, so it opens as fast with thousands of schedules as with ten
  const [asked, setAsked] = useState(''); const [shown, setShown] = useState(50);
  useEffect(() => { const t = setTimeout(() => setAsked(query.trim()), 300); return () => clearTimeout(t); }, [query]);
  const all = useApi<ScheduleVersion[]>(`/scheduling/versions?limit=${shown}${statuses.length ? `&status=${statuses.join(',')}` : ''}${groupFilter.length ? `&groupIds=${groupFilter.join(',')}` : ''}${asked ? `&q=${encodeURIComponent(asked)}` : ''}`, [tick]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const canDelete = can('schedule:generate');
  const gname = (v: ScheduleVersion) => v.groupName ?? groups.find((g) => g.id === v.wfmGroupId)?.name ?? '–';

  const rows = useMemo(() => [...(all.data ?? [])].sort((a, b) => updated(b).localeCompare(updated(a))), [all.data]);

  const deletable = rows.filter((v) => v.status !== 'PUBLISHED');
  const chosen = deletable.filter((v) => picked.includes(v.id));
  const allTicked = deletable.length > 0 && chosen.length === deletable.length;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  /** Deletes each schedule in turn and reports what happened, so one that cannot go does not hide the others. */
  const remove = async (list: ScheduleVersion[]) => {
    if (!list.length) return;
    const names = list.slice(0, 5).map((v) => `${v.name} (${gname(v)})`).join('\n');
    if (!confirm(`Delete ${list.length === 1 ? 'this schedule' : `these ${list.length} schedules`}?\n\n${names}${list.length > 5 ? `\n…and ${list.length - 5} more` : ''}\n\nThis cannot be undone.`)) return;
    setBusy(true); setNote(null);
    const failed: string[] = [];
    let done = 0;
    for (const v of list) {
      try { await api(`/scheduling/versions/${v.id}`, { method: 'DELETE' }); done++; } catch (e: any) { failed.push(`${v.name}: ${e.message}`); }
    }
    setPicked([]); setTick((t) => t + 1); onChanged?.(); setBusy(false);
    setNote(failed.length
      ? { kind: done ? 'warn' : 'err', text: `${done ? `${done} deleted. ` : ''}${failed.length} could not be deleted: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}` }
      : { kind: 'ok', text: `${done} schedule${done === 1 ? '' : 's'} deleted.` });
  };

  return (
    <Card title={tx("a.SchedulesSection.allSchedules")} sub={tx("a.SchedulesSection.everyScheduleVersionAcrossEvery")}
      actions={canDelete && chosen.length > 0 ? <Btn disabled={busy} onClick={() => remove(chosen)}><Trash2 className="w-3.5 h-3.5" />{tx("a.SchedulesSection.deleteSelected", { length: chosen.length })}</Btn> : undefined}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-56"><Field label={tx("a.SchedulesSection.search")}><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("a.SchedulesSection.searchSchedules")} /></Field></div>
        <div className="w-40"><Field label={tx("a.SchedulesSection.status")}><MultiSelect ariaLabel="Status" allLabel="All statuses" noun={['status', 'statuses']} value={statuses} onChange={setStatuses} options={[{ value: 'DRAFT', label: tx("a.SchedulesSection.draft") }, { value: 'PUBLISHED', label: tx("a.SchedulesSection.published") }, { value: 'ARCHIVED', label: tx("a.SchedulesSection.archived") }]} className="w-full" /></Field></div>
        <div className="w-56"><Field label={tx("a.SchedulesSection.group")}><MultiSelect ariaLabel="Groups" allLabel="All groups" noun={['group', 'groups']} value={groupFilter} onChange={setGroupFilter} options={groups.map((g) => ({ value: g.id, label: g.name }))} className="w-full" /></Field></div>
        <span className="text-[12px] text-[#6B6B6B] ms-auto">{rows.length} schedule{rows.length === 1 ? '' : 's'}</span>
      </div>
      {note && <Banner kind={note.kind} onClose={() => setNote(null)}>{note.text}</Banner>}
      {all.error && <p className="text-[12px] text-[#BC3F3F]">{all.error}</p>}
      {all.data === null && !all.error ? <Waiting what="schedules" shape="table" reload={all.reload} /> : rows.length === 0 && !all.loading ? (
        <Empty title={tx("a.SchedulesSection.noSchedulesYet")}>{tx("a.SchedulesSection.generateTheFirstOneUnder")}</Empty>
      ) : (
        <Table head={[
          canDelete ? <input key="all" type="checkbox" aria-label={tx("a.SchedulesSection.selectAllDraftsAndArchived")} checked={allTicked} disabled={deletable.length === 0} onChange={() => setPicked(allTicked ? [] : deletable.map((v) => v.id))} /> : '',
          'Schedule', 'Group', 'Dates', 'Status', 'Ver.', 'Coverage', 'People', 'Updated', '',
        ]}>
          {rows.map((v) => (
            <tr key={v.id} className="cursor-pointer hover:bg-[#FAFAF8]" onClick={() => open(v)}>
              <td className="p-3 w-8" onClick={(e) => e.stopPropagation()}>
                {canDelete && v.status !== 'PUBLISHED' && <input type="checkbox" aria-label={tx("a.SchedulesSection.select", { name: v.name })} checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />}
              </td>
              <td className="p-3 font-semibold"><button className="hover:underline" onClick={(e) => { e.stopPropagation(); open(v); }}>{v.name}</button>{v.stale && v.stale.length > 0 && <span className="ms-2"><Pill tone="warn" title={v.stale.join(' ')}>{tx("a.SchedulesSection.outOfDate")}</Pill></span>}</td>
              <td className="p-3 text-[#6B6B6B]">{gname(v)}</td>
              <td className="p-3 text-[12px] text-[#6B6B6B]">{dayYear(v.periodStart)} → {dayYear(v.periodEnd)}</td>
              <td className="p-3"><Pill tone={STATUS_TONE[v.status]}>{STATUS_LABEL[v.status]}</Pill></td>
              <td className="p-3 text-[12px]">v{v.seq}</td>
              <td className="p-3 text-[12px]">{v.stats?.coverage ? `${Math.round(v.stats.coverage.percent)}%` : '–'}</td>
              <td className="p-3 text-[12px]">{v.stats?.people ?? '–'}</td>
              <td className="p-3 text-[12px] text-[#6B6B6B]">{when(updated(v))}</td>
              <td className="p-3 text-end" onClick={(e) => e.stopPropagation()}>
                {canDelete && (
                  <button aria-label={tx("a.SchedulesSection.delete", { name: v.name })} title={v.status === 'PUBLISHED' ? NOT_PUBLISHED : tx("a.SchedulesSection.deleteThisSchedule")} disabled={busy || v.status === 'PUBLISHED'}
                    className="text-[#6B6B6B] hover:text-[#BC3F3F] disabled:opacity-30 disabled:hover:text-[#6B6B6B]" onClick={() => remove([v])}><Trash2 className="w-4 h-4" /></button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {rows.length >= shown && <button type="button" className="text-[12px] underline" onClick={() => setShown(shown + 100)}>{tx("a.SchedulesSection.showOlderSchedules")}</button>}
    </Card>
  );
};
