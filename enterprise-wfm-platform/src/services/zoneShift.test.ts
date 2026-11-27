/** backend/gateway/node_modules/.bin/tsx --test src/services/zoneShift.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fitsBuckets, hhmm, instantToWall, shiftWall, wallToInstant } from './zoneShift.ts';

describe('showing a group clock on the viewer clock', () => {
  it('09:00 in Chennai is 03:30 UTC the same day', () => {
    assert.deepEqual(shiftWall('2026-11-23', 9 * 60, 'Asia/Kolkata', 'UTC'), { day: '2026-11-23', minutes: 3 * 60 + 30 });
  });
  it('22:00 in New York on a winter evening is 08:30 the next morning in Chennai (UTC-5 to UTC+5:30)', () => {
    assert.deepEqual(shiftWall('2026-11-23', 22 * 60, 'America/New_York', 'Asia/Kolkata'), { day: '2026-11-24', minutes: 8 * 60 + 30 });
  });
  it('the same New York hour is an hour different in summer (daylight saving): 22:00 EDT is 07:30 in Chennai', () => {
    assert.deepEqual(shiftWall('2026-07-15', 22 * 60, 'America/New_York', 'Asia/Kolkata'), { day: '2026-07-16', minutes: 7 * 60 + 30 });
  });
  it('going there and back lands where it started', () => {
    for (const [z1, z2] of [['Europe/London', 'Australia/Sydney'], ['America/Los_Angeles', 'Asia/Tokyo'], ['Asia/Kolkata', 'America/Sao_Paulo']] as const) {
      for (const d of ['2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01', '2026-12-31']) {
        const there = shiftWall(d, 14 * 60 + 15, z1, z2);
        assert.deepEqual(shiftWall(there.day, there.minutes, z2, z1), { day: d, minutes: 14 * 60 + 15 }, `${z1} ${z2} ${d}`);
      }
    }
  });
  it('an instant has one wall time per zone', () => {
    const t = Date.UTC(2026, 10, 23, 12, 0);
    assert.deepEqual(instantToWall('UTC', t), { day: '2026-11-23', minutes: 720 });
    assert.equal(wallToInstant('Asia/Kolkata', '2026-11-23', 17 * 60 + 30), t);
  });
  it('whole-hour gaps fit hourly buckets; a half-hour gap fits half-hour buckets only', () => {
    assert.equal(fitsBuckets(['2026-11-23'], 'Europe/London', 'Europe/Paris', 60), true);
    assert.equal(fitsBuckets(['2026-11-23'], 'Asia/Kolkata', 'UTC', 60), false);
    assert.equal(fitsBuckets(['2026-11-23'], 'Asia/Kolkata', 'UTC', 30), true);
    assert.equal(fitsBuckets(['2026-11-23'], 'Asia/Kolkata', 'UTC', 15), true);
  });
  it('formats minutes as a clock time', () => { assert.equal(hhmm(8 * 60 + 5), '08:05'); });
});
