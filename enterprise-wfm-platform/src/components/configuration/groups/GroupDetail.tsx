/** One group: its settings at a glance, and tabs for queues, people, skills, shrinkage, manual coverage and history. */
import React, { useState } from 'react';
import { useApi } from '../../forecasting/hooks';
import { SkillsTab } from './SkillsTab';
import { ArrowLeft, Copy, Pencil, Power, Trash2 } from 'lucide-react';
import { api, GroupDto, MODEL_LABEL, Queue, Team } from '../../../services/api';
import { Btn, Card, Field, Input, Pill } from '../../forecasting/ui';
import { GroupForm, valuesOf } from './GroupForm';
import { PeopleTab } from './PeopleTab';
import { AllocationTab } from './AllocationTab';
import { QueuesTab } from './QueuesTab';
import { CoverageTab, HistoryTab, ShrinkageTab } from './SmallTabs';
import { Confirm, DAYS_LONG, dayRange, GroupSummary, Site } from './shared';
import { useForecast } from '../../../services/forecastStore';
import { localTime, zoneNote } from '../../../services/timeZones';

import { t as tr } from '../../../i18n';
const TABS = [['overview', 'Overview'], ['queues', 'Queues'], ['people', 'People'], ['allocation', 'Allocation'], ['skills', 'Skills'], ['shrinkage', 'Shrinkage'], ['coverage', 'Manual coverage'], ['history', 'History']] as const;
type TabId = (typeof TABS)[number][0];

const Row: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="flex justify-between gap-3 py-1.5 border-b border-[#F0F0EB] last:border-0 text-[13px]"><span className="text-[#6B6B6B]">{k}</span><span className="font-medium text-[#171717] text-end">{v}</span></div>
);

