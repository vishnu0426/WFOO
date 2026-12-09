/**
 * Plan changes end to end: extras stay, a move that takes something away waits for the end of the term, it can be cancelled, it starts on its day,
 * and every step is in the history. Needs a running gateway on a fresh database (BASE_URL, ADMIN_PASSWORD, TENANT, TEST_DATABASE_URL, DATABASE_URL).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const BASE = process.env.BASE_URL ?? 'http://localhost:4000';
const DB_URL = process.env.TEST_DATABASE_URL;

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}

describe('licence plan changes', { skip: !DB_URL }, () => {
  let pool: pg.Pool, admin = '', provider = '';
  const licence = async () => (await call(admin, 'GET', '/license')).json;
  const offered = async (code: string) => (await call(admin, 'GET', '/license/plans')).json.plans.find((p: any) => p.code === code);
  const pending = async () => (await call(provider, 'GET', '/platform/capacity-requests')).json.find((r: any) => r.status === 'PENDING');
  const approve = async (id: string) => { const r = await call(provider, 'POST', `/platform/capacity-requests/${id}/decide`, { action: 'APPROVE' }); assert.equal(r.status, 200, r.text); return r.json; };
  const ask = async (planCode: string) => { const r = await call(admin, 'POST', '/license/plan-change', { planCode }); assert.equal(r.status, 201, r.text); return pending(); };

  before(async () => {
    pool = new pg.Pool({ connectionString: DB_URL });
    const email = `licence_${Date.now()}@platform.local`, password = `P@ssw0rd_${Date.now()}!Long`;
    await pool.query(`INSERT INTO wfm.platform_admins (email, password_hash, status) VALUES ($1, $2, 'ACTIVE')`, [email, await bcrypt.hash(password, 10)]);
    const p = await call(null, 'POST', '/platform/auth/login', { email, password });
    assert.equal(p.status, 200, p.text);
    provider = p.json.token;
    const a = await call(null, 'POST', '/auth/login', { username: 'admin', password: process.env.ADMIN_PASSWORD, tenant: process.env.TENANT ?? 'ORG' });
    assert.equal(a.status, 200, a.text);
    admin = a.json.token;
  });
  after(async () => { await pool?.end(); });

  it('keeps extras on an upgrade, schedules a downgrade, lets it be cancelled and starts it on its day', async () => {
    const start = await licence();
    const asked = await call(admin, 'POST', '/license/requests', { resourceType: 'EMPLOYEES', additionalNeeded: 25 });
    assert.equal(asked.status, 201, asked.text);
    await approve((await pending()).id);
    const key = start.license.licenseKey;
    assert.equal((await licence()).license.maxEmployees, start.license.maxEmployees + 25);

    // upgrade: at once, with the 25 extra seats on top of the new plan
    const plus = await offered('ENTERPRISE_PLUS');
    assert.match(plus.keeps, /\+25 employee seats/);
    assert.equal(plus.startsOn, null);
    let request = await ask('ENTERPRISE_PLUS');
    assert.match(request.preview.keeps, /\+25 employee seats/);
    assert.equal((await approve(request.id)).scheduledFor, null);
    let now = (await licence()).license;
    assert.equal(now.planTier, 'ENTERPRISE_PLUS');
    assert.equal(now.maxEmployees, plus.seatsMax);
    assert.equal(now.licenseKey, key);

    // downgrade: waits for the end of the term
    const pro = await offered('PROFESSIONAL');
    assert.ok(pro.startsOn);
    request = await ask('PROFESSIONAL');
    assert.ok(request.preview.startsOn);
    assert.ok((await approve(request.id)).scheduledFor);
    now = (await licence()).license;
    assert.equal(now.planTier, 'ENTERPRISE_PLUS');
    assert.equal(now.pendingPlan, 'PROFESSIONAL');
    assert.equal(now.pendingFrom, now.endDate);

    assert.equal((await call(admin, 'DELETE', '/license/scheduled-change')).status, 200);
    assert.equal((await licence()).license.pendingPlan, null);
    assert.equal((await call(admin, 'DELETE', '/license/scheduled-change')).status, 400);

    // scheduled again; its day comes
    await approve((await ask('PROFESSIONAL')).id);
    await pool.query(`UPDATE wfm.licenses SET pending_from = now() - interval '1 minute' WHERE id = $1`, [now.id]);
    const { applyDueChanges } = await import('../src/modules/platform/licenceChanges.ts');
    assert.deepEqual(await applyDueChanges(), { applied: 1, refused: 0 });
    now = (await licence()).license;
    assert.equal(now.planTier, 'PROFESSIONAL');
    assert.equal(now.pendingPlan, null);
    assert.equal(now.maxEmployees, pro.seatsMax);
    assert.equal(now.licenseKey, key);

    const history = (await call(admin, 'GET', '/license/history')).json;
    assert.deepEqual(history.map((h: any) => h.action).reverse(), ['EXTRA_ADDED', 'PLAN_CHANGED', 'CHANGE_SCHEDULED', 'CHANGE_CANCELLED', 'CHANGE_SCHEDULED', 'PLAN_CHANGED']);
    assert.ok(history.filter((h: any) => h.actorKind !== 'CUSTOMER').every((h: any) => h.actorName === ''), 'our own staff are not named to the customer');
  });
});
