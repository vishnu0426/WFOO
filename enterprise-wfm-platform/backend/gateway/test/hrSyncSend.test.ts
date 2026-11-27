/** The HR message actually goes over HTTP with the bearer token, and a refusal or a dead address is reported as a failure (needs no database). */
process.env.OUTBOUND_ALLOW = '127.0.0.1';
process.env.DATABASE_URL ??= 'postgres://x:x@localhost/x';
process.env.JWT_SECRET ??= '0123456789abcdef0123456789';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

async function server(status: number) {
  const seen: { auth?: string; body?: any }[] = [];
  const s = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { seen.push({ auth: req.headers.authorization, body: JSON.parse(b || '{}') }); res.statusCode = status; res.end('{}'); });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as any).port}/hook`, seen, close: () => s.close() };
}

test('a 2xx answer is delivered with the bearer token and the JSON message', async () => {
  const { encrypt } = await import('../src/secrets.ts');
  const { sendHr } = await import('../src/modules/hrSend.ts');
  const srv = await server(200);
  const r = await sendHr({ url: srv.url, token: encrypt('s3cret') }, { event: 'absence.recorded', employeeId: 'HR-001', leaveCode: 'SL' });
  srv.close();
  assert.equal(r.ok, true); assert.equal(r.status, 200);
  assert.equal(srv.seen[0].auth, 'Bearer s3cret'); assert.equal(srv.seen[0].body.leaveCode, 'SL');
});
test('a 500 answer is a failure with the status in the message', async () => {
  const { encrypt } = await import('../src/secrets.ts');
  const { sendHr } = await import('../src/modules/hrSend.ts');
  const srv = await server(500);
  const r = await sendHr({ url: srv.url, token: encrypt('t') }, {});
  srv.close();
  assert.equal(r.ok, false); assert.match(r.error!, /500/);
});
test('an address that does not answer is a failure, not a crash', async () => {
  const { sendHr } = await import('../src/modules/hrSend.ts');
  const r = await sendHr({ url: 'http://127.0.0.1:9/hook', token: '' }, {});
  assert.equal(r.ok, false); assert.ok(r.error);
});
