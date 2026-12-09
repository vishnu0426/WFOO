import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockedGaps, mealDeduction } from '../src/modules/mealMath.ts';

const rule = { mealAuto: true, mealAfterHours: 6, mealMinutes: 30 };
const day = (workedMin: number, gapMin = 0, shiftMealMin: number | null = 60) => mealDeduction({ workedMin, gapMin, shiftMealMin }, rule);

test('a long day with no clocked break loses the shift meal', () => assert.equal(day(510), 60));
test('switched off, nothing comes off', () => assert.equal(mealDeduction({ workedMin: 510, gapMin: 0, shiftMealMin: 60 }, { ...rule, mealAuto: false }), 0));
test('exactly the threshold is not "more than"', () => { assert.equal(day(360), 0); assert.equal(day(361), 60); });
test('a clocked break counts towards the meal', () => { assert.equal(day(480, 60), 0); assert.equal(day(480, 20), 40); assert.equal(day(480, 200), 0); });
test('a shift with no unpaid meal loses nothing', () => assert.equal(day(510, 0, 0), 0));
test('without a shift the set minutes are used', () => assert.equal(day(510, 0, null), 30));
test('gaps are measured between punches in any order, overlaps are not gaps', () => {
  assert.equal(clockedGaps([[780, 1050], [540, 750]]), 30);
  assert.equal(clockedGaps([[540, 800], [700, 900]]), 0);
});
