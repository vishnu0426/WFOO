/**
 * Two-step sign-in with a code by email, a code by SMS and a passkey, plus the wrong-code lock. The test runs its own mail server and SMS gateway to catch the
 * messages, and a software passkey that signs the way a browser's does. Needs a throwaway database, and the gateway started with
 *   OUTBOUND_ALLOW=127.0.0.1 MFA_RESEND_SEC=1 PUBLIC_URL=http://localhost:3000
 *   BASE_URL=http://localhost:4012 ADMIN_PASSWORD=... TENANT=ORG TEST_DATABASE_URL=postgres://... [TEST_REDIS_URL=redis://...] npx tsx --test test/mfaMethods.test.ts
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import pg from 'pg';
import { Redis } from 'ioredis';
import { totpAt } from '../src/modules/platform/mfa.ts';

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const TENANT = process.env.TENANT || 'ORG';
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const DB = process.env.TEST_DATABASE_URL || '';
const SITE = process.env.PUBLIC_URL || 'http://localhost:3000';
const RUN = Date.now().toString(36);
const PW = 'Passw0rd!Passw0rd';

async function call(token: string | null, method: string, path: string, body?: unknown, origin?: string) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, code: json?.error?.code as string | undefined, message: json?.error?.message as string | undefined };
}
const ok = async (token: string | null, method: string, path: string, body?: unknown, origin?: string) => {
  const r = await call(token, method, path, body, origin);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${r.text}`);
  return r.json;
};
const login = (username: string, origin?: string, password = PW) => call(null, 'POST', '/auth/login', { username, password, tenant: TENANT, mfaCapable: true }, origin);

// ---- stand-ins for the mail server and the SMS gateway
const mails: { to: string; body: string }[] = [];
const texts: { to: string; message: string }[] = [];
const smtp = net.createServer((s) => {
  let data = false, buf = '', to = '';
  s.write('220 test\r\n');
  s.on('error', () => {});
  s.on('data', (chunk) => {
    buf += chunk.toString();
    let i: number;
    while ((i = buf.indexOf(data ? '\r\n.\r\n' : '\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + (data ? 5 : 2));
      if (data) { mails.push({ to, body: line }); data = false; s.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
      else { const m = /^RCPT TO:<(.*)>/i.exec(line); if (m) to = m[1]; s.write('250 ok\r\n'); }
    }
  });
});
const sms = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { texts.push(JSON.parse(b)); res.end('{}'); }); });
const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)));
const codeIn = (s: string) => { const m = /(\d{6}) is your/.exec(s); assert.ok(m, `no code in: ${s.slice(-200)}`); return m[1]; };
const mailCode = (to: string) => codeIn([...mails].reverse().find((m) => m.to === to)!.body);
const textCode = (to: string) => codeIn([...texts].reverse().find((m) => m.to === to)!.message);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wrong = (right: string) => (right === '000000' ? '000001' : '000000');

// ---- a passkey made in software: an ES256 key, "none" attestation, and signatures with user verification
function authenticator() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = crypto.randomBytes(16);
  let counter = 0;
  const sha = (b: crypto.BinaryLike) => crypto.createHash('sha256').update(b).digest();
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const str = (s: string) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);
  const client = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const base = { id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {} };
  return {
    create(options: any, origin: string) {
      const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(jwk.x!, 'base64url'), Buffer.from([0x22, 0x58, 0x20]), Buffer.from(jwk.y!, 'base64url')]);
      const authData = Buffer.concat([sha(options.rp.id), Buffer.from([0x45]), u32(counter), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      const attestationObject = Buffer.concat([Buffer.from([0xa3]), str('fmt'), str('none'), str('attStmt'), Buffer.from([0xa0]), str('authData'), Buffer.from([0x58, authData.length]), authData]);
      return { ...base, response: { clientDataJSON: client('webauthn.create', options.challenge, origin).toString('base64url'), attestationObject: attestationObject.toString('base64url'), transports: ['internal'] } };
    },
    sign(options: any, origin: string) {
      const authData = Buffer.concat([sha(options.rpId), Buffer.from([0x05]), u32(++counter)]);
      const clientData = client('webauthn.get', options.challenge, origin);
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha(clientData)]), privateKey);
      return { ...base, response: { clientDataJSON: clientData.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') } };
    },
  };
}

let admin = '';
let db: pg.Client;
const person = async (name: string, extra: Record<string, unknown> = {}) => {
  const username = `${name}${RUN}`, email = `${username}@mail.test`;
  const u = await ok(admin, 'POST', '/users', { username, displayName: username, email, role: 'ANALYST', password: PW, ...extra });
  await db.query('UPDATE wfm.users SET must_change_password = false WHERE id = $1', [u.id]);
  const r = await login(username); assert.equal(r.status, 200, r.text);
  return { id: u.id as string, username, email, token: r.json.token as string };
};

describe('two-step sign-in: email, SMS, passkeys and the wrong-code lock', () => {
  before(async () => {
    assert.ok(PASSWORD && DB, 'set ADMIN_PASSWORD and TEST_DATABASE_URL');
    db = new pg.Client({ connectionString: DB }); await db.connect(); await db.query('SET search_path TO wfm, public');
    admin = (await ok(null, 'POST', '/auth/login', { username: 'admin', password: PASSWORD, tenant: TENANT })).token;
  });
  after(async () => { smtp.close(); sms.close(); await db.end(); });

  it('email needs the platform mail server and SMS the organisation gateway; an organisation mail server does not count', async () => {
    const p = await person('early');
    const s = await ok(p.token, 'GET', '/auth/mfa/status');
    assert.equal(s.canAdd.email, 'channel-off');
    assert.equal(s.canAdd.sms, 'channel-off');
    assert.equal((await call(p.token, 'POST', '/auth/mfa/code/start', { method: 'email' })).code, 'CODE_NOT_SENT');
    const smtpPort = await listen(smtp), smsPort = await listen(sms);
    // the organisation's own mail server is set up (pointing nowhere): sign-in codes must not use it
    await ok(admin, 'PUT', '/channels/settings', {
      email: { enabled: true, provider: 'SMTP', from: 'org@mail.test', values: { host: '127.0.0.1', port: '1', security: 'NONE' } },
      sms: { enabled: true, provider: 'HTTP', values: { url: `http://127.0.0.1:${smsPort}/send`, method: 'POST', contentType: 'JSON', body: 'to = {{to}}\nmessage = {{message}}' } },
    });
    assert.equal((await ok(p.token, 'GET', '/auth/mfa/status')).canAdd.email, 'channel-off');
    // the Super Admin's mail server
    await db.query(`INSERT INTO platform_settings (key, value, updated_by) VALUES ('email', $1::jsonb, 'test') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ enabled: true, provider: 'SMTP', from: 'platform@mail.test', values: { host: '127.0.0.1', port: String(smtpPort), security: 'NONE' } })]);
    assert.ok((await ok(p.token, 'GET', '/auth/mfa/status')).canAdd.email.includes('@'));
  });

  it('a code by email: set it up, sign in with it, and it works only once', async () => {
    const p = await person('mail');
    const started = await ok(p.token, 'POST', '/auth/mfa/code/start', { method: 'email' });
    assert.equal(started.sent, true);
    assert.ok(!started.to.includes(p.username), 'the address is masked');
    const code = mailCode(p.email);
    assert.equal((await call(p.token, 'POST', '/auth/mfa/code/confirm', { method: 'email', code: wrong(code) })).status, 400);
    const on = await ok(p.token, 'POST', '/auth/mfa/code/confirm', { method: 'email', code });
    assert.equal(on.recoveryCodes.length, 10);

    const before = mails.length;
    const step = (await login(p.username)).json;
    assert.equal(step.mfaRequired, true);
    assert.deepEqual(step.methods, ['email']);
    assert.equal(step.sent, 'email', 'the only way is a code, so it is sent at once');
    assert.equal(mails.length, before + 1);
    assert.match(mails[mails.length - 1].body, /From: platform@mail\.test/);
    const c2 = mailCode(p.email);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: wrong(c2) })).status, 401);
    const done = await ok(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: c2 });
    assert.ok(done.token);
    assert.equal(done.mfa.enabled, true);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: c2 })).status, 401, 'a used code is dead');
    assert.ok((await ok(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: on.recoveryCodes[0] })).token, 'a recovery code works too');
  });

  it('a code by SMS goes to the number on the employee record', async () => {
    const p = await person('text');
    assert.equal((await ok(p.token, 'GET', '/auth/mfa/status')).canAdd.sms, 'no-number');
    const ws = (await db.query('SELECT default_workspace_id AS w, tenant_id AS t FROM wfm.users WHERE id = $1', [p.id])).rows[0];
    const emp = (await db.query(`INSERT INTO wfm.employees (tenant_id, workspace_id, employee_number, first_name, last_name, phone) VALUES ($1, $2, $3, 'Text', 'Person', '+91 98400-12345') RETURNING id`, [ws.t, ws.w, `MFA-${RUN}`])).rows[0];
    await db.query('UPDATE wfm.users SET employee_id = $2 WHERE id = $1', [p.id, emp.id]);

    await ok(p.token, 'POST', '/auth/mfa/code/start', { method: 'sms' });
    await ok(p.token, 'POST', '/auth/mfa/code/confirm', { method: 'sms', code: textCode('+919840012345') });
    const s = await ok(p.token, 'GET', '/auth/mfa/status');
    assert.ok(s.sms.endsWith('345') && s.sms.includes('•'));

    // a second way needs the password
    assert.equal((await call(p.token, 'POST', '/auth/mfa/code/start', { method: 'email' })).status, 400);
    await ok(p.token, 'POST', '/auth/mfa/code/start', { method: 'email', password: PW });
    assert.deepEqual((await ok(p.token, 'POST', '/auth/mfa/code/confirm', { method: 'email', code: mailCode(p.email) })).recoveryCodes, [], 'recovery codes are made once');

    await wait(1100);
    const step = (await login(p.username)).json;
    assert.deepEqual(step.methods, ['email', 'sms']);
    await ok(null, 'POST', '/auth/login/mfa/send', { mfaToken: step.mfaToken, method: 'sms' });
    assert.ok((await ok(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: textCode('+919840012345') })).token);

    // take one away, but not the last one
    await ok(p.token, 'POST', '/auth/mfa/remove', { method: 'email', password: PW });
    const last = await call(p.token, 'POST', '/auth/mfa/remove', { method: 'sms', password: PW });
    assert.equal(last.status, 400, last.text);
    await wait(1100);
    await ok(p.token, 'POST', '/auth/mfa/send', { method: 'sms' });
    await ok(p.token, 'POST', '/auth/mfa/disable', { password: PW, code: textCode('+919840012345') });
    assert.ok((await login(p.username)).json.token, 'off again: the password alone signs in');
  });

  it('a passkey: set it up, sign in with it, and nothing else passes for it', async () => {
    const p = await person('key');
    const key = authenticator();
    assert.equal((await call(p.token, 'POST', '/auth/mfa/passkey/options', {}, 'http://evil.example')).status, 400, 'an unknown address');
    assert.equal((await call(p.token, 'POST', '/auth/mfa/passkey/options', {})).status, 400, 'no browser');
    const options = await ok(p.token, 'POST', '/auth/mfa/passkey/options', {}, SITE);
    const on = await ok(p.token, 'POST', '/auth/mfa/passkey', { name: 'Test key', response: key.create(options, SITE) }, SITE);
    assert.equal(on.recoveryCodes.length, 10);
    assert.equal((await call(p.token, 'POST', '/auth/mfa/passkey', { name: 'Again', response: key.create(options, SITE) }, SITE)).status, 400, 'the challenge is used up');
    assert.equal((await ok(p.token, 'GET', '/auth/mfa/status')).passkeys[0].name, 'Test key');

    const step = (await login(p.username, SITE)).json;
    assert.deepEqual(step.methods, ['passkey']);
    assert.deepEqual((await login(p.username)).json.methods, [], 'an app with no browser is not offered it');

    const o1 = await ok(null, 'POST', '/auth/login/mfa/passkey', { mfaToken: step.mfaToken }, SITE);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, passkey: key.sign(o1, 'http://evil.example') }, SITE)).status, 401, 'signed on another site');
    const o2 = await ok(null, 'POST', '/auth/login/mfa/passkey', { mfaToken: step.mfaToken }, SITE);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, passkey: authenticator().sign(o2, SITE) }, SITE)).status, 401, 'another key');
    const o3 = await ok(null, 'POST', '/auth/login/mfa/passkey', { mfaToken: step.mfaToken }, SITE);
    const answer = key.sign(o3, SITE);
    assert.ok((await ok(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, passkey: answer }, SITE)).token);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, passkey: answer }, SITE)).status, 401, 'a replayed answer');

    // an administrator clears a lost device
    await ok(admin, 'POST', `/users/${p.id}/mfa/reset`, { reason: 'lost laptop' });
    assert.ok((await login(p.username, SITE)).json.token);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM wfm.user_passkeys WHERE user_id = $1', [p.id])).rows[0].n, 0);
  });

  it('five wrong codes lock the account for ten minutes, and the count is in Redis', async (t) => {
    const p = await person('lock');
    const { secret } = await ok(p.token, 'POST', '/auth/mfa/setup', {});
    await ok(p.token, 'POST', '/auth/mfa/enable', { code: totpAt(secret, Date.now()) });
    const step = (await login(p.username)).json;
    assert.deepEqual(step.methods, ['app']);
    const tries = await Promise.all(Array.from({ length: 12 }, () => call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: wrong(totpAt(secret, Date.now())) })));
    assert.equal(tries.filter((r) => r.status === 401).length, 5, 'sent all at once, still only five are checked');
    assert.equal(tries.filter((r) => r.status === 429).length, 7);
    assert.equal((await call(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: totpAt(secret, Date.now()) })).status, 429, 'the right code is refused while locked');
    if (!process.env.TEST_REDIS_URL) { t.diagnostic('no TEST_REDIS_URL: the count was not looked up in Redis'); return; }
    const redis = new Redis(process.env.TEST_REDIS_URL);
    try {
      assert.ok(Number(await redis.get(`wfm:mfa:try:${p.id}`)) >= 5);
      const left = await redis.ttl(`wfm:mfa:try:${p.id}`);
      assert.ok(left > 500 && left <= 600, `time left ${left}`);
      await redis.del(`wfm:mfa:try:${p.id}`);
      assert.ok((await ok(null, 'POST', '/auth/login/mfa', { mfaToken: step.mfaToken, code: totpAt(secret, Date.now()) })).token, 'unlocked once the count is gone');
    } finally { redis.disconnect(); }
  });

  it('a required organisation accepts any of the methods', async () => {
    const me = await person('boss', { role: 'WFM_ADMIN' });
    await ok(me.token, 'POST', '/auth/mfa/code/start', { method: 'email' });
    await ok(me.token, 'POST', '/auth/mfa/code/confirm', { method: 'email', code: mailCode(me.email) });
    const later = await person('later');
    await ok(me.token, 'PUT', '/auth/mfa/require', { required: true, reason: 'test of the requirement' });
    try {
      await wait(5500);                                         // the signed-in state is remembered for 5 seconds
      assert.equal((await call(later.token, 'GET', '/users')).code, 'MFA_SETUP_REQUIRED');
      await ok(later.token, 'POST', '/auth/mfa/code/start', { method: 'email' });
      await ok(later.token, 'POST', '/auth/mfa/code/confirm', { method: 'email', code: mailCode(later.email) });
      assert.notEqual((await call(later.token, 'GET', '/users')).code, 'MFA_SETUP_REQUIRED');
      assert.equal((await call(later.token, 'POST', '/auth/mfa/disable', { password: PW })).status, 400);
    } finally { await db.query('UPDATE wfm.tenants SET require_mfa = false'); }
  });
});
