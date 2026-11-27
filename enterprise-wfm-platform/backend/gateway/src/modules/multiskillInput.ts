/**
 * What the multi-skill engine call is given, worked out from the group's own history and allocation. Pure: no database, so it is tested alone.
 *   busyLoad      the load a busy interval puts on each queue: calls an hour and handling time, from the busiest quarter of the week's intervals in recent history
 *   skillGroups   who can take what: people grouped by the set of queues they are allocated to, weighted by the time allocated
 */
export interface HistRow { queueId: string; dow: number; slot: number; vol: number; aht: number }
export interface Load { queueId: string; callsPerHour: number; ahtSec: number }

/** The value at this share of the sorted list (0..1), linear between neighbours. */
export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Per queue, over the intervals of the week whose total workload is in the busiest quarter (of those with any): average calls an hour (15-minute volume x 4) and volume-weighted handling time. */
export function busyLoad(rows: HistRow[], queueIds: string[], share = 0.75): Load[] {
  const work = new Map<string, number>();
  for (const r of rows) work.set(`${r.dow}|${r.slot}`, (work.get(`${r.dow}|${r.slot}`) ?? 0) + r.vol * r.aht);
  const nonzero = [...work.values()].filter((w) => w > 0).sort((a, b) => a - b);
  const cut = quantile(nonzero, share);
  const busy = new Set([...work.entries()].filter(([, w]) => w > 0 && w >= cut).map(([k]) => k));
  return queueIds.map((id) => {
    const mine = rows.filter((r) => r.queueId === id && busy.has(`${r.dow}|${r.slot}`));
    const slots = busy.size || 1;
    const vol = mine.reduce((t, r) => t + r.vol, 0), work2 = mine.reduce((t, r) => t + r.vol * r.aht, 0);
    return { queueId: id, callsPerHour: (vol / slots) * 4, ahtSec: vol > 0 ? work2 / vol : 0 };
  });
}

export interface AllocRow { employeeId: string; queueId: string; percent: number }
export interface SkillGroup { queues: number[]; weight: number }

/** People grouped by which of the given queues they are allocated to (by position in `queueIds`); each group weighs the time allocated. Queues not in the list are ignored. */
export function skillGroups(rows: AllocRow[], queueIds: string[]): SkillGroup[] {
  const at = new Map(queueIds.map((q, i) => [q, i]));
  const per = new Map<string, { set: Set<number>; pct: number }>();
  for (const r of rows) {
    const i = at.get(r.queueId);
    if (i === undefined) continue;
    const c = per.get(r.employeeId) ?? { set: new Set<number>(), pct: 0 };
    c.set.add(i); c.pct += r.percent; per.set(r.employeeId, c);
  }
  const by = new Map<string, SkillGroup>();
  for (const c of per.values()) {
    const queues = [...c.set].sort((a, b) => a - b), k = queues.join(',');
    const g = by.get(k) ?? { queues, weight: 0 };
    g.weight += c.pct; by.set(k, g);
  }
  return [...by.values()];
}
