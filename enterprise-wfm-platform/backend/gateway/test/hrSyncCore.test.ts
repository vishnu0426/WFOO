import test from 'node:test';
import assert from 'node:assert/strict';
import { afterAttempt, buildPayload, resolveAbsence, syncWords, MAX_ATTEMPTS, type Absence } from '../src/modules/hrSyncCore.ts';

const a: Absence = { id: 'abs1', employeeId: 'e1', employeeName: 'Asha Rao', type: 'SICK', startDate: '2026-11-20', endDate: '2026-11-22' };
const links = new Map([['e1', 'HR-001']]);
const codes = new Map([['SICK', 'SL'], ['VACATION', 'AL']]);

test('a linked person with a mapped activity is ready to send', () => {
  const r = resolveAbsence(a, links, codes);
  assert.deepEqual([r.state, r.externalId, r.code, r.why], ['PENDING', 'HR-001', 'SL', null]);
});
test('no HR record held back, and says how to fix it', () => {
  const r = resolveAbsence({ ...a, employeeId: 'e2' }, links, codes);
  assert.equal(r.state, 'NOT_LINKED'); assert.match(r.why!, /not linked.*HR system/i);
});
test('an activity with no leave code is held back', () => {
  const r = resolveAbsence({ ...a, type: 'TRAINING' }, links, codes);
  assert.equal(r.state, 'NOT_MAPPED'); assert.match(r.why!, /training.*no leave code/i);
});
test('a change needs the old activity mapped too, so the old leave can be credited', () => {
  assert.equal(resolveAbsence({ ...a, type: 'VACATION' }, links, codes, 'SICK').state, 'PENDING');
  assert.equal(resolveAbsence({ ...a, type: 'VACATION' }, links, codes, 'TRAINING').state, 'NOT_MAPPED');
});
test('the message says who, which code, which days, and for a change the old code; never our reason', () => {
  const created = buildPayload('CREATE', { ...a, reason: 'private note' }, resolveAbsence(a, links, codes), 'Manager');
  assert.deepEqual(created, { event: 'absence.recorded', absenceId: 'abs1', employeeId: 'HR-001', leaveCode: 'SL', startDate: '2026-11-20', endDate: '2026-11-22', days: 3, changedBy: 'Manager' });
  const changed = buildPayload('CHANGE', { ...a, type: 'VACATION' }, resolveAbsence({ ...a, type: 'VACATION' }, links, codes, 'SICK'), 'Manager');
  assert.equal(changed.event, 'absence.changed'); assert.equal(changed.leaveCode, 'AL'); assert.equal((changed as any).previousLeaveCode, 'SL');
  assert.ok(!JSON.stringify(created).includes('private note'));
  assert.equal(buildPayload('CANCEL', a, resolveAbsence(a, links, codes), 'x').event, 'absence.cancelled');
});
test('retries wait longer each time and stop after the last', () => {
  assert.deepEqual(afterAttempt(1, true), { state: 'SENT', waitSec: null });
  assert.deepEqual(afterAttempt(1, false), { state: 'PENDING', waitSec: 30 });
  assert.deepEqual(afterAttempt(3, false), { state: 'PENDING', waitSec: 600 });
  assert.deepEqual(afterAttempt(MAX_ATTEMPTS, false), { state: 'FAILED', waitSec: null });
});
test('states read in words', () => {
  assert.match(syncWords('SENT'), /Sent/); assert.match(syncWords('NOT_LINKED'), /not linked/); assert.match(syncWords(null), /No HR system/);
});
