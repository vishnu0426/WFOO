import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeSpareTime, type SpareShift } from '../src/modules/spareTime.ts';

const shift = (id: string, activities: SpareShift['activities'] = []): SpareShift => ({ id, employeeId: id, day: 0, startSlot: 32, lengthSlots: 36, activities });
const spareAt = (from: number, to: number, n: number) => Array.from({ length: 96 }, (_, i) => (i >= from && i < to ? n : 0));

test('blocks go only where people are spare, and never take more than are spare', () => {
  const r = placeSpareTime(spareAt(40, 44, 2), [shift('a'), shift('b'), shift('c')], { slots: 4 });
  assert.equal(r.placed.length, 2);
  assert.ok(r.placed.every((p) => p.startSlot === 40));
  assert.ok(r.spare.every((x) => x >= 0));
});

test('training already planned uses up the spare people, and some can be kept back', () => {
  const busy = shift('a', [{ type: 'TRAINING', startSlot: 40, slots: 4 }]);
  assert.equal(placeSpareTime(spareAt(40, 44, 1), [busy, shift('b')], { slots: 4 }).placed.length, 0);
  assert.equal(placeSpareTime(spareAt(40, 44, 1), [shift('b')], { slots: 4, keep: 1 }).placed.length, 0);
});

test('not in the first or last hour, not over a meal, and nothing on days not asked for', () => {
  assert.equal(placeSpareTime(spareAt(32, 36, 3), [shift('a')], { slots: 4 }).placed.length, 0);
  assert.equal(placeSpareTime(spareAt(40, 44, 3), [shift('a', [{ type: 'MEAL', startSlot: 42, slots: 2 }])], { slots: 4 }).placed.length, 0);
  assert.equal(placeSpareTime(spareAt(40, 44, 3), [shift('a')], { slots: 4, days: new Set([1]) }).placed.length, 0);
});
