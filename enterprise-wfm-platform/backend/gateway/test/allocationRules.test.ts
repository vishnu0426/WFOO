import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSplit, fteByQueue } from '../src/modules/allocationRules.ts';

const ids = new Set(['a', 'b', 'c']);
const name = (id: string) => ({ a: 'Sales', b: 'Support', c: 'Billing' } as Record<string, string>)[id] ?? id;

test('a split that adds up to 100 or less is accepted, rounded to two decimals', () => {
  const r = checkSplit([{ queueId: 'a', percent: 60 }, { queueId: 'b', percent: 33.337 }], ids, name);
  assert.deepEqual(r, { ok: true, split: [{ queueId: 'a', percent: 60 }, { queueId: 'b', percent: 33.34 }], total: 93.34 });
});

test('exactly 100 is fine, and more than 100 is refused with the total', () => {
  assert.equal(checkSplit([{ queueId: 'a', percent: 70 }, { queueId: 'b', percent: 30 }], ids).ok, true);
  const r = checkSplit([{ queueId: 'a', percent: 70 }, { queueId: 'b', percent: 40 }], ids, name);
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /110%/);
});

test('zero entries are dropped, so an empty or all-zero split clears a person', () => {
  assert.deepEqual(checkSplit([], ids), { ok: true, split: [], total: 0 });
  assert.deepEqual(checkSplit([{ queueId: 'a', percent: 0 }, { queueId: 'b', percent: 0.001 }], ids), { ok: true, split: [], total: 0 });
});

test('a queue from another group, a repeated queue, and a bad number are refused by name', () => {
  assert.match((checkSplit([{ queueId: 'zzz', percent: 10 }], ids, name) as { message: string }).message, /not a queue of this group/);
  assert.match((checkSplit([{ queueId: 'a', percent: 10 }, { queueId: 'a', percent: 20 }], ids, name) as { message: string }).message, /Sales appears twice/);
  assert.match((checkSplit([{ queueId: 'a', percent: -5 }], ids, name) as { message: string }).message, /Sales: the percentage/);
  assert.match((checkSplit([{ queueId: 'a', percent: 101 }], ids, name) as { message: string }).message, /more than 100%/);
  assert.equal(checkSplit([{ queueId: 'a', percent: NaN }], ids).ok, false);
});

test('FTE per queue adds the percentages as whole people', () => {
  const m = fteByQueue([{ queueId: 'a', percent: 60 }, { queueId: 'a', percent: 90 }, { queueId: 'b', percent: 40 }]);
  assert.deepEqual(m.get('a'), { people: 2, fte: 1.5 });
  assert.deepEqual(m.get('b'), { people: 1, fte: 0.4 });
  assert.equal(m.get('c'), undefined);
});
