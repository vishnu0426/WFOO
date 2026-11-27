/**
 * Showing a group's interval times on the viewer's own clock. The data stays on the group's clock (a day and a 15-minute slot); this only works out what clock time that instant is somewhere else,
 * daylight saving included, so a forecast built for Chennai can be read as "my 09:00". Pure: no browser or server needed, so it is tested alone.
 */
import { offsetMinutes } from './timeZones';

/** The UTC instant (ms) of a wall-clock time in a zone: `day` is YYYY-MM-DD, `minutes` since that day's midnight. Worked out twice so the answer settles at a daylight-saving change. */
export function wallToInstant(zone: string, day: string, minutes: number): number {
  const [y, m, d] = day.split('-').map(Number);
  const asUtc = Date.UTC(y, m - 1, d, 0, minutes);
  const first = asUtc - offsetMinutes(zone, new Date(asUtc)) * 60_000;
  return asUtc - offsetMinutes(zone, new Date(first)) * 60_000;
}

/** The wall-clock day and minutes since midnight that an instant is in a zone. */
export function instantToWall(zone: string, ms: number): { day: string; minutes: number } {
  const w = new Date(ms + offsetMinutes(zone, new Date(ms)) * 60_000);
  return { day: w.toISOString().slice(0, 10), minutes: w.getUTCHours() * 60 + w.getUTCMinutes() };
}

/** What a wall-clock time in one zone is on the clock of another. */
export function shiftWall(day: string, minutes: number, from: string, to: string): { day: string; minutes: number } {
  return instantToWall(to, wallToInstant(from, day, minutes));
}

/** Whether, on each of these days, every bucket of `bucketMin` minutes in the first zone starts on a bucket boundary in the second (a whole-hour gap fits an hourly bucket, a half-hour gap does not). */
export function fitsBuckets(days: string[], from: string, to: string, bucketMin: number): boolean {
  return days.every((d) => [0, 12 * 60, 23 * 60 + 45].every((m) => shiftWall(d, m, from, to).minutes % bucketMin === (m % bucketMin)));
}

export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
