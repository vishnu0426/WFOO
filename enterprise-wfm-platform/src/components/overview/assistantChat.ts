/**
 * The Quick answers conversation, apart from the screen: what is kept, for how long, and what the next question follows on from. It is kept in the browser for this session only
 * (it goes when the tab closes, when the person signs out, or when they press Clear), separately for each person and WFM group. Nothing is saved on the server.
 */
export type When = { from: string; to: string; label: string } | null;
export type Answer = { intent: string; when?: When; understood: string; answer: string; rows?: { label: string; value: string }[]; links: { label: string; module: string; sub: string }[]; suggestions?: string[] };
export interface Turn { id: number; question: string; a?: Answer; error?: string }

/** Every saved conversation starts with this, so signing out can remove them all. */
export const HISTORY_PREFIX = 'wfm_assistant:';
/** The most exchanges kept: the oldest go first. */
export const MAX_TURNS = 30;
export const historyKey = (userId: string, groupId: string) => `${HISTORY_PREFIX}${userId}:${groupId}`;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The saved conversation, oldest first. Anything unreadable counts as none: a bad value must never stop the panel opening. */
export function loadTurns(store: Store | undefined, key: string): Turn[] {
  try {
    const v = JSON.parse(store?.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((t) => t && typeof t.question === 'string' && (t.a ? typeof t.a.answer === 'string' && Array.isArray(t.a.links) : typeof t.error === 'string')).slice(-MAX_TURNS) : [];
  } catch { return []; }
}

/** Save the finished exchanges (a question still waiting for its answer is not kept). An empty conversation removes the entry. */
export function saveTurns(store: Store | undefined, key: string, turns: Turn[]): void {
  try {
    const done = turns.filter((t) => t.a || t.error).slice(-MAX_TURNS);
    if (done.length) store?.setItem(key, JSON.stringify(done)); else store?.removeItem(key);
  } catch { /* a full or blocked store only means the conversation is not remembered */ }
}

/** What the next question may follow on from: the latest answer that was understood. */
export function previousOf(turns: Turn[]): { intent: string; when: When } | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const a = turns[i].a;
    if (a && a.intent !== 'HELP') return { intent: a.intent, when: a.when ?? null };
  }
  return null;
}
