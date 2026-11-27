/**
 * Organizational groups: a named bundle of scheduling groups and people that cuts across the scheduling groups, for organising people and for
 * reporting. Its queues are the queues of its scheduling groups; its agents and supervisors are the people added by name plus everyone eligible
 * for one of its groups, split by the supervisor/manager mark.
 *   GET    /config/org-groups                list with the four counts, search, sort, paging
 *   GET    /config/org-groups/:id            one bundle: its groups, queues and the people added by name
 *   GET    /config/org-groups/:id/people     everyone in it, with search and a role filter
 *   POST   /config/org-groups                create
 *   PUT    /config/org-groups/:id            change the name, description, groups and people added by name
 *   DELETE /config/org-groups/:id?reason=    delete (nothing else depends on one yet)
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { dropUserScope, me, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, conflict, notFound, parse } from '../http.ts';

export const orgGroups = Router();
const uuid = z.string().uuid();
const ALIVE = `e.status <> 'TERMINATED'`;

/** Everyone in the given bundles, once each per bundle: eligible for one of its groups, or added by name. */
const MEMBERS = `
  SELECT ogg.org_group_id, e.id AS employee_id, (e.is_supervisor OR e.is_manager) AS lead, false AS named
    FROM org_group_groups ogg JOIN employees e ON e.tenant_id = :t AND e.eligible_group_ids @> ARRAY[ogg.wfm_group_id] AND ${ALIVE}
   WHERE ogg.tenant_id = :t AND ogg.org_group_id = ANY($1::uuid[])
  UNION
  SELECT p.org_group_id, e.id, (e.is_supervisor OR e.is_manager), true
    FROM org_group_people p JOIN employees e ON e.id = p.employee_id AND ${ALIVE}
   WHERE p.tenant_id = :t AND p.org_group_id = ANY($1::uuid[])`;

async function counts(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, { schedulingGroups: number; queues: number; agents: number; supervisors: number }>();
  const groups = await tx.q<any>('SELECT org_group_id, count(*)::int AS n FROM org_group_groups WHERE tenant_id = :t AND org_group_id = ANY($1::uuid[]) GROUP BY org_group_id', [ids]);
  const queues = await tx.q<any>('SELECT ogg.org_group_id, count(q.id)::int AS n FROM org_group_groups ogg JOIN queues q ON q.wfm_group_id = ogg.wfm_group_id WHERE ogg.tenant_id = :t AND ogg.org_group_id = ANY($1::uuid[]) GROUP BY ogg.org_group_id', [ids]);
  // a person who is in two of a bundle's groups, or is both named and in a group, counts once
  const people = await tx.q<any>(
    `SELECT org_group_id, count(*) FILTER (WHERE NOT lead)::int AS agents, count(*) FILTER (WHERE lead)::int AS supervisors
       FROM (SELECT DISTINCT ON (org_group_id, employee_id) org_group_id, employee_id, lead FROM (${MEMBERS}) m ORDER BY org_group_id, employee_id) d GROUP BY org_group_id`, [ids]);
  const out = new Map<string, { schedulingGroups: number; queues: number; agents: number; supervisors: number }>();
  for (const id of ids) out.set(id, { schedulingGroups: 0, queues: 0, agents: 0, supervisors: 0 });
  for (const r of groups) out.get(r.orgGroupId)!.schedulingGroups = r.n;
  for (const r of queues) out.get(r.orgGroupId)!.queues = r.n;
  for (const r of people) { const o = out.get(r.orgGroupId)!; o.agents = r.agents; o.supervisors = r.supervisors; }
  return out;
}

