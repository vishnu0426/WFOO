import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIdle, idleLabel, sortIdle } from '../src/modules/dayPeople.ts';

test('why someone has no shift', () => {
  assert.equal(classifyIdle({ onLeave: true, shiftsElsewhere: true }), 'OOO');
  assert.equal(classifyIdle({ onLeave: false, shiftsElsewhere: true }), 'NO_SHIFT');
  assert.equal(classifyIdle({ onLeave: false, shiftsElsewhere: false }), 'NO_SCHEDULE');
});
test('labels say it in words', () => {
  assert.equal(idleLabel('OOO', 'SICK'), 'Out of office (Sick)');
  assert.equal(idleLabel('OOO', null), 'Out of office');
  assert.equal(idleLabel('NO_SHIFT', null), 'No shift assigned');
  assert.equal(idleLabel('NO_SCHEDULE', null), 'No schedule for day');
});
test('out of office first, then the rest, alphabetical inside each', () => {
  const r = sortIdle([{ reason: 'NO_SHIFT' as const, name: 'Zed' }, { reason: 'OOO' as const, name: 'Mia' }, { reason: 'NO_SCHEDULE' as const, name: 'Abe' }, { reason: 'OOO' as const, name: 'Al' }]);
  assert.deepEqual(r.map((x) => x.name), ['Al', 'Mia', 'Abe', 'Zed']);
});
