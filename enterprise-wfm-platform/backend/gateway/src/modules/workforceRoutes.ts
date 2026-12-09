/**
 * Workforce: employees, teams, skills, weekly availability and time off.
 * Everything the scheduler needs to know about a person lives here; the scheduler reads it, it never writes it.
 */
import { summariseEmployees, type SummaryRow } from './employeeSummary.ts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires, requiresAny, type Principal } from '../auth.ts';
import { approvalAudience, approverLevel, teamLimit } from './approvals.ts';
import { afterDeparture, applyDeparture, departureImpact, refuseIfLeading, type Departure } from './departures.ts';
import { audit } from '../audit.ts';
import { ruleVerdict } from './timeOffRules.ts';
import { extensionProblem } from './integrations/agentMatch.ts';
import { detectDateOrder, parseDate, parseHours, type DateOrder } from './importFormats.ts';
import { bad, conflict, isoDay, notFound, parse } from '../http.ts';
import { assertCapacity } from './licensing/service.ts';
import { dropCache, publish } from '../infra.ts';
import { parseCsv } from './csv.ts';
import { riskOf, type RequiredBy } from './skillCoverage.ts';
import { reconcileForEmployee } from './rotations.ts';
import { notify, usersOf } from '../notify.ts';
import { checkPastLeave } from './pastLeave.ts';
import { queueAbsence } from './hrSync.ts';
import { syncWords } from './hrSyncCore.ts';
import { TIME_OFF_LABEL } from './dayPeople.ts';
import { loadGroup, todayIn } from './forecast/service.ts';

export const workforce = Router();
const uuid = z.string().uuid();
export const slotOf = (hhmm: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm); return m ? Math.min(96, Math.floor((+m[1] * 60 + +m[2]) / 15)) : NaN; };
export const hhmm = (slot: number) => `${String(Math.floor(slot / 4) % 24).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;
const code = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'X';

// ---------------------------------------------------------------- employees

const EmpFields = z.object({
  employeeNumber: z.string().trim().min(1).max(40), firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80),
  email: z.string().email().nullable().optional(), phone: z.string().max(40).optional(), extension: z.string().trim().max(60).superRefine((v, ctx) => { const p = extensionProblem(v); if (p) ctx.addIssue({ code: 'custom', message: p }); }).nullable().optional(), timezone: z.string().max(60).nullable().optional(),
  status: z.enum(['ONBOARDING', 'ACTIVE', 'LEAVE', 'SUSPENDED', 'TERMINATED']).optional(), hireDate: z.string().regex(isoDay).refine((d) => d >= '1950-01-01' && d <= new Date(Date.now() + 366 * 864e5).toISOString().slice(0, 10), 'must be between 1950 and a year from now').nullable().optional(),
  teamId: uuid.nullable().optional(), location: z.string().max(80).optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'TEMPORARY']).optional(),
  weeklyContractHours: z.number().min(0).max(80).optional(), maxWeeklyHours: z.number().gt(0).max(84).optional(),
  workDaysPerWeek: z.number().int().min(1).max(7).optional(), minRestHours: z.number().min(0).max(24).optional(),
  maxConsecutiveDays: z.number().int().min(1).max(14).optional(), minDaysOffTogether: z.number().int().min(0).max(3).optional(), minWeekendsOffMonth: z.number().int().min(0).max(4).optional(), allowWeekend: z.boolean().optional(), allowOvernight: z.boolean().optional(), nightShiftConsent: z.boolean().optional(),
  primaryGroupId: uuid.nullable().optional(), eligibleGroupIds: z.array(uuid).max(50).optional(),
  preferredTemplateId: uuid.nullable().optional(),
  // same start and end time every day: DEFAULT follows the company setting. fixedStartSlot assigns the person's usual start (15-minute slot of the day).
  shiftConsistency: z.enum(['DEFAULT', 'REQUIRE', 'PREFER', 'OFF']).optional(), fixedStartSlot: z.number().int().min(0).max(95).nullable().optional(),
  // may be chosen as a team's supervisor / a WFM group's manager. Only says what the person is: it gives no access (that is the role on their login)
  isSupervisor: z.boolean().optional(), isManager: z.boolean().optional(),
  // who they report to (the org chart), and the last working day and reason when they are leaving
  reportsTo: uuid.nullable().optional(), terminationDate: z.string().regex(isoDay).nullable().optional(), terminationReason: z.string().trim().max(300).nullable().optional(),
});
const EmpCreate = EmpFields;
const EmpPatch = EmpFields.partial();
type EmpInput = z.infer<typeof EmpFields>;

const COLS: Record<keyof EmpInput, string> = {
  employeeNumber: 'employee_number', firstName: 'first_name', lastName: 'last_name', email: 'email', phone: 'phone', extension: 'extension', timezone: 'timezone', status: 'status', hireDate: 'hire_date',
  teamId: 'team_id', location: 'location', employmentType: 'employment_type', weeklyContractHours: 'weekly_contract_hours', maxWeeklyHours: 'max_weekly_hours',
  workDaysPerWeek: 'work_days_per_week', minRestHours: 'min_rest_hours', maxConsecutiveDays: 'max_consecutive_days', minDaysOffTogether: 'min_days_off_together', minWeekendsOffMonth: 'min_weekends_off_month', allowWeekend: 'allow_weekend', allowOvernight: 'allow_overnight', nightShiftConsent: 'night_shift_consent',
  primaryGroupId: 'primary_group_id', eligibleGroupIds: 'eligible_group_ids', preferredTemplateId: 'preferred_template_id',
  shiftConsistency: 'shift_consistency', fixedStartSlot: 'fixed_start_slot', isSupervisor: 'is_supervisor', isManager: 'is_manager',
  reportsTo: 'reports_to', terminationDate: 'termination_date', terminationReason: 'termination_reason',
};
const CASTS: Partial<Record<keyof EmpInput, string>> = { eligibleGroupIds: '::uuid[]', teamId: '::uuid', primaryGroupId: '::uuid', hireDate: '::date', preferredTemplateId: '::uuid', reportsTo: '::uuid', terminationDate: '::date' };

const empDto = (e: any, skills: any[] = []) => ({
  id: e.id, employeeNumber: e.employeeNumber, firstName: e.firstName, lastName: e.lastName, name: `${e.firstName} ${e.lastName}`, email: e.email, phone: e.phone, extension: e.extension, timezone: e.timezone,
  status: e.status, hireDate: e.hireDate, teamId: e.teamId, teamName: e.teamName ?? null, location: e.location, employmentType: e.employmentType,
  weeklyContractHours: e.weeklyContractHours, maxWeeklyHours: e.maxWeeklyHours, workDaysPerWeek: e.workDaysPerWeek, minRestHours: e.minRestHours,
  maxConsecutiveDays: e.maxConsecutiveDays, minDaysOffTogether: e.minDaysOffTogether ?? 0, minWeekendsOffMonth: e.minWeekendsOffMonth ?? 0, allowWeekend: e.allowWeekend, allowOvernight: e.allowOvernight, nightShiftConsent: e.nightShiftConsent,
  primaryGroupId: e.primaryGroupId, primaryGroupName: e.primaryGroupName ?? null, eligibleGroupIds: e.eligibleGroupIds, version: e.version,
  preferredTemplateId: e.preferredTemplateId, preferredTemplateName: e.preferredTemplateName ?? null, isSupervisor: !!e.isSupervisor, isManager: !!e.isManager,
  reportsTo: e.reportsTo ?? null, reportsToName: e.reportsToName ?? null, terminationDate: e.terminationDate ?? null, terminationReason: e.terminationReason ?? null,
  shiftConsistency: (e.shiftConsistency ?? 'DEFAULT') as 'DEFAULT' | 'REQUIRE' | 'PREFER' | 'OFF', fixedStartSlot: (e.fixedStartSlot ?? null) as number | null,
  skills: skills.filter((s) => s.employeeId === e.id).map((s) => ({ skillId: s.skillId, name: s.name, code: s.code, proficiency: s.proficiency })),
});

/** A query value like `a,b,c` as a list of at most 50 values, each checked against `item`; empty or missing is no filter. */
const csv = <T extends z.ZodTypeAny>(item: T) => z.string().optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)).pipe(z.array(item).max(50).optional());

/** groupIds / teamIds / statuses take several values (a person matches any of them); groupId / teamId / status are the single-value forms older callers use. */
type EmpFilter = { id?: string; groupId?: string; teamId?: string; status?: string; groupIds?: string[]; teamIds?: string[]; statuses?: string[]; q?: string; skillIds?: string[]; isSupervisor?: boolean; isManager?: boolean; scopeTeamIds?: string[] | null; scopeSelf?: string | null };
const EMP_WHERE = `e.tenant_id = :t AND ($1::uuid IS NULL OR e.id = $1) AND ($2::uuid[] IS NULL OR e.primary_group_id = ANY($2::uuid[]) OR e.eligible_group_ids && $2::uuid[])
       AND ($3::uuid[] IS NULL OR e.team_id = ANY($3::uuid[])) AND ($4::text[] IS NULL OR e.status = ANY($4::text[]))
       AND ($5::text IS NULL OR (e.first_name || ' ' || e.last_name || ' ' || e.employee_number) ILIKE '%' || $5 || '%')
       AND ($6::uuid[] IS NULL OR (SELECT count(DISTINCT es.skill_id) FROM employee_skills es WHERE es.employee_id = e.id AND es.skill_id = ANY($6::uuid[])) = cardinality($6::uuid[]))
       AND ($7::boolean IS NULL OR e.is_supervisor = $7) AND ($8::boolean IS NULL OR e.is_manager = $8)
       AND ($9::uuid[] IS NULL OR e.team_id = ANY($9::uuid[]) OR e.id = $10::uuid)`;
const many = <T,>(list: T[] | undefined, one: T | undefined): T[] | null => (list?.length ? list : one ? [one] : null);
const empParams = (f: EmpFilter) => [f.id ?? null, many(f.groupIds, f.groupId), many(f.teamIds, f.teamId), many(f.statuses, f.status), f.q ?? null, f.skillIds?.length ? f.skillIds : null, f.isSupervisor ?? null, f.isManager ?? null, f.scopeTeamIds ?? null, f.scopeSelf ?? null];

/** The true number of people a filter matches (paged lists report it, so a screen knows how many pages there are). */
async function countEmployees(tx: Tx, f: EmpFilter = {}): Promise<number> {
  return (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM employees e WHERE ${EMP_WHERE}`, empParams(f)))!.n;
}

/** The columns a list can be sorted by (a fixed list: the name of a column never comes from the request into the SQL). `e.id` last keeps pages from overlapping. */
const EMP_SORT: Record<string, string> = {
  name: 'e.last_name, e.first_name', employeeNumber: 'e.employee_number', teamName: 't.name', primaryGroupName: 'g.name',
  employmentType: 'e.employment_type', weeklyContractHours: 'e.weekly_contract_hours', status: 'e.status',
};

/** People matching a filter. Without a page everyone is returned (imports and checks need all of them); with one, the database cuts the page. */
export async function loadEmployees(tx: Tx, f: EmpFilter = {}, page?: { limit: number; offset: number; sort?: string; desc?: boolean }) {
  const by = (page?.sort && EMP_SORT[page.sort]) || EMP_SORT.name, dir = page?.desc ? 'DESC' : 'ASC';
  const order = by.split(', ').map((c) => `${c} ${dir} NULLS LAST`).join(', ');
  const rows = await tx.q<any>(
    `SELECT e.*, t.name AS team_name, g.name AS primary_group_name, st.name AS preferred_template_name, e.hire_date::text AS hire_date, e.termination_date::text AS termination_date, rt.first_name || ' ' || rt.last_name AS reports_to_name FROM employees e
     LEFT JOIN employees rt ON rt.id = e.reports_to LEFT JOIN teams t ON t.id = e.team_id LEFT JOIN wfm_groups g ON g.id = e.primary_group_id LEFT JOIN shift_templates st ON st.id = e.preferred_template_id
     WHERE ${EMP_WHERE}
     ORDER BY ${order}, e.last_name, e.first_name, e.id${page ? ' LIMIT $11 OFFSET $12' : ''}`, page ? [...empParams(f), page.limit, page.offset] : empParams(f));
  const skills = rows.length ? await tx.q<any>('SELECT es.employee_id, es.skill_id, es.proficiency, s.name, s.code FROM employee_skills es JOIN skills s ON s.id = es.skill_id WHERE es.tenant_id = :t AND es.employee_id = ANY($1::uuid[])', [rows.map((r: any) => r.id)]) : [];
  return rows.map((r) => empDto(r, skills));
}

