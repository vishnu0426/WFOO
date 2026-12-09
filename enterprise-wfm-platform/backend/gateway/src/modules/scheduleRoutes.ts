/**
 * Scheduling: shift templates, schedule generation with the CP-SAT engine, validation, coverage, publish and compare.
 *
 * Requirement: the published short-term forecast's "agents on schedule" per 15 minutes. It already includes shrinkage
 * (breaks, meals, absence), so coverage counts everyone on shift. Meals and breaks are then placed inside each shift,
 * staggered to keep the number of people off the phones as even as possible.
 * The hard rules are checked twice: the engine cannot break them, and validate() re-checks the stored result independently.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires, type Principal } from '../auth.ts';
import { audit } from '../audit.ts';
import { HttpError, bad, conflict, isoDay, notFound, parse, safeCsvCell } from '../http.ts';
import { dropCache, engine, publish } from '../infra.ts';
import { allocationFactorFor } from './forecast/allocationPlan.ts';
import { classifyIdle, idleLabel, sortIdle, type IdleRow } from './dayPeople.ts';
import { addDays, dayRange, loadGroup, staffingWindows, versionRecords, riskRequired, todayIn, synthesizeLongRangeRequirement } from './forecast/service.ts';
import { pickForDays } from './forecast/liveSelection.ts';
import { hhmm } from './workforceRoutes.ts';
import { loadPolicy } from './policyRoutes.ts';
import { cleanWeekend, payWeekFor, weekendDaysFor, weekendMask } from './payWeek.ts';
import { engineMonths, weekendDatesIn, weekendMonths, weekendNeed, weekendNeeds, weekendsOffBefore, weekendsOfMonth, type MonthWeekends } from './weekendRule.ts';
import { clockChanges, convertShift, restAdjust, shiftDelta } from './clockChange.ts';
import { replaceLive } from './scheduleReplace.ts';
import { approvalOf, computeImpact, notifyImpact, requireApproved } from './scheduleApproval.ts';
import { independentCheck, requireValid } from './scheduleValidation.ts';
import { loadRuleSets, type RuleSets } from './compliance/routes.ts';
import { checkPerson, limitsFrom, longestOffRun, premiumHours, shiftBlocked, wholeWeeksIn } from './compliance/rules.ts';
import { notify, usersOf } from '../notify.ts';
import { analyseShortage, buildReport, crewSizeNote, evaluateSchedule, explainInterval, optimizeBreaks, staleReasons, templateUsage, underContractNote, type QShift } from './scheduleQuality.ts';
import { loadSkillWork, splitBySkill } from './skillRequirements.ts';
import { qualifies, type Need } from './queueNeeds.ts';
import { draftText, guestText, sharedPeople, sharedText } from './sharedPeople.ts';
import { boundaryFrom, historyNote, mergeCarry, netRequired, spillOver, type Boundary, type PriorShift, type PriorState } from './boundaryHistory.ts';
import { contractFit, contractFitNote, weeklyCapHours } from './contractFit.ts';
import { invalidBuilds } from '../metrics.ts';
import { combineParts, partitionIndexes, splitRequirement, stratifiedIndexes } from './partition.ts';
import { partParallelFor } from '../autosize.ts';
import { pickRepresentatives, type Representatives } from './representatives.ts';
import { checkTemplate, lengthsOf, offeredLengths, paidSlots, rulesFor, startsFor, unpaidMeal, whyNotOffered, type DayWindow, type LengthRule } from './templateRules.ts';
import { addShiftCoverage, mealOffset } from './shiftCoverage.ts';
import { placeSpareTime } from './spareTime.ts';
import { holidayDays } from './holidayDays.ts';
import { clockGapSlots, localStart, windowsOnGroupClock } from './shiftZone.ts';

export const scheduling = Router();
/** Seconds a plan is expected to take: each window's search time plus preparing its model, which grows with the crew. A rough guide, not a promise. */
export function estimateSolveSeconds(people: number, b: { weeks: number; windowWeeks: number; timeLimitSec: number; solveWeeks?: number }) {
  const solve = Math.min(b.weeks, b.solveWeeks ?? Math.min(b.weeks, 13));
  let sec = 10;
  for (let w = 0; w < solve; w += b.windowWeeks) { const n = Math.min(b.windowWeeks, solve - w); sec += b.timeLimitSec * 1.1 + 0.02 * people * n + 3; }
  return Math.round(sec + (b.weeks > solve ? 5 + people * 0.01 : 0));
}
const uuid = z.string().uuid();
const SPD = 96;
/** The earlier-days fields the solver takes for one person; all zero when there is no history. */
const priorFields = (st?: PriorState) => st ? { prior_run: st.run, prior_has_end: st.endSlot !== null, prior_end_slot: st.endSlot ?? 0, prior_week_slots: st.weekSlots, prior_week_days: st.weekDays, prior_lead_days: st.leadDays } : {};
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
export const dowOf = (day: string) => { const [y, m, d] = day.split('-').map(Number); return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; }; // Monday = 0
export const mondayOf = (day: string, weekStart = 0) => addDays(day, -((dowOf(day) - weekStart + 7) % 7));   // first day of the pay week that `day` is in; weeks start on Monday unless the schedule says otherwise
const slotOf = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Math.min(95, Math.floor((+m[1] * 60 + +m[2]) / 15)) : NaN; };

// ---------------------------------------------------------------- shift templates

const tplDto = (t: any) => ({
  id: t.id, name: t.name, code: t.code, description: t.description, status: t.status, workDays: t.workDays, color: t.color ?? null,
  earliestStart: hhmm(t.earliestStart), latestStart: hhmm(t.latestStart), startStepMinutes: t.startStep * 15,
  durationHours: t.lengthSlots / 4, mealMinutes: t.mealSlots * 15, breakCount: t.breakCount, breakMinutes: t.breakSlots * 15, flexMinutes: t.flexSlots * 15,
  paidHours: paidSlots(t, t.lengthSlots) / 4, version: t.version,
  // variable length, meal and breaks by length, a window per weekday, who it is offered to, the dates it is in force
  minDurationHours: t.minLengthSlots != null && t.minLengthSlots < t.lengthSlots ? t.minLengthSlots / 4 : null, lengthStepMinutes: (t.lengthStep ?? 2) * 15, mealPaid: !!t.mealPaid,
  paidHoursMin: paidSlots(t, lengthsOf(t)[0]) / 4,
  dayWindows: t.dayWindows ? Object.fromEntries(Object.entries(t.dayWindows as Record<string, DayWindow>).map(([d, w]) => [d, { earliest: hhmm(w.earliest), latest: hhmm(w.latest) }])) : null,
  lengthRules: (t.lengthRules as LengthRule[] | null)?.map((r) => ({ fromHours: r.fromSlots / 4, mealMinutes: r.mealSlots * 15, breakCount: r.breakCount, breakMinutes: r.breakSlots * 15 })) ?? null,
  groupIds: t.groupIds?.length ? t.groupIds : null, employmentTypes: t.employmentTypes?.length ? t.employmentTypes : null, skillIds: t.skillIds?.length ? t.skillIds : null,
  effectiveFrom: t.effectiveFrom ?? null, effectiveTo: t.effectiveTo ?? null,
  mealAnchorMinutes: t.mealAnchorSlot != null ? t.mealAnchorSlot * 15 : null, splitShift: !!t.splitShift,
  breakAnchorMinutes: t.breakAnchorSlots ? (t.breakAnchorSlots as (number | null)[]).map((s) => (s != null ? s * 15 : null)) : null,
});
const TplBody = z.object({
  name: z.string().trim().min(1).max(80), code: z.string().trim().min(1).max(30).optional(), description: z.string().max(300).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), earliestStart: z.string(), latestStart: z.string(), startStepMinutes: z.number().int().refine((v) => v % 15 === 0 && v >= 15 && v <= 240, 'must be 15 to 240 in steps of 15').optional(),
  durationHours: z.number().min(1).max(14), mealMinutes: z.number().int().min(0).max(360).optional(), breakCount: z.number().int().min(0).max(4).optional(),
  breakMinutes: z.number().int().min(15).max(60).optional(), flexMinutes: z.number().int().min(0).max(120).optional(),
  // where the admin dragged Meal/each Break onto the shift timeline; null (the default) leaves that one to placeActivities()'s own auto-centering
  mealAnchorMinutes: z.number().int().min(0).nullable().optional(),
  breakAnchorMinutes: z.array(z.number().int().min(0).nullable()).max(4).nullable().optional(),
  // variable length: the shortest shift (hours) and the gap between offered lengths; durationHours is then the longest
  minDurationHours: z.number().min(1).max(14).nullable().optional(), lengthStepMinutes: z.number().int().refine((v) => v % 15 === 0 && v >= 15 && v <= 240, 'must be 15 to 240 in steps of 15').optional(),
  mealPaid: z.boolean().optional(), splitShift: z.boolean().optional(),      // a split shift: the "meal" is an unpaid gap of one to six hours between two parts of the day
  dayWindows: z.record(z.string().regex(/^[0-6]$/), z.object({ earliest: z.string(), latest: z.string() })).nullable().optional(),
  lengthRules: z.array(z.object({ fromHours: z.number().min(0).max(14), mealMinutes: z.number().int().min(0).max(120), breakCount: z.number().int().min(0).max(4), breakMinutes: z.number().int().min(15).max(60) })).max(6).nullable().optional(),
  groupIds: z.array(uuid).max(200).nullable().optional(), employmentTypes: z.array(z.string().min(1).max(30)).max(10).nullable().optional(), skillIds: z.array(uuid).max(50).nullable().optional(),
  effectiveFrom: z.string().regex(isoDay).nullable().optional(), effectiveTo: z.string().regex(isoDay).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must look like #7B6CA6').nullable().optional(),       // display only; left out keeps the current colour, null clears it
});
const toSlots = (b: z.infer<typeof TplBody>) => {
  const e = slotOf(b.earliestStart), l = slotOf(b.latestStart);
  if (Number.isNaN(e) || Number.isNaN(l)) throw bad('Start times must look like 08:30');
  if (l < e) throw bad('The latest start cannot be before the earliest start');
  const len = Math.round(b.durationHours * 4), meal = Math.round((b.mealMinutes ?? 30) / 15);
  if (meal >= len - 2) throw bad('The meal is too long for this shift');
  if (b.splitShift) {
    if (meal < 4 || meal > 24) throw bad('The unpaid gap of a split shift is between 1 and 6 hours');
    if (len - meal < 16) throw bad('Each part of a split shift is at least 2 hours: make the shift longer or the gap shorter');
    if (b.mealPaid) throw bad('The gap of a split shift is unpaid');
    if (b.minDurationHours != null && b.minDurationHours < b.durationHours) throw bad('A split shift has one length: its gap and parts are fixed');
    if (b.lengthRules?.length) throw bad('A split shift does not use meal rules by length');
    if (b.mealAnchorMinutes != null && (Math.round(b.mealAnchorMinutes / 15) < 8 || len - Math.round(b.mealAnchorMinutes / 15) - meal < 8)) throw bad('Each part of a split shift is at least 2 hours: move the gap towards the middle');
  } else if (meal > 8) throw bad('A meal is at most 2 hours; use a split shift for a longer unpaid gap');
  const breaks = b.breakCount ?? 2, brk = Math.round((b.breakMinutes ?? 15) / 15);
  const mealAnchor = b.mealAnchorMinutes != null ? Math.round(b.mealAnchorMinutes / 15) : null;
  if (mealAnchor != null && (mealAnchor < 1 || mealAnchor + meal >= len)) throw bad('The meal was dropped outside the shift');
  const breakAnchors = b.breakAnchorMinutes ? b.breakAnchorMinutes.slice(0, breaks).map((m) => (m != null ? Math.round(m / 15) : null)) : null;
  if (breakAnchors) for (const a of breakAnchors) if (a != null && (a < 1 || a + brk >= len)) throw bad('A break was dropped outside the shift');
  const minLen = b.minDurationHours != null ? Math.round(b.minDurationHours * 4) : null;
  const dayWindows = b.dayWindows && Object.keys(b.dayWindows).length ? Object.fromEntries(Object.entries(b.dayWindows).map(([d, w]) => {
    const we = slotOf(w.earliest), wl = slotOf(w.latest);
    if (Number.isNaN(we) || Number.isNaN(wl)) throw bad('Start times must look like 08:30');
    return [d, { earliest: we, latest: wl }];
  })) : null;
  const lengthRules = b.lengthRules?.length ? b.lengthRules.map((r) => ({ fromSlots: Math.round(r.fromHours * 4), mealSlots: Math.round(r.mealMinutes / 15), breakCount: r.breakCount, breakSlots: Math.round(r.breakMinutes / 15) })).sort((x, y) => x.fromSlots - y.fromSlots) : null;
  const flexible = {
    minLen: minLen != null && minLen < len ? minLen : null, lengthStep: Math.round((b.lengthStepMinutes ?? 30) / 15), mealPaid: b.splitShift ? false : b.mealPaid ?? false, splitShift: b.splitShift ?? false, dayWindows, lengthRules,
    groupIds: b.groupIds?.length ? b.groupIds : null, employmentTypes: b.employmentTypes?.length ? b.employmentTypes : null, skillIds: b.skillIds?.length ? b.skillIds : null,
    effectiveFrom: b.effectiveFrom ?? null, effectiveTo: b.effectiveTo ?? null,
  };
  const problem = checkTemplate({ workDays: b.workDays, earliestStart: e, latestStart: l, startStep: 2, lengthSlots: len, minLengthSlots: minLen, mealSlots: meal, breakCount: breaks, breakSlots: brk, dayWindows, lengthRules, effectiveFrom: flexible.effectiveFrom, effectiveTo: flexible.effectiveTo });
  if (problem) throw bad(problem);
  return { e, l, step: Math.round((b.startStepMinutes ?? 30) / 15), len, meal, breaks, brk, flex: Math.round((b.flexMinutes ?? 30) / 15), mealAnchor, breakAnchors, ...flexible };
};
type Slots = ReturnType<typeof toSlots>;
/** The new template columns, in the order the INSERT and UPDATE statements list them. */
const flexParams = (s: Slots) => [s.minLen, s.lengthStep, s.dayWindows ? JSON.stringify(s.dayWindows) : null, s.lengthRules ? JSON.stringify(s.lengthRules) : null, s.mealPaid, s.groupIds, s.employmentTypes, s.skillIds, s.effectiveFrom, s.effectiveTo, s.splitShift];

