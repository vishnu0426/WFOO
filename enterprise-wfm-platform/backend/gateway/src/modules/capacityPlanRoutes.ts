/**
 * Capacity planning over the coming months, for one WFM group (see capacityPlan.ts for the maths).
 *   GET    /plan/absence?groupId        unplanned absence: by weekday, by month, and the rate to expect
 *   GET    /plan/attrition?groupId      leavers per person-year by how long people have been here
 *   GET    /plan/classes?groupId, POST /plan/classes, PUT /plan/classes/:id, DELETE /plan/classes/:id   the hiring classes
 *   POST   /plan/project                month by month: people we have, classes, against the people needed (given by the caller from the long-term forecast), and classes that would close the gaps
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.ts';
import { me, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, isoDay, notFound, parse } from '../http.ts';
import { loadGroup, todayIn } from './forecast/service.ts';
import { absenceProfile, attritionCurve, monthsFrom, projectPlan, suggestClasses, type HiringClass } from './capacityPlan.ts';

export const plan = Router();
const uuid = z.string().uuid();
const q = z.object({ groupId: uuid });

/** Unplanned absence in the last year: sick leave and absence recorded after the day, as person-days, next to the person-days scheduled. */
export async function absenceDays(tx: any, groupId: string, today: string) {
  return tx.q(
    `WITH d AS (SELECT generate_series($2::date - 365, $2::date, '1 day')::date AS day)
     SELECT d.day::text AS day,
       (SELECT count(*) FROM time_off t JOIN employees e ON e.id = t.employee_id WHERE t.tenant_id = :t AND t.status = 'APPROVED' AND (t.type = 'SICK' OR t.recorded_after_the_fact)
          AND e.primary_group_id = $1 AND d.day BETWEEN t.start_day AND t.end_day)::int AS absent,
       (SELECT count(*) FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id WHERE s.tenant_id = :t AND v.status = 'PUBLISHED' AND v.wfm_group_id = $1 AND s.day = d.day)::int AS scheduled
     FROM d ORDER BY d.day`, [groupId, today]);
}

plan.get('/absence', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(q, req.query);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId), today = todayIn(g.timezone);
    return { ...absenceProfile(await absenceDays(tx, b.groupId, today), today), counted: 'Sick leave, and absence recorded after the day it happened, against the person-days on the published schedule.' };
  }));
});

async function people(tx: any, groupId: string) {
  return tx.q('SELECT hire_date::text AS hire, termination_date::text AS "end", status, weekly_contract_hours::float8 AS hours FROM employees WHERE tenant_id = :t AND primary_group_id = $1', [groupId]);
}

plan.get('/attrition', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(q, req.query);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId);
    const rows = (await people(tx, b.groupId)) as { hire: string | null; end: string | null }[];
    return attritionCurve(rows.map((r) => ({ hire: r.hire, end: r.end })), todayIn(g.timezone));
  }));
});

// ---------------------------------------------------------------- classes

const Body = z.object({
  groupId: uuid, name: z.string().trim().min(1).max(80), start: z.string().regex(isoDay), size: z.number().int().min(1).max(5000),
  trainingWeeks: z.number().int().min(0).max(26).default(4), rampWeeks: z.number().int().min(0).max(52).default(8),
  startProductivityPct: z.number().int().min(0).max(100).default(50), trainingDropoutPct: z.number().int().min(0).max(90).default(10),
});
const dto = (r: any) => ({ id: r.id, name: r.name, start: r.startDay, size: r.size, trainingWeeks: r.trainingWeeks, rampWeeks: r.rampWeeks, startProductivityPct: r.startProductivityPct, trainingDropoutPct: r.trainingDropoutPct });
const asClass = (r: any): HiringClass => ({ id: r.id, name: r.name, start: r.startDay, size: r.size, trainingWeeks: r.trainingWeeks, rampWeeks: r.rampWeeks, startProductivityPct: r.startProductivityPct, trainingDropoutPct: r.trainingDropoutPct });

plan.get('/classes', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(q, req.query);
  res.json((await withTenant(p.tenantId, (tx) => tx.q<any>('SELECT *, start_day::text AS start_day FROM hiring_classes WHERE tenant_id = :t AND wfm_group_id = $1 ORDER BY hiring_classes.start_day', [b.groupId]))).map(dto));
});

