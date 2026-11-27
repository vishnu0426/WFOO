/**
 * Is a connector proven in this organisation? Not "does the page say it works" but "has data really come through it, and cleanly". Worked out from the runs the platform already records.
 * Pure: no database, so the rules are tested alone.
 *   PROVEN     data came through in the last 30 days, the latest run did not fail, and at most 5% of rows were rejected
 *   REJECTING  data comes through but more than 5% of rows are turned away: the mapping is probably wrong for some of the data
 *   FAILING    the latest run failed
 *   STALE      it worked before, but the last good run was more than 7 days ago
 *   NOT_PROVEN nothing has come through yet
 */
export type ProofState = 'PROVEN' | 'REJECTING' | 'FAILING' | 'STALE' | 'NOT_PROVEN';
export interface RunStats {
  rowsOk30d: number; rowsIn30d: number; rowsRejected30d: number; okRuns30d: number; failedRuns30d: number;
  lastRunStatus: 'OK' | 'PARTIAL' | 'FAILED' | null; lastGoodAt: string | null; lastError: string | null;
}
export interface Proof { state: ProofState; label: string; evidence: string; next: string | null }

const DAY = 86_400_000;
export const REJECT_LIMIT = 0.05;

export function connectorProof(s: RunStats, nowMs = Date.now()): Proof {
  const n = (x: number) => x.toLocaleString('en-US');
  const goodAgo = s.lastGoodAt ? (nowMs - Date.parse(s.lastGoodAt)) / DAY : null;
  const rejectRate = s.rowsIn30d > 0 ? s.rowsRejected30d / s.rowsIn30d : 0;
  if (s.lastRunStatus === 'FAILED') return { state: 'FAILING', label: 'Failing', evidence: `The latest run failed${s.lastError ? `: ${s.lastError}` : ''}. ${s.failedRuns30d} failed run${s.failedRuns30d === 1 ? '' : 's'} in the last 30 days.`, next: 'Open the run history and fix the error shown.' };
  if (s.okRuns30d === 0 || s.rowsOk30d === 0) {
    if (goodAgo !== null && goodAgo > 7) return { state: 'STALE', label: 'Stale', evidence: `It last brought data in ${Math.floor(goodAgo)} days ago; nothing has come through since.`, next: 'Check that the source is still sending, or run it now.' };
    return { state: 'NOT_PROVEN', label: 'Not proven yet', evidence: 'No data has come through this connector yet. Until it has, treat it as untested against your system.', next: 'Run it, or send a test file, and check the rows it brings in.' };
  }
  if (rejectRate > REJECT_LIMIT) return { state: 'REJECTING', label: 'Turning rows away', evidence: `${n(s.rowsOk30d)} rows came in but ${Math.round(rejectRate * 100)}% (${n(s.rowsRejected30d)} of ${n(s.rowsIn30d)}) were rejected in the last 30 days.`, next: 'Look at the rejected rows: the mapping or the queue names probably do not match your data.' };
  if (goodAgo !== null && goodAgo > 7) return { state: 'STALE', label: 'Stale', evidence: `It last brought data in ${Math.floor(goodAgo)} days ago.`, next: 'Check that the source is still sending, or run it now.' };
  return { state: 'PROVEN', label: 'Proven in your environment', evidence: `${n(s.rowsOk30d)} rows came through in ${s.okRuns30d} run${s.okRuns30d === 1 ? '' : 's'} in the last 30 days (${n(s.rowsRejected30d)} rejected)${s.lastGoodAt ? `; last good run ${s.lastGoodAt.slice(0, 10)}` : ''}.`, next: null };
}