export const GroupDetail: React.FC<{
  group: GroupDto; summary?: GroupSummary; sites: Site[]; teams: Team[]; queues: Queue[]; canWrite: boolean;
  onBack: () => void; onChanged: () => Promise<void>; onDeleted: () => Promise<void>; notify: (kind: 'ok' | 'err', text: string) => void; onOpen: (id: string) => void;
}> = ({ group, summary, sites, teams, queues, canWrite, onBack, onChanged, onDeleted, notify, onOpen }) => {
  const [tab, setTab] = useState<TabId>('overview');
  // the Skills tab appears once the organisation has skills, or when this group already requires some, so a simple setup never sees it
  const skillCatalogue = useApi<{ id: string }[]>('/workforce/skills');
  const required = useApi<{ skillId: string }[]>(`/config/groups/${group.id}/skills`, [group.id]);
  const showSkills = (skillCatalogue.data?.length ?? 0) > 0 || (required.data?.length ?? 0) > 0;
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<null | 'clone' | 'off' | 'delete'>(null);
  const [warn, setWarn] = useState('');          // the gateway's warning that a published schedule is still running
  const [dlgError, setDlgError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [copy, setCopy] = useState({ queues: true, shrinkage: true, coverage: true });
  const [historyTick, setHistoryTick] = useState(0);
  const site = sites.find((s) => s.id === group.siteId);
  const { session } = useForecast();
  const zone = zoneNote({ zone: group.timezone, siteZone: site?.timezone ?? null, siteName: site?.name ?? null, orgZone: session?.tenant?.timezone ?? null });
  const off = group.status === 'INACTIVE';
  const changed = async () => { setHistoryTick((t) => t + 1); await onChanged(); };
  const close = () => { setDialog(null); setWarn(''); setDlgError(''); };

  const save = async (v: ReturnType<typeof valuesOf>, reason: string) => {
    await api(`/config/groups/${group.id}`, { method: 'PUT', body: { ...v, ...(reason ? { reason } : {}) } });
    notify('ok', tr("a.GroupDetail.groupSavedStaffingNumbersUse"));
    setEditing(false); await changed();
  };
  const switchOff = async (reason: string) => {
    setBusy(true); setDlgError('');
    try {
      await api(`/config/groups/${group.id}`, { method: 'PUT', body: { status: off ? 'ACTIVE' : 'INACTIVE', reason, ...(warn ? { acknowledge: true } : {}) } });
      notify('ok', off ? tr("a.GroupDetail.isActiveAgain", { name: group.name }) : tr("a.GroupDetail.isSwitchedOffItsHistory", { name: group.name }));
      close(); await changed();
    } catch (e: any) { if (e.status === 409 && !warn) setWarn(e.message); else setDlgError(e.message); } finally { setBusy(false); }
  };
  const remove = async (reason: string) => {
    setBusy(true); setDlgError('');
    try { await api(`/config/groups/${group.id}?reason=${encodeURIComponent(reason)}`, { method: 'DELETE' }); notify('ok', tr("a.GroupDetail.wasDeleted", { name: group.name })); close(); await onDeleted(); }
    catch (e: any) { setDlgError(e.message); } finally { setBusy(false); }
  };
  const clone = async () => {
    setBusy(true); setDlgError('');
    try { const c = await api<GroupDto & { copiedQueues: number }>(`/config/groups/${group.id}/clone`, { method: 'POST', body: { name: cloneName.trim(), ...copy } }); notify('ok', `Created ${c.name}${c.copiedQueues ? ` with ${c.copiedQueues} queue${c.copiedQueues === 1 ? '' : 's'}` : ''}. Add its people next.`); close(); await onChanged(); onOpen(c.id); }
    catch (e: any) { setDlgError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <button className="inline-flex items-center gap-1 text-[12px] text-[#6B6B6B] hover:text-[#171717]" onClick={onBack}><ArrowLeft className="w-3.5 h-3.5" />{tr("a.GroupDetail.allWfmGroups")}</button>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[20px] font-semibold text-[#171717]">{group.name}</h2>
            {off ? <Pill>{tr("a.GroupDetail.switchedOff")}</Pill> : <Pill tone="good">{tr("a.GroupDetail.active")}</Pill>}
          </div>
          <div className="text-[12px] text-[#6B6B6B]"><span className="font-mono">{group.code}</span> · {group.timezone}{site ? ` · ${site.name}` : ''}</div>
          {zone.kind === 'check' && (
            <div className="text-[12px] text-[#8F6200] max-w-3xl" role="status">
              {zone.text}{canWrite && <> <button type="button" className="underline font-medium" onClick={() => { setTab('overview'); setEditing(true); }}>{tr("a.GroupDetail.changeTheTimeZone")}</button></>}
            </div>
          )}
          {group.description && <p className="text-[13px] text-[#525252] max-w-3xl">{group.description}</p>}
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => { setTab('overview'); setEditing(true); }}><Pencil className="w-3.5 h-3.5" />{tr("a.GroupDetail.edit")}</Btn>
            <Btn onClick={() => { setCloneName(`${group.name} copy`); setDialog('clone'); }}><Copy className="w-3.5 h-3.5" />{tr("a.GroupDetail.clone")}</Btn>
            <Btn onClick={() => setDialog('off')}><Power className="w-3.5 h-3.5" />{off ? tr("a.GroupDetail.switchOn") : tr("a.GroupDetail.switchOff")}</Btn>
            <Btn className="!text-[#BC3F3F]" onClick={() => setDialog('delete')}><Trash2 className="w-3.5 h-3.5" />{tr("a.GroupDetail.delete")}</Btn>
          </div>
        )}
      </div>

      <div className="flex gap-1 border-b border-[#E5E5E0] overflow-x-auto" role="tablist">
        {TABS.filter(([id]) => (id !== 'skills' || showSkills) && (id !== 'allocation' || group.allocationEnabled)).map(([id, label]) => {
          const n = id === 'queues' ? queues.length : id === 'people' ? summary?.people : undefined;
          return (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`px-3 py-2 text-[13px] font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === id ? 'border-brand text-[#171717]' : 'border-transparent text-[#6B6B6B] hover:text-[#171717]'}`}>
              {label}{n !== undefined && <span className="ms-1.5 text-[11px] font-medium text-[#6B6B6B]">{n}</span>}
            </button>
          );
        })}
      </div>

      {tab === 'allocation' && group.allocationEnabled && <AllocationTab group={group} canWrite={canWrite} onChange={changed} />}

      {tab === 'overview' && (editing
        ? <GroupForm id={group.id} initial={valuesOf(group)} sites={sites} onSave={save} onCancel={() => setEditing(false)} />
        : (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <Card title={tr("a.GroupDetail.serviceTargets")}><div>
              <Row k="Service goal" v={`${group.serviceLevelGoal}% in ${group.serviceLevelThresholdSec}s`} />
              <Row k="Occupancy cap" v={`${group.targetOccupancy}%`} />
              {(group.channels.includes('CHAT') || group.channels.includes('MESSAGING') || group.channels.includes('SMS')) && <Row k="Chat efficiency" v={String(group.chatEfficiency ?? 0.85)} />}
              {group.channels.includes('CHAT') && <Row k="Chats at once (new queues)" v={String(group.chatConcurrency ?? 2)} />}
              {group.channels.includes('MESSAGING') && <Row k="Messaging at once (new queues)" v={String(group.messagingConcurrency ?? 3)} />}
              {group.channels.includes('SMS') && <Row k="SMS at once (new queues)" v={String(group.smsConcurrency ?? 4)} />}
              {(group.channels.includes('EMAIL') || group.channels.includes('BACKOFFICE')) && <Row k="Work items at once (new queues)" v={String(group.deferrableConcurrency ?? 1)} />}
              <Row k="Shrinkage" v={`${group.shrinkagePercent}%`} />
            </div></Card>
            <Card title={tr("a.GroupDetail.staffingAndForecast")}><div>
              <Row k="Method" v={group.method === 'erlang_a' ? `Erlang A, patience ${group.patienceSec}s` : 'Erlang C'} />
              <Row k="Blended voice and chat" v={group.blended ? 'Yes' : 'No'} />
              <Row k="Forecast model" v={group.model === 'auto' ? 'Chosen for each run' : `${MODEL_LABEL[group.model] ?? group.model} (set earlier)`} />
            </div></Card>
            <Card title={tr("a.GroupDetail.workingWeek")}><div>
              <Row k="Pay week starts on" v={group.payWeekStart == null ? 'Company setting' : DAYS_LONG[group.payWeekStart]} />
              <Row k="Weekend days" v={group.weekendDays?.length ? group.weekendDays.map((d) => DAYS_LONG[d].slice(0, 3)).join(', ') : 'Company setting'} />
              <Row k="Full-time hours" v={`${group.fteHoursWeek} h a week`} />
              <Row k="Time zone" v={`${group.timezone}${localTime(group.timezone, new Date()) ? ` · now ${localTime(group.timezone, new Date())}` : ''}`} />
              <Row k="Group manager" v={group.managerName ?? <span className="text-[#A3A3A3]">{tr("a.GroupDetail.none")}</span>} />
            </div></Card>
            <Card title={tr("a.GroupDetail.whereItStands")} className="xl:col-span-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-[13px]">
                <div><div className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B]">{tr("a.GroupDetail.people")}</div><div className="text-[20px] font-semibold tabular-nums">{summary?.people ?? '…'}</div><div className="text-[12px] text-[#6B6B6B]">{summary ? tr("a.GroupDetail.withThisAsTheirPrimary", { primaryPeople: summary.primaryPeople }) : ''}</div></div>
                <div><div className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B]">{tr("a.GroupDetail.queues")}</div><div className="text-[20px] font-semibold tabular-nums">{queues.length}</div><div className="text-[12px] text-[#6B6B6B]">{group.channels.length ? group.channels.map((c) => c.charAt(0) + c.slice(1).toLowerCase()).join(', ') : tr("a.GroupDetail.noneYet")}</div></div>
                <div><div className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B]">{tr("a.GroupDetail.publishedForecast")}</div>{summary?.forecast ? <><div className="text-[14px] font-semibold mt-1">{summary.forecast.kind === 'SHORT' ? tr("a.GroupDetail.short") : tr("a.GroupDetail.long")} v{summary.forecast.seq}</div><div className="text-[12px] text-[#6B6B6B]">{dayRange(summary.forecast.fromDay, summary.forecast.toDay)}</div></> : <div className="text-[13px] text-[#6B6B6B] mt-1">{tr("a.GroupDetail.nonePublished")}</div>}</div>
                <div><div className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B]">{tr("a.GroupDetail.runningSchedule")}</div>{summary?.schedule ? <><div className="text-[14px] font-semibold mt-1">{dayRange(summary.schedule.periodStart, summary.schedule.periodEnd)}</div><div className="text-[12px] text-[#6B6B6B]">{summary.schedule.coverage != null ? tr("a.GroupDetail.covered", { coverage: summary.schedule.coverage }) : ''}{summary.schedule.name}</div></> : <div className="text-[13px] text-[#6B6B6B] mt-1">{tr("a.GroupDetail.nonePublished")}</div>}</div>
              </div>
            </Card>
          </div>
        ))}
      {tab === 'queues' && <QueuesTab group={group} queues={queues} canWrite={canWrite} onChange={changed} />}
      {tab === 'people' && <PeopleTab group={group} teams={teams} canWrite={canWrite} onChange={() => { setHistoryTick((t) => t + 1); void onChanged(); }} />}
      {tab === 'skills' && showSkills && <SkillsTab group={group} canWrite={canWrite} onChanged={() => { setHistoryTick((t) => t + 1); void onChanged(); }} />}
      {tab === 'shrinkage' && <ShrinkageTab group={group} canWrite={canWrite} />}
      {tab === 'coverage' && <CoverageTab group={group} canWrite={canWrite} />}
      {tab === 'history' && <HistoryTab group={group} sites={sites} tick={historyTick} />}

      {dialog === 'clone' && (
        <Confirm title={tr("a.GroupDetail.clone2", { name: group.name })} confirmLabel={tr("a.GroupDetail.createCopy")} busy={busy} disabled={!cloneName.trim()} error={dlgError} onCancel={close} onConfirm={clone}>
          <Field label={tr("a.GroupDetail.nameOfTheNewGroup")}><Input autoFocus value={cloneName} maxLength={80} onChange={(e) => setCloneName(e.target.value)} /></Field>
          <p>{tr("a.GroupDetail.theCopyGetsTheSame")}</p>
          {([['queues', tr("a.GroupDetail.queuesNamedAfterTheNew", { length: queues.length })], ['shrinkage', tr("a.GroupDetail.shrinkageCategories")], ['coverage', tr("a.GroupDetail.manualCoverageWindows")]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={copy[k]} onChange={(e) => setCopy({ ...copy, [k]: e.target.checked })} />{label}</label>
          ))}
          <p className="text-[12px] text-[#6B6B6B]">{tr("a.GroupDetail.peopleForecastsAndSchedulesAre")}</p>
        </Confirm>
      )}
      {dialog === 'off' && (
        <Confirm title={off ? tr("a.GroupDetail.switchOn2", { name: group.name }) : warn ? tr("a.GroupDetail.isStillRunningASchedule", { name: group.name }) : tr("a.GroupDetail.switchOff2", { name: group.name })} confirmLabel={off ? tr("a.GroupDetail.switchOn") : warn ? tr("a.GroupDetail.switchOffAnyway") : tr("a.GroupDetail.switchOff")} danger={!off} reason busy={busy} error={dlgError} onCancel={close} onConfirm={switchOff}>
          {warn ? <p>{warn}</p> : off ? <p>{tr("a.GroupDetail.newForecastsAndSchedulesCan")}</p> : <p>{tr("a.GroupDetail.noNewForecastsOrSchedules")}</p>}
        </Confirm>
      )}
      {dialog === 'delete' && (
        <Confirm title={tr("a.GroupDetail.delete2", { name: group.name })} confirmLabel={tr("a.GroupDetail.deleteGroup")} danger reason busy={busy} error={dlgError} onCancel={close} onConfirm={remove}>
          <p>{tr("a.GroupDetail.onlyAGroupNothingWas")}</p>
        </Confirm>
      )}
    </div>
  );
};
