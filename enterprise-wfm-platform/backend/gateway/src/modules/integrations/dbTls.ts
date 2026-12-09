/** How a database pull encrypts its connection. Pure, so it is tested without a server. */
import net from 'node:net';
import { natsTlsOptions } from './natsTls.ts';

/**
 * `ssl: require` encrypts and checks the server's certificate against the public authorities, or against the uploaded one; the check is skipped only when someone chose that.
 * The connection is made to an already-checked address, so the name (or address) the certificate must match is given here.
 */
export function dbSsl(config: Record<string, any>, host: string) {
  if (config.ssl !== 'require') return false as const;
  return { ...natsTlsOptions(config), ...(net.isIP(host) ? { host } : { servername: host }) };
}

const CERT_ERRORS = /certificate|self[- ]signed|altnames|CERT_/i;
export const certHint = (message: string): string => (CERT_ERRORS.test(message)
  ? ' The server\'s certificate could not be verified. Upload the CA certificate that signed it in this connector\'s settings, or, on a private network only, choose not to check it.' : '');
