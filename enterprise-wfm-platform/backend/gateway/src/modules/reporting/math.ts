/** The calculations behind the reports, with no database, so each rule can be tested on its own. */

/** Shrinkage: time paid for but not available to handle contacts, as a share of all paid time (worked-as-scheduled hours plus leave hours). */
export function shrinkage(x: { scheduledHours: number; leaveHours: number; absentHours: number; offPhoneHours: number; outOfAdherenceHours: number }) {
  const paid = x.scheduledHours + x.leaveHours;
  const share = (h: number) => (paid > 0 ? Math.round((1000 * h) / paid) / 10 : null);
  const lost = x.leaveHours + x.absentHours + x.offPhoneHours + x.outOfAdherenceHours;
  return { paidHours: paid, lostHours: lost, leavePct: share(x.leaveHours), absentPct: share(x.absentHours), offPhonePct: share(x.offPhoneHours), outOfAdherencePct: share(x.outOfAdherenceHours), actualPct: share(lost) };
}

/** Bradford factor: spells squared times days. Many short absences weigh more than one long one. */
export function bradford(absentDays: string[]): { spells: number; days: number; score: number } {
  const days = [...new Set(absentDays)].sort();
  let spells = 0, prev = 0;
  for (const d of days) { const t = Date.parse(`${d}T00:00:00Z`) / 86_400_000; if (t !== prev + 1) spells++; prev = t; }
  return { spells, days: days.length, score: spells * spells * days.length };
}

/**
 * Time in each state from a person's state changes: a state lasts until the next change. The last one is cut at `end`, and no single stretch counts for more than
 * `maxMin` (a missed sign-out must not become a week of "Ready"). Events must be in time order.
 */
export function stateDurations(events: { state: string; at: number }[], start: number, end: number, maxMin = 720): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < events.length; i++) {
    const a = Math.max(start, events[i].at);
    const b = Math.min(end, i + 1 < events.length ? events[i + 1].at : end, events[i].at + maxMin * 60_000);
    if (b > a) out.set(events[i].state, (out.get(events[i].state) ?? 0) + (b - a) / 60_000);
  }
  return out;
}

/** States that mean the person is not signed in, so their time is not "staffed" time. */
export const isSignedOut = (state: string) => /^(log(ged)?[ _-]?(out|off)|sign(ed)?[ _-]?(out|off)|offline|unavailable[ _-]?logged[ _-]?out)$/i.test(state.trim());

/** Does a row break a "only send when" rule? */
export function matches(value: unknown, op: '<' | '<=' | '>' | '>=' | '=', limit: number): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return op === '<' ? value < limit : op === '<=' ? value <= limit : op === '>' ? value > limit : op === '>=' ? value >= limit : value === limit;
}
