import test from 'node:test';
import assert from 'node:assert/strict';
import { bySubStatus, intervalsOf, type Timeline } from '../src/modules/adherenceIntervals.ts';

const tl: Timeline = {
  schedule: [{ from: 540, to: 600, type: 'WORK' }, { from: 600, to: 615, type: 'BREAK' }],
  actual: [
    { from: 540, to: 560, status: 'IN', label: 'Available', sub: 'Ready' },
    { from: 560, to: 575, status: 'OUT', label: 'Break', sub: 'Not Ready / Tea' },
    { from: 575, to: 615, status: 'IN', label: 'Available', sub: 'Ready' },
  ],
};
test('intervals: scheduled and adherent minutes per 15 minutes', () => {
  const r = intervalsOf(tl);
  const at = (h: string) => r.find((x) => x.from === Number(h.split(':')[0]) * 60 + Number(h.split(':')[1]))!;
  assert.equal(at('09:00').scheduledMin, 15); assert.equal(at('09:00').adherentMin, 15); assert.equal(at('09:00').percent, 100);
  assert.equal(at('09:15').adherentMin, 0 + 0 + (560 - 555 > 0 ? 5 : 0)); assert.equal(at('09:15').outMin, 10);
  assert.equal(at('09:15').subStatus, 'Not Ready / Tea');
  assert.equal(r.some((x) => x.from === 8 * 60), false, 'nothing before the shift');
});
test('excused or unmapped minutes are not counted either way', () => {
  const r = intervalsOf({ schedule: [{ from: 0, to: 15, type: 'WORK' }], actual: [{ from: 0, to: 15, status: 'IGNORED', label: 'Training', sub: 'Training' }] });
  assert.equal(r[0].scheduledMin, 0); assert.equal(r[0].percent, null);
});
test('sub-status: the state a person was in, with minutes in and out of adherence', () => {
  const r = bySubStatus([tl, tl]);
  const tea = r.find((x) => x.subStatus === 'Not Ready / Tea')!;
  assert.equal(tea.people, 2); assert.equal(tea.minutes, 30); assert.equal(tea.outMin, 30); assert.equal(tea.percent, 0);
  assert.equal(r[0].subStatus, 'Not Ready / Tea', 'the worst offender is first');
  assert.equal(r.find((x) => x.subStatus === 'Ready')!.percent, 100);
});
