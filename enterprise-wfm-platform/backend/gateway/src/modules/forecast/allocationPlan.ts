/**
 * The allocation read against a forecast, and what it does to the people needed when a group plans for its allocation. Lives apart from routes.ts because the staffing numbers themselves
 * (versionRecords in service.ts) ask for the factor, so the dashboard, the Staffing screen and the scheduler all see the same adjusted figures.
 */
import { withTenant } from '../../db.ts';
import { cached, engine, key } from '../../infra.ts';
import { compareQueues, fteByQueue, sharedShare } from '../allocationRules.ts';
import { busyLoad, skillGroups } from '../multiskillInput.ts';
import { DEMAND_SQL } from './demand.ts';
import { effectiveAht } from './staffingScale.ts';
import { capacityFor, erlangFactor, loadGroup, versionRecords, type Group } from './service.ts';

/**
 * The allocation read against a forecast: people each queue needs (its own workload, staffed on its own) next to the people allocated to it, the group's two totals (everyone shared, or each queue
 * on its own), how much of the allocated time sits with people on two or more queues, and the people needed when the group plans for its allocation (see adjustedFte).
 */
export async function allocationPlan(tenantId: string, v: any, group: Group, onlyIfAdjusting = false) {
  const flags = await withTenant(tenantId, (tx) => tx.one<any>('SELECT allocation_enabled, allocation_adjust FROM wfm_groups WHERE tenant_id = :t AND id = $1', [v.wfmGroupId]));
  if (!flags?.allocationEnabled || (onlyIfAdjusting && !flags.allocationAdjust)) return null;       // the capacity page only pays for the per-queue work when the group plans for its allocation
  const factor = await erlangFactor(tenantId, group);
  const weeks = Math.max(1, (new Date(`${v.toDay}T00:00:00Z`).getTime() - new Date(`${v.fromDay}T00:00:00Z`).getTime()) / 864e5 / 7 + 1 / 7);
  const fteOf = (daily: any[]) => capacityFor(group, daily, factor).reduce((t: number, d: any) => t + d.agentHours, 0) / (group.fteHoursWeek * weeks);
  const [pooled, per, alloc] = await Promise.all([
    versionRecords(tenantId, v, null, true),
    Promise.all(group.queues.map(async (q) => ({ q, rec: await versionRecords(tenantId, v, q.id, true) }))),
    withTenant(tenantId, (tx) => tx.q<any>(
      `SELECT a.employee_id, a.queue_id, a.percent::float8 AS percent FROM agent_queue_allocation a JOIN employees e ON e.id = a.employee_id
       WHERE a.tenant_id = :t AND a.wfm_group_id = $1 AND e.status <> 'TERMINATED' AND e.eligible_group_ids @> ARRAY[$1::uuid]`, [v.wfmGroupId])),
  ]);
  const fte = fteByQueue(alloc.map((r: any) => ({ queueId: r.queueId, percent: r.percent })));
  const cmp = compareQueues(per.map(({ q, rec }) => ({ id: q.id, name: q.name, needFte: fteOf(rec.daily), allocatedFte: fte.get(q.id)?.fte ?? 0, people: fte.get(q.id)?.people ?? 0 })), fteOf(pooled.daily));
  const shared = sharedShare(alloc.map((r: any) => ({ employeeId: r.employeeId, percent: r.percent })));
  const sim = await simulateMix(tenantId, group, alloc);
  // the people needed for this allocation: the shared number plus the simulated share of what splitting adds (0 = as shared, 1 = as split); with no simulation there is no adjustment
  const adjusted = sim ? round2(cmp.pooledFte + sim.efficiency * Math.max(0, cmp.splitFte - cmp.pooledFte)) : cmp.pooledFte;
  return { ...cmp, sharedShare: shared, adjustedFte: adjusted, adjustOn: !!flags.allocationAdjust, method: sim ? 'SIMULATION' as const : 'NONE' as const, efficiency: sim?.efficiency ?? null, simulated: sim ?? null,
    why: sim ? null : 'It needs two or more live queues (voice, video, chat, messaging or SMS) with history, and people allocated to them.',
    /** multiplier on the shared people-needed when the group plans for its allocation */ factor: cmp.pooledFte > 0 ? adjusted / cmp.pooledFte : 1 };
}