scheduling.get('/templates', requires('schedule:read'), async (req, res) => {
  res.json((await withTenant(me(req).tenantId, (tx) => tx.q<any>('SELECT * FROM shift_templates WHERE tenant_id = :t ORDER BY earliest_start, name'))).map(tplDto));
});
scheduling.post('/templates', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(TplBody, req.body), s = toSlots(b);
  const out = await withTenant(p.tenantId, async (tx) => {
    const t = await tx.one<any>(
      `INSERT INTO shift_templates (tenant_id, name, code, description, work_days, earliest_start, latest_start, start_step, length_slots, meal_slots, break_count, break_slots, flex_slots, meal_anchor_slot, break_anchor_slots,
         min_length_slots, length_step, day_windows, length_rules, meal_paid, group_ids, employment_types, skill_ids, effective_from, effective_to, split_shift)
       VALUES (:t, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18::jsonb, $19, $20, $21, $22, $23, $24, $25) RETURNING *`,
      [b.name, b.code ?? b.name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 30), b.description ?? '', [...new Set(b.workDays)].sort(), s.e, s.l, s.step, s.len, s.meal, s.breaks, s.brk, s.flex, s.mealAnchor, s.breakAnchors, ...flexParams(s)]);
    if (b.color) t!.color = (await tx.one<any>('UPDATE shift_templates SET color = $2 WHERE tenant_id = :t AND id = $1 RETURNING color', [t!.id, b.color.toUpperCase()]))?.color ?? null;
    await audit(tx, p, req, { action: 'CREATE', entityType: 'SHIFT_TEMPLATE', entityId: t!.id, entityName: b.name, after: tplDto(t) });
    return tplDto(t);
  });
  res.status(201).json(out);
});
scheduling.put('/templates/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(TplBody, req.body), s = toSlots(b);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM shift_templates WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Shift template');
    const t = await tx.one<any>(
      `UPDATE shift_templates SET name = $2, description = $3, status = coalesce($4, status), work_days = $5, earliest_start = $6, latest_start = $7, start_step = $8, length_slots = $9,
         meal_slots = $10, break_count = $11, break_slots = $12, flex_slots = $13, meal_anchor_slot = $14, break_anchor_slots = $15,
         min_length_slots = $16, length_step = $17, day_windows = $18::jsonb, length_rules = $19::jsonb, meal_paid = $20, group_ids = $21, employment_types = $22, skill_ids = $23, effective_from = $24, effective_to = $25, split_shift = $26,
         version = version + 1 WHERE tenant_id = :t AND id = $1 RETURNING *`,
      [id, b.name, b.description ?? '', b.status ?? null, [...new Set(b.workDays)].sort(), s.e, s.l, s.step, s.len, s.meal, s.breaks, s.brk, s.flex, s.mealAnchor, s.breakAnchors, ...flexParams(s)]);
    if (b.color !== undefined) t!.color = (await tx.one<any>('UPDATE shift_templates SET color = $2 WHERE tenant_id = :t AND id = $1 RETURNING color', [id, b.color ? b.color.toUpperCase() : null]))?.color ?? null;
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SHIFT_TEMPLATE', entityId: id, entityName: b.name, before: tplDto(before), after: tplDto(t) });
    return tplDto(t);
  });
  res.json(out);
});
scheduling.delete('/templates/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const t = await tx.one<any>('SELECT * FROM shift_templates WHERE tenant_id = :t AND id = $1', [id]);
    if (!t) throw notFound('Shift template');
    const [{ n }] = await tx.q<{ n: number }>(`SELECT count(*)::int AS n FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id WHERE s.tenant_id = :t AND s.template_id = $1 AND v.status = 'PUBLISHED'`, [id]);
    if (n > 0) throw conflict('A published schedule uses this template. Set it to inactive instead.');
    await tx.exec('DELETE FROM shift_templates WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'SHIFT_TEMPLATE', entityId: id, entityName: t.name, before: tplDto(t) });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- what the scheduler knows

export interface Ctx { /** time off is the person's own calendar day, not the group's */ personClock?: boolean; group: any; employees: any[]; templates: any[]; timeOff: any[]; avail: any[]; tz: string; rules: RuleSets; skillBased: boolean; weekStart: number; period?: { from: string; to: string }; weekendDays?: number[]; weekendPlan?: { months: MonthWeekends[]; offBefore: Map<string, number[]> }; holidays?: Set<string>; holidayMode?: 'ALLOW' | 'AVOID' | 'CLOSED'; held?: Map<string, Set<string>>; others: { employeeId: string; day: string; startSlot: number; lengthSlots: number; groupName: string; paidSlots?: number }[] }

/** Who can work for a group ($1 is the group): a group with required skills draws on everyone who has them all at the level asked, in any group; otherwise on its own and eligible people. */
export const POOL_WHERE = `(
       (NOT EXISTS (SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1) AND (e.primary_group_id = $1 OR e.eligible_group_ids @> ARRAY[$1::uuid]))
       OR (EXISTS (SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1) AND NOT EXISTS (
             SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1 AND NOT EXISTS (SELECT 1 FROM employee_skills es WHERE es.employee_id = e.id AND es.skill_id = gs.skill_id AND es.proficiency >= gs.min_proficiency))))`;

/** `alsoVersion`: a schedule that is not published yet whose earlier days still count (a long plan's windows before this one), for the weekends already off earlier in the month. */
export async function loadCtx(tx: Tx, groupId: string, from: string, to: string, alsoVersion?: string): Promise<Ctx> {
  const t0 = Date.now(), marks: string[] = [];
  const mark = (what: string) => marks.push(`${what} ${((Date.now() - t0) / 1000).toFixed(2)}`);
  const group = await loadGroup(tx, groupId);
  const pol = await loadPolicy(tx);
  const rules = await loadRuleSets(tx, groupId);
  mark('group+policy+rules');
  // company-wide scheduling policy and the compliance pack that applies to the person: the strictest of them and the employee's own contract wins
  const employees = (await tx.q<any>(
    // a group with required skills draws its pool from everyone who has them all at the required level, in any group; otherwise from its own and eligible people
    `SELECT e.* FROM employees e WHERE e.tenant_id = :t AND (
       (NOT EXISTS (SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1) AND (e.primary_group_id = $1 OR e.eligible_group_ids @> ARRAY[$1::uuid]))
       OR (EXISTS (SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1) AND NOT EXISTS (
             SELECT 1 FROM group_skills gs WHERE gs.wfm_group_id = $1 AND NOT EXISTS (SELECT 1 FROM employee_skills es WHERE es.employee_id = e.id AND es.skill_id = gs.skill_id AND es.proficiency >= gs.min_proficiency))))
     ORDER BY e.last_name, e.first_name, e.employee_number`, [groupId]))
    .map((e) => {
      const law = limitsFrom(rules.forTeam(e.teamId, e.id));
      return {
        ...e,
        minRestHours: Math.max(Number(e.minRestHours), pol.minRestHours ?? 0, law.minRestHours ?? 0),
        maxWeeklyHours: Math.min(Number(e.maxWeeklyHours), pol.maxWeeklyHours ?? Infinity, law.maxWeeklyHours ?? Infinity),
        maxConsecutiveDays: Math.min(e.maxConsecutiveDays, pol.maxConsecutiveDays ?? Infinity, law.maxConsecutiveDays ?? Infinity),
        minDaysOffTogether: Math.max(e.minDaysOffTogether ?? 0, pol.minDaysOffTogether ?? 0, law.minDaysOffTogether ?? 0),
        minWeekendsOffMonth: Math.max(e.minWeekendsOffMonth ?? 0, pol.minWeekendsOffMonth ?? 0, law.minWeekendsOffMonth ?? 0),
        workDaysPerWeek: Math.min(e.workDaysPerWeek, pol.maxDaysPerWeek ?? Infinity),
      };
    });
  // loans between sites: people lent TO this group join its pool for their dates only; people lent AWAY are off this group on theirs
  const loans = await tx.q<any>(
    `SELECT employee_id, to_group_id, home_group_id, start_day::text AS start_day, end_day::text AS end_day FROM site_loans
     WHERE tenant_id = :t AND status = 'ACTIVE' AND end_day >= $2::date AND start_day <= $3::date AND (to_group_id = $1 OR home_group_id = $1 OR employee_id = ANY($4::uuid[]))`,
    [groupId, from, to, employees.map((e) => e.id)]);
  const loanBlocks: { employeeId: string; startDay: string; endDay: string; loan: true }[] = [];
  const inIds = [...new Set(loans.filter((l) => l.toGroupId === groupId).map((l) => l.employeeId as string))];
  const already = new Set(employees.map((e) => e.id));
  if (inIds.some((id) => !already.has(id))) {
    const lent = await tx.q<any>(`SELECT e.* FROM employees e WHERE e.tenant_id = :t AND e.status = 'ACTIVE' AND e.id = ANY($1::uuid[]) AND NOT (e.id = ANY($2::uuid[])) ORDER BY e.last_name, e.first_name`, [inIds, [...already]]);
    for (const e of lent) {
      const law = limitsFrom(rules.forTeam(e.teamId, e.id));
      employees.push({
        ...e, eligibleGroupIds: [...(e.eligibleGroupIds ?? []), groupId], lentIn: true,
        minRestHours: Math.max(Number(e.minRestHours), pol.minRestHours ?? 0, law.minRestHours ?? 0),
        maxWeeklyHours: Math.min(Number(e.maxWeeklyHours), pol.maxWeeklyHours ?? Infinity, law.maxWeeklyHours ?? Infinity),
        maxConsecutiveDays: Math.min(e.maxConsecutiveDays, pol.maxConsecutiveDays ?? Infinity, law.maxConsecutiveDays ?? Infinity),
        minDaysOffTogether: Math.max(e.minDaysOffTogether ?? 0, pol.minDaysOffTogether ?? 0, law.minDaysOffTogether ?? 0),
        minWeekendsOffMonth: Math.max(e.minWeekendsOffMonth ?? 0, pol.minWeekendsOffMonth ?? 0, law.minWeekendsOffMonth ?? 0),
        workDaysPerWeek: Math.min(e.workDaysPerWeek, pol.maxDaysPerWeek ?? Infinity),
      });
      // someone who is only here on loan is blocked on every day of the build that is outside their loan dates
      const mine = loans.filter((l) => l.employeeId === e.id && l.toGroupId === groupId).sort((a, b) => a.startDay.localeCompare(b.startDay));
      let cursor = from;
      for (const l of mine) {
        if (l.startDay > cursor) loanBlocks.push({ employeeId: e.id, startDay: cursor, endDay: addDays(l.startDay, -1), loan: true });
        if (addDays(l.endDay, 1) > cursor) cursor = addDays(l.endDay, 1);
      }
      if (cursor <= to) loanBlocks.push({ employeeId: e.id, startDay: cursor, endDay: to, loan: true });
    }
  }
  for (const l of loans) if (l.toGroupId !== groupId && already.has(l.employeeId)) loanBlocks.push({ employeeId: l.employeeId, startDay: l.startDay < from ? from : l.startDay, endDay: l.endDay > to ? to : l.endDay, loan: true });
  mark('people');
  const templates = await tx.q<any>(`SELECT * FROM shift_templates WHERE tenant_id = :t ORDER BY earliest_start, name`);
  // only the people this group can draw on matter below: the rest of the company's time off, availability and shifts elsewhere would only make every check slower
  const ids = employees.map((e) => e.id);
  const personClock = !!(await tx.one<{ personClock: boolean }>('SELECT person_clock FROM payroll_settings WHERE tenant_id = :t'))?.personClock;
  const timeOff = [...(await tx.q<any>(`SELECT employee_id, start_day::text AS start_day, end_day::text AS end_day FROM time_off WHERE tenant_id = :t AND status = 'APPROVED' AND end_day >= $1 AND start_day <= $2 AND employee_id = ANY($3::uuid[])`, [personClock ? addDays(from, -1) : from, personClock ? addDays(to, 1) : to, ids])), ...loanBlocks];
  const avail = await tx.q<any>(`SELECT employee_id, day_of_week, start_slot, end_slot, kind, effective_from::text AS effective_from, effective_to::text AS effective_to FROM availability WHERE tenant_id = :t AND employee_id = ANY($1::uuid[])`, [ids]);
  const skillBased = !!(await tx.one('SELECT 1 FROM group_skills WHERE tenant_id = :t AND wfm_group_id = $1 LIMIT 1', [groupId]));
  // what the same people are already doing for other groups: nobody can be in two places at once
  // a week either side, so the week's hours and days, days in a row and rest across the edges of this schedule count what the same people work for other groups
  const tplById = new Map<string, any>(templates.map((t: any) => [t.id, t]));
  const others = (await tx.q<any>(
    `SELECT s.employee_id, s.day::text AS day, s.start_slot, s.length_slots, s.template_id, g.name AS group_name, g.timezone AS tz FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id JOIN wfm_groups g ON g.id = v.wfm_group_id
     WHERE s.tenant_id = :t AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through) AND v.wfm_group_id <> $1 AND s.day >= $2::date AND s.day <= $3::date AND s.employee_id = ANY($4::uuid[])`, [groupId, addDays(from, -7), addDays(to, 7), ids]))
    .map((o: any) => ({ ...o, ...convertShift(o.day, o.startSlot, o.lengthSlots, o.tz ?? group.timezone ?? 'UTC', group.timezone ?? 'UTC'), paidSlots: paidSlots(tplById.get(o.templateId), o.lengthSlots) }));      // on this group's clock, not the other group's
  mark('time off+availability+others');
  const holidays = await holidayDays(tx, groupId, from, to);
  const weekendDays = await weekendDaysFor(tx, groupId);
  // 'weekends off' requests a person made and a manager approved: those weekends are days off for them, like approved leave
  for (const r of await tx.q<any>(`SELECT employee_id, start_day::text AS start_day, end_day::text AS end_day FROM off_requests WHERE tenant_id = :t AND kind = 'WEEKEND_OFF' AND status = 'APPROVED' AND end_day >= $1::date - 3 AND start_day <= $2::date + 3 AND employee_id = ANY($3::uuid[])`, [from, to, ids]))
    for (const d of weekendDatesIn(r.startDay, r.endDay, weekendDays)) if (d >= from && d <= to) timeOff.push({ employeeId: r.employeeId, startDay: d, endDay: d, weekendRequest: true });
  // full weekends off in a calendar month: the months the schedule touches, and for each person how many weekends were already off before it starts
  const weekendPlan = { months: weekendMonths(from, to, weekendDays), offBefore: new Map<string, number[]>() };
  const wantWeekends = employees.filter((e) => (e.minWeekendsOffMonth ?? 0) > 0).map((e) => e.id as string);
  if (wantWeekends.length && weekendPlan.months.some((m) => m.before.length)) {
    const earliest = weekendPlan.months.filter((m) => m.before.length).map((m) => m.before[0][0]).sort()[0];
    const worked = new Map<string, Set<string>>();
    for (const r of await tx.q<any>(
      `SELECT DISTINCT s.employee_id, s.day::text AS day FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id
        WHERE s.tenant_id = :t AND ((v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through)) OR v.id = $4::uuid) AND s.day >= $1::date AND s.day < $2::date AND s.employee_id = ANY($3::uuid[])`, [earliest, from, wantWeekends, alsoVersion ?? null]))
      (worked.get(r.employeeId) ?? worked.set(r.employeeId, new Set()).get(r.employeeId)!).add(r.day);
    for (const id of wantWeekends) weekendPlan.offBefore.set(id, weekendsOffBefore(weekendPlan.months, worked.get(id) ?? new Set()));
  }
  const out = { personClock, group, employees, templates, timeOff, avail, tz: group.timezone, period: { from, to }, rules, skillBased, weekStart: (await payWeekFor(tx, groupId)).start, weekendDays, weekendPlan, holidays, holidayMode: pol.scheduling.holidays, others };
  if (Date.now() - t0 > 1000) console.log(`[loadCtx] ${employees.length} people: ${marks.join(', ')}, done ${((Date.now() - t0) / 1000).toFixed(2)} (seconds, running)`);
  return out;
}

export const eligible = (e: any, groupId: string, skillBased = false) => e.status === 'ACTIVE' && (skillBased || e.primaryGroupId === groupId || (e.eligibleGroupIds ?? []).includes(groupId));

/**
 * The context's lists grouped by person, built once per context. The candidate-shift loop asks "is this person blocked then?" millions of times; scanning every
 * person's time off, availability and shifts in other groups for each ask made a build's cost grow with the size of the whole company's published schedules.
 */
interface CtxIndex { timeOff: Map<string, any[]>; avail: Map<string, Map<number, any[]>>; others: Map<string, Map<string, Ctx['others']>>; zone: Map<string, string>; gap: Map<string, number> }
const indexes = new WeakMap<Ctx, CtxIndex>();
function indexOf(ctx: Ctx): CtxIndex {
  let ix = indexes.get(ctx);
  if (ix) return ix;
  ix = { timeOff: new Map(), avail: new Map(), others: new Map(), zone: new Map(), gap: new Map() };
  for (const e of ctx.employees ?? []) if (e.timezone && ctx.tz && e.timezone !== ctx.tz) ix.zone.set(e.id, e.timezone);       // only people who live on another clock than their group's
  for (const o of ctx.timeOff) { const l = ix.timeOff.get(o.employeeId); if (l) l.push(o); else ix.timeOff.set(o.employeeId, [o]); }
  for (const a of ctx.avail) {
    const byDow = ix.avail.get(a.employeeId) ?? new Map<number, any[]>(); ix.avail.set(a.employeeId, byDow);
    const l = byDow.get(a.dayOfWeek); if (l) l.push(a); else byDow.set(a.dayOfWeek, [a]);
  }
  for (const o of ctx.others) {
    const byDay = ix.others.get(o.employeeId) ?? new Map<string, Ctx['others']>(); ix.others.set(o.employeeId, byDay);
    const l = byDay.get(o.day); if (l) l.push(o); else byDay.set(o.day, [o]);
  }
  indexes.set(ctx, ix);
  return ix;
}
/**
 * Whether the person has approved time off on `day`. Where days are counted on the person's own clock and `startSlot` says when the shift starts, the day that matters is the one
 * the shift starts on for them.
 */
export function hasTimeOff(ctx: Ctx, employeeId: string, day: string, startSlot?: number): boolean {
  const ix = indexOf(ctx), zone = ctx.personClock && startSlot !== undefined ? ix.zone.get(employeeId) : undefined;
  const on = zone ? localStart(day, startSlot!, ctx.tz, zone).day : day;
  return !!ix.timeOff.get(employeeId)?.some((o) => !o.loan && o.startDay <= on && o.endDay >= on);
}
/** Whether a loan between sites keeps the person from this group on `day` (lent away, or only here on loan and the day is outside it). */
export function blockedByLoan(ctx: Ctx, employeeId: string, day: string): boolean {
  return !!indexOf(ctx).timeOff.get(employeeId)?.some((o) => o.loan && o.startDay <= day && o.endDay >= day);
}
const inEffect = (a: any, day: string) => (!a.effectiveFrom || a.effectiveFrom <= day) && (!a.effectiveTo || a.effectiveTo >= day);
/**
 * The person's availability on the group's `day`, as windows on the GROUP's clock. Availability is written on the person's own clock (blank own zone = the group's), so for someone in another
 * time zone the windows of the days around `day` are moved by the gap between the two clocks on that date (daylight saving included).
 */
function availOn(ctx: Ctx, employeeId: string, dow: number, day: string): any[] {
  const ix = indexOf(ctx);
  const mine = ix.avail.get(employeeId);
  if (!mine) return [];
  const zone = ix.zone.get(employeeId);
  const gapKey = zone ? `${zone}|${day}` : '';
  const gap = zone ? (ix.gap.get(gapKey) ?? ix.gap.set(gapKey, clockGapSlots(ctx.tz, zone, day)).get(gapKey)!) : 0;
  if (!gap) return (mine.get(dow) ?? []).filter((a) => inEffect(a, day));
  return windowsOnGroupClock(day, gap, (local) => (mine.get(dowOf(local)) ?? []).filter((a) => inEffect(a, local)), addDays);
}

/** Why a person cannot work a shift starting at `start` (slot) for `len` slots on `day`, or null when they can. */
export function blockedReason(ctx: Ctx, e: any, day: string, start: number, len: number): string | null {
  if (hasTimeOff(ctx, e.id, day, start)) return 'has approved time off';
  if (ctx.holidayMode === 'CLOSED' && ctx.holidays?.has(day)) return 'is on a public holiday this group does not staff';
  if (blockedByLoan(ctx, e.id, day)) return 'is on loan to another site, or only here on loan, that day';
  const dow = dowOf(day);
  if (dow >= 5 && !e.allowWeekend) return 'does not work weekends';
  if (start + len > SPD && !e.allowOvernight) return 'is not allowed overnight shifts';
  const end = Math.min(SPD, start + len);
  const w = availOn(ctx, e.id, dow, day);
  const open = w.filter((a) => a.kind === 'AVAILABLE');
  if (open.length && !open.some((a) => a.startSlot <= start && a.endSlot >= end)) return 'is outside their available hours';
  if (w.some((a) => a.kind === 'UNAVAILABLE' && a.startSlot < end && a.endSlot > start)) return 'is during a time they are unavailable';
  if (ctx.held?.get(e.id)?.has(day)) return 'is held for their home group, which has no schedule for that day yet';
  const elsewhere = indexOf(ctx).others.get(e.id);
  if (elsewhere) {
    const same = elsewhere.get(day) ?? [];
    const clash = same.find((o) => o.startSlot < start + len && o.startSlot + o.lengthSlots > start);
    if (clash) return `is already scheduled for ${clash.groupName} then`;
    if (same.length) return `already works a shift for ${same[0].groupName} that day (one shift a day across groups)`;
    const rest = Math.round((Number(e.minRestHours) || 0) * 4);
    for (const o of elsewhere.get(addDays(day, -1)) ?? []) if (o.startSlot + o.lengthSlots - SPD > start - rest) return `has too little rest after their shift for ${o.groupName} the day before`;
    for (const o of elsewhere.get(addDays(day, 1)) ?? []) if (start + len - SPD > o.startSlot - rest) return `has too little rest before their shift for ${o.groupName} the next day`;
  }
  return null;
}
function preferenceFor(ctx: Ctx, e: any, day: string, start: number, len: number): number {
  const dow = dowOf(day), end = Math.min(SPD, start + len);
  const pref = availOn(ctx, e.id, dow, day).filter((a) => a.kind === 'PREFERRED');
  const overlap = pref.reduce((s, a) => s + Math.max(0, Math.min(end, a.endSlot) - Math.max(start, a.startSlot)), 0);
  return overlap * 2 >= end - start && overlap > 0 ? 1 : 0;
}

// ---------------------------------------------------------------- requirement from the published short-term forecast

/**
 * Requirement per day/slot, primarily from the published short-term forecast. Any requested day that forecast
 * doesn't reach is filled in, if possible, from a published long-term forecast's daily totals -- projected onto
 * intervals using the queue's own historical shape rather than a real interval forecast, so scheduling can reach
 * past the short-term forecast's horizon. Callers must surface `projected` as lower-confidence.
 */
export async function requirementFor(tenantId: string, groupId: string, days: string[], forecastId?: string, confidence = 50) {
  // a chosen forecast is used as it is; otherwise the live one that covers these days (several can be live, each for its own stretch)
  const v = forecastId
    ? await withTenant(tenantId, (tx) => tx.one<any>(`SELECT * FROM forecast_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND kind = 'SHORT' AND id = $2`, [groupId, forecastId]))
    : pickForDays(await withTenant(tenantId, (tx) => tx.q<any>(`SELECT * FROM forecast_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND kind = 'SHORT' AND status = 'PUBLISHED'`, [groupId])), days);
  if (!v && forecastId) throw bad('That forecast was not found for this group');

  const idx = new Map(days.map((d, i) => [d, i]));
  const required = new Array(days.length * SPD).fill(0);
  const covered = new Set<string>();
  if (v) {
    const { records } = await versionRecords(tenantId, v);
    // planning to a confidence level above 50 raises each interval to what the staffing model needs at the forecast's upper volume
    const risk = confidence > 50 ? await riskRequired(tenantId, v, confidence) : null;
    const af = risk ? await allocationFactorFor(tenantId, v) : 1;       // the busy-day numbers are raised the same way the forecast's own are (records already are)
    for (const r of records) { const i = idx.get(r.day); if (i !== undefined) { required[i * SPD + r.slot] = Math.max(r.required, af > 1 ? Math.ceil((risk?.get(`${r.day}|${r.slot}`) ?? 0) * af - 1e-9) : risk?.get(`${r.day}|${r.slot}`) ?? 0); covered.add(r.day); } }
  }

  const projected = new Set<string>();
  const remaining = days.filter((d) => !covered.has(d));
  if (remaining.length) {
    const lv = await withTenant(tenantId, (tx) => tx.one<any>(
      `SELECT * FROM forecast_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND kind = 'LONG' AND status = 'PUBLISHED' ORDER BY seq DESC LIMIT 1`, [groupId]));
    if (lv) {
      const { required: longReq, uncovered: longUncovered } = await synthesizeLongRangeRequirement(tenantId, groupId, lv.id, remaining);
      const longUncoveredSet = new Set(longUncovered);
      const lf = await allocationFactorFor(tenantId, lv);             // days worked out from the long-term forecast are raised the same way
      remaining.forEach((d, ri) => {
        if (longUncoveredSet.has(d)) return;
        const i = idx.get(d)!;
        for (let slot = 0; slot < SPD; slot++) required[i * SPD + slot] = lf > 1 && longReq[ri * SPD + slot] > 0 ? Math.ceil(longReq[ri * SPD + slot] * lf - 1e-9) : longReq[ri * SPD + slot];
        covered.add(d); projected.add(d);
      });
    }
  }

  // days worked out from a long-term forecast get the group's hours-not-forecast and minimum-staffing windows too (days from the short-term forecast already have them)
  if (projected.size) {
    const wins = await staffingWindows(tenantId, groupId);
    for (const d of projected) {
      const i = idx.get(d)!, dw = dowOf(d);
      for (const w of wins) if (w.dow === dw) for (let slot = w.startSlot; slot < w.endSlot; slot++) {
        const k = i * SPD + slot;
        required[k] = w.kind === 'DEFAULT' ? w.headcount : Math.max(required[k], w.headcount);
      }
    }
  }
  if (!covered.size) throw bad(v
    ? `The forecast "${v.name}" does not cover ${days[0]} to ${days.at(-1)} (it runs ${v.fromDay} to ${v.toDay}), and there is no published long-term forecast to project from either.`
    : 'There is no published short-term or long-term forecast for this group. Publish one under Forecasting first: the schedule is built to match it.');
  return { v, required, uncovered: days.filter((d) => !covered.has(d)), projected: [...projected] };
}

/**
 * Requirement from a manually set weekly coverage template instead of a forecast: a handful of recurring windows
 * (day of week, start/end time, headcount), expanded into the same per-slot array `requirementFor` produces --
 * taking the largest headcount across any windows that cover a slot, 0 where nothing covers it.
 */
export async function requirementForManual(tenantId: string, groupId: string, days: string[]) {
  const windows = await withTenant(tenantId, (tx) => tx.q<any>(
    "SELECT day_of_week, start_slot, end_slot, headcount, kind FROM coverage_windows WHERE tenant_id = :t AND wfm_group_id = $1 AND kind IN ('MANUAL', 'FLOOR')", [groupId]));
  if (!windows.some((w: any) => w.kind === 'MANUAL')) throw bad('No coverage windows are set for this group. Add them under Configuration › WFM Groups before generating without a forecast.');
  const byDow = new Map<number, typeof windows>();
  for (const w of windows) byDow.set(w.dayOfWeek, [...(byDow.get(w.dayOfWeek) ?? []), w]);
  const required = new Array(days.length * SPD).fill(0);
  days.forEach((day, i) => {
    for (const w of byDow.get(dowOf(day)) ?? []) for (let slot = w.startSlot; slot < w.endSlot; slot++) required[i * SPD + slot] = Math.max(required[i * SPD + slot], w.headcount);
  });
  return { required, uncovered: [] as string[], projected: [] as string[] };
}

// ---------------------------------------------------------------- meals and breaks, staggered

export interface PlacedShift { employeeId: string; day: string; dayIdx: number; startSlot: number; length: number; template: any | null; /** where the meal falls, in slots from the start of the shift: what the solver was told */ meal?: number }

/** Where the template puts the meal, or the k-th break (from 1), in slots from the start of a shift of this length. Meals and breaks are only ever moved a limited way from here. */
export function usualActivityStart(t: any, length: number, type: 'MEAL' | 'BREAK', k = 1): number {
  const r = rulesFor(t, length);
  if (type === 'MEAL') return t.mealAnchorSlot ?? Math.round((length - r.mealSlots) / 2);
  return t.breakAnchorSlots?.[k - 1] ?? Math.round((length * k) / (r.breakCount + 1)) - Math.floor(r.breakSlots / 2);
}

export function placeActivities(shifts: PlacedShift[], total: number, minGap = 0): Map<PlacedShift, { type: 'MEAL' | 'BREAK'; startSlot: number; slots: number; split?: boolean }[]> {
  const off = new Array(total + SPD * 2).fill(0);
  const out = new Map<PlacedShift, any[]>();
  const order = [...shifts].sort((a, b) => a.dayIdx - b.dayIdx || a.startSlot - b.startSlot || (a.employeeId < b.employeeId ? -1 : 1));
  for (const s of order) {
    const t = s.template, acts: any[] = [];
    out.set(s, acts);
    if (!t) continue;
    const base = s.dayIdx * SPD + s.startSlot, end = base + s.length;
    const taken = (a: number, n: number, gap: number) => acts.some((x) => a < x.abs + x.slots + gap && a + n + gap > x.abs);
    const put = (type: 'MEAL' | 'BREAK', center: number, n: number, flex: number) => {
      let best = -1, bestCost = Infinity;
      for (const gap of minGap > 0 ? [minGap, 0] : [0]) {      // the working time between them is kept where the shift has room for it
        for (let o = -flex; o <= flex; o++) {
          const a = center + o;
          if (a <= base || a + n >= end || taken(a, n, gap)) continue;
          let cost = 0;
          for (let g = a; g < a + n; g++) cost += off[g] * off[g] + off[g];
          cost += Math.abs(o) * 0.01;
          if (cost < bestCost) { bestCost = cost; best = a; }
        }
        if (best >= 0) break;
      }
      if (best < 0) return;
      for (let g = best; g < best + n; g++) off[g]++;
      acts.push({ type, abs: best, startSlot: best - s.dayIdx * SPD, slots: n, ...(type === 'MEAL' && t.splitShift ? { split: true } : {}) });      // a split shift's gap is fixed: it is not moved with breaks
    };
    // an admin-dragged anchor (from the shift template's timeline) becomes the center of the same flex-window
    // search below, in place of the auto-computed one -- the generator still nudges it to smooth coverage, it just
    // starts from where it was dropped instead of the middle of the shift.
    const r = rulesFor(t, s.length);          // meal and breaks for this shift's own length
    if (r.mealSlots > 0) put('MEAL', base + (s.meal ?? t.mealAnchorSlot ?? Math.round((s.length - r.mealSlots) / 2)), r.mealSlots, s.meal !== undefined || t.splitShift ? 0 : t.flexSlots);      // where the solver assumed it is, when it was told
    for (let k = 1; k <= r.breakCount; k++) {
      const anchor = t.breakAnchorSlots?.[k - 1];
      put('BREAK', base + (anchor ?? Math.round((s.length * k) / (r.breakCount + 1)) - Math.floor(r.breakSlots / 2)), r.breakSlots, t.flexSlots);
    }
    acts.sort((a, b) => a.abs - b.abs);
  }
  for (const [k, v] of out) out.set(k, v.map(({ abs, ...rest }: any) => rest));
  return out;
}

// ---------------------------------------------------------------- validation (independent of the solver)

/** People by id for a context (built once): finding each person by scanning the list made every check cost people x shifts. */
const peopleById = new WeakMap<any[], Map<string, any>>();
function employeeOf(ctx: Ctx, id: string): any | undefined {
  let m = peopleById.get(ctx.employees);
  if (!m) { m = new Map(ctx.employees.map((e) => [e.id, e])); peopleById.set(ctx.employees, m); }
  return m.get(id);
}

export interface ShiftRow { id?: string; employeeId: string; day: string; startSlot: number; lengthSlots: number; templateId: string | null; activities?: { type: string; startSlot: number; slots: number }[] }
export function validateShifts(ctx: Ctx, shifts: ShiftRow[]) {
  const v: { type: string; employeeId: string; employeeName: string; day: string; message: string; severity?: 'BLOCK' | 'WARN' }[] = [];
  const byE = new Map<string, ShiftRow[]>();
  for (const s of shifts) byE.set(s.employeeId, [...(byE.get(s.employeeId) ?? []), s]);
  const tpl = new Map(ctx.templates.map((t) => [t.id, t]));
  const paid = (s: ShiftRow) => paidSlots(tpl.get(s.templateId!), s.lengthSlots) / 4;
  for (const [id, list] of byE) {
    const e = employeeOf(ctx, id);
    if (!e) { v.push({ type: 'ELIGIBILITY', employeeId: id, employeeName: 'Unknown', day: list[0].day, message: 'This person is not eligible for this WFM group' }); continue; }
    const name = `${e.firstName} ${e.lastName}`;
    const add = (type: string, day: string, message: string) => v.push({ type, employeeId: id, employeeName: name, day, message });
    if (!eligible(e, ctx.group.id, ctx.skillBased)) add('ELIGIBILITY', list[0].day, `${name} is ${e.status === 'ACTIVE' ? 'not eligible for this WFM group' : e.status.toLowerCase()}`);
    list.sort((a, b) => (a.day < b.day ? -1 : 1));
    const seen = new Set<string>();
    for (const s of list) {
      if (seen.has(s.day)) add('OVERLAP', s.day, `${name} has two shifts on ${s.day}`);
      seen.add(s.day);
      const why = blockedReason(ctx, e, s.day, s.startSlot, s.lengthSlots);
      if (why) add(why.includes('time off') ? 'TIME_OFF' : why.includes('already scheduled') || why.includes('already works a shift') ? 'DOUBLE_BOOKED' : why.includes('too little rest') ? 'REST' : why.includes('weekend') ? 'WEEKEND' : why.includes('overnight') ? 'OVERNIGHT' : 'AVAILABILITY', s.day, `${name} ${why} on ${s.day}`);
    }
    for (let i = 1; i < list.length; i++) {
      if (list[i].day === addDays(list[i - 1].day, 1)) {
        const gap = SPD + list[i].startSlot - (list[i - 1].startSlot + list[i - 1].lengthSlots);
        if (gap < e.minRestHours * 4) add('REST', list[i].day, `${name} has only ${r1(gap / 4)}h rest before ${list[i].day} (needs ${e.minRestHours}h)`);
      }
    }
    let run = 1;
    for (let i = 1; i < list.length; i++) {
      run = list[i].day === addDays(list[i - 1].day, 1) ? run + 1 : 1;
      if (run === e.maxConsecutiveDays + 1) add('CONSECUTIVE', list[i].day, `${name} works more than ${e.maxConsecutiveDays} days in a row`);
    }
    const weeks = new Map<string, { h: number; n: number }>();
    for (const s of list) { const k = mondayOf(s.day, ctx.weekStart); const w = weeks.get(k) ?? { h: 0, n: 0 }; w.h += paid(s); w.n++; weeks.set(k, w); }
    for (const [wk, w] of weeks) {
      if (w.h > e.maxWeeklyHours + 1e-9) add('WEEKLY_MAX', wk, `${name} works ${r1(w.h)}h in the week of ${wk} (max ${e.maxWeeklyHours}h)`);
      if (w.n > e.workDaysPerWeek) add('DAYS_PER_WEEK', wk, `${name} works ${w.n} days in the week of ${wk} (max ${e.workDaysPerWeek})`);
    }
    // days off side by side in a whole pay week (days worked for other groups count as worked)
    if ((e.minDaysOffTogether ?? 0) > 0 && ctx.period) {
      const worked = new Set([...seen, ...[...(indexOf(ctx).others.get(id)?.keys() ?? [])]]);
      for (const wk of wholeWeeksIn(list.map((s) => s.day), ctx.period, ctx.weekStart)) {
        const best = longestOffRun(worked, wk);
        if (best < e.minDaysOffTogether) add('DAYS_OFF_TOGETHER', wk, `${name} has ${best === 0 ? 'no day' : `at most ${best} ${best === 1 ? 'day' : 'days'}`} off together in the week of ${wk} (needs ${e.minDaysOffTogether})`);
      }
    }
    // full weekends off in each calendar month the person works in (days worked for other groups count as worked)
    if ((e.minWeekendsOffMonth ?? 0) > 0 && ctx.period && ctx.weekendPlan) {
      const worked = new Set([...seen, ...[...(indexOf(ctx).others.get(id)?.keys() ?? [])]]);
      const before = ctx.weekendPlan.offBefore.get(id) ?? [];
      ctx.weekendPlan.months.forEach((mo, i) => {
        if (!list.some((s) => s.day >= mo.first && s.day <= mo.last)) return;
        const need = weekendNeed(e.minWeekendsOffMonth, mo, before[i] ?? 0);
        const off = mo.inPeriod.filter((w) => !w.some((d) => worked.has(d))).length;
        if (off < need) add('WEEKENDS_OFF', mo.first, `${name} has ${off === 0 ? 'no full weekend' : `only ${off} full ${off === 1 ? 'weekend' : 'weekends'}`} off in ${mo.key} (needs ${need}${before[i] ? `, ${before[i]} already off earlier in the month` : ''})`);
      });
    }
    // what this person also works for OTHER published schedules counts toward the same limits; only what the other group's shifts change is reported here (own-only problems are above)
    const away = indexOf(ctx).others.get(id);
    if (away) {
      const theirs = [...away.values()].flat();
      const gname = (list: typeof theirs) => [...new Set(list.map((o) => o.groupName))].join(', ');
      for (const s of list) for (const o of theirs) {
        const dd = Math.round((Date.parse(o.day) - Date.parse(s.day)) / 86400000);
        if (dd === -1 && o.startSlot + o.lengthSlots - SPD > s.startSlot - e.minRestHours * 4) add('REST', s.day, `${name} has only ${r1(Math.max(0, SPD + s.startSlot - (o.startSlot + o.lengthSlots)) / 4)}h rest before ${s.day} after the shift for ${o.groupName} (needs ${e.minRestHours}h)`);
        if (dd === 1 && s.startSlot + s.lengthSlots - SPD > o.startSlot - e.minRestHours * 4) add('REST', o.day, `${name} has only ${r1(Math.max(0, SPD + o.startSlot - (s.startSlot + s.lengthSlots)) / 4)}h rest before the shift for ${o.groupName} on ${o.day} (needs ${e.minRestHours}h)`);
      }
      const kind = new Map<string, 'own' | 'other'>();
      for (const o of theirs) kind.set(o.day, 'other');
      for (const s of list) kind.set(s.day, 'own');
      const dayList = [...kind.keys()].sort();
      let runLen = 1, runOther = kind.get(dayList[0]) === 'other';
      for (let i = 1; i < dayList.length; i++) {
        if (dayList[i] === addDays(dayList[i - 1], 1)) { runLen++; runOther = runOther || kind.get(dayList[i]) === 'other'; } else { runLen = 1; runOther = kind.get(dayList[i]) === 'other'; }
        if (runLen === e.maxConsecutiveDays + 1 && runOther && kind.get(dayList[i]) === 'own') add('CONSECUTIVE', dayList[i], `${name} works more than ${e.maxConsecutiveDays} days in a row counting the days for ${gname(theirs)}`);
      }
      for (const [wk, w] of weeks) {
        const inWeek = theirs.filter((o) => mondayOf(o.day, ctx.weekStart) === wk);
        if (!inWeek.length) continue;
        const extraH = inWeek.reduce((n, o) => n + (o.paidSlots ?? o.lengthSlots) / 4, 0);
        if (w.h <= e.maxWeeklyHours + 1e-9 && w.h + extraH > e.maxWeeklyHours + 1e-9) add('WEEKLY_MAX', wk, `${name} works ${r1(w.h + extraH)}h in the week of ${wk}, ${r1(extraH)}h of it for ${gname(inWeek)} (max ${e.maxWeeklyHours}h)`);
        if (w.n <= e.workDaysPerWeek && w.n + inWeek.length > e.workDaysPerWeek) add('DAYS_PER_WEEK', wk, `${name} works ${w.n + inWeek.length} days in the week of ${wk}, ${inWeek.length} of them for ${gname(inWeek)} (max ${e.workDaysPerWeek})`);
      }
    }
    // the labour-law pack that applies to this person. Rest, weekly hours and days in a row that a BLOCK rule sets are already part of the limits above.
    const lite = list.map((s) => ({ day: s.day, startSlot: s.startSlot, lengthSlots: s.lengthSlots, mealSlots: rulesFor(tpl.get(s.templateId!) ?? ({ workDays: [], earliestStart: 0, latestStart: 0, startStep: 1, lengthSlots: s.lengthSlots, mealSlots: 0, breakCount: 0, breakSlots: 1 } as any), s.lengthSlots).mealSlots }));
    for (const f of checkPerson(ctx.rules.forTeam(e.teamId, id), { id, name, nightConsent: !!e.nightShiftConsent }, lite, ctx.weekStart, ctx.period)) {
      if (f.severity === 'BLOCK' && ['MIN_DAILY_REST_HOURS', 'MAX_WEEKLY_HOURS', 'MAX_CONSECUTIVE_DAYS', 'MIN_DAYS_OFF_TOGETHER'].includes(f.rule)) continue;
      v.push({ type: `LAW_${f.rule}`, severity: f.severity, employeeId: id, employeeName: name, day: f.day, message: f.message });
    }
  }
  return v;
}

// ---------------------------------------------------------------- stats

/** `checked` is the result of validateShifts for the same shifts when the caller already has it (it is the slowest part, so it is never done twice). */
export function computeStats(ctx: Ctx, days: string[], required: number[], shifts: ShiftRow[], solver: any, extra: any = {}, checked?: ReturnType<typeof validateShifts>) {
  const tpl = new Map(ctx.templates.map((t) => [t.id, t]));
  const sched = new Array(days.length * SPD).fill(0);
  const di = new Map(days.map((d, i) => [d, i]));
  let paidH = 0, overtimeH = 0;
  const wk = new Map<string, number>();
  for (const s of shifts) {
    const i = di.get(s.day); if (i === undefined) continue;
    addShiftCoverage(sched, i, s);
    const t = tpl.get(s.templateId!);
    const mealSlots = t?.mealPaid ? 0 : s.activities ? s.activities.filter((a) => a.type === 'MEAL').reduce((n, a) => n + a.slots, 0) : unpaidMeal(t, s.lengthSlots);
    const h = (s.lengthSlots - mealSlots) / 4;
    paidH += h; const k = `${s.employeeId}|${mondayOf(s.day, ctx.weekStart)}`; wk.set(k, (wk.get(k) ?? 0) + h);
  }
  for (const [k, h] of wk) { const e = employeeOf(ctx, k.split('|')[0]); if (e && h > e.weeklyContractHours) overtimeH += h - e.weeklyContractHours; }
  let need = 0, under = 0, over = 0, underIntervals = 0, criticalIntervals = 0;
  for (let g = 0; g < sched.length; g++) {
    need += required[g];
    if (sched[g] < required[g]) { under += required[g] - sched[g]; underIntervals++; if (required[g] > 0 && sched[g] < required[g] * 0.8) criticalIntervals++; }
    else over += sched[g] - required[g];
  }
  const all = checked ?? validateShifts(ctx, shifts);
  const violations = all.filter((x) => x.severity !== 'WARN');
  let premium = 0;
  const byPerson = new Map<string, ShiftRow[]>();
  for (const s of shifts) byPerson.set(s.employeeId, [...(byPerson.get(s.employeeId) ?? []), s]);
  for (const [id, list] of byPerson) {
    const e = employeeOf(ctx, id);
    if (e) premium += premiumHours(ctx.rules.forTeam(e.teamId, e.id), list.map((s) => ({ day: s.day, startSlot: s.startSlot, lengthSlots: s.lengthSlots, mealSlots: unpaidMeal(tpl.get(s.templateId!), s.lengthSlots) })), ctx.weekStart).hours;
  }
  return {
    solver, coverage: { percent: need ? r1((1 - under / need) * 100) : 100, requiredSlots: need, underSlots: under, overSlots: over, underIntervals, criticalIntervals },
    hours: { paid: r1(paidH), overtime: r1(overtimeH), required: r1(need / 4), premium: r1(premium) }, shifts: shifts.length, people: new Set(shifts.map((s) => s.employeeId)).size,
    violations: violations.length, warnings: all.length - violations.length, ...extra,
  };
}


/** One replay step: what changed and the measured result right after it. Runs in the caller's transaction where it can, so it commits with the change. */
export async function revision(tx: Tx, p: Principal, versionId: string, kind: 'GENERATE' | 'EDIT' | 'PUBLISH', summary: string, reason: string | null, st: any) {
  await tx.exec(
    `INSERT INTO schedule_revisions (tenant_id, version_id, n, actor_name, actor_role, kind, summary, reason, coverage, under_slots, overtime_h, paid_h, shifts, people, violations)
     VALUES (:t, $1, (SELECT coalesce(max(n), 0) + 1 FROM schedule_revisions WHERE tenant_id = :t AND version_id = $1), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [versionId, p.name, p.role, kind, summary, reason, st.coverage.percent, st.coverage.underSlots, st.hours.overtime, st.hours.paid, st.shifts, st.people, st.violations]);
}

// ---------------------------------------------------------------- generate

const Weights = z.object({ understaffing: z.number().int().min(0).max(100).default(90), overstaffing: z.number().int().min(0).max(100).default(30), contractHours: z.number().int().min(0).max(100).default(100), preferences: z.number().int().min(0).max(100).default(20), fairness: z.number().int().min(0).max(100).default(30) });
export const GenBody = z.object({
  groupId: uuid, from: z.string().regex(isoDay), weeks: z.number().int().min(1).max(4).default(1), forecastVersionId: uuid.optional(), templateIds: z.array(uuid).optional(),
  employeeIds: z.array(uuid).optional(), excludeEmployeeIds: z.array(uuid).max(5000).optional(), teamIds: z.array(uuid).optional(), guests: z.enum(['AFTER_HOME', 'ALWAYS']).default('AFTER_HOME'), coverageSource: z.enum(['FORECAST', 'MANUAL']).default('FORECAST'),
  weights: Weights.default({ understaffing: 90, overstaffing: 30, contractHours: 100, preferences: 20, fairness: 30 }),
  // everyone keeps one usual start and end time for the whole period (within a tolerance). PREFER trades it off against coverage, REQUIRE never does.
  // Left out, the company default (Configuration > Scheduling Rules) applies. A person's own setting always wins over it.
  consistentTimes: z.object({ mode: z.enum(['OFF', 'PREFER', 'REQUIRE']), startToleranceMin: z.number().int().min(0).max(240).default(0), endToleranceMin: z.number().int().min(0).max(240).default(0) }).optional(),
  deterministic: z.boolean().default(false),       // same input, same schedule: one search thread, counted in solver work not seconds (slower than the default parallel search)
  optimizeBreaks: z.boolean().default(true), breakSlackMin: z.number().int().min(0).max(240).optional(),
  timeLimitSec: z.number().int().min(3).max(120).default(30), name: z.string().trim().max(100).optional(),
  // count what people worked in the 7 days before `from` in the previous published schedule (rest, days in a row, the week's hours, shifts running past midnight)
  useHistory: z.boolean().default(true),
  // assume the week repeats: the last night's shifts past midnight cover the first hours, for a first schedule with nothing before it. One-week schedules only.
  assumeRepeat: z.boolean().default(false),
  // fill the gaps another schedule leaves (a rotation roster): its people count as covering the need, and the people in its crews are not scheduled again
  fillFromVersionId: uuid.optional(),
  weekStart: z.number().int().min(0).max(6).optional(),   // weekday a pay week begins on: Monday 0 ... Sunday 6. Omitted: the group's setting, else the company's, else Monday
  // how sure to be of having enough people: 50 plans to the central forecast, 90 to its upper (P90) volume. Forecast-based schedules only.
  confidence: z.number().int().min(50).max(95).default(50),
  // which solver to use: AUTO tries CP-SAT first and falls back to HiGHS, SCIP and the greedy roster if it fails; the others force one
  solver: z.enum(['AUTO', 'CPSAT', 'HIGHS', 'SCIP', 'GREEDY', 'TIMEFOLD']).default('AUTO'),
  // a group with more candidate shifts than this is split into parts solved side by side (default 120,000). Lower it to try the split on a small group.
  splitAbove: z.number().int().min(500).max(900_000).optional(),
  representativesAbove: z.number().int().min(20).max(1_000_000).optional(),   // a group with more people than this is solved through representatives (default 6,000); tests lower it
  representativeCount: z.number().int().min(10).max(5000).optional(),
});
export type GenInput = z.infer<typeof GenBody>;

/** What a long plan hands to each window it solves: the windows before it (not yet published), people already pinned, and the way out. */
export interface GenExtras {
  historyVersionId?: string;                                   // read the 7 days before `from` from this schedule instead of from published ones
  priorWeekend?: Map<string, number>;                          // weekend shifts each person has already worked earlier in the plan
  pinned?: { employeeId: string; day: string; startSlot: number; lengthSlots: number; templateId?: string | null; activities?: { type: string; startSlot: number; slots: number }[] | null }[];   // shifts that stay as they are; those people-days are not offered, their cover counts and the person is treated as working them
  pinnedLater?: { employeeId: string; day: string }[];         // hand-made shifts after the days being solved: the weekends they use up cannot be counted on as days off
  signal?: AbortSignal;                                        // aborts the solve inside the engine
  interactive?: boolean;                                       // a person is waiting on this request: refuse what is too big to answer while they wait
  onProgress?: (done: number, total: number, note: string) => void;
}

/** Why a schedule no longer matches the forecast it was built from: edited, withdrawn or replaced by a newer published one. Archived schedules are history, never stale. */
const staleOf = (v: any): string[] => v.status === 'ARCHIVED' || v.kind === 'ROTATION' || !v.forecastVersionId ? [] : staleReasons({ settings: v.settings, forecastId: v.forecastVersionId, forecastRevNow: v.forecastRevNow ?? null, forecastStatusNow: v.forecastStatusNow ?? null, newerPublishedForecast: v.newerForecast ?? null });
export const verDto = (v: any) => ({ id: v.id, seq: v.seq, wfmGroupId: v.wfmGroupId, groupName: v.groupName ?? null, name: v.name, status: v.status, kind: v.kind ?? 'DEMAND', coverageSource: v.coverageSource ?? 'FORECAST', periodStart: v.periodStart, periodEnd: v.periodEnd, forecastVersionId: v.forecastVersionId, forecastName: v.forecastName ?? null, rev: v.rev, hasChanges: v.status === 'PUBLISHED' && v.rev !== v.publishedRev, settings: v.settings, stats: v.stats, createdBy: v.createdBy, createdAt: v.createdAt, publishedBy: v.publishedBy, publishedAt: v.publishedAt, publishThrough: v.publishThrough ?? null, stale: staleOf(v), acknowledged: v.ack ?? null, approval: approvalOf(v) });
export const VER_SQL = `SELECT v.*, v.period_start::text AS period_start, v.period_end::text AS period_end, f.name AS forecast_name, g.name AS group_name,
    f.rev AS forecast_rev_now, f.status AS forecast_status_now,
    (SELECT json_build_object('id', n.id, 'name', n.name) FROM forecast_versions n WHERE n.tenant_id = v.tenant_id AND n.wfm_group_id = v.wfm_group_id AND n.kind = 'SHORT' AND n.status = 'PUBLISHED' AND f.id IS NOT NULL AND n.id <> f.id AND n.seq > f.seq AND n.from_day <= v.period_end AND n.to_day >= v.period_start ORDER BY n.seq DESC LIMIT 1) AS newer_forecast
  FROM schedule_versions v LEFT JOIN forecast_versions f ON f.id = v.forecast_version_id LEFT JOIN wfm_groups g ON g.id = v.wfm_group_id WHERE v.tenant_id = :t`;

// The weekday a group's pay week starts on (Monday 0 ... Sunday 6), so every screen can show weeks the way the group is paid.
scheduling.get('/pay-week', requires('schedule:read'), async (req, res) => {
  const p = me(req), groupId = req.query.groupId ? parse(uuid, req.query.groupId) : null;
  res.json(await withTenant(p.tenantId, (tx) => payWeekFor(tx, groupId)));
});

// What the staffing target for these dates looks like, before spending solver time: hours needed, which days have no target, and the busiest hour.
// For a long range it also says which forecast covers each week, how far to trust it, and roughly how long building the plan will take.
scheduling.get('/readiness', requires('schedule:read'), async (req, res) => {
  const p = me(req);
  const groupId = parse(uuid, req.query.groupId), from = parse(z.string().regex(isoDay), req.query.from);
  const weeks = parse(z.coerce.number().int().min(1).max(52), req.query.weeks ?? 1);
  const manual = req.query.coverageSource === 'MANUAL';
  const timeLimit = parse(z.coerce.number().int().min(3).max(120), req.query.timeLimitSec ?? 30), windowWeeks = parse(z.coerce.number().int().min(1).max(4), req.query.windowWeeks ?? 4);
  const solveWeeks = req.query.solveWeeks ? parse(z.coerce.number().int().min(1).max(52), req.query.solveWeeks) : undefined;
  const days = dayRange(from, addDays(from, weeks * 7 - 1));
  const { payWeek, group, people } = await withTenant(p.tenantId, async (tx) => ({
    payWeek: await payWeekFor(tx, groupId), group: await loadGroup(tx, groupId),
    people: (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM employees WHERE tenant_id = :t AND status = 'ACTIVE' AND (primary_group_id = $1 OR eligible_group_ids @> ARRAY[$1::uuid])`, [groupId]))?.n ?? 0,
  }));
  const to = addDays(from, weeks * 7 - 1);
  const shared = await withTenant(p.tenantId, async (tx) => sharedPeople(tx, groupId, from, to, (await tx.q<{ id: string }>(`SELECT id FROM employees WHERE tenant_id = :t AND status = 'ACTIVE' AND (primary_group_id = $1 OR eligible_group_ids @> ARRAY[$1::uuid])`, [groupId])).map((r) => r.id)));
  // people whose home group is another one: they get only the time that group leaves free (not for a group that draws its pool from skills)
  const guests = group && (await withTenant(p.tenantId, (tx) => tx.one('SELECT 1 FROM group_skills WHERE tenant_id = :t AND wfm_group_id = $1 LIMIT 1', [groupId]))) ? [] : await withTenant(p.tenantId, (tx) => tx.q<{ name: string; people: number; scheduled: boolean }>(
    `SELECT g.name, count(*)::int AS people, EXISTS (SELECT 1 FROM schedule_versions v WHERE v.tenant_id = :t AND v.wfm_group_id = g.id AND v.status IN ('DRAFT', 'PUBLISHED') AND v.period_end >= $2::date AND v.period_start <= $3::date) AS scheduled
       FROM employees e JOIN wfm_groups g ON g.id = e.primary_group_id WHERE e.tenant_id = :t AND e.status = 'ACTIVE' AND e.primary_group_id <> $1 AND e.eligible_group_ids @> ARRAY[$1::uuid] GROUP BY g.id, g.name ORDER BY g.name`, [groupId, from, to]));
  const today = todayIn(group.timezone ?? 'UTC');
  const estimate = { people, windows: Math.ceil(Math.min(weeks, solveWeeks ?? Math.min(weeks, 13)) / windowWeeks), seconds: estimateSolveSeconds(people, { weeks, windowWeeks, timeLimitSec: timeLimit, solveWeeks }) };
  try {
    const r = manual ? await requirementForManual(p.tenantId, groupId, days) : await requirementFor(p.tenantId, groupId, days, req.query.forecastVersionId ? parse(uuid, req.query.forecastVersionId) : undefined, parse(z.coerce.number().int().min(50).max(95), req.query.confidence ?? 50));
    let peak = 0;
    for (const v of r.required) peak = Math.max(peak, v);
    const unc = new Set(r.uncovered), proj = new Set(r.projected), horizon: any[] = [];
    for (let w = 0; w < weeks; w++) {
      const wd = days.slice(w * 7, w * 7 + 7), none = wd.filter((d) => unc.has(d)).length, long = wd.filter((d) => proj.has(d)).length;
      const source = manual ? 'MANUAL' : none === wd.length ? 'NONE' : long === wd.length ? 'LONG' : long ? 'MIXED' : 'SHORT';
      const ahead = Math.max(0, Math.floor((new Date(wd[0]).getTime() - new Date(today).getTime()) / 604_800_000));
      horizon.push({ weekStart: wd[0], source, confidence: source === 'NONE' ? 'NONE' : source === 'MANUAL' ? 'HIGH' : source === 'LONG' ? 'LOW' : ahead <= 6 ? 'HIGH' : ahead <= 18 ? 'MEDIUM' : 'LOW' });
    }
    const firstLow = horizon.findIndex((h) => h.confidence === 'LOW');
    res.json({ shared, guests, requiredHours: r.required.reduce((n: number, v: number) => n + v, 0) / 4, peakPeople: peak, uncoveredDays: r.uncovered, projectedDays: r.projected, problem: null, payWeek, horizon, estimate,
      confidenceNote: firstLow > 0 ? `Confidence is lower from week ${firstLow + 1} (${horizon[firstLow].weekStart}): the forecast is less certain that far out, so those weeks are planned as a pattern and re-solved as they come closer.` : firstLow === 0 && weeks > 1 ? 'The forecast is a long-range projection for the whole range, so confidence is lower throughout.' : null });
  } catch (e: any) {
    res.json({ shared, guests, requiredHours: null, peakPeople: null, uncoveredDays: [], projectedDays: [], problem: e?.message ?? 'The staffing target could not be worked out.', payWeek, horizon: [], estimate, confidenceNote: null });
  }
});

