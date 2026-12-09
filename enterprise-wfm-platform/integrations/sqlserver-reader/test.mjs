// Run: node --test test.mjs   (no database or network needed: the database and the gateway are faked)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_HISTORY_ROWS, prepareQuery, runHistory, runToday, toRows } from './lib.mjs';

const quiet = () => {};
const row = (o) => ({ queue: 'Support', day: '2026-12-07', time: '09:00', volume: 12, ahtSec: 300, abandoned: 1, ...o });

describe('the query', () => {
  it('accepts the example and turns {from} and {to} into parameters', () => {
    const q = prepareQuery(readFileSync(new URL('./calls.example.sql', import.meta.url), 'utf8'));
    assert.match(q, /CAST\(@from AS date\)/); assert.match(q, /CAST\(@to AS date\)/); assert.doesNotMatch(q, /\{from\}/);
  });
  it('refuses anything that is not one SELECT over the asked-for days', () => {
    for (const q of ['', 'DELETE FROM cdr', 'SELECT 1; DROP TABLE cdr', 'SELECT * INTO copy FROM cdr WHERE d BETWEEN {from} AND {to}', 'WITH x AS (SELECT 1 a) DELETE FROM x WHERE a BETWEEN {from} AND {to}', 'SELECT * FROM cdr', 'SELECT 1 -- {from} {to}', 'EXEC sp_who']) assert.throws(() => prepareQuery(q), Error, q);
  });
  it('does not mind those words inside quotes or [names]', () => {
    assert.ok(prepareQuery("SELECT [update], 'delete; --' AS x FROM cdr WHERE d BETWEEN {from} AND {to};"));
  });
});

describe('rows', () => {
  it('matches column names ignoring case and leaves out blank or zero handle time and blank abandoned', () => {
    const { rows } = toRows([{ Queue: 'Support', DAY: '2026-12-07', Time: '09:15', Volume: 3, AHTSEC: null, Abandoned: null }, row({ ahtSec: 0, abandoned: 0 })]);
    assert.deepEqual(rows, [{ queue: 'Support', day: '2026-12-07', time: '09:15', volume: 3 }, { queue: 'Support', day: '2026-12-07', time: '09:00', volume: 12, abandoned: 0 }]);
  });
  it('counts unusable rows with the reason, and stops on a query that returns the wrong columns', () => {
    const { rows, rejected } = toRows([row({ queue: '' }), row({ volume: null }), row({ day: '07/12/2026' })]);
    assert.equal(rows.length, 0); assert.equal(rejected.length, 3);
    assert.throws(() => toRows([{ queue: 'a', day: 'b', time: 'c' }]), /no column named volume/);
    assert.throws(() => toRows([row({ day: new Date() })]), /must be text/);
  });
});

describe('sending', () => {
  const fake = (answer) => {
    const asked = [], posts = [];
    return { asked, posts, db: { query: async (_sql, p) => { asked.push(p); return answer(p); } }, post: async (path, body) => { posts.push({ path, rows: body.rows.length, through: body.through }); return path === '/live' ? { accepted: body.rows.length, errors: [] } : { rowsMapped: body.rows.length, mappingErrorCount: 0 }; } };
  };
  it('sends yesterday and today to /live', async () => {
    const f = fake(() => [row()]);
    const r = await runToday({ ...f, sql: 'x', today: '2026-12-07', log: quiet });
    assert.deepEqual(f.asked, [{ from: '2026-12-06', to: '2026-12-07' }]);
    assert.deepEqual(f.posts, [{ path: '/live', rows: 1, through: undefined }]); assert.equal(r.accepted, 1);
  });
  it('sends history to /backfill a week at a time, gathered into as few imports as it can', async () => {
    const f = fake((p) => [row({ day: p.from }), row({ day: p.to })]);
    const r = await runHistory({ ...f, sql: 'x', from: '2026-11-20', today: '2026-12-07', log: quiet });
    assert.deepEqual(f.asked, [{ from: '2026-11-20', to: '2026-11-26' }, { from: '2026-11-27', to: '2026-12-03' }, { from: '2026-12-04', to: '2026-12-07' }]);
    assert.deepEqual(f.posts, [{ path: '/backfill', rows: 6, through: '2026-12-07' }]); assert.equal(r.parts, 1); assert.equal(r.staged, 6);
  });
  it('splits a very large history', async () => {
    const f = fake(() => Array.from({ length: MAX_HISTORY_ROWS + 10 }, () => row()));
    await runHistory({ ...f, sql: 'x', from: '2026-12-07', today: '2026-12-07', log: quiet });
    assert.deepEqual(f.posts.map((p) => p.rows), [MAX_HISTORY_ROWS, 10]);
  });
  it('refuses a start day after today', async () => {
    await assert.rejects(runHistory({ ...fake(() => []), sql: 'x', from: '2027-01-01', today: '2026-12-07', log: quiet }), /not after today/);
  });
});
