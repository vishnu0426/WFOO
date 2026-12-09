import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localStart } from '../src/modules/shiftZone.ts';

test('a shift belongs to the day it starts on by the person’s clock', () => {
  assert.deepEqual(localStart('2027-03-01', 80, 'UTC', 'Asia/Kolkata'), { day: '2027-03-02', slot: 6 });
  assert.deepEqual(localStart('2027-03-01', 8, 'Asia/Kolkata', 'UTC'), { day: '2027-02-28', slot: 82 });
  assert.deepEqual(localStart('2027-03-01', 40, 'UTC', null), { day: '2027-03-01', slot: 40 });
  assert.deepEqual(localStart('2027-03-01', 40, 'UTC', 'UTC'), { day: '2027-03-01', slot: 40 });
});
