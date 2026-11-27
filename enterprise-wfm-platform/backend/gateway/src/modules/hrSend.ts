/** One HTTP delivery to the HR system: the JSON message with the bearer token, refusing addresses the server must not reach. No database, so it is tested with a local server. */
import { resolveSafe, safeFetch, OutboundBlocked } from '../netGuard.ts';
import { open } from '../secrets.ts';

async function checkUrl(u: string): Promise<URL> {
  let url: URL;
  try { url = new URL(u); } catch { throw new Error('That is not a valid address. It should look like https://hr.example.com/absences'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The address must start with http:// or https://');
  if (url.username || url.password) throw new Error('Put credentials in the token, not in the address.');
  try { await resolveSafe(url.hostname.replace(/^\[|\]$/g, '')); } catch (e) { if (e instanceof OutboundBlocked) throw new Error(e.message); throw e; }
  return url;
}
export { checkUrl as assertHrUrl };

export async function sendHr(c: { url: string; token: string }, payload: unknown): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  const token = open(c.token);
  try {
    await checkUrl(c.url);
    const r = await safeFetch(c.url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'WFM-Platform-HR/1', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(payload),
    });
    const ok = r.status >= 200 && r.status < 300;
    return { ok, status: r.status, error: ok ? null : `The HR system answered ${r.status}` };
  } catch (e: any) { return { ok: false, status: null, error: String(e?.cause?.code ?? e?.message ?? e).slice(0, 300) }; }
}
