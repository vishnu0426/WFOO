/**
 * Adherence cut into intervals and into sub-statuses, from a person's minute-by-minute timeline (see adherence in intradayRoutes.ts). Pure: no database, so it is tested alone.
 *   intervalsOf   one row per interval (15 minutes by default) with what was scheduled, what the person did, and how many scheduled minutes were adherent
 *   bySubStatus   adherence per phone-system state/reason ("Not Ready / Lunch"): how long people were in it while scheduled, and how much of that counted as adherent
 */
export interface Timeline { schedule: { from: number; to: number; type: string }[]; actual: { from: number; to: number; status: string; label: string; sub?: string }[] }
export interface IntervalRow { from: number; scheduled: string; actual: string; subStatus: string; scheduledMin: number; adherentMin: number; outMin: number; percent: number | null }

export const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const NOT_COUNTED = new Set(['IGNORED', 'UNKNOWN']);          // excused or unmapped time is neither adherent nor out of adherence

/** The most common value, ties to the first seen. */
function dominant(counts: Map<string, number>): string {
  let best = '', n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}

export function intervalsOf(tl: Timeline, step = 15): IntervalRow[] {
  const sched = new Array<string | null>(1440).fill(null);
  for (const s of tl.schedule) for (let m = Math.max(0, s.from); m < Math.min(1440, s.to); m++) sched[m] = s.type;
  const run = new Array<Timeline['actual'][number] | null>(1440).fill(null);
  for (const r of tl.actual) for (let m = Math.max(0, r.from); m < Math.min(1440, r.to); m++) run[m] = r;
  const out: IntervalRow[] = [];
  for (let a = 0; a < 1440; a += step) {
    const sc = new Map<string, number>(), ac = new Map<string, number>(), sb = new Map<string, number>();
    let scheduledMin = 0, adherentMin = 0, outMin = 0, any = false;
    for (let m = a; m < Math.min(1440, a + step); m++) {
      const t = sched[m], r = run[m];
      if (t) { sc.set(t, (sc.get(t) ?? 0) + 1); any = true; }
      if (r) { ac.set(r.label, (ac.get(r.label) ?? 0) + 1); if (r.sub) sb.set(r.sub, (sb.get(r.sub) ?? 0) + 1); any = true; }
      if (t && r && !NOT_COUNTED.has(r.status)) { scheduledMin++; if (r.status === 'IN') adherentMin++; else outMin++; }
    }
    if (!any) continue;
    out.push({ from: a, scheduled: dominant(sc), actual: dominant(ac), subStatus: dominant(sb), scheduledMin, adherentMin, outMin, percent: scheduledMin ? Math.round((adherentMin / scheduledMin) * 1000) / 10 : null });
  }
  return out;
}

export interface SubStatusRow { subStatus: string; people: number; minutes: number; adherentMin: number; outMin: number; percent: number | null }

/** Adherence by sub-status over many people: the minutes spent in each phone-system state/reason while a shift was scheduled, and how many of them were in adherence. */
export function bySubStatus(timelines: Timeline[]): SubStatusRow[] {
  const acc = new Map<string, { people: Set<number>; minutes: number; adherentMin: number; outMin: number }>();
  timelines.forEach((tl, who) => {
    const sched = new Array<boolean>(1440).fill(false);
    for (const s of tl.schedule) for (let m = Math.max(0, s.from); m < Math.min(1440, s.to); m++) sched[m] = true;
    for (const r of tl.actual) {
      const key = r.sub || r.label || '(no state)';
      for (let m = Math.max(0, r.from); m < Math.min(1440, r.to); m++) {
        if (!sched[m] || NOT_COUNTED.has(r.status)) continue;
        const c = acc.get(key) ?? { people: new Set<number>(), minutes: 0, adherentMin: 0, outMin: 0 };
        c.people.add(who); c.minutes++; if (r.status === 'IN') c.adherentMin++; else c.outMin++;
        acc.set(key, c);
      }
    }
  });
  return [...acc.entries()].map(([subStatus, c]) => ({ subStatus, people: c.people.size, minutes: c.minutes, adherentMin: c.adherentMin, outMin: c.outMin, percent: c.minutes ? Math.round((c.adherentMin / c.minutes) * 1000) / 10 : null }))
    .sort((a, b) => b.outMin - a.outMin || b.minutes - a.minutes);
}
