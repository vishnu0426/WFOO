/**
 * Suggestions for RTA State Mapping rows, as pure rules (no database), so each case is tested on its own (test/rtaSuggest.test.ts).
 *
 * A phone system sends a state and a reason code. The mapping says which activity that pair counts as. This module looks at a pair that has
 * no mapping yet and proposes one, with the reason for the proposal. It never decides anything itself: the screen shows the proposals and a
 * person confirms them. A pair is only proposed when there is real evidence (an existing mapping that is the same word written another
 * way, or a clear word such as "lunch"). A bare code such as "4" is never guessed.
 */

export interface SugActivity { id: string; name: string; category: string; countsAsWork: boolean; status: string }
export interface SugMapRow { state: string; reason: string; activityId: string | null }
export interface Suggestion {
  kind: 'ACTIVITY' | 'NOT_WORKING' | 'NONE';
  activityId: string | null;
  activityName: string | null;
  why: string;
}

/** "EVT_AGENT_NOT_READY" and "Not Ready" and "NOT-READY" all become "not ready". */
export const norm = (s: string): string => s.toLowerCase().replace(/^evt[_\s-]*agent[_\s-]*/, '').replace(/[^a-z0-9]+/g, ' ').trim();

const WORDS: { re: RegExp; category: string; names: string[] }[] = [
  { re: /\b(lunch|meal|dinner|supper)\b/, category: 'MEAL', names: ['meal', 'lunch'] },
  { re: /\b(tea|coffee|break|rest|restroom|toilet|bio)\b/, category: 'BREAK', names: ['break', 'paid break', 'tea'] },
  { re: /\b(meeting|huddle|team)\b/, category: 'MEETING', names: ['meeting', 'team meeting'] },
  { re: /\b(training|class|learning|elearning)\b/, category: 'TRAINING', names: ['training'] },
  { re: /\b(coaching|1 1|one to one|feedback)\b/, category: 'COACHING', names: ['coaching'] },
  { re: /\b(on call|oncall|talking|busy|in call|inbound|outbound|after call|acw|wrap)\b/, category: 'WORK', names: ['on call', 'on_call', 'queue work', 'after call'] },
  { re: /(?<!not )(?<!un)\b(ready|idle|available|login|logged in)\b/, category: 'WORK', names: ['login', 'queue work', 'available'] },
];
const LOGGED_OUT = /\b(logout|logged out|log out|signed out|offline)\b/;

const byName = (acts: SugActivity[], names: string[]) => {
  for (const n of names) { const hit = acts.find((a) => norm(a.name) === n || norm(a.name).replace(/ /g, '_') === n); if (hit) return hit; }
  return undefined;
};

export function suggestMapping(state: string, reason: string, activities: SugActivity[], existing: SugMapRow[]): Suggestion {
  const acts = activities.filter((a) => a.status === 'ACTIVE');
  const s = norm(state), r = norm(reason);
  const nameOf = (id: string | null) => acts.find((a) => a.id === id)?.name ?? null;

  // 1. The same state written another way, already mapped: use that row's activity. The commonest cause of a feed that does not line up.
  const same = existing.filter((m) => norm(m.state) === s && norm(m.state) !== state.toLowerCase());
  const exact = same.find((m) => m.reason && norm(m.reason) === r) ?? same.find((m) => !m.reason);
  if (exact) {
    return exact.activityId === null
      ? { kind: 'NOT_WORKING', activityId: null, activityName: null, why: `"${exact.state}"${exact.reason ? ` / ${exact.reason}` : ''} is already mapped as Not working, and this is the same state written differently.` }
      : { kind: 'ACTIVITY', activityId: exact.activityId, activityName: nameOf(exact.activityId), why: `"${exact.state}"${exact.reason ? ` / ${exact.reason}` : ''} is already mapped to ${nameOf(exact.activityId) ?? 'an activity'}, and this is the same state written differently.` };
  }
  // 2. A reason that is only a number says nothing by itself.
  if (r && /^\d+$/.test(r)) return { kind: 'NONE', activityId: null, activityName: null, why: `Reason code "${reason}" is only a number. Only you know what it means in your phone system.` };

  const text = `${s} ${r}`.trim();
  if (LOGGED_OUT.test(text)) return { kind: 'NOT_WORKING', activityId: null, activityName: null, why: 'It says the agent logged out.' };
  // the reason is the more specific half: try it before the state ("not ready / lunch" is a meal, not just "not ready")
  for (const part of r ? [r, s] : [s]) {
    for (const w of WORDS) {
      if (!w.re.test(part)) continue;
      const hit = byName(acts, w.names) ?? acts.find((a) => a.category === w.category && (w.category !== 'WORK' || a.countsAsWork));
      if (hit) return { kind: 'ACTIVITY', activityId: hit.id, activityName: hit.name, why: `"${part}" reads as ${w.category.toLowerCase()}, which matches the activity ${hit.name}.` };
    }
  }
  if (s === 'not ready' && !r) return { kind: 'NONE', activityId: null, activityName: null, why: 'Not-ready with no reason could be a break, a meal or a meeting. Ask the phone system to send a reason.' };
  return { kind: 'NONE', activityId: null, activityName: null, why: 'No clear match. Choose the activity yourself.' };
}
