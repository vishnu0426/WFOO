/** Which days of leave cost leave: rest days and holidays are free, and a week never costs more than the days the person works. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chargeableDays, type LeaveRules } from '../src/modules/leaveDaysMath.ts';
import { weekdayOf } from '../src/modules/payWeek.ts';

const rules = (o: Partial<LeaveRules> = {}): LeaveRules => ({ weekStart: 0, weekend: new Set([5, 6]), holidays: new Set(), workDays: 5, allowWeekend: true, neverWorks: () => false, ...o });
// 2026-03-02 is a Monday
const cost = (from: string, to: string, o: Partial<LeaveRules> = {}) => chargeableDays([{ type: 'VACATION', startDay: from, endDay: to }], rules(o)).map((c) => c.day.slice(8));

test('a Monday to Sunday week costs the five working days', () => assert.deepEqual(cost('2026-03-02', '2026-03-08'), ['02', '03', '04', '05', '06']));
test('a four day person is charged four days, not five', () => assert.equal(cost('2026-03-02', '2026-03-08', { workDays: 4 }).length, 4));
test('Friday to Monday costs Friday and Monday', () => assert.deepEqual(cost('2026-03-06', '2026-03-09'), ['06', '09']));
test('a six day person also gives up one weekend day', () => assert.deepEqual(cost('2026-03-02', '2026-03-08', { workDays: 6 }), ['02', '03', '04', '05', '06', '07']));
test('a public holiday is free', () => assert.equal(cost('2026-03-02', '2026-03-08', { holidays: new Set(['2026-03-04']) }).length, 4));
test('someone never available on weekdays Monday and Tuesday uses weekend days instead', () => {
  assert.deepEqual(cost('2026-03-02', '2026-03-08', { neverWorks: (d) => weekdayOf(d) < 2 }), ['04', '05', '06', '07', '08']);
});
test('someone who does not work weekends is never charged for one', () => assert.equal(cost('2026-03-07', '2026-03-08', { workDays: 6, allowWeekend: false }).length, 0));
test('two requests in one week share the weekly limit', () => {
  const out = chargeableDays([{ type: 'VACATION', startDay: '2026-03-02', endDay: '2026-03-03' }, { type: 'SICK', startDay: '2026-03-04', endDay: '2026-03-06' }], rules({ workDays: 4 }));
  assert.deepEqual(out.map((c) => c.type), ['VACATION', 'VACATION', 'SICK', 'SICK']);
});
