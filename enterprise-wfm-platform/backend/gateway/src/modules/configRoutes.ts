/**
 * Configuration: WFM groups (queues that share one pool of agents, with their service targets) and queues.
 * JSON matches the front-end types (percentages as whole numbers, e.g. serviceLevelGoal = 80).
 */
import { normaliseNeeds } from './queueNeeds.ts';
import { CHANNELS, defaultConcurrency } from './channelDefaults.ts';
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, notFound, parse, conflict } from '../http.ts';
import { dropCache } from '../infra.ts';
import { ensureMarked, hhmm, slotOf } from './workforceRoutes.ts';
import { cleanAliases, impactChanges } from './groupRules.ts';
import { splitOvernightWindow } from './shiftZone.ts';

export const config = Router();

const code = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'GROUP';
const CH = CHANNELS;

const GroupBody = z.object({
  name: z.string().min(1).max(80), code: z.string().min(1).max(30).optional(), description: z.string().max(500).optional(),
  timezone: z.string().min(1).max(60).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  serviceLevelGoal: z.number().gt(0).lt(100).optional(), serviceLevelThresholdSec: z.number().int().positive().max(600).optional(),
  targetOccupancy: z.number().gt(30).lte(100).optional(), shrinkagePercent: z.number().min(0).max(90).optional(),
  chatEfficiency: z.number().min(0.3).max(1).optional(), historyStaleDays: z.number().int().min(1).max(60).optional(), agentCostPerHour: z.number().min(0).max(100000).nullable().optional(),
  method: z.enum(['erlang_c', 'erlang_a']).optional(), patienceSec: z.number().int().min(10).max(3600).optional(),
  blended: z.boolean().optional(), model: z.enum(['auto', 'snaive', 'wavg', 'ets', 'gbm', 'combo', 'croston', 'sarima', 'arima', 'lstm', 'mstl']).optional(),
  fteHoursWeek: z.number().min(10).max(60).optional(),
  channelTargets: z.record(z.enum(['VIDEO', 'CHAT', 'MESSAGING', 'SMS']), z.object({ answerSec: z.number().int().min(1).max(86400).optional(), serviceLevelGoal: z.number().min(1).max(99).optional() })).optional(),   // own answer-time target per live channel
  chatConcurrency: z.number().min(1).max(10).optional(),                // conversations one person holds at once in a new chat queue of this group
  messagingConcurrency: z.number().min(1).max(10).optional(),           // the same for a new messaging queue
  smsConcurrency: z.number().min(1).max(10).optional(),                 // ... a new SMS queue
  deferrableConcurrency: z.number().min(1).max(10).optional(),          // items one person works in parallel in a new email or work-item queue (1 = one at a time)
  allocationAdjust: z.boolean().optional(),                             // plan the people needed for the fixed allocation (off by default)
  allocationEnabled: z.boolean().optional(),                            // supervisors and admins may set what share of a person's planned work goes to each queue (information only)
  payWeekStart: z.number().int().min(0).max(6).nullable().optional(),   // null = use the company default
  weekendDays: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one weekend day').max(3, 'A weekend is at most three days').refine((a) => new Set(a).size === a.length, 'Each weekend day once').nullable().optional(),   // null = use the company's weekend
  siteId: z.string().uuid().nullable().optional(),                      // the site this group's people work at
  managerId: z.string().uuid().nullable().optional(),                   // who manages the group: gets what is escalated above the team supervisors
  defaultRotationRef: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]+$/, 'Choose a pattern from the list').nullable().optional(),   // the rotation pattern the group normally follows: a ready-made one's id or a library entry's id
  reason: z.string().trim().max(300).optional(),                        // why, when the change moves staffing or pay numbers
  acknowledge: z.boolean().optional(),                                  // yes, switch it off although a published schedule is still running
});
const validZone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const QueueBody = z.object({
  name: z.string().min(1).max(80), code: z.string().min(1).max(30).optional(), channel: z.enum(CH),
  wfmGroupId: z.string().uuid().nullable().optional(), ahtDefault: z.number().int().positive().max(7200).optional(),
  concurrency: z.number().min(1).max(10).optional(), openSlot: z.number().int().min(0).max(96).optional(), closeSlot: z.number().int().min(0).max(96).optional(),
  slaTargetSeconds: z.number().int().positive().optional(), slaTargetPercent: z.number().int().min(1).max(99).optional(),
  turnaroundHours: z.number().int().min(0).max(720).optional(),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),   // other names this queue has in the phone system or in files; an import row naming one lands here
  skillId: z.string().uuid().nullable().optional(),    // one skill, level 1: kept for older callers; `skills` is the full form
  skills: z.array(z.object({ skillId: z.string().uuid(), minProficiency: z.number().int().min(1).max(5) })).max(5).optional(),
  skillMatch: z.enum(['ALL', 'ANY']).optional(),   // all of the skills below, or any one of them
  // everything this queue's contacts need, each at a minimum level; kinds of work with different needs are staffed need by need
  volumeBasis: z.enum(['OFFERED', 'ANSWERED']).optional(),   // whether history volume counts every call that arrived, or only the answered ones (abandoned callers are then added back)
  shapeFromQueueId: z.string().uuid().nullable().optional(),   // a new queue borrows this queue's pattern through the day until it has enough history of its own
  abandonRepeatPct: z.number().int().min(0).max(100).optional(),   // share of abandoned callers who ring again, so are already counted
});

