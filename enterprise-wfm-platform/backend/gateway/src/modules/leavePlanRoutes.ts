/**
 * Leave planning and vacation bidding (the maths is in leavePlan.ts).
 *   Planners   GET/PUT /leave-plan/rules, GET /leave-plan/weeks?groupId&year, GET/POST /leave-plan/rounds, POST /leave-plan/rounds/:id/(open|close|award), GET /leave-plan/rounds/:id
 *   People     GET /me/leave-bids, PUT /me/leave-bids/:roundId/picks
 * Awarding a round turns each granted choice into approved vacation (one request per week), tells each person what they got and what they did not and why, and cannot be done twice.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '../db.ts';
import { me, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, conflict, notFound, parse } from '../http.ts';
import { dropCache } from '../infra.ts';
import { notify, usersOf } from '../notify.ts';
import { capacityFor, erlangFactor, loadGroup, todayIn, versionRecords } from './forecast/service.ts';
import { addDaysIso, awardBids, leaveWeeks, turnOrder, weekOf, weekStarts, type AllowanceRules } from './leavePlan.ts';
import { whoAmI } from './selfService.ts';
import { queueAbsence } from './hrSync.ts';

export const leavePlan = Router();
export const leaveBidsSelf = Router();
const uuid = z.string().uuid();

async function rulesFor(tx: Tx, groupId: string) {
  const r = await tx.one<any>('SELECT margin_pct, max_off_pct FROM leave_plan_rules WHERE tenant_id = :t AND wfm_group_id = $1', [groupId]);
  return { marginPct: r?.marginPct ?? 10, maxOffPct: r?.maxOffPct ?? 12 };
}

/** The week's need in full-time people from the group's published long-term forecast (or the short-term one where it reaches), by the first day of each week. Null for a week the forecasts do not cover. */
async function weeklyNeed(tenantId: string, groupId: string, weeks: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>(weeks.map((w) => [w, null]));
  const { versions, group } = await withTenant(tenantId, async (tx) => ({
    group: await loadGroup(tx, groupId),
    versions: await tx.q<any>(`SELECT * FROM forecast_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND status = 'PUBLISHED' ORDER BY (kind = 'LONG') DESC, seq DESC`, [groupId]),
  }));
  if (!versions.length) return out;
  const factor = await erlangFactor(tenantId, group);
  for (const v of versions) {
    const { daily } = await versionRecords(tenantId, v);
    const cap = capacityFor(group, daily, factor);
    const hours = new Map<string, number>(), days = new Map<string, number>();
    for (const d of cap) { const w = weekOf(d.day, 0); hours.set(w, (hours.get(w) ?? 0) + d.agentHours); days.set(w, (days.get(w) ?? 0) + 1); }
    for (const w of weeks) if (out.get(w) === null && (days.get(w) ?? 0) >= 7) out.set(w, hours.get(w)! / group.fteHoursWeek);
  }
  return out;
}

/** People on leave per week: distinct people with vacation (requested or approved) touching the week. */
async function bookedByWeek(tx: Tx, groupId: string, weeks: string[]): Promise<Map<string, number>> {
  const real = await tx.q<{ week: string; n: number }>(
    `SELECT w::text AS week, count(DISTINCT t.employee_id)::int AS n FROM unnest($2::date[]) AS w
       JOIN time_off t ON t.tenant_id = :t AND t.type = 'VACATION' AND t.status IN ('REQUESTED','APPROVED') AND t.start_day <= w + 6 AND t.end_day >= w
       JOIN employees e ON e.id = t.employee_id AND e.primary_group_id = $1 GROUP BY w`, [groupId, weeks]);
  return new Map(real.map((r) => [r.week, r.n]));
}

async function team(tx: Tx, groupId: string, fteHoursWeek: number) {
  const r = await tx.one<{ people: number; hours: number }>(`SELECT count(*)::int AS people, coalesce(sum(weekly_contract_hours), 0)::float8 AS hours FROM employees WHERE tenant_id = :t AND primary_group_id = $1 AND status = 'ACTIVE'`, [groupId]);
  return { people: r?.people ?? 0, peopleFte: (r?.hours ?? 0) / fteHoursWeek };
}

// ---------------------------------------------------------------- rules and the year's weeks

leavePlan.get('/rules', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(z.object({ groupId: uuid }), req.query);
  res.json(await withTenant(p.tenantId, (tx) => rulesFor(tx, b.groupId)));
});

