import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthBounds } from '../src/modules/attendanceMonth.ts';

test('a month runs from its first to its last day, leap years included', () => {
  assert.deepEqual(monthBounds('2026-12'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(monthBounds('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
});