orgGroups.get('/org-groups', requires('config:read'), async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(80).default(''), sort: z.enum(['name', 'modified']).default('modified'), dir: z.enum(['asc', 'desc']).default('desc'), limit: z.coerce.number().int().min(1).max(200).default(15), offset: z.coerce.number().int().min(0).default(0) }), req.query);
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const where = `tenant_id = :t AND ($1::text = '' OR name ILIKE '%' || $1 || '%')`;
    const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM org_groups WHERE ${where}`, [q.q]))!.n;
    const order = `${q.sort === 'name' ? 'lower(name)' : 'updated_at'} ${q.dir === 'asc' ? 'ASC' : 'DESC'}, name`;
    const rows = await tx.q<any>(`SELECT id, name, description, updated_at FROM org_groups WHERE ${where} ORDER BY ${order} LIMIT $2 OFFSET $3`, [q.q, q.limit, q.offset]);
    const c = await counts(tx, rows.map((r) => r.id));
    return { total, limit: q.limit, offset: q.offset, items: rows.map((r) => ({ id: r.id, name: r.name, description: r.description, updatedAt: r.updatedAt, ...c.get(r.id)! })) };
  });
  res.json(out);
});

orgGroups.get('/org-groups/:id', requires('config:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    const g = await tx.one<any>('SELECT id, name, description, created_by, created_at, updated_at FROM org_groups WHERE tenant_id = :t AND id = $1', [id]);
    if (!g) throw notFound('Organizational group');
    const schedulingGroups = await tx.q<any>(
      `SELECT w.id, w.name, w.status, (SELECT count(*)::int FROM queues q WHERE q.wfm_group_id = w.id) AS queues, coalesce(gp.people, 0)::int AS people
         FROM org_group_groups ogg JOIN wfm_groups w ON w.id = ogg.wfm_group_id LEFT JOIN group_people gp ON gp.group_id = w.id WHERE ogg.tenant_id = :t AND ogg.org_group_id = $1 ORDER BY w.name`, [id]);
    const queues = await tx.q<any>(
      `SELECT q.id, q.name, q.channel, w.name AS group_name FROM org_group_groups ogg JOIN queues q ON q.wfm_group_id = ogg.wfm_group_id JOIN wfm_groups w ON w.id = q.wfm_group_id
        WHERE ogg.tenant_id = :t AND ogg.org_group_id = $1 ORDER BY q.name`, [id]);
    const named = await tx.q<any>(
      `SELECT e.id, e.employee_number, e.first_name, e.last_name, (e.is_supervisor OR e.is_manager) AS lead FROM org_group_people p JOIN employees e ON e.id = p.employee_id
        WHERE p.tenant_id = :t AND p.org_group_id = $1 ORDER BY e.last_name, e.first_name LIMIT 5000`, [id]);
    const c = (await counts(tx, [id])).get(id)!;
    const limited = await tx.q<{ username: string; name: string }>(`SELECT u.username, u.display_name AS name FROM user_scopes x JOIN users u ON u.id = x.user_id WHERE x.tenant_id = :t AND x.scope_type = 'ORG_GROUP' AND x.scope_id = $1 ORDER BY u.username LIMIT 50`, [id]);
    return {
      limitedUsers: limited.map((u) => ({ username: u.username, name: u.name })),
      id: g.id, name: g.name, description: g.description, createdBy: g.createdBy, createdAt: g.createdAt, updatedAt: g.updatedAt, ...c,
      schedulingGroups: schedulingGroups.map((w) => ({ id: w.id, name: w.name, status: w.status, queues: w.queues, people: w.people })),
      queueList: queues.map((x) => ({ id: x.id, name: x.name, channel: x.channel, groupName: x.groupName })),
      namedPeople: named.map((e) => ({ id: e.id, employeeNumber: e.employeeNumber, name: `${e.firstName} ${e.lastName}`, lead: !!e.lead })),
    };
  }));
});

orgGroups.get('/org-groups/:id/people', requires('config:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const q = parse(z.object({ q: z.string().trim().max(80).default(''), role: z.enum(['all', 'agents', 'supervisors']).default('all'), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }), req.query);
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    if (!(await tx.one('SELECT 1 FROM org_groups WHERE tenant_id = :t AND id = $1', [id]))) throw notFound('Organizational group');
    const base = `SELECT DISTINCT ON (employee_id) employee_id, lead, named FROM (${MEMBERS}) m ORDER BY employee_id, named DESC`;
    const filt = `($2::text = '' OR concat_ws(' ', e.first_name, e.last_name, e.employee_number) ILIKE '%' || $2 || '%') AND ($3 = 'all' OR ($3 = 'agents' AND NOT d.lead) OR ($3 = 'supervisors' AND d.lead))`;
    const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${base}) d JOIN employees e ON e.id = d.employee_id WHERE ${filt}`, [[id], q.q, q.role]))!.n;
    const rows = await tx.q<any>(
      `SELECT e.id, e.employee_number, e.first_name, e.last_name, d.lead, d.named, t.name AS team_name FROM (${base}) d JOIN employees e ON e.id = d.employee_id LEFT JOIN teams t ON t.id = e.team_id
        WHERE ${filt} ORDER BY e.last_name, e.first_name LIMIT $4 OFFSET $5`, [[id], q.q, q.role, q.limit, q.offset]);
    return { total, limit: q.limit, offset: q.offset, items: rows.map((e) => ({ id: e.id, employeeNumber: e.employeeNumber, name: `${e.firstName} ${e.lastName}`, role: e.lead ? 'Supervisor' : 'Agent', named: !!e.named, teamName: e.teamName ?? null })) };
  }));
});