/**
 * By how much the group's staffing numbers are multiplied when it plans for its allocation (1 = not at all). Worked out once per forecast revision and allocation change and kept for an hour:
 * the staffing numbers ask for it on every read. Always 1 when allocation or the adjustment is off, when nothing could be simulated, and never below 1.
 */
export async function allocationFactor(tenantId: string, v: any, group: Group): Promise<number> {
  if (!group.allocationAdjust) return 1;
  const sig = await withTenant(tenantId, (tx) => tx.one<any>('SELECT count(*)::int AS n, max(updated_at)::text AS at FROM agent_queue_allocation WHERE tenant_id = :t AND wfm_group_id = $1', [group.id]));
  const ck = key(tenantId, 'allocfac', v.id, v.rev, [sig?.n ?? 0, sig?.at ?? '', JSON.stringify(group.channelTargets ?? {}), group.serviceLevel, group.answerSec, group.chatEfficiency, group.queues.map((q) => `${q.id}${q.channel}${q.concurrency}`).join('')].join('-'));
  return cached(ck, 3600, async () => {
    try { const plan = await allocationPlan(tenantId, v, group); return plan && plan.method === 'SIMULATION' && plan.factor > 1 ? plan.factor : 1; } catch (e) { console.error('[allocation factor]', (e as Error).message); return 1; }
  });
}

/** The same factor for a forecast version, loading the group first (for callers that have only the version). */
export async function allocationFactorFor(tenantId: string, v: any): Promise<number> {
  const group = await withTenant(tenantId, (tx) => loadGroup(tx, v.wfmGroupId));
  return allocationFactor(tenantId, v, group);
}

/**
 * Plays skills-based routing (the engine's multi-skill call) for this group at a busy interval: the live queues (voice and video one contact at a time; chat, messaging and SMS with their concurrency turned into the time one contact takes, as the staffing engine does), the group's own targets, the load of the busiest quarter of the week in
 * the last four weeks of history, and the skill sets the allocation gives people. null when there is nothing to simulate (fewer than two such queues, no history, no allocation to them) or the engine is not reachable.
 */
async function simulateMix(tenantId: string, group: Group, alloc: any[]) {
  const qs = group.queues.filter((q) => ['voice', 'video', 'chat', 'messaging', 'sms'].includes(q.channel));      // email and back office are worked against a deadline, not as they arrive
  if (qs.length < 2) return null;
  const ids = qs.map((q) => q.id);
  const rows = await withTenant(tenantId, (tx) => tx.q<any>(
    `SELECT h.queue_id, (extract(isodow FROM h.day)::int - 1) AS dow, h.slot, avg(${DEMAND_SQL})::float8 AS vol, (sum(h.volume * h.aht_sec) / nullif(sum(h.volume), 0))::float8 AS aht
     FROM interval_history h JOIN queues q ON q.id = h.queue_id
     WHERE h.tenant_id = :t AND h.queue_id = ANY($1::uuid[]) AND h.day > (SELECT max(day) FROM interval_history WHERE tenant_id = :t AND queue_id = ANY($1::uuid[])) - 28
     GROUP BY h.queue_id, dow, h.slot`, [ids]));
  const load = busyLoad(rows.map((r: any) => ({ queueId: r.queueId, dow: r.dow, slot: r.slot, vol: r.vol, aht: r.aht ?? 0 })), ids);
  const groups = skillGroups(alloc.map((r: any) => ({ employeeId: r.employeeId, queueId: r.queueId, percent: r.percent })), ids);
  if (!groups.length || load.every((l) => l.callsPerHour <= 0)) return null;
  try {
    const r = await engine.multiSkill({
      queues: load.map((l, i) => ({ calls_per_hour: l.callsPerHour, aht_sec: effectiveAht(qs[i], l.ahtSec || qs[i].ahtDefault || 300, group.chatEfficiency), answer_sec: group.answerSec, target_sl: group.serviceLevel })),
      groups: groups.map((g) => ({ queues: g.queues, weight: g.weight })), seed: 11,
    });
    return { split: r.split as number, pooled: r.pooled as number, multiSkill: r.multi_skill as number, efficiency: r.efficiency as number, queues: qs.map((q, i) => ({ id: q.id, name: q.name, callsPerHour: Math.round(load[i].callsPerHour), serviceLevel: r.service_level?.[i] ?? null })) };
  } catch (e) { console.error('[multiskill]', (e as Error).message); return null; }
}
const round2 = (n: number) => Math.round(n * 100) / 100;