/** Rules that span fields, checked on the merged record. */
function checkEmployee(e: { weeklyContractHours: number; maxWeeklyHours: number; primaryGroupId: string | null; eligibleGroupIds: string[] }) {
  if (e.weeklyContractHours > e.maxWeeklyHours) throw bad('The weekly contract hours cannot exceed the maximum weekly hours');
}

async function writeEmployee(tx: Tx, id: string | null, b: Partial<EmpInput>): Promise<string> {
  const data: Record<string, unknown> = { ...b };
  if (b.primaryGroupId) data.eligibleGroupIds = [...new Set([...(b.eligibleGroupIds ?? []), b.primaryGroupId])];
  const keys = (Object.keys(data) as (keyof EmpInput)[]).filter((k) => k in COLS && data[k] !== undefined);
  const params = keys.map((k) => data[k]);
  if (!id) {
    const cols = keys.map((k) => COLS[k]);
    const r = await tx.one<{ id: string }>(`INSERT INTO employees (tenant_id, ${cols.join(', ')}) VALUES (:t, ${keys.map((k, i) => `$${i + 1}${CASTS[k] ?? ''}`).join(', ')}) RETURNING id`, params);
    return r!.id;
  }
  if (keys.length) await tx.exec(`UPDATE employees SET ${keys.map((k, i) => `${COLS[k]} = $${i + 2}${CASTS[k] ?? ''}`).join(', ')}, updated_at = now(), version = version + 1 WHERE tenant_id = :t AND id = $1`, [id, ...params]);
  return id;
}

/** Live agent states are matched to people by their agent extension, so two people who have not left cannot share one. (Not case-sensitive: 1001@Agnoshin.com is 1001@agnoshin.com.) */
async function assertExtensionFree(tx: Tx, extension: string | null | undefined, exceptId: string | null) {
  const ext = (extension ?? '').trim();
  if (!ext) return;
  const [clash] = await tx.q<{ employeeNumber: string; name: string }>(
    `SELECT employee_number, first_name || ' ' || last_name AS name FROM employees
      WHERE tenant_id = :t AND status <> 'TERMINATED' AND lower(extension) = lower($1) AND ($2::uuid IS NULL OR id <> $2) LIMIT 1`, [ext, exceptId]);
  if (clash) throw conflict(`The agent extension ${ext} is already used by ${clash.name} (${clash.employeeNumber}). Each person needs their own, because the phone system's live agent states are matched to people by it.`);
}

const EMPLOYEE_TEMPLATE = [
  'employee_number,first_name,last_name,email,team,wfm_group,employment_type,weekly_hours,max_weekly_hours,days_per_week,status,hire_date,skills',
  'E1001,Asha,Rao,asha.rao@example.com,Alpha,Billing Support,FULL_TIME,40,40,5,ACTIVE,2024-03-01,Billing:4; Chat:3',
  'E1002,Ben,Cole,ben.cole@example.com,Alpha,Billing Support,PART_TIME,20,24,4,ACTIVE,2025-01-15,Billing:3',
].join('\n') + '\n';

workforce.get('/employees/template', requires('workforce:read'), (_req, res) => {
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="employees-template.csv"');
  res.send(EMPLOYEE_TEMPLATE);
});

/** What a list asks for when it names nobody in particular: a page, not the whole company. Everything that needs more says so with a limit, or narrows the list by group, team or search. */
const DEFAULT_PAGE = 500;

workforce.get('/employees', requires('workforce:read'), async (req, res) => {
  const q = parse(z.object({
    groupId: uuid.optional(), teamId: uuid.optional(), status: z.string().optional(), q: z.string().max(80).optional(),
    isSupervisor: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')), isManager: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    groupIds: csv(uuid), teamIds: csv(uuid), statuses: csv(z.enum(['ONBOARDING', 'ACTIVE', 'LEAVE', 'SUSPENDED', 'TERMINATED'])),
    skillIds: z.string().optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)).pipe(z.array(uuid).max(20).optional()),
    fields: z.enum(['ids']).optional(),
    limit: z.coerce.number().int().min(1).max(1000).optional(), offset: z.coerce.number().int().min(0).optional(),
    sort: z.enum(Object.keys(EMP_SORT) as [string, ...string[]]).optional(), dir: z.enum(['asc', 'desc']).optional(),
  }), req.query);
  const { limit: asked, offset, sort, dir, fields, ...filters } = q;
  const tenantId = me(req).tenantId;
  const lim = await withTenant(tenantId, (tx) => teamLimit(tx, me(req)));            // a Supervisor in an organisation that limits them sees their own teams
  if (lim) Object.assign(filters, { scopeTeamIds: lim.teamIds, scopeSelf: lim.self });
  // only the ids of everyone a filter matches (a screen that has to mark or filter people it already shows): small, whatever the size of the company
  if (fields === 'ids') {
    const ids = await withTenant(tenantId, (tx) => tx.q<{ id: string }>(`SELECT e.id FROM employees e WHERE ${EMP_WHERE}`, empParams(filters)));
    res.setHeader('X-Total-Count', String(ids.length));
    return void res.json(ids);
  }
  // A list that names no group, team, search or skill is the whole company. It comes back a page at a time (and says so in X-Total-Count and X-Page-Limit) so that
  // nothing can ask for 50,000 people by accident; anything narrower than that, or any call with its own limit, behaves as before.
  const narrowed = !!(filters.groupId || filters.teamId || filters.groupIds || filters.teamIds || filters.q || filters.skillIds || filters.isSupervisor !== undefined || filters.isManager !== undefined);
  const limit = asked ?? (narrowed ? undefined : DEFAULT_PAGE);
  const out = await withTenant(tenantId, async (tx) => limit === undefined
    ? { rows: await loadEmployees(tx, filters), total: null as number | null }
    : { rows: await loadEmployees(tx, filters, { limit, offset: offset ?? 0, sort, desc: dir === 'desc' }), total: await countEmployees(tx, filters) });
  if (out.total !== null) res.setHeader('X-Total-Count', String(out.total));
  if (limit !== undefined) res.setHeader('X-Page-Limit', String(limit));
  res.json(out.rows);
});
/** Counts, contracted hours and the teams for whoever a filter matches: what a screen that plans for a whole group needs, without downloading the group. */
workforce.get('/employees/summary', requires('workforce:read'), async (req, res) => {
  const f = parse(z.object({ groupId: uuid.optional(), teamId: uuid.optional(), status: z.string().optional() }), req.query);
  const rows = await withTenant(me(req).tenantId, (tx) => tx.q<SummaryRow>(
    `SELECT e.team_id, t.name AS team_name, count(*)::int AS people, coalesce(sum(e.weekly_contract_hours), 0)::text AS hours
       FROM employees e LEFT JOIN teams t ON t.id = e.team_id WHERE ${EMP_WHERE} GROUP BY e.team_id, t.name ORDER BY t.name NULLS LAST`, empParams(f)));
  res.json(summariseEmployees(rows));
});
workforce.get('/employees/:id', requires('workforce:read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const [e] = await withTenant(me(req).tenantId, async (tx) => {
    const lim = await teamLimit(tx, me(req));
    return loadEmployees(tx, { id, ...(lim ? { scopeTeamIds: lim.teamIds, scopeSelf: lim.self } : {}) });
  });
  if (!e) throw notFound('Employee');
  res.json(e);
});

// ---------------------------------------------------------------- attrition (for headcount planning)