/** The list of schedules, newest first, a page at a time: `limit` (up to 200, default 100), `offset`, `status` and `groupIds` (comma-separated), and `q` (name, v-number or group). X-Total-Count says how many match. */
scheduling.get('/versions', requires('schedule:read'), async (req, res) => {
  const q = parse(z.object({
    groupId: uuid.optional(), groupIds: z.string().optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)).pipe(z.array(uuid).max(50).optional()),
    status: z.string().optional().transform((v) => (v ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : undefined)).pipe(z.array(z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED'])).max(3).optional()),
    q: z.string().trim().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).optional(), offset: z.coerce.number().int().min(0).optional(),
  }), req.query);
  const groups = q.groupIds ?? (q.groupId ? [q.groupId] : null);
  const filter = `AND ($1::uuid[] IS NULL OR v.wfm_group_id = ANY($1)) AND ($2::text[] IS NULL OR v.status = ANY($2))
                  AND ($3::text IS NULL OR v.name ILIKE '%' || $3 || '%' OR ('v' || v.seq) = lower($3) OR g.name ILIKE '%' || $3 || '%')`;
  const args = [groups, q.status ?? null, q.q || null];
  const out = await withTenant(me(req).tenantId, async (tx) => ({
    total: (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM schedule_versions v LEFT JOIN wfm_groups g ON g.id = v.wfm_group_id WHERE v.tenant_id = :t ${filter}`, args))!.n,
    rows: await tx.q<any>(`${VER_SQL} ${filter} ORDER BY coalesce(v.published_at, v.created_at) DESC, v.seq DESC LIMIT $4 OFFSET $5`, [...args, q.limit ?? 100, q.offset ?? 0]),
  }));
  res.setHeader('X-Total-Count', String(out.total)); res.setHeader('X-Page-Limit', String(q.limit ?? 100));
  res.json(out.rows.map((v) => {
    // the list is for choosing a schedule: the full report each one carries (the long text about every person and exception) is fetched with the schedule itself, not 100 times here
    const d = verDto(v) as any;
    if (d.settings && typeof d.settings === 'object' && 'report' in d.settings) { const { report: _report, ...rest } = d.settings; d.settings = rest; }
    return d;
  }));
});

/** Work out a schedule for up to four weeks and return it, without saving anything. Used by the generate route and, window by window, by long plans. */
/** People x days a request may cover while the person waits for the answer; more than this is a background plan. */
/** Crews above this many people are solved in parts. */
const SPLIT_PEOPLE = Number(process.env.SPLIT_PEOPLE || 800);
/** How many parts of one build are with the engine at the same time. */
/** Parts of one build with the engines at once: SCHEDULE_PART_PARALLEL, or worked out from how many engines there are right now. */
const partParallel = () => Math.max(1, Number(process.env.SCHEDULE_PART_PARALLEL || partParallelFor(engine.count)));
/** More possible shifts than this (before any thinning) and a request is refused at once. */
const MAX_DETAIL = Number(process.env.SCHEDULE_MAX_DETAIL || 8_000_000);
/** Groups with more people than this are solved through representatives. */
const REPRESENTATIVES_ABOVE = Number(process.env.SCHEDULE_REPRESENTATIVES_ABOVE || 6000);
/** How many people are solved when they are. */
const REPRESENTATIVE_COUNT = Number(process.env.SCHEDULE_REPRESENTATIVE_COUNT || 1600);
const INTERACTIVE_MAX_PERSON_DAYS = Number(process.env.INTERACTIVE_MAX_PERSON_DAYS || 20_000);

export async function runGenerate(p: Principal, b: GenInput, x: GenExtras = {}) {
  // how long each stage took, logged as it ends (so a stage that never ends is visible) and kept with the schedule's solver details
  const phases: Record<string, number> = {};
  let lapAt = Date.now();
  const lap = (name: string) => { const sec = (Date.now() - lapAt) / 1000; lapAt = Date.now(); phases[name] = Math.round(sec * 10) / 10; if (sec >= 1) console.log(`[build] ${name}: ${sec.toFixed(1)} s`); };
  const to = addDays(b.from, b.weeks * 7 - 1), days = dayRange(b.from, to);
  if (b.assumeRepeat && b.weeks !== 1) throw bad('"Assume the week repeats" works for one-week schedules');
  const { ctx: baseCtx, pol, skillRows } = await withTenant(p.tenantId, async (tx) => ({
    ctx: await loadCtx(tx, b.groupId, b.from, to, x.historyVersionId), pol: await loadPolicy(tx),
    skillRows: await tx.q<{ employeeId: string; skillId: string; proficiency: number }>('SELECT employee_id, skill_id, proficiency FROM employee_skills WHERE tenant_id = :t'),
  }));
  const weekStart = b.weekStart ?? baseCtx.weekStart;   // asked for, else the group's pay week, else the company's
  const ctx: Ctx = { ...baseCtx, weekStart };
  // A shift kept by hand is work the person already has, exactly like a shift for another group: it counts toward their weekly hours and days, days in a row, days off
  // together and weekends off, and the shifts either side of it must leave them their rest. Without this the solver filled their week as if it were empty.
  if (x.pinned?.length) {
    const tplOf = new Map(ctx.templates.map((t) => [t.id, t]));
    ctx.others = [...ctx.others, ...x.pinned.map((s) => ({ employeeId: s.employeeId, day: s.day, startSlot: s.startSlot, lengthSlots: s.lengthSlots, groupName: 'this schedule (added by hand)', paidSlots: paidSlots(tplOf.get(s.templateId!), s.lengthSlots) }))];
  }
  const weekendBits = weekendMask(baseCtx.weekendDays ?? cleanWeekend(pol.scheduling.weekendDays));   // this group's weekend days (else the company's): the engine's weekend fairness follows
  lap('load people and rules');
  // same start and end every day: the request wins, else the company default; a person's own setting then wins over both
  const consist = b.consistentTimes ?? pol.scheduling.consistentTimes;
  const startTol = Math.round(consist.startToleranceMin / 15), endTol = Math.round(consist.endToleranceMin / 15);
  const modeOf = (e: any): 'OFF' | 'PREFER' | 'REQUIRE' => (e.shiftConsistency === 'DEFAULT' || !e.shiftConsistency ? consist.mode : e.shiftConsistency);
  const templates = ctx.templates.filter((t) => t.status === 'ACTIVE' && (!b.templateIds || b.templateIds.includes(t.id)));
  if (!templates.length) throw bad('There are no active shift templates. Create some under Scheduling › Shift Templates.');
  // the schedule being filled in: whose shifts already cover the need, and who is in its rotation crews (they are not scheduled a second time)
  let fill: { id: string; name: string; headcount: [number, number][]; crew: Set<string> } | null = null;
  if (b.fillFromVersionId) {
    const loaded = await withTenant(p.tenantId, async (tx) => {
      const v = await loadVersion(tx, b.fillFromVersionId!);
      if (v.wfmGroupId !== b.groupId) throw bad('That schedule belongs to another WFM group');
      return { v, shifts: await shiftsOf(tx, v.id), crew: await tx.q<{ employeeId: string }>('SELECT rm.employee_id FROM rotation_members rm JOIN rotation_patterns rp ON rp.id = rm.pattern_id WHERE rm.tenant_id = :t AND rp.version_id = $1', [v.id]) };
    });
    const di = new Map(days.map((d, i) => [d, i])), cover = new Map<number, number>(), prevDay = addDays(b.from, -1);
    const covered = new Array(days.length * SPD).fill(0);                       // headcount of the schedule being filled in, less meals
    for (const sh of loaded.shifts) {
      const i = di.get(sh.day);
      if (i !== undefined) addShiftCoverage(covered, i, sh);
      else if (sh.day === prevDay) addShiftCoverage(covered, -1, sh);                    // a night shift from the day before covers the first hours, less its meal
    }
    covered.forEach((n, g) => { if (n) cover.set(g, n); });
    fill = { id: loaded.v.id, name: loaded.v.name, headcount: [...cover].sort((x, y) => x[0] - y[0]), crew: new Set(loaded.crew.map((r) => r.employeeId)) };
  }
  const pinnedKey = new Set((x.pinned ?? []).map((s) => `${s.employeeId}|${s.day}`));
  const pinnedCover = new Map<number, number>();
  const pinnedHeads = new Array(days.length * SPD).fill(0);
  for (const sh of x.pinned ?? []) { const i = days.indexOf(sh.day); if (i >= 0) addShiftCoverage(pinnedHeads, i, sh); }
  pinnedHeads.forEach((n, g) => { if (n) pinnedCover.set(g, n); });
  const excluded = b.excludeEmployeeIds?.length ? new Set(b.excludeEmployeeIds) : null;
  let people = ctx.employees.filter((e) => eligible(e, b.groupId, ctx.skillBased) && (!b.employeeIds || b.employeeIds.includes(e.id)) && !excluded?.has(e.id) && (!b.teamIds || (e.teamId && b.teamIds.includes(e.teamId))) && (b.employeeIds || !fill || !fill.crew.has(e.id)));
  if (!people.length) throw bad(b.employeeIds || b.teamIds ? 'No active employees match the people or teams you chose to include.' : fill ? `Everyone in this group is in a crew of "${fill.name}", so nobody is left to fill its gaps. Add people to the group, or choose who to include.` : 'No active employees are assigned to this WFM group. Add them under Workforce › Employees.');
  // guests: people whose home (main) group is another one. They get only the time their home group leaves free: the days it has no schedule for are held back,
  // and its shifts (published, or its newest draft) are respected like any other group's. Skill-based pools and "use them anyway" skip this.
  let guestInfo: { guests: number; heldDays: number; homeNames: string[]; draftShifts: number } | null = null;
  if (b.guests === 'AFTER_HOME' && !ctx.skillBased) {
    const guests = people.filter((e) => e.primaryGroupId && e.primaryGroupId !== b.groupId);
    if (guests.length) {
      const homeIds = [...new Set(guests.map((e) => e.primaryGroupId as string))];
      const { versions, drafts, groupNames } = await withTenant(p.tenantId, async (tx) => {
        const vs = await tx.q<{ id: string; groupId: string; status: string; start: string; end: string; through: string | null; name: string }>(
          `SELECT v.id, v.wfm_group_id AS group_id, v.status, v.period_start::text AS start, v.period_end::text AS "end", v.publish_through::text AS through, g.name
             FROM schedule_versions v JOIN wfm_groups g ON g.id = v.wfm_group_id
            WHERE v.tenant_id = :t AND v.wfm_group_id = ANY($1::uuid[]) AND v.status IN ('DRAFT', 'PUBLISHED') AND v.period_end >= $2::date AND v.period_start <= $3::date
            ORDER BY v.created_at DESC`, [homeIds, b.from, to]);
        const newestDraft = new Map<string, string>();
        for (const v of vs) if (v.status === 'DRAFT' && !newestDraft.has(v.groupId)) newestDraft.set(v.groupId, v.id);
        const used = vs.filter((v) => v.status === 'PUBLISHED' || newestDraft.get(v.groupId) === v.id);
        const draftIds = used.filter((v) => v.status === 'DRAFT').map((v) => v.id);
        const rows = draftIds.length ? await tx.q<any>(
          `SELECT s.employee_id, s.day::text AS day, s.start_slot, s.length_slots, s.template_id, g.name AS group_name, g.timezone AS tz FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id JOIN wfm_groups g ON g.id = v.wfm_group_id
            WHERE s.tenant_id = :t AND s.version_id = ANY($1::uuid[]) AND s.day >= $2::date AND s.day <= $3::date AND s.employee_id = ANY($4::uuid[])`, [draftIds, addDays(b.from, -7), addDays(to, 7), guests.map((e) => e.id)]) : [];
        const gn = await tx.q<{ id: string; name: string }>('SELECT id, name FROM wfm_groups WHERE tenant_id = :t AND id = ANY($1::uuid[])', [homeIds]);
        return { versions: used, drafts: rows, groupNames: new Map(gn.map((r) => [r.id, r.name])) };
      });
      const tplOf = new Map(ctx.templates.map((t) => [t.id, t]));
      ctx.others = [...ctx.others, ...drafts.map((o: any) => ({ employeeId: o.employeeId, ...convertShift(o.day, o.startSlot, o.lengthSlots, o.tz ?? ctx.tz ?? 'UTC', ctx.tz ?? 'UTC'), groupName: `${o.groupName} (draft)`, paidSlots: paidSlots(tplOf.get(o.templateId), o.lengthSlots) }))];
      const covered = new Map<string, Set<string>>();
      for (const v of versions) { const set = covered.get(v.groupId) ?? new Set<string>(); for (const d of days) if (d >= v.start && d <= (v.through && v.through < v.end ? v.through : v.end)) set.add(d); covered.set(v.groupId, set); }
      ctx.held = new Map();
      let heldDays = 0;
      for (const e of guests) { const cov = covered.get(e.primaryGroupId as string); const hold = new Set(days.filter((d) => !cov?.has(d))); if (hold.size) { ctx.held.set(e.id, hold); heldDays += hold.size; } }
      guestInfo = { guests: guests.length, heldDays, homeNames: [...new Set(guests.map((e) => groupNames.get(e.primaryGroupId as string) ?? 'another group'))], draftShifts: drafts.length };
    }
  }
  // someone waiting on a web request cannot be kept waiting for minutes (the connection drops): big builds belong to the background plan
  if (x.interactive && people.length * days.length > INTERACTIVE_MAX_PERSON_DAYS) throw bad(`This is too big to build while you wait (${people.length.toLocaleString('en-US')} people for ${days.length} days). Start it as a background plan instead (Generate Schedule › build in the background), or choose fewer people.`);
  // what the chosen people worked just before this schedule starts, from the published schedule(s)
  let boundary: Boundary | null = null, previousName: string | null = null;
  const tplById = new Map(ctx.templates.map((t) => [t.id, t]));
  // what the same people already work for OTHER groups in the days just before this schedule counts toward the first week's hours and days, days in a row and rest
  const peopleIds = new Set(people.map((e) => e.id));
  const elsewhereBefore: PriorShift[] = ctx.others.filter((o) => o.day < b.from && peopleIds.has(o.employeeId)).map((o) => ({ employeeId: o.employeeId, day: o.day, startSlot: o.startSlot, lengthSlots: o.lengthSlots, paidSlots: o.paidSlots ?? o.lengthSlots }));
  let ownPrior: PriorShift[] = [], ownBoundary: Boundary | null = null;
  if (b.useHistory) {
    const rows = await withTenant(p.tenantId, (tx) => tx.q<{ employeeId: string; day: string; startSlot: number; lengthSlots: number; templateId: string | null; name: string }>(
      `SELECT s.employee_id, s.day::text AS day, s.start_slot, s.length_slots, s.template_id, v.name FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id
        WHERE s.tenant_id = :t AND (($3::uuid IS NULL AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through)) OR v.id = $3::uuid)
          AND s.day >= $1::date - 7 AND s.day < $1::date AND s.employee_id = ANY($2::uuid[])`, [b.from, people.map((e) => e.id), x.historyVersionId ?? null]));
    ownPrior = rows.map((r) => ({ employeeId: r.employeeId, day: r.day, startSlot: r.startSlot, lengthSlots: r.lengthSlots, paidSlots: paidSlots(tplById.get(r.templateId ?? ''), r.lengthSlots) }));
    ownBoundary = boundaryFrom(ownPrior, b.from, (dowOf(b.from) - weekStart + 7) % 7, days.length * SPD);
    previousName = rows[0]?.name ?? null;
  }
  if (ownBoundary || elsewhereBefore.length) {
    const all = boundaryFrom([...ownPrior, ...elsewhereBefore], b.from, (dowOf(b.from) - weekStart + 7) % 7, days.length * SPD);
    // the solver gets everyone's rest, run and week; only the earlier schedule's own shifts that run past midnight cover this schedule's first hours
    boundary = { ...all, carryOver: ownBoundary?.carryOver ?? [], people: ownBoundary?.people ?? 0, shifts: ownBoundary?.shifts ?? 0, carriedPeople: ownBoundary?.carriedPeople ?? 0 };
  }
  // per day: paid slots this person already works for another group (counted by the solver toward the week's hours and days and toward days in a row)
  const extPaidOf = (id: string): number[] => {
    const m = indexOf(ctx).others.get(id);
    if (!m) return [];
    const out = days.map((d) => (m.get(d) ?? []).reduce((n, o) => n + Math.max(1, o.paidSlots ?? o.lengthSlots), 0));
    return out.some((v) => v > 0) ? out : [];
  };
  const { v: fv, required: requiredGross, uncovered, projected } = b.coverageSource === 'MANUAL'
    ? { v: null as any, ...(await requirementForManual(p.tenantId, b.groupId, days)) }
    : await requirementFor(p.tenantId, b.groupId, days, b.forecastVersionId, b.confidence);
  // earlier shifts that run past midnight into the first day still cover its first hours
  // people already scheduled (the day before, or in the schedule being filled in) count as covering their hours
  const baseCarry = mergeCarry(mergeCarry(boundary?.carryOver ?? [], fill?.headcount ?? []), [...pinnedCover].sort((a, c) => a[0] - c[0]));
  const required = netRequired(requiredGross, baseCarry);

  lap('load forecast');
  // requirement per skill, when the group's queues need different skills: coverage is then judged skill by skill
  let skillSplit: { id: string; name: string; required: number[]; needs: Need[]; any?: boolean }[] | null = null;
  if (fv && b.coverageSource !== 'MANUAL') {
    const work = await withTenant(p.tenantId, (tx) => loadSkillWork(tx, b.groupId, fv.id, days));
    if (work) skillSplit = splitBySkill(required, work.skills.map((s) => s.work)).map((req, i) => ({ id: work.skills[i].id, name: work.skills[i].name, required: req, needs: work.skills[i].needs, any: work.skills[i].any }));
  }
  // a person belongs to every kind of work whose needs they meet: each skill at the level it asks (a queue that needs Swahili 3+ and Billing takes only people with both)
  const skillsOf = new Map<string, number[]>();
  if (skillSplit) {
    const levels = new Map<string, Map<string, number>>();
    for (const r of skillRows) (levels.get(r.employeeId) ?? levels.set(r.employeeId, new Map()).get(r.employeeId)!).set(r.skillId, r.proficiency);
    skillSplit.forEach((kind, i) => { for (const [emp, lv] of levels) if (qualifies(kind.needs, (id) => lv.get(id) ?? 0, kind.any)) (skillsOf.get(emp) ?? skillsOf.set(emp, []).get(emp)!).push(i + 1); });
  }

  // A group too large to weigh person by person: solve a sample of each kind of person with the demand scaled to the sample's share, then give everyone else the roster of a
  // sample member of their own kind (see representatives.ts). Everyone is still checked against their own time off, availability and rules afterwards.
  // how many of each calendar month's weekends the person must have fully off (the months the schedule touches), worked out from the rule and the weekends already off earlier in the month
  const wPlan = ctx.weekendPlan;
  // a weekend later in the month that already holds a hand-made shift will not be off, so these days have to make up for it
  const laterDays = new Map<string, Set<string>>();
  for (const s of x.pinnedLater ?? []) (laterDays.get(s.employeeId) ?? laterDays.set(s.employeeId, new Set()).get(s.employeeId)!).add(s.day);
  const offKnown = (id: string): number[] => (wPlan?.months ?? []).map((mo, i) => {
    const later = laterDays.get(id);
    const lost = later ? weekendsOfMonth(`${mo.key}-01`, ctx.weekendDays ?? []).filter((w) => w[w.length - 1] > to && w.some((d) => later.has(d))).length : 0;
    return (wPlan!.offBefore.get(id)?.[i] ?? 0) - lost;
  });
  const weekendNeedOf = (e: any): number[] => { const n = wPlan && (e.minWeekendsOffMonth ?? 0) > 0 ? weekendNeeds(e.minWeekendsOffMonth, wPlan.months, offKnown(e.id)) : []; return n.some((v) => v > 0) ? n : []; };
  const allPeople = people;
  const repsAbove = b.representativesAbove ?? REPRESENTATIVES_ABOVE;
  let rep: Representatives | null = null;
  let solveRequired = required, solveSkillRequired: number[][] | null = skillSplit ? skillSplit.map((sk) => sk.required) : null;
  if (people.length > repsAbove) {
    const tol0 = pol.scheduling.partTimeToleranceHours ?? null;
    const sigOf = (i: number) => { const e = allPeople[i]; return [e.employmentType, e.weeklyContractHours, weeklyCapHours({ employmentType: e.employmentType, contractHours: Number(e.weeklyContractHours), maxHours: Number(e.maxWeeklyHours) }, tol0), e.workDaysPerWeek,
      e.maxConsecutiveDays, e.minDaysOffTogether ?? 0, weekendNeedOf(e).join(','), e.minRestHours, e.shiftConsistency ?? '', e.fixedStartSlot ?? '', e.allowWeekend ? 1 : 0, e.allowOvernight ? 1 : 0, e.nightShiftConsent ? 1 : 0, e.preferredTemplateId ?? '', (skillsOf.get(e.id) ?? []).join(','), extPaidOf(e.id).join(',')].join('|'); };
    rep = pickRepresentatives(allPeople.length, sigOf, b.representativeCount ?? REPRESENTATIVE_COUNT);
    const sizes = [rep.reps.length, allPeople.length - rep.reps.length];
    solveRequired = splitRequirement(required, sizes)[0];
    solveSkillRequired = skillSplit ? skillSplit.map((sk) => splitRequirement(sk.required, sizes)[0]) : null;
    people = rep.reps.map((i) => allPeople[i]);
  }

  // candidate shifts: employee x day x template x start, minus everything the rules already forbid. What rules a person out is counted for the report.
  let options: any[] = [];
  const optionsByPerson = new Map<string, number>(), blockedByPerson = new Map<string, Map<string, number>>(), blockedByTemplate = new Map<string, Map<string, number>>();
  const noun = (why: string) => why.includes('time off') ? 'approved time off' : why.includes('public holiday') ? 'a public holiday this group does not staff' : why.includes('weekend') ? 'no weekend work' : why.includes('overnight') ? 'no overnight shifts'
    : why.includes('outside their available') ? 'availability' : why.includes('unavailable') ? 'times they are unavailable' : why.includes('already scheduled') ? 'a shift in another group' : 'their availability';
  const tallyPerson = (id: string, why: string) => { const m = blockedByPerson.get(id) ?? new Map<string, number>(); m.set(why, (m.get(why) ?? 0) + 1); blockedByPerson.set(id, m); };
  const skillsByPerson = new Map<string, string[]>();
  for (const r of skillRows) skillsByPerson.set(r.employeeId, [...(skillsByPerson.get(r.employeeId) ?? []), r.skillId]);
  // every length and start time is one more candidate shift per person and day; past about 120,000 the solver needs more memory than it should have, so the choices are thinned
  // building the choices for thousands of people is a long stretch of plain computing; letting other requests in every few people keeps the API answering
  const OVER = Symbol('too many candidate shifts');
  /** Build the candidate shifts for one thinning setting. Stops (returns false) the moment there are more than `cap`, so an absurd request never builds millions of them. */
  const buildOptions = async (maxLengths: number, startStride: number, cap = Infinity, subset?: number[]): Promise<boolean> => {
  options = []; optionsByPerson.clear(); blockedByPerson.clear(); blockedByTemplate.clear();
  let sliceStart = Date.now();
  try {
  const lengthsByTemplate = new Map(templates.map((t) => [t.id, offeredLengths(t, maxLengths)]));
  for (const ei of subset ?? people.keys()) {
    const e = people[ei];
    // an assigned usual start time applies unless the person is set to vary freely
    const fixed = e.fixedStartSlot != null && e.shiftConsistency !== 'OFF' ? (e.fixedStartSlot as number) : null;
    const who = { groupIds: [e.primaryGroupId, ...(e.eligibleGroupIds ?? [])].filter(Boolean) as string[], employmentType: e.employmentType as string, skillIds: skillsByPerson.get(e.id) ?? [] };
    for (const [d, day] of days.entries()) {
      // never hold the API for more than a few milliseconds at a time: checked for every person-day, since one person can have thousands of candidate shifts a day
      if (Date.now() - sliceStart > 8) { await new Promise<void>((r) => setImmediate(r)); sliceStart = Date.now(); }
      if (pinnedKey.has(`${e.id}|${day}`)) continue;
      const dow = dowOf(day);
      templates.forEach((t, ti) => {
        const tally = (id: string, why: string) => { tallyPerson(id, why); const m = blockedByTemplate.get(t.id) ?? new Map<string, number>(); m.set(why, (m.get(why) ?? 0) + 1); blockedByTemplate.set(t.id, m); };       // what stops this template being offered is kept per template too, for the report
        if (!t.workDays.includes(dow)) { tally(e.id, 'shift templates that do not run on their days'); return; }
        const notOffered = whyNotOffered(t, who, day);
        if (notOffered) { tally(e.id, notOffered); return; }
        for (const len of lengthsByTemplate.get(t.id)!) {
          const meal = rulesFor(t, len).mealSlots, paid = paidSlots(t, len);
          for (const s of startsFor(t, dow).filter((_, k) => k % startStride === 0)) {
            if (fixed !== null && Math.abs(s - fixed) > startTol) { tally(e.id, 'their assigned start time'); continue; }
            const why = blockedReason(ctx, e, day, s, len);
            if (why) { tally(e.id, noun(why)); continue; }
            if (shiftBlocked(ctx.rules.forTeam(e.teamId, e.id), { nightConsent: !!e.nightShiftConsent }, { startSlot: s, lengthSlots: len, mealSlots: meal })) { tally(e.id, 'a labour-law rule'); continue; }
            const mo = mealOffset(t, len, meal, ei, d);
            options.push({ employee: ei + 1, day: d, template: ti, start_slot: s, length_slots: len, paid_slots: paid, preference: preferenceFor(ctx, e, day, s, len), ...(mo === null ? {} : { gap_start_slot: s + mo, gap_slots: meal }) });
            optionsByPerson.set(e.id, (optionsByPerson.get(e.id) ?? 0) + 1);
            if (options.length > cap) throw OVER;
          }
        }
      });
    }
  }
  } catch (e) { if (e === OVER) return false; throw e; }
  return true;
  };
  // by team where possible; but when the queues need different skills each part gets its fair share of every combination of skills, so every part can cover its share of every skill
  const splitPeopleInto = (n: number) => (skillSplit ? stratifiedIndexes(people.map((e) => (skillsOf.get(e.id) ?? []).join(',')), n) : partitionIndexes(people.map((e) => e.teamId ?? ''), n));
  const MAX_CANDIDATES = b.splitAbove ?? 120_000, PART_TARGET = Math.round(MAX_CANDIDATES * 0.75), MAX_TOTAL = 900_000;
  let thinned: string | null = null, partitions: number[][] | null = null;
  const thinText = (maxLengths: number, stride: number) => `${(options.length).toLocaleString('en-US')} candidate shifts after keeping ${maxLengths === 1 ? 'only the longest length' : `${maxLengths} lengths per template`}${stride > 1 ? ` and every ${stride === 2 ? 'second' : 'fourth'} start time` : ''}`;
  // A quick upper bound first: even with only the longest length and every fourth start, how many shifts could this request ever have? Beyond what the
  // engine can take in parts the answer is no, at once, instead of after minutes of building them.
  const thinnestBound = people.length * days.reduce((n, day) => n + templates.reduce((m, tp) => m + (tp.workDays.includes(dowOf(day)) ? Math.ceil(startsFor(tp, dowOf(day)).length / 4) : 0), 0), 0);
  if (thinnestBound > MAX_TOTAL * 4) throw bad(`This request could produce about ${thinnestBound.toLocaleString('en-US')} possible shifts, more than can be handled even in parts. Choose fewer people, fewer templates, or narrower start windows.`);
  let fits = false, built = '';
  const settings = [[5, 1], [3, 1], [3, 2], [2, 2], [1, 2], [1, 4]] as const;
  const counts = new Map<string, number>(), exact = new Set<string>();          // what each thinning setting gave (a lower bound when building stopped at the cap), so none is built twice
  // How many shifts a thinning setting could have, by arithmetic (lengths x start times x days x templates x people, before anyone's own limits take some away).
  const lengthsAt = new Map<string, number>();
  const perPersonAt = (maxLengths: number, stride: number) => days.reduce((n, day) => n + templates.reduce((m, tp) => {
    const dow = dowOf(day);
    if (!tp.workDays.includes(dow)) return m;
    const lk = `${tp.id}|${maxLengths}`;
    let nl = lengthsAt.get(lk); if (nl === undefined) { nl = offeredLengths(tp, maxLengths).length; lengthsAt.set(lk, nl); }
    return m + nl * Math.ceil(startsFor(tp, dow).length / stride);
  }, 0), 0);
  // Far beyond what thinning can make sense of (every 15-minute start and every length for thousands of people): say so at once, with the numbers, before any work is done.
  const fullDetail = people.length * perPersonAt(5, 1);
  if (fullDetail > MAX_DETAIL) throw bad(`This request has about ${fullDetail.toLocaleString('en-US')} possible shifts (${people.length.toLocaleString('en-US')} people, ${days.length} days, ${templates.length} shift template${templates.length === 1 ? '' : 's'} with many start times and lengths). That is more than can be narrowed down sensibly. Use shift templates with fewer start times (every 30 or 60 minutes) or fewer lengths, or choose fewer people.`);
  // A big request is not built at every setting to see which one fits (that is minutes of work and gigabytes for a request that is far over the limit). A small sample of
  // people, at the thinnest setting, says what share of the possible shifts survive their own limits; the arithmetic then predicts every setting, and settings predicted
  // to be well over the limit are skipped without being built.
  let keepShare: number | null = null;
  if (people.length * perPersonAt(5, 1) > MAX_CANDIDATES) {
    const k = Math.min(people.length, 24), sample = Array.from({ length: k }, (_, i) => Math.floor((i * people.length) / k));
    await buildOptions(1, 4, Infinity, sample);
    keepShare = Math.max(0.02, options.length / Math.max(1, k * perPersonAt(1, 4)));
    built = '';
  }
  const predicted = (maxLengths: number, stride: number) => (keepShare === null ? 0 : people.length * perPersonAt(maxLengths, stride) * keepShare);
  const tryBuild = async (maxLengths: number, stride: number, cap: number) => {
    const k = `${maxLengths}/${stride}`;
    if (keepShare !== null && predicted(maxLengths, stride) > cap * 1.6) { counts.set(k, cap + 1); return false; }       // far over: not worth building to find out
    if ((counts.get(k) ?? 0) > cap) return false;
    if (built !== k || !exact.has(k)) { const ok = await buildOptions(maxLengths, stride, cap); built = k; counts.set(k, ok ? options.length : cap + 1); if (ok) exact.add(k); else return false; }
    return options.length <= cap;
  };
  for (const [maxLengths, stride] of settings.slice(0, 2)) {         // one solve if the choices fit in it
    if (await tryBuild(maxLengths, stride, MAX_CANDIDATES)) { if (maxLengths < 5 || stride > 1) thinned = thinText(maxLengths, stride); fits = true; break; }
  }
  if (!fits) {                                                            // too many for one solve: keep as many choices as memory allows and split the people into parts solved side by side
    let ok = false;
    for (const [maxLengths, stride] of settings) {
      if (await tryBuild(maxLengths, stride, MAX_TOTAL)) { if (maxLengths < 5 || stride > 1) thinned = thinText(maxLengths, stride); ok = true; break; }
    }
    if (!ok) throw bad(`There are more than ${MAX_TOTAL.toLocaleString('en-US')} possible shifts even with the choices thinned, more than can be handled in parts. Choose fewer people, fewer templates or shorter start windows.`);
    partitions = splitPeopleInto(Math.max(2, Math.ceil(options.length / PART_TARGET), Math.ceil(people.length / SPLIT_PEOPLE)));
  }
  // One model for thousands of people finds nothing better than the starting roster in the time it has; several smaller ones solved side by side each improve. So a big crew
  // is split by team into parts of about SPLIT_PEOPLE even when all its candidate shifts would fit in one solve.
  if (!partitions && people.length > SPLIT_PEOPLE) partitions = splitPeopleInto(Math.ceil(people.length / SPLIT_PEOPLE));
  if (!options.length) throw bad(`Every possible shift is ruled out by availability, time off or template days. Check availability and shift templates.${guestInfo?.heldDays ? ' The people from other home groups are held back until their home group has a schedule for these dates: build that first, or choose "Use shared people even if their home group is not scheduled".' : ''}`);

  // part-time, contract and temporary staff are held to their contract plus a tolerance; say so plainly when their shift lengths cannot make it
  const tolerance = pol.scheduling.partTimeToleranceHours ?? null;
  const capHoursOf = (e: any) => {
    const base = weeklyCapHours({ employmentType: e.employmentType, contractHours: Number(e.weeklyContractHours), maxHours: Number(e.maxWeeklyHours) }, tolerance);
    return pol.scheduling.overtime === 'NEVER' && Number(e.weeklyContractHours) > 0 ? Math.min(base, Number(e.weeklyContractHours)) : base;       // no planned overtime: the contract is the ceiling
  };
  const paidByPerson = new Map<number, Set<number>>();
  for (const o of options) { const set = paidByPerson.get(o.employee) ?? new Set<number>(); set.add(o.paid_slots); paidByPerson.set(o.employee, set); }
  const misfits: { name: string; contractHours: number; closestHours: number | null }[] = [];
  people.forEach((e, i) => {
    const contract = Number(e.weeklyContractHours);
    if (e.employmentType === 'FULL_TIME' || !(contract > 0) || !paidByPerson.has(i + 1)) return;
    const f = contractFit([...paidByPerson.get(i + 1)!], e.workDaysPerWeek, Math.round(contract * 4), Math.round(capHoursOf(e) * 4));
    if (!f.ok) misfits.push({ name: `${e.firstName} ${e.lastName}`, contractHours: contract, closestHours: f.closest === null ? null : f.closest / 4 });
  });

  lap('candidate shifts');
  const W = b.weights;
  const dstAdjust = restAdjust(days, ctx.tz ?? 'UTC'), clockChanges = dstAdjust.some((v) => v !== 0);
  // The soft goals (usual times, preferences, fairness) must never be worth more than a slot of uncovered demand: if the weights would let them, cover is priced up to that floor and the build says so
  const softSwing = W.preferences + (consist.mode === 'PREFER' || people.some((e: any) => e.shiftConsistency === 'PREFER') ? 400 : 0) + (W.fairness > 0 ? Math.max(1, Math.floor(W.fairness / 8)) * 24 : 0);
  const wUnder = W.understaffing > 0 ? Math.max(W.understaffing * 10, softSwing) : 0, holidayCost = pol.scheduling.holidays === 'AVOID' ? wUnder * 24 : 0;       // a holiday shift must be worth about three quarters of a shift's cover
  const optionsOf: any[][] = people.map(() => []);
  for (const o of options) optionsOf[o.employee - 1].push(o);
  const everyone = people.map((_, i) => i);
  const reqs = partitions ? splitRequirement(solveRequired, partitions.map((q) => q.length)) : [solveRequired];
  const skillReqs = partitions && skillSplit ? skillSplit.map((sk, i) => splitRequirement(solveSkillRequired![i], partitions!.map((q) => q.length))) : null;
  const progress = (partitions ?? [everyone]).map(() => 0);
  const solvePart = (who: number[], k: number) => {
    const local = new Map(who.map((gi, j) => [gi + 1, j + 1]));
    return engine.scheduleStream({
      days: days.length, first_dow: dowOf(b.from), week_start: weekStart, weekend_mask: weekendBits, weekend_months: wPlan && wPlan.months.length ? engineMonths(wPlan.months, b.from) : [], required: reqs[k],
      employees: who.map((gi, j) => { const e = people[gi]; return {
        id: j + 1, max_week_slots: Math.round(capHoursOf(e) * 4), min_week_slots: Math.round(e.weeklyContractHours * 4), max_consecutive: e.maxConsecutiveDays, min_days_off_together: e.minDaysOffTogether ?? 0, weekend_need: weekendNeedOf(e), rest_slots: Math.round(e.minRestHours * 4), max_days_week: e.workDaysPerWeek,
        consist_mode: { DEFAULT: 0, OFF: 1, PREFER: 2, REQUIRE: 3 }[(e.shiftConsistency ?? 'DEFAULT') as 'DEFAULT'], skill_ids: skillsOf.get(e.id) ?? [],
        ...priorFields(boundary?.byEmployee.get(e.id)), prior_weekend: x.priorWeekend?.get(e.id) ?? 0, ext_paid: extPaidOf(e.id),
      }; }),
      options: who.flatMap((gi) => optionsOf[gi].map((o) => (ctx.holidays?.has(days[o.day]) ? { ...o, employee: local.get(gi + 1)!, unsocial: true, cost: holidayCost } : { ...o, employee: local.get(gi + 1)! }))),
      w_overtime: pol.scheduling.overtime === 'WHEN_SHORT' ? Math.round(wUnder * 0.5) : 0, dst_rest_adjust: clockChanges ? dstAdjust : [],
      time_limit_sec: b.timeLimitSec, w_under: wUnder, w_over: W.overstaffing, w_hours: W.contractHours, w_pref: W.preferences, w_fair: W.fairness, workers: 8,
      consistency_mode: { OFF: 0, PREFER: 1, REQUIRE: 2 }[consist.mode], start_tol_slots: startTol, end_tol_slots: endTol, w_consist: 200,
      skill_requirements: (skillSplit ?? []).map((sk, i) => ({ id: i + 1, required: skillReqs ? skillReqs[i][k] : solveSkillRequired![i] })), wrap: b.assumeRepeat,
      deterministic: b.deterministic, backend: b.solver === 'AUTO' ? '' : b.solver === 'TIMEFOLD' ? 'timefold,cpsat,greedy' : b.solver.toLowerCase(),     // Timefold only runs where the service is set up and the request's rules are ones it implements: CP-SAT is behind it for the rest
    }, { timeoutMs: (b.timeLimitSec + 60 + 45 * b.weeks) * 1000 * 3 * Math.max(1, Math.ceil((partitions?.length ?? 1) / (2 * engine.count))), signal: x.signal,
      onEvent: (ev) => { progress[k] = ev.chunks ? ev.chunk / ev.chunks : 0; const mean = progress.reduce((a, c) => a + c, 0) / progress.length; x.onProgress?.(Math.round(mean * 1000), 1000, ev.note); } });   // preparing each week's model takes time on top of the search, and a fallback solver gets a second go
  };
  // a few parts at a time, not all at once: every part sent to the engine waits there for the solver, holding a thread, and a build of ten parts next to another build would otherwise
  // leave no thread free for the short calls (staffing, forecasts) that other screens and builds make
  const parts = partitions ?? [everyone], results: any[] = new Array(parts.length);
  let nextPart = 0, failedPart = false;
  await Promise.all(Array.from({ length: Math.min(partParallel(), parts.length) }, async () => {
    for (;;) {
      const k = nextPart++;
      if (k >= parts.length || failedPart) return;
      try { results[k] = await solvePart(parts[k], k); } catch (e) { failedPart = true; throw e; }
    }
  }));
  // one answer from the parts, judged for the whole group (see combineParts)
  const res1: any = combineParts(results, partitions);
  lap('solve');
  if (res1.status === 'INFEASIBLE') throw bad('The rules cannot all be met with these people. Relax availability, contract limits or add people.');
  if (res1.status !== 'OPTIMAL' && res1.status !== 'FEASIBLE') throw bad(`The solver did not return a schedule in the ${b.timeLimitSec} seconds it was given (${res1.status.toLowerCase()}). Try a longer solver time, fewer people or fewer shift templates.`);

  let repNote: string | null = null;
  if (rep) {
    // everyone takes the roster of their representative, minus whatever their own time off, availability, labour-law rules or last shift before this schedule rule out
    const byRep = new Map<number, any[]>();
    for (const a of res1.assignments) { const l = byRep.get(a.employee - 1); if (l) l.push(a); else byRep.set(a.employee - 1, [a]); }
    const out: any[] = []; let dropped = 0, copied = 0, sliceAt = Date.now();
    for (const [pi, e] of allPeople.entries()) {
      if (Date.now() - sliceAt > 8) { await new Promise<void>((r) => setImmediate(r)); sliceAt = Date.now(); }
      const r = rep.repOf[pi], list = byRep.get(r);
      if (!list) continue;
      if (rep.reps[r] === pi) { for (const a of list) out.push({ ...a, employee: pi + 1 }); continue; }
      const prior = boundary?.byEmployee.get(e.id), restSlots = Math.round(e.minRestHours * 4);
      for (const a of list) {
        copied++;
        const why = blockedReason(ctx, e, days[a.day], a.start_slot, a.length_slots);
        const restBroken = a.day === 0 && prior && prior.endSlot !== null && prior.endSlot - SPD > a.start_slot - restSlots;
        if (why || restBroken || shiftBlocked(ctx.rules.forTeam(e.teamId, e.id), { nightConsent: !!e.nightShiftConsent }, { startSlot: a.start_slot, lengthSlots: a.length_slots, mealSlots: rulesFor(templates[a.template], a.length_slots).mealSlots })) { dropped++; continue; }
        out.push({ ...a, employee: pi + 1 });
      }
    }
    for (const e of allPeople) if (!optionsByPerson.has(e.id)) optionsByPerson.set(e.id, 1);
    res1.assignments = out;
    repNote = `This group has ${allPeople.length.toLocaleString('en-US')} people, too many to weigh one by one. ${rep.reps.length.toLocaleString('en-US')} of them, in proportion to each kind of contract, were solved against their share of the demand, and everyone else was given the roster of one of those of their own kind. ${dropped.toLocaleString('en-US')} of ${copied.toLocaleString('en-US')} copied shifts were left out because that person's own time off, availability, rest or labour-law rules did not allow them, so cover can be a little below what the solve reached. Names and teams are not matched, so people in one team can have identical days off.`;
    people = allPeople;
  }

  // the meal window each chosen shift was offered with (an option is the person, day, template, start and length)
  const mealOf = new Map<string, number>();
  for (const o of options) if (o.gap_slots) mealOf.set(`${o.employee}|${o.day}|${o.template}|${o.start_slot}|${o.length_slots}`, o.gap_start_slot - o.start_slot);
  const chosen: PlacedShift[] = res1.assignments.map((a: any) => ({ employeeId: people[a.employee - 1].id, day: days[a.day], dayIdx: a.day, startSlot: a.start_slot, length: a.length_slots, template: templates[a.template], meal: mealOf.get(`${a.employee}|${a.day}|${a.template}|${a.start_slot}|${a.length_slots}`) }));
  // when the week is assumed to repeat, what the last night's shifts leave running past midnight covers the first hours: the requirement shown and judged is net of it
  const repeatSpill = b.assumeRepeat ? spillOver(chosen, days.length - 1, days.length * SPD) : [];
  const requiredFinal = netRequired(required, repeatSpill);
  const carryOver = mergeCarry(baseCarry, repeatSpill);
  const minGapSlots = Math.round((pol.scheduling.breakMinGapMin ?? 60) / 15);
  const acts = placeActivities(chosen, days.length * SPD, minGapSlots);
  lap('place meals and breaks');
  // meals and breaks: move each within its slack to where the phones need people most
  const slackMin = b.breakSlackMin ?? pol.scheduling.breakSlackMin;
  let breakResult: { shiftsChanged: number; phoneShortfallBefore: number; phoneShortfallAfter: number } | null = null;
  if (b.optimizeBreaks && slackMin >= 0) {
    const q: (QShift & { placed: PlacedShift })[] = chosen.map((s) => ({ employeeId: s.employeeId, day: s.day, startSlot: s.startSlot, lengthSlots: s.length, templateId: s.template.id, activities: acts.get(s) ?? [], placed: s }));
    const r = optimizeBreaks({ days, shifts: q, required: requiredFinal, shrinkage: ctx.group.shrinkage ?? 0, slackSlots: Math.round(slackMin / 15), flexOf: (s) => (s as any).placed.template?.flexSlots ?? 0, minGapSlots, usualOf: (s, type, k) => { const x = (s as any).placed; return x.template ? usualActivityStart(x.template, x.length, type, k) : undefined; } });
    for (const m of r.moved) acts.set((m.shift as any).placed, m.activities as any);
    breakResult = { shiftsChanged: r.shiftsChanged, phoneShortfallBefore: r.phoneShortfallBefore, phoneShortfallAfter: r.phoneShortfallAfter };
  }
  lap('optimise breaks');
  const rows: ShiftRow[] = chosen.map((s) => ({ employeeId: s.employeeId, day: s.day, startSlot: s.startSlot, lengthSlots: s.length, templateId: s.template.id, activities: acts.get(s) ?? [] }));
  const solver = { status: res1.status, gap: res1.gap, windowed: !!res1.windowed, deterministic: b.deterministic, score: res1.scored ? res1.score : null, capabilityNotes: res1.capability_notes ?? [], advice: res1.advice || null, verdict: res1.verdict ? { checked: !!res1.verdict.checked, valid: !!res1.verdict.valid, status: res1.verdict.status || 'NOT_CHECKED', coverageStatus: res1.verdict.coverage_status || null, hardViolations: res1.verdict.hard_violations ?? 0, softWarnings: res1.verdict.soft_warnings ?? 0, note: res1.verdict.note ?? '', findings: (res1.verdict.findings ?? []).map((f: any) => ({ code: f.code, message: f.message })) } : null, scoreTerms: (res1.score_terms ?? []).map((t: any) => ({ name: t.name, value: t.value })), partitioned: !!res1.partitioned, partsOptimal: res1.partsOptimal ?? 0, bound: res1.best_bound ?? null, wallSec: res1.wall_sec, variables: res1.variables, constraints: res1.constraints, objective: res1.objective, candidates: options.length, people: people.length, backend: res1.backend || 'cpsat', attempts: res1.attempts ?? [], parts: partitions ? partitions.map((q) => q.length) : null, phasesSec: phases };
  // parts where the optimiser found nothing better than the plain starting roster (or placed nobody): said plainly, not left for someone to notice in the solver details
  const rosterOnlyParts = (res1.attempts ?? []).filter((a: string) => /cpsat: .*(starting roster only|placed nobody|failed|ended without)/.test(a)).length;
  const rosterOnly = rosterOnlyParts ? `${rosterOnlyParts === 1 && !partitions ? 'The optimiser' : `The optimiser, for ${rosterOnlyParts} of ${partitions?.length ?? 1} part${(partitions?.length ?? 1) === 1 ? '' : 's'}`} found nothing better than the starting roster in the time given, so that part of the schedule is that roster. It is valid (every rule is met) and may already be close to the best. If cover or contract hours look weak, choose fewer shift templates or start times first: in our tests a group of about 350 people was tuned with about 20,000 shift choices (people x days x start times) and was not with about 40,000, whatever the solver time. Fewer people also helps.` : null;
  const stats = computeStats(ctx, days, requiredFinal, rows, solver, { uncoveredDays: uncovered, projectedDays: projected });
  lap('check rules and coverage');
  if (res1.verdict?.checked && !res1.verdict.valid) {
    console.error(`[schedule] the engine's own check found ${res1.verdict.hard_violations} rule violation(s) in the roster it returned (solver ${res1.backend}): ${res1.verdict.findings?.[0]?.message ?? ''}`);
  }
  // the independent check (validateShifts, which shares nothing with the solver) is the last word: a solver answer that breaks a rule is a defect, said loudly and counted
  if (stats.violations > 0) {
    invalidBuilds.count++; invalidBuilds.violations += stats.violations;
    console.error(`[schedule] the solver's answer for group ${b.groupId} breaks ${stats.violations} rule(s) according to the independent check (solver ${res1.backend}, ${people.length} people): the schedule is saved as a draft with the violations listed and cannot be published until they are fixed`);
  }
  const modeText = { OFF: 'Off', PREFER: 'Preferred', REQUIRE: 'Required' };
  const personal = people.filter((e) => e.shiftConsistency && e.shiftConsistency !== 'DEFAULT').length, fixedN = people.filter((e) => e.fixedStartSlot != null).length;
  const shared = await withTenant(p.tenantId, (tx) => sharedPeople(tx, b.groupId, b.from, to, allPeople.map((e) => e.id)));
  // which templates were used, and why not: the shortage that is left, by time of day, against the hours each template can cover
  const placedCover = new Array(days.length * SPD).fill(0);
  rows.forEach((r, i) => { const di = days.indexOf(r.day); if (di >= 0) addShiftCoverage(placedCover, di, { startSlot: r.startSlot, lengthSlots: r.lengthSlots, activities: acts.get(chosen[i]) ?? [] } as any); });
  const shortByTimeOfDay = new Array(SPD).fill(0);
  for (let g = 0; g < requiredFinal.length; g++) shortByTimeOfDay[g % SPD] += Math.max(0, requiredFinal[g] - placedCover[g]);
  const offeredByTemplate = new Map<string, number>();
  for (const o of options) { const id = templates[o.template]?.id; if (id) offeredByTemplate.set(id, (offeredByTemplate.get(id) ?? 0) + 1); }
  const templateUse = templateUsage({
    templates: templates.map((t) => ({ id: t.id, name: t.name, lengthSlots: t.lengthSlots, starts: [...new Set([0, 1, 2, 3, 4, 5, 6].flatMap((dow) => startsFor(t, dow)))] })),
    shifts: rows, offered: offeredByTemplate, blocked: blockedByTemplate, shortByTimeOfDay, rosterOnly: !!rosterOnly,
  });
  const report = buildReport({
    templateUse,
    pool: people, requested: { employeeIds: b.employeeIds, teamIds: b.teamIds }, poolSize: people.length, shifts: rows.map((r, i) => ({ ...r, activities: acts.get(chosen[i]) ?? [] })), optionsByPerson, blockedByPerson,
    uncoveredDays: uncovered, projectedDays: projected, coveragePercent: stats.coverage.percent, targetCoverage: pol.scheduling.targetCoverage, violations: stats.violations, solverStatus: res1.status === 'OPTIMAL' && res1.gap > 0.0005 ? 'FEASIBLE' : res1.status,     // stopped once proven close enough is still "not proven best"
    allEmployees: ctx.employees, groupId: b.groupId, templatesUsed: templates.length,
    consistencyNote: consist.mode !== 'OFF' || personal || fixedN ? `Company setting: ${modeText[consist.mode]}${consist.mode !== 'OFF' ? `, start may vary ${consist.startToleranceMin} min, end ${consist.endToleranceMin} min` : ''}. ${personal} ${personal === 1 ? 'person has' : 'people have'} their own setting and ${fixedN} ${fixedN === 1 ? 'has' : 'have'} an assigned start time.` : null,
    historyNote: boundary ? historyNote(boundary, previousName) : null,
    sharedNote: sharedText(shared),
    guestNote: guestInfo ? guestText(guestInfo) : null,
    draftNotes: shared.drafts.map((d) => draftText(d)),
    partNote: partitions ? `This group is too large for one solve, so its ${people.length.toLocaleString('en-US')} people were split into ${partitions.length} parts of about ${Math.round(people.length / partitions.length).toLocaleString('en-US')} (by team where possible, or an even share of every skill combination when the queues need different skills), each given its share of the demand in every quarter-hour and solved side by side. Cover is judged on the whole group. People cannot be lent from one part to another, so a little pooling benefit is given up. ${res1.partsOptimal} of the ${partitions.length} parts were proven the best possible for their share; the group as a whole is not proven best, and is within about ${Math.round((res1.gap ?? 0) * 1000) / 10}% of the best those parts could reach together.` : null,
    rosterOnlyNote: rosterOnly,
    representativeNote: repNote,
    thinNote: thinned ? `The choices were thinned to keep the problem a size the solver handles well: ${thinned}. Fewer people, fewer templates or narrower start windows keep every option.` : null,
    repeatNote: b.assumeRepeat ? `Assuming the week repeats: ${repeatSpill.length ? `the shifts that run past the last midnight cover the first hours of Monday${repeatSpill[0] ? ` (up to ${Math.max(...repeatSpill.map((x) => x[1]))} people)` : ''}` : 'no shift runs past the last midnight, so the first hours get no help'}. Check this against the week before when you publish.` : null,
    crewNote: crewSizeNote({ people: people.length, contractHours: people.reduce((n, e) => n + Number(e.weeklyContractHours), 0) * b.weeks, requiredSlots: requiredFinal.reduce((n, x) => n + x, 0) }),
    contractNote: contractFitNote(misfits, tolerance),
    weightsNote: wUnder > W.understaffing * 10 ? `The cost of understaffing was raised from ${W.understaffing * 10} to ${wUnder} so that usual times, preferences and fairness can never be worth more than leaving cover short.` : null,
    hoursNote: (() => { const paidBy = new Map<string, number>(); for (const s of chosen) paidBy.set(s.employeeId, (paidBy.get(s.employeeId) ?? 0) + paidSlots(s.template, s.length)); const crew = crewSizeNote({ people: people.length, contractHours: people.reduce((n, e) => n + Number(e.weeklyContractHours), 0) * b.weeks, requiredSlots: requiredFinal.reduce((n, x) => n + x, 0) }); return underContractNote({ people: people as any, paidSlotsByPerson: paidBy, weeks: days.length / 7, crewIsLarge: !!crew }); })(),
    skillNote: skillSplit ? `Requirement split between ${skillSplit.map((s) => s.name).join(', ')} by workload; each skill is covered by the people who hold it.` : null,
  });

  lap('write the report');
  return { b, to, days, fv, W, consist, templates, carryOver, weekStart, fill, boundary, slackMin, breakResult, skillSplit, report, stats, chosen, acts, rows, solver, required: requiredFinal, uncovered, projected };
}
export type Generated = Awaited<ReturnType<typeof runGenerate>>;

/** The settings stored with a generated schedule. */
export const settingsOf = (g: Generated) => ({ weights: g.W, consistentTimes: g.consist, timeLimitSec: g.b.timeLimitSec, templateIds: g.templates.map((t) => t.id), forecastRev: g.fv?.rev ?? null, carryOver: g.carryOver, assumeRepeat: g.b.assumeRepeat, weekStart: g.weekStart,
  request: { guests: g.b.guests, employeeIds: g.b.employeeIds ?? null, excludeEmployeeIds: g.b.excludeEmployeeIds ?? null, teamIds: g.b.teamIds ?? null, solver: g.b.solver },   // what a regenerate needs to repeat this run
  fillsFrom: g.fill ? { versionId: g.fill.id, name: g.fill.name, people: g.fill.crew.size } : null, confidence: g.b.coverageSource === 'MANUAL' ? 50 : g.b.confidence,
  history: g.boundary ? { people: g.boundary.people, shifts: g.boundary.shifts, carriedPeople: g.boundary.carriedPeople } : null, breakSlackMin: g.slackMin, breaks: g.breakResult, skills: g.skillSplit?.map((s) => ({ id: s.id, name: s.name })) ?? null, report: g.report,
  solverChoice: g.b.solver });

/** Write the shifts of a generated window into a schedule. */
export async function insertGenerated(tx: Tx, versionId: string, g: Generated, source: 'SOLVER' | 'PATTERN' = 'SOLVER') {
  if (!g.chosen.length) return;
  await tx.exec(
    `INSERT INTO schedule_shifts (tenant_id, version_id, employee_id, day, template_id, start_slot, length_slots, activities, source)
     SELECT :t, $1, x.e, x.d, x.tp, x.s, x.l, x.a::jsonb, $8 FROM unnest($2::uuid[], $3::date[], $4::uuid[], $5::int[], $6::int[], $7::text[]) AS x(e, d, tp, s, l, a)`,
    [versionId, g.chosen.map((s) => s.employeeId), g.chosen.map((s) => s.day), g.chosen.map((s) => s.template.id), g.chosen.map((s) => s.startSlot), g.chosen.map((s) => s.length), g.chosen.map((s) => JSON.stringify(g.acts.get(s) ?? [])), source]);
}

/** Save a generated schedule as the next numbered version. */
export async function saveGenerated(p: Principal, req: any, g: Generated) {
  const { b, to, fv, stats, solver, rows } = g;
  const out = await withTenant(p.tenantId, async (tx) => {
    await tx.exec('SELECT pg_advisory_xact_lock(hashtext($1))', [`sv:${b.groupId}`]);
    const seq = (await tx.one<{ n: number }>('SELECT coalesce(max(seq), 0) + 1 AS n FROM schedule_versions WHERE tenant_id = :t AND wfm_group_id = $1', [b.groupId]))!.n;
    const name = b.name || `Schedule v${seq} · ${b.weeks} wk from ${b.from}`;
    const v = await tx.one<any>(
      `INSERT INTO schedule_versions (tenant_id, wfm_group_id, seq, name, period_start, period_end, forecast_version_id, coverage_source, settings, stats, created_by)
       VALUES (:t, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [b.groupId, seq, name, b.from, to, fv?.id ?? null, b.coverageSource, JSON.stringify(settingsOf(g)), JSON.stringify(stats), p.name]);
    await insertGenerated(tx, v!.id, g);
    await audit(tx, p, req, { action: 'GENERATE', entityType: 'SCHEDULE_VERSION', entityId: v!.id, entityName: name, after: { coverage: stats.coverage.percent, shifts: rows.length, solver: solver.status, backend: solver.backend, gap: solver.gap } });
    await revision(tx, p, v!.id, 'GENERATE', `Schedule generated by the solver (${solver.status}${solver.backend !== 'cpsat' ? `, ${solver.backend}` : ''})`, null, stats);
    return (await tx.q<any>(`${VER_SQL} AND v.id = $1`, [v!.id]))[0];
  });
  publish(p.tenantId, ['schedule', 'generated'], { id: out.id, name: out.name, by: p.name });
  return out;
}

scheduling.post('/versions', requires('schedule:generate'), async (req, res) => {
  const p = me(req), b = parse(GenBody, req.body);
  res.status(201).json(verDto(await saveGenerated(p, req, await runGenerate(p, b, { interactive: true }))));
});

// ---------------------------------------------------------------- read a version

export async function loadVersion(tx: Tx, id: string) {
  const v = (await tx.q<any>(`${VER_SQL} AND v.id = $1`, [id]))[0];
  if (!v) throw notFound('Schedule version');
  return v;
}
export async function shiftsOf(tx: Tx, versionId: string): Promise<(ShiftRow & { id: string; activities: any[]; source: string })[]> {
  return tx.q<any>('SELECT id, employee_id, day::text AS day, template_id, start_slot, length_slots, activities, source FROM schedule_shifts WHERE tenant_id = :t AND version_id = $1 ORDER BY day, start_slot', [versionId]);
}
/**
 * Recompute requirement, coverage and violations from what is stored now (after manual edits or changed employee data).
 * A screen asks for this several ways at once (the schedule, its coverage, its plan, its quality); asks made while one is being worked out share its answer
 * instead of each repeating the work. Nothing is kept after it finishes, so a later ask always sees current data.
 */
const liveInFlight = new Map<string, Promise<Awaited<ReturnType<typeof computeLive>>>>();
type Live = Awaited<ReturnType<typeof computeLive>>;
/** The last few results, kept for a few seconds so a person moving between screens of one schedule does not make the server work it all out again. Any change made through the API clears them. */
const liveKept = new Map<string, { at: number; value: Live }>();
const LIVE_KEEP_MS = Number(process.env.LIVE_STATS_KEEP_SECONDS || 20) * 1000, LIVE_KEEP_MAX = 4;
export function invalidateLive() { liveKept.clear(); }
export function liveStats(tenantId: string, v: any, fresh = false): Promise<Live> {
  if (fresh) return computeLive(tenantId, v);          // right after a change, or to decide whether a change is allowed: never reuse work that began before it
  const key = `${tenantId}|${v.id}|${v.rev}|${v.forecastVersionId ?? ''}|${v.status}|${v.publishThrough ?? ''}`;
  const kept = liveKept.get(key);
  if (kept && Date.now() - kept.at < LIVE_KEEP_MS) return Promise.resolve(kept.value);
  let p = liveInFlight.get(key);
  if (!p) {
    p = computeLive(tenantId, v).then((value) => {
      liveKept.set(key, { at: Date.now(), value });
      while (liveKept.size > LIVE_KEEP_MAX) liveKept.delete(liveKept.keys().next().value!);
      return value;
    }).finally(() => liveInFlight.delete(key));
    liveInFlight.set(key, p);
  }
  return p;
}

/** What the coverage views need from a schedule: the requirement, the shifts and the group, without loading every person's rules and re-checking every shift. */
export async function lightLive(tenantId: string, v: any) {
  const days = dayRange(v.periodStart, v.periodEnd);
  const empty = () => ({ required: new Array(days.length * SPD).fill(0), uncovered: days, projected: [] as string[] });
  const [{ group, shifts }, gross] = await Promise.all([
    withTenant(tenantId, async (tx) => ({ group: await loadGroup(tx, v.wfmGroupId), shifts: await shiftsOf(tx, v.id) })),
    (v.coverageSource === 'MANUAL' ? requirementForManual(tenantId, v.wfmGroupId, days) : requirementFor(tenantId, v.wfmGroupId, days, v.forecastVersionId ?? undefined, v.settings?.confidence ?? 50)).catch(empty),
  ]);
  return { days, shifts, group, gross: gross.required as number[], required: netRequired(gross.required, v.settings?.carryOver), uncovered: gross.uncovered as string[], projected: gross.projected as string[] };
}
async function computeLive(tenantId: string, v: any) {
  const t0 = Date.now(), marks: string[] = [];
  const mark = (what: string) => { marks.push(`${what} ${((Date.now() - t0) / 1000).toFixed(1)}`); };
  const days = dayRange(v.periodStart, v.periodEnd);
  const { ctx, shifts } = await withTenant(tenantId, async (tx) => ({ ctx: { ...(await loadCtx(tx, v.wfmGroupId, v.periodStart, v.periodEnd)), weekStart: v.settings?.weekStart ?? 0 }, shifts: await shiftsOf(tx, v.id) }));
  mark('load');
  const gross = v.coverageSource === 'MANUAL'
    ? await requirementForManual(tenantId, v.wfmGroupId, days).catch(() => ({ required: new Array(days.length * SPD).fill(0), uncovered: days, projected: [] as string[] }))
    : await requirementFor(tenantId, v.wfmGroupId, days, v.forecastVersionId ?? undefined, v.settings?.confidence ?? 50).catch(() => ({ required: new Array(days.length * SPD).fill(0), uncovered: days, projected: [] as string[] }));
  const { uncovered, projected } = gross;
  mark('forecast');
  const required = netRequired(gross.required, v.settings?.carryOver);   // shifts from the previous schedule that run past midnight into the first day
  const violations = validateShifts(ctx, shifts);
  mark('rules');
  const stats = computeStats(ctx, days, required, shifts, v.stats?.solver ?? null, { uncoveredDays: uncovered, projectedDays: projected }, violations);
  mark('stats');
  if (Date.now() - t0 > 2000) console.log(`[live] ${shifts.length} shifts, ${ctx.employees.length} people: ${marks.join(', ')} (seconds, running)`);
  return { ctx, shifts, days, required, gross: gross.required as number[], stats, violations };
}

/** The independent check of a saved schedule: every rule that stops publication, and what it finds about cover, contracts and fairness. */
scheduling.post('/versions/:id/validate', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const live = await liveStats(p.tenantId, v, true);
  res.json(await independentCheck(p.tenantId, live));
});

scheduling.get('/versions/:id', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const live = await liveStats(p.tenantId, v);
  res.json({ ...verDto(v), stats: live.stats, violations: live.violations.slice(0, 200) });
});

/**
 * The group's people who have no shift on a day of this schedule, with why (out of office, no shift that day, not in the schedule at all). For the timeline, which would otherwise show nothing for them.
 * A page of them (names first, searchable): the count is the whole number. Informational: it does not change coverage or any figure.
 */
scheduling.get('/versions/:id/day-people', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const q = parse(z.object({ day: z.string().regex(isoDay), q: z.string().trim().max(80).default(''), limit: z.coerce.number().int().min(1).max(500).default(200) }), req.query);
  const out = await withTenant(p.tenantId, async (tx) => {
    const v = await loadVersion(tx, id);
    const where = `e.tenant_id = :t AND e.status = 'ACTIVE' AND (e.primary_group_id = $1 OR e.eligible_group_ids @> ARRAY[$1::uuid])
      AND NOT EXISTS (SELECT 1 FROM schedule_shifts s WHERE s.version_id = $2 AND s.employee_id = e.id AND s.day = $3)
      AND ($4::text = '' OR concat_ws(' ', e.first_name, e.last_name, e.employee_number) ILIKE '%' || $4 || '%')`;
    const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM employees e WHERE ${where}`, [v.wfmGroupId, id, q.day, q.q]))!.n;
    const rows = await tx.q<any>(
      `SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.employee_number, tm.name AS team,
         (SELECT t.type FROM time_off t WHERE t.employee_id = e.id AND t.status = 'APPROVED' AND $3::date BETWEEN t.start_day AND t.end_day ORDER BY t.start_day LIMIT 1) AS leave_type,
         EXISTS (SELECT 1 FROM schedule_shifts s WHERE s.version_id = $2 AND s.employee_id = e.id) AS shifts_elsewhere
       FROM employees e LEFT JOIN teams tm ON tm.id = e.team_id WHERE ${where} ORDER BY e.last_name, e.first_name LIMIT $5`, [v.wfmGroupId, id, q.day, q.q, q.limit]);
    return { total, rows };
  });
  const people: IdleRow[] = sortIdle(out.rows.map((r: any) => {
    const reason = classifyIdle({ onLeave: !!r.leaveType, shiftsElsewhere: !!r.shiftsElsewhere });
    return { id: r.id, name: r.name, employeeNumber: r.employeeNumber, team: r.team ?? null, reason, timeOffType: r.leaveType ?? null, label: idleLabel(reason, r.leaveType ?? null) };
  }));
  res.json({ day: q.day, total: out.total, shown: people.length, people });
});

