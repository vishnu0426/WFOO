/**
 * Moves an interval's date and 15-minute slot from the time zone a file was exported in to the organisation's time zone
 * (the zone interval history is stored in). Pure: no database. Uses the platform's own time zone data (Intl).
 *
 * A zone's offset only changes on a 15-minute boundary, and every interval starts on one, so offsets are looked up once
 * per 15-minute step and remembered: a year of history for a few queues needs a few tens of thousands of lookups, not millions.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(zone, f);
  }
  return f;
}

/** True when the platform knows the zone. */
export function validZone(zone: string): boolean {
  try { formatter(zone); return true; } catch { return false; }
}

/** Minutes the zone is ahead of UTC at that instant. */
function offsetAt(zone: string, utcMs: number): number {
  const parts = formatter(zone).formatToParts(new Date(utcMs));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

const dayMs = (day: string) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const pad = (n: number) => String(n).padStart(2, '0');
const dayText = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

export interface SlotMover {
  /** day "YYYY-MM-DD" and minute of day in the source -> day and 15-minute slot in the target. */
  move(day: string, minute: number): { day: string; slot: number };
  /** Same, for a time that carries its own offset in minutes from UTC (a trailing +03:00 or Z), ignoring the file's zone. */
  moveFromOffset(day: string, minute: number, offsetMin: number): { day: string; slot: number };
}

/** `from` null = the file's own zone is not used (only offsets inside the file are). */
export function slotMover(from: string | null, to: string): SlotMover {
  const toOffsets = new Map<number, number>();
  const fromOffsets = new Map<number, number>();
  const cached = (store: Map<number, number>, zone: string, ms: number) => {
    const k = Math.floor(ms / 900000);
    let v = store.get(k);
    if (v === undefined) { v = offsetAt(zone, k * 900000); store.set(k, v); }
    return v;
  };
  /** The instant a wall-clock time happens in `from`: two passes settle it across a daylight-saving change. */
  const instant = (day: string, minute: number): number => {
    const wall = dayMs(day) + minute * 60000;
    let guess = wall - cached(fromOffsets, from!, wall) * 60000;
    guess = wall - cached(fromOffsets, from!, guess) * 60000;
    return guess;
  };
  const toTarget = (utc: number) => {
    const local = utc + cached(toOffsets, to, utc) * 60000;
    const midnight = Math.floor(local / 86400000) * 86400000;
    return { day: dayText(midnight), slot: Math.floor((local - midnight) / 900000) };
  };
  return {
    move(day, minute) {
      if (from === null || from === to) return { day, slot: Math.floor(minute / 15) };
      return toTarget(instant(day, minute));
    },
    moveFromOffset(day, minute, offsetMin) {
      return toTarget(dayMs(day) + (minute - offsetMin) * 60000);
    },
  };
}

/** "Z", "+03:00", "-0530" at the end of a timestamp -> minutes from UTC; null when the text has no offset. */
export function trailingOffset(raw: string): number | null {
  const s = String(raw).trim();
  const time = String.raw`\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?`;     // the offset only counts when it follows a time, so "31-03-2026" is never read as one
  if (new RegExp(`${time}\\s*Z$`, 'i').test(s)) return 0;
  const m = new RegExp(`${time}\\s*([+-])(\\d{2}):?(\\d{2})$`).exec(s);
  if (!m) return null;
  const v = +m[2] * 60 + +m[3];
  return m[1] === '-' ? -v : v;
}