export const groupDto = (g: any, queues: any[], cats: { name: string; pct: number }[] = []) => ({
  id: g.id, tenantId: g.tenantId, name: g.name, code: g.code, description: g.description, timezone: g.timezone, status: g.status, channelTargets: g.channelTargets ?? {}, allocationEnabled: !!g.allocationEnabled, allocationAdjust: !!g.allocationAdjust, chatConcurrency: Number(g.chatConcurrency ?? 2), messagingConcurrency: Number(g.messagingConcurrency ?? 3), smsConcurrency: Number(g.smsConcurrency ?? 4), deferrableConcurrency: Number(g.deferrableConcurrency ?? 1), siteId: g.siteId ?? null, managerId: g.managerId ?? null, managerName: g.managerName ?? null, defaultRotationRef: g.defaultRotationRef ?? null,
  queueIds: queues.map((q) => q.id), queueNames: queues.map((q) => q.name), channels: [...new Set(queues.map((q) => q.channel))], agentCount: 0,
  serviceLevelGoal: Math.round(g.serviceLevel * 100), serviceLevelThresholdSec: g.answerSec, targetOccupancy: Math.round(g.occupancyCap * 100),
  shrinkagePercent: Math.round(g.shrinkage * 100), chatEfficiency: Number(g.chatEfficiency ?? 0.85), method: g.method, patienceSec: g.patienceSec, blended: g.blended, model: g.model, fteHoursWeek: g.fteHoursWeek, payWeekStart: (g.payWeekStart ?? null) as number | null, weekendDays: Array.isArray(g.weekendDays) ? (g.weekendDays as unknown[]).map(Number).sort((a, c) => a - c) : null,
  shrinkageSource: cats.length ? 'CATEGORIES' : 'FLAT', shrinkageEffectivePercent: cats.length ? Math.round(Math.min(90, cats.reduce((t, c) => t + c.pct, 0)) * 10) / 10 : Math.round(g.shrinkage * 1000) / 10, shrinkageCategories: cats.map((c) => ({ name: c.name, pct: c.pct })),
  historyStaleDays: Number(g.historyStaleDays ?? 3), agentCostPerHour: g.agentCostPerHour == null ? null : Number(g.agentCostPerHour), createdAt: g.createdAt, updatedAt: g.updatedAt,
});
export const queueDto = (q: any) => ({
  id: q.id, name: q.name, code: q.code, channel: q.channel, skillMatch: q.skillMatch ?? 'ALL', wfmGroupId: q.wfmGroupId, slaTargetSeconds: q.slaTargetSeconds, slaTargetPercent: q.slaTargetPercent,
  ahtDefault: q.ahtDefault, concurrency: q.concurrency, openSlot: q.openSlot, closeSlot: q.closeSlot, turnaroundHours: q.turnaroundHours ?? null, skillId: q.skillId ?? null, skills: (q.skills ?? []) as { skillId: string; name: string; minProficiency: number }[],
  volumeBasis: q.volumeBasis ?? 'OFFERED', abandonRepeatPct: q.abandonRepeatPct ?? 0, shapeFromQueueId: q.shapeFromQueueId ?? null, aliases: (q.aliases ?? []) as string[],
});

export async function loadGroups(tx: Tx, id?: string) {
  const groups = await tx.q<any>(`SELECT g.*, e.first_name || ' ' || e.last_name AS manager_name FROM wfm_groups g LEFT JOIN employees e ON e.id = g.manager_id WHERE g.tenant_id = :t ${id ? 'AND g.id = $1' : ''} ORDER BY g.name`, id ? [id] : []);
  const queues = await tx.q<any>('SELECT * FROM queues WHERE tenant_id = :t ORDER BY name');
  const cats = await tx.q<any>('SELECT wfm_group_id, name, pct::float8 AS pct FROM shrinkage_categories WHERE tenant_id = :t ORDER BY sort, name');
  return groups.map((g) => groupDto(g, queues.filter((q) => q.wfmGroupId === g.id), cats.filter((c) => c.wfmGroupId === g.id)));
}

config.get('/groups', requires('config:read'), async (req, res) => {
  res.json(await withTenant(me(req).tenantId, (tx) => loadGroups(tx)));
});
config.get('/groups/:id', requires('config:read'), async (req, res) => {
  const [g] = await withTenant(me(req).tenantId, (tx) => loadGroups(tx, String(req.params.id)));
  if (!g) throw notFound('WFM group');
  res.json(g);
});

