/**
 * Allocation of agents' time between queues: what share of a person's planned work goes to each queue of their scheduling group.
 * The numbers do not change routing or the staffing the forecast needs; they are checked (allocationHealth below: the 100% rule, queues with work and nobody on them, people versus work)
 * and the checks are shown to planners. The rules for one person: known queues of the group, each queue once, and no more than 100% in all. Pure, so the rules are tested without a database.
 */
export interface SplitIn { queueId: string; percent: number }
export type SplitResult = { ok: true; split: SplitIn[]; total: number } | { ok: false; message: string };

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** A person's split, checked. Zero (or blank) entries are dropped, so an empty list clears the person's allocation. */
export function checkSplit(split: SplitIn[], groupQueueIds: ReadonlySet<string>, queueName: (id: string) => string = (id) => id): SplitResult {
  const seen = new Set<string>();
  const kept: SplitIn[] = [];
  for (const s of split) {
    if (!groupQueueIds.has(s.queueId)) return { ok: false, message: `${queueName(s.queueId)} is not a queue of this group.` };
    if (seen.has(s.queueId)) return { ok: false, message: `${queueName(s.queueId)} appears twice. Give each queue one percentage.` };
    seen.add(s.queueId);
    if (!Number.isFinite(s.percent) || s.percent < 0) return { ok: false, message: `${queueName(s.queueId)}: the percentage must be a number from 0 to 100.` };
    if (s.percent > 100) return { ok: false, message: `${queueName(s.queueId)}: a queue cannot have more than 100%.` };
    const p = round2(s.percent);
    if (p > 0) kept.push({ queueId: s.queueId, percent: p });
  }
  const total = round2(kept.reduce((t, s) => t + s.percent, 0));
  if (total > 100) return { ok: false, message: `The percentages add up to ${total}%, which is more than 100%. A person's planned work cannot be split into more than all of it.` };
  return { ok: true, split: kept, total };
}

/** FTE each queue is allocated: the percentages added up, as whole people (150% of one person each from two people = 1.5 FTE). */
export function fteByQueue(rows: { queueId: string; percent: number }[]): Map<string, { people: number; fte: number }> {
  const out = new Map<string, { people: number; fte: number }>();
  for (const r of rows) {
    const o = out.get(r.queueId) ?? { people: 0, fte: 0 };
    o.people += 1; o.fte = round2(o.fte + r.percent / 100);
    out.set(r.queueId, o);
  }
  return out;
}

export interface HealthQueue { id: string; name: string; fte: number; people: number; /** this queue's share of the group's forecast work, 0..1 (null when there is no forecast to compare with) */ workShare: number | null }
export interface HealthPerson { id: string; name: string; total: number }
export type Alert = { level: 'error' | 'warn' | 'info'; code: 'PARTIAL' | 'UNALLOCATED' | 'NO_ONE_ON_QUEUE' | 'SHARE_MISMATCH' | 'NO_QUEUES'; text: string; ids?: string[] };

/** How far apart (in points) a queue's share of the work and its share of the allocated people may be before it is called out. */
export const MISMATCH_POINTS = 15;

/**
 * The 100% rule and the other checks on a group's allocation: everyone should have exactly 100% handed out, every queue that has work needs people,
 * and the people on a queue should be roughly in line with the work it brings. Returns the alerts a planner should see, worst first.
 */
