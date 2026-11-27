/** When a shift is planned on another time zone's clock (a Nairobi team worked from India), says what it is on this person's own clock, so nobody logs in at the wrong hour. Nothing when the two clocks are the same. */
import React from 'react';
import type { Shift } from './types';
import { tx as tr } from './i18n';

const hm = (v: string) => v;
export const YourClock: React.FC<{ shift: Pick<Shift, 'zone' | 'onYourClock'>; className?: string }> = ({ shift, className }) => {
  const c = shift.onYourClock;
  if (!c) return null;
  const note = c.startsLater ? tr('Starts the next day on your clock') : c.startsEarlier ? tr('Starts the day before on your clock') : c.endsNextDay ? tr('Ends the next day on your clock') : '';
  return (
    <div className={className ?? 'text-[12px] text-[#6B6B6B]'} data-testid="your-clock">
      {tr('On your clock')} ({c.zone.replace(/_/g, ' ')}): <span className="font-semibold text-[#171717]">{hm(c.startTime)} – {hm(c.endTime)}</span>{note ? ` · ${note}` : ''}
      {shift.zone ? <span> · {tr('Planned in')} {shift.zone.replace(/_/g, ' ')}</span> : null}
    </div>
  );
};