/** Names a new group or queue must not collide with, said in plain words instead of a database error. */
async function ensureFreeName(tx: Tx, table: 'wfm_groups' | 'queues', name: string, selfId: string | null, what: string) {
  const hit = await tx.one<{ name: string }>(`SELECT name FROM ${table} WHERE tenant_id = :t AND lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2)`, [name, selfId]);
  if (hit) throw conflict(`A ${what} named "${hit.name}" already exists. Choose another name.`);
}
/** A library id has to exist in this organisation; a ready-made pattern's short id is checked by the screen that offers them. */
async function ensureRotationRef(tx: Tx, ref: string | null | undefined) {
  if (ref && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref) && !(await tx.one('SELECT 1 FROM rotation_templates WHERE tenant_id = :t AND id = $1', [ref]))) throw bad('That pattern is no longer in the library.');
}
async function ensureSite(tx: Tx, siteId: string | null | undefined) {
  if (siteId && !(await tx.one("SELECT 1 FROM sites WHERE tenant_id = :t AND id = $1 AND status = 'ACTIVE'", [siteId]))) throw bad('That site does not exist or is closed.');
}

config.post('/groups', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(GroupBody, req.body);
  if (b.timezone && !validZone(b.timezone)) throw bad(`'${b.timezone}' is not a time zone (for example Asia/Kolkata or Europe/London).`);
  const out = await withTenant(p.tenantId, async (tx) => {
    await ensureFreeName(tx, 'wfm_groups', b.name.trim(), null, 'WFM group');
    await ensureSite(tx, b.siteId);
    await ensureMarked(tx, b.managerId, 'is_manager', 'group manager');
    await ensureRotationRef(tx, b.defaultRotationRef);
    const tz = (await tx.one<{ timezone: string }>('SELECT timezone FROM tenants WHERE id = :t'))?.timezone ?? 'UTC';
    const g = await tx.one<any>(
      `INSERT INTO wfm_groups (tenant_id, name, code, description, timezone, service_level, answer_sec, shrinkage, occupancy_cap, method, patience_sec, blended, model, fte_hours_week, pay_week_start, site_id, manager_id, default_rotation_ref, chat_efficiency, weekend_days)
       VALUES (:t, $1, $2, $3, $4, coalesce($5, 80)/100.0, coalesce($6, 20), coalesce($7, 30)/100.0, coalesce($8, 85)/100.0, coalesce($9, 'erlang_c'), coalesce($10, 120), coalesce($11, false), coalesce($12, 'auto'), coalesce($13, 40), $14, $15::uuid, $16::uuid, $17, coalesce($18, 0.85), $19::smallint[])
       RETURNING id`,
      [b.name.trim(), b.code ?? code(b.name), b.description ?? '', b.timezone ?? tz, b.serviceLevelGoal ?? null, b.serviceLevelThresholdSec ?? null, b.shrinkagePercent ?? null,
        b.targetOccupancy ?? null, b.method ?? null, b.patienceSec ?? null, b.blended ?? null, b.model ?? null, b.fteHoursWeek ?? null, b.payWeekStart ?? null, b.siteId ?? null, b.managerId ?? null, b.defaultRotationRef ?? null, b.chatEfficiency ?? null, b.weekendDays ? [...b.weekendDays].sort((a, c) => a - c) : null]);
    if (b.allocationEnabled !== undefined) await tx.exec('UPDATE wfm_groups SET allocation_enabled = $2 WHERE tenant_id = :t AND id = $1', [g!.id, b.allocationEnabled]);
    if (b.allocationAdjust !== undefined) await tx.exec('UPDATE wfm_groups SET allocation_adjust = $2 WHERE tenant_id = :t AND id = $1', [g!.id, b.allocationAdjust]);
    if (b.channelTargets !== undefined) await tx.exec('UPDATE wfm_groups SET channel_targets = $2 WHERE tenant_id = :t AND id = $1', [g!.id, JSON.stringify(b.channelTargets)]);
    if ([b.chatConcurrency, b.messagingConcurrency, b.smsConcurrency, b.deferrableConcurrency].some((v) => v !== undefined)) await tx.exec('UPDATE wfm_groups SET chat_concurrency = coalesce($2::numeric, chat_concurrency), messaging_concurrency = coalesce($3::numeric, messaging_concurrency), sms_concurrency = coalesce($4::numeric, sms_concurrency), deferrable_concurrency = coalesce($5::numeric, deferrable_concurrency) WHERE tenant_id = :t AND id = $1', [g!.id, b.chatConcurrency ?? null, b.messagingConcurrency ?? null, b.smsConcurrency ?? null, b.deferrableConcurrency ?? null]);
    const [dto] = await loadGroups(tx, g!.id);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'WFM_GROUP', entityId: g!.id, entityName: b.name, after: dto, reason: b.reason });
    return dto;
  });
  res.status(201).json(out);
});

