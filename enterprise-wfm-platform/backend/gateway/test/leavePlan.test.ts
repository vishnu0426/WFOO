import test from 'node:test';
import assert from 'node:assert/strict';
import { addDaysIso, awardBids, leaveWeeks, turnOrder, weekAllowance, weekOf, weekStarts } from '../src/modules/leavePlan.ts';

const rules = { peopleFte: 50, people: 50, marginPct: 10, maxOffPct: 12 };

test('allowance: what is spare after need plus margin, capped at a share of the team', () => {
  assert.equal(weekAllowance(40, rules), 6);        // spare 50 - 44 = 6; cap 12% of 50 = 6
  assert.equal(weekAllowance(30, rules), 6);        // spare 17, capped at 6
  assert.equal(weekAllowance(46, rules), 0);        // 46 x 1.1 = 50.6 > 50: nobody can be spared
  assert.equal(weekAllowance(48, rules), 0);
  assert.equal(weekAllowance(null, rules), 6);      // no forecast: just the share (12% of 50)
  assert.equal(weekAllowance(42, { ...rules, maxOffPct: 50 }), 3);   // spare 50 - 46.2 = 3.8 -> 3, below the cap of 25
});

test('weeks: state from what is booked against what is allowed', () => {
  const w = leaveWeeks([{ week: 'a', needFte: 40, bookedPeople: 0 }, { week: 'b', needFte: 40, bookedPeople: 5 }, { week: 'c', needFte: 40, bookedPeople: 6 }, { week: 'd', needFte: 40, bookedPeople: 8 }], rules);
  assert.deepEqual(w.map((x) => [x.allowedOff, x.remaining, x.state]), [[6, 6, 'OPEN'], [6, 1, 'LIMITED'], [6, 0, 'FULL'], [6, -2, 'OVER']]);
});

test('weeks of a year start on the chosen weekday', () => {
  const mon = weekStarts(2026, 0), sun = weekStarts(2026, 6);
  assert.equal(mon[0], '2026-01-05'); assert.equal(mon.at(-1), '2026-12-28'); assert.equal(mon.length, 52);
  assert.equal(sun[0], '2026-01-04');
  assert.equal(weekOf('2026-11-26', 0), '2026-11-23'); assert.equal(weekOf('2026-11-29', 0), '2026-11-23'); assert.equal(weekOf('2026-11-29', 6), '2026-11-29');
  assert.equal(addDaysIso('2026-12-30', 3), '2027-01-02');
});

const people = [
  { id: 'a', hire: '2015-01-01', name: 'Ann' }, { id: 'b', hire: '2020-01-01', name: 'Bob' }, { id: 'c', hire: '2022-01-01', name: 'Cy' }, { id: 'd', hire: null, name: 'Di' },
];
test('turn order: longest service first, no hire date last; a lottery is repeatable', () => {
  assert.deepEqual(turnOrder([people[2], people[3], people[0], people[1]], 'SENIORITY').map((p) => p.id), ['a', 'b', 'c', 'd']);
  const l1 = turnOrder(people, 'LOTTERY', 7).map((p) => p.id), l2 = turnOrder([...people].reverse(), 'LOTTERY', 7).map((p) => p.id);
  assert.deepEqual(l1, l2);
  assert.notDeepEqual(turnOrder(people, 'LOTTERY', 7).map((p) => p.id), turnOrder(people, 'LOTTERY', 8).map((p) => p.id));
});

test('bidding: the senior person wins the popular week, the next gets their second choice', () => {
  const r = awardBids({
    order: turnOrder(people.slice(0, 3), 'SENIORITY'),
    picks: [
      { employeeId: 'a', rank: 1, weeks: ['W1'] }, { employeeId: 'b', rank: 1, weeks: ['W1'] }, { employeeId: 'b', rank: 2, weeks: ['W2'] }, { employeeId: 'c', rank: 1, weeks: ['W1'] }, { employeeId: 'c', rank: 2, weeks: ['W2'] }, { employeeId: 'c', rank: 3, weeks: ['W3'] },
    ],
    allowed: { W1: 1, W2: 1, W3: 1 }, alreadyBooked: {}, maxWeeksPerPerson: 2,
  });
  assert.deepEqual(r.awards.map((x) => `${x.employeeId}:${x.weeks}`), ['a:W1', 'b:W2', 'c:W3']);
  const denied = r.denials.map((x) => `${x.employeeId}:${x.rank}`);
  assert.deepEqual(denied, ['b:1', 'c:1', 'c:2']);
  assert.match(r.denials[0].why, /already full/);
});

test('bidding: weeks already booked count, a person cannot exceed their weeks, and cannot double up a week', () => {
  const r = awardBids({
    order: [people[0]],
    picks: [{ employeeId: 'a', rank: 1, weeks: ['W1', 'W2'] }, { employeeId: 'a', rank: 2, weeks: ['W3', 'W4'] }, { employeeId: 'a', rank: 3, weeks: ['W5'] }, { employeeId: 'a', rank: 4, weeks: ['W6'] }],
    allowed: { W1: 1, W2: 1, W3: 1, W4: 1, W5: 1, W6: 1 }, alreadyBooked: { W3: 1 }, maxWeeksPerPerson: 5, alreadyHad: { a: ['W6'] },
  });
  assert.deepEqual(r.awards.map((x) => x.weeks.join('+')), ['W1+W2', 'W5']);
  assert.match(r.denials.find((d) => d.rank === 2)!.why, /W3/);                // W3 had no room left
  assert.match(r.denials.find((d) => d.rank === 4)!.why, /already have leave/);
});

test('bidding: nothing is granted beyond the room, whoever asks', () => {
  const picks = Array.from({ length: 20 }, (_, i) => ({ employeeId: `p${i}`, rank: 1, weeks: ['W1'] }));
  const order = picks.map((p) => ({ id: p.employeeId, hire: null, name: p.employeeId }));
  const r = awardBids({ order, picks, allowed: { W1: 5 }, alreadyBooked: { W1: 1 }, maxWeeksPerPerson: 1 });
  assert.equal(r.awards.length, 4); assert.equal(r.used.W1, 4); assert.equal(r.denials.length, 16);
});
