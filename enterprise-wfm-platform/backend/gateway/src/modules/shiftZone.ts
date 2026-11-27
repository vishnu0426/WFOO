/**
 * A shift is planned on its group's clock (a day and 15-minute slots), because the rules (weekly hours, rest, availability, pay week) run on that clock. A person who lives in another
 * time zone still needs to know when to log in: this works out the same shift on their clock, daylight saving included. Pure: no database.
 */
const offsetCache = new Map<string, Intl.DateTimeFormat>();
function offsetMinutes(zone: string, at: Date): number {
  try {
    let f = offsetCache.get(zone);
    if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }); if (offsetCache.size > 300) offsetCache.clear(); offsetCache.set(zone, f); }
    const part = f.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part);
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  } catch { return 0; }
}

/** The UTC instant (ms) of a wall-clock time in a zone: worked out twice so the answer settles at a daylight-saving change. */
export function wallToInstant(zone: string, day: string, minutes: number): number {
  const [y, m, d] = day.split('-').map(Number);
  const asUtc = Date.UTC(y, m - 1, d, 0, minutes);
  const first = asUtc - offsetMinutes(zone, new Date(asUtc)) * 60_000;
  return asUtc - offsetMinutes(zone, new Date(first)) * 60_000;
}
export function instantToWall(zone: string, ms: number): { day: string; minutes: number } {
  const w = new Date(ms + offsetMinutes(zone, new Date(ms)) * 60_000);
  return { day: w.toISOString().slice(0, 10), minutes: w.getUTCHours() * 60 + w.getUTCMinutes() };
}

export interface LocalShift { zone: string; day: string; startTime: string; endTime: string; endDay: string; startsEarlier: boolean; startsLater: boolean; endsNextDay: boolean }
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * The shift on the person's clock. `day` is the group's day, `startSlot`/`lengthSlots` are 15-minute slots from that day's midnight in the group's zone (a shift may run past 24:00).
 * Returns null when the two zones are the same (nothing to add) or either is blank/unknown.
 */
export function shiftOnClock(day: string, startSlot: number, lengthSlots: number, groupZone: string | null | undefined, personZone: string | null | undefined): LocalShift | null {
  if (!groupZone || !personZone || groupZone === personZone) return null;
  const from = wallToInstant(groupZone, day, startSlot * 15), to = wallToInstant(groupZone, day, (startSlot + lengthSlots) * 15);
  const a = instantToWall(personZone, from), b = instantToWall(personZone, to);
  // identical wall clocks all the way through (two names for the same offset): nothing to show
  if (a.day === day && a.minutes === (startSlot * 15) % 1440 && b.minutes === ((startSlot + lengthSlots) * 15) % 1440) return null;
  return { zone: personZone, day: a.day, startTime: hhmm(a.minutes), endTime: hhmm(b.minutes), endDay: b.day, startsEarlier: a.day < day, startsLater: a.day > day, endsNextDay: b.day > a.day };
}

/**
 * A weekly staffing window that runs through midnight (22:00 to 06:00) is kept as the two pieces a day-by-day plan understands: tonight from the start to 24:00 and the next day from 00:00 to the end.
 * A window that does not cross midnight comes back as the one piece. Slots are 15 minutes, 96 to a day; a day is 0 (Monday) to 6 (Sunday).
 */
export function splitOvernightWindow(dayOfWeek: number, startSlot: number, endSlot: number): { dayOfWeek: number; startSlot: number; endSlot: number }[] {
  if (endSlot > startSlot) return [{ dayOfWeek, startSlot, endSlot }];
  if (endSlot === startSlot) return [];
  const out = [{ dayOfWeek, startSlot, endSlot: 96 }];
  if (endSlot > 0) out.push({ dayOfWeek: (dayOfWeek + 1) % 7, startSlot: 0, endSlot });
  return out;
}
