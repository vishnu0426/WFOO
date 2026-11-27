/**
 * Staffing by queue: the people each queue needs (its own workload, staffed on its own) next to the people allocated to it, with over / short / about right, and the group's two totals
 * side by side (everyone shared, or each queue on its own). Read-only: allocation does not change any staffing number. Shown only for groups that have allocation switched on.
 */
import React from 'react';
import { dec } from '../../services/api';
import { useApi } from './hooks';
import { Section } from '../wfm/app-shell';
import { RefTable } from './RefScope';

import { t as tx } from '../../i18n';
type Row = { id: string; name: string; needFte: number; allocatedFte: number; people: number; gapFte: number; state: 'OVER' | 'SHORT' | 'BALANCED' | 'NO_NEED' };
type Resp = { enabled: boolean; rows?: Row[]; pooledFte?: number; splitFte?: number; poolingWorthFte?: number; allocatedFte?: number; fteHoursWeek?: number; sharedShare?: number; adjustedFte?: number; adjustOn?: boolean; method?: 'SIMULATION' | 'NONE'; efficiency?: number | null; why?: string | null;
  simulated?: { split: number; pooled: number; multiSkill: number; efficiency: number; queues: { id: string; name: string; callsPerHour: number; serviceLevel: number | null }[] } | null };

const WORD: Record<Row['state'], { text: string; cls: string }> = {
  OVER: { text: 'More people than needed', cls: 'text-[#7A5210] bg-[#FFF8EB]' },
  SHORT: { text: 'Fewer people than needed', cls: 'text-[#9B2C2C] bg-[#FDF2F2]' },
  BALANCED: { text: 'About right', cls: 'text-[#1F5C41] bg-[#F1F8F4]' },
  NO_NEED: { text: 'No work', cls: 'text-muted-foreground' },
};

export function QueueAllocationSection({ versionId, rev }: { versionId: string; rev: number }) {
  const q = useApi<Resp>(`/forecast/versions/${versionId}/capacity/queues`, [rev]);
  const d = q.data;
  if (!d?.enabled || !d.rows?.length) return null;
  return (
    <Section title={tx("a.QueueAllocationSection.queuesPeopleNeededAndPeople")}>
      <p className="px-6 pb-3 text-[13px] text-muted-foreground" data-testid="queue-alloc-note">{tx("a.QueueAllocationSection.eachQueueIsWorkedOut")}</p>
      <RefTable right={[1, 2, 3, 4]} head={['Queue', 'People needed (FTE)', 'People allocated (FTE)', 'Difference', 'People']}>
        {d.rows.map((r) => (
          <tr key={r.id} className="border-b hover:bg-surface">
            <td className="px-6 py-3 font-medium">{tx(r.name)}<span className={`ms-2 rounded px-1.5 py-0.5 text-[11px] font-normal ${WORD[r.state].cls}`}>{WORD[r.state].text}</span></td>
            <td className="px-6 py-3 text-end">{dec(r.needFte, 1)}</td>
            <td className="px-6 py-3 text-end">{dec(r.allocatedFte, 1)}</td>
            <td className={`px-6 py-3 text-end font-semibold ${r.gapFte < 0 && r.state === 'SHORT' ? 'text-[#9B2C2C]' : ''}`}>{r.gapFte > 0 ? '+' : ''}{dec(r.gapFte, 1)}</td>
            <td className="px-6 py-3 text-end">{r.people}</td>
          </tr>
        ))}
      </RefTable>
      <div className="mx-6 mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-[13px]" data-testid="pooled-vs-split">
        <div className="rounded-md border p-3"><div className="text-muted-foreground">{tx("a.QueueAllocationSection.everyoneSharedAcrossQueues")}</div><div className="text-[18px] font-semibold">{dec(d.pooledFte ?? 0, 1)} FTE</div></div>
        <div className="rounded-md border p-3"><div className="text-muted-foreground">{tx("a.QueueAllocationSection.eachQueueStaffedOnIts")}</div><div className="text-[18px] font-semibold">{dec(d.splitFte ?? 0, 1)} FTE</div></div>
        <div className="rounded-md border p-3"><div className="text-muted-foreground">{tx("a.QueueAllocationSection.whatSharingPeopleIsWorth")}</div><div className="text-[18px] font-semibold">{dec(d.poolingWorthFte ?? 0, 1)} FTE</div></div>
        <div className={`rounded-md border p-3 ${d.adjustOn ? 'border-[var(--brand)]' : ''}`} data-testid="planned-for-allocation">
          <div className="text-muted-foreground">{tx("a.QueueAllocationSection.plannedForThisAllocation")}{d.adjustOn ? tx("a.QueueAllocationSection.inUse") : tx("a.QueueAllocationSection.notInUse")}</div>
          <div className="text-[18px] font-semibold">{d.method === 'SIMULATION' ? `${dec(d.adjustedFte ?? 0, 1)} FTE` : tx("a.QueueAllocationSection.notWorkedOut")}</div>
          <div className="text-[12px] text-muted-foreground">{d.method === 'SIMULATION' ? `Skills-based routing simulated at a busy interval: ${Math.round((d.efficiency ?? 0) * 100)}% of the way from shared to split` : d.why}</div>
        </div>
      </div>
      <p className="px-6 pb-6 pt-2 text-[12px] text-muted-foreground">{tx("a.QueueAllocationSection.aFixedSplitOfPeople")}{' '}{d.adjustOn ? tx("a.QueueAllocationSection.thisGroupUsesItThe") : tx("a.QueueAllocationSection.itIsNotUsedUntil")}</p>
    </Section>
  );
}
