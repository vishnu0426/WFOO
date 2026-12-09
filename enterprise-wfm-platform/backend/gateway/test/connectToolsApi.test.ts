/**
 * Reports › Connect tools, through the API: a key made with the card's defaults works, cannot read people, expires, and stops when revoked.
 *   BASE_URL=http://localhost:4012 ADMIN_PASSWORD=... TENANT=ORG npx tsx --test-force-exit --test test/connectToolsApi.test.ts
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL || 'http://localhost:4000', TENANT = process.env.TENANT || 'ORG', PASSWORD = process.env.ADMIN_PASSWORD || '';
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}

describe('connect tools', { skip: !PASSWORD }, () => {
  let token = '';
  before(async () => { token = (await call(null, 'POST', '/auth/login', { username: 'admin', password: PASSWORD, tenant: TENANT })).json.token; });

  it('a key made with the card\'s defaults works, reads no people, and stops when revoked', async () => {
    const made = await call(token, 'POST', '/developer/keys', { name: `Card ${Date.now().toString(36)}`, scopes: ['schedule:read', 'intraday:read'], expiresInDays: 90 });
    assert.equal(made.status, 201, made.text);
    const ping = await call(made.json.key, 'GET', '/export/ping');
    assert.equal(ping.status, 200, ping.text);
    assert.ok(!ping.json.datasets.includes('employees'), `people are not readable: ${ping.json.datasets}`);
    const mine = (await call(token, 'GET', '/developer/keys')).json.find((k: any) => made.json.key.startsWith(k.prefix.replace('_…', '')));
    assert.ok(mine?.expiresAt, 'it expires');
    assert.equal((await call(token, 'DELETE', `/developer/keys/${mine.id}`)).status < 300, true);
    assert.equal((await call(made.json.key, 'GET', '/export/ping')).status, 401);
  });
});