leavePlan.put('/rules', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(z.object({ groupId: uuid, marginPct: z.number().int().min(0).max(100), maxOffPct: z.number().int().min(0).max(100) }), req.body);
  await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId);
    await tx.exec('INSERT INTO leave_plan_rules (tenant_id, wfm_group_id, margin_pct, max_off_pct) VALUES (:t, $1, $2, $3) ON CONFLICT (wfm_group_id) DO UPDATE SET margin_pct = $2, max_off_pct = $3', [b.groupId, b.marginPct, b.maxOffPct]);
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'LEAVE_PLAN_RULES', entityId: b.groupId, entityName: g.name, after: b });
  });
  res.json({ ok: true });
});

export async function yearWeeks(tenantId: string, groupId: string, year: number) {
  const starts = weekStarts(year, 0);
  const need = await weeklyNeed(tenantId, groupId, starts);
  return withTenant(tenantId, async (tx) => {
    const g = await loadGroup(tx, groupId), rules = await rulesFor(tx, groupId), t = await team(tx, groupId, g.fteHoursWeek);
    const booked = await bookedByWeek(tx, groupId, starts);
    const ar: AllowanceRules = { peopleFte: t.peopleFte, people: t.people, marginPct: rules.marginPct, maxOffPct: rules.maxOffPct };
    return { rules, people: t.people, peopleFte: Math.round(t.peopleFte * 10) / 10, weeks: leaveWeeks(starts.map((w) => ({ week: w, needFte: need.get(w) ?? null, bookedPeople: booked.get(w) ?? 0 })), ar), ar, today: todayIn(g.timezone) };
  });
}

leavePlan.get('/weeks', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(z.object({ groupId: uuid, year: z.coerce.number().int().min(2000).max(2100) }), req.query);
  const { ar: _ar, ...out } = await yearWeeks(p.tenantId, b.groupId, b.year);
  res.json({ ...out, note: 'People who can be off in a week = people we have, less the forecast need plus the margin, never more than the share allowed. A week the forecast does not cover uses only the share.' });
});

// ---------------------------------------------------------------- rounds

const roundDto = (r: any, picks?: number) => ({ id: r.id, groupId: r.wfmGroupId, year: r.year, name: r.name, status: r.status, orderBy: r.orderBy, maxWeeks: r.maxWeeks, closesOn: r.closesOn, awardedAt: r.awardedAt, ...(picks !== undefined ? { people: picks } : {}) });

leavePlan.get('/rounds', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(z.object({ groupId: uuid }), req.query);
  res.json(await withTenant(p.tenantId, async (tx) => (await tx.q<any>(
    `SELECT r.*, r.closes_on::text AS closes_on, (SELECT count(DISTINCT employee_id)::int FROM leave_bid_picks k WHERE k.round_id = r.id) AS people FROM leave_bid_rounds r WHERE r.tenant_id = :t AND r.wfm_group_id = $1 ORDER BY r.year DESC, r.created_at DESC`, [b.groupId])).map((r) => roundDto(r, r.people))));
});

leavePlan.post('/rounds', requires('workforce:write'), async (req, res) => {
  const p = me(req), b = parse(z.object({ groupId: uuid, year: z.number().int().min(2000).max(2100), name: z.string().trim().min(1).max(80), orderBy: z.enum(['SENIORITY', 'LOTTERY']).default('SENIORITY'), maxWeeks: z.number().int().min(1).max(20).default(4), closesOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }), req.body);
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    const g = await loadGroup(tx, b.groupId);
    const r = await tx.one<any>(`INSERT INTO leave_bid_rounds (tenant_id, wfm_group_id, year, name, order_by, seed, max_weeks, closes_on, created_by) VALUES (:t, $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *, closes_on::text AS closes_on`,
      [b.groupId, b.year, b.name, b.orderBy, Math.floor(Math.random() * 2 ** 31), b.maxWeeks, b.closesOn ?? null, p.name]);
    await audit(tx, p, req, { action: 'CREATE', entityType: 'LEAVE_BID_ROUND', entityId: r!.id, entityName: `${g.name}: ${b.name}`, after: b });
    return roundDto(r);
  }));
});

const setStatus = (from: string[], to: 'OPEN' | 'CLOSED') => async (req: any, res: any) => {
  const p = me(req), id = parse(uuid, req.params.id);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const r = await tx.one<any>('SELECT * FROM leave_bid_rounds WHERE tenant_id = :t AND id = $1', [id]);
    if (!r) throw notFound('Bidding round');
    if (!from.includes(r.status)) throw conflict(`A round that is ${String(r.status).toLowerCase()} cannot be made ${to.toLowerCase()}.`);
    await tx.exec('UPDATE leave_bid_rounds SET status = $2 WHERE tenant_id = :t AND id = $1', [id, to]);
    if (to === 'OPEN') {
      const everyone = await tx.q<{ id: string }>(`SELECT id FROM employees WHERE tenant_id = :t AND primary_group_id = $1 AND status = 'ACTIVE'`, [r.wfmGroupId]);
      await notify(tx, await usersOf(tx, everyone.map((e) => e.id)), { kind: 'INFO', title: `Vacation bidding is open: ${r.name}`, body: `Choose up to ${r.maxWeeks} weeks and rank your choices.${r.closesOn ? ` Closes ${r.closesOn}.` : ''}`, data: { screen: 'leave-bids', id } });
    }
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'LEAVE_BID_ROUND', entityId: id, entityName: r.name, diffSummary: `Round ${to.toLowerCase()}` });
    return { id, status: to };
  }));
};
leavePlan.post('/rounds/:id/open', requires('workforce:write'), setStatus(['DRAFT', 'CLOSED'], 'OPEN'));
leavePlan.post('/rounds/:id/close', requires('workforce:write'), setStatus(['OPEN'], 'CLOSED'));

