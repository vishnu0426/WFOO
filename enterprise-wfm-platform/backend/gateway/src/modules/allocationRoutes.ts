/**
 * Allocation of agents' time between queues (per scheduling group, switched on in the group's settings).
 *   GET  /config/groups/:id/allocation          the group's people with their percentages, the queues, and FTE per queue
 *   PUT  /config/groups/:id/allocation          set the split for named people (an empty split clears a person)
 *   POST /config/groups/:id/allocation/apply    give the same split to many people or whole teams at once
 *   GET  /config/groups/:id/allocation/health   the 100% rule and the other checks (see allocationHealth); nothing here changes routing or the staffing numbers.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, conflict, notFound, parse } from '../http.ts';
import { allocationHealth, checkSplit, fteByQueue, type SplitIn } from './allocationRules.ts';

export const allocation = Router();
const uuid = z.string().uuid();
const ALIVE = `e.status <> 'TERMINATED'`;
const Split = z.array(z.object({ queueId: uuid, percent: z.number().min(0).max(100) })).max(50);

async function loadGroup(tx: Tx, id: string) {
  const g = await tx.one<any>('SELECT id, name, allocation_enabled FROM wfm_groups WHERE tenant_id = :t AND id = $1', [id]);
  if (!g) throw notFound('WFM group');
  const queues = await tx.q<any>('SELECT id, name, channel FROM queues WHERE tenant_id = :t AND wfm_group_id = $1 ORDER BY name', [id]);
  return { g, queues };
}
const needEnabled = (g: any) => { if (!g.allocationEnabled) throw conflict(`Allocation of agents is switched off for ${g.name}. Switch it on in the group's settings first.`); };

allocation.get('/groups/:id/allocation', requires('config:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const q = parse(z.object({ q: z.string().trim().max(80).default(''), filter: z.enum(['all', 'unassigned', 'assigned']).default('all'), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }), req.query);
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const { g, queues } = await loadGroup(tx, id);
    const has = `EXISTS (SELECT 1 FROM agent_queue_allocation a WHERE a.employee_id = e.id AND a.wfm_group_id = $1)`;
    const where = `e.tenant_id = :t AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE}
      AND ($2::text = '' OR concat_ws(' ', e.first_name, e.last_name, e.employee_number) ILIKE '%' || $2 || '%')
      AND ($3::text = 'all' OR ($3 = 'assigned' AND ${has}) OR ($3 = 'unassigned' AND NOT ${has}))`;
    const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM employees e WHERE ${where}`, [id, q.q, q.filter]))!.n;
    const people = await tx.q<any>(
      `SELECT e.id, e.employee_number, e.first_name, e.last_name, t.name AS team_name FROM employees e LEFT JOIN teams t ON t.id = e.team_id
       WHERE ${where} ORDER BY e.last_name, e.first_name LIMIT $4 OFFSET $5`, [id, q.q, q.filter, q.limit, q.offset]);
    const rows = people.length ? await tx.q<any>('SELECT employee_id, queue_id, percent::float8 AS percent FROM agent_queue_allocation WHERE tenant_id = :t AND wfm_group_id = $1 AND employee_id = ANY($2::uuid[])', [id, people.map((p) => p.id)]) : [];
    const by = new Map<string, Record<string, number>>();
    for (const r of rows) (by.get(r.employeeId) ?? by.set(r.employeeId, {}).get(r.employeeId)!)[r.queueId] = r.percent;
    // the whole group's numbers (not just this page): who has a split, and how much of each queue is allocated
    const all = await tx.q<any>(
      `SELECT a.queue_id, a.employee_id, a.percent::float8 AS percent FROM agent_queue_allocation a JOIN employees e ON e.id = a.employee_id
       WHERE a.tenant_id = :t AND a.wfm_group_id = $1 AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE}`, [id]);
    const fte = fteByQueue(all.map((r) => ({ queueId: r.queueId, percent: r.percent })));
    const peopleInGroup = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM employees e WHERE e.tenant_id = :t AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE}`, [id]))!.n;
    return {
      enabled: !!g.allocationEnabled, group: { id: g.id, name: g.name },
      queues: queues.map((x) => ({ id: x.id, name: x.name, channel: x.channel, people: fte.get(x.id)?.people ?? 0, fte: fte.get(x.id)?.fte ?? 0 })),
      summary: { people: peopleInGroup, withSplit: new Set(all.map((r) => r.employeeId)).size },
      total, limit: q.limit, offset: q.offset,
      items: people.map((p) => {
        const split = by.get(p.id) ?? {};
        return { id: p.id, employeeNumber: p.employeeNumber, name: `${p.firstName} ${p.lastName}`, teamName: p.teamName ?? null, split, total: Math.round(Object.values(split).reduce((t, v) => t + v, 0) * 100) / 100 };
      }),
    };
  });
  res.json(out);
});

/**
 * Is the allocation complete and in line with the work? The 100% rule (everyone has all of their time placed on queues), queues with work and nobody on them, and queues whose share of
 * the allocated people is far from their share of the coming two weeks of forecast work. It reads the live forecast only: nothing here changes staffing numbers or schedules.
 */
