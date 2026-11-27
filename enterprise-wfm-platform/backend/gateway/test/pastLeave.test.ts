import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPastLeave, PAST_LIMIT_DAYS } from '../src/modules/pastLeave.ts';

const today = '2026-11-26';
test('a request starting today or later is not "past"', () => {
  assert.equal(checkPastLeave({ today, start: today, end: today }).isPast, false);
  assert.equal(checkPastLeave({ today, start: '2026-12-01', end: '2026-12-02' }).error, null);
});
test('a past day needs a reason', () => {
  const r = checkPastLeave({ today, start: '2026-11-20', end: '2026-11-21' });
  assert.equal(r.isPast, true); assert.match(r.error!, /why/i);
  assert.equal(checkPastLeave({ today, start: '2026-11-20', end: '2026-11-21', reason: 'Called in sick' }).error, null);
});
test('six months back is allowed, a day further is not', () => {
  const ok = checkPastLeave({ today, start: '2026-05-27', end: '2026-05-27', reason: 'Late entry' });
  assert.equal(PAST_LIMIT_DAYS, 183);
  assert.equal(ok.earliest, '2026-05-27'); assert.equal(ok.error, null);
  assert.match(checkPastLeave({ today, start: '2026-05-26', end: '2026-05-27', reason: 'Late entry' }).error!, /six months/);
});
test('a request that runs into the future is past only up to yesterday', () => {
  const r = checkPastLeave({ today, start: '2026-11-24', end: '2026-11-30', reason: 'Hospital stay' });
  assert.deepEqual([r.pastFrom, r.pastTo], ['2026-11-24', '2026-11-25']);
});
test('a request wholly in the past is past through its last day', () => {
  const r = checkPastLeave({ today, start: '2026-11-10', end: '2026-11-12', reason: 'Late entry' });
  assert.deepEqual([r.pastFrom, r.pastTo], ['2026-11-10', '2026-11-12']);
});
