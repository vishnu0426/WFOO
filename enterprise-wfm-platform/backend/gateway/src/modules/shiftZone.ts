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

/**
 * How many 15-minute slots ahead of the group's clock the person's clock is on the group's `day` (negative when behind), daylight saving included. Measured at midday on the group's day,
 * so a change that happens in the small hours counts for the whole day. 0 when either zone is blank/unknown or they are the same.
 */
export function clockGapSlots(groupZone: string | null | undefined, personZone: string | null | undefined, day: string): number {
  if (!groupZone || !personZone || groupZone === personZone) return 0;
  const noon = new Date(wallToInstant(groupZone, day, 12 * 60));
  return Math.round((offsetMinutes(personZone, noon) - offsetMinutes(groupZone, noon)) / 15);
}

export interface Window { startSlot: number; endSlot: number; kind: string; [k: string]: any }
/**
 * A person's weekly availability is written on THEIR clock (a person in Nairobi saying "08:00 to 16:00" means their morning). This turns the windows of the days around `day` into windows on the
 * group's clock for the group's `day`: a window can land on the day before or after, and one that straddles the person's midnight is joined back into one. `windowsOn(localDay)` returns the
 * windows that apply on that local calendar day.
 */
export function windowsOnGroupClock(day: string, gap: number, windowsOn: (localDay: string) => Window[], addDays: (d: string, n: number) => string): Window[] {
  const out: Window[] = [];
  for (const k of [-1, 0, 1]) {
    for (const a of windowsOn(addDays(day, k))) {
      const s = Math.max(0, a.startSlot + k * 96 - gap), e = Math.min(96, a.endSlot + k * 96 - gap);
      if (e > s) out.push({ ...a, startSlot: s, endSlot: e });
    }
  }
  out.sort((x, y) => x.kind.localeCompare(y.kind) || x.startSlot - y.startSlot);
  const joined: Window[] = [];
  for (const w of out) {          // 22:00-24:00 and 00:00-06:00 of the person's clock are one stretch of availability
    const last = joined[joined.length - 1];
    if (last && last.kind === w.kind && w.startSlot <= last.endSlot) last.endSlot = Math.max(last.endSlot, w.endSlot);
    else joined.push({ ...w });
  }
  return joined;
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

/** The day and slot, on the person's clock, that a shift planned on the group's clock starts at. A shift belongs to the day it starts on. */
export function localStart(day: string, startSlot: number, groupZone: string | null | undefined, personZone: string | null | undefined): { day: string; slot: number } {
  if (!groupZone || !personZone || groupZone === personZone) return { day, slot: startSlot };
  const w = instantToWall(personZone, wallToInstant(groupZone, day, startSlot * 15));
  return { day: w.day, slot: Math.round(w.minutes / 15) };
}
