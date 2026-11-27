/** The groups at a glance: one row each with its site, queues, people, service goal, published forecast and running schedule. */
import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { GroupDto } from '../../../services/api';
import { Empty, Input, Pill, Select, Table } from '../../forecasting/ui';
import { dayRange, GroupSummary, Site } from './shared';

import { t as tx } from '../../../i18n';
export const GroupList: React.FC<{
  groups: GroupDto[]; summary: Record<string, GroupSummary>; summaryFailed?: boolean; sites: Site[]; canWrite: boolean; onOpen: (id: string) => void; onCreate: () => void;
}> = ({ groups, summary, summaryFailed, sites, canWrite, onOpen, onCreate }) => {
  const wait = summaryFailed ? '—' : '…';
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [site, setSite] = useState('');
  const siteName = (id: string | null | undefined) => sites.find((s) => s.id === id)?.name ?? '';
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return groups.filter((g) => (status === 'ALL' || g.status === status) && (!site || (site === 'none' ? !g.siteId : g.siteId === site))
      && (!needle || `${g.name} ${g.code} ${g.description} ${siteName(g.siteId)} ${g.queueNames.join(' ')}`.toLowerCase().includes(needle)));
  }, [groups, q, status, site, sites]);
  const active = groups.filter((g) => g.status === 'ACTIVE').length;

  if (!groups.length) return <Empty title={tx("a.GroupList.noWfmGroupsYet")}>{tx("a.GroupList.aGroupIsASet")}{' '}{canWrite ? <>{tx("a.GroupList.createTheFirstOneOr")}{' '}<button className="underline" onClick={onCreate}>{tx("a.GroupList.startFromAFile")}</button>.</> : tx("a.GroupList.askAnAdministratorToCreate")}</Empty>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-[#6B6B6B]" />
          <Input aria-label={tx("a.GroupList.searchGroups")} className="!ps-8" placeholder={tx("a.GroupList.searchByGroupQueueOr")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label={tx("a.GroupList.status")} className="!w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="ALL">{tx("a.GroupList.allGroups")}</option><option value="ACTIVE">{tx("a.GroupList.active")}</option><option value="INACTIVE">{tx("a.GroupList.switchedOff")}</option></Select>
        {sites.length > 0 && <Select aria-label={tx("a.GroupList.site")} className="!w-auto" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{tx("a.GroupList.allSites")}</option><option value="none">{tx("a.GroupList.noSite")}</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
        <span className="text-[12px] text-[#6B6B6B] ms-auto">{shown.length === groups.length ? `${groups.length} group${groups.length === 1 ? '' : 's'}, ${active} active` : tx("a.GroupList.ofGroups", { length: shown.length, length2: groups.length })}</span>
      </div>

      {shown.length === 0 ? <Empty title={tx("a.GroupList.noGroupMatches")}>{tx("a.GroupList.clearTheSearchOrThe")}</Empty> : (
        <Table head={['Group', 'Site', 'Queues', 'People', 'Service goal', 'Published forecast', 'Running schedule', 'Status']} right={[2, 3]}>
          {shown.map((g) => {
            const s = summary[g.id];
            return (
              <tr key={g.id} className="hover:bg-[#FAFAF8] cursor-pointer" onClick={() => onOpen(g.id)}>
                <td className="p-3">
                  <button className="text-start font-semibold text-[#171717] hover:underline focus:outline-none focus-visible:underline" onClick={(e) => { e.stopPropagation(); onOpen(g.id); }}>{g.name}</button>
                  <div className="text-[11px] font-mono text-[#6B6B6B]">{g.code} · {g.timezone}</div>
                </td>
                <td className="p-3 text-[#525252]">{siteName(g.siteId) || <span className="text-[#6B6B6B]">{tx("a.GroupList.none")}</span>}</td>
                <td className="p-3 text-end tabular-nums" title={g.channels.join(', ')}>{s ? s.queues : g.queueIds.length}</td>
                <td className="p-3 text-end tabular-nums">{s ? s.people : wait}</td>
                <td className="p-3 whitespace-nowrap">{tx("a.GroupList.inS", { serviceLevelGoal: g.serviceLevelGoal, serviceLevelThresholdSec: g.serviceLevelThresholdSec })}</td>
                <td className="p-3">{!s ? wait : s.forecast ? <span title={`${s.forecast.name}, ${dayRange(s.forecast.fromDay, s.forecast.toDay)}`}><Pill tone="good">{s.forecast.kind === 'SHORT' ? tx("a.GroupList.short") : tx("a.GroupList.long")} v{s.forecast.seq}</Pill> <span className="text-[11px] text-[#6B6B6B]">{dayRange(s.forecast.fromDay, s.forecast.toDay)}</span></span> : <span className="text-[#6B6B6B]">{tx("a.GroupList.nonePublished")}</span>}</td>
                <td className="p-3">{!s ? wait : s.schedule ? <span title={s.schedule.name}><span className="text-[12px]">{dayRange(s.schedule.periodStart, s.schedule.periodEnd)}</span>{s.schedule.coverage != null && <span className="text-[11px] text-[#6B6B6B]">{' '}{tx("a.GroupList.covered", { coverage: s.schedule.coverage })}</span>}</span> : <span className="text-[#6B6B6B]">{tx("a.GroupList.nonePublished")}</span>}</td>
                <td className="p-3">{g.status === 'ACTIVE' ? <Pill tone="good">{tx("a.GroupList.active")}</Pill> : <Pill>{tx("a.GroupList.switchedOff")}</Pill>}</td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
};
