import test from 'node:test';
import assert from 'node:assert/strict';
import { busyLoad, quantile, skillGroups } from '../src/modules/multiskillInput.ts';

test('quantile interpolates', () => {
  assert.equal(quantile([], 0.5), 0);
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([0, 10], 0.75), 7.5);
});

test('busy load: only the busiest intervals count, per queue, as calls an hour', () => {
  // four slots; slot 3 is quiet. a: 10 calls of 300s in busy slots, b: 5 calls of 600s
  const rows = [0, 1, 2, 3].flatMap((slot) => [
    { queueId: 'a', dow: 0, slot, vol: slot === 3 ? 1 : 10, aht: 300 },
    { queueId: 'b', dow: 0, slot, vol: slot === 3 ? 0 : 5, aht: 600 },
  ]);
  const [a, b] = busyLoad(rows, ['a', 'b'], 0.5);
  assert.equal(a.callsPerHour, 40); assert.equal(a.ahtSec, 300);      // 10 per 15 minutes
  assert.equal(b.callsPerHour, 20); assert.equal(b.ahtSec, 600);
});

test('busy load: a queue with no calls in the busy intervals has none', () => {
  const rows = [{ queueId: 'a', dow: 0, slot: 0, vol: 8, aht: 300 }];
  const [a, z] = busyLoad(rows, ['a', 'z']);
  assert.equal(a.callsPerHour, 32); assert.equal(z.callsPerHour, 0); assert.equal(z.ahtSec, 0);
});

test('skill groups: people with the same queues are one group, weighted by the time allocated', () => {
  const g = skillGroups([
    { employeeId: 'p1', queueId: 'a', percent: 50 }, { employeeId: 'p1', queueId: 'b', percent: 50 },
    { employeeId: 'p2', queueId: 'a', percent: 60 }, { employeeId: 'p2', queueId: 'b', percent: 40 },
    { employeeId: 'p3', queueId: 'a', percent: 100 },
    { employeeId: 'p4', queueId: 'x', percent: 100 },                      // a queue that is not simulated: ignored
  ], ['a', 'b']);
  assert.deepEqual(g.find((x) => x.queues.join() === '0,1'), { queues: [0, 1], weight: 200 });
  assert.deepEqual(g.find((x) => x.queues.join() === '0'), { queues: [0], weight: 100 });
  assert.equal(g.length, 2);
});
