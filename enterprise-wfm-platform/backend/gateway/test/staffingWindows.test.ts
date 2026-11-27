import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStaffingWindows } from '../src/modules/forecast/staffingWindowsPure.ts';
import type { Rec } from '../src/modules/forecast/service.ts';
import { splitOvernightWindow } from '../src/modules/shiftZone.ts';

const rec = (day: string, slot: number, required: number, volume = 10): Rec => ({ day, slot, volume, aht: 300, p10: volume, p90: volume, edited: false, required, base: required, sl: 0.8, occ: 0.7, warn: true });
const MON = '2026-11-23';   // a Monday: day 0

test('a default window replaces what the forecast needs, and fills slots with no forecast', () => {
  const out = applyStaffingWindows([rec(MON, 0, 7), rec(MON, 40, 5)], [{ kind: 'DEFAULT', dow: 0, startSlot: 0, endSlot: 3, headcount: 2 }]);
  const at = (s: number) => out.find((r) => r.slot === s)!;
  assert.equal(at(0).required, 2); assert.equal(at(0).fixed, 'DEFAULT'); assert.equal(at(0).warn, false);
  assert.equal(at(1).required, 2); assert.equal(at(2).volume, 0);
  assert.equal(at(40).required, 5); assert.equal(at(40).fixed, undefined);
});
test('a floor only lifts, never lowers', () => {
  const out = applyStaffingWindows([rec(MON, 10, 1), rec(MON, 11, 6)], [{ kind: 'FLOOR', dow: 0, startSlot: 10, endSlot: 12, headcount: 3 }]);
  assert.equal(out.find((r) => r.slot === 10)!.required, 3); assert.equal(out.find((r) => r.slot === 10)!.fixed, 'FLOOR');
  assert.equal(out.find((r) => r.slot === 11)!.required, 6); assert.equal(out.find((r) => r.slot === 11)!.fixed, undefined);
});
test('windows for another weekday, or a day the forecast does not reach, change nothing', () => {
  const out = applyStaffingWindows([rec(MON, 5, 4)], [{ kind: 'FLOOR', dow: 1, startSlot: 0, endSlot: 96, headcount: 9 }]);
  assert.equal(out.length, 1); assert.equal(out[0].required, 4);
});
test('a floor above a default window still lifts it', () => {
  const out = applyStaffingWindows([rec(MON, 0, 7)], [{ kind: 'DEFAULT', dow: 0, startSlot: 0, endSlot: 1, headcount: 2 }, { kind: 'FLOOR', dow: 0, startSlot: 0, endSlot: 1, headcount: 3 }]);
  assert.equal(out[0].required, 3); assert.equal(out[0].fixed, 'DEFAULT');
});

test('a 22:00-06:00 night floor, saved as two pieces, lifts Monday evening and Tuesday morning and nothing between', () => {
  const TUE = '2026-11-24';
  const pieces = splitOvernightWindow(0, 22 * 4, 6 * 4).map((p) => ({ kind: 'FLOOR' as const, dow: p.dayOfWeek, startSlot: p.startSlot, endSlot: p.endSlot, headcount: 4 }));
  const out = applyStaffingWindows([rec(MON, 88, 1), rec(MON, 50, 1), rec(TUE, 0, 2), rec(TUE, 23, 9), rec(TUE, 24, 1)], pieces);
  const at = (d: string, s: number) => out.find((r) => r.day === d && r.slot === s)!;
  assert.equal(at(MON, 88).required, 4, 'Monday 22:00');
  assert.equal(at(MON, 50).required, 1, 'Monday midday untouched');
  assert.equal(at(TUE, 0).required, 4, 'Tuesday 00:00');
  assert.equal(at(TUE, 23).required, 9, 'Tuesday 05:45 already needs more: the floor never lowers');
  assert.equal(at(TUE, 24).required, 1, 'Tuesday 06:00 is outside the window');
});
