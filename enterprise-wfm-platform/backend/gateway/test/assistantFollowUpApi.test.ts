/**
 * Quick answers follow-ups through the API: "and next week?" keeps the topic of the answer before it, a figure that is not worked out by date says so, and a bad `previous` is refused.
 *   BASE_URL=http://localhost:4012 ADMIN_PASSWORD=... TENANT=ORG npx tsx --test-force-exit --test test/assistantFollowUpApi.test.ts
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL || 'http://localhost:4000', TENANT = process.env.TENANT || 'ORG', PASSWORD = process.env.ADMIN_PASSWORD || '';
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}

describe('quick answers follow-ups', { skip: !PASSWORD }, () => {
  let token = '', groupId = '';
  const ask = (question: string, previous?: unknown) => call(token, 'POST', '/assistant/ask', { groupId, question, previous });
  before(async () => {
    token = (await call(null, 'POST', '/auth/login', { username: 'admin', password: PASSWORD, tenant: TENANT })).json.token;
    groupId = (await call(token, 'POST', '/config/groups', { name: `Chat ${Date.now().toString(36)}` })).json.id;
  });

  it('"and next week?" asks the same thing about next week', async () => {
    const first = (await ask('Who is off tomorrow?', null)).json;
    assert.equal(first.intent, 'WHO_OFF'); assert.equal(first.when.label, 'tomorrow');
    const next = (await ask('and next week?', { intent: first.intent, when: first.when })).json;
    assert.equal(next.intent, 'WHO_OFF');
    assert.match(next.understood, /Who is off, next week/);
    assert.match(next.answer, /next week/);
  });
  it('without something to follow, the same words are not guessed at', async () => {
    assert.equal((await ask('and next week?')).json.intent, 'HELP');
  });
  it('a figure that is not by date says so instead of repeating itself', async () => {
    const r = (await ask('and next week?', { intent: 'ACCURACY', when: null })).json;
    assert.match(r.answer, /not broken down by date/);
  });
  it('refuses a previous it cannot trust', async () => {
    for (const previous of [{ intent: 'DROP', when: null }, { intent: 'WHO_OFF', when: { from: 'x', to: 'y', label: 'z' } }, { intent: 'WHO_OFF', when: { from: '2026-12-10', to: '2026-12-01', label: 'back to front' } }])
      assert.equal((await ask('and next week?', previous)).status, 400, JSON.stringify(previous));
  });
});