config.put('/groups/:id', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(GroupBody.partial(), req.body), id = String(req.params.id);
  if (b.timezone && !validZone(b.timezone)) throw bad(`'${b.timezone}' is not a time zone (for example Asia/Kolkata or Europe/London).`);
  const out = await withTenant(p.tenantId, async (tx) => {
    const [before] = await loadGroups(tx, id);
    if (!before) throw notFound('WFM group');
    // a change that moves staffing numbers, weekly hour counts or what existing schedules mean needs a reason on record
    const moved = impactChanges(before, b as Record<string, unknown>);
    if (moved.length && (b.reason ?? '').length < 3) throw bad(`Say why you are changing the ${moved.join(', ')}: staffing numbers and weekly hours depend on it.`);
    if (b.name && b.name.trim().toLowerCase() !== before.name.toLowerCase()) await ensureFreeName(tx, 'wfm_groups', b.name.trim(), id, 'WFM group');
    if (b.siteId !== undefined) await ensureSite(tx, b.siteId);
    if (b.managerId !== undefined && b.managerId !== before.managerId) await ensureMarked(tx, b.managerId, 'is_manager', 'group manager');
    if (b.defaultRotationRef !== undefined) await ensureRotationRef(tx, b.defaultRotationRef);
    if (b.status === 'INACTIVE' && before.status !== 'INACTIVE' && !b.acknowledge) {
      const live = await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM schedule_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND status = 'PUBLISHED' AND period_end >= current_date`, [id]);
      if (live && live.n > 0) throw conflict(`${before.name} still has ${live.n} published schedule${live.n === 1 ? '' : 's'} running now or in the future. Switching the group off keeps them but stops new forecasts and schedules; confirm to go on.`);
    }
    await tx.exec(
      `UPDATE wfm_groups SET name = coalesce($2, name), description = coalesce($3, description), timezone = coalesce($4, timezone), status = coalesce($5, status),
         service_level = coalesce($6::numeric / 100, service_level), answer_sec = coalesce($7, answer_sec), shrinkage = coalesce($8::numeric / 100, shrinkage),
         occupancy_cap = coalesce($9::numeric / 100, occupancy_cap), method = coalesce($10, method), patience_sec = coalesce($11, patience_sec),
         blended = coalesce($12, blended), model = coalesce($13, model), fte_hours_week = coalesce($14, fte_hours_week), pay_week_start = CASE WHEN $15::boolean THEN $16::smallint ELSE pay_week_start END,
         site_id = CASE WHEN $17::boolean THEN $18::uuid ELSE site_id END, manager_id = CASE WHEN $19::boolean THEN $20::uuid ELSE manager_id END, default_rotation_ref = CASE WHEN $21::boolean THEN $22 ELSE default_rotation_ref END, chat_efficiency = coalesce($23, chat_efficiency), history_stale_days = coalesce($24::int, history_stale_days), agent_cost_per_hour = CASE WHEN $25::boolean THEN $26::numeric ELSE agent_cost_per_hour END, weekend_days = CASE WHEN $27::boolean THEN $28::smallint[] ELSE weekend_days END, updated_at = now()
       WHERE tenant_id = :t AND id = $1`,
      [id, b.name?.trim() ?? null, b.description ?? null, b.timezone ?? null, b.status ?? null, b.serviceLevelGoal ?? null, b.serviceLevelThresholdSec ?? null, b.shrinkagePercent ?? null,
        b.targetOccupancy ?? null, b.method ?? null, b.patienceSec ?? null, b.blended ?? null, b.model ?? null, b.fteHoursWeek ?? null, 'payWeekStart' in b, b.payWeekStart ?? null,
        b.siteId !== undefined, b.siteId ?? null, b.managerId !== undefined, b.managerId ?? null, b.defaultRotationRef !== undefined, b.defaultRotationRef ?? null, b.chatEfficiency ?? null, b.historyStaleDays ?? null, b.agentCostPerHour !== undefined, b.agentCostPerHour ?? null, 'weekendDays' in b, b.weekendDays ? [...b.weekendDays].sort((a, c) => a - c) : null]);
    if (b.allocationEnabled !== undefined) await tx.exec('UPDATE wfm_groups SET allocation_enabled = $2 WHERE tenant_id = :t AND id = $1', [id, b.allocationEnabled]);
    if (b.allocationAdjust !== undefined) await tx.exec('UPDATE wfm_groups SET allocation_adjust = $2 WHERE tenant_id = :t AND id = $1', [id, b.allocationAdjust]);
    if (b.channelTargets !== undefined) await tx.exec('UPDATE wfm_groups SET channel_targets = $2 WHERE tenant_id = :t AND id = $1', [id, JSON.stringify(b.channelTargets)]);
    if ([b.chatConcurrency, b.messagingConcurrency, b.smsConcurrency, b.deferrableConcurrency].some((v) => v !== undefined)) await tx.exec('UPDATE wfm_groups SET chat_concurrency = coalesce($2::numeric, chat_concurrency), messaging_concurrency = coalesce($3::numeric, messaging_concurrency), sms_concurrency = coalesce($4::numeric, sms_concurrency), deferrable_concurrency = coalesce($5::numeric, deferrable_concurrency) WHERE tenant_id = :t AND id = $1', [id, b.chatConcurrency ?? null, b.messagingConcurrency ?? null, b.smsConcurrency ?? null, b.deferrableConcurrency ?? null]);
    const [after] = await loadGroups(tx, id);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'WFM_GROUP', entityId: id, entityName: after.name, before, after, reason: b.reason || undefined, diffSummary: moved.length ? `Changed ${moved.join(', ')}` : undefined });
    return after;
  });
  await dropCache(p.tenantId, 'fv:*'); // staffing depends on the group's targets
  res.json(out);
});

// ---------------------------------------------------------------- shrinkage categories (breaks, training, absence, ...)

const ShrinkageCategoryBody = z.object({ name: z.string().min(1).max(60), pct: z.number().min(0).max(90) });
const shrinkageCategoryDto = (c: any) => ({ id: c.id, name: c.name, pct: +c.pct, sort: c.sort });

async function shrinkageTotal(tx: Tx, groupId: string, excludeId?: string): Promise<number> {
  const rows = await tx.q<{ id: string; pct: number }>('SELECT id, pct::float8 AS pct FROM shrinkage_categories WHERE tenant_id = :t AND wfm_group_id = $1', [groupId]);
  return rows.filter((r) => r.id !== excludeId).reduce((s, r) => s + r.pct, 0);
}

config.get('/groups/:id/shrinkage-categories', requires('config:read'), async (req, res) => {
  const id = String(req.params.id);
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    const [g] = await loadGroups(tx, id); if (!g) throw notFound('WFM group');
    return (await tx.q<any>('SELECT * FROM shrinkage_categories WHERE tenant_id = :t AND wfm_group_id = $1 ORDER BY sort, name', [id])).map(shrinkageCategoryDto);
  }));
});
config.post('/groups/:id/shrinkage-categories', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), b = parse(ShrinkageCategoryBody, req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const [g] = await loadGroups(tx, id); if (!g) throw notFound('WFM group');
    const total = await shrinkageTotal(tx, id);
    if (total + b.pct > 90) throw bad(`Categories would total ${Math.round(total + b.pct)}% -- the same 90% cap as the flat shrinkage field applies to the sum.`);
    const sort = (await tx.one<{ n: number }>('SELECT coalesce(max(sort), -1) + 1 AS n FROM shrinkage_categories WHERE tenant_id = :t AND wfm_group_id = $1', [id]))!.n;
    const c = await tx.one<any>('INSERT INTO shrinkage_categories (tenant_id, wfm_group_id, name, pct, sort) VALUES (:t, $1, $2, $3, $4) RETURNING *', [id, b.name, b.pct, sort]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'SHRINKAGE_CATEGORY', entityId: c!.id, entityName: b.name, after: b });
    return shrinkageCategoryDto(c);
  });
  await dropCache(p.tenantId, 'fv:*'); // staffing depends on effective shrinkage
  res.status(201).json(out);
});
config.put('/groups/:id/shrinkage-categories/:catId', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), catId = String(req.params.catId), b = parse(ShrinkageCategoryBody.partial(), req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM shrinkage_categories WHERE tenant_id = :t AND id = $1 AND wfm_group_id = $2', [catId, id]);
    if (!before) throw notFound('Shrinkage category');
    if (b.pct !== undefined) {
      const total = await shrinkageTotal(tx, id, catId);
      if (total + b.pct > 90) throw bad(`Categories would total ${Math.round(total + b.pct)}% -- the same 90% cap as the flat shrinkage field applies to the sum.`);
    }
    const c = await tx.one<any>('UPDATE shrinkage_categories SET name = coalesce($3, name), pct = coalesce($4, pct) WHERE tenant_id = :t AND id = $1 AND wfm_group_id = $2 RETURNING *', [catId, id, b.name ?? null, b.pct ?? null]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SHRINKAGE_CATEGORY', entityId: catId, entityName: c.name, before, after: c });
    return shrinkageCategoryDto(c);
  });
  await dropCache(p.tenantId, 'fv:*');
  await dropCache(p.tenantId, 'holdout:*');   // the history check reads queue settings
  res.json(out);
});
config.delete('/groups/:id/shrinkage-categories/:catId', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), catId = String(req.params.catId);
  await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM shrinkage_categories WHERE tenant_id = :t AND id = $1 AND wfm_group_id = $2', [catId, id]);
    if (!before) throw notFound('Shrinkage category');
    await tx.exec('DELETE FROM shrinkage_categories WHERE tenant_id = :t AND id = $1', [catId]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'SHRINKAGE_CATEGORY', entityId: catId, entityName: before.name, before });
  });
  await dropCache(p.tenantId, 'fv:*');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- manual coverage windows (schedule generation without a forecast)

const CoverageWindowBody = z.object({ dayOfWeek: z.number().int().min(0).max(6), startTime: z.string(), endTime: z.string(), headcount: z.number().int().min(0).max(500), kind: z.enum(['MANUAL', 'DEFAULT', 'FLOOR']).default('MANUAL') });
const coverageWindowDto = (w: any) => ({ id: w.id, dayOfWeek: w.dayOfWeek, startTime: hhmm(w.startSlot), endTime: w.endSlot >= 96 ? '24:00' : hhmm(w.endSlot), headcount: w.headcount, kind: w.kind ?? 'MANUAL' });

/** The three kinds of weekly window: MANUAL (a schedule with no forecast), DEFAULT (hours that are not forecast), FLOOR (the least the plan may go to). */
config.get('/groups/:id/coverage-windows', requires('config:read'), async (req, res) => {
  const id = String(req.params.id);
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    const [g] = await loadGroups(tx, id); if (!g) throw notFound('WFM group');
    const kind = ['MANUAL', 'DEFAULT', 'FLOOR'].includes(String(req.query.kind)) ? String(req.query.kind) : 'MANUAL';
    return (await tx.q<any>('SELECT * FROM coverage_windows WHERE tenant_id = :t AND wfm_group_id = $1 AND kind = $2 ORDER BY day_of_week, start_slot', [id, kind])).map(coverageWindowDto);
  }));
});
config.post('/groups/:id/coverage-windows', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), b = parse(CoverageWindowBody, req.body);
  const startSlot = slotOf(b.startTime), endSlot = b.endTime === '24:00' ? 96 : slotOf(b.endTime);
  // an end at or before the start means the window runs through midnight (22:00 to 06:00): kept as tonight plus the next morning, which is how a day-by-day plan reads it
  const pieces = Number.isNaN(startSlot) || Number.isNaN(endSlot) ? [] : splitOvernightWindow(b.dayOfWeek, startSlot, endSlot);
  if (!pieces.length) throw bad(`Window ${b.startTime}-${b.endTime}: use HH:MM, and an end that differs from the start (an end before the start means the window runs through midnight)`);
  const out = await withTenant(p.tenantId, async (tx) => {
    const [g] = await loadGroups(tx, id); if (!g) throw notFound('WFM group');
    const made: any[] = [];
    for (const pc of pieces) made.push(await tx.one<any>('INSERT INTO coverage_windows (tenant_id, wfm_group_id, day_of_week, start_slot, end_slot, headcount, kind) VALUES (:t, $1, $2, $3, $4, $5, $6) RETURNING *',
      [id, pc.dayOfWeek, pc.startSlot, pc.endSlot, b.headcount, b.kind]));
    const w = made[0];
    await audit(tx, p, req, { action: 'CREATE', entityType: 'COVERAGE_WINDOW', entityId: w!.id, entityName: `${g.name}: ${b.kind.toLowerCase()} ${b.startTime}-${b.endTime}`, after: b });
    return { ...coverageWindowDto(w), pieces: made.map(coverageWindowDto) };
  });
  await dropCache(p.tenantId, 'sched:*');
  res.status(201).json(out);
});
config.delete('/groups/:id/coverage-windows/:windowId', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), windowId = String(req.params.windowId);
  await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM coverage_windows WHERE tenant_id = :t AND id = $1 AND wfm_group_id = $2', [windowId, id]);
    if (!before) throw notFound('Coverage window');
    await tx.exec('DELETE FROM coverage_windows WHERE tenant_id = :t AND id = $1', [windowId]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'COVERAGE_WINDOW', entityId: windowId, entityName: `${hhmm(before.startSlot)}-${before.endSlot >= 96 ? '24:00' : hhmm(before.endSlot)}`, before: coverageWindowDto(before) });
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- queues

/** An alias may not already be the name, code or alias of another queue: an import row has to land on exactly one. */
export async function ensureFreeAliases(tx: Tx, aliases: string[], selfId: string | null) {
  if (!aliases.length) return;
  const low = aliases.map((a) => a.toLowerCase());
  const hit = await tx.one<{ name: string; alias: string }>(
    `SELECT q.name, a AS alias FROM queues q, LATERAL unnest(ARRAY[q.name, q.code] || q.aliases) AS a
     WHERE q.tenant_id = :t AND ($2::uuid IS NULL OR q.id <> $2) AND lower(a) = ANY($1::text[]) LIMIT 1`, [low, selfId]);
  if (hit) throw conflict(`"${hit.alias}" already belongs to the queue "${hit.name}". A file row has to match one queue only.`);
}

/** The skills each queue needs, read onto the queue rows. */
async function attachSkills(tx: Tx, rows: any[]) {
  if (!rows.length) return rows;
  const s = await tx.q<any>('SELECT qs.queue_id, qs.skill_id, k.name, qs.min_proficiency FROM queue_skills qs JOIN skills k ON k.id = qs.skill_id WHERE qs.tenant_id = :t AND qs.queue_id = ANY($1::uuid[]) ORDER BY k.name', [rows.map((r) => r.id)]);
  const by = new Map<string, any[]>();
  for (const x of s) (by.get(x.queueId) ?? by.set(x.queueId, []).get(x.queueId)!).push({ skillId: x.skillId, name: x.name, minProficiency: x.minProficiency });
  for (const r of rows) r.skills = by.get(r.id) ?? [];
  return rows;
}
/** Replace what a queue needs. Checked first: the skills exist, none twice, levels 1 to 5, at most five. `skills` columns stay in step: the first skill is mirrored on the queue row. */
async function setNeeds(tx: Tx, queueId: string, input: { skillId: string; minProficiency: number }[]) {
  const ids = [...new Set(input.map((n) => n.skillId))];
  const found = ids.length ? await tx.q<{ id: string; name: string }>('SELECT id, name FROM skills WHERE tenant_id = :t AND id = ANY($1::uuid[])', [ids]) : [];
  if (found.length !== ids.length) throw bad('One of those skills does not exist.');
  const r = normaliseNeeds(input, (id) => found.find((f) => f.id === id)?.name ?? 'That skill');
  if (!r.ok) throw bad(r.message);
  await tx.exec('DELETE FROM queue_skills WHERE tenant_id = :t AND queue_id = $1', [queueId]);
  if (r.needs.length) await tx.exec('INSERT INTO queue_skills (tenant_id, queue_id, skill_id, min_proficiency) SELECT :t, $1, * FROM unnest($2::uuid[], $3::int[])', [queueId, r.needs.map((n) => n.skillId), r.needs.map((n) => n.minProficiency)]);
  await tx.exec('UPDATE queues SET skill_id = $2::uuid WHERE tenant_id = :t AND id = $1', [queueId, input[0]?.skillId ?? null]);
}
const needsOf = (b: { skills?: { skillId: string; minProficiency: number }[]; skillId?: string | null }) => b.skills ?? (b.skillId ? [{ skillId: b.skillId, minProficiency: 1 }] : []);

config.get('/queues', requires('config:read'), async (req, res) => {
  res.json((await withTenant(me(req).tenantId, async (tx) => attachSkills(tx, await tx.q<any>('SELECT * FROM queues WHERE tenant_id = :t ORDER BY name')))).map(queueDto));
});

config.post('/queues', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(QueueBody, req.body);
  if (b.openSlot !== undefined && b.closeSlot !== undefined && b.closeSlot <= b.openSlot) throw bad('closeSlot must be after openSlot');
  const out = await withTenant(p.tenantId, async (tx) => {
    await ensureFreeName(tx, 'queues', b.name.trim(), null, 'queue');
    const aliases = cleanAliases(b.aliases);
    await ensureFreeAliases(tx, [b.name.trim(), ...aliases], null);
    const grp = b.wfmGroupId ? await tx.one<any>('SELECT chat_concurrency, messaging_concurrency, sms_concurrency, deferrable_concurrency FROM wfm_groups WHERE tenant_id = :t AND id = $1', [b.wfmGroupId]) : null;
    const q = await tx.one<any>(
      `INSERT INTO queues (tenant_id, wfm_group_id, name, code, channel, aht_default, concurrency, open_slot, close_slot, sla_target_seconds, sla_target_percent, turnaround_hours, skill_id, volume_basis, abandon_repeat_pct, aliases)
       VALUES (:t, $1::uuid, $2, $3, $4, coalesce($5::int, 300), coalesce($6::numeric, $7::numeric), coalesce($8::int, 0), coalesce($9::int, 96), coalesce($10::int, 20), coalesce($11::int, 80), $12::int, $13::uuid, coalesce($14::text, 'OFFERED'), coalesce($15::int, 0), $16::text[]) RETURNING *`,
      [b.wfmGroupId ?? null, b.name.trim(), b.code ?? code(b.name), b.channel, b.ahtDefault ?? null, b.concurrency ?? null, defaultConcurrency(b.channel, grp),
        b.openSlot ?? null, b.closeSlot ?? null, b.slaTargetSeconds ?? null, b.slaTargetPercent ?? null, b.turnaroundHours ?? null, b.skillId ?? null, b.volumeBasis ?? null, b.abandonRepeatPct ?? null, aliases]);
    await setNeeds(tx, q!.id, needsOf(b));
    if (b.skillMatch) await tx.exec('UPDATE queues SET skill_match = $2 WHERE tenant_id = :t AND id = $1', [q!.id, b.skillMatch]);
    await attachSkills(tx, [q]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'QUEUE', entityId: q!.id, entityName: b.name, after: queueDto(q) });
    return queueDto(q);
  });
  res.status(201).json(out);
});

config.put('/queues/:id', requires('config:write'), async (req, res) => {
  const p = me(req), b = parse(QueueBody.partial(), req.body), id = String(req.params.id);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM queues WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Queue');
    await attachSkills(tx, [before]);
    if (b.name && b.name.trim().toLowerCase() !== before.name.toLowerCase()) { await ensureFreeName(tx, 'queues', b.name.trim(), id, 'queue'); await ensureFreeAliases(tx, [b.name.trim()], id); }
    const aliases = b.aliases === undefined ? null : cleanAliases(b.aliases);
    if (aliases) await ensureFreeAliases(tx, aliases, id);
    if (b.shapeFromQueueId) {
      if (b.shapeFromQueueId === id) throw bad('A queue cannot borrow its own pattern.');
      const donor = await tx.one<any>('SELECT name, channel, shape_from_queue_id FROM queues WHERE tenant_id = :t AND id = $1', [b.shapeFromQueueId]);
      if (!donor) throw notFound('The queue to borrow from');
      if (donor.shapeFromQueueId) throw bad(`${donor.name} borrows its pattern from another queue, so it cannot be the one borrowed from. Pick a queue with its own history.`);
      if (await tx.one('SELECT 1 FROM queues WHERE tenant_id = :t AND shape_from_queue_id = $1 LIMIT 1', [id])) throw bad('Another queue borrows from this one, so this one cannot borrow as well.');
      if (donor.channel !== before.channel) throw bad(`${donor.name} is a ${String(donor.channel).toLowerCase()} queue and this is a ${String(before.channel).toLowerCase()} queue; a day's pattern differs by channel. Pick a queue of the same channel.`);
    }
    const q = await tx.one<any>(
      `UPDATE queues SET aliases = coalesce($17::text[], aliases), name = coalesce($2, name), channel = coalesce($3, channel), wfm_group_id = CASE WHEN $4::boolean THEN $5::uuid ELSE wfm_group_id END,
         aht_default = coalesce($6, aht_default), concurrency = coalesce($7, concurrency), open_slot = coalesce($8, open_slot), close_slot = coalesce($9, close_slot),
         sla_target_seconds = coalesce($10, sla_target_seconds), sla_target_percent = coalesce($11, sla_target_percent), turnaround_hours = coalesce($12::int, turnaround_hours), skill_id = CASE WHEN $13::boolean THEN $14::uuid ELSE skill_id END,
         volume_basis = coalesce($15::text, volume_basis), abandon_repeat_pct = coalesce($16::int, abandon_repeat_pct),
         shape_from_queue_id = CASE WHEN $18::boolean THEN $19::uuid ELSE shape_from_queue_id END
       WHERE tenant_id = :t AND id = $1 RETURNING *`,
      [id, b.name ?? null, b.channel ?? null, b.wfmGroupId !== undefined, b.wfmGroupId ?? null, b.ahtDefault ?? null, b.concurrency ?? null, b.openSlot ?? null, b.closeSlot ?? null,
        b.slaTargetSeconds ?? null, b.slaTargetPercent ?? null, b.turnaroundHours ?? null, b.skillId !== undefined, b.skillId ?? null, b.volumeBasis ?? null, b.abandonRepeatPct ?? null, aliases,
        b.shapeFromQueueId !== undefined, b.shapeFromQueueId ?? null]);
    if (b.skills !== undefined || b.skillId !== undefined) await setNeeds(tx, id, needsOf(b));
    if (b.skillMatch) await tx.exec('UPDATE queues SET skill_match = $2 WHERE tenant_id = :t AND id = $1', [id, b.skillMatch]);
    await attachSkills(tx, [q]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'QUEUE', entityId: id, entityName: q!.name, before: queueDto(before), after: queueDto(q) });
    return queueDto(q);
  });
  await dropCache(p.tenantId, 'fv:*');
  await dropCache(p.tenantId, 'holdout:*');   // the history check reads queue settings
  res.json(out);
});