scheduling.get('/versions/:id/shifts', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const q = parse(z.object({ from: z.string().regex(isoDay).optional(), to: z.string().regex(isoDay).optional(), employeeId: uuid.optional() }), req.query);
  const rows = await withTenant(p.tenantId, async (tx) => {
    await loadVersion(tx, id);
    return tx.q<any>(
      `SELECT s.id, s.employee_id, e.first_name || ' ' || e.last_name AS employee_name, e.employee_number, tm.name AS team_name, s.day::text AS day, s.template_id, t.name AS template_name, t.color AS template_color, s.start_slot, s.length_slots, s.activities, s.source
       FROM schedule_shifts s JOIN employees e ON e.id = s.employee_id LEFT JOIN teams tm ON tm.id = e.team_id LEFT JOIN shift_templates t ON t.id = s.template_id
       WHERE s.tenant_id = :t AND s.version_id = $1 AND ($2::date IS NULL OR s.day >= $2) AND ($3::date IS NULL OR s.day <= $3) AND ($4::uuid IS NULL OR s.employee_id = $4)
       ORDER BY e.last_name, e.first_name, s.day`, [id, q.from ?? null, q.to ?? null, q.employeeId ?? null]);
  });
  res.json(rows.map((s) => ({ id: s.id, employeeId: s.employeeId, employeeName: s.employeeName, employeeNumber: s.employeeNumber, teamName: s.teamName ?? null, day: s.day, templateId: s.templateId, templateName: s.templateName, templateColor: s.templateColor ?? null,
    startTime: hhmm(s.startSlot), endTime: hhmm(s.startSlot + s.lengthSlots), startSlot: s.startSlot, lengthSlots: s.lengthSlots, overnight: s.startSlot + s.lengthSlots > SPD,
    activities: (s.activities ?? []).map((a: any) => ({ ...a, startTime: hhmm(a.startSlot), endTime: hhmm(a.startSlot + a.slots) })), source: s.source })));
});