const Body = z.object({
  name: z.string().trim().min(1, 'Give the group a name.').max(80), description: z.string().trim().max(500).default(''),
  wfmGroupIds: z.array(uuid).max(500).default([]), employeeIds: z.array(uuid).max(5000).default([]),
});

async function check(tx: Tx, b: z.infer<typeof Body>) {
  if (b.wfmGroupIds.length) {
    const n = (await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM wfm_groups WHERE tenant_id = :t AND id = ANY($1::uuid[])', [b.wfmGroupIds]))!.n;
    if (n !== new Set(b.wfmGroupIds).size) throw bad('One of the scheduling groups chosen does not exist.');
  }
  if (b.employeeIds.length) {
    const n = (await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM employees WHERE tenant_id = :t AND id = ANY($1::uuid[])', [b.employeeIds]))!.n;
    if (n !== new Set(b.employeeIds).size) throw bad('One of the people chosen does not exist.');
  }
}
async function fill(tx: Tx, id: string, b: z.infer<typeof Body>) {
  await tx.exec('DELETE FROM org_group_groups WHERE tenant_id = :t AND org_group_id = $1', [id]);
  await tx.exec('DELETE FROM org_group_people WHERE tenant_id = :t AND org_group_id = $1', [id]);
  const gs = [...new Set(b.wfmGroupIds)], es = [...new Set(b.employeeIds)];
  if (gs.length) await tx.exec('INSERT INTO org_group_groups (tenant_id, org_group_id, wfm_group_id) SELECT :t, $1, unnest($2::uuid[])', [id, gs]);
  for (let i = 0; i < es.length; i += 2000) await tx.exec('INSERT INTO org_group_people (tenant_id, org_group_id, employee_id) SELECT :t, $1, unnest($2::uuid[])', [id, es.slice(i, i + 2000)]);
}
const taken = (name: string) => conflict(`There is already an organizational group called “${name}”. Choose another name.`);

orgGroups.post('/org-groups', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(Body, req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    await check(tx, b);
    if (await tx.one('SELECT 1 FROM org_groups WHERE tenant_id = :t AND lower(name) = lower($1)', [b.name])) throw taken(b.name);
    const g = await tx.one<{ id: string }>('INSERT INTO org_groups (tenant_id, name, description, created_by) VALUES (:t, $1, $2, $3) RETURNING id', [b.name, b.description, p.name]);
    await fill(tx, g!.id, b);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'ORG_GROUP', entityId: g!.id, entityName: b.name, diffSummary: `${b.wfmGroupIds.length} scheduling group(s), ${b.employeeIds.length} named people` });
    return { id: g!.id };
  });
  res.status(201).json(out);
});

orgGroups.put('/org-groups/:id', requires('config:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(Body, req.body);
  await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT name FROM org_groups WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Organizational group');
    await check(tx, b);
    if (await tx.one('SELECT 1 FROM org_groups WHERE tenant_id = :t AND lower(name) = lower($1) AND id <> $2', [b.name, id])) throw taken(b.name);
    await tx.exec('UPDATE org_groups SET name = $2, description = $3, updated_at = now() WHERE tenant_id = :t AND id = $1', [id, b.name, b.description]);
    await fill(tx, id, b);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'ORG_GROUP', entityId: id, entityName: b.name, diffSummary: `${b.wfmGroupIds.length} scheduling group(s), ${b.employeeIds.length} named people${before.name !== b.name ? `; renamed from ${before.name}` : ''}` });
    return tx.q<{ userId: string }>(`SELECT user_id FROM user_scopes WHERE tenant_id = :t AND scope_type = 'ORG_GROUP' AND scope_id = $1`, [id]);
  }).then(async (limited) => { for (const u of limited) await dropUserScope(p.tenantId, u.userId); });
  res.json({ ok: true });
});

orgGroups.delete('/org-groups/:id', requires('config:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), reason = parse(z.string().trim().min(3, 'Say why you are deleting this group.').max(300), req.query.reason);
  await withTenant(p.tenantId, async (tx) => {
    const g = await tx.one<any>('SELECT name FROM org_groups WHERE tenant_id = :t AND id = $1', [id]);
    if (!g) throw notFound('Organizational group');
    const limited = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM user_scopes WHERE tenant_id = :t AND scope_type = 'ORG_GROUP' AND scope_id = $1`, [id]))!.n;
    if (limited > 0) throw conflict(`${limited} ${limited === 1 ? 'user is' : 'users are'} limited to ${g.name}. Deleting it could widen what they see, so change their access in Users and roles first.`);
    await tx.exec('DELETE FROM org_groups WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'ORG_GROUP', entityId: id, entityName: g.name, reason });
  });
  res.json({ ok: true });
});