leavePlan.get('/rounds/:id', requires('workforce:read'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const r = await tx.one<any>('SELECT *, closes_on::text AS closes_on FROM leave_bid_rounds WHERE tenant_id = :t AND id = $1', [id]);
    if (!r) throw notFound('Bidding round');
    const picks = await tx.q<any>(`SELECT k.employee_id, e.first_name || ' ' || e.last_name AS name, k.rank, k.weeks, k.result, k.why FROM leave_bid_picks k JOIN employees e ON e.id = k.employee_id WHERE k.tenant_id = :t AND k.round_id = $1 ORDER BY e.last_name, e.first_name, k.rank`, [id]);
    return { round: roundDto(r), picks };
  }));
});

/** Award a closed round: people take turns, each ranked choice is granted if its weeks still have room; the grants become approved vacation and everyone is told. Done once. */
leavePlan.post('/rounds/:id/award', requires('workforce:write'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  const r0 = await withTenant(p.tenantId, (tx) => tx.one<any>('SELECT * FROM leave_bid_rounds WHERE tenant_id = :t AND id = $1', [id]));
  if (!r0) throw notFound('Bidding round');
  if (r0.status === 'AWARDED') throw conflict('This round has already been awarded.');
  if (r0.status !== 'CLOSED') throw conflict('Close the round before awarding it, so nobody changes their choices part-way.');
  const plan = await yearWeeks(p.tenantId, r0.wfmGroupId, r0.year);
  const out = await withTenant(p.tenantId, async (tx) => {
    const picks = await tx.q<any>('SELECT employee_id, rank, weeks FROM leave_bid_picks WHERE tenant_id = :t AND round_id = $1', [id]);
    const ids = [...new Set(picks.map((k) => k.employeeId as string))];
    const people = ids.length ? await tx.q<any>(`SELECT id, hire_date::text AS hire, first_name || ' ' || last_name AS name, employee_number FROM employees WHERE tenant_id = :t AND id = ANY($1::uuid[]) AND status = 'ACTIVE'`, [ids]) : [];
    const order = turnOrder(people.map((e) => ({ id: e.id, hire: e.hire, name: e.name })), r0.orderBy, r0.seed);
    const had: Record<string, string[]> = {};
    const mine = ids.length ? await tx.q<any>(`SELECT employee_id, start_day::text AS s, end_day::text AS e FROM time_off WHERE tenant_id = :t AND employee_id = ANY($1::uuid[]) AND status IN ('REQUESTED','APPROVED') AND type = 'VACATION'`, [ids]) : [];
    for (const m of mine) for (const w of plan.weeks) if (m.s <= addDaysIso(w.week, 6) && m.e >= w.week) (had[m.employeeId] ??= []).push(w.week);
    const allowed: Record<string, number> = {}, booked: Record<string, number> = {};
    for (const w of plan.weeks) { allowed[w.week] = w.allowedOff; booked[w.week] = w.booked; }
    const result = awardBids({ order, picks: picks.map((k) => ({ employeeId: k.employeeId, rank: k.rank, weeks: k.weeks })), allowed, alreadyBooked: booked, maxWeeksPerPerson: r0.maxWeeks, alreadyHad: had });
    const nameOf = new Map(people.map((e) => [e.id as string, e.name as string]));
    for (const a of result.awards) {
      await tx.exec(`UPDATE leave_bid_picks SET result = 'AWARDED', why = NULL WHERE tenant_id = :t AND round_id = $1 AND employee_id = $2 AND rank = $3`, [id, a.employeeId, a.rank]);
      for (const wk of a.weeks) {
        const t = await tx.one<{ id: string }>(`INSERT INTO time_off (tenant_id, employee_id, type, start_day, end_day, reason, status, decided_by, decided_at, source) VALUES (:t, $1, 'VACATION', $2, $3, $4, 'APPROVED', $5, now(), 'BID') RETURNING id`,
          [a.employeeId, wk, addDaysIso(wk, 6), `Vacation bidding: ${r0.name}`, `Vacation bidding (${r0.name})`]);
        await queueAbsence(tx, p, 'CREATE', { id: t!.id, employeeId: a.employeeId, employeeName: nameOf.get(a.employeeId) ?? '', type: 'VACATION', startDate: wk, endDate: addDaysIso(wk, 6) });
      }
    }
    for (const d of result.denials) await tx.exec(`UPDATE leave_bid_picks SET result = 'DENIED', why = $4 WHERE tenant_id = :t AND round_id = $1 AND employee_id = $2 AND rank = $3`, [id, d.employeeId, d.rank, d.why]);
    await tx.exec(`UPDATE leave_bid_rounds SET status = 'AWARDED', awarded_at = now() WHERE tenant_id = :t AND id = $1`, [id]);
    for (const pid of ids) {
      const got = result.awards.filter((a) => a.employeeId === pid).flatMap((a) => a.weeks), lost = result.denials.filter((d) => d.employeeId === pid).length;
      await notify(tx, await usersOf(tx, [pid]), { kind: 'INFO', title: `Vacation bidding result: ${r0.name}`, body: got.length ? `You got ${got.length} week${got.length === 1 ? '' : 's'}: ${got.join(', ')}.${lost ? ` ${lost} of your choices could not be given.` : ''}` : 'None of your choices could be given. Open the round to see why.', data: { screen: 'leave-bids', id } });
    }
    await audit(tx, p, req, { action: 'APPROVE', entityType: 'LEAVE_BID_ROUND', entityId: id, entityName: r0.name, diffSummary: `Awarded ${result.awards.length} choices to ${new Set(result.awards.map((a) => a.employeeId)).size} people; ${result.denials.length} could not be given` });
    return { awarded: result.awards.length, people: new Set(result.awards.map((a) => a.employeeId)).size, denied: result.denials.length };
  });
  await dropCache(p.tenantId, 'sched:*');
  res.json(out);
});