scheduling.get('/versions/:id/coverage', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const q = parse(z.object({ day: z.string().regex(isoDay).optional(), grain: z.enum(['15', '30', '60']).default('60'), compare: uuid.optional() }), req.query);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const live = await lightLive(p.tenantId, v);
  const sched = new Array(live.days.length * SPD).fill(0), di = new Map(live.days.map((d, i) => [d, i]));
  for (const s of live.shifts) { const i = di.get(s.day)!; addShiftCoverage(sched, i, s); }
  // the need is netted against the previous schedule's overnight shifts, so judge it gross and count those people as covering it
  for (const [g, n] of (v.settings?.carryOver ?? []) as [number, number][]) if (g < sched.length) sched[g] += n;
  const required = live.gross;                              // judged gross here (the shared result is never changed: other screens may be using it)
  const projectedSet = new Set<string>(live.projected);
  const daily = live.days.map((day, i) => {
    let need = 0, under = 0, have = 0;
    for (let s = 0; s < SPD; s++) { const g = i * SPD + s; need += required[g]; have += sched[g]; under += Math.max(0, required[g] - sched[g]); }
    return { day, requiredHours: r1(need / 4), scheduledHours: r1(have / 4), coveragePercent: need ? r1((1 - under / need) * 100) : 100, shifts: live.shifts.filter((s) => s.day === day).length, projected: projectedSet.has(day) };
  });
  let slots: any[] = [];
  const day = q.day ?? live.days[0], i = di.get(day);
  if (i !== undefined) {
    const step = q.grain === '15' ? 1 : q.grain === '30' ? 2 : 4;
    for (let s = 0; s < SPD; s += step) {
      let need = 0, have = Infinity;   // an hour needs its busiest quarter and is only as covered as its weakest
      for (let k = 0; k < step; k++) { need = Math.max(need, required[i * SPD + s + k]); have = Math.min(have, sched[i * SPD + s + k]); }
      slots.push({ day, slot: s, time: hhmm(s), required: need, scheduled: have, delta: have - need });
    }
  }
  // the whole period at a glance: hour by hour, an hour needs its busiest quarter and is only as covered as its weakest
  const heat = live.days.map((d, di2) => ({ day: d, hours: Array.from({ length: 24 }, (_, h) => {
    let need = 0, have = Infinity;
    for (let k = 0; k < 4; k++) { const g = di2 * SPD + h * 4 + k; need = Math.max(need, required[g]); have = Math.min(have, sched[g]); }
    return { need, have };
  }) }));
  let reqH = 0, haveH = 0, shortH = 0, overH = 0, worstShort: { day: string; time: string; short: number } | null = null, worstOver: { day: string; time: string; over: number } | null = null;
  for (let g = 0; g < sched.length; g++) {
    const need = required[g], have = sched[g], d = live.days[Math.floor(g / SPD)], t = hhmm(g % SPD);
    reqH += need; haveH += have;
    if (have < need) { shortH += need - have; if (!worstShort || need - have > worstShort.short) worstShort = { day: d, time: t, short: need - have }; }
    else if (have > need) { overH += have - need; if (!worstOver || have - need > worstOver.over) worstOver = { day: d, time: t, over: have - need }; }
  }
  const summary = { requiredHours: r1(reqH / 4), scheduledHours: r1(haveH / 4), shortHours: r1(shortH / 4), overHours: r1(overH / 4), coveragePercent: reqH ? r1((1 - shortH / reqH) * 100) : 100, worstShort, worstOver };
  // another version of the same group on the same day, for a side-by-side look
  let compare: { id: string; name: string; seq: number; scheduled: number[] } | null = null;
  if (q.compare && q.compare !== id && i !== undefined) {
    const other = await withTenant(p.tenantId, (tx) => loadVersion(tx, q.compare!));
    if (other.wfmGroupId !== v.wfmGroupId) throw bad('That schedule belongs to another WFM group');
    const theirs = await withTenant(p.tenantId, (tx) => shiftsOf(tx, q.compare!));
    const per = new Array(SPD).fill(0), prev = addDays(day, -1);
    for (const sh of theirs) {
      if (sh.day === day) addShiftCoverage(per, 0, sh);
      else if (sh.day === prev) addShiftCoverage(per, -1, sh);                          // a night shift from the day before
    }
    const step2 = q.grain === '15' ? 1 : q.grain === '30' ? 2 : 4;
    compare = { id: other.id, name: other.name, seq: other.seq, scheduled: Array.from({ length: SPD / step2 }, (_, k) => Math.min(...per.slice(k * step2, k * step2 + step2))) };
  }
  res.json({ versionId: id, day, grain: q.grain, daily, slots, heat, summary, compare, shrinkage: live.group.shrinkage ?? 0, uncoveredDays: live.uncovered, projectedDays: live.projected, projected: projectedSet.has(day) });
});

