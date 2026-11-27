import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backfillLabel, backfillStart } from '../src/modules/integrations/backfillWindow.ts';

const today = '2026-11-25';

test('without a start day the connector\'s weeks are used', () => {
  assert.deepEqual(backfillStart(today, undefined, 8), { start: '2026-09-30' });
  assert.deepEqual(backfillStart(today, undefined, 1000), { start: '2024-11-27' });   // never past two years
});

test('a chosen start day is used as it is', () => {
  assert.deepEqual(backfillStart(today, '2025-01-31', 8), { start: '2025-01-31' });
  assert.deepEqual(backfillStart(today, today, 8), { start: today });
});

test('two years back is the limit', () => {
  assert.deepEqual(backfillStart(today, '2024-11-25', 8), { start: '2024-11-25' });   // exactly 730 days
  assert.match((backfillStart(today, '2024-11-24', 8) as { error: string }).error, /up to 2 years/);
});

test('a future or unreadable day is refused in plain words', () => {
  assert.match((backfillStart(today, '2026-12-01', 8) as { error: string }).error, /in the future/);
  assert.match((backfillStart(today, '31/01/2025', 8) as { error: string }).error, /not a date/);
  assert.match((backfillStart(today, '2025-02-30', 8) as { error: string }).error, /not a date/);
});

test('the run message names the span', () => {
  assert.equal(backfillLabel(today, '2026-09-30'), 'the last 8 weeks');
  assert.equal(backfillLabel(today, '2026-11-18'), 'the last 1 week');
  assert.equal(backfillLabel(today, '2025-01-31'), 'since 2025-01-31');
});
