/**
 * Reports: Library · Build · Connect tools. Which tabs a person sees follows their permissions (the same list the left menu reads); the server checks every request itself.
 * Figures are read from the gateway; a figure that cannot be worked out is shown as a dash with the reason, never made up.
 */
import React, { useState } from 'react';
import { useForecast } from '../../services/forecastStore';
import { canSee } from '../../services/screens';
import { PageHeader } from '../forecasting/ui';
import { LibraryTab, type Opened } from './LibraryTab';
import { BuildTab } from './BuildTab';
import { DataTab } from './DataTab';
import type { Params } from './shared';

const TABS: [string, string][] = [['report-library', 'Library'], ['report-builder', 'Build'], ['report-data', 'Connect tools']];

export const ReportsView: React.FC<{ activeSubSection?: string; onNavigate: (module: any, sub?: string) => void }> = ({ activeSubSection, onNavigate }) => {
  const { can } = useForecast();
  const sub = TABS.some(([id]) => id === activeSubSection) ? activeSubSection! : 'report-library';
  const [opened, setOpened] = useState<Opened | null>(null);
  const open = (report: string, params: Params) => { setOpened({ report, params, at: Date.now() }); onNavigate('reports', 'report-library'); };
  const tabs = TABS.filter(([id]) => canSee('reports', id, can));
  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto bg-white p-6 space-y-4">
      <PageHeader title="Reports" sub="Ready reports, your own reports and data for other tools." />
      <div className="flex gap-1 border-b border-[#E5E5E0]">
        {tabs.map(([id, label]) => <button key={id} onClick={() => { setOpened(null); onNavigate('reports', id); }} aria-current={sub === id ? 'page' : undefined} className={`px-3 py-2 text-[13px] font-medium border-b-2 -mb-px ${sub === id ? 'border-brand text-[#171717]' : 'border-transparent text-[#6B6B6B]'}`}>{label}</button>)}
      </div>
      {sub === 'report-library' && <LibraryTab opened={opened} onOpen={open} onClose={() => setOpened(null)} />}
      {sub === 'report-builder' && <BuildTab />}
      {sub === 'report-data' && <DataTab onNavigate={onNavigate} />}
    </div>
  );
};