/** A real trailing-12-month attrition estimate, from the audit trail's own status-change history, not a guess: terminations of people who belonged to this group, divided by today's headcount. */
workforce.get('/attrition', requires('workforce:read'), async (req, res) => {
  const p = me(req), q = parse(z.object({ groupId: uuid }), req.query);
  const out = await withTenant(p.tenantId, async (tx) => {
    const [{ n: currentHeadcount }] = await tx.q<{ n: number }>('SELECT count(*)::int AS n FROM employees WHERE tenant_id = :t AND primary_group_id = $1 AND status = $2', [q.groupId, 'ACTIVE']);
    const [{ n: terminatedTrailing12mo }] = await tx.q<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log a JOIN employees e ON e.id::text = a.entity_id
       WHERE a.tenant_id = :t AND a.entity_type = 'EMPLOYEE' AND a.action = 'UPDATE' AND e.primary_group_id = $1
         AND (a.after ->> 'status') = 'TERMINATED' AND (a.before ->> 'status') IS DISTINCT FROM 'TERMINATED' AND a.at >= now() - interval '12 months'`,
      [q.groupId]);
    return { currentHeadcount, terminatedTrailing12mo, estimatedAnnualPct: currentHeadcount > 0 ? Math.round((terminatedTrailing12mo / currentHeadcount) * 1000) / 10 : 0 };
  });
  res.json(out);
});

/** The words for what changed, shown when a reason is asked for. */
const WORDS: Record<string, string> = { employeeNumber: 'the employee number', firstName: 'the name', lastName: 'the name', status: 'the status', hireDate: 'the hire date', teamId: 'the team', employmentType: 'the employment type',
  weeklyContractHours: 'the contract hours', maxWeeklyHours: 'the maximum hours', workDaysPerWeek: 'the days per week', minRestHours: 'the rest between shifts', maxConsecutiveDays: 'the days in a row', minDaysOffTogether: 'the days off together', minWeekendsOffMonth: 'the weekends off each month',
  allowWeekend: 'weekend work', allowOvernight: 'overnight work', nightShiftConsent: 'night-work consent', primaryGroupId: 'the main WFM group', eligibleGroupIds: 'the groups they can work in',
  preferredTemplateId: 'the preferred shift', shiftConsistency: 'the same-start rule', fixedStartSlot: 'the assigned start time', isSupervisor: 'the supervisor mark', isManager: 'the manager mark',
  reportsTo: 'who they report to', terminationDate: 'the last working day', terminationReason: 'the reason for leaving' };
/** Contact details can be corrected without a reason; everything that changes how someone is scheduled, paid or where they sit needs one. */
const CONTACT = new Set(['email', 'phone', 'extension', 'location', 'timezone']);
const same = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a ?? null) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b ?? null);
export const meaningfulChanges = (before: Record<string, any>, patch: Record<string, unknown>): string[] =>
  [...new Set(Object.keys(patch).filter((k) => !CONTACT.has(k) && k in WORDS && patch[k] !== undefined && !same(before[k], patch[k])).map((k) => WORDS[k]))];

/** A reporting line has to point at someone who still works here, not at the person themselves, and must not close a circle. */
async function checkReportsTo(tx: Tx, id: string | null, target: string | null | undefined) {
  if (!target) return;
  if (id && target === id) throw bad('A person cannot report to themselves.');
  const t = await tx.one<{ firstName: string; lastName: string; status: string }>('SELECT first_name, last_name, status FROM employees WHERE tenant_id = :t AND id = $1', [target]);
  if (!t) throw bad('That person does not exist.');
  if (t.status === 'TERMINATED') throw bad(`${t.firstName} ${t.lastName} has left, so nobody can report to them.`);
  if (!id) return;
  let cur: string | null = target;
  for (let i = 0; i < 25 && cur; i++) {
    const up: { reportsTo: string | null } | null = (await tx.one<{ reportsTo: string | null }>('SELECT reports_to FROM employees WHERE tenant_id = :t AND id = $1', [cur])) ?? null;
    cur = up?.reportsTo ?? null;
    if (cur === id) throw bad(`That would make a circle: ${t.firstName} ${t.lastName} already reports, directly or through others, to this person.`);
  }
}

/** Somebody who still leads a team or manages a group cannot lose the flag: say which, so it is changed first. */
async function guardRoleRemoval(tx: Tx, id: string, name: string, before: { isSupervisor: boolean; isManager: boolean }, b: { isSupervisor?: boolean; isManager?: boolean }) {
  if (b.isSupervisor === false && before.isSupervisor) {
    const teams = await tx.q<{ name: string }>('SELECT name FROM teams WHERE tenant_id = :t AND (manager_id = $1 OR deputy_id = $1) ORDER BY name', [id]);
    if (teams.length) throw conflict(`${name} is still the supervisor or deputy of ${teams.map((t) => t.name).join(', ')}. Choose someone else for ${teams.length === 1 ? 'that team' : 'those teams'} first.`);
  }
  if (b.isManager === false && before.isManager) {
    const groups = await tx.q<{ name: string }>('SELECT name FROM wfm_groups WHERE tenant_id = :t AND manager_id = $1 ORDER BY name', [id]);
    if (groups.length) throw conflict(`${name} still manages ${groups.map((g) => g.name).join(', ')}. Choose another manager for ${groups.length === 1 ? 'that group' : 'those groups'} first.`);
  }
}

/** The person chosen for a team or group job has to exist, still work here, and be marked for that job. */
export async function ensureMarked(tx: Tx, id: string | null | undefined, flag: 'is_supervisor' | 'is_manager', job: string) {
  if (!id) return;
  const e = await tx.one<{ firstName: string; lastName: string; status: string; marked: boolean }>(`SELECT first_name, last_name, status, ${flag} AS marked FROM employees WHERE tenant_id = :t AND id = $1`, [id]);
  if (!e) throw bad('That person does not exist.');
  const name = `${e.firstName} ${e.lastName}`;
  if (e.status === 'TERMINATED') throw bad(`${name} has left, so cannot be the ${job}.`);
  if (!e.marked) throw bad(`${name} is not marked as a ${flag === 'is_supervisor' ? 'supervisor' : 'manager'}. Tick "Is a ${flag === 'is_supervisor' ? 'supervisor' : 'manager'}" on their employee record first.`);
}

workforce.post('/employees', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(EmpCreate, req.body);
  checkEmployee({ weeklyContractHours: b.weeklyContractHours ?? 40, maxWeeklyHours: b.maxWeeklyHours ?? 40, primaryGroupId: b.primaryGroupId ?? null, eligibleGroupIds: b.eligibleGroupIds ?? [] });
  const out = await withTenant(p.tenantId, async (tx) => {
    await checkReportsTo(tx, null, b.reportsTo);
    await assertCapacity(tx, p.tenantId, 'EMPLOYEES', 1);
    await assertExtensionFree(tx, b.extension, null);
    const id = await writeEmployee(tx, null, b);
    const [e] = await loadEmployees(tx, { id });
    await audit(tx, p, req, { action: 'CREATE', entityType: 'EMPLOYEE', entityId: id, entityName: e.name, after: e });
    return e;
  });
  res.status(201).json(out);
});

/** What recording a departure would touch, shown before it is saved. */
workforce.get('/employees/:id/departure-impact', requires('workforce:read'), async (req, res) => {
  const id = parse(uuid, req.params.id), q = parse(z.object({ lastDay: z.string().regex(isoDay) }), req.query);
  res.json(await withTenant(me(req).tenantId, async (tx) => {
    if (!(await tx.one('SELECT 1 FROM employees WHERE tenant_id = :t AND id = $1', [id]))) throw notFound('Employee');
    const today = (await tx.one<{ d: string }>('SELECT current_date::text AS d'))!.d;
    return { ...(await departureImpact(tx, id, q.lastDay)), lastDayHasPassed: q.lastDay <= today };
  }));
});

workforce.put('/employees/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), parsed = parse(EmpPatch.extend({ reason: z.string().trim().max(300).optional() }), req.body);
  const { reason, ...b } = parsed;
  const dep = { v: null as (Departure & { versionIds: string[] }) | null, name: '', scheduled: false };
  const out = await withTenant(p.tenantId, async (tx) => {
    const [before] = await loadEmployees(tx, { id });
    if (!before) throw notFound('Employee');
    if (before.status === 'TERMINATED' && b.status && b.status !== 'TERMINATED') {
      await assertCapacity(tx, p.tenantId, 'EMPLOYEES', 1);
    }
    checkEmployee({ weeklyContractHours: b.weeklyContractHours ?? before.weeklyContractHours, maxWeeklyHours: b.maxWeeklyHours ?? before.maxWeeklyHours, primaryGroupId: null, eligibleGroupIds: [] });
    // only when the extension changes, or the person comes back: someone already sharing one is not stopped from saving their other details
    if ((b.extension !== undefined && (b.extension ?? '').trim().toLowerCase() !== (before.extension ?? '').trim().toLowerCase()) || (before.status === 'TERMINATED' && b.status && b.status !== 'TERMINATED')) {
      await assertExtensionFree(tx, b.extension !== undefined ? b.extension : before.extension, id);
    }
    await guardRoleRemoval(tx, id, before.name, before, b);
    // anything beyond contact details needs a reason, kept in the history with the name of whoever made the change
    const changed = meaningfulChanges(before, b);
    if (changed.length && (reason ?? '').length < 3) throw bad(`Say why you are changing ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ' and more' : ''}: it is kept in the history with your name.`);
    if (b.reportsTo !== undefined && b.reportsTo !== before.reportsTo) await checkReportsTo(tx, id, b.reportsTo);
    const leaving = b.status === 'TERMINATED' && before.status !== 'TERMINATED';
    const returning = before.status === 'TERMINATED' && b.status !== undefined && b.status !== 'TERMINATED';
    const patch: Partial<typeof b> = { ...b };
    if (leaving) {
      const lastDay = b.terminationDate ?? before.terminationDate ?? null, why = (b.terminationReason ?? before.terminationReason ?? '').trim();
      if (!lastDay || why.length < 3) throw bad('Say their last working day and why they are leaving.');
      refuseIfLeading(before.name, (await departureImpact(tx, id, lastDay)).leads);
      const today = (await tx.one<{ d: string }>('SELECT current_date::text AS d'))!.d;
      const finalize = lastDay <= today;
      Object.assign(patch, { terminationDate: lastDay, terminationReason: why });
      if (!finalize) delete patch.status;                                  // still here until the last day: the status changes then
      await writeEmployee(tx, id, patch);
      dep.v = await applyDeparture(tx, p, req, { id, name: before.name, reportsTo: b.reportsTo ?? before.reportsTo }, lastDay, why, finalize);
      dep.name = before.name; dep.scheduled = !finalize;
    } else if (returning || (b.terminationDate === null && before.terminationDate && before.status !== 'TERMINATED')) {
      Object.assign(patch, { terminationDate: null, terminationReason: null });     // came back, or the planned departure was cancelled
      await writeEmployee(tx, id, patch);
    } else {
      await writeEmployee(tx, id, patch);
    }
    const [after] = await loadEmployees(tx, { id });
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'EMPLOYEE', entityId: id, entityName: after.name, before, after, reason: reason || undefined, diffSummary: changed.length ? `Changed ${changed.join(', ')}` : undefined });
    return after;
  });
  if (dep.v) { await afterDeparture(p.tenantId, p, dep.name, dep.v.versionIds, dep.v.futureShifts, out.terminationReason ?? ''); await dropCache(p.tenantId, 'sched:*'); await dropCache(p.tenantId, 'userstate:*'); }       // a switched-off login stops working at once, not after the few seconds the session state is kept
  res.json({ ...out, departure: dep.v ? { ...dep.v, versionIds: undefined, scheduled: dep.scheduled, lastDay: out.terminationDate } : undefined });
});

// ---------------------------------------------------------------- bulk edit (select many people, change the same things on all of them)

const BulkBody = z.object({
  ids: z.array(uuid).min(1).max(500),
  // fields that make sense to apply to many people at once: never identity fields such as name, number, email or extension
  changes: EmpPatch.omit({ employeeNumber: true, firstName: true, lastName: true, email: true, phone: true, extension: true, isSupervisor: true, isManager: true }).default({}),
  eligibleGroups: z.object({ add: z.array(uuid).max(50).default([]), remove: z.array(uuid).max(50).default([]) }).optional(),
  skills: z.object({ add: z.array(z.object({ skillId: uuid, proficiency: z.number().int().min(1).max(5) })).max(60).default([]), remove: z.array(uuid).max(60).default([]) }).optional(),
  reason: z.string().trim().min(3, 'is required').max(300),
});

workforce.post('/employees/bulk', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(BulkBody, req.body);
  const ids = [...new Set(b.ids)];
  const g = b.eligibleGroups, sk = b.skills;
  const touchesGroups = !!(g && (g.add.length || g.remove.length));
  const touchesSkills = !!(sk && (sk.add.length || sk.remove.length));
  if (!Object.values(b.changes).some((v) => v !== undefined) && !touchesGroups && !touchesSkills) throw bad('Choose at least one thing to change');
  const out = await withTenant(p.tenantId, async (tx) => {
    const all = await loadEmployees(tx);
    const byId = new Map(all.map((e) => [e.id, e]));
    const updated: string[] = [], skipped: { id: string; name: string; reason: string }[] = [];
    for (const id of ids) {
      const before = byId.get(id);
      if (!before) { skipped.push({ id, name: 'Unknown', reason: 'Employee not found' }); continue; }
      try { checkEmployee({ weeklyContractHours: b.changes.weeklyContractHours ?? before.weeklyContractHours, maxWeeklyHours: b.changes.maxWeeklyHours ?? before.maxWeeklyHours, primaryGroupId: null, eligibleGroupIds: [] }); }
      catch (e: any) { skipped.push({ id, name: before.name, reason: e.message }); continue; }
      const data: Partial<EmpInput> = { ...b.changes };
      // a person who is eligible for a group is always eligible for their primary group; changing either never wipes the rest of the list
      if (touchesGroups || b.changes.primaryGroupId !== undefined || b.changes.eligibleGroupIds !== undefined) {
        const next = new Set<string>(b.changes.eligibleGroupIds ?? before.eligibleGroupIds ?? []);
        for (const x of g?.add ?? []) next.add(x);
        for (const x of g?.remove ?? []) next.delete(x);
        const primary = b.changes.primaryGroupId !== undefined ? b.changes.primaryGroupId : before.primaryGroupId;
        if (primary) next.add(primary);
        data.eligibleGroupIds = [...next];
      }
      if (Object.keys(data).length) {
        // writeEmployee adds the primary group to whatever eligible list it is given, which is already complete here
        await writeEmployee(tx, id, data);
      }
      if (touchesSkills) {
        if (sk!.remove.length) await tx.exec('DELETE FROM employee_skills WHERE tenant_id = :t AND employee_id = $1 AND skill_id = ANY($2::uuid[])', [id, sk!.remove]);
        if (sk!.add.length) await tx.exec(
          `INSERT INTO employee_skills (tenant_id, employee_id, skill_id, proficiency) SELECT :t, $1, s, p FROM unnest($2::uuid[], $3::int[]) AS x(s, p)
           ON CONFLICT (employee_id, skill_id) DO UPDATE SET proficiency = EXCLUDED.proficiency`, [id, sk!.add.map((s) => s.skillId), sk!.add.map((s) => s.proficiency)]);
      }
      const [after] = await loadEmployees(tx, { id });
      await audit(tx, p, req, { action: 'UPDATE', entityType: 'EMPLOYEE', entityId: id, entityName: after.name, reason: b.reason, before, after, diffSummary: `bulk edit of ${ids.length} people` });
      updated.push(id);
    }
    return { updated: updated.length, skipped };
  });
  res.json(out);
});

workforce.delete('/employees/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const [e] = await loadEmployees(tx, { id });
    if (!e) throw notFound('Employee');
    const [{ n }] = await tx.q<{ n: number }>('SELECT count(*)::int AS n FROM schedule_shifts WHERE tenant_id = :t AND employee_id = $1', [id]);
    if (n > 0) throw conflict(`${e.name} appears in ${n} scheduled shifts. Set their status to Terminated instead of deleting them.`);
    await tx.exec('DELETE FROM employees WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'EMPLOYEE', entityId: id, entityName: e.name, before: e });
  });
  res.json({ ok: true });
});

workforce.put('/employees/:id/skills', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const list = parse(z.object({ skills: z.array(z.object({ skillId: uuid, proficiency: z.number().int().min(1).max(5) })).max(60) }), req.body).skills;
  const out = await withTenant(p.tenantId, async (tx) => {
    const [before] = await loadEmployees(tx, { id });
    if (!before) throw notFound('Employee');
    await tx.exec('DELETE FROM employee_skills WHERE tenant_id = :t AND employee_id = $1', [id]);
    if (list.length) await tx.exec(
      `INSERT INTO employee_skills (tenant_id, employee_id, skill_id, proficiency) SELECT :t, $1, s, p FROM unnest($2::uuid[], $3::int[]) AS x(s, p)`, [id, list.map((s) => s.skillId), list.map((s) => s.proficiency)]);
    const [after] = await loadEmployees(tx, { id });
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'EMPLOYEE', entityId: id, entityName: after.name, before: before.skills, after: after.skills, diffSummary: 'skills changed' });
    return after;
  });
  res.json(out);
});

// ---------------------------------------------------------------- employee CSV import (always a dry run first)

const HEAD: Record<string, string[]> = {
  employeeNumber: ['employee_number', 'employee_id', 'id', 'number', 'emp_no'], firstName: ['first_name', 'firstname', 'first'], lastName: ['last_name', 'lastname', 'last', 'surname'],
  email: ['email'], phone: ['phone', 'mobile', 'mobile_phone', 'phone_number'], extension: ['extension', 'ext', 'agent_extension', 'agent_ext'], team: ['team', 'team_name'], group: ['wfm_group', 'group', 'primary_group'], employmentType: ['employment_type', 'type'], weeklyHours: ['weekly_hours', 'contract_hours', 'weekly_contract_hours'],
  maxWeeklyHours: ['max_weekly_hours', 'max_hours'], daysPerWeek: ['days_per_week', 'work_days_per_week'], status: ['status'], hireDate: ['hire_date', 'start_date'], skills: ['skills'],
};

workforce.post('/employees/import', requires('workforce:write'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(true), stopOnError: z.boolean().default(false), columnMap: z.record(z.string(), z.number().int()).optional(), dateOrder: z.enum(['DMY', 'MDY']).optional() }), req.body);
  const matrix = parseCsv(b.csv);
  if (matrix.length < 2) throw bad('The file has a header but no data rows');
  const header = matrix[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  // auto-detected by header name, overridable per column by dragging a header onto a target in the mapper -- so an
  // import adapts to any file's own column names instead of only ones that happen to match the built-in aliases
  const columnMap: Record<string, number> = {};
  for (const k of Object.keys(HEAD)) { const override = b.columnMap?.[k]; columnMap[k] = override !== undefined ? override : header.findIndex((h) => HEAD[k].includes(h)); }
  const col = (k: string) => columnMap[k] ?? -1;
  const mapped = col('employeeNumber') >= 0 && col('firstName') >= 0 && col('lastName') >= 0;
  const headers = matrix[0], headerSample = matrix[1] ?? [];
  if (!mapped) {
    if (!b.dryRun) throw bad('Map employee number, first name and last name to a column first');
    return res.json({ dryRun: b.dryRun, rows: matrix.length - 1, diff: { new: 0, updated: 0, unchanged: 0 }, errors: [], errorCount: 0, sample: [], committed: false, headers, headerSample, columnMap, mapped: false });
  }

  const out = await withTenant(p.tenantId, async (tx) => {
    const teams = await tx.q<any>('SELECT id, name, code FROM teams WHERE tenant_id = :t');
    const groups = await tx.q<any>('SELECT id, name, code FROM wfm_groups WHERE tenant_id = :t');
    const skills = await tx.q<any>('SELECT id, name, code FROM skills WHERE tenant_id = :t');
    const existing = new Map((await loadEmployees(tx)).map((e) => [e.employeeNumber.toLowerCase(), e]));
    const find = (list: any[], v: string) => list.find((x) => x.name.toLowerCase() === v.toLowerCase() || x.code.toLowerCase() === v.toLowerCase());
    const errors: { line: number; key: string; message: string }[] = [];
    const plan: { input: EmpInput; skillList: { skillId: string; proficiency: number }[]; action: 'NEW' | 'UPDATE' | 'UNCHANGED'; line: number; name: string }[] = [];
    const seen = new Set<string>();
    // extensions held by people who have not left, and who is in this file (someone in the file may be getting a different extension, so they do not count as holding theirs)
    const fileNumbers = new Set(matrix.slice(1).map((r) => (col('employeeNumber') >= 0 ? (r[col('employeeNumber')] ?? '') : '').trim().toLowerCase()));
    const holders = new Map<string, { employeeNumber: string; name: string }>();
    for (const e of existing.values()) if (e.extension && e.status !== 'TERMINATED' && !fileNumbers.has(e.employeeNumber.toLowerCase())) holders.set(e.extension.trim().toLowerCase(), { employeeNumber: e.employeeNumber, name: e.name });
    const extOwner = new Map<string, string>();      // extension -> employee number, for the rows read so far
    // Dates written 29/10/2026 or 10/29/2026: which way round is decided from the whole column; when it cannot be, the person is asked (dateOrder), never guessed
    const detected = col('hireDate') >= 0 ? detectDateOrder(matrix.slice(1).map((r) => (r[col('hireDate')] ?? '').trim())) : 'NONE';
    const dateOrder: DateOrder | null = b.dateOrder ?? (detected === 'DMY' || detected === 'MDY' ? detected : null);
    const dateOrderProblem = !b.dateOrder && (detected === 'UNCLEAR' || detected === 'CONFLICT') ? detected : null;
    matrix.slice(1).forEach((r, i) => {
      const line = i + 2, get = (k: string) => (col(k) >= 0 ? (r[col(k)] ?? '').trim() : '');
      // every problem in the row is collected (not only the first), each with a short key that groups the same kind of problem across rows
      const problems: { key: string; message: string }[] = [];
      const fail = (key: string, message: string) => { problems.push({ key, message }); };
      const done = () => { for (const p of problems) errors.push({ line, ...p }); };
      const number = get('employeeNumber');
      if (!number) { fail('Employee number is empty', 'Employee number is empty'); return done(); }
      if (seen.has(number.toLowerCase())) { fail('Employee number appears twice in the file', `Employee number ${number} appears twice in the file`); return done(); }
      seen.add(number.toLowerCase());
      const input: any = { employeeNumber: number, firstName: get('firstName'), lastName: get('lastName') };
      if (!input.firstName || !input.lastName) fail('First and last name are required', 'First and last name are required');
      if (get('email')) input.email = get('email');
      if (get('phone')) input.phone = get('phone');
      if (get('extension')) input.extension = get('extension');
      if (get('team')) { const t = find(teams, get('team')); if (!t) fail('Unknown team', `Unknown team '${get('team')}'. Create it first.`); else input.teamId = t.id; }
      if (get('group')) { const g = find(groups, get('group')); if (!g) fail('Unknown WFM group', `Unknown WFM group '${get('group')}'. Create it first.`); else { input.primaryGroupId = g.id; input.eligibleGroupIds = [g.id]; } }
      if (get('employmentType')) { const v = get('employmentType').toUpperCase().replace(/[\s-]+/g, '_'); if (!['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'TEMPORARY'].includes(v)) fail('Unknown employment type', `Unknown employment type '${get('employmentType')}'`); else input.employmentType = v; }
      if (get('status')) { const v = get('status').toUpperCase(); if (!['ONBOARDING', 'ACTIVE', 'LEAVE', 'SUSPENDED', 'TERMINATED'].includes(v)) fail('Unknown status', `Unknown status '${get('status')}'`); else input.status = v; }
      for (const [k, f] of [['weeklyHours', 'weeklyContractHours'], ['maxWeeklyHours', 'maxWeeklyHours'], ['daysPerWeek', 'workDaysPerWeek']] as const) {
        if (get(k)) {
          const n = k === 'daysPerWeek' ? Number(get(k)) : parseHours(get(k));      // hours may be written 40, 37.5 or 46:15:00
          if (n === 0 && k !== 'daysPerWeek') continue;      // 00:00:00 in an hours column is how other tools write "not set": leave it to the default, not an error
          if (n === null || !Number.isFinite(n) || n <= 0) fail(`${HEAD[k][0]} is not a number`, `${HEAD[k][0]} must be a number above zero (for example 40, 37.5 or 46:15:00), not '${get(k)}'`); else input[f] = n;
        }
      }
      if (input.weeklyContractHours !== undefined && input.maxWeeklyHours === undefined) input.maxWeeklyHours = Math.max(input.weeklyContractHours, 40);
      if (get('hireDate')) {
        const d = parseDate(get('hireDate'), dateOrder);
        if (d) input.hireDate = d;
        else if (dateOrderProblem && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}/.test(get('hireDate'))) fail('Date order not chosen', dateOrderProblem === 'CONFLICT' ? `The hire dates mix day-first and month-first (such as '${get('hireDate')}'). Fix the file, or choose one order below.` : `'${get('hireDate')}' can be read as day first or month first. Choose which below.`);
        else fail('Hire date not readable', `Hire date '${get('hireDate')}' is not a date I can read. Use 2026-03-31, 31/03/2026 or 03/31/2026.`);
      }
      const skillList: { skillId: string; proficiency: number }[] = [];
      for (const part of get('skills').split(/[;|]/).map((s) => s.trim()).filter(Boolean)) {
        const [n, lvl] = part.split(':').map((s) => s.trim()); const s = find(skills, n);
        if (!s) { fail('Unknown skill', `Unknown skill '${n}'. Create it first.`); continue; }
        skillList.push({ skillId: s.id, proficiency: Math.min(5, Math.max(1, Number(lvl) || 3)) });
      }
      if (problems.length) return done();      // the rules below only make sense on a row whose values were all read
      const parsed = EmpFields.safeParse(input);
      if (!parsed.success) { for (const x of parsed.error.issues) fail(`${x.path.join('.')} ${x.message}`, `${x.path.join('.')} ${x.message}`); return done(); }
      if (input.extension && input.status !== 'TERMINATED') {
        const key = String(input.extension).trim().toLowerCase(), other = extOwner.get(key), held = holders.get(key);
        if (other) { fail('Agent extension given twice in the file', `Agent extension ${input.extension} is also given to ${other} in this file. Each person needs their own.`); return done(); }
        if (held) { fail('Agent extension already used', `Agent extension ${input.extension} is already used by ${held.name} (${held.employeeNumber}). Each person needs their own.`); return done(); }
        extOwner.set(key, number);
      }
      try { checkEmployee({ weeklyContractHours: input.weeklyContractHours ?? 40, maxWeeklyHours: input.maxWeeklyHours ?? 40, primaryGroupId: null, eligibleGroupIds: [] }); } catch (e: any) { fail(e.message, e.message); return done(); }
      const cur = existing.get(number.toLowerCase());
      const changed = !cur || (Object.keys(input) as string[]).some((k) => {
        const a = (cur as any)[k], v = input[k];
        return Array.isArray(v) ? JSON.stringify([...v].sort()) !== JSON.stringify([...(a ?? [])].sort()) : (a ?? null) !== v;
      }) || (skillList.length > 0 && JSON.stringify(skillList.map((s) => `${s.skillId}:${s.proficiency}`).sort()) !== JSON.stringify(cur!.skills.map((s: any) => `${s.skillId}:${s.proficiency}`).sort()));
      plan.push({ input: parsed.data, skillList, action: !cur ? 'NEW' : changed ? 'UPDATE' : 'UNCHANGED', line, name: `${input.firstName} ${input.lastName}` });
    });
    const diff = { new: plan.filter((x) => x.action === 'NEW').length, updated: plan.filter((x) => x.action === 'UPDATE').length, unchanged: plan.filter((x) => x.action === 'UNCHANGED').length };
    const [lic] = await tx.q<any>('SELECT max_employees FROM wfm.licenses WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 1');
    const maxEmp = lic?.maxEmployees ?? 500;
    const [{ count: activeCount }] = await tx.q<{ count: number }>("SELECT count(*)::int AS count FROM wfm.employees WHERE tenant_id = :t AND status != 'TERMINATED'");
    const remainingCapacity = Math.max(0, maxEmp - activeCount);
    const capacityWarning = diff.new > remainingCapacity
      ? `License capacity exceeded: you have ${remainingCapacity} available seat${remainingCapacity === 1 ? '' : 's'} (${activeCount}/${maxEmp} active), but this import adds ${diff.new} new employees.`
      : null;

    const result = {
      dryRun: b.dryRun,
      rows: matrix.length - 1,
      diff,
      errors: errors.slice(0, 100),
      // the same kind of problem across rows, most common first: "307 rows: Hire date not readable" reads better than 307 lines
      problemGroups: [...errors.reduce((m, e) => { const g = m.get(e.key) ?? { key: e.key, count: 0, firstLine: e.line, example: e.message }; g.count++; return m.set(e.key, g); }, new Map<string, { key: string; count: number; firstLine: number; example: string }>()).values()].sort((a, b) => b.count - a.count).slice(0, 20),
      errorCount: new Set(errors.map((e) => e.line)).size,      // rows with a problem, however many problems each has
      dateOrder: { detected, used: dateOrder, needsChoice: dateOrderProblem !== null },
      sample: plan.slice(0, 30).map((x) => ({ line: x.line, name: x.name, employeeNumber: x.input.employeeNumber, action: x.action })),
      committed: false,
      headers,
      headerSample,
      columnMap,
      mapped: true,
      capacity: {
        max: maxEmp,
        current: activeCount,
        remaining: remainingCapacity,
        required: diff.new,
        exceeded: diff.new > remainingCapacity,
        warning: capacityWarning,
      },
    };
    if (b.dryRun) return { ...result, stopOnError: b.stopOnError };
    if (b.stopOnError && errors.length) throw bad(`Nothing was imported: ${new Set(errors.map((e) => e.line)).size} row${new Set(errors.map((e) => e.line)).size === 1 ? ' has' : 's have'} a problem and you chose to stop on any error. First: line ${errors[0].line}, ${errors[0].message}`, errors.slice(0, 20));
    if (diff.new > 0) {
      await assertCapacity(tx, p.tenantId, 'EMPLOYEES', diff.new);
    }
    // rows with a problem were never added to `plan`, so they're simply left out here -- a good row isn't held back
    // by someone else's file having a bad one. Their line numbers are still in `errors` so they can be fixed and re-imported.
    for (const x of plan) {
      if (x.action === 'UNCHANGED') continue;
      const cur = existing.get(x.input.employeeNumber.toLowerCase());
      const id = await writeEmployee(tx, cur?.id ?? null, x.input);
      if (x.skillList.length) {
        await tx.exec('DELETE FROM employee_skills WHERE tenant_id = :t AND employee_id = $1', [id]);
        await tx.exec('INSERT INTO employee_skills (tenant_id, employee_id, skill_id, proficiency) SELECT :t, $1, s, p FROM unnest($2::uuid[], $3::int[]) AS y(s, p)', [id, x.skillList.map((s) => s.skillId), x.skillList.map((s) => s.proficiency)]);
      }
    }
    await audit(tx, p, req, { action: 'IMPORT', entityType: 'EMPLOYEE_IMPORT', entityId: p.userId, entityName: 'Employee file', diffSummary: `${diff.new} added, ${diff.updated} changed, ${diff.unchanged} unchanged`, reason: 'Committed after dry run' });
    return { ...result, committed: true };
  });
  res.json(out);
});

// ---------------------------------------------------------------- teams and skills

const teamDto = (t: any) => ({ id: t.id, name: t.name, code: t.code, description: t.description, location: t.location, managerId: t.managerId, managerName: t.managerName ?? null, deputyId: t.deputyId ?? null, deputyName: t.deputyName ?? null, status: t.status, memberCount: t.memberCount ?? 0, siteId: t.siteId ?? null });
const TeamBody = z.object({ name: z.string().trim().min(1).max(80), code: z.string().trim().min(1).max(30).optional(), description: z.string().max(300).optional(), location: z.string().max(80).optional(), managerId: uuid.nullable().optional(), deputyId: uuid.nullable().optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), siteId: uuid.nullable().optional() });

/** A team as the lists show it, with the supervisor's and deputy's names and the head count. */
const TEAM_SELECT = `SELECT t.*, e.first_name || ' ' || e.last_name AS manager_name, d.first_name || ' ' || d.last_name AS deputy_name, (SELECT count(*)::int FROM employees x WHERE x.team_id = t.id AND x.status <> 'TERMINATED') AS member_count
     FROM teams t LEFT JOIN employees e ON e.id = t.manager_id LEFT JOIN employees d ON d.id = t.deputy_id WHERE t.tenant_id = :t`;
const teamById = async (tx: Tx, id: string) => teamDto(await tx.one<any>(`${TEAM_SELECT} AND t.id = $1`, [id]));

/** Teams a page at a time (`limit`, `offset`, `q` searches name and code). `fields=pick` is the slim list a drop-down needs: id, name, code, status, supervisor and deputy, up to 5,000.
 *  Asked for neither, the first 500 come back; X-Total-Count says how many there are in all. */
workforce.get('/teams', requires('workforce:read'), async (req, res) => {
  const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(1000).optional(), offset: z.coerce.number().int().min(0).optional(), q: z.string().trim().max(80).optional(), fields: z.enum(['pick']).optional(), counts: z.enum(['1']).optional() }), req.query);
  const where = `t.tenant_id = :t AND ($1::text IS NULL OR t.name ILIKE '%' || $1 || '%' OR t.code ILIKE '%' || $1 || '%')`;
  const search = q.q || null;
  const out = await withTenant(me(req).tenantId, async (tx) => {
    const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM teams t WHERE ${where}`, [search]))!.n;
    if (q.fields === 'pick') {
      // head counts (counts=1) from one grouped read of the people, not one lookup per team
      const rows = await tx.q<any>(`SELECT t.id, t.name, t.code, t.status, t.manager_id, t.deputy_id${q.counts ? ', coalesce(c.n, 0) AS member_count' : ''} FROM teams t
        ${q.counts ? `LEFT JOIN (SELECT team_id, count(*)::int AS n FROM employees WHERE tenant_id = :t AND status <> 'TERMINATED' AND team_id IS NOT NULL GROUP BY team_id) c ON c.team_id = t.id` : ''}
        WHERE ${where} ORDER BY t.name LIMIT 5000 OFFSET $2`, [search, q.offset ?? 0]);
      return { total, limit: 5000, rows: rows.map((t) => ({ id: t.id, name: t.name, code: t.code, status: t.status, managerId: t.managerId ?? null, deputyId: t.deputyId ?? null, ...(q.counts ? { memberCount: t.memberCount } : {}) })) };
    }
    const limit = q.limit ?? 500;
    // the page of teams first, then the names and head counts for just those
    const rows = await tx.q<any>(
      `SELECT t.*, e.first_name || ' ' || e.last_name AS manager_name, d.first_name || ' ' || d.last_name AS deputy_name, (SELECT count(*)::int FROM employees x WHERE x.team_id = t.id AND x.status <> 'TERMINATED') AS member_count
       FROM (SELECT * FROM teams t WHERE ${where} ORDER BY t.name LIMIT $2 OFFSET $3) t LEFT JOIN employees e ON e.id = t.manager_id LEFT JOIN employees d ON d.id = t.deputy_id ORDER BY t.name`, [search, limit, q.offset ?? 0]);
    return { total, limit, rows: rows.map(teamDto) };
  });
  res.setHeader('X-Total-Count', String(out.total)); res.setHeader('X-Page-Limit', String(out.limit));
  res.json(out.rows);
});
workforce.post('/teams', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(TeamBody, req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    await ensureMarked(tx, b.managerId, 'is_supervisor', 'supervisor'); await ensureMarked(tx, b.deputyId, 'is_supervisor', 'deputy');
    if (b.managerId && b.managerId === b.deputyId) throw bad('The deputy has to be a different person from the supervisor.');
    if (b.siteId && !(await tx.one('SELECT 1 FROM sites WHERE tenant_id = :t AND id = $1', [b.siteId]))) throw notFound('Site');
    const t = await tx.one<any>('INSERT INTO teams (tenant_id, name, code, description, location, manager_id, deputy_id, site_id) VALUES (:t, $1, $2, $3, $4, $5, $6, $7) RETURNING *', [b.name, b.code ?? code(b.name), b.description ?? '', b.location ?? '', b.managerId ?? null, b.deputyId ?? null, b.siteId ?? null]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'TEAM', entityId: t!.id, entityName: b.name, after: teamDto(t) });
    return teamById(tx, t!.id);
  });
  res.status(201).json(out);
});
workforce.put('/teams/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(TeamBody.partial(), req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM teams WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Team');
    // only a change is checked, so a team set up before the flags existed can still be edited
    if (b.managerId !== undefined && b.managerId !== before.managerId) await ensureMarked(tx, b.managerId, 'is_supervisor', 'supervisor');
    if (b.deputyId !== undefined && b.deputyId !== before.deputyId) await ensureMarked(tx, b.deputyId, 'is_supervisor', 'deputy');
    const mgr = b.managerId !== undefined ? b.managerId : before.managerId, dep = b.deputyId !== undefined ? b.deputyId : before.deputyId;
    if (mgr && mgr === dep) throw bad('The deputy has to be a different person from the supervisor.');
    const t = await tx.one<any>(
      `UPDATE teams SET name = coalesce($2, name), description = coalesce($3, description), location = coalesce($4, location), status = coalesce($5, status),
         manager_id = CASE WHEN $6::boolean THEN $7::uuid ELSE manager_id END, deputy_id = CASE WHEN $8::boolean THEN $9::uuid ELSE deputy_id END, site_id = CASE WHEN $10::boolean THEN $11::uuid ELSE site_id END WHERE tenant_id = :t AND id = $1 RETURNING *`,
      [id, b.name ?? null, b.description ?? null, b.location ?? null, b.status ?? null, b.managerId !== undefined, b.managerId ?? null, b.deputyId !== undefined, b.deputyId ?? null, b.siteId !== undefined, b.siteId ?? null]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'TEAM', entityId: id, entityName: t!.name, before: teamDto(before), after: teamDto(t) });
    return teamById(tx, id);
  });
  res.json(out);
});
workforce.delete('/teams/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const t = await tx.one<any>('SELECT * FROM teams WHERE tenant_id = :t AND id = $1', [id]);
    if (!t) throw notFound('Team');
    const [{ n }] = await tx.q<{ n: number }>('SELECT count(*)::int AS n FROM employees WHERE tenant_id = :t AND team_id = $1', [id]);
    if (n > 0) throw conflict(`${n} people are in this team. Move them first.`);
    await tx.exec('DELETE FROM teams WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'TEAM', entityId: id, entityName: t.name, before: teamDto(t) });
  });
  res.json({ ok: true });
});

