/**
 * The rules for telling an HR / payroll system about absences, with no database or network so they are tested alone.
 * An approved absence, a change of its activity, or a cancellation becomes one message to the HR system: who (their id there), what (the HR system's leave code for our activity), and which days.
 * The message is held back, with the reason shown, when the person is not linked to an HR record or the activity has no leave code, so nothing goes out half-described.
 */
export type SyncAction = 'CREATE' | 'CHANGE' | 'CANCEL';
export type SyncState = 'PENDING' | 'SENT' | 'FAILED' | 'NOT_LINKED' | 'NOT_MAPPED';

export const TIME_OFF_TYPES = ['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER'] as const;

export interface Absence { id: string; employeeId: string; employeeName: string; type: string; startDate: string; endDate: string; reason?: string }

export interface Resolved { state: 'PENDING' | 'NOT_LINKED' | 'NOT_MAPPED'; externalId: string | null; code: string | null; previousCode: string | null; why: string | null }

/** Who and what the HR system will be told: the person's id there and the leave code of each activity, or the reason it cannot be sent yet. */
export function resolveAbsence(a: Absence, links: ReadonlyMap<string, string>, codes: ReadonlyMap<string, string>, previousType?: string | null): Resolved {
  const externalId = links.get(a.employeeId) ?? null;
  const code = codes.get(a.type) ?? null;
  const previousCode = previousType ? codes.get(previousType) ?? null : null;
  if (!externalId) return { state: 'NOT_LINKED', externalId, code, previousCode, why: `${a.employeeName} is not linked to a record in the HR system. Add their HR id under Integrations > HR system.` };
  if (!code) return { state: 'NOT_MAPPED', externalId, code, previousCode, why: `The activity ${a.type.toLowerCase()} has no leave code in the HR system. Map it under Integrations > HR system.` };
  if (previousType && !previousCode) return { state: 'NOT_MAPPED', externalId, code, previousCode, why: `The previous activity ${previousType.toLowerCase()} has no leave code in the HR system, so the old leave cannot be credited there.` };
  return { state: 'PENDING', externalId, code, previousCode, why: null };
}

const EVENT: Record<SyncAction, string> = { CREATE: 'absence.recorded', CHANGE: 'absence.changed', CANCEL: 'absence.cancelled' };
const inclusiveDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/** The message the HR system receives. The reason for a change stays with us; the receiver gets the old and new leave codes. */
export function buildPayload(action: SyncAction, a: Absence, r: Resolved, by: string) {
  return {
    event: EVENT[action], absenceId: a.id, employeeId: r.externalId, leaveCode: r.code, ...(action === 'CHANGE' ? { previousLeaveCode: r.previousCode } : {}),
    startDate: a.startDate, endDate: a.endDate, days: inclusiveDays(a.startDate, a.endDate), changedBy: by,
  };
}

/** Waits between delivery attempts, in seconds: quick at first, then slower, then give up after the last. */
export const BACKOFF_SEC = [30, 120, 600, 3600, 21600];
export const MAX_ATTEMPTS = BACKOFF_SEC.length + 1;
export function afterAttempt(attempts: number, ok: boolean): { state: 'SENT' | 'PENDING' | 'FAILED'; waitSec: number | null } {
  if (ok) return { state: 'SENT', waitSec: null };
  return attempts >= MAX_ATTEMPTS ? { state: 'FAILED', waitSec: null } : { state: 'PENDING', waitSec: BACKOFF_SEC[Math.min(attempts - 1, BACKOFF_SEC.length - 1)] };
}

/** How the HR system sync reads on a change in the request history. */
export function syncWords(state: SyncState | 'NOT_CONFIGURED' | null): string {
  switch (state) {
    case 'SENT': return 'Sent to the HR system';
    case 'PENDING': return 'Waiting to be sent to the HR system';
    case 'FAILED': return 'Could not be sent to the HR system';
    case 'NOT_LINKED': return 'Held back: person not linked to the HR system';
    case 'NOT_MAPPED': return 'Held back: activity has no HR leave code';
    default: return 'No HR system connected';
  }
}