// ---------------------------------------------------------------- people

leaveBidsSelf.get('/', requires('self:use'), async (req, res) => {
  const p = me(req);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const w = await whoAmI(tx, p);
    const groupId = w.emp.primaryGroupId;
    if (!groupId) return { rounds: [] };
    const rounds = await tx.q<any>(`SELECT *, closes_on::text AS closes_on FROM leave_bid_rounds WHERE tenant_id = :t AND wfm_group_id = $1 AND status IN ('OPEN','CLOSED','AWARDED') ORDER BY year DESC, created_at DESC LIMIT 6`, [groupId]);
    const out = [];
    for (const r of rounds) {
      const picks = await tx.q<any>('SELECT rank, weeks, result, why FROM leave_bid_picks WHERE tenant_id = :t AND round_id = $1 AND employee_id = $2 ORDER BY rank', [r.id, w.employeeId]);
      out.push({ ...roundDto(r), picks, weeks: r.status === 'OPEN' ? weekStarts(r.year, 0).filter((x) => x >= w.today) : [] });
    }
    return { rounds: out };
  }));
});

leaveBidsSelf.put('/:roundId/picks', requires('self:use'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.roundId);
  const b = parse(z.object({ picks: z.array(z.object({ rank: z.number().int().min(1).max(30), weeks: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(8) })).max(30) }), req.body);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const w = await whoAmI(tx, p);
    const r = await tx.one<any>('SELECT * FROM leave_bid_rounds WHERE tenant_id = :t AND id = $1 AND wfm_group_id = $2', [id, w.emp.primaryGroupId]);
    if (!r) throw notFound('Bidding round');
    if (r.status !== 'OPEN') throw conflict('This round is not open.');
    const valid = new Set(weekStarts(r.year, 0).filter((x) => x >= w.today));
    const ranks = new Set<number>();
    for (const k of b.picks) {
      if (ranks.has(k.rank)) throw bad(`Choice ${k.rank} appears twice.`);
      ranks.add(k.rank);
      const bad1 = k.weeks.find((x) => !valid.has(x));
      if (bad1) throw bad(`${bad1} is not a week you can bid for in ${r.year} (weeks start on a Monday and must not have passed).`);
    }
    await tx.exec('DELETE FROM leave_bid_picks WHERE tenant_id = :t AND round_id = $1 AND employee_id = $2', [id, w.employeeId]);
    for (const k of b.picks) await tx.exec('INSERT INTO leave_bid_picks (tenant_id, round_id, employee_id, rank, weeks) VALUES (:t, $1, $2, $3, $4)', [id, w.employeeId, k.rank, [...new Set(k.weeks)].sort()]);
    return { saved: b.picks.length };
  }));
});

