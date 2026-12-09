/**
 * Passkeys (WebAuthn, through the MIT-licensed @simplewebauthn/server). A passkey belongs to one web address: it only works on the host name it was made on, and
 * browsers only offer it over https (or on localhost). A bare IP address cannot have passkeys at all.
 */
import { isIP } from 'node:net';
import type { Request } from 'express';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { config } from '../config.ts';
import { withTenant } from '../db.ts';
import { bad } from '../http.ts';
import { kvDel, kvGet, kvSet } from './mfaStore.ts';

export interface Site { origin: string; rpId: string }

const originOf = (u?: string): string | null => { try { return u ? new URL(u).origin : null; } catch { return null; } };

/** The web addresses this installation is served from: only these may make or use a passkey. */
function trusted(origin: string): boolean {
  const list = [...config.corsOrigin, process.env.PUBLIC_URL, process.env.PORTAL_URL, process.env.APP_URL].map(originOf);
  if (list.includes(origin)) return true;
  const template = process.env.PORTAL_URL_TEMPLATE;
  if (!template?.includes('{org}')) return false;
  const [head, tail] = (originOf(template.replace('{org}', 'orgslot')) ?? '').split('orgslot');
  return !!head && origin.startsWith(head) && origin.endsWith(tail) && /^[a-z0-9-]+$/i.test(origin.slice(head.length, origin.length - tail.length));
}

/** The address the browser says it is on, when passkeys can work there; null otherwise (no browser, an unknown address, plain http, or an IP address). */
export function siteOf(req: Request): Site | null {
  const origin = originOf(String(req.headers.origin ?? ''));
  if (!origin || !trusted(origin)) return null;
  const { hostname, protocol } = new URL(origin);
  if (isIP(hostname.replace(/^\[|\]$/g, ''))) return null;
  if (protocol !== 'https:' && hostname !== 'localhost' && !hostname.endsWith('.localhost')) return null;
  return { origin, rpId: hostname };
}
const needSite = (req: Request): Site => {
  const s = siteOf(req);
  if (!s) throw bad('Passkeys work only on this product\'s own web address, over https and with a host name (not a number such as 192.168.1.10).');
  return s;
};

export interface Passkey { id: string; credentialId: string; publicKey: string; counter: number; transports: string[]; rpId: string; name: string; createdAt: string; lastUsedAt: string | null }
export const passkeysOf = (tenantId: string, userId: string): Promise<Passkey[]> =>
  withTenant(tenantId, (tx) => tx.q<any>('SELECT id, credential_id, public_key, counter, transports, rp_id, name, created_at, last_used_at FROM user_passkeys WHERE tenant_id = :t AND user_id = $1 ORDER BY created_at', [userId]))
    .then((rows) => rows.map((r) => ({ ...r, counter: Number(r.counter) })));

const CHALLENGE_SEC = 300;
const regKey = (userId: string) => `wfm:mfa:reg:${userId}`;
const authKey = (userId: string) => `wfm:mfa:auth:${userId}`;

export async function registrationOptions(req: Request, tenantId: string, userId: string, username: string, displayName: string) {
  const site = needSite(req);
  const existing = (await passkeysOf(tenantId, userId)).filter((k) => k.rpId === site.rpId);
  const options = await generateRegistrationOptions({
    rpName: 'AgnoWFM', rpID: site.rpId, userName: username, userDisplayName: displayName, userID: new TextEncoder().encode(userId), attestationType: 'none',
    excludeCredentials: existing.map((k) => ({ id: k.credentialId, transports: k.transports as any })),
    // the device itself must check who is there (fingerprint, face or PIN): that is what makes a passkey a second step
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await kvSet(regKey(userId), JSON.stringify({ challenge: options.challenge, ...site }), CHALLENGE_SEC);
  return options;
}

/** Check what the browser made and keep the passkey. */
export async function addPasskey(tenantId: string, userId: string, response: any, name: string): Promise<void> {
  const kept = await kvGet(regKey(userId));
  if (!kept) throw bad('The passkey set-up took too long. Start again.');
  await kvDel(regKey(userId));                          // each challenge is good once
  const want = JSON.parse(kept) as Site & { challenge: string };
  const result = await verifyRegistrationResponse({ response, expectedChallenge: want.challenge, expectedOrigin: want.origin, expectedRPID: want.rpId, requireUserVerification: true }).catch(() => null);
  if (!result?.verified || !result.registrationInfo) throw bad('The passkey could not be checked. Start again.');
  const c = result.registrationInfo.credential;
  await withTenant(tenantId, async (tx) => {
    await tx.exec('INSERT INTO user_passkeys (tenant_id, user_id, credential_id, public_key, counter, transports, rp_id, name) VALUES (:t, $1, $2, $3, $4, $5::jsonb, $6, $7)',
      [userId, c.id, Buffer.from(c.publicKey).toString('base64url'), c.counter, JSON.stringify(response?.response?.transports ?? []), want.rpId, name]);
    await countPasskeys(tx, userId);
  });
}

export const countPasskeys = (tx: any, userId: string) =>
  tx.exec('UPDATE users SET passkey_count = (SELECT count(*) FROM user_passkeys WHERE tenant_id = :t AND user_id = $1) WHERE tenant_id = :t AND id = $1', [userId]);

export async function assertionOptions(req: Request, tenantId: string, userId: string) {
  const site = needSite(req);
  const keys = (await passkeysOf(tenantId, userId)).filter((k) => k.rpId === site.rpId);
  if (!keys.length) throw bad('There is no passkey for this web address on your account.');
  const options = await generateAuthenticationOptions({ rpID: site.rpId, userVerification: 'required', allowCredentials: keys.map((k) => ({ id: k.credentialId, transports: k.transports as any })) });
  await kvSet(authKey(userId), JSON.stringify({ challenge: options.challenge, ...site }), CHALLENGE_SEC);
  return options;
}

export async function checkAssertion(tenantId: string, userId: string, response: any): Promise<boolean> {
  const kept = await kvGet(authKey(userId));
  if (!kept) return false;
  await kvDel(authKey(userId));
  const want = JSON.parse(kept) as Site & { challenge: string };
  const key = (await passkeysOf(tenantId, userId)).find((k) => k.credentialId === response?.id && k.rpId === want.rpId);
  if (!key) return false;
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge: want.challenge, expectedOrigin: want.origin, expectedRPID: want.rpId, requireUserVerification: true,
    credential: { id: key.credentialId, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')), counter: key.counter, transports: key.transports as any },
  }).catch(() => null);
  if (!result?.verified) return false;
  await withTenant(tenantId, (tx) => tx.exec('UPDATE user_passkeys SET counter = $3, last_used_at = now() WHERE tenant_id = :t AND user_id = $1 AND id = $2', [userId, key.id, result.authenticationInfo.newCounter]));
  return true;
}
