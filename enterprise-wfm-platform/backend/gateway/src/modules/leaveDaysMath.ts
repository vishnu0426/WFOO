/** The counting rule for leave days (see leaveDays.ts), kept free of the database so it can be tested on its own. */
import { payWeekFloor, weekdayOf } from './payWeek.ts';

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayRange = (from: string, to: string, max: number) => { const o: string[] = []; for (let d = from; d <= to && o.length < max; d = addDays(d, 1)) o.push(d); return o; };

export interface LeaveSpan { type: string; startDay: string; endDay: string }
export interface LeaveRules { weekStart: number; weekend: Set<number>; holidays: Set<string>; workDays: number; allowWeekend: boolean; neverWorks: (day: string) => boolean }
export interface ChargedDay { day: string; type: string }

/** The days that cost leave, in date order. `spans` should hold all leave touching the pay weeks concerned, or the weekly cap cannot see it. */
export function chargeableDays(spans: LeaveSpan[], rules: LeaveRules): ChargedDay[] {
  const onLeave = new Map<string, string>();
  for (const s of spans) for (const day of dayRange(s.startDay, s.endDay, 800)) if (!onLeave.has(day)) onLeave.set(day, s.type);
  const out: ChargedDay[] = [];
  for (const week of new Set([...onLeave.keys()].map((d) => payWeekFloor(d, rules.weekStart)))) {
    const days = dayRange(week, addDays(week, 6), 7);
    const isWeekend = (d: string) => rules.weekend.has(weekdayOf(d));
    const usualWeekdays = days.filter((d) => !isWeekend(d) && !rules.neverWorks(d)).length;
    const taken = (weekend: boolean) => days.filter((d) => onLeave.has(d) && isWeekend(d) === weekend && !rules.holidays.has(d) && !rules.neverWorks(d));
    const weekendSlots = rules.allowWeekend ? Math.max(0, rules.workDays - usualWeekdays) : 0;
    const counted = [...taken(false), ...taken(true).slice(0, weekendSlots)].slice(0, rules.workDays);
    for (const day of counted) out.push({ day, type: onLeave.get(day)! });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : 1));
}
