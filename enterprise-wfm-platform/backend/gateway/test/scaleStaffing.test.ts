import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveAht, scaleStaffing } from '../src/modules/forecast/staffingScale.ts';
import type { Rec } from '../src/modules/forecast/service.ts';

const rec = (slot: number, required: number): Rec => ({ day: '2026-11-23', slot, volume: 10, aht: 300, p10: 8, p90: 12, edited: false, required, base: required, sl: 0.8, occ: 0.7, warn: false });
test('staffing is raised by the factor, rounded up to whole people, zero stays zero, volumes untouched', () => {
  const r = scaleStaffing({ records: [rec(0, 10), rec(1, 3), rec(2, 0)], daily: [{ day: '2026-11-23', volume: 30, aht: 300, p10: 24, p90: 36, edited: false, peakRequired: 10, agentHours: 20 }] }, 1.15);
  assert.deepEqual(r.records.map((x) => x.required), [12, 4, 0]);          // 11.5 -> 12, 3.45 -> 4
  assert.equal(r.records[0].volume, 10);
  assert.equal(r.daily[0].peakRequired, 12); assert.equal(r.daily[0].agentHours, 23);
});
test('chat concurrency becomes the time one contact takes: handling time / (concurrency x efficiency)', () => {
  assert.equal(Math.round(effectiveAht({ channel: 'chat', concurrency: 3 }, 600, 0.85) * 100) / 100, 235.29);   // 600 / (3 x 0.85)
  assert.equal(effectiveAht({ channel: 'voice', concurrency: 3 }, 600, 0.85), 600);                               // voice is one at a time whatever the setting
  assert.equal(effectiveAht({ channel: 'chat', concurrency: 1 }, 600, 0.85), 600);
});
