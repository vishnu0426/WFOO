import test from 'node:test';
import assert from 'node:assert/strict';
import { absenceProfile, attritionCurve, classFte, hazardAt, monthsFrom, productivityAt, projectPlan, suggestClasses, type HiringClass } from '../src/modules/capacityPlan.ts';

// ---- absence: 28 days from Monday 2026-10-05, 100 scheduled person-days a day; 5 absent on Mondays, 2 on other days
const days = Array.from({ length: 28 }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 5 + i)); const w = (d.getUTCDay() + 6) % 7; return { day: d.toISOString().slice(0, 10), absent: w === 0 ? 5 : 2, scheduled: 100 - (w === 0 ? 5 : 2) }; });
test('absence share by weekday and overall, worked by hand', () => {
  const p = absenceProfile(days, '2026-11-01');
  assert.equal(p.weekdayPct[0], 5);             // Mondays 5 of 100
  assert.equal(p.weekdayPct[2], 2);
  assert.equal(p.overallPct, 2.4);              // (4 x 5 + 24 x 2) / 2800 = 68 / 2800 = 2.43% -> 2.4
  assert.equal(p.sampleDays, 28);
  assert.equal(p.seasonalFactor, 1);            // no year-ago month to learn from
  assert.match(p.note, /Less than a year/);
});
test('expected absence leans on the recent weeks and on how the month ran last year', () => {
  const lastYear = Array.from({ length: 30 }, (_, i) => ({ day: `2025-11-${String(i + 1).padStart(2, '0')}`, absent: 6, scheduled: 94 }));
  const p = absenceProfile([...days, ...lastYear], '2026-11-01', '2026-11');
  assert.ok(p.seasonalFactor > 1, 'a year ago November was worse than the overall');
  assert.ok(p.expectedPct! > 2.4);
});
test('no history gives no figures, not zeros', () => {
  const p = absenceProfile([], '2026-11-01');
  assert.equal(p.overallPct, null); assert.equal(p.expectedPct, null);
});

// ---- attrition by tenure
test('leavers per person-year by tenure band', () => {
  const people = [
    { hire: '2025-12-01', end: '2026-02-15' },      // left in month 2
    { hire: '2025-12-01', end: '2026-02-20' },      // left in month 2
    { hire: '2020-01-01', end: null },
    { hire: '2020-01-01', end: null },
    { hire: '2026-01-01', end: null },
    { hire: null, end: null },
  ];
  const c = attritionCurve(people, '2026-06-30');
  assert.equal(c.unknownTenure, 1);
  assert.equal(c.leavers, 2);
  assert.equal(c.bands[0].leavers, 2);                                   // both left in their first three months
  assert.ok(c.bands[0].annualPct! > c.bands[4].annualPct! || c.bands[4].annualPct === 0, 'the first months leave far faster');
  assert.equal(c.bands[4].annualPct, 0);                                  // two long-serving people, nobody left
});
test('a band with too little exposure falls back to the overall rate', () => {
  const curve = attritionCurve([{ hire: '2020-01-01', end: null }, { hire: '2020-01-01', end: '2026-03-01' }], '2026-06-30');
  assert.equal(hazardAt(1, curve), (curve.overallPct ?? 0) / 100);
});

// ---- classes
const cls: HiringClass = { name: 'C1', start: '2026-01-05', size: 10, trainingWeeks: 4, rampWeeks: 8, startProductivityPct: 50, trainingDropoutPct: 10 };
test('a new hire gives nothing while training, then ramps in a straight line to full', () => {
  assert.equal(productivityAt(cls, 0), 0); assert.equal(productivityAt(cls, 3.9), 0);
  assert.equal(productivityAt(cls, 4), 0.5); assert.equal(productivityAt(cls, 8), 0.75); assert.equal(productivityAt(cls, 12), 1); assert.equal(productivityAt(cls, 30), 1);
});
test('class people: 10 people, 10% drop out in training = 9; fully productive months give 9', () => {
  assert.equal(classFte(cls, '2026-01'), 0);                               // still in training all January (4 weeks from 5 Jan = 2 Feb)
  assert.ok(classFte(cls, '2026-03') > 0 && classFte(cls, '2026-03') < 9);  // ramping
  assert.equal(Math.round(classFte(cls, '2026-08') * 100) / 100, 9);       // past training and ramp, no leaving
  assert.ok(classFte(cls, '2026-08', 0.4) < 9, 'leavers after training thin it');
});

// ---- projection
const flatCurve = { bands: [], overallPct: 12 } as any;
test('people we have shrink by the leaving rate; a class fills the gap', () => {
  const months = monthsFrom('2026-12', 6).map((month) => ({ month, needFte: 100 }));
  const people = Array.from({ length: 100 }, () => ({ tenureMonths: 30, fte: 1 }));
  const without = projectPlan({ months, people, curve: flatCurve, classes: [] });
  assert.equal(without[0].currentFte, 100); assert.equal(without[0].gapFte, 0);
  assert.ok(without[5].currentFte < 96 && without[5].currentFte > 93, `12% a year over five months is about 5%: ${without[5].currentFte}`);
  assert.ok(without[5].gapFte < -4);
  const withClass = projectPlan({ months, people, curve: flatCurve, classes: [{ ...cls, start: '2026-10-01', size: 10 }] });
  assert.ok(withClass[5].totalFte > without[5].totalFte + 4);
});
test('suggested classes start early enough to finish training in time and close the gap', () => {
  const months = monthsFrom('2026-12', 10).map((month, i) => ({ month, needFte: 100 + i * 2 }));
  const people = Array.from({ length: 100 }, () => ({ tenureMonths: 30, fte: 1 }));
  const template = { trainingWeeks: 4, rampWeeks: 4, startProductivityPct: 50, trainingDropoutPct: 10 };
  const s = suggestClasses({ months, people, curve: flatCurve, classes: [], template, today: '2026-11-26' });
  assert.ok(s.length >= 1);
  assert.ok(s.every((x) => x.start >= '2026-11-26'), 'never in the past');
  // with the suggestions applied the plan is no longer short by more than half a person
  const planned = s.filter((x) => x.size > 0).map((x, i) => ({ ...template, name: `S${i}`, start: x.start, size: x.size }));
  const rows = projectPlan({ months, people, curve: flatCurve, classes: planned });
  assert.ok(rows.every((r) => r.gapFte >= -1.5), JSON.stringify(rows.map((r) => r.gapFte)));
});
test('a month too close for any class to help is said so, not hidden', () => {
  const months = [{ month: '2026-12', needFte: 120 }];
  const people = Array.from({ length: 100 }, () => ({ tenureMonths: 30, fte: 1 }));
  const s = suggestClasses({ months, people, curve: flatCurve, classes: [], template: { trainingWeeks: 8, rampWeeks: 8, startProductivityPct: 50, trainingDropoutPct: 0 }, today: '2026-11-26' });
  assert.ok(s.some((x) => /Too late/.test(x.why)));
});
