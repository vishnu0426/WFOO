/** A thin line of headline figures for a period, above the report list. Each figure opens the report behind it. Figures that cannot be worked out are left out. */
import React, { useState } from 'react';
import { useApi } from '../forecasting/hooks';
import { Select } from '../forecasting/ui';
import { show, type Choices, type ColType, type Params } from './shared';

interface Tile { id: string; label: string; value: number | string | null; previous?: number | null; type: ColType; report: string; params: Params; good?: 'up' | 'down' }

const RANGES: [string, string][] = [['YESTERDAY', 'Yesterday'], ['LAST_7_DAYS', 'Last 7 days'], ['THIS_WEEK', 'This week'], ['LAST_WEEK', 'Last week'], ['LAST_MONTH', 'Last month']];
const SHOWN = 4;

export const FiguresStrip: React.FC<{ onOpen: (report: string, params: Params) => void }> = ({ onOpen }) => {
  const [groupId, setGroupId] = useState('');
  const [range, setRange] = useState('LAST_7_DAYS');
  const choices = useApi<Choices>('/reports/filters');
  const d = useApi<{ tiles: Tile[] }>(`/reports/dashboard?range=${range}${groupId ? `&groupId=${groupId}` : ''}`, [range, groupId]);
  const tiles = (d.data?.tiles ?? []).filter((t) => t.value !== null).slice(0, SHOWN);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] px-4 py-2.5" data-testid="report-figures">
      {!d.data ? <span className="text-[12px] text-[#6B6B6B]">{d.error ? 'The headline figures could not be loaded.' : 'Working out the headline figures…'}</span>
        : !tiles.length ? <span className="text-[12px] text-[#6B6B6B]">No figures for these dates yet.</span>
        : tiles.map((t) => {
          const change = typeof t.value === 'number' && typeof t.previous === 'number' ? Math.round((t.value - t.previous) * 100) / 100 : null;
          const better = change && t.good ? (change > 0) === (t.good === 'up') : null;
          return (
            <button key={t.id} onClick={() => onOpen(t.report, t.params)} className="flex items-baseline gap-1.5 hover:underline">
              <span className="text-[12px] text-[#6B6B6B]">{t.label}</span>
              <span className="text-[15px] font-bold tabular-nums font-mono text-[#171717]">{show(t.value, t.type)}</span>
              {!!change && <span title="Change from the period before" className={`text-[11px] ${better === null ? 'text-[#6B6B6B]' : better ? 'text-[#2A7553]' : 'text-[#BC3F3F]'}`}>{change > 0 ? '▲' : '▼'} {show(Math.abs(change), 'number')}</span>}
            </button>);
        })}
      <div className="ms-auto flex items-center gap-2">
        <Select className="!w-auto" aria-label="Dates for the figures" value={range} onChange={(e) => setRange(e.target.value)}>{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        <Select className="!w-auto" aria-label="WFM group for the figures" value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">All groups</option>{choices.data?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      </div>
    </div>
  );
};