const skillDto = (s: any) => ({ id: s.id, name: s.name, code: s.code, category: s.category, type: s.type, status: s.status, requiresCertification: s.requiresCertification, description: s.description, holders: s.holders ?? 0 });
const SkillBody = z.object({ name: z.string().trim().min(1).max(80), code: z.string().trim().min(1).max(30).optional(), category: z.enum(['CHANNELS', 'LANGUAGES', 'PRODUCTS', 'TIERS']).optional(), type: z.enum(['CORE', 'SECONDARY', 'SPECIALTY']).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), requiresCertification: z.boolean().optional(), description: z.string().max(300).optional() });

/**
 * The skills, each with who holds it: `holders` is everyone who has it on their record, `activeHolders` only people who can be scheduled (active), `levels` how those are spread over
 * levels 1 to 5, `requiredBy` the WFM groups that need it with how many people are qualified for each, and `risk` (NONE, THIN or OK, with the reason) against `thin` people (default 3).
 */
workforce.get('/skills', requires('workforce:read'), async (req, res) => {
  const q = parse(z.object({ thin: z.coerce.number().int().min(1).max(100).default(3) }), req.query);
  const { rows, groups } = await withTenant(me(req).tenantId, async (tx) => ({
    rows: await tx.q<any>(
      `SELECT s.*, (SELECT count(*)::int FROM employee_skills es WHERE es.skill_id = s.id) AS holders,
         (SELECT count(*)::int FROM employee_skills es JOIN employees e ON e.id = es.employee_id WHERE es.skill_id = s.id AND e.status = 'ACTIVE') AS active_holders,
         (SELECT array[count(*) FILTER (WHERE es.proficiency = 1)::int, count(*) FILTER (WHERE es.proficiency = 2)::int, count(*) FILTER (WHERE es.proficiency = 3)::int,
                       count(*) FILTER (WHERE es.proficiency = 4)::int, count(*) FILTER (WHERE es.proficiency = 5)::int]
            FROM employee_skills es JOIN employees e ON e.id = es.employee_id WHERE es.skill_id = s.id AND e.status = 'ACTIVE') AS levels
       FROM skills s WHERE s.tenant_id = :t ORDER BY s.name`),
    groups: await tx.q<any>(
      `SELECT gs.skill_id, g.id AS group_id, g.name AS group_name, gs.min_proficiency,
         (SELECT count(*)::int FROM employees e JOIN employee_skills es ON es.employee_id = e.id AND es.skill_id = gs.skill_id AND es.proficiency >= gs.min_proficiency
           WHERE e.tenant_id = gs.tenant_id AND e.status = 'ACTIVE' AND e.eligible_group_ids @> ARRAY[g.id]) AS qualified,
         (SELECT count(*)::int FROM employees e JOIN employee_skills es ON es.employee_id = e.id AND es.skill_id = gs.skill_id AND es.proficiency >= gs.min_proficiency
           WHERE e.tenant_id = gs.tenant_id AND e.status = 'ACTIVE' AND NOT (e.eligible_group_ids @> ARRAY[g.id])) AS outside_qualified,
         (SELECT count(*)::int FROM employees e JOIN employee_skills es ON es.employee_id = e.id AND es.skill_id = gs.skill_id
           WHERE e.tenant_id = gs.tenant_id AND e.status = 'ACTIVE' AND e.eligible_group_ids @> ARRAY[g.id]) AS in_group_holders
       FROM group_skills gs JOIN wfm_groups g ON g.id = gs.wfm_group_id WHERE gs.tenant_id = :t ORDER BY g.name`),
  }));
  const by = new Map<string, RequiredBy[]>();
  for (const g of groups) by.set(g.skillId, [...(by.get(g.skillId) ?? []), { groupId: g.groupId, groupName: g.groupName, minProficiency: g.minProficiency, qualified: g.qualified, outsideQualified: g.outsideQualified, inGroupHolders: g.inGroupHolders }]);
  res.json(rows.map((s) => {
    const requiredBy = by.get(s.id) ?? [], activeHolders = s.activeHolders ?? 0;
    return { ...skillDto(s), activeHolders, levels: s.levels ?? [0, 0, 0, 0, 0], requiredBy, risk: riskOf({ activeHolders, requiredBy }, q.thin) };
  }));
});
workforce.post('/skills', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(SkillBody, req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const s = await tx.one<any>('INSERT INTO skills (tenant_id, name, code, category, type, requires_certification, description) VALUES (:t, $1, $2, coalesce($3, \'PRODUCTS\'), coalesce($4, \'CORE\'), coalesce($5, false), $6) RETURNING *',
      [b.name, b.code ?? code(b.name), b.category ?? null, b.type ?? null, b.requiresCertification ?? null, b.description ?? '']);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'SKILL', entityId: s!.id, entityName: b.name, after: skillDto(s) });
    return skillDto(s);
  });
  res.status(201).json(out);
});
workforce.put('/skills/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(SkillBody.partial(), req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const before = await tx.one<any>('SELECT * FROM skills WHERE tenant_id = :t AND id = $1', [id]);
    if (!before) throw notFound('Skill');
    const s = await tx.one<any>(
      `UPDATE skills SET name = coalesce($2, name), category = coalesce($3, category), type = coalesce($4, type), status = coalesce($5, status),
         requires_certification = coalesce($6, requires_certification), description = coalesce($7, description) WHERE tenant_id = :t AND id = $1 RETURNING *`,
      [id, b.name ?? null, b.category ?? null, b.type ?? null, b.status ?? null, b.requiresCertification ?? null, b.description ?? null]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SKILL', entityId: id, entityName: s!.name, before: skillDto(before), after: skillDto(s) });
    return skillDto(s);
  });
  res.json(out);
});
workforce.delete('/skills/:id', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const s = await tx.one<any>('SELECT * FROM skills WHERE tenant_id = :t AND id = $1', [id]);
    if (!s) throw notFound('Skill');
    await tx.exec('DELETE FROM skills WHERE tenant_id = :t AND id = $1', [id]);
    await audit(tx, p, req, { action: 'DELETE', entityType: 'SKILL', entityId: id, entityName: s.name, before: skillDto(s) });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- weekly availability

const availDto = (a: any) => ({ id: a.id, dayOfWeek: a.dayOfWeek, startTime: hhmm(a.startSlot), endTime: a.endSlot >= 96 ? '24:00' : hhmm(a.endSlot), kind: a.kind, effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo });
const Window = z.object({ dayOfWeek: z.number().int().min(0).max(6), startTime: z.string(), endTime: z.string(), kind: z.enum(['AVAILABLE', 'UNAVAILABLE', 'PREFERRED']), effectiveFrom: z.string().regex(isoDay).nullable().optional(), effectiveTo: z.string().regex(isoDay).nullable().optional() });

workforce.get('/employees/:id/availability', requires('workforce:read'), async (req, res) => {
  const rows = await withTenant(me(req).tenantId, (tx) => tx.q<any>('SELECT id, day_of_week, start_slot, end_slot, kind, effective_from::text AS effective_from, effective_to::text AS effective_to FROM availability WHERE tenant_id = :t AND employee_id = $1 ORDER BY day_of_week, start_slot', [parse(uuid, req.params.id)]));
  res.json(rows.map(availDto));
});
workforce.get('/availability', requires('workforce:read'), async (req, res) => {
  const rows = await withTenant(me(req).tenantId, (tx) => tx.q<any>('SELECT id, employee_id, day_of_week, start_slot, end_slot, kind, effective_from::text AS effective_from, effective_to::text AS effective_to FROM availability WHERE tenant_id = :t ORDER BY employee_id, day_of_week, start_slot'));
  res.json(rows.map((r) => ({ ...availDto(r), employeeId: r.employeeId })));
});
workforce.put('/employees/:id/availability', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const list = parse(z.object({ windows: z.array(Window).max(60) }), req.body).windows.map((w) => ({ ...w, s: slotOf(w.startTime), e: w.endTime === '24:00' ? 96 : slotOf(w.endTime) }));
  for (const w of list) if (Number.isNaN(w.s) || Number.isNaN(w.e) || w.e <= w.s) throw bad(`Window ${w.startTime}-${w.endTime}: the end must be after the start (HH:MM)`);
  const out = await withTenant(p.tenantId, async (tx) => {
    const [emp] = await loadEmployees(tx, { id });
    if (!emp) throw notFound('Employee');
    await tx.exec('DELETE FROM availability WHERE tenant_id = :t AND employee_id = $1', [id]);
    for (const w of list) await tx.exec('INSERT INTO availability (tenant_id, employee_id, day_of_week, start_slot, end_slot, kind, effective_from, effective_to) VALUES (:t, $1, $2, $3, $4, $5, $6, $7)', [id, w.dayOfWeek, w.s, w.e, w.kind, w.effectiveFrom ?? null, w.effectiveTo ?? null]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'AVAILABILITY', entityId: id, entityName: emp.name, after: list.map((w) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][w.dayOfWeek]} ${w.startTime}-${w.endTime} ${w.kind}`) });
    return tx.q<any>('SELECT id, day_of_week, start_slot, end_slot, kind, effective_from::text AS effective_from, effective_to::text AS effective_to FROM availability WHERE tenant_id = :t AND employee_id = $1 ORDER BY day_of_week, start_slot', [id]);
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json(out.map(availDto));
});

// ---------------------------------------------------------------- the team-week grid: many people at once

/**
 * People with their recurring weekly availability, a page at a time, for the grid. Windows that apply only between two dates are not part of the recurring week: they are counted
 * (`dated`) so the screen can say a person has some, and left alone by the grid.
 */
workforce.get('/availability/grid', requires('workforce:read'), async (req, res) => {
  const p = me(req);
  const q = parse(z.object({ teamId: uuid.optional(), groupId: uuid.optional(), q: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(100), offset: z.coerce.number().int().min(0).default(0) }), req.query);
  const out = await withTenant(p.tenantId, async (tx) => {
    const lim = await teamLimit(tx, p);
    const rows = await tx.q<any>(
      `SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.employee_number, t.name AS team_name, e.timezone, count(*) OVER ()::int AS total
       FROM employees e LEFT JOIN teams t ON t.id = e.team_id
       WHERE e.tenant_id = :t AND e.status IN ('ACTIVE','ONBOARDING','LEAVE') AND ($1::uuid IS NULL OR e.team_id = $1) AND ($2::uuid IS NULL OR e.eligible_group_ids @> ARRAY[$2::uuid])
         AND ($3::text IS NULL OR concat_ws(' ', e.first_name, e.last_name, e.employee_number) ILIKE '%' || $3 || '%') AND ($4::uuid[] IS NULL OR e.team_id = ANY($4::uuid[]) OR e.id = $5::uuid)
       ORDER BY e.last_name, e.first_name, e.id LIMIT $6 OFFSET $7`, [q.teamId ?? null, q.groupId ?? null, q.q || null, lim ? lim.teamIds : null, lim?.self ?? null, q.limit, q.offset]);
    const ids = rows.map((e) => e.id);
    const wins = ids.length ? await tx.q<any>(
      `SELECT id, employee_id, day_of_week, start_slot, end_slot, kind, effective_from::text AS effective_from, effective_to::text AS effective_to FROM availability WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) ORDER BY day_of_week, start_slot`, [ids]) : [];
    const by = new Map<string, any[]>();
    for (const w of wins) by.set(w.employeeId, [...(by.get(w.employeeId) ?? []), w]);
    return {
      total: rows[0]?.total ?? 0,
      people: rows.map((e) => {
        const mine = by.get(e.id) ?? [];
        return { id: e.id, name: e.name, employeeNumber: e.employeeNumber, teamName: e.teamName ?? null, timezone: e.timezone ?? null, windows: mine.filter((w) => !w.effectiveFrom && !w.effectiveTo).map(availDto), dated: mine.filter((w) => w.effectiveFrom || w.effectiveTo).length };
      }),
    };
  });
  res.json(out);
});

/**
 * Set the recurring weekly availability of many people in one go: for each person the full recurring week replaces what they had (windows with dates are kept as they are). All or
 * nothing, audited per person, and the scheduler's cached view is dropped so the next schedule follows it.
 */
workforce.put('/availability/bulk', requires('workforce:write'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({
    people: z.array(z.object({ employeeId: uuid, windows: z.array(Window.omit({ effectiveFrom: true, effectiveTo: true }).strict()).max(60) })).min(1).max(500),
    reason: z.string().trim().max(300).optional(),
  }), req.body);
  const prepared = b.people.map((x) => ({ id: x.employeeId, list: x.windows.map((w) => ({ ...w, s: slotOf(w.startTime), e: w.endTime === '24:00' ? 96 : slotOf(w.endTime) })) }));
  for (const x of prepared) for (const w of x.list) if (Number.isNaN(w.s) || Number.isNaN(w.e) || w.e <= w.s) throw bad(`Window ${w.startTime}-${w.endTime}: the end must be after the start (HH:MM)`);
  const out = await withTenant(p.tenantId, async (tx) => {
    const lim = await teamLimit(tx, p);
    const ids = [...new Set(prepared.map((x) => x.id))];
    const found = await tx.q<{ id: string; name: string }>(
      `SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE tenant_id = :t AND id = ANY($1::uuid[]) AND ($2::uuid[] IS NULL OR team_id = ANY($2::uuid[]) OR id = $3::uuid)`, [ids, lim ? lim.teamIds : null, lim?.self ?? null]);
    const known = new Map(found.map((e) => [e.id, e.name]));
    const missing = ids.filter((i) => !known.has(i));
    if (missing.length) throw notFound(`${missing.length} of these people`);
    await tx.exec(`DELETE FROM availability WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) AND effective_from IS NULL AND effective_to IS NULL`, [ids]);
    for (const x of prepared) {
      for (const w of x.list) await tx.exec('INSERT INTO availability (tenant_id, employee_id, day_of_week, start_slot, end_slot, kind) VALUES (:t, $1, $2, $3, $4, $5)', [x.id, w.dayOfWeek, w.s, w.e, w.kind]);
      await audit(tx, p, req, { action: 'UPDATE', entityType: 'AVAILABILITY', entityId: x.id, entityName: known.get(x.id) as string, reason: b.reason, after: x.list.map((w) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][w.dayOfWeek]} ${w.startTime}-${w.endTime} ${w.kind}`) });
    }
    return { updated: ids.length };
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json(out);
});

