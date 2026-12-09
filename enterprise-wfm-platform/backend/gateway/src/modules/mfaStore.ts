/**
 * Short-lived two-step sign-in data: the wrong-code count, codes sent by email or SMS, and passkey challenges. It lives in Redis, so every gateway process sees the
 * same numbers and a restart forgets nothing. If Redis cannot be reached the same data is kept in this process's memory instead: the guessing limit still holds and
 * people can still sign in, only without the sharing between processes.
 */
import { redis } from '../infra.ts';

const memory = new Map<string, { v: string; until: number }>();
function recall(k: string): { v: string; until: number } | undefined {
  const m = memory.get(k);
  if (m && m.until <= Date.now()) { memory.delete(k); return undefined; }
  return m;
}
function remember(k: string, v: string, ttlSec: number): void {
  if (memory.size > 10_000) for (const [key, m] of memory) if (m.until <= Date.now()) memory.delete(key);
  memory.set(k, { v, until: Date.now() + ttlSec * 1000 });
}

export async function kvSet(k: string, v: string, ttlSec: number): Promise<void> {
  try { await redis.set(k, v, 'EX', ttlSec); memory.delete(k); } catch { remember(k, v, ttlSec); }
}

export async function kvGet(k: string): Promise<string | null> {
  try { const v = await redis.get(k); if (v !== null) return v; } catch { /* fall through to memory */ }
  return recall(k)?.v ?? null;
}

export async function kvDel(k: string): Promise<void> {
  memory.delete(k);
  try { await redis.del(k); } catch { /* nothing to remove there */ }
}

/** Add one to a counter that starts again `ttlSec` after its first count. Atomic, so parallel requests cannot all read the same number. */
export async function kvIncr(k: string, ttlSec: number): Promise<number> {
  try {
    const r = await redis.multi().set(k, '0', 'EX', ttlSec, 'NX').incr(k).exec();
    const n = Number(r?.[1]?.[1]);
    if (n > 0) return n;
  } catch { /* fall through to memory */ }
  const m = recall(k);
  if (!m) { remember(k, '1', ttlSec); return 1; }
  m.v = String(Number(m.v) + 1);
  return Number(m.v);
}

export const MFA_TRIES = 5;
export const MFA_LOCK_SEC = 600;
export const TOO_MANY_CODES = 'Too many wrong codes. Wait 10 minutes and try again.';
const tries = (id: string) => `wfm:mfa:try:${id}`;

/** Call before checking a code. Counts the try and answers false once five have been used in ten minutes. A right code clears the count (mfaPassed). */
export const mfaAttempt = async (id: string): Promise<boolean> => (await kvIncr(tries(id), MFA_LOCK_SEC)) <= MFA_TRIES;
export const mfaPassed = (id: string): Promise<void> => kvDel(tries(id));
