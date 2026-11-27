import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftOnClock, splitOvernightWindow } from '../src/modules/shiftZone.ts';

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
