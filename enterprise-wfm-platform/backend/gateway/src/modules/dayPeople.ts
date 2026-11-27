/**
 * People in a group who have no shift on a day of a schedule, and why. Pure: no database, so it is tested alone.
 *   OOO          approved time off covers the day (full-day out of office)
 *   NO_SHIFT     the person is in this schedule (has shifts on other days) but nothing on this day
 *   NO_SCHEDULE  the person has no shift anywhere in this schedule
 */
export type IdleReason = 'OOO' | 'NO_SHIFT' | 'NO_SCHEDULE';
export interface IdleRow { id: string; name: string; employeeNumber: string; team: string | null; reason: IdleReason; timeOffType: string | null; label: string }

export const TIME_OFF_LABEL: Record<string, string> = { VACATION: 'Vacation', SICK: 'Sick', PERSONAL: 'Personal', HOLIDAY: 'Holiday', TRAINING: 'Training', LEAVE: 'Leave', OTHER: 'Other' };

export function classifyIdle(p: { onLeave: boolean; shiftsElsewhere: boolean }): IdleReason {
  return p.onLeave ? 'OOO' : p.shiftsElsewhere ? 'NO_SHIFT' : 'NO_SCHEDULE';
}

export function idleLabel(reason: IdleReason, timeOffType: string | null): string {
  if (reason === 'OOO') return `Out of office${timeOffType ? ` (${TIME_OFF_LABEL[timeOffType] ?? timeOffType})` : ''}`;
  return reason === 'NO_SHIFT' ? 'No shift assigned' : 'No schedule for day';
}

/** Full-day out of office first, then people with no shift or no schedule; alphabetical inside each group. */
const RANK: Record<IdleReason, number> = { OOO: 0, NO_SHIFT: 1, NO_SCHEDULE: 1 };
export function sortIdle<T extends { reason: IdleReason; name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => RANK[a.reason] - RANK[b.reason] || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}
