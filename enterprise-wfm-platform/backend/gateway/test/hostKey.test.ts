import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fingerprintHex } from '../src/modules/integrations/hostKey.ts';

test('a fingerprint as ssh-keygen prints it matches the digest of the key', () => {
  const d = createHash('sha256').update('a host key').digest();
  assert.equal(fingerprintHex(`SHA256:${d.toString('base64').replace(/=$/, '')}`), d.toString('hex'));
  assert.equal(fingerprintHex(d.toString('hex').toUpperCase()), d.toString('hex'));
  assert.equal(fingerprintHex(''), null);
  assert.throws(() => fingerprintHex('MD5:aa:bb'), /SHA256/);
});
