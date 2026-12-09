/**
 * Live feed: the sender's time zone, and "no abandoned count" kept apart from "nobody abandoned".
 *   BASE_URL=... ADMIN_PASSWORD=... TENANT=ORG DATABASE_URL=<the gateway's throwaway database> npx tsx --test test/ingestZone.test.ts
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const TENANT = process.env.TENANT || 'ACME';
const RUN = Date.now().toString(36);
const call = async (token: string | null, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};

describe('live feed time zone and abandoned', { skip: !process.env.ADMIN_PASSWORD || !process.env.DATABASE_URL }, () => {
  let admin = '', queueId = '', db: pg.Client;
  const queue = `Zone Voice ${RUN}`;
  const send = (body: unknown) => call(admin, 'POST', '/data/ingest', body);
  const stored = async (day: string) => (await db.query('SELECT day::text AS day, slot, volume, abandoned FROM interval_history WHERE queue_id = $1 AND day = $2 ORDER BY slot', [queueId, day])).rows;
  const report = async (day: string) => {
    const r = await call(admin, 'POST', '/reports/view', { report: 'SERVICE_LEVEL', queueId, from: day, to: day });
    assert.equal(r.status, 200, r.text); return r.json.rows[0];
  };

  before(async () => {
    const r = await call(null, 'POST', '/auth/login', { username: 'admin', password: process.env.ADMIN_PASSWORD, tenant: TENANT });
    assert.equal(r.status, 200, r.text); admin = r.json.token;
    db = new pg.Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=wfm,public' });
    await db.connect();
    await db.query("UPDATE tenants SET timezone = 'UTC'");
    const g = await call(admin, 'POST', '/config/groups', { name: `Zone ${RUN}`, serviceLevelGoal: 80, serviceLevelThresholdSec: 20, shrinkagePercent: 30, targetOccupancy: 88 });
    assert.equal(g.status, 201, g.text);
    const q = await call(admin, 'POST', '/config/queues', { name: queue, channel: 'VOICE', ahtDefault: 300, wfmGroupId: g.json.id });
    assert.equal(q.status, 201, q.text); queueId = q.json.id;
  });
  after(async () => { await db?.end(); });

  it('moves times from the sender’s zone, over midnight too', async () => {
    assert.equal((await send({ timeZone: 'Asia/Kolkata', rows: [{ queue, day: '2026-03-10', time: '09:15', volume: 5 }, { queue, day: '2026-03-10', time: '02:00', volume: 7 }] })).json.accepted, 2);
    assert.deepEqual((await stored('2026-03-10')).map((r) => [r.slot, r.volume]), [[15, 5]]);      // 03:45 UTC
    assert.deepEqual((await stored('2026-03-09')).map((r) => [r.slot, r.volume]), [[82, 7]]);      // 20:30 the day before
  });
  it('reads an offset written on the time, and leaves plain times as they are', async () => {
    await send({ rows: [{ queue, day: '2026-03-11', time: '09:15+05:30', volume: 1 }, { queue, day: '2026-03-11', time: '10:00', volume: 2 }] });
    assert.deepEqual((await stored('2026-03-11')).map((r) => r.slot), [15, 40]);
  });
  it('rejects a time zone it does not know', async () => {
    const r = await send({ timeZone: 'Mars/Base', rows: [{ queue, day: '2026-03-12', time: '09:00', volume: 1 }] });
    assert.equal(r.json.accepted, 0); assert.match(r.json.errors[0].message, /not a time zone/);
  });
  it('keeps "not sent" apart from 0, and a later message without it keeps the count', async () => {
    await send({ rows: [{ queue, day: '2026-03-13', slot: 1, volume: 10 }, { queue, day: '2026-03-13', slot: 2, volume: 10, abandoned: 0 }, { queue, day: '2026-03-13', slot: 3, volume: 10, abandoned: 2 }] });
    await send({ rows: [{ queue, day: '2026-03-13', slot: 3, volume: 12 }] });
    assert.deepEqual((await stored('2026-03-13')).map((r) => [r.volume, r.abandoned]), [[10, null], [10, 0], [12, 2]]);
    const row = await report('2026-03-13');
    assert.equal(row.abandoned, 2);
    assert.equal(row.abandonPct, 9.1);      // 2 out of the 22 calls that came with a count, not out of 32
  });
  it('shows no abandonment figure when none was ever sent, and takes the last of two rows for one interval', async () => {
    assert.equal((await send({ rows: [{ queue, day: '2026-03-14', slot: 1, volume: 3 }, { queue, day: '2026-03-14', slot: 1, volume: 4 }] })).status, 200);
    assert.deepEqual((await stored('2026-03-14')).map((r) => r.volume), [4]);
    const row = await report('2026-03-14');
    assert.equal(row.abandoned, null); assert.equal(row.abandonPct, null);
  });
});