// ---------------------------------------------------------------- time off

export const toDto = (t: any) => ({ id: t.id, employeeId: t.employeeId, employeeName: t.employeeName, type: t.type, startDate: t.startDay, endDate: t.endDay, days: t.days, status: t.status, reason: t.reason, decidedBy: t.decidedBy, decidedAt: t.decidedAt, createdAt: t.createdAt, escalatedAt: t.escalatedAt ?? null, decidedLevel: t.decidedLevel ?? null });
export const TO_SQL = `SELECT o.*, o.start_day::text AS start_day, o.end_day::text AS end_day, (o.end_day - o.start_day + 1) AS days, e.first_name || ' ' || e.last_name AS employee_name
                FROM time_off o JOIN employees e ON e.id = o.employee_id WHERE o.tenant_id = :t`;

workforce.get('/time-off', requires('workforce:read'), async (req, res) => {
  const q = parse(z.object({ employeeId: uuid.optional(), status: z.string().optional(), statuses: csv(z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED'])), from: z.string().regex(isoDay).optional(), to: z.string().regex(isoDay).optional() }), req.query);
  const rows = await withTenant(me(req).tenantId, async (tx) => {
    const lim = await teamLimit(tx, me(req));
    return tx.q<any>(
      `${TO_SQL} AND ($1::uuid IS NULL OR o.employee_id = $1) AND ($2::text[] IS NULL OR o.status = ANY($2::text[])) AND ($3::date IS NULL OR o.end_day >= $3) AND ($4::date IS NULL OR o.start_day <= $4)
        AND ($5::uuid[] IS NULL OR e.team_id = ANY($5::uuid[]) OR e.id = $6::uuid) ORDER BY o.start_day DESC LIMIT 500`,
      [q.employeeId ?? null, q.statuses?.length ? q.statuses : q.status ? [q.status] : null, q.from ?? null, q.to ?? null, lim ? lim.teamIds : null, lim?.self ?? null]);
  });
  res.json(rows.map(toDto));
});
/** Today on the person's own group's clock (UTC when they have no group). */
export async function todayFor(tx: Tx, emp: { primaryGroupId?: string | null }): Promise<string> {
  return todayIn(emp.primaryGroupId ? (await loadGroup(tx, emp.primaryGroupId)).timezone : 'UTC');
}

/**
 * An absence that covers days already gone: those days of the published schedule no longer hold a shift for the person (what was removed is written to the audit log, so it can be put back), and
 * the adherence kept for those days no longer counts them as scheduled, so the day is not marked as missed. Returns how many shifts were taken off.
 */
export async function applyPastAbsence(tx: Tx, p: Principal, req: Request | null, who: { id: string; name: string }, from: string | null, to: string | null): Promise<number> {
  if (!from || !to || to < from) return 0;
  const gone = await tx.q<any>(
    `DELETE FROM schedule_shifts s USING schedule_versions v WHERE s.tenant_id = :t AND v.id = s.version_id AND v.status = 'PUBLISHED' AND s.employee_id = $1 AND s.day BETWEEN $2::date AND $3::date
     RETURNING s.day::text AS day, s.start_slot, s.length_slots, s.template_id, s.version_id`, [who.id, from, to]);
  await tx.exec('DELETE FROM adherence_daily WHERE tenant_id = :t AND employee_id = $1 AND day BETWEEN $2::date AND $3::date', [who.id, from, to]);
  if (gone.length) await audit(tx, p, req, { action: 'UPDATE', entityType: 'SCHEDULE', entityId: who.id, entityName: who.name, diffSummary: `Past absence ${from} to ${to}: ${gone.length} shift(s) taken off the published schedule`, before: gone });
  return gone.length;
}

workforce.post('/time-off', requiresAny('workforce:write', 'requests:approve'), async (req, res) => {
  const p = me(req);
  const b = parse(z.object({ employeeId: uuid, type: z.enum(['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER']).default('VACATION'), startDate: z.string().regex(isoDay), endDate: z.string().regex(isoDay), reason: z.string().max(300).optional(), approve: z.boolean().optional() }), req.body);
  if (b.endDate < b.startDate) throw bad('The end date is before the start date');
  const out = await withTenant(p.tenantId, async (tx) => {
    const [emp] = await loadEmployees(tx, { id: b.employeeId });
    if (!emp) throw notFound('Employee');
    await approverLevel(tx, p, b.employeeId, 'workforce:write');            // a supervisor may enter their own team's absences, a manager anyone's
    const past = checkPastLeave({ today: await todayFor(tx, emp), start: b.startDate, end: b.endDate, reason: b.reason });
    if (past.error) throw bad(past.error);
    const approve = !!b.approve || past.isPast;                                 // days that have passed are approved with the same action
    const overlap = await tx.one<any>(`SELECT type, start_day::text AS s, end_day::text AS e FROM time_off WHERE tenant_id = :t AND employee_id = $1 AND status IN ('REQUESTED','APPROVED') AND end_day >= $2::date AND start_day <= $3::date LIMIT 1`, [b.employeeId, b.startDate, b.endDate]);
    if (overlap) throw conflict(`${emp.name} already has ${String(overlap.type).toLowerCase()} time off from ${overlap.s} to ${overlap.e} that overlaps these dates.`);
    const id = (await tx.one<{ id: string }>(
      `INSERT INTO time_off (tenant_id, employee_id, type, start_day, end_day, reason, status, decided_by, decided_at, recorded_after_the_fact) VALUES (:t, $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [b.employeeId, b.type, b.startDate, b.endDate, b.reason ?? '', approve ? 'APPROVED' : 'REQUESTED', approve ? p.name : null, approve ? new Date().toISOString() : null, past.isPast]))!.id;
    const t = (await tx.q<any>(`${TO_SQL} AND o.id = $1`, [id]))[0];
    await audit(tx, p, req, { action: 'CREATE', entityType: 'TIME_OFF', entityId: id, entityName: emp.name, after: toDto(t) });
    if (approve) await reconcileForEmployee(tx, p, req, b.employeeId);   // approved leave takes the person off their generated rotation shifts
    const removed = approve ? await applyPastAbsence(tx, p, req, { id: b.employeeId, name: emp.name }, past.pastFrom, past.pastTo) : 0;
    const hrSync = approve ? await queueAbsence(tx, p, 'CREATE', { id, employeeId: b.employeeId, employeeName: emp.name, type: b.type, startDate: b.startDate, endDate: b.endDate, reason: b.reason }) : null;
    // blackout dates and daily limits do not stop a manager, but they are told
    const v = await ruleVerdict(tx, b.employeeId, emp.primaryGroupId ?? null, b.type, b.startDate, b.endDate);
    return { ...toDto(t), recordedAfterTheFact: past.isPast, pastShiftsRemoved: removed, hrSync: hrSync ? { state: hrSync.state, words: syncWords(hrSync.state) } : null, warnings: [...v.blockers, ...v.reasons] };
  });
  await dropCache(me(req).tenantId, 'sched:*');
  res.status(201).json(out);
});
/**
 * Decide one time-off request: the rules are the same whether a manager does it one at a time or a hundred are approved together. A supervisor may decide their own team's requests,
 * a manager anyone's; approving may not create a double booking; approved leave takes the person off generated rotation shifts, cancelling puts them back.
 */
export async function decideTimeOff(tx: Tx, p: Principal, req: Request | null, id: string, status: 'APPROVED' | 'REJECTED' | 'CANCELLED', reasonText: string | undefined) {
  const b = { status, reason: reasonText };
  const cur = (await tx.q<any>(`${TO_SQL} AND o.id = $1`, [id]))[0];
  if (!cur) throw notFound('Time-off request');
  const level = await approverLevel(tx, p, cur.employeeId, 'workforce:write');      // a supervisor may decide their own team's requests; a manager anyone's
  // a waiting request can be approved, declined or withdrawn; approved leave can only be cancelled; a declined or cancelled one is closed
  if (cur.status !== 'REQUESTED' && !(cur.status === 'APPROVED' && b.status === 'CANCELLED')) throw conflict(`This request is already ${String(cur.status).toLowerCase()}.${cur.status === 'APPROVED' ? ' It can only be cancelled.' : ' Make a new request.'}`);
  if (b.status === 'APPROVED') {   // approving must not create the double booking either
    const clash = await tx.one<any>(`SELECT type, start_day::text AS s, end_day::text AS e FROM time_off WHERE tenant_id = :t AND employee_id = $1 AND id <> $2 AND status = 'APPROVED' AND end_day >= $3::date AND start_day <= $4::date LIMIT 1`, [cur.employeeId, id, cur.startDay, cur.endDay]);
    if (clash) throw conflict(`${cur.employeeName} already has approved ${String(clash.type).toLowerCase()} time off from ${clash.s} to ${clash.e} that overlaps these dates.`);
  }
  await tx.exec('UPDATE time_off SET status = $2, decided_by = $3, decided_at = now(), reason = CASE WHEN $4 <> \'\' THEN $4 ELSE reason END, decided_level = $5 WHERE tenant_id = :t AND id = $1', [id, b.status, p.name, b.reason ?? '', level]);
  const t = (await tx.q<any>(`${TO_SQL} AND o.id = $1`, [id]))[0];
  await audit(tx, p, req, { action: b.status === 'APPROVED' ? 'APPROVE' : b.status === 'REJECTED' ? 'REJECT' : 'UPDATE', entityType: 'TIME_OFF', diffSummary: level === 'SUPERVISOR' ? 'Decided by the team supervisor (first line)' : 'Decided by a manager', entityId: id, entityName: cur.employeeName, reason: b.reason, before: { status: cur.status }, after: { status: b.status } });
  if (b.status !== 'CANCELLED') publish(p.tenantId, ['timeoff', 'decided'], { id, employeeId: cur.employeeId, employee: cur.employeeName, status: b.status, startDate: cur.startDay, endDate: cur.endDay });
  if (b.status !== 'CANCELLED') await notify(tx, await usersOf(tx, [cur.employeeId]), { kind: 'TIME_OFF', title: `Time off ${b.status === 'APPROVED' ? 'approved' : 'declined'}`, body: `${cur.startDay} to ${cur.endDay}${b.reason ? `: ${b.reason}` : ''}`, data: { screen: 'time-off', id } });
  await reconcileForEmployee(tx, p, req, cur.employeeId);   // approving takes the person off their rotation shifts; cancelling puts them back
  const who = { id: cur.employeeId as string, name: cur.employeeName as string };
  const abs = { id, employeeId: who.id, employeeName: who.name, type: cur.type as string, startDate: cur.startDay as string, endDate: cur.endDay as string, reason: b.reason };
  if (b.status === 'APPROVED' && cur.status !== 'APPROVED') {
    const [emp] = await loadEmployees(tx, { id: who.id });
    const past = checkPastLeave({ today: await todayFor(tx, emp ?? {}), start: cur.startDay, end: cur.endDay, reason: 'approved' });
    await applyPastAbsence(tx, p, req, who, past.pastFrom, past.pastTo);       // an approved request that holds days already gone updates the past schedule
    await queueAbsence(tx, p, 'CREATE', abs);
  }
  if (b.status === 'CANCELLED' && cur.status === 'APPROVED') await queueAbsence(tx, p, 'CANCEL', abs);
  return toDto(t);
}

/**
 * Change the activity of an approved absence (vacation to sick, for example) without changing its dates or status. The old activity's balance is credited and the new one debited (balances are
 * worked out from the requests themselves, and may go negative); a reason is required and kept with the change; the HR system is told the old and new leave codes; the person is told the old and
 * new activities, not the reason.
 */
workforce.post('/time-off/:id/change-type', requiresAny('workforce:write', 'requests:approve'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ type: z.enum(['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER']), reason: z.string().trim().min(3, 'is required: say why the activity is being changed').max(300) }), req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const cur = (await tx.q<any>(`${TO_SQL} AND o.id = $1`, [id]))[0];
    if (!cur) throw notFound('Time-off request');
    await approverLevel(tx, p, cur.employeeId, 'workforce:write');
    if (cur.status !== 'APPROVED') throw conflict('Only an approved absence can have its activity changed. Approve it first, or make a new request.');
    if (cur.type === b.type) throw bad('That is already the activity of this absence.');
    await tx.exec('UPDATE time_off SET type = $2 WHERE tenant_id = :t AND id = $1', [id, b.type]);
    const abs = { id, employeeId: cur.employeeId as string, employeeName: cur.employeeName as string, type: b.type as string, startDate: cur.startDay as string, endDate: cur.endDay as string, reason: b.reason };
    const hr = await queueAbsence(tx, p, 'CHANGE', abs, cur.type);
    const change = await tx.one<{ id: string }>('INSERT INTO time_off_changes (tenant_id, time_off_id, old_type, new_type, reason, actor, hr_outbox_id) VALUES (:t, $1, $2, $3, $4, $5, $6) RETURNING id', [id, cur.type, b.type, b.reason, p.name, hr?.id ?? null]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'TIME_OFF', entityId: id, entityName: cur.employeeName, reason: b.reason, before: { type: cur.type }, after: { type: b.type }, diffSummary: `Activity changed from ${TIME_OFF_LABEL[cur.type] ?? cur.type} to ${TIME_OFF_LABEL[b.type] ?? b.type}` });
    await notify(tx, await usersOf(tx, [cur.employeeId]), { kind: 'TIME_OFF', title: 'Your absence was changed', body: `${cur.startDay} to ${cur.endDay}: from ${TIME_OFF_LABEL[cur.type] ?? cur.type} to ${TIME_OFF_LABEL[b.type] ?? b.type}`, data: { screen: 'time-off', id } });
    const t = (await tx.q<any>(`${TO_SQL} AND o.id = $1`, [id]))[0];
    return { ...toDto(t), changeId: change!.id, hrSync: hr ? { state: hr.state, words: syncWords(hr.state) } : { state: null, words: syncWords(null) } };
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json(out);
});

/** Each change of the activity of an absence: old and new activity, reason, who, when, and whether the HR system has it. */
workforce.get('/time-off/:id/changes', requires('workforce:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const rows = await withTenant(p.tenantId, async (tx) => {
    const own = await tx.one<any>('SELECT 1 AS x FROM time_off WHERE tenant_id = :t AND id = $1', [id]);
    if (!own) throw notFound('Time-off request');
    return tx.q<any>('SELECT id, old_type, new_type, reason, actor, at, hr_outbox_id FROM time_off_changes WHERE tenant_id = :t AND time_off_id = $1 ORDER BY at', [id]);
  });
  const { raw } = await import('../db.ts');
  const ids = rows.map((r) => r.hrOutboxId).filter(Boolean);
  const ob = ids.length ? await raw<any>('SELECT id, state FROM hr_outbox WHERE org_id = $1 AND id = ANY($2::uuid[])', [p.tenantId, ids]) : [];
  const state = new Map(ob.map((o: any) => [o.id as string, o.state as string]));
  res.json(rows.map((r) => ({ id: r.id, oldType: r.oldType, newType: r.newType, oldLabel: TIME_OFF_LABEL[r.oldType] ?? r.oldType, newLabel: TIME_OFF_LABEL[r.newType] ?? r.newType, reason: r.reason, actor: r.actor, at: r.at,
    hrSync: syncWords(r.hrOutboxId ? ((state.get(r.hrOutboxId) as any) ?? null) : null) })));
});

workforce.post('/time-off/:id/decide', requiresAny('workforce:write', 'requests:approve'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ status: z.enum(['APPROVED', 'REJECTED', 'CANCELLED']), reason: z.string().max(300).optional() }), req.body);
  if (b.status === 'REJECTED' && (b.reason ?? '').trim().length < 3) throw bad('Give a reason when rejecting a request');
  const out = await withTenant(p.tenantId, (tx) => decideTimeOff(tx, p, req, id, b.status, b.reason));
  await dropCache(p.tenantId, 'sched:*');
  res.json(out);
});

// ---------------------------------------------------------------- fixing thin coverage of a skill a group requires

/** Active people for a group's skill, in the two ways a planner can fix a shortfall. */
async function skillFixFor(tx: Tx, skillId: string, groupId: string) {
  const need = await tx.one<any>(
    `SELECT s.name AS skill_name, g.name AS group_name, gs.min_proficiency FROM group_skills gs JOIN skills s ON s.id = gs.skill_id JOIN wfm_groups g ON g.id = gs.wfm_group_id
     WHERE gs.tenant_id = :t AND gs.skill_id = $1 AND gs.wfm_group_id = $2`, [skillId, groupId]);
  if (!need) throw bad('That WFM group does not require this skill');
  // people who have the skill at the level asked for but cannot be scheduled in the group: they only need adding to it
  const outside = await tx.q<any>(
    `SELECT e.id, e.first_name || ' ' || e.last_name AS name, es.proficiency AS level, hg.name AS home_group, count(*) OVER ()::int AS total
     FROM employee_skills es JOIN employees e ON e.id = es.employee_id LEFT JOIN wfm_groups hg ON hg.id = e.primary_group_id
     WHERE es.skill_id = $1 AND e.tenant_id = :t AND e.status = 'ACTIVE' AND es.proficiency >= $3 AND NOT (e.eligible_group_ids @> ARRAY[$2::uuid])
     ORDER BY es.proficiency DESC, e.last_name, e.first_name LIMIT 200`, [skillId, groupId, need.minProficiency]);
  // people already in the group who lack the skill, or have it below the level asked for: they need the skill (or a higher level)
  const inGroup = await tx.q<any>(
    `SELECT e.id, e.first_name || ' ' || e.last_name AS name, es.proficiency AS level, count(*) OVER ()::int AS total
     FROM employees e LEFT JOIN employee_skills es ON es.employee_id = e.id AND es.skill_id = $1
     WHERE e.tenant_id = :t AND e.status = 'ACTIVE' AND e.eligible_group_ids @> ARRAY[$2::uuid] AND (es.proficiency IS NULL OR es.proficiency < $3)
     ORDER BY e.last_name, e.first_name LIMIT 200`, [skillId, groupId, need.minProficiency]);
  return {
    skill: { id: skillId, name: need.skillName }, group: { id: groupId, name: need.groupName, minProficiency: need.minProficiency },
    addToGroup: { total: outside[0]?.total ?? 0, people: outside.map((x) => ({ id: x.id, name: x.name, level: x.level, homeGroup: x.homeGroup })) },
    giveSkill: { total: inGroup[0]?.total ?? 0, people: inGroup.map((x) => ({ id: x.id, name: x.name, level: x.level ?? null })) },
  };
}

workforce.get('/skills/:id/fix', requires('workforce:read'), async (req, res) => {
  const id = parse(uuid, req.params.id), q = parse(z.object({ groupId: uuid }), req.query);
  res.json(await withTenant(me(req).tenantId, (tx) => skillFixFor(tx, id, q.groupId)));
});

/** Make people who already have the skill at the level a group asks for eligible for that group. Only people who really qualify are changed, whatever ids are sent. */
workforce.post('/skills/:id/add-to-group', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const b = parse(z.object({ groupId: uuid, employeeIds: z.array(uuid).min(1).max(500), reason: z.string().trim().min(3, 'is required').max(300) }), req.body);
  const out = await withTenant(p.tenantId, async (tx) => {
    const need = await tx.one<any>(
      `SELECT s.name AS skill_name, g.name AS group_name, gs.min_proficiency FROM group_skills gs JOIN skills s ON s.id = gs.skill_id JOIN wfm_groups g ON g.id = gs.wfm_group_id
       WHERE gs.tenant_id = :t AND gs.skill_id = $1 AND gs.wfm_group_id = $2`, [id, b.groupId]);
    if (!need) throw bad('That WFM group does not require this skill');
    const rows = await tx.q<{ id: string }>(
      `UPDATE employees e SET eligible_group_ids = array_append(e.eligible_group_ids, $2::uuid), updated_at = now(), version = version + 1
       FROM employee_skills es WHERE e.tenant_id = :t AND e.id = ANY($3::uuid[]) AND es.employee_id = e.id AND es.skill_id = $1 AND es.proficiency >= $4
         AND e.status = 'ACTIVE' AND NOT (e.eligible_group_ids @> ARRAY[$2::uuid]) RETURNING e.id`, [id, b.groupId, b.employeeIds, need.minProficiency]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'SKILL', entityId: id, entityName: `${need.skillName} for ${need.groupName}`, reason: b.reason, diffSummary: `${rows.length} people who have ${need.skillName} (level ${need.minProficiency} or higher) can now be scheduled in ${need.groupName}` });
    return { updated: rows.length, skipped: b.employeeIds.length - rows.length };
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json(out);
});