plan.post('/classes', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(Body, req.body);
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId);
    const r = await tx.one<any>(
      `INSERT INTO hiring_classes (tenant_id, wfm_group_id, name, start_day, size, training_weeks, ramp_weeks, start_productivity_pct, training_dropout_pct, created_by)
       VALUES (:t, $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *, start_day::text AS start_day`, [b.groupId, b.name, b.start, b.size, b.trainingWeeks, b.rampWeeks, b.startProductivityPct, b.trainingDropoutPct, p.name]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'HIRING_CLASS', entityId: r!.id, entityName: `${g.name}: ${b.name}`, after: b });
    return dto(r);
  }));
});

plan.put('/classes/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(Body.omit({ groupId: true }), req.body);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT *, start_day::text AS start_day FROM hiring_classes WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Hiring class');
    const r = await tx.one<any>(
      `UPDATE hiring_classes SET name = $2, start_day = $3, size = $4, training_weeks = $5, ramp_weeks = $6, start_productivity_pct = $7, training_dropout_pct = $8 WHERE tenant_id = :t AND id = $1 RETURNING *, start_day::text AS start_day`,
      [id, b.name, b.start, b.size, b.trainingWeeks, b.rampWeeks, b.startProductivityPct, b.trainingDropoutPct]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'HIRING_CLASS', entityId: id, entityName: b.name, before: dto(before), after: b });
    return dto(r);
  }));
});

plan.delete('/classes/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM hiring_classes WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Hiring class');
    await tx.exec('DELETE FROM hiring_classes WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'HIRING_CLASS', entityId: id, entityName: before.name });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- projection

const Project = z.object({
  groupId: uuid, needs: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), needFte: z.number().min(0).max(1_000_000) })).min(1).max(36),
  attritionPct: z.number().min(0).max(300).optional(),                       // a planner's own yearly rate, instead of the curve
  template: z.object({ trainingWeeks: z.number().int().min(0).max(26).default(4), rampWeeks: z.number().int().min(0).max(52).default(8), startProductivityPct: z.number().int().min(0).max(100).default(50), trainingDropoutPct: z.number().int().min(0).max(90).default(10) }).default({}),
  suggest: z.boolean().default(true),
});

plan.post('/project', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(Project, req.body);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId), today = todayIn(g.timezone), thisMonth = today.slice(0, 7);
    const emps = (await people(tx, b.groupId)) as { hire: string | null; end: string | null; status: string; hours: number }[];
    const curve = attritionCurve(emps.map((e) => ({ hire: e.hire, end: e.end })), today);
    const used = b.attritionPct !== undefined ? { bands: [], overallPct: b.attritionPct } : curve;
    const now = Date.parse(`${today}T00:00:00Z`);
    const ppl = emps.filter((e) => e.status !== 'TERMINATED').map((e) => ({ tenureMonths: e.hire ? Math.max(0, (now - Date.parse(`${e.hire}T00:00:00Z`)) / 86_400_000 / 30.4375) : 24, fte: Math.min(1.5, e.hours / g.fteHoursWeek) }));
    const months = b.needs.filter((n) => n.month >= thisMonth).sort((a, c) => (a.month < c.month ? -1 : 1));
    if (!months.length) throw bad('The forecast does not reach any month from now on.');
    const classes = ((await tx.q<any>('SELECT *, start_day::text AS start_day FROM hiring_classes WHERE tenant_id = :t AND wfm_group_id = $1 ORDER BY hiring_classes.start_day', [b.groupId])) as any[]).map(asClass);
    const rows = projectPlan({ months, people: ppl, curve: used, classes });
    const suggestions = b.suggest ? suggestClasses({ months, people: ppl, curve: used, classes, template: b.template, today }) : [];
    const absence = absenceProfile(await absenceDays(tx, b.groupId, today), today, months[0].month);
    return { today, current: { people: ppl.length, fte: Math.round(ppl.reduce((t, x) => t + x.fte, 0) * 10) / 10 }, curve, usedAttritionPct: used.overallPct, rows, suggestions, classes, expectedAbsencePct: absence.expectedPct,
      note: 'Needs already include the group\'s shrinkage. Expected unplanned absence is shown so you can check that shrinkage covers it; it is not subtracted again.', monthsFrom: monthsFrom(months[0].month, 1)[0] };
  }));
});
