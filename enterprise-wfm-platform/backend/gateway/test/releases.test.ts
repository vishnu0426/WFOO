/**
 * Release notes: written and published by a Super Admin, seen in the app, emailed to organisation administrators (caught by the test's own mail server),
 * downloaded as a PDF from the signed link, and switched off from the unsubscribe link. Needs a throwaway database; PUBLIC_URL on the gateway sets the links.
 *   BASE_URL=http://localhost:4012 ADMIN_PASSWORD=... TENANT=ORG TEST_DATABASE_URL=postgres://... npx tsx --test test/releases.test.ts
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const TENANT = process.env.TENANT || 'ORG';
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const DB = process.env.TEST_DATABASE_URL || '';
const RUN = Date.now().toString(36);
const PW = 'Passw0rd!Passw0rd';

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bytes = Buffer.from(await r.arrayBuffer());
  let json: any = null; try { json = JSON.parse(bytes.toString()); } catch { /* not json */ }
  return { status: r.status, json, bytes, text: bytes.toString(), type: r.headers.get('content-type') ?? '' };
}
const ok = async (token: string | null, method: string, path: string, body?: unknown) => {
  const r = await call(token, method, path, body);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${r.text.slice(0, 300)}`);
  return r.json;
};

const mails: { to: string; raw: string }[] = [];
const smtp = net.createServer((s) => {
  let data = false, buf = '', to = '';
  s.write('220 test\r\n');
  s.on('error', () => {});
  s.on('data', (chunk) => {
    buf += chunk.toString();
    let i: number;
    while ((i = buf.indexOf(data ? '\r\n.\r\n' : '\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + (data ? 5 : 2));
      if (data) { mails.push({ to, raw: line }); data = false; s.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
      else { const m = /^RCPT TO:<(.*)>/i.exec(line); if (m) to = m[1]; s.write('250 ok\r\n'); }
    }
  });
});
/** The readable part of a message: soft line breaks joined and =XX bytes decoded. */
const decoded = (raw: string) => Buffer.from(raw.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
const linkIn = (raw: string, part: string) => { const m = new RegExp(`https?://[^\\s"<>]*${part}[^\\s"<>]*`).exec(decoded(raw)); assert.ok(m, `no ${part} link`); return new URL(m[0].replace(/&amp;/g, '&')); };
const apiPath = (u: URL) => (u.pathname + u.search).replace('/api/v1', '');
const waitFor = async (cond: () => boolean | Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail('timed out'); };

// a 1x1 PNG
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpMIQAAAABJRU5ErkJggg==';

let db: pg.Client;
let admin = '', platform = '';
const email = `owner${RUN}@mail.test`, quiet = `quiet${RUN}@mail.test`, plannerMail = `planner${RUN}@mail.test`;
let ownerToken = '', quietToken = '', releaseId = '';
const draft = {
  version: '2026.12', title: 'Two-step sign-in and more', summary: 'New ways to protect accounts.', checks: [{ text: 'Email codes now come from our mail server.', screen: 'administration/users' }],
  items: [
    { kind: 'FIXED', title: 'Date box on Intraday', body: 'It now shows today.', screen: 'intraday/live-coverage' },
    { kind: 'NEW', title: 'Passkeys <and> codes', body: 'Sign in with a passkey, email or SMS.', screen: 'administration/users' },
  ],
};

describe('release notes', () => {
  before(async () => {
    assert.ok(PASSWORD && DB, 'set ADMIN_PASSWORD and TEST_DATABASE_URL');
    db = new pg.Client({ connectionString: DB }); await db.connect(); await db.query('SET search_path TO wfm, public');
    admin = (await ok(null, 'POST', '/auth/login', { username: 'admin', password: PASSWORD, tenant: TENANT })).token;
    const person = async (username: string, mail: string, role: string) => {
      const u = await ok(admin, 'POST', '/users', { username, displayName: username, email: mail, role, password: PW });
      await db.query('UPDATE users SET must_change_password = false WHERE id = $1', [u.id]);
      return (await ok(null, 'POST', '/auth/login', { username, password: PW, tenant: TENANT })).token as string;
    };
    ownerToken = await person(`owner${RUN}`, email, 'WFM_ADMIN');
    quietToken = await person(`quiet${RUN}`, quiet, 'WFM_ADMIN');
    await person(`planner${RUN}`, plannerMail, 'ANALYST');
    await db.query(`INSERT INTO platform_admins (email, password_hash, status) VALUES ($1, $2, 'ACTIVE')`, [`sa${RUN}@mail.test`, await bcrypt.hash(PW, 6)]);
    platform = (await ok(null, 'POST', '/platform/auth/login', { email: `sa${RUN}@mail.test`, password: PW })).token;
    const port = await new Promise<number>((r) => smtp.listen(0, '127.0.0.1', () => r((smtp.address() as net.AddressInfo).port)));
    await ok(platform, 'PUT', '/platform/settings/email', { enabled: true, provider: 'SMTP', from: 'releases@mail.test', values: { host: '127.0.0.1', port: String(port), security: 'NONE' } });
  });
  after(async () => { smtp.close(); await db.end(); });

  it('a draft is invisible in the app and cannot be emailed', async () => {
    assert.equal((await call(admin, 'POST', '/platform/releases', draft)).status, 401, 'an organisation administrator cannot write releases');
    releaseId = (await ok(platform, 'POST', '/platform/releases', draft)).id;
    assert.deepEqual((await ok(ownerToken, 'GET', '/releases')).releases, []);
    assert.equal((await call(platform, 'POST', `/platform/releases/${releaseId}/send`, {})).status, 400);
    assert.equal((await call(platform, 'POST', '/platform/releases', { ...draft, items: [{ kind: 'NEW', title: 'x y', screen: '"><script>' }] })).status, 400);
  });

  it('the company logo and a PDF', async () => {
    assert.equal((await call(platform, 'PUT', '/platform/releases/branding', { companyName: 'Acme Software', logo: 'data:text/html;base64,AAAA' })).status, 400);
    await ok(platform, 'PUT', '/platform/releases/branding', { companyName: 'Acme Software', logo: LOGO });
    const seen = await ok(platform, 'POST', '/platform/releases/preview', { id: releaseId, release: draft });
    assert.equal(Buffer.from(seen.pdf, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.match(seen.html, /Acme Software/);
    assert.equal((await call(null, 'GET', '/public/releases/logo')).type, 'image/png');
  });

  it('a preview and a test email use what is typed and save nothing', async () => {
    const typed = { ...draft, title: 'Not saved yet', items: [...draft.items, { kind: 'NEW', title: '', body: 'half written', screen: '' }] };
    const seen = await ok(platform, 'POST', '/platform/releases/preview', { id: releaseId, release: typed });
    assert.match(seen.html, /Not saved yet/);
    assert.ok(!seen.html.includes('half written'), 'a change with no title is left out');
    assert.match((await ok(platform, 'POST', '/platform/releases/preview', { release: { items: [] } })).subject, /Untitled release/);
    mails.length = 0;
    assert.equal((await ok(platform, 'POST', '/platform/releases/preview/test', { id: releaseId, release: typed, to: `me${RUN}@mail.test` })).ok, true);
    await waitFor(() => mails.length === 1);
    assert.ok(!/Content-Disposition: attachment/i.test(mails[0].raw), 'the same email people get: no attachment');
    assert.match(seen.subject, /1 thing to check/);
    assert.match(decoded(mails[0].raw), /Not saved yet/);
    const list = await ok(platform, 'GET', '/platform/releases');
    const byHand = list.releases.filter((r: any) => !r.automatic);   // the release that ships with the code is listed too
    assert.equal(byHand.length, 1);
    assert.equal(byHand[0].title, draft.title, 'nothing was saved');
    assert.equal((await call(admin, 'POST', '/platform/releases/preview', { release: draft })).status, 401);
  });

  it('once published it shows in the app, and what a person has seen is remembered', async () => {
    await ok(platform, 'POST', `/platform/releases/${releaseId}/publish`, {});
    const mine = await ok(ownerToken, 'GET', '/releases');
    assert.equal(mine.releases[0].id, releaseId);
    assert.deepEqual(mine.seen, []);
    assert.deepEqual(mine.email, { off: false });
    const key = `s:${releaseId}:administration/users`;
    await ok(ownerToken, 'POST', '/releases/seen', { keys: [`r:${releaseId}`, key] });
    await ok(ownerToken, 'POST', '/releases/seen', { keys: [key] });
    assert.deepEqual((await ok(ownerToken, 'GET', '/releases')).seen.sort(), [`r:${releaseId}`, key].sort());
    assert.deepEqual((await ok(quietToken, 'GET', '/releases')).seen, [], 'seen is per person');
    assert.equal((await call(ownerToken, 'POST', '/releases/seen', { keys: ['nonsense'] })).status, 400);
  });

  it('is emailed once to administrators who want it, as a short summary with no PDF', async () => {
    await ok(quietToken, 'PUT', '/releases/email', { off: true });
    // the list shown before sending: who gets it, and who does not and why
    const list = () => ok(platform, 'GET', `/platform/releases/recipients?releaseId=${releaseId}`);
    const before = await list();
    assert.equal(before.send.find((p: any) => p.email === email).state, 'NEW');
    assert.equal(before.leftOut.find((p: any) => p.email === quiet).reason, 'SWITCHED_OFF');
    assert.ok(!JSON.stringify(before).includes(plannerMail), 'only administrators are listed');
    assert.ok(before.leftOut.some((p: any) => p.reason === 'NO_EMAIL'), 'the first administrator has no address');
    assert.ok((await ok(platform, 'GET', '/platform/releases/recipients?serviceNotice=true')).send.some((p: any) => p.email === quiet));
    assert.equal((await call(admin, 'GET', '/platform/releases/recipients')).status, 401);
    const queued = (await ok(platform, 'POST', `/platform/releases/${releaseId}/send`, {})).queued;
    assert.ok(queued >= 1);
    await waitFor(() => mails.some((m) => m.to === email));
    await waitFor(async () => (await db.query(`SELECT count(*)::int n FROM release_emails WHERE status = 'PENDING'`)).rows[0].n === 0);
    const to = mails.map((m) => m.to);
    assert.ok(!to.includes(quiet), 'opted out');
    assert.equal((await list()).send.find((p: any) => p.email === email).state, 'SENT');
    const logged = (await ok(platform, 'GET', `/platform/email-log?search=${encodeURIComponent(email)}&kind=RELEASE_NOTES`)).items;
    assert.equal(logged.length, 1);
    assert.equal(logged[0].ok, true);
    assert.ok(!to.includes(plannerMail), 'not an administrator');
    const mine = mails.find((m) => m.to === email)!;
    assert.match(mine.raw, /text\/html/);
    assert.ok(!/Content-Disposition: attachment/i.test(mine.raw), 'linked, not attached');
    assert.match(decoded(mine.raw), /Passkeys &lt;and&gt; codes/, 'text is escaped in the HTML');
    assert.equal((await ok(platform, 'POST', `/platform/releases/${releaseId}/send`, {})).queued, 0, 'nobody gets it twice');

    assert.ok(!decoded(mine.raw).includes('/pdf'), 'the PDF is a download in the app, not part of the email');
    assert.match(decoded(mine.raw), /\?news=1/);
    const inApp = (await ok(ownerToken, 'GET', '/releases')).releases.find((r: any) => r.id === releaseId);
    const pdf = await call(null, 'GET', apiPath(new URL(inApp.pdfUrl, BASE)));
    assert.equal(pdf.status, 200);
    assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await call(null, 'GET', `/public/releases/${releaseId}/pdf?t=wrong`)).status, 400);
  });

  it('the unsubscribe link asks first, then stops the emails, and cannot be used to sign in', async () => {
    const link = linkIn(mails.find((m) => m.to === email)!.raw, '/unsubscribe');
    const token = link.searchParams.get('t')!;
    assert.equal((await call(token, 'GET', '/releases')).status, 401, 'the link token is not a session');
    assert.equal((await call(null, 'GET', apiPath(link))).status, 200);
    assert.equal((await ok(ownerToken, 'GET', '/releases')).email.off, false, 'opening the page changes nothing');
    const done = await fetch(`${BASE}/api/v1${apiPath(link)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
    assert.equal(done.status, 200);
    assert.equal((await ok(ownerToken, 'GET', '/releases')).email.off, true);
  });

  it('a service notice reaches administrators who opted out', async () => {
    const notice = (await ok(platform, 'POST', '/platform/releases', { ...draft, version: '2026.12.1', title: 'Planned downtime', serviceNotice: true })).id;
    await ok(platform, 'POST', `/platform/releases/${notice}/publish`, {});
    mails.length = 0;
    await ok(platform, 'POST', `/platform/releases/${notice}/send`, {});
    await waitFor(() => mails.some((m) => m.to === quiet) && mails.some((m) => m.to === email));
    assert.ok(!decoded(mails.find((m) => m.to === quiet)!.raw).includes('/unsubscribe'), 'no unsubscribe on a service notice');
    await ok(platform, 'POST', `/platform/releases/${notice}/unpublish`, {});
    await ok(platform, 'DELETE', `/platform/releases/${notice}`);
    assert.equal((await ok(ownerToken, 'GET', '/releases')).releases.length, 1);
  });
});
