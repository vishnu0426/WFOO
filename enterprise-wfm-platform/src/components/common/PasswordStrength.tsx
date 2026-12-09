/** A strength bar and, while the password is not yet acceptable, what to change. Shown under a "new password" box. */
import React from 'react';
import { passwordStrength } from '../../services/passwordStrength';

import { t as tr } from '../../i18n';
import { soft } from '../../services/softColor';
const COLOUR = ['#E5E5E0', '#C84A4A', '#B7791F', '#2F7D5A', '#2F7D5A'];

export const PasswordStrength: React.FC<{ value: string; username?: string; current?: string }> = ({ value, username, current }) => {
  const s = passwordStrength(value, { username, current });
  if (s.score === 0) return null;
  return (
    <div className="mt-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden>{[1, 2, 3, 4].map((n) => <span key={n} className="h-1.5 flex-1 rounded-full" style={{ background: n <= s.score ? COLOUR[s.score] : '#E5E5E0' }} />)}</div>
      <div className="mt-1 text-[11px]" style={{ color: soft(s.acceptable ? '#2A7553' : '#8F6200', 'text') }}>{s.acceptable ? tr("a.PasswordStrength.strength", { label: s.label }) : s.problem}</div>
    </div>
  );
};
