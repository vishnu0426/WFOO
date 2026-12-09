/**
 * What a queue's contacts need from the person who takes them: one or more skills, each at a minimum level. A person qualifies for the queue when they hold ALL of them at
 * the level asked (level 1 = any level), or, for a queue set to ANY, at least one of them. Queues with the same needs are one kind of work; queues with different needs are staffed need by need (see skillRequirements.ts).
 * Pure, so every rule is tested without a database.
 */
export interface Need { skillId: string; minProficiency: number }
export const MAX_NEEDS_PER_QUEUE = 5;

export type NeedsResult = { ok: true; needs: Need[] } | { ok: false; message: string };

/** The needs, checked and put in one order: no skill twice, a level from 1 to 5, at most five. */
export function normaliseNeeds(input: Need[], skillName: (id: string) => string = (id) => id): NeedsResult {
  if (input.length > MAX_NEEDS_PER_QUEUE) return { ok: false, message: `A queue can need at most ${MAX_NEEDS_PER_QUEUE} skills. Needing more usually means the work should be split into two queues.` };
  const seen = new Set<string>();
  for (const n of input) {
    if (seen.has(n.skillId)) return { ok: false, message: `${skillName(n.skillId)} is listed twice. Give each skill one minimum level.` };
    seen.add(n.skillId);
    if (!Number.isInteger(n.minProficiency) || n.minProficiency < 1 || n.minProficiency > 5) return { ok: false, message: `${skillName(n.skillId)}: the minimum level must be from 1 to 5.` };
  }
  return { ok: true, needs: [...input].sort((a, b) => a.skillId.localeCompare(b.skillId)) };
}

/** One text for a set of needs, equal for equal needs whatever order they were given in. Empty when there are none. */
export const needKey = (needs: Need[], any = false): string => (any && needs.length > 1 ? 'any:' : '') + [...needs].sort((a, b) => a.skillId.localeCompare(b.skillId)).map((n) => `${n.skillId}:${n.minProficiency}`).join('+');

/** "Swahili", "Swahili 3+", "Swahili 3+ and Billing": level 1 is not written, since it means any level. */
export function needName(needs: Need[], skillName: (id: string) => string, any = false): string {
  const joiner = any ? 'or' : 'and';
  const parts = [...needs].sort((a, b) => skillName(a.skillId).localeCompare(skillName(b.skillId))).map((n) => (n.minProficiency > 1 ? `${skillName(n.skillId)} ${n.minProficiency}+` : skillName(n.skillId)));
  return parts.length <= 2 ? parts.join(` ${joiner} `) : `${parts.slice(0, -1).join(', ')} ${joiner} ${parts[parts.length - 1]}`;
}

/** Whether a person holds every skill at the level asked (or, with `any`, one of them). `levelOf` is the person's level in a skill (0 when they do not have it). */
export const qualifies = (needs: Need[], levelOf: (skillId: string) => number, any = false): boolean => needs.length > 0 && needs[any ? 'some' : 'every']((n) => levelOf(n.skillId) >= n.minProficiency);

export interface QueueNeeds { queueId: string; needs: Need[]; any?: boolean }
/** Distinct kinds of work among a group's queues. Queues with no needs are "any skill" and are not a kind of their own. */
export function distinctNeeds(queues: QueueNeeds[]): { key: string; needs: Need[]; queueIds: string[]; any?: boolean }[] {
  const by = new Map<string, { key: string; needs: Need[]; queueIds: string[]; any?: boolean }>();
  for (const q of queues) {
    if (!q.needs.length) continue;
    const any = !!q.any && q.needs.length > 1, key = needKey(q.needs, any);
    const e = by.get(key) ?? { key, needs: [...q.needs].sort((a, b) => a.skillId.localeCompare(b.skillId)), queueIds: [], ...(any ? { any } : {}) };
    e.queueIds.push(q.queueId);
    by.set(key, e);
  }
  return [...by.values()];
}

/** The needs in a group file's "skills" cell: "Swahili", "Swahili:3", several separated by | . Returns names with levels; unknown names are the caller's to report. */
export function parseSkillCell(cell: string): { ok: true; items: { name: string; minProficiency: number }[] } | { ok: false; message: string } {
  const items: { name: string; minProficiency: number }[] = [];
  for (const raw of cell.split('|').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.*?)(?:\s*[:@]\s*(\d))?$/.exec(raw)!;
    const name = m[1].trim(), level = m[2] ? Number(m[2]) : 1;
    if (!name) return { ok: false, message: `'${raw}' has no skill name.` };
    if (level < 1 || level > 5) return { ok: false, message: `${name}: the level must be from 1 to 5 (for example ${name}:3).` };
    items.push({ name, minProficiency: level });
  }
  return { ok: true, items };
}
