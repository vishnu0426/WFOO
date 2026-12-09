/**
 * A person's own display choices: light or dark, high contrast, and text size. Kept on this device, applied at once, and they win over what the organisation chose.
 * "Organisation's choice" puts a setting back to whatever the organisation set. Used on the My profile page, one setting a row.
 */
import { useT } from '../../i18n';
import React from 'react';
import { usePersonal } from '../../services/themeApply';
import type { ModeId, SizeId } from '../../services/theme';

/** The label on the left, the control beside it (under it on a narrow screen). */
export const SettingRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><div className="w-36 shrink-0 text-[13px] text-[#6B6B6B]">{label}</div><div className="min-w-0">{children}</div></div>
);

/** One choice out of a few, as joined buttons. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <SettingRow label={label}>
      <div className="inline-flex flex-wrap gap-0.5 rounded-md border border-[#E5E5E0] bg-[#FAFAF8] p-0.5" role="group" aria-label={label}>
        {options.map(([id, text]) => (
          <button key={id} type="button" onClick={() => onChange(id)} aria-pressed={value === id}
            className={`px-3 py-1 rounded text-[12px] ${value === id ? 'bg-white border border-brand font-semibold text-[#171717]' : 'border border-transparent text-[#525252] hover:bg-white'}`}>{text}</button>
        ))}
      </div>
    </SettingRow>
  );
}

export const DisplaySettings: React.FC = () => {
  const { personal, set } = usePersonal();
  const { t } = useT();
  const modes: [ModeId | 'org', string][] = [['org', t('display.orgChoice')], ['light', t('display.light')], ['dark', t('display.dark')], ['system', t('display.matchComputer')]];
  const sizes: [SizeId | 'org', string][] = [['org', t('display.orgChoice')], ['compact', t('display.compact')], ['comfortable', t('display.comfortable')], ['large', t('display.large')]];
  return (
    <>
      <Choice label={t('display.lightDark')} value={personal.mode as ModeId | 'org'} options={modes} onChange={(mode) => set({ mode })} />
      <Choice label={t('display.contrast')} value={personal.contrast} options={[['system', t('display.matchComputer')], ['normal', t('display.standard')], ['high', t('display.high')]] as const} onChange={(contrast) => set({ contrast })} />
      <Choice label={t('display.textSize')} value={personal.textSize as SizeId | 'org'} options={sizes} onChange={(textSize) => set({ textSize })} />
    </>
  );
};
