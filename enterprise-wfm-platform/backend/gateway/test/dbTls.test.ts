import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certHint, dbSsl } from '../src/modules/integrations/dbTls.ts';

test('an encrypted database pull checks the certificate unless someone chose not to', () => {
  assert.equal(dbSsl({ ssl: 'off' }, 'db.example.com'), false);
  assert.deepEqual(dbSsl({ ssl: 'require' }, 'db.example.com'), { rejectUnauthorized: true, servername: 'db.example.com' });
  assert.deepEqual(dbSsl({ ssl: 'require' }, '10.0.0.5'), { rejectUnauthorized: true, host: '10.0.0.5' });
  assert.deepEqual(dbSsl({ ssl: 'require', tlsCaCert: 'PEM' }, 'db'), { rejectUnauthorized: true, ca: 'PEM', servername: 'db' });
  assert.equal((dbSsl({ ssl: 'require', tlsRejectUnauthorized: 'false' }, 'db') as any).rejectUnauthorized, false);
  assert.match(certHint('self-signed certificate in certificate chain'), /Upload the CA certificate/);
  assert.equal(certHint('password authentication failed'), '');
});
