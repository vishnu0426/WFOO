/** The report calculations, the Excel writer, the builder's new options and the OData filter: no database, no gateway. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { bradford, matches, shrinkage, stateDurations } from '../src/modules/reporting/math.ts';
import { columnName, toXlsx } from '../src/modules/reporting/xlsx.ts';
import { compileReport, SpecError } from '../src/modules/reportBuilder.ts';

test('shrinkage is lost time over paid time, and nothing paid gives no figure', () => {
  const x = shrinkage({ scheduledHours: 90, leaveHours: 10, absentHours: 5, offPhoneHours: 3, outOfAdherenceHours: 2 });
  assert.equal(x.paidHours, 100); assert.equal(x.actualPct, 20); assert.equal(x.leavePct, 10);
  assert.equal(shrinkage({ scheduledHours: 0, leaveHours: 0, absentHours: 0, offPhoneHours: 0, outOfAdherenceHours: 0 }).actualPct, null);
});

test('Bradford factor counts spells squared times days', () => {
  assert.deepEqual(bradford(['2026-01-02', '2026-01-01', '2026-01-10', '2026-01-01']), { spells: 2, days: 3, score: 12 });
});

test('a state lasts until the next change, is cut at the end and never runs away', () => {
  const h = 3_600_000;
  const d = stateDurations([{ state: 'Ready', at: 0 }, { state: 'Break', at: h }], 0, 30 * h);
  assert.equal(d.get('Ready'), 60); assert.equal(d.get('Break'), 720);
});

test('"only send when" ignores rows with no figure', () => {
  assert.equal(matches(80, '<', 85), true); assert.equal(matches(null, '<', 85), false); assert.equal(matches('80', '<', 85), false);
});

test('the Excel file is a zip whose sheet keeps formulas as text', () => {
  assert.equal(columnName(0), 'A'); assert.equal(columnName(27), 'AB');
  const file = toXlsx('Report', ['Name', 'Hours'], [['=HYPERLINK("x")', 7.5]]);
  assert.equal(file.readUInt32LE(0), 0x04034b50);
  let at = 0; const parts = new Map<string, string>();
  while (file.readUInt32LE(at) === 0x04034b50) {
    const size = file.readUInt32LE(at + 18), nameLen = file.readUInt16LE(at + 26), start = at + 30 + nameLen;
    parts.set(file.subarray(at + 30, at + 30 + nameLen).toString(), inflateRawSync(file.subarray(start, start + size)).toString());
    at = start + size;
  }
  const sheet = parts.get('xl/worksheets/sheet1.xml')!;
  assert.ok(sheet.includes('t="inlineStr"') && sheet.includes('=HYPERLINK') && !sheet.includes('<f>'));
  assert.ok(sheet.includes('<v>7.5</v>'));
});

test('builder: weeks, a percentage of two totals and a period that moves with today', () => {
  const r = compileReport({ dataset: 'adherence', groupBy: ['day'], dateGrain: [{ col: 'day', grain: 'week' }], measures: [{ fn: 'percent', col: 'adherent_min', over: 'scheduled_min' }], filters: [{ col: 'day', op: 'period', value: 'LAST_WEEK' }] }, { now: new Date('2026-12-03T10:00:00Z'), tz: 'UTC', weekStart: 0 });
  assert.match(r.sql, /nullif\(sum\(a\.scheduled_min\), 0\)/);
  assert.deepEqual(r.params, ['2026-11-23', '2026-11-29']);
  assert.throws(() => compileReport({ dataset: 'adherence', groupBy: ['team'], dateGrain: [{ col: 'team', grain: 'week' }] }), SpecError);
  assert.throws(() => compileReport({ dataset: 'adherence', filters: [{ col: 'day', op: 'period', value: 'EVER' }] }), SpecError);
});
