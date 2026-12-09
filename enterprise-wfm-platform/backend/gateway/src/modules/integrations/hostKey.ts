/** Pinning an SFTP server's host key by its SHA-256 fingerprint, as `ssh-keygen -lf` prints it. Pure. */
/** The fingerprint as the hex digest the SSH library compares with; null when none was given. Throws on text that is not a fingerprint. */
export function fingerprintHex(text: string | null | undefined): string | null {
  const t = String(text ?? '').trim().replace(/^SHA256:/i, '');
  if (!t) return null;
  if (/^[0-9a-f]{64}$/i.test(t)) return t.toLowerCase();
  const bytes = /^[A-Za-z0-9+/]{43}=?$/.test(t) ? Buffer.from(t, 'base64') : null;
  if (bytes?.length !== 32) throw new Error('The server fingerprint should look like SHA256:… (43 characters), as printed by ssh-keygen -lf.');
  return bytes.toString('hex');
}
