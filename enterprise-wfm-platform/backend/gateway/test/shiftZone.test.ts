import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockGapSlots, shiftOnClock, splitOvernightWindow, windowsOnGroupClock } from '../src/modules/shiftZone.ts';

// Nairobi is UTC+3 all year; Kolkata is UTC+5:30 all year, so the gap is always 2h30.
test('a Nairobi day shift read in India: 2h30 later on the clock', () => {
  const s = shiftOnClock('2026-03-02', 9 * 4, 8 * 4, 'Africa/Nairobi', 'Asia/Kolkata')!;
  assert.equal(s.startTime, '11:30'); assert.equal(s.endTime, '19:30'); assert.equal(s.day, '2026-03-02'); assert.equal(s.endsNextDay, false);
});
test('a Nairobi late shift crosses midnight in India: starts on the same day, ends the next', () => {
  const s = shiftOnClock('2026-03-02', 20 * 4, 8 * 4, 'Africa/Nairobi', 'Asia/Kolkata')!;      // 20:00-04:00 Nairobi
  assert.equal(s.startTime, '22:30'); assert.equal(s.endTime, '06:30'); assert.equal(s.endsNextDay, true); assert.equal(s.day, '2026-03-02'); assert.equal(s.endDay, '2026-03-03');
});
test('a Nairobi night shift that starts after 21:30 starts on the NEXT day in India', () => {
  const s = shiftOnClock('2026-03-02', 22 * 4, 8 * 4, 'Africa/Nairobi', 'Asia/Kolkata')!;      // 22:00-06:00 Nairobi = 00:30-08:30 Tuesday in India
  assert.equal(s.day, '2026-03-03'); assert.equal(s.startsLater, true); assert.equal(s.startTime, '00:30'); assert.equal(s.endTime, '08:30'); assert.equal(s.endsNextDay, false);
});
test('the other way: an India morning shift is the previous evening in Nairobi', () => {
  const s = shiftOnClock('2026-03-02', 2 * 4, 8 * 4, 'Asia/Kolkata', 'Africa/Nairobi')!;       // 02:00-10:00 India = 23:30 Sunday - 07:30 Monday Nairobi
  assert.equal(s.day, '2026-03-01'); assert.equal(s.startsEarlier, true); assert.equal(s.startTime, '23:30'); assert.equal(s.endTime, '07:30'); assert.equal(s.endsNextDay, true);
});
test('same zone, a blank zone, or an unknown pairing with identical clocks adds nothing', () => {
  assert.equal(shiftOnClock('2026-03-02', 36, 32, 'Africa/Nairobi', 'Africa/Nairobi'), null);
  assert.equal(shiftOnClock('2026-03-02', 36, 32, 'Africa/Nairobi', null), null);
  assert.equal(shiftOnClock('2026-03-02', 36, 32, 'Africa/Nairobi', 'Africa/Addis_Ababa'), null);      // both UTC+3
});
test('daylight saving is followed: London to Nairobi is 3h in winter, 2h in summer', () => {
  assert.equal(shiftOnClock('2026-01-12', 36, 32, 'Europe/London', 'Africa/Nairobi')!.startTime, '12:00');
  assert.equal(shiftOnClock('2026-07-13', 36, 32, 'Europe/London', 'Africa/Nairobi')!.startTime, '11:00');
});

test('a window through midnight becomes tonight plus tomorrow morning', () => {
  assert.deepEqual(splitOvernightWindow(0, 22 * 4, 6 * 4), [{ dayOfWeek: 0, startSlot: 88, endSlot: 96 }, { dayOfWeek: 1, startSlot: 0, endSlot: 24 }]);
  assert.deepEqual(splitOvernightWindow(6, 22 * 4, 6 * 4), [{ dayOfWeek: 6, startSlot: 88, endSlot: 96 }, { dayOfWeek: 0, startSlot: 0, endSlot: 24 }], 'Sunday night runs into Monday');
  assert.deepEqual(splitOvernightWindow(2, 22 * 4, 0), [{ dayOfWeek: 2, startSlot: 88, endSlot: 96 }], '22:00 to midnight is one piece');
  assert.deepEqual(splitOvernightWindow(2, 36, 68), [{ dayOfWeek: 2, startSlot: 36, endSlot: 68 }], 'an ordinary window is unchanged');
  assert.deepEqual(splitOvernightWindow(2, 36, 36), []);
});

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
test('the gap between two clocks is whole slots, signed, and zero for the same or an unknown zone', () => {
  assert.equal(clockGapSlots('Africa/Nairobi', 'Asia/Kolkata', '2026-03-02'), 10);         // +2h30
  assert.equal(clockGapSlots('Asia/Kolkata', 'Africa/Nairobi', '2026-03-02'), -10);
  assert.equal(clockGapSlots('Africa/Nairobi', 'Africa/Nairobi', '2026-03-02'), 0);
  assert.equal(clockGapSlots('Africa/Nairobi', null, '2026-03-02'), 0);
  // daylight saving: London is one hour behind Nairobi's... two hours in winter, one hour in summer
  assert.equal(clockGapSlots('Africa/Nairobi', 'Europe/London', '2026-01-15'), -12);
  assert.equal(clockGapSlots('Africa/Nairobi', 'Europe/London', '2026-07-15'), -8);
});
test("a person's 08:00-16:00 in India is 05:30-13:30 on a Nairobi group's clock", () => {
  const local = (_d: string) => [{ startSlot: 32, endSlot: 64, kind: 'AVAILABLE' }];
  assert.deepEqual(windowsOnGroupClock('2026-03-02', 10, local, plus).map((w) => [w.startSlot, w.endSlot]), [[22, 54]]);
});
test("a window that runs to the person's midnight lands on the next group day too", () => {
  // a person in Nairobi (2h30 behind India's clock, so the gap is -10) free 20:00-24:00 their evening: that is 22:30 Kolkata... on the group's (Kolkata) clock it is 22:30-24:00 and then 00:00-02:30 the next day
  const local = (d: string) => (d === '2026-03-02' ? [{ startSlot: 80, endSlot: 96, kind: 'AVAILABLE' }] : []);
  assert.deepEqual(windowsOnGroupClock('2026-03-02', -10, local, plus).map((w) => [w.startSlot, w.endSlot]), [[90, 96]]);
  assert.deepEqual(windowsOnGroupClock('2026-03-03', -10, local, plus).map((w) => [w.startSlot, w.endSlot]), [[0, 10]]);
});
test("an all-day window on the person's clock is one all-day window on the group's, not two halves", () => {
  const local = (_d: string) => [{ startSlot: 0, endSlot: 96, kind: 'AVAILABLE' }];
  assert.deepEqual(windowsOnGroupClock('2026-03-02', 10, local, plus).map((w) => [w.startSlot, w.endSlot]), [[0, 96]]);
});
test('availability kinds stay apart when they are joined', () => {
  const local = (_d: string) => [{ startSlot: 0, endSlot: 40, kind: 'AVAILABLE' }, { startSlot: 40, endSlot: 96, kind: 'UNAVAILABLE' }];
  const w = windowsOnGroupClock('2026-03-02', 0, local, plus);
  assert.equal(w.filter((x) => x.kind === 'AVAILABLE').length, 1); assert.equal(w.filter((x) => x.kind === 'UNAVAILABLE').length, 1);
});