/** Click an interval: who is working it, and for everyone who is not, why not. */
scheduling.get('/versions/:id/interval', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const q = parse(z.object({ day: z.string().regex(isoDay), slot: z.coerce.number().int().min(0).max(SPD - 1) }), req.query);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const live = await liveStats(p.tenantId, v);
  if (!live.days.includes(q.day)) throw bad('That day is outside this schedule');
  const names = new Map(live.ctx.employees.map((e: any) => [e.id, e.name as string]));
  res.json(explainInterval({ ctx: live.ctx, days: live.days, shifts: toQ(live.shifts), required: live.gross, helpers: qHelpers, day: q.day, slot: q.slot, nameOf: (eid) => names.get(eid) ?? 'Unknown' }));
});

scheduling.get('/versions/:id/validate', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const { violations } = await liveStats(p.tenantId, v);
  const blocking = violations.filter((x) => x.severity !== 'WARN');
  res.json({ ok: blocking.length === 0, count: blocking.length, warnings: violations.length - blocking.length, violations: violations.slice(0, 500) });
});


/** Replay: every change to this version in order, with the measured result after each. Versions made before revisions were recorded fall back to the audit ledger (no numbers). */
scheduling.get('/versions/:id/revisions', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const out = await withTenant(p.tenantId, async (tx) => {
    const v = await loadVersion(tx, id);
    let rows = await tx.q<any>('SELECT n, at, actor_name, actor_role, kind, summary, reason, coverage, under_slots, overtime_h, paid_h, shifts, people, violations FROM schedule_revisions WHERE tenant_id = :t AND version_id = $1 ORDER BY n', [id]);
    if (!rows.length) {
      const a = await tx.q<any>(`SELECT at, actor_name, actor_role, action, reason, diff_summary, after FROM audit_log WHERE tenant_id = :t AND entity_type = 'SCHEDULE_VERSION' AND entity_id = $1 ORDER BY id`, [id]);
      rows = a.map((r, i) => ({ n: i + 1, at: r.at, actorName: r.actorName, actorRole: r.actorRole, kind: r.action === 'GENERATE' ? 'GENERATE' : r.action === 'PUBLISH' ? 'PUBLISH' : 'EDIT',
        summary: r.diffSummary ?? (r.action === 'GENERATE' ? 'Schedule generated by the solver' : r.action === 'PUBLISH' ? 'Published' : r.action), reason: r.reason, coverage: r.after?.coverage ?? null, underSlots: null, overtimeH: null, paidH: null, shifts: r.after?.shifts ?? null, people: null, violations: null }));
    }
    return { version: verDto(v), revisions: rows.map((r) => ({ n: r.n, at: r.at, actorName: r.actorName, actorRole: r.actorRole, kind: r.kind, summary: r.summary, reason: r.reason,
      coverage: r.coverage == null ? null : Number(r.coverage), underSlots: r.underSlots, overtimeHours: r.overtimeH == null ? null : Number(r.overtimeH), paidHours: r.paidH == null ? null : Number(r.paidH), shifts: r.shifts, people: r.people, violations: r.violations })) };
  });
  res.json(out);
});

