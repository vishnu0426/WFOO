/**
 * WebSocket fan-out: NATS events for a tenant are pushed to that tenant's signed-in browsers.
 * High-volume subjects (ingest, agent state) are not forwarded raw; the workers publish summaries instead.
 */
import type http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { principalFromToken } from './auth.ts';
import { HttpError } from './http.ts';
import { subscribe } from './infra.ts';

const NOISY = new Set(['ingest', 'state']);
/** An open connection outlives the check made when it opened, so it is checked again this often. */
const RECHECK_MS = 30_000;
/** True when the session itself is no longer good (signed out, expired, disabled); a database or cache hiccup is not a reason to drop everyone. */
const sessionOver = (e: unknown) => e instanceof HttpError ? e.status === 401 : /^(TokenExpiredError|JsonWebTokenError|NotBeforeError)$/.test((e as Error)?.name ?? '');

export function attachWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const byTenant = new Map<string, Set<WebSocket>>();
  const workspaceOf = new WeakMap<WebSocket, string>();
  const tokenOf = new Map<WebSocket, string>();
  const recheck = async () => {
    for (const [ws, token] of tokenOf) {
      try { if ((await principalFromToken(token)).mustChangePassword) ws.close(4401, 'unauthorized'); else continue; }
      catch (e) { if (!sessionOver(e)) continue; ws.close(4401, 'unauthorized'); }
      tokenOf.delete(ws);
      for (const set of byTenant.values()) set.delete(ws);            // nothing more is sent, even before the browser answers the close
    }
  };
  let checking = false;
  setInterval(() => { if (checking) return; checking = true; recheck().catch((e) => console.error('[ws]', e.message)).finally(() => { checking = false; }); }, RECHECK_MS).unref();

  wss.on('error', (e) => console.error('[ws]', e.message));
  wss.on('connection', async (ws, req) => {
    try {
      const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? '';
      const p = await principalFromToken(token);
      if (p.mustChangePassword) throw new Error('password change required');
      const set = byTenant.get(p.tenantId) ?? new Set();
      set.add(ws); byTenant.set(p.tenantId, set);
      workspaceOf.set(ws, p.workspaceId);
      tokenOf.set(ws, token);
      const gone = () => { set.delete(ws); tokenOf.delete(ws); };
      ws.on('close', gone);
      ws.on('error', gone);                    // a dropped browser must never reach the process as an unhandled error
      ws.send(JSON.stringify({ subject: 'hello', payload: { tenantId: p.tenantId, workspaceId: p.workspaceId } }));
    } catch { ws.close(4401, 'unauthorized'); }
  });

  // wfm.<tenant>.<domain>.<event...>
  subscribe('wfm.>', (payload, tokens) => {
    const [, tenantId, domain, ...rest] = tokens;
    if (!tenantId || !domain || NOISY.has(domain)) return;
    const wsId = payload && typeof payload === 'object' ? (payload as any).workspaceId : undefined;
    const msg = JSON.stringify({ subject: `${domain}.${rest.join('.')}`, payload });
    byTenant.get(tenantId)?.forEach((c) => c.readyState === 1 && (!wsId || wsId === workspaceOf.get(c)) && c.send(msg));
  });
}
