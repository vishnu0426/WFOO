import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accruedBy, entitlementFor, expiryInYear, leaveYearOf, monthOfLeaveYear, yearEndDay } from '../src/modules/leaveYear.ts';
import { amountOf, rateOn } from '../src/modules/payMath.ts';

test('a leave year that starts in April is named after the year it starts in', () => {
  assert.equal(leaveYearOf('2027-03-31', '04-01'), 2026);
  assert.equal(leaveYearOf('2027-04-01', '04-01'), 2027);
  assert.equal(yearEndDay(2027, '04-01'), '2028-03-31');
  assert.equal(yearEndDay(2027), '2027-12-31');
  assert.equal(monthOfLeaveYear('2027-04-01', '04-01'), 1);
  assert.equal(monthOfLeaveYear('2028-03-31', '04-01'), 12);
  assert.equal(expiryInYear(2027, '06-30', '04-01'), '2027-06-30');
  assert.equal(expiryInYear(2027, '02-28', '04-01'), '2028-02-28');
});

const base = { base: 24, type: 'VACATION', year: 2027, start: '01-01', proRata: true, bonus: [{ type: 'VACATION', afterYears: 5, days: 2 }, { type: 'VACATION', afterYears: 10, days: 5 }] };

test('length of service adds the highest step reached by the first day of the year', () => {
  assert.equal(entitlementFor({ ...base, hireDate: '2022-01-01' }).entitled, 26);
  assert.equal(entitlementFor({ ...base, hireDate: '2022-01-02' }).entitled, 24);
  assert.equal(entitlementFor({ ...base, hireDate: '2010-05-01' }).entitled, 29);
  assert.equal(entitlementFor({ ...base, hireDate: null }).entitled, 24);
});

test('a joiner gets a share of the year, builds it up from the month they joined, and nothing for a year before that', () => {
  const half = entitlementFor({ ...base, hireDate: '2027-07-01' });
  assert.equal(half.entitled, 12);
  assert.equal(half.joinMonth, 7);
  assert.equal(accruedBy(half, 'MONTHLY', 6), 0);
  assert.equal(accruedBy(half, 'MONTHLY', 8), 4);
  assert.equal(accruedBy(half, 'MONTHLY', 12), 12);
  assert.equal(accruedBy(half, 'UPFRONT', 7), 12);
  assert.equal(entitlementFor({ ...base, hireDate: '2028-02-01' }).entitled, 0);
  assert.equal(entitlementFor({ ...base, proRata: false, hireDate: '2027-07-01' }).entitled, 24);
});

test('the rate that has started applies, and a supplement pays only what is above 1', () => {
  const rates = [{ from: '2027-03-01', rate: 120 }, { from: '2027-01-01', rate: 100 }];
  assert.equal(rateOn(rates, 90, '2026-12-31'), 90);
  assert.equal(rateOn(rates, null, '2027-02-01'), 100);
  assert.equal(rateOn(rates, null, '2027-03-01'), 120);
  assert.equal(rateOn([], null, '2027-03-01'), null);
  assert.equal(amountOf(8, 100, 1.5), 1200);
  assert.equal(amountOf(8, 100, 1.25, true), 200);
  assert.equal(amountOf(8, 100, 1, true), 0);
});

test('someone hired after a leave year ended has nothing for it, with or without pro-rata', () => {
  assert.equal(entitlementFor({ ...base, proRata: false, hireDate: '2028-02-01' }).entitled, 0);
  assert.equal(accruedBy(entitlementFor({ ...base, proRata: false, hireDate: '2028-02-01' }), 'MONTHLY', 12), 0);
});