// ---------------------------------------------------------------- quality: generation report, evaluation, shortage, break placement

const qHelpers = { blockedReason, dowOf, mondayOf, addDays };
const toQ = (shifts: any[]): QShift[] => shifts.map((s) => ({ employeeId: s.employeeId, day: s.day, startSlot: s.startSlot, lengthSlots: s.lengthSlots, templateId: s.templateId, activities: s.activities ?? [] }));
const csvCell = safeCsvCell;

/** What happened in the generation run: the status, who was and was not scheduled, and why. Versions made before reports existed have none. */
scheduling.get('/versions/:id/report', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const r = v.settings?.report;
  res.json(r ? { available: true, versionId: id, name: v.name, ...r, consistentTimes: v.settings.consistentTimes ?? null, breaks: v.settings.breaks ?? null } : { available: false, versionId: id, name: v.name });
});
/** How much the demand changed since this schedule was built: the hours the forecast asked for then (kept with the schedule) against the newest published forecast now,
 *  and how well the shifts as they stand would cover the new need. Nothing is changed. */
scheduling.get('/versions/:id/forecast-change', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  if (v.kind === 'ROTATION' || v.coverageSource === 'MANUAL' || !v.forecastVersionId) return void res.json({ available: false });
  const days = dayRange(v.periodStart, v.periodEnd);
  const now = await requirementFor(p.tenantId, v.wfmGroupId, days, undefined, v.settings?.confidence ?? 50).catch(() => null);
  if (!now || !now.v) return void res.json({ available: false });
  const needNow = netRequired(now.required, v.settings?.carryOver);
  const live = await liveStats(p.tenantId, v);
  const st = computeStats(live.ctx, days, needNow, live.shifts, null, {});
  const builtHours = v.stats?.hours?.required ?? null, nowHours = r1(needNow.reduce((n: number, x: number) => n + x, 0) / 4);
  const changePercent = builtHours ? r1(((nowHours - builtHours) / builtHours) * 100) : null;
  res.json({ available: true, forecastName: now.v.name, builtHours, nowHours, changePercent, coverageBefore: v.stats?.coverage?.percent ?? null, coverageNow: st.coverage.percent, underSlotsNow: st.coverage.underSlots, material: changePercent !== null && Math.abs(changePercent) >= 2 });
});
/** Shifts that run over a daylight-saving change: scheduled for one length, really worked for another (an hour less in spring, an hour more in autumn). Nothing is changed. */
scheduling.get('/versions/:id/clock-changes', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const { v, tz, shifts, names } = await withTenant(p.tenantId, async (tx) => {
    const v = await loadVersion(tx, id);
    const emps = await tx.q<any>('SELECT id, first_name, last_name FROM employees WHERE tenant_id = :t');
    return { v, tz: (await loadGroup(tx, v.wfmGroupId)).timezone ?? 'UTC', shifts: await shiftsOf(tx, id), names: new Map(emps.map((e) => [e.id as string, `${e.firstName} ${e.lastName}`])) };
  });
  const changes = clockChanges(dayRange(addDays(v.periodStart, -1), v.periodEnd), tz);
  const hm = (slot: number) => `${String(Math.floor(slot / 4) % 24).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;
  const out = changes.map((c) => {
    const people = shifts.filter((s) => s.day === c.day || s.day === addDays(c.day, -1)).map((s) => ({ s, d: shiftDelta(s.day, s.startSlot, s.lengthSlots, tz) })).filter((x) => x.d.deltaMinutes !== 0)
      .map(({ s, d }) => ({ employeeId: s.employeeId, name: names.get(s.employeeId) ?? '', day: s.day, start: hm(s.startSlot), end: hm(s.startSlot + s.lengthSlots), scheduledHours: r1(d.scheduledSlots / 4), workedHours: r1(d.elapsedSlots / 4) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { day: c.day, kind: c.kind, minutes: Math.abs(c.deltaMinutes), at: c.atWall, people };
  }).filter((c) => c.day >= v.periodStart || c.people.length);
  res.json({ timezone: tz, changes: out });
});
scheduling.get('/versions/:id/report.csv', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const r = v.settings?.report;
  if (!r) throw notFound('Generation report');
  const lines = [['section', 'level_or_employee_number', 'subject_or_name', 'detail'].map(csvCell).join(',')];
  lines.push(['status', '', r.status, `${r.people.scheduled} of ${r.people.inPool} people scheduled`].map(csvCell).join(','));
  for (const e of r.exceptions) lines.push(['exception', e.level, e.subject, `${e.message}${e.people?.length ? ` People: ${e.people.map((x: any) => x.name).join('; ')}` : ''}`].map(csvCell).join(','));
  for (const u of r.unscheduled ?? []) lines.push(['not scheduled', u.employeeNumber, u.name, u.reason].map(csvCell).join(','));
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="schedule-report-${v.seq}.csv"`);
  res.send(lines.join('\r\n') + '\r\n');
});

/** Estimated service level per interval, with a score for the whole schedule. Measured on what is stored now, so manual edits count. */
scheduling.get('/versions/:id/evaluation', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const detail = req.query.detail === '1';
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  if (!v.forecastVersionId) { res.json({ available: false, reason: 'This schedule was built from manual coverage windows, so there is no forecast volume to estimate service level from.' }); return; }
  const fRow = await withTenant(p.tenantId, (tx) => tx.one<any>('SELECT * FROM forecast_versions WHERE tenant_id = :t AND id = $1', [v.forecastVersionId]));
  if (!fRow) { res.json({ available: false, reason: 'The forecast this schedule was built from no longer exists.' }); return; }
  const [live, { records }] = await Promise.all([liveStats(p.tenantId, v), versionRecords(p.tenantId, fRow)]);
  const g = live.ctx.group;
  const ev = evaluateSchedule({
    days: live.days, shifts: toQ(live.shifts), required: live.required, records, serviceLevel: Number(g.serviceLevel), answerSec: Number(g.answerSec), shrinkage: Number(g.shrinkage ?? 0),
    coverage: { percent: live.stats.coverage.percent, requiredSlots: live.stats.coverage.requiredSlots, overSlots: live.stats.coverage.overSlots },
    violations: live.stats.violations, overtimeHours: live.stats.hours.overtime, paidHours: live.stats.hours.paid,
  });
  const { intervals, ...rest } = ev;
  res.json({ available: true, versionId: id, forecast: v.forecastName, ...rest, ...(detail ? { intervals } : {}) });
});

/** Where the schedule is short of the requirement and, for each gap, why nobody could cover it and what could be done. */
scheduling.get('/versions/:id/shortage', requires('schedule:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  const [live, pol] = await Promise.all([liveStats(p.tenantId, v), withTenant(p.tenantId, (tx) => loadPolicy(tx))]);
  res.json({ versionId: id, ...analyseShortage({ ctx: live.ctx, days: live.days, shifts: toQ(live.shifts), required: live.required, helpers: qHelpers, targetCoverage: pol.scheduling.targetCoverage, coveragePercent: live.stats.coverage.percent }) });
});

/** Re-place the meals and breaks of a draft inside their slack. Shifts, order and lengths stay as they are. */
scheduling.post('/versions/:id/optimize-breaks', requires('schedule:edit'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ slackMinutes: z.number().int().min(0).max(240).optional(), reason: z.string().trim().min(3, 'is required: say why the breaks are being moved') }), req.body);
  const { v, open } = await withTenant(p.tenantId, async (tx) => { const v = await editable(tx, id); return { v, open: await openFrom(tx, v) }; });
  const [live, pol] = await Promise.all([liveStats(p.tenantId, v), withTenant(p.tenantId, (tx) => loadPolicy(tx))]);
  const slack = b.slackMinutes ?? pol.scheduling.breakSlackMin;
  const tpl = new Map(live.ctx.templates.map((t) => [t.id, t]));
  const q = live.shifts.map((s) => ({ ...toQ([s])[0], id: s.id as string }));
  const r = optimizeBreaks({ days: live.days, shifts: q, required: live.required, shrinkage: live.ctx.group.shrinkage ?? 0, slackSlots: Math.round(slack / 15), flexOf: (s) => tpl.get(s.templateId!)?.flexSlots ?? 0, minGapSlots: Math.round((pol.scheduling.breakMinGapMin ?? 60) / 15), usualOf: (s, type, k) => { const t = tpl.get(s.templateId!); return t ? usualActivityStart(t, s.lengthSlots, type, k) : undefined; } });
  // in a published schedule, days that are over stay as they were
  const dayOf = new Map(live.shifts.map((s) => [s.id as string, s.day]));
  const moved = open ? r.moved.filter((m) => (dayOf.get((m.shift as any).id) ?? open) >= open) : r.moved;
  if (moved.length) await withTenant(p.tenantId, async (tx) => {
    await tx.exec(
      `UPDATE schedule_shifts s SET activities = x.a::jsonb FROM unnest($1::uuid[], $2::text[]) AS x(id, a) WHERE s.tenant_id = :t AND s.id = x.id`,
      [moved.map((m) => (m.shift as any).id), moved.map((m) => JSON.stringify(m.activities))]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name, reason: b.reason, diffSummary: `meals and breaks moved on ${moved.length} shifts (slack ${slack} min)` });
  });
  const after = await refreshStats(p.tenantId, id);
  if (moved.length) await withTenant(p.tenantId, (tx) => revision(tx, p, id, 'EDIT', `Meals and breaks re-placed on ${moved.length} shifts`, b.reason, after.stats));
  res.json({ shiftsChanged: r.shiftsChanged, phoneShortfallBefore: r.phoneShortfallBefore, phoneShortfallAfter: r.phoneShortfallAfter, slackMinutes: slack });
});

/**
 * Checks a planner should look at before publishing: coverage under the company target, and a forecast that has changed since. With
 * "enforce publish checks" on, publishing needs a reason when any is open; otherwise they are returned as warnings. Returns the record of who
 * accepted them, or null.
 */
