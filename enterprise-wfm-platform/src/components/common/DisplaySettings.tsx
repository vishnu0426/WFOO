/**
 * A person's own display choices: light or dark, high contrast, and text size. Kept on this device, applied at once, and they win over what the organisation chose.
 * "Organisation's choice" puts a setting back to whatever the organisation set. Used in the account menu of the top bar.
 */
import { useT } from '../../i18n';
import React from 'react';
import { usePersonal } from '../../services/themeApply';
import type { ModeId, SizeId } from '../../services/theme';

import { t as tr } from '../../i18n';
const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="py-1.5"><div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B] mb-1">{label}</div><div className="flex flex-wrap gap-1">{children}</div></div>
);
const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button type="button" onClick={onClick} aria-pressed={on} className={`px-2 py-1 rounded border text-[12px] ${on ? 'border-brand bg-[#FAFAF8] font-semibold text-[#171717]' : 'border-[#E5E5E0] bg-white text-[#525252] hover:bg-[#FAFAF8]'}`}>{children}</button>
);

export const DisplaySettings: React.FC = () => {
  const { personal, set } = usePersonal();
  const { t } = useT();
  const modes: [ModeId | 'org', string][] = [['org', t('display.orgChoice')], ['light', t('display.light')], ['dark', t('display.dark')], ['system', t('display.matchComputer')]];
  const sizes: [SizeId | 'org', string][] = [['org', t('display.orgChoice')], ['compact', t('display.compact')], ['comfortable', t('display.comfortable')], ['large', t('display.large')]];
  return (
    <div className="px-2.5 py-1 border-b border-[#E5E5E0] mb-1" role="group" aria-label={tr("a.DisplaySettings.displaySettings")}>
      <Row label={t('display.lightDark')}>{modes.map(([id, label]) => <Chip key={id} on={personal.mode === id} onClick={() => set({ mode: id })}>{label}</Chip>)}</Row>
      <Row label={t('display.contrast')}>
        {([['system', t('display.matchComputer')], ['normal', t('display.standard')], ['high', t('display.high')]] as const).map(([id, label]) => <Chip key={id} on={personal.contrast === id} onClick={() => set({ contrast: id })}>{label}</Chip>)}
      </Row>
      <Row label={t('display.textSize')}>{sizes.map(([id, label]) => <Chip key={id} on={personal.textSize === id} onClick={() => set({ textSize: id })}>{label}</Chip>)}</Row>
      <p className="text-[11px] text-[#6B6B6B] pb-1">{t('display.savedHere')}</p>
    </div>
  );
};
