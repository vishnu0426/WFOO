/** An on/off switch with a label beside it. A real button with role="switch", so it works from the keyboard and a screen reader says whether it is on. */
import React from 'react';

export const Switch: React.FC<{ checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }> = ({ checked, onChange, label, disabled }) => (
  <label className={`inline-flex items-center gap-3 text-[13px] text-[#171717] ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${checked ? 'bg-brand border-brand' : 'bg-[#E5E5E0] border-[#C9C9C2]'}`}>
      <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${checked ? 'start-[18px]' : 'start-0.5'}`} />
    </button>
    <span>{label}</span>
  </label>
);
