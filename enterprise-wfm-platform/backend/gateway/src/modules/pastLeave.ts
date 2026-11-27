/**
 * Recording an absence after the date has passed, on someone's behalf. A manager or the person's supervisor may enter days up to six months back; a reason is required, the request is approved
 * with the same action, and the person's past schedule is brought in line. People asking for their own time off still start at today (selfService.ts: only sick leave may be recorded after the fact there).
 * Pure: no database, so the rules are tested alone.
 */
export const PAST_LIMIT_DAYS = 183;      // about six months

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface PastCheck { isPast: boolean; pastFrom: string | null; pastTo: string | null; earliest: string; error: string | null }

export function checkPastLeave(a: { today: string; start: string; end: string; reason?: string }): PastCheck {
  const earliest = addDays(a.today, -PAST_LIMIT_DAYS);
  const isPast = a.start < a.today;
  if (!isPast) return { isPast: false, pastFrom: null, pastTo: null, earliest, error: null };
  const pastTo = a.end < a.today ? a.end : addDays(a.today, -1);
  if (a.start < earliest) return { isPast: true, pastFrom: a.start, pastTo, earliest, error: `Absence can be recorded up to six months back (from ${earliest}). ${a.start} is earlier than that.` };
  if ((a.reason ?? '').trim().length < 3) return { isPast: true, pastFrom: a.start, pastTo, earliest, error: 'Say why the absence is being recorded after the date (a few words).' };
  return { isPast: true, pastFrom: a.start, pastTo, earliest, error: null };
}
