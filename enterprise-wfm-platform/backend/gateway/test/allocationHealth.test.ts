import test from 'node:test';
import assert from 'node:assert/strict';
import { allocationHealth } from '../src/modules/allocationRules.ts';

const q = (id: string, fte: number, workShare: number | null) => ({ id, name: id.toUpperCase(), fte, people: fte, workShare });
test('everyone at 100% and shares in line: no alerts', () => {
  const r = allocationHealth([{ id: 'a', name: 'A', total: 100 }, { id: 'b', name: 'B', total: 100 }], [q('x', 1, 0.5), q('y', 1, 0.5)]);
  assert.equal(r.alerts.length, 0); assert.equal(r.complete, 2);
});
test('a queue removed leaves people under 100%', () => {
  const r = allocationHealth([{ id: 'a', name: 'Asha', total: 60 }, { id: 'b', name: 'B', total: 100 }], [q('x', 1.6, 1)]);
  assert.equal(r.partial, 1); assert.equal(r.alerts[0].code, 'PARTIAL'); assert.match(r.alerts[0].text, /Asha at 60%/);
});
test('a queue with work and nobody on it is an error, listed first', () => {
  const r = allocationHealth([{ id: 'a', name: 'A', total: 100 }], [q('x', 1, 0.6), q('y', 0, 0.4)]);
  assert.equal(r.alerts[0].level, 'error'); assert.equal(r.alerts[0].code, 'NO_ONE_ON_QUEUE');
});
test('people far out of line with the work are flagged; small gaps are not', () => {
  const far = allocationHealth([{ id: 'a', name: 'A', total: 100 }, { id: 'b', name: 'B', total: 100 }], [q('x', 1.8, 0.4), q('y', 0.2, 0.6)]);
  assert.ok(far.alerts.some((a) => a.code === 'SHARE_MISMATCH'));
  const near = allocationHealth([{ id: 'a', name: 'A', total: 100 }, { id: 'b', name: 'B', total: 100 }], [q('x', 1.1, 0.5), q('y', 0.9, 0.5)]);
  assert.equal(near.alerts.length, 0);
});
test('nobody allocated yet is information, not a warning, and a group without queues is an error', () => {
  const r = allocationHealth([{ id: 'a', name: 'A', total: 0 }], [q('x', 0, 1)]);
  assert.equal(r.unallocated, 1); assert.ok(!r.alerts.some((a) => a.level !== 'info'));
  assert.equal(allocationHealth([], []).alerts[0].code, 'NO_QUEUES');
});

import { compareQueues } from '../src/modules/allocationRules.ts';
test('queues: need against allocated people, over / short / about right', () => {
  const r = compareQueues([
    { id: 'a', name: 'A', needFte: 10, allocatedFte: 10.4, people: 11 },     // within 10%: about right
    { id: 'b', name: 'B', needFte: 10, allocatedFte: 6, people: 6 },         // short
    { id: 'c', name: 'C', needFte: 4, allocatedFte: 9, people: 9 },          // over
    { id: 'd', name: 'D', needFte: 0, allocatedFte: 0, people: 0 },
  ], 22);
  assert.deepEqual(r.rows.map((x) => x.state), ['BALANCED', 'SHORT', 'OVER', 'NO_NEED']);
  assert.equal(r.rows[1].gapFte, -4);
  assert.equal(r.splitFte, 24); assert.equal(r.pooledFte, 22); assert.equal(r.poolingWorthFte, 2);
});
test('queues: a small queue is not called short for half a person', () => {
  const r = compareQueues([{ id: 'a', name: 'A', needFte: 1, allocatedFte: 0.6, people: 1 }], 1);
  assert.equal(r.rows[0].state, 'BALANCED');
});
test('queues: pooled need above the split total never gives a negative saving', () => {
  assert.equal(compareQueues([{ id: 'a', name: 'A', needFte: 3, allocatedFte: 3, people: 3 }], 5).poolingWorthFte, 0);
});

import { sharedShare } from '../src/modules/allocationRules.ts';
test('shared share: time held by people on two or more queues', () => {
  assert.equal(sharedShare([]), 0);
  assert.equal(sharedShare([{ employeeId: 'a', percent: 100 }]), 0);
  assert.equal(sharedShare([{ employeeId: 'a', percent: 50 }, { employeeId: 'a', percent: 50 }, { employeeId: 'b', percent: 100 }]), 0.5);
  assert.equal(sharedShare([{ employeeId: 'a', percent: 60 }, { employeeId: 'a', percent: 40 }]), 1);
});
