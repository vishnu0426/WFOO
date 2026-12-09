/**
 * Which days of a time-off request actually cost leave. One rule, used by the balance, the year close, the request check and paid leave in payroll, so they agree.
 *
 * Per pay week: public holidays never count; a day the person is never available that weekday does not count; weekend days count only for someone whose days per week
 * cannot be made up from weekdays (and never for someone who does not work weekends); and no week costs more than the person's days per week.
 */
import type { Tx } from '../db.ts';
import { addDays } from './forecast/service.ts';
import { holidayDays } from './holidayDays.ts';
import { payWeekFor, weekdayOf, weekendDaysFor } from './payWeek.ts';
import { chargeableDays, type ChargedDay, type LeaveRules, type LeaveSpan } from './leaveDaysMath.ts';

/** The chargeable days between two dates for each of these people, from their requests in the given statuses. `extra` adds a request that is not saved yet. */
export async function chargedDays(tx: Tx, employeeIds: string[], from: string, to: string, statuses: string[], opts: { extra?: LeaveSpan; excludeId?: string } = {}) {
  const out = new Map<string, ChargedDay[]>();
  if (!employeeIds.length || to < from) return out;
  const lo = addDays(from, -6), hi = addDays(to, 6);        // whole pay weeks, whichever day they start on
  const spans = await tx.q<LeaveSpan & { employeeId: string }>(
    `SELECT employee_id, type, start_day::text AS start_day, end_day::text AS end_day FROM time_off
      WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) AND status = ANY($2::text[]) AND end_day >= $3::date AND start_day <= $4::date AND ($5::uuid IS NULL OR id <> $5)
      ORDER BY start_day, created_at`, [employeeIds, statuses, lo, hi, opts.excludeId ?? null]);
  const spansBy = new Map<string, LeaveSpan[]>();
  for (const s of spans) spansBy.set(s.employeeId, [...(spansBy.get(s.employeeId) ?? []), s]);
  if (opts.extra) for (const id of employeeIds) spansBy.set(id, [...(spansBy.get(id) ?? []), opts.extra]);
  if (!spansBy.size) return out;

  const ids = [...spansBy.keys()];
  const people = await tx.q<{ id: string; primaryGroupId: string | null; workDaysPerWeek: number; allowWeekend: boolean }>(
    'SELECT id, primary_group_id, work_days_per_week, allow_weekend FROM employees WHERE tenant_id = :t AND id = ANY($1::uuid[])', [ids]);
  const off = await tx.q<{ employeeId: string; dayOfWeek: number; f: string | null; u: string | null }>(
    `SELECT employee_id, day_of_week, effective_from::text AS f, effective_to::text AS u FROM availability
      WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) AND kind = 'UNAVAILABLE' AND start_slot = 0 AND end_slot = 96`, [ids]);
  const offBy = new Map<string, typeof off>();
  for (const a of off) offBy.set(a.employeeId, [...(offBy.get(a.employeeId) ?? []), a]);

  const first = spans.reduce((d, s) => (s.startDay < d ? s.startDay : d), opts.extra?.startDay ?? from), hFrom = first > lo ? first : lo;
  const groups = new Map<string | null, { weekStart: number; weekend: Set<number>; holidays: Set<string> }>();
  for (const p of people) {
    let g = groups.get(p.primaryGroupId);
    if (!g) groups.set(p.primaryGroupId, g = { weekStart: (await payWeekFor(tx, p.primaryGroupId)).start, weekend: new Set(await weekendDaysFor(tx, p.primaryGroupId)), holidays: await holidayDays(tx, p.primaryGroupId, hFrom, hi) });
    const never = offBy.get(p.id) ?? [];
    const rules: LeaveRules = { ...g, workDays: p.workDaysPerWeek, allowWeekend: p.allowWeekend, neverWorks: (day) => never.some((a) => a.dayOfWeek === weekdayOf(day) && (!a.f || a.f <= day) && (!a.u || a.u >= day)) };
    out.set(p.id, chargeableDays(spansBy.get(p.id)!, rules).filter((c) => c.day >= from && c.day <= to));
  }
  return out;
}

/** What one request (saved or not) adds to the days a person has used. */
export async function leaveCost(tx: Tx, employeeId: string, req: { type: string; startDay: string; endDay: string }, excludeId?: string): Promise<number> {
  const statuses = ['REQUESTED', 'APPROVED'];
  const count = async (extra?: LeaveSpan) => (await chargedDays(tx, [employeeId], req.startDay, req.endDay, statuses, { excludeId, extra })).get(employeeId)?.length ?? 0;
  return (await count(req)) - (await count());
}