export async function publishChecks(p: Principal, v: any, live: { stats: any }, ackReason: unknown) {
  const pol = await withTenant(p.tenantId, (tx) => loadPolicy(tx));
  const issues: string[] = [];
  if (live.stats.coverage.percent < pol.scheduling.targetCoverage) issues.push(`Coverage is ${live.stats.coverage.percent}% against a target of ${pol.scheduling.targetCoverage}%.`);
  issues.push(...staleOf(v));
  if (v.status === 'DRAFT') {
    const impact = await withTenant(p.tenantId, (tx) => computeImpact(tx, v));
    if (impact.previous.length && impact.totals.shortNotice) issues.push(`${impact.totals.shortNotice} shift change${impact.totals.shortNotice === 1 ? '' : 's'} would reach ${impact.people.filter((x) => x.shortNotice).length} ${impact.people.filter((x) => x.shortNotice).length === 1 ? 'person' : 'people'} with less than ${impact.noticeHours} hours' notice.`);
  }
  const reason = typeof ackReason === 'string' ? ackReason.trim() : '';
  if (issues.length && pol.scheduling.enforcePublishChecks && reason.length < 3) throw new HttpError(409, 'CHECKS_NOT_ACKNOWLEDGED', `${issues[0]}${issues.length > 1 ? ` (and ${issues.length - 1} more)` : ''} Give a reason to publish anyway.`, issues);
  return { issues, ack: issues.length && reason.length >= 3 ? { by: p.name, at: new Date().toISOString(), reason, issues } : null };
}

// ---------------------------------------------------------------- manual edits (draft only)

/**
 * A published schedule is the record of what was planned, so days that are already over are locked in it: they cannot be added to, changed or
 * removed. Today and later can still be corrected (with a reason). Returns the first day that is still open, or null for a draft.
 */
async function openFrom(tx: Tx, v: any): Promise<string | null> {
  if (v.status !== 'PUBLISHED') return null;
  const g = await tx.one<{ timezone: string }>('SELECT timezone FROM wfm_groups WHERE tenant_id = :t AND id = $1', [v.wfmGroupId]);
  return todayIn(g?.timezone ?? 'UTC');
}
const lockPast = (open: string | null, day: string) => {
  if (open && day < open) throw conflict(`${day} is over. Days that have passed are locked in a published schedule, so the record of what was scheduled stays as it was.`);
};
async function editable(tx: Tx, id: string) {
  const v = await loadVersion(tx, id);
  if (v.status === 'ARCHIVED') throw conflict('An archived schedule cannot be changed. Generate a new version to make changes.');
  return v;
}
export async function refreshStats(tenantId: string, id: string) {
  const v = await withTenant(tenantId, (tx) => loadVersion(tx, id));
  const live = await liveStats(tenantId, v, true);
  await withTenant(tenantId, (tx) => tx.exec('UPDATE schedule_versions SET stats = $2, rev = rev + 1 WHERE tenant_id = :t AND id = $1', [id, JSON.stringify(live.stats)]));
  return live;
}

scheduling.post('/versions/:id/shifts', requires('schedule:edit'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ employeeId: uuid, day: z.string().regex(isoDay), templateId: uuid, startTime: z.string(), lengthHours: z.number().min(1).max(14).optional(), reason: z.string().trim().min(3, 'is required: say why the schedule is being changed') }), req.body);
  const start = slotOf(b.startTime);
  if (Number.isNaN(start)) throw bad('Start time must look like 08:30');
  const out = await withTenant(p.tenantId, async (tx) => {
    const v = await editable(tx, id);
    lockPast(await openFrom(tx, v), b.day);
    if (b.day < v.periodStart || b.day > v.periodEnd) throw bad(`The day must be inside the schedule period (${v.periodStart} to ${v.periodEnd})`);
    const t = await tx.one<any>('SELECT * FROM shift_templates WHERE tenant_id = :t AND id = $1', [b.templateId]);
    if (!t) throw notFound('Shift template');
    const emp = await tx.one<any>('SELECT first_name || \' \' || last_name AS name FROM employees WHERE tenant_id = :t AND id = $1', [b.employeeId]);
    if (!emp) throw notFound('Employee');
    // a variable-length template offers several lengths; without one asked for, the longest
    const len = b.lengthHours != null ? Math.round(b.lengthHours * 4) : t.lengthSlots;
    if (!lengthsOf(t).includes(len)) throw bad(`${t.name} offers ${lengthsOf(t).map((l: number) => `${l / 4} h`).join(', ')}`);
    const acts = placeActivities([{ employeeId: b.employeeId, day: b.day, dayIdx: 0, startSlot: start, length: len, template: t }], SPD).values().next().value ?? [];
    const s = await tx.one<any>(
      `INSERT INTO schedule_shifts (tenant_id, version_id, employee_id, day, template_id, start_slot, length_slots, activities, source) VALUES (:t, $1, $2, $3, $4, $5, $6, $7, 'MANUAL')
       ON CONFLICT (version_id, employee_id, day) DO UPDATE SET template_id = EXCLUDED.template_id, start_slot = EXCLUDED.start_slot, length_slots = EXCLUDED.length_slots, activities = EXCLUDED.activities, source = 'MANUAL' RETURNING id`,
      [id, b.employeeId, b.day, b.templateId, start, len, JSON.stringify(acts)]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name, reason: b.reason, diffSummary: `${emp.name} ${b.day}: ${t.name} from ${b.startTime}` });
    return { id: s!.id, note: `${emp.name} ${b.day}: ${t.name} from ${b.startTime}` };
  });
  const live = await refreshStats(p.tenantId, id);
  await withTenant(p.tenantId, (tx) => revision(tx, p, id, 'EDIT', out.note, b.reason, live.stats));
  res.status(201).json({ id: out.id, coverage: live.stats.coverage.percent, violations: live.violations.filter((x) => x.employeeId === b.employeeId && x.day === b.day) });
});

const ACTIVITY_TYPES = ['MEAL', 'BREAK', 'TRAINING', 'COACHING'] as const;
const ActivitiesBody = z.object({
  activities: z.array(z.object({ type: z.enum(ACTIVITY_TYPES), startSlot: z.number().int().min(0).max(95), slots: z.number().int().min(1).max(16) })).max(12),
  reason: z.string().trim().min(3, 'is required: say why the schedule is being changed'),
});
/** Edit the meal, break, training and coaching blocks inside one shift. Draft only; the shift's own start and length never change. */
scheduling.put('/versions/:id/shifts/:shiftId/activities', requires('schedule:edit'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), shiftId = parse(uuid, req.params.shiftId), b = parse(ActivitiesBody, req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const v = await editable(tx, id);
    const s = await tx.one<any>(
      `SELECT s.id, s.start_slot, s.length_slots, s.day::text AS day, e.first_name || ' ' || e.last_name AS name FROM schedule_shifts s JOIN employees e ON e.id = s.employee_id WHERE s.tenant_id = :t AND s.version_id = $1 AND s.id = $2`, [id, shiftId]);
    if (!s) throw notFound('Shift');
    lockPast(await openFrom(tx, v), s.day);
    const acts = [...b.activities].sort((x, y) => x.startSlot - y.startSlot);
    for (const [i, a] of acts.entries()) {
      if (a.startSlot < s.startSlot || a.startSlot + a.slots > s.startSlot + s.lengthSlots) throw bad(`${a.type.toLowerCase()} must sit inside the shift`);
      if (i > 0 && a.startSlot < acts[i - 1].startSlot + acts[i - 1].slots) throw bad('Two activities cannot overlap');
    }
    await tx.exec('UPDATE schedule_shifts SET activities = $2::jsonb WHERE tenant_id = :t AND id = $1', [shiftId, JSON.stringify(acts)]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name, reason: b.reason, diffSummary: `${s.name} ${s.day}: ${acts.length} activit${acts.length === 1 ? 'y' : 'ies'} edited` });
    return { note: `${s.name} ${s.day}: activities edited` };
  });
  const live = await refreshStats(p.tenantId, id);
  await withTenant(p.tenantId, (tx) => revision(tx, p, id, 'EDIT', out.note, b.reason, live.stats));
  res.json({ ok: true, coverage: live.stats.coverage.percent });
});

const SpareBody = z.object({
  type: z.enum(['TRAINING', 'COACHING']), minutes: z.number().int().min(15).max(240).refine((m) => m % 15 === 0, 'in steps of 15 minutes'),
  keepSpare: z.number().int().min(0).max(1000).default(0), apply: z.boolean().default(false), reason: z.string().trim().max(300).optional(),
});
/** Place training or coaching where more people are scheduled than needed. Draft only, so nobody's published day changes under them. Without `apply` it only says what it would do. */
scheduling.post('/versions/:id/spare-time', requires('schedule:edit'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(SpareBody, req.body);
  if (b.apply && (b.reason ?? '').length < 3) throw bad('Say why the schedule is being changed.');
  const v = await withTenant(p.tenantId, (tx) => editable(tx, id));
  if (v.status !== 'DRAFT') throw conflict('Spare time is planned on a draft. For a published schedule, offer time off from VTO & Overtime.');
  const live = await liveStats(p.tenantId, v, true);
  const dayIdx = new Map(live.days.map((d, i) => [d, i]));
  const cover = new Array(live.days.length * SPD).fill(0);
  const shifts = (live.shifts as any[]).flatMap((s) => { const day = dayIdx.get(s.day); if (day === undefined) return []; addShiftCoverage(cover, day, s); return [{ id: s.id as string, employeeId: s.employeeId as string, day, startSlot: s.startSlot as number, lengthSlots: s.lengthSlots as number, activities: (s.activities ?? []) as { type: string; startSlot: number; slots: number }[] }]; });
  // days with no forecast have no need to compare with: nothing on them is "spare"
  const unknown = new Set(live.stats.uncoveredDays ?? []);
  const spare = cover.map((c, i) => (unknown.has(live.days[Math.floor(i / SPD)]) ? 0 : c - live.required[i]));
  const slots = b.minutes / 15;
  const plan = placeSpareTime(spare, shifts, { slots, keep: b.keepSpare });
  if (b.apply && plan.placed.length) {
    await withTenant(p.tenantId, async (tx) => {
      await editable(tx, id);
      const byId = new Map(shifts.map((s) => [s.id, s]));
      for (const x of plan.placed) {
        const acts = [...byId.get(x.shiftId)!.activities, { type: b.type, startSlot: x.startSlot, slots: x.slots }].sort((m, n) => m.startSlot - n.startSlot);
        await tx.exec('UPDATE schedule_shifts SET activities = $2::jsonb WHERE tenant_id = :t AND id = $1', [x.shiftId, JSON.stringify(acts)]);
      }
      await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name, reason: b.reason, diffSummary: `${plan.placed.length} ${b.type.toLowerCase()} blocks of ${b.minutes} minutes added in spare time` });
    });
    const after = await refreshStats(p.tenantId, id);
    await withTenant(p.tenantId, (tx) => revision(tx, p, id, 'EDIT', `${plan.placed.length} ${b.type.toLowerCase()} blocks added in spare time`, b.reason!, after.stats));
  }
  const hours = (a: number[]) => a.reduce((n, x) => n + Math.max(0, x), 0) / 4;
  const spareBefore = hours(placeSpareTime(spare, shifts, { slots, perPerson: 0 }).spare), byDay = new Map<string, number>();
  for (const x of plan.placed) byDay.set(live.days[x.day], (byDay.get(live.days[x.day]) ?? 0) + 1);
  res.json({ spareHours: spareBefore, usedHours: (plan.placed.length * slots) / 4, leftHours: hours(plan.spare), blocks: plan.placed.length, people: new Set(plan.placed.map((x) => x.employeeId)).size,
    byDay: [...byDay].sort().map(([day, blocks]) => ({ day, blocks })), applied: b.apply && plan.placed.length > 0 });
});

/** One person's shifts across every schedule version in a date range -- published history and drafts, labelled with the version they belong to. */
scheduling.get('/employees/:employeeId/shifts', requires('schedule:read'), async (req, res) => {
  const p = me(req), employeeId = parse(uuid, req.params.employeeId);
  const q = parse(z.object({ from: z.string().regex(isoDay), to: z.string().regex(isoDay) }), req.query);
  const rows = await withTenant(p.tenantId, (tx) => tx.q<any>(
    `SELECT s.id, s.day::text AS day, s.start_slot, s.length_slots, s.activities, s.source, v.id AS version_id, v.name AS version_name, v.status AS version_status, v.seq AS version_seq, t.name AS template_name
     FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id LEFT JOIN shift_templates t ON t.id = s.template_id
     WHERE s.tenant_id = :t AND s.employee_id = $1 AND s.day >= $2::date AND s.day <= $3::date ORDER BY s.day, s.start_slot, v.seq`, [employeeId, q.from, q.to]));
  res.json(rows.map((r) => ({
    id: r.id, day: r.day, startTime: hhmm(r.startSlot), endTime: hhmm(r.startSlot + r.lengthSlots), startSlot: r.startSlot, lengthSlots: r.lengthSlots,
    templateName: r.templateName, source: r.source, versionId: r.versionId, versionName: r.versionName, versionStatus: r.versionStatus, versionSeq: r.versionSeq,
    activities: (r.activities ?? []).map((a: any) => ({ type: a.type, startSlot: a.startSlot, slots: a.slots, startTime: hhmm(a.startSlot), endTime: hhmm(a.startSlot + a.slots) })),
  })));
});

scheduling.delete('/versions/:id/shifts/:shiftId', requires('schedule:edit'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), shiftId = parse(uuid, req.params.shiftId);
  const reason = String(req.query.reason ?? '').trim();
  if (reason.length < 3) throw bad('A reason is required to remove a shift');
  const note = await withTenant(p.tenantId, async (tx) => {
    const v = await editable(tx, id);
    const s = await tx.one<any>('SELECT s.day::text AS day, e.first_name || \' \' || e.last_name AS name FROM schedule_shifts s JOIN employees e ON e.id = s.employee_id WHERE s.tenant_id = :t AND s.version_id = $1 AND s.id = $2', [id, shiftId]);
    if (!s) throw notFound('Shift');
    lockPast(await openFrom(tx, v), s.day);
    await tx.exec('DELETE FROM schedule_shifts WHERE tenant_id = :t AND id = $1', [shiftId]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name, reason, diffSummary: `removed ${s.name} on ${s.day}` });
    return `Removed ${s.name} on ${s.day}`;
  });
  const live = await refreshStats(p.tenantId, id);
  await withTenant(p.tenantId, (tx) => revision(tx, p, id, 'EDIT', note, reason, live.stats));
  res.json({ ok: true, coverage: live.stats.coverage.percent });
});

// ---------------------------------------------------------------- publish, delete, compare, my shifts

scheduling.post('/versions/:id/publish', requires('schedule:publish'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v0 = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  if (v0.status !== 'DRAFT') throw conflict(`Only a draft can be published (this one is ${v0.status.toLowerCase()}).`);
  requireApproved(v0, (await withTenant(p.tenantId, (tx) => loadPolicy(tx))).scheduling.requireApproval);
  const live = await liveStats(p.tenantId, v0, true);
  const blocking = live.violations.filter((x) => x.severity !== 'WARN');
  if (blocking.length) throw new HttpError(409, 'RULE_VIOLATIONS', `${blocking.length} rule violations must be fixed before publishing. First: ${blocking[0].message}`, blocking.slice(0, 20));
  await requireValid(p.tenantId, live);                    // the independent check: every rule, from first principles, whoever made the roster
  const checks = await publishChecks(p, v0, live, req.body?.acknowledgeReason);
  let impact: Awaited<ReturnType<typeof computeImpact>> | null = null;
  const out = await withTenant(p.tenantId, async (tx) => {
    impact = await computeImpact(tx, v0);                  // against what is live now, before the live schedule is archived
    await replaceLive(tx, { groupId: v0.wfmGroupId, exceptId: id, kind: v0.kind ?? 'DEMAND', from: v0.periodStart, to: v0.periodEnd });
    await tx.exec(`UPDATE schedule_versions SET status = 'PUBLISHED', published_by = $2, published_at = now(), published_rev = rev, stats = $3, ack = $4::jsonb WHERE tenant_id = :t AND id = $1`, [id, p.name, JSON.stringify(live.stats), checks.ack ? JSON.stringify(checks.ack) : null]);
    await audit(tx, p, req, { action: 'PUBLISH', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v0.name, after: { coverage: live.stats.coverage.percent, ...(impact!.previous.length ? { people_affected: impact!.totals.people, short_notice: impact!.totals.shortNotice } : {}) } });
    await revision(tx, p, id, 'PUBLISH', impact!.previous.length ? `Published: replaces ${impact!.previous.map((x) => x.name).join(', ')} (${impact!.totals.people} ${impact!.totals.people === 1 ? 'person' : 'people'} affected${impact!.totals.shortNotice ? `, ${impact!.totals.shortNotice} at short notice` : ''})` : 'Published: this schedule now drives adherence', null, live.stats);
    return loadVersion(tx, id);
  });
  await dropCache(p.tenantId, 'sched:*');
  publish(p.tenantId, ['schedule', 'publish'], { id, name: out.name, by: p.name });
  res.json({ ...verDto(out), checks: checks.issues, impact: { totals: impact!.totals, previous: impact!.previous, noticeHours: impact!.noticeHours } });
  void notifyScheduled(p.tenantId, out, impact!).catch((e) => console.error('[schedule] could not notify the people on', out.name, e.message));
});

/** Tell everyone who has a shift in a schedule that it is live (in the app, and by email or SMS for those who asked). */
async function notifyScheduled(tenantId: string, v: any, impact: Awaited<ReturnType<typeof computeImpact>>): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const ids = (await tx.q<{ employeeId: string }>('SELECT DISTINCT employee_id FROM schedule_shifts WHERE tenant_id = :t AND version_id = $1 AND ($2::date IS NULL OR day <= $2::date)', [v.id, v.publishThrough ?? null])).map((r) => r.employeeId);
    await notifyImpact(tx, v, impact, ids);
  });
}

/** Re-check a published schedule after direct edits and re-stamp it as the live version. Blocks on rule violations, like publish. */
scheduling.post('/versions/:id/republish', requires('schedule:publish'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const v0 = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
  if (v0.status !== 'PUBLISHED') throw conflict(`Only a published schedule can be republished (this one is ${v0.status.toLowerCase()}).`);
  const live = await liveStats(p.tenantId, v0, true);
  const blocking = live.violations.filter((x) => x.severity !== 'WARN');
  if (blocking.length) throw new HttpError(409, 'RULE_VIOLATIONS', `${blocking.length} rule violations must be fixed before republishing. First: ${blocking[0].message}`, blocking.slice(0, 20));
  await requireValid(p.tenantId, live);
  const checks = await publishChecks(p, v0, live, req.body?.acknowledgeReason);
  const out = await withTenant(p.tenantId, async (tx) => {
    await tx.exec(`UPDATE schedule_versions SET published_by = $2, published_at = now(), published_rev = rev, stats = $3, ack = coalesce($4::jsonb, ack) WHERE tenant_id = :t AND id = $1`, [id, p.name, JSON.stringify(live.stats), checks.ack ? JSON.stringify(checks.ack) : null]);
    await audit(tx, p, req, { action: 'PUBLISH', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v0.name, diffSummary: 'Republished after edits' });
    await revision(tx, p, id, 'PUBLISH', 'Republished after direct edits', null, live.stats);
    return loadVersion(tx, id);
  });
  await dropCache(p.tenantId, 'sched:*');
  publish(p.tenantId, ['schedule', 'publish'], { id, name: out.name, by: p.name });
  res.json({ ...verDto(out), checks: checks.issues });
});

scheduling.delete('/versions/:id', requires('schedule:generate'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const v = await loadVersion(tx, id);
    if (v.status === 'PUBLISHED') throw conflict('A published schedule cannot be deleted. Publish a newer one first; this one is then archived.');
    await tx.exec('DELETE FROM schedule_versions WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'SCHEDULE_VERSION', entityId: id, entityName: v.name });
  });
  res.json({ ok: true });
});

scheduling.get('/compare', requires('schedule:read'), async (req, res) => {
  const p = me(req), q = parse(z.object({ a: uuid, b: uuid }), req.query);
  const load = async (id: string) => {
    const v = await withTenant(p.tenantId, (tx) => loadVersion(tx, id));
    const live = await liveStats(p.tenantId, v);
    const di = new Map(live.days.map((d, i) => [d, i]));
    const sched = new Array(live.days.length * SPD).fill(0);
    for (const s of live.shifts) { const i = di.get(s.day)!; addShiftCoverage(sched, i, s); }
    const daily = live.days.map((day, i) => { let need = 0, under = 0; for (let s = 0; s < SPD; s++) { need += live.required[i * SPD + s]; under += Math.max(0, live.required[i * SPD + s] - sched[i * SPD + s]); } return { day, coveragePercent: need ? r1((1 - under / need) * 100) : 100 }; });
    return { version: verDto({ ...v, stats: live.stats }), daily, shifts: live.shifts.map((s) => `${s.employeeId}|${s.day}|${s.startSlot}|${s.lengthSlots}`) };
  };
  const [A, B] = await Promise.all([load(q.a), load(q.b)]);
  const setA = new Set(A.shifts), setB = new Set(B.shifts);
  const sa = A.version.stats, sb = B.version.stats;
  res.json({
    a: { version: A.version, daily: A.daily }, b: { version: B.version, daily: B.daily },
    delta: { coveragePercent: r1(sb.coverage.percent - sa.coverage.percent), paidHours: r1(sb.hours.paid - sa.hours.paid), overtimeHours: r1(sb.hours.overtime - sa.hours.overtime), violations: sb.violations - sa.violations, shifts: sb.shifts - sa.shifts },
    shiftsChanged: { onlyInA: [...setA].filter((x) => !setB.has(x)).length, onlyInB: [...setB].filter((x) => !setA.has(x)).length, same: [...setA].filter((x) => setB.has(x)).length },
  });
});

/** The signed-in person's own published shifts (agents see only their schedule). */
scheduling.get('/mine', requires('schedule:read'), async (req, res) => {
  const p = me(req);
  const q = parse(z.object({ from: z.string().regex(isoDay).optional(), to: z.string().regex(isoDay).optional() }), req.query);
  const rows = await withTenant(p.tenantId, async (tx) => {
    const u = await tx.one<any>('SELECT employee_id FROM users WHERE tenant_id = :t AND id = $1', [p.userId]);
    if (!u?.employeeId) return [];
    return tx.q<any>(
      `SELECT s.day::text AS day, s.start_slot, s.length_slots, s.activities, t.name AS template_name, v.name AS version_name FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id
       LEFT JOIN shift_templates t ON t.id = s.template_id WHERE s.tenant_id = :t AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through) AND s.employee_id = $1 AND ($2::date IS NULL OR s.day >= $2) AND ($3::date IS NULL OR s.day <= $3) ORDER BY s.day`,
      [u.employeeId, q.from ?? null, q.to ?? null]);
  });
  res.json(rows.map((s) => ({ day: s.day, startTime: hhmm(s.startSlot), endTime: hhmm(s.startSlot + s.lengthSlots), template: s.templateName, schedule: s.versionName, activities: (s.activities ?? []).map((a: any) => ({ ...a, startTime: hhmm(a.startSlot), endTime: hhmm(a.startSlot + a.slots) })) })));
});

export { todayIn };