export function allocationHealth(people: HealthPerson[], queues: HealthQueue[]): { alerts: Alert[]; complete: number; partial: number; unallocated: number; shares: { id: string; name: string; workShare: number | null; allocatedShare: number | null; fte: number }[] } {
  const alerts: Alert[] = [];
  const partial = people.filter((p) => p.total > 0 && p.total < 100);
  const unallocated = people.filter((p) => p.total <= 0);
  const complete = people.length - partial.length - unallocated.length;
  if (!queues.length) alerts.push({ level: 'error', code: 'NO_QUEUES', text: 'This group has no queues, so there is nothing to allocate people to. Add a queue, or switch allocation off.' });
  if (partial.length) alerts.push({ level: 'warn', code: 'PARTIAL', ids: partial.map((p) => p.id), text: `${partial.length} ${partial.length === 1 ? 'person has' : 'people have'} less than 100% allocated (for example ${partial[0].name} at ${partial[0].total}%). The rest of their time is not planned for any queue. This happens when a queue is removed.` });
  if (unallocated.length && people.length > unallocated.length) alerts.push({ level: 'info', code: 'UNALLOCATED', ids: unallocated.map((p) => p.id), text: `${unallocated.length} ${unallocated.length === 1 ? 'person has' : 'people have'} no allocation yet.` });
  const totalFte = queues.reduce((t, q) => t + q.fte, 0);
  const shares = queues.map((q) => ({ id: q.id, name: q.name, workShare: q.workShare, allocatedShare: totalFte > 0 ? q.fte / totalFte : null, fte: q.fte }));
  if (totalFte > 0) {
    for (const q of queues) if ((q.workShare ?? 0) > 0.02 && q.fte === 0) alerts.push({ level: 'error', code: 'NO_ONE_ON_QUEUE', ids: [q.id], text: `${q.name} brings ${Math.round((q.workShare ?? 0) * 100)}% of the forecast work but nobody is allocated to it.` });
    for (const s of shares) {
      if (s.workShare === null || s.allocatedShare === null || s.fte === 0) continue;
      const diff = Math.round((s.allocatedShare - s.workShare) * 100);
      if (Math.abs(diff) >= MISMATCH_POINTS) alerts.push({ level: 'warn', code: 'SHARE_MISMATCH', ids: [s.id], text: `${s.name}: ${Math.round(s.allocatedShare * 100)}% of the allocated people, but ${Math.round(s.workShare * 100)}% of the forecast work (${diff > 0 ? 'more' : 'fewer'} people than the work needs).` });
    }
  }
  const order = { error: 0, warn: 1, info: 2 } as const;
  return { alerts: alerts.sort((a, b) => order[a.level] - order[b.level]), complete, partial: partial.length, unallocated: unallocated.length, shares };
}

export interface QueueNeed { id: string; name: string; needFte: number; allocatedFte: number; people: number }
export type QueueState = 'OVER' | 'SHORT' | 'BALANCED' | 'NO_NEED';
export interface QueueRow extends QueueNeed { gapFte: number; state: QueueState }

/** Within this share of the people a queue needs (and half an FTE) it counts as about right. */
export const BALANCE_SHARE = 0.1;

/**
 * Each queue's need set against the people allocated to it. Read-only: nothing here changes a staffing number. Also the two totals side by side: the people the whole group needs when
 * everyone is shared (pooled), and the people needed when each queue is staffed on its own (split), which is what a fixed allocation behaves like. The difference is what pooling is worth.
 */
export function compareQueues(queues: QueueNeed[], pooledFte: number): { rows: QueueRow[]; pooledFte: number; splitFte: number; poolingWorthFte: number; allocatedFte: number } {
  const rows = queues.map((q): QueueRow => {
    const need = round2(q.needFte), alloc = round2(q.allocatedFte), gap = round2(alloc - need);
    const state: QueueState = need <= 0 && alloc <= 0 ? 'NO_NEED' : Math.abs(gap) <= Math.max(0.5, need * BALANCE_SHARE) ? 'BALANCED' : gap > 0 ? 'OVER' : 'SHORT';
    return { ...q, needFte: need, allocatedFte: alloc, gapFte: gap, state };
  });
  const splitFte = round2(rows.reduce((t, r) => t + r.needFte, 0));
  return { rows, pooledFte: round2(pooledFte), splitFte, poolingWorthFte: round2(Math.max(0, splitFte - pooledFte)), allocatedFte: round2(rows.reduce((t, r) => t + r.allocatedFte, 0)) };
}

/**
 * How much of the allocated time is held by people who work two or more queues (0..1). Those people can follow the work between queues, so that part keeps the benefit of sharing;
 * time held by a person on one queue only behaves like a separate team.
 */
export function sharedShare(rows: { employeeId: string; percent: number }[]): number {
  const by = new Map<string, { n: number; pct: number }>();
  for (const r of rows) { const c = by.get(r.employeeId) ?? { n: 0, pct: 0 }; c.n += 1; c.pct += r.percent; by.set(r.employeeId, c); }
  let total = 0, shared = 0;
  for (const c of by.values()) { total += c.pct; if (c.n >= 2) shared += c.pct; }
  return total > 0 ? round2(shared / total) : 0;
}
