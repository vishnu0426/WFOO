/**
 * Putting spare people to use: training or coaching blocks placed inside shifts at the times when more people are scheduled than needed. A block is only placed where every
 * quarter hour of it has someone to spare, so it never creates a shortage. Pure, so it is tested without a database.
 */
export interface SpareShift { id: string; employeeId: string; day: number; startSlot: number; lengthSlots: number; activities: { type: string; startSlot: number; slots: number }[] }
export interface Placed { shiftId: string; employeeId: string; day: number; startSlot: number; slots: number }
const SPD = 96, EDGE = 4;      // not in the first or last hour of a shift
const MAX_ACTIVITIES = 12;     // what a shift may hold
const USES_SPARE = new Set(['TRAINING', 'COACHING']);

/**
 * `spare` is people scheduled minus people needed, per quarter hour over the whole period (days x 96), counting everyone not on a meal. Training or coaching already in a shift
 * is taken off first: those people are on shift but not taking contacts. At most one new block per person for every `perPerson` of the period.
 */
export function placeSpareTime(spare: number[], shifts: SpareShift[], opts: { slots: number; keep?: number; perPerson?: number; days?: Set<number> }): { placed: Placed[]; spare: number[] } {
  const left = [...spare], keep = opts.keep ?? 0, limit = opts.perPerson ?? 1;
  for (const s of shifts) for (const a of s.activities) if (USES_SPARE.has(a.type)) for (let k = a.startSlot; k < a.startSlot + a.slots; k++) if (s.day * SPD + k < left.length) left[s.day * SPD + k] -= 1;
  const placed: Placed[] = [], used = new Map<string, number>(), full = new Set<string>();
  for (;;) {
    // take the block with the most people to spare anywhere; among equals, someone who has had the fewest so far
    let best: { s: SpareShift; k: number; room: number; had: number } | null = null;
    for (const s of shifts) {
      const had = used.get(s.employeeId) ?? 0;
      if (had >= limit || full.has(s.id) || s.activities.length >= MAX_ACTIVITIES || (opts.days && !opts.days.has(s.day))) continue;
      for (let k = s.startSlot + EDGE; k + opts.slots <= s.startSlot + s.lengthSlots - EDGE && k < SPD; k += 2) {
        if (s.activities.some((a) => k < a.startSlot + a.slots && a.startSlot < k + opts.slots)) continue;
        let room = Infinity;
        for (let j = k; j < k + opts.slots; j++) room = Math.min(room, left[s.day * SPD + j] ?? 0);
        if (room - keep >= 1 && (!best || room > best.room || (room === best.room && had < best.had))) best = { s, k, room, had };
      }
    }
    if (!best) return { placed, spare: left };
    for (let j = best.k; j < best.k + opts.slots; j++) left[best.s.day * SPD + j] -= 1;
    placed.push({ shiftId: best.s.id, employeeId: best.s.employeeId, day: best.s.day, startSlot: best.k, slots: opts.slots });
    used.set(best.s.employeeId, best.had + 1);
    full.add(best.s.id);
  }
}