config.delete('/queues/:id', requires('config:write'), async (req, res) => {
  const p = me(req), id = String(req.params.id), force = req.query.force === 'true';
  await withTenant(p.tenantId, async (tx) => {
    const q = await tx.one<any>('SELECT * FROM queues WHERE tenant_id = :t AND id = $1', [id]);
    if (!q) throw notFound('Queue');
    const [{ n }] = await tx.q<{ n: number }>('SELECT coalesce(sum(intervals), 0)::int AS n FROM interval_daily WHERE tenant_id = :t AND queue_id = $1', [id]);
    if (n > 0 && !force) throw conflict(`This queue has ${n.toLocaleString()} intervals of history. Deleting it deletes that history too; repeat with ?force=true to confirm.`);
    // people who had part of their time on this queue drop below 100%: say so to the planners, so it is not found weeks later
    const hit = await tx.one<{ n: number; g: string | null }>(`SELECT count(DISTINCT a.employee_id)::int AS n, max(wg.name) AS g FROM agent_queue_allocation a JOIN wfm_groups wg ON wg.id = a.wfm_group_id WHERE a.tenant_id = :t AND a.queue_id = $1`, [id]);
    await tx.exec('DELETE FROM queues WHERE tenant_id = :t AND id = $1', [id]);
    if (hit && hit.n > 0) {
      const mgrs = (await tx.q<{ id: string }>(`SELECT id FROM users WHERE tenant_id = :t AND status = 'ACTIVE' AND role IN ('WFM_ADMIN', 'WFM_MANAGER', 'SCHEDULER')`)).map((r) => r.id);
      await (await import('../notify.ts')).notify(tx, mgrs, { kind: 'INFO', title: `Allocation incomplete in ${hit.g ?? 'a group'}`, body: `The queue "${q.name}" was removed. ${hit.n} ${hit.n === 1 ? 'person has' : 'people have'} less than 100% of their time allocated now. Open the group's Allocation tab to fix it.` });
    }
    await audit(tx, p, req, { action: 'DELETE', entityType: 'QUEUE', entityId: id, entityName: q.name, before: queueDto(q), diffSummary: `${n} history intervals removed` });
  });
  res.json({ ok: true });
});