export async function healthOf(tx: Tx, groupId: string) {
  const { g, queues } = await loadGroup(tx, groupId);
  const rows = await tx.q<any>(
    `SELECT e.id, e.first_name, e.last_name, coalesce(sum(a.percent), 0)::float8 AS total FROM employees e
     LEFT JOIN agent_queue_allocation a ON a.employee_id = e.id AND a.wfm_group_id = $1
     WHERE e.tenant_id = :t AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE} GROUP BY e.id`, [groupId]);
  const per = fteByQueue((await tx.q<any>(
    `SELECT a.queue_id, a.percent::float8 AS percent FROM agent_queue_allocation a JOIN employees e ON e.id = a.employee_id
     WHERE a.tenant_id = :t AND a.wfm_group_id = $1 AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE}`, [groupId])).map((r) => ({ queueId: r.queueId, percent: r.percent })));
  const work = await tx.q<any>(
    `SELECT fi.queue_id, sum(coalesce(fi.manual, fi.volume) * fi.aht_sec)::float8 AS work FROM forecast_intervals fi JOIN forecast_versions v ON v.id = fi.version_id
     WHERE fi.tenant_id = :t AND v.wfm_group_id = $1 AND v.kind = 'SHORT' AND v.status = 'PUBLISHED' AND fi.slot >= 0 AND fi.day BETWEEN current_date AND current_date + 13 GROUP BY fi.queue_id`, [groupId]);
  const totalWork = work.reduce((t, r) => t + r.work, 0);
  const byWork = new Map<string, number>(work.map((r) => [r.queueId as string, r.work as number]));
  const out = allocationHealth(
    rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`, total: Math.round(r.total * 100) / 100 })),
    queues.map((x) => ({ id: x.id, name: x.name, fte: per.get(x.id)?.fte ?? 0, people: per.get(x.id)?.people ?? 0, workShare: totalWork > 0 ? (byWork.get(x.id) ?? 0) / totalWork : null })));
  return { enabled: !!g.allocationEnabled, people: rows.length, ...out };
}
allocation.get('/groups/:id/allocation/health', requires('config:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  res.json(await withTenant(me(req).tenantId, (tx) => healthOf(tx, id)));
});

/** The whole group's allocation as a spreadsheet file: one row per person, one column per queue, then the total. Everyone eligible for the group is listed, with blanks for no split. */
const cell = (v: unknown) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : /^[=+\-@]/.test(t) ? "'" + t : t; };   // a name starting with = + - @ must not run as a formula in Excel
allocation.get('/groups/:id/allocation/export', requires('config:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const { g, queues } = await loadGroup(tx, id);
    const people = await tx.q<any>(`SELECT e.id, e.employee_number, e.first_name, e.last_name, t.name AS team_name FROM employees e LEFT JOIN teams t ON t.id = e.team_id WHERE e.tenant_id = :t AND e.eligible_group_ids @> ARRAY[$1::uuid] AND ${ALIVE} ORDER BY e.last_name, e.first_name`, [id]);
    const rows = await tx.q<any>('SELECT employee_id, queue_id, percent::float8 AS percent FROM agent_queue_allocation WHERE tenant_id = :t AND wfm_group_id = $1', [id]);
    const by = new Map<string, Map<string, number>>();
    for (const r of rows) (by.get(r.employeeId) ?? by.set(r.employeeId, new Map()).get(r.employeeId)!).set(r.queueId, r.percent);
    const lines = [['Employee number', 'Name', 'Team', ...queues.map((q) => `${q.name} %`), 'Total %'].map(cell).join(',')];
    for (const p of people) {
      const m = by.get(p.id) ?? new Map<string, number>();
      const total = Math.round([...m.values()].reduce((t, v) => t + v, 0) * 100) / 100;
      lines.push([p.employeeNumber, `${p.firstName} ${p.lastName}`, p.teamName ?? '', ...queues.map((q) => m.get(q.id) ?? ''), total || ''].map(cell).join(','));
    }
    await audit(tx, me(req), req, { action: 'EXPORT', entityType: 'WFM_GROUP', entityId: id, entityName: g.name, diffSummary: `Allocation of agents' time exported (${people.length} people)` });
    return { name: g.name, csv: lines.join('\r\n') + '\r\n' };
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="allocation-${out.name.replace(/[^A-Za-z0-9._-]+/g, '-')}.csv"`);
  res.send('\uFEFF' + out.csv);
});

/** Replace each named person's split in this group. */
async function setSplits(tx: Tx, p: ReturnType<typeof me>, req: any, groupId: string, entries: { employeeId: string; split: SplitIn[] }[]) {
  const { g, queues } = await loadGroup(tx, groupId);
  needEnabled(g);
  const ids = new Set(queues.map((x) => x.id));
  const name = (id: string) => queues.find((x) => x.id === id)?.name ?? 'That queue';
  const eligible = new Set((await tx.q<{ id: string }>(`SELECT e.id FROM employees e WHERE e.tenant_id = :t AND e.id = ANY($1::uuid[]) AND e.eligible_group_ids @> ARRAY[$2::uuid] AND ${ALIVE}`, [entries.map((e) => e.employeeId), groupId])).map((r) => r.id));
  const checked: { employeeId: string; split: SplitIn[] }[] = [];
  for (const e of entries) {
    if (!eligible.has(e.employeeId)) throw bad('Someone chosen is not in this group, so they cannot be given a share of its queues.');
    const r = checkSplit(e.split, ids, name);
    if (!r.ok) throw bad(r.message);
    checked.push({ employeeId: e.employeeId, split: r.split });
  }
  await tx.exec('DELETE FROM agent_queue_allocation WHERE tenant_id = :t AND wfm_group_id = $1 AND employee_id = ANY($2::uuid[])', [groupId, checked.map((c) => c.employeeId)]);
  const flat = checked.flatMap((c) => c.split.map((s) => ({ employeeId: c.employeeId, ...s })));
  if (flat.length) {
    await tx.exec(
      `INSERT INTO agent_queue_allocation (tenant_id, wfm_group_id, employee_id, queue_id, percent, updated_by)
       SELECT :t, $1, * FROM unnest($2::uuid[], $3::uuid[], $4::numeric[], $5::text[])`,
      [groupId, flat.map((f) => f.employeeId), flat.map((f) => f.queueId), flat.map((f) => f.percent), flat.map(() => p.name)]);
  }
  const cleared = checked.filter((c) => c.split.length === 0).length;
  await audit(tx, p, req, { action: 'UPDATE', entityType: 'WFM_GROUP', entityId: groupId, entityName: g.name, diffSummary: `Allocation of agents' time set for ${checked.length - cleared} ${checked.length - cleared === 1 ? 'person' : 'people'}${cleared ? `, cleared for ${cleared}` : ''}` });
  return { people: checked.length, cleared };
}

allocation.put('/groups/:id/allocation', requires('config:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ entries: z.array(z.object({ employeeId: uuid, split: Split })).min(1).max(200) }), req.body);
  res.json(await withTenant(p.tenantId, (tx) => setSplits(tx, p, req, id, b.entries)));
});

allocation.post('/groups/:id/allocation/apply', requires('config:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ employeeIds: z.array(uuid).max(5000).default([]), teamIds: z.array(uuid).max(200).default([]), split: Split })
    .refine((x) => x.employeeIds.length + x.teamIds.length > 0, { message: 'Choose at least one person or team.' }), req.body);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const fromTeams = b.teamIds.length ? (await tx.q<{ id: string }>(`SELECT e.id FROM employees e WHERE e.tenant_id = :t AND e.team_id = ANY($1::uuid[]) AND e.eligible_group_ids @> ARRAY[$2::uuid] AND ${ALIVE}`, [b.teamIds, id])).map((r) => r.id) : [];
    const everyone = [...new Set([...b.employeeIds, ...fromTeams])];
    if (!everyone.length) throw bad('Nobody in those teams is in this group.');
    let done = { people: 0, cleared: 0 };
    for (let i = 0; i < everyone.length; i += 500) {
      const r = await setSplits(tx, p, req, id, everyone.slice(i, i + 500).map((employeeId) => ({ employeeId, split: b.split })));
      done = { people: done.people + r.people, cleared: done.cleared + r.cleared };
    }
    return done;
  }));
});
