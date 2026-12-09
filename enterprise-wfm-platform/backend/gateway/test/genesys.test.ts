/**
 * Genesys Cloud connector against stand-in answers (no real Genesys account).
 *   Unit part:  npx tsx --test test/genesys.test.ts
 *   With a gateway: BASE_URL=... ADMIN_PASSWORD=... TENANT=ORG DATABASE_URL=<its throwaway database> JWT_SECRET=... npx tsx --test --test-force-exit test/genesys.test.ts
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GENESYS_REGIONS, genesysDomain } from '../src/modules/integrations/genesysRegions.ts';
import { checkSchedule } from '../src/modules/integrations/schedule.ts';
import type { FetchFn } from '../src/modules/integrations/engine.ts';

process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused';      // the unit part never connects; importing gateway code needs a value
const { aggregateRows, agentState, genesysClient } = await import('../src/modules/integrations/genesys.ts');

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const metric = (name: string, count: number, sum?: number) => ({ metric: name, stats: { count, ...(sum === undefined ? {} : { sum }) } });
const voice = new Map([['g1', { id: 'q1', name: 'Support', channel: 'VOICE' }], ['g2', { id: 'q1', name: 'Support', channel: 'VOICE' }]]);

describe('Genesys regions and schedule', () => {
  it('knows each region by its AWS name', () => {
    assert.equal(genesysDomain('ap-south-1'), 'aps1.pure.cloud');
    assert.equal(genesysDomain('us-east-1'), 'mypurecloud.com');
    assert.equal(Object.keys(GENESYS_REGIONS).length, 18);
    assert.throws(() => genesysDomain('mars-1'), /region/);
  });
  it('lets only a one-minute connector repeat that often', () => {
    assert.match(checkSchedule({ everyMin: 1, at: null, days: null })!, /5 minutes/);
    assert.equal(checkSchedule({ everyMin: 1, at: null, days: null }, 1), null);
  });
});

describe('Genesys totals', () => {
  const data = (interval: string, ...metrics: any[]) => ({ interval, metrics });
  it('adds up shared queues and media, moves to the organisation clock, and turns milliseconds into seconds', () => {
    const rows = aggregateRows({ results: [
      { group: { queueId: 'g1', mediaType: 'voice' }, data: [data('2026-03-10T20:00:00.000Z/2026-03-10T20:15:00.000Z', metric('nOffered', 10), metric('tHandle', 8, 2_400_000), metric('tAbandon', 2, 5000))] },
      { group: { queueId: 'g2', mediaType: 'callback' }, data: [data('2026-03-10T20:00:00.000Z/2026-03-10T20:15:00.000Z', metric('nOffered', 2), metric('tHandle', 2, 600_000))] },
      { group: { queueId: 'g1', mediaType: 'email' }, data: [data('2026-03-10T20:00:00.000Z/2026-03-10T20:15:00.000Z', metric('nOffered', 99))] },
      { group: { queueId: 'other', mediaType: 'voice' }, data: [data('2026-03-10T20:00:00.000Z/2026-03-10T20:15:00.000Z', metric('nOffered', 99))] },
    ] }, voice, 'Asia/Kolkata');
    assert.deepEqual(rows, [{ queue: 'q1', day: '2026-03-11', time: '01:30', volume: 12, abandoned: 2, ahtSec: 300 }]);
  });
  it('leaves out intervals with no calls, copes with no results, and refuses an unknown shape', () => {
    assert.deepEqual(aggregateRows({ results: [{ group: { queueId: 'g1', mediaType: 'voice' }, data: [data('2026-03-10T09:00:00Z/x', metric('tHandle', 1, 1000))] }] }, voice, 'UTC'), []);
    assert.deepEqual(aggregateRows({}, voice, 'UTC'), []);
    assert.throws(() => aggregateRows({ results: 'x' }, voice, 'UTC'), /shape/);
  });
});

describe('Genesys agent status', () => {
  it('uses the routing status on queue and the presence off queue', () => {
    assert.deepEqual(agentState({ routingStatus: { status: 'INTERACTING', startTime: 't1' }, presence: { presenceDefinition: { systemPresence: 'On Queue' } } }), { state: 'On Queue', reason: 'INTERACTING', since: 't1' });
    assert.deepEqual(agentState({ routingStatus: { status: 'OFF_QUEUE' }, presence: { presenceDefinition: { systemPresence: 'Meal' }, modifiedDate: 't2' } }), { state: 'Meal', reason: '', since: 't2' });
    assert.equal(agentState({}), null);
  });
});

describe('Genesys requests', () => {
  const config = { region: 'eu-west-1', clientId: 'id', clientSecret: 'secret' };
  it('signs in at the region, calls the API with the token, and waits out a 429', async () => {
    const seen: string[] = []; let tries = 0, waited = 0;
    const fetchImpl: FetchFn = async (url) => { seen.push(url); if (url.includes('/oauth/')) return reply({ access_token: 'tok' }); return ++tries === 1 ? reply({}, 429) : reply({ ok: 1 }); };
    assert.deepEqual(await genesysClient('u1', config, fetchImpl, async () => { waited++; }).get('/api/v2/x'), { ok: 1 });
    assert.deepEqual(seen, ['https://login.mypurecloud.ie/oauth/token', 'https://api.mypurecloud.ie/api/v2/x', 'https://api.mypurecloud.ie/api/v2/x']);
    assert.equal(waited, 1);
  });
  it('says what is wrong in plain words', async () => {
    await assert.rejects(genesysClient('u2', config, async () => reply({ error: 'invalid_client' }, 401)).get('/x'), /did not accept the sign-in/);
    await assert.rejects(genesysClient('u3', config, async (u) => (u.includes('/oauth/') ? reply({ access_token: 't' }) : reply({}, 403))).get('/x'), /not allowed to read/);
  });
});

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const RUN = Date.now().toString(36);
const call = async (token: string | null, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};

describe('Genesys connector end to end (stand-in Genesys)', { skip: !process.env.ADMIN_PASSWORD }, () => {
  let admin = '', queueId = '', history: any, agents: any, db: typeof import('../src/db.ts'), runner: typeof import('../src/modules/integrations/runner.ts');
  const queue = `Genesys Voice ${RUN}`, email = `gen.${RUN}@example.test`;
  const quarter = Math.floor(Date.now() / 900_000) * 900_000 - 3_600_000;      // an interval an hour ago
  let status = 'OFF_QUEUE', presence = 'Break';
  const fake: FetchFn = async (url, init) => {
    if (url.includes('/oauth/')) return reply({ access_token: 'tok' });
    if (url.includes('/routing/queues')) return reply({ entities: [{ id: 'g1', name: queue }, { id: 'g9', name: 'Not Ours' }], pageCount: 1 });
    if (url.includes('/aggregates/query')) {
      const [from, to] = JSON.parse(init!.body!).interval.split('/').map(Date.parse);
      return reply({ results: quarter >= from && quarter < to ? [{ group: { queueId: 'g1', mediaType: 'voice' }, data: [{ interval: `${new Date(quarter).toISOString()}/x`, metrics: [metric('nOffered', 21), metric('tHandle', 20, 6_000_000), metric('tAbandon', 1, 100)] }] }] : [] });
    }
    return reply({ entities: [{ id: 'u1', email: email.toUpperCase(), routingStatus: { status }, presence: { presenceDefinition: { systemPresence: presence } } }, { id: 'u2', email: 'nobody@example.test' }], pageCount: 1 });
  };
  const row = async (id: string) => db.camelize<any>((await db.pool.query('SELECT * FROM wfm.integration_connectors WHERE id = $1', [id])).rows[0]);

  before(async () => {
    db = await import('../src/db.ts'); runner = await import('../src/modules/integrations/runner.ts');
    const r = await call(null, 'POST', '/auth/login', { username: 'admin', password: process.env.ADMIN_PASSWORD, tenant: process.env.TENANT || 'ACME' });
    assert.equal(r.status, 200, r.text); admin = r.json.token;
    const g = await call(admin, 'POST', '/config/groups', { name: `Gen ${RUN}`, serviceLevelGoal: 80, serviceLevelThresholdSec: 20, shrinkagePercent: 30, targetOccupancy: 88 });
    assert.equal(g.status, 201, g.text);
    const q = await call(admin, 'POST', '/config/queues', { name: queue, channel: 'VOICE', ahtDefault: 300, wfmGroupId: g.json.id });
    assert.equal(q.status, 201, q.text); queueId = q.json.id;
    const e = await call(admin, 'POST', '/workforce/employees', { employeeNumber: `G${RUN}`, firstName: 'Gen', lastName: 'Agent', email, primaryGroupId: g.json.id });
    assert.equal(e.status, 201, e.text);
    const make = async (preset: string, extra: object) => {
      const c = await call(admin, 'POST', '/integrations', { category: 'ACD', preset, name: `${preset} ${RUN}`, config: { clientId: 'i', clientSecret: 's', region: 'eu-west-1' }, ...extra });
      assert.equal(c.status, 201, c.text); return c.json;
    };
    history = await make('GENESYS_CLOUD', { scheduleMin: 15 });
    agents = await make('GENESYS_CLOUD_AGENTS', { scheduleMin: 1 });
  });
  after(async () => {
    for (const c of [history, agents]) if (c) await call(admin, 'DELETE', `/integrations/${c.id}`);
    await db?.pool.end();
  });

  it('refuses a one-minute repeat on the history connector', async () => {
    const r = await call(admin, 'PUT', `/integrations/${history.id}`, { scheduleMin: 1 });
    assert.equal(r.status, 400, r.text);
  });
  it('saves the last two days of queue totals', async () => {
    const out = await runner.runConnector(await row(history.id), 'MANUAL', { fetchImpl: fake });
    assert.equal(out.status, 'OK', out.message); assert.equal(out.rowsOk, 1);
    assert.match(out.message, /1 Genesys queue is not matched/);
    const saved = (await db.pool.query('SELECT volume, abandoned, aht_sec, extract(epoch FROM starts_at)::bigint AS at FROM wfm.interval_history WHERE queue_id = $1', [queueId])).rows;
    assert.deepEqual(saved.map((s) => [s.volume, s.abandoned, Number(s.aht_sec), Number(s.at) * 1000]), [[21, 1, 300, quarter]]);
  });
  it('stages a history load for review', async () => {
    const out = await runner.runConnector(await row(history.id), 'MANUAL', { fetchImpl: fake, backfill: true });
    assert.equal(out.status, 'OK', out.message); assert.match(out.message, /staged import/);
  });
  it('saves an agent status only when it changes', async () => {
    const states = async () => (await db.pool.query('SELECT s.state, s.reason FROM wfm.agent_state_events s JOIN wfm.employees e ON e.id = s.employee_id WHERE e.employee_number = $1 ORDER BY s.at', [`G${RUN}`])).rows.map((r) => `${r.state}|${r.reason}`);
    const run = async () => runner.runConnector(await row(agents.id), 'SCHEDULE', { fetchImpl: fake });
    assert.match((await run()).message, /1 status change saved for 1 people/);
    assert.match((await run()).message, /0 status changes/);
    status = 'IDLE'; presence = 'On Queue'; await run();
    assert.deepEqual(await states(), ['Break|', 'On Queue|IDLE']);
  });
});
