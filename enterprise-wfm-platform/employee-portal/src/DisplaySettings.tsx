/** A person's own display choices on the portal: light or dark, high contrast, and text size. Kept on this device and applied at once; they win over the organisation's choice. */
import React from 'react';
import { usePersonal } from './themeApply';
import type { ModeId, SizeId } from './theme';

import { t as tr } from './i18n';
const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="py-2"><div className="text-[12px] text-[#6B6B6B] mb-1.5">{label}</div><div className="flex flex-wrap gap-1.5">{children}</div></div>
);
const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button type="button" onClick={onClick} aria-pressed={on} className={`px-3 py-1.5 rounded-md border text-[13px] ${on ? 'border-accent bg-accent-bg font-semibold text-[#171717]' : 'border-[#E5E5E0] bg-white text-[#525252] hover:bg-[#FAFAF8]'}`}>{children}</button>
);

export const DisplaySettings: React.FC = () => {
  const { personal, set } = usePersonal();
  const modes: [ModeId | 'org', string][] = [['org', tr("p.DisplaySettings.organisationSChoice")], ['light', tr("p.DisplaySettings.light")], ['dark', tr("p.DisplaySettings.dark")], ['system', tr("p.DisplaySettings.matchMyDevice")]];
  const sizes: [SizeId | 'org', string][] = [['org', tr("p.DisplaySettings.organisationSChoice")], ['compact', tr("p.DisplaySettings.compact")], ['comfortable', tr("p.DisplaySettings.comfortable")], ['large', tr("p.DisplaySettings.large")]];
  return (
    <div role="group" aria-label={tr("p.DisplaySettings.displaySettings")}>
      <Row label={tr("p.DisplaySettings.lightOrDark")}>{modes.map(([id, label]) => <Chip key={id} on={personal.mode === id} onClick={() => set({ mode: id })}>{label}</Chip>)}</Row>
      <Row label={tr("p.DisplaySettings.contrast")}>{([['system', tr("p.DisplaySettings.matchMyDevice")], ['normal', tr("p.DisplaySettings.standard")], ['high', tr("p.DisplaySettings.high")]] as const).map(([id, label]) => <Chip key={id} on={personal.contrast === id} onClick={() => set({ contrast: id })}>{label}</Chip>)}</Row>
      <Row label={tr("p.DisplaySettings.textSize")}>{sizes.map(([id, label]) => <Chip key={id} on={personal.textSize === id} onClick={() => set({ textSize: id })}>{label}</Chip>)}</Row>
      <p className="text-[12px] text-[#6B6B6B]">{tr("p.DisplaySettings.savedOnThisDeviceOnly")}</p>
    </div>
  );
};
