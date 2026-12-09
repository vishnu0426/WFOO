/**
 * The planner assistant: POST /assistant/ask { groupId, question, previous? }. It reads the question (assistantCore.ts), works the answer out from the group's own data with the same functions the screens use,
 * and replies with a sentence, the rows behind it, and where to go to act on it. It says what it understood, so a wrong reading is easy to spot.
 * `previous` is what the last answer was about ({ intent, when }, as returned), so "and next week?" can be understood; nothing about the conversation is kept here. No outside service is called.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.ts';
import { me, requires } from '../auth.ts';
import { parse } from '../http.ts';
import { healthOf } from './allocationRoutes.ts';
import { absenceDays } from './capacityPlanRoutes.ts';
import { absenceProfile, attritionCurve } from './capacityPlan.ts';
import { BY_DATE, readFollowUp, shortByDay, slotTime, SUGGESTIONS, type Intent, type Previous, type When } from './assistantCore.ts';
import { headlineFor } from './forecast/routes.ts';
import { loadGroup, todayIn } from './forecast/service.ts';
import { yearWeeks } from './leavePlanRoutes.ts';
import { liveStats } from './scheduleRoutes.ts';
import { headcount, offPhones } from './scheduleQuality.ts';
import { weekOf } from './leavePlan.ts';

export const assistant = Router();
type Link = { label: string; module: string; sub: string };
interface Answer { intent: Intent; /** the time the question was about, when it named one */ when: When | null; understood: string; answer: string; rows?: { label: string; value: string }[]; links: Link[]; suggestions?: string[] }

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const span = (w: When) => (w.from === w.to ? w.from : `${w.from} to ${w.to}`);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const INTENTS = ['WHO_OFF', 'NEED', 'SHORT_DAYS', 'ACCURACY', 'ALLOCATION', 'LEAVE_ROOM', 'ATTRITION', 'ABSENCE', 'EXPLAIN', 'HELP'] as const;
const Ask = z.object({
  groupId: z.string().uuid(), question: z.string().trim().min(1).max(300),
  previous: z.object({ intent: z.enum(INTENTS), when: z.object({ from: day, to: day, label: z.string().max(60) }).refine((w) => w.from <= w.to && Date.parse(w.to) - Date.parse(w.from) <= 366 * 86_400_000).nullable() }).nullish(),
});

assistant.post('/ask', requires('workforce:read'), async (req, res) => {
  const p = me(req), b = parse(Ask, req.body);
  const group = await withTenant(p.tenantId, (tx) => loadGroup(tx, b.groupId));
  const today = todayIn(group.timezone);
  const read = readFollowUp(b.question, today, 0, b.previous as Previous | null | undefined);
  const understood = `${{ WHO_OFF: 'Who is off', NEED: 'People needed', SHORT_DAYS: 'Where the schedule is short', ACCURACY: 'Forecast accuracy', ALLOCATION: 'Allocation of people', LEAVE_ROOM: 'Room for leave', ATTRITION: 'Attrition', ABSENCE: 'Unplanned absence', EXPLAIN: 'How staffing is worked out', HELP: 'Not sure' }[read.intent]}${read.when ? `, ${read.when.label}` : ''} (${group.name})`;
  const base = { intent: read.intent, when: read.when, understood, links: [] as Link[] };
  const done = (a: Partial<Answer> & { answer: string }): Answer => ({ ...base, ...a });

  // "and next week?" after a figure that is not worked out by date: say so rather than repeat the same number as if it were for next week
  if (read.followUp && !BY_DATE.has(read.intent)) return res.json(done({ answer: 'That figure is not broken down by date, so I cannot give it for another time. Ask about who is off, people needed, short days or room for leave to compare times.', suggestions: SUGGESTIONS.slice(0, 3) }));

  switch (read.intent) {
    case 'WHO_OFF': {
      const w = read.when ?? { from: today, to: today, label: 'today' };
      const rows = await withTenant(p.tenantId, (tx) => tx.q<any>(
        `SELECT e.first_name || ' ' || e.last_name AS name, t.type, t.start_day::text AS s, t.end_day::text AS e FROM time_off t JOIN employees e ON e.id = t.employee_id
          WHERE t.tenant_id = :t AND t.status = 'APPROVED' AND (e.primary_group_id = $1 OR e.eligible_group_ids @> ARRAY[$1::uuid]) AND t.start_day <= $3::date AND t.end_day >= $2::date ORDER BY t.start_day, e.last_name LIMIT 60`, [b.groupId, w.from, w.to]));
      return res.json(done({
        answer: rows.length ? `${plural(rows.length, 'person is', 'people are')} off ${w.label === span(w) ? `on ${span(w)}` : w.label} (approved leave).` : `Nobody has approved leave ${w.label === span(w) ? `on ${span(w)}` : w.label}.`,
        rows: rows.map((r) => ({ label: r.name, value: `${String(r.type).toLowerCase()}, ${r.s === r.e ? r.s : `${r.s} to ${r.e}`}` })), links: [{ label: 'Open Time Off', module: 'workforce', sub: 'time-off' }],
      }));
    }
    case 'NEED': {
      const w = read.when ?? { from: today, to: addDays(today, 27), label: 'the next four weeks' };
      const years = [...new Set([Number(w.from.slice(0, 4)), Number(w.to.slice(0, 4))])];
      const weeks = (await Promise.all(years.map((y) => yearWeeks(p.tenantId, b.groupId, y)))).flatMap((y) => y.weeks.map((x) => ({ ...x, peopleFte: y.peopleFte })))
        .filter((x) => x.week >= weekOf(w.from, 0) && x.week <= w.to);
      const known = weeks.filter((x) => x.needFte !== null);
      if (!known.length) return res.json(done({ answer: `There is no published forecast for ${w.label}, so I cannot say how many people are needed. Publish one under Forecasting first.`, links: [{ label: 'Open Forecasts', module: 'forecasting', sub: 'forecasts' }] }));
      const peak = known.reduce((a, c) => (c.needFte! > a.needFte! ? c : a));
      const have = known[0].peopleFte;
      return res.json(done({
        answer: `For ${w.label} you need between ${f1(Math.min(...known.map((x) => x.needFte!)))} and ${f1(peak.needFte!)} full-time people a week (busiest: the week of ${peak.week}). You have ${f1(have)} full-time people${peak.needFte! > have ? `, so ${f1(peak.needFte! - have)} short in the busiest week` : ', enough for the busiest week'}.`,
        rows: known.map((x) => ({ label: `Week of ${x.week}`, value: `${f1(x.needFte!)} needed, ${f1(have)} have${x.needFte! > have ? ` (short ${f1(x.needFte! - have)})` : ''}` })), links: [{ label: 'Open Staffing', module: 'forecasting', sub: 'capacity' }],
      }));
    }
    case 'SHORT_DAYS': {
      const w = read.when ?? { from: today, to: addDays(today, 13), label: 'the next 14 days' };
      const v = await withTenant(p.tenantId, (tx) => tx.one<any>(`SELECT * FROM schedule_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND status = 'PUBLISHED' AND period_end >= $2::date AND period_start <= $3::date ORDER BY period_start DESC LIMIT 1`, [b.groupId, w.from, w.to]));
      if (!v) return res.json(done({ answer: `There is no published schedule for ${w.label} to check. Generate and publish one first.`, links: [{ label: 'Open Generate Schedule', module: 'scheduling', sub: 'generate-schedule' }] }));
      const live = await liveStats(p.tenantId, v);
      const phones = headcount(live.days, live.shifts as any).map((n, i) => n - offPhones(live.days, live.shifts as any)[i]);
      const rows = shortByDay(live.days, live.required, phones).filter((d) => d.day >= w.from && d.day <= w.to && d.shortSlots > 0).sort((a, c) => c.shortSlots - a.shortSlots);
      return res.json(done({
        answer: rows.length ? `${plural(rows.length, 'day is', 'days are')} short in ${v.name} for ${w.label}. Worst: ${rows[0].day}, ${rows[0].worstShort} short at ${slotTime(rows[0].worstSlot ?? 0)} (covered ${rows[0].coveragePct}%).` : `No day is short in ${v.name} for ${w.label}: every interval has the people it needs (after meals and breaks).`,
        rows: rows.slice(0, 12).map((d) => ({ label: d.day, value: `covered ${d.coveragePct}%, worst ${d.worstShort} short at ${slotTime(d.worstSlot ?? 0)}` })), links: [{ label: 'Open the Timeline', module: 'scheduling', sub: 'schedules' }],
      }));
    }
    case 'ACCURACY': {
      const h: any = await headlineFor(p.tenantId, b.groupId);
      return res.json(done({ answer: h?.accuracyPct === null || h?.accuracyPct === undefined ? 'There is not enough history against a published forecast to give an accuracy figure yet.' : `Forecast accuracy is ${f1(h.accuracyPct)}% (100% minus WAPE over the last 28 days, published forecast against what arrived).`, links: [{ label: 'Open Forecast accuracy', module: 'forecasting', sub: 'accuracy' }] }));
    }
    case 'ALLOCATION': {
      const h = await withTenant(p.tenantId, (tx) => healthOf(tx, b.groupId));
      return res.json(done({ answer: !h.enabled ? 'Allocation of agents is switched off for this group.' : h.alerts.length ? `${h.complete} of ${h.people} people are at 100%. ${h.alerts[0].text}` : `Everyone (${h.people}) has all of their time allocated and the queues line up with the work.`, rows: h.alerts.slice(0, 6).map((a) => ({ label: a.level, value: a.text })), links: [{ label: 'Open WFM Groups', module: 'configuration', sub: 'wfm-groups' }] }));
    }
    case 'LEAVE_ROOM': {
      const w = read.when ?? { from: addDays(today, 7), to: addDays(today, 13), label: 'next week' };
      const plan = await yearWeeks(p.tenantId, b.groupId, Number(w.from.slice(0, 4)));
      const wk = plan.weeks.find((x) => x.week === weekOf(w.from, 0));
      if (!wk) return res.json(done({ answer: `${w.label} is outside the leave plan for ${w.from.slice(0, 4)}.`, links: [{ label: 'Open the leave plan', module: 'workforce', sub: 'time-off' }] }));
      return res.json(done({ answer: `In the week of ${wk.week}, ${plural(wk.allowedOff, 'person')} can be off without going short; ${wk.booked} already ${wk.booked === 1 ? 'is' : 'are'}, so ${Math.max(0, wk.remaining)} more ${wk.remaining === 1 ? 'can' : 'can'} (${wk.state.toLowerCase()}).`, links: [{ label: 'Open the leave plan', module: 'workforce', sub: 'time-off' }] }));
    }
    case 'ATTRITION': {
      const c = await withTenant(p.tenantId, async (tx) => attritionCurve(((await tx.q<any>('SELECT hire_date::text AS hire, termination_date::text AS "end" FROM employees WHERE tenant_id = :t AND primary_group_id = $1', [b.groupId])) as any[]).map((r) => ({ hire: r.hire, end: r.end })), today));
      return res.json(done({ answer: c.overallPct === null ? 'There is not enough history of people leaving to give a rate.' : `People are leaving at ${f1(c.overallPct)}% a year (${plural(c.leavers, 'leaver')} in the last 12 months).${c.bands[0].annualPct !== null ? ` In their first 3 months it is ${f1(c.bands[0].annualPct)}% a year.` : ''}`, rows: c.bands.map((x) => ({ label: x.label, value: x.annualPct === null ? 'too few to say' : `${f1(x.annualPct)}% a year` })), links: [{ label: 'Open the headcount plan', module: 'forecasting', sub: 'capacity' }] }));
    }
    case 'ABSENCE': {
      const a = await withTenant(p.tenantId, async (tx) => absenceProfile((await absenceDays(tx, b.groupId, today)) as any, today));
      return res.json(done({ answer: a.overallPct === null ? 'There is no sick leave or after-the-fact absence against a published schedule to measure yet.' : `Unplanned absence was ${f1(a.overallPct)}% of scheduled time over the last year; expect about ${f1(a.expectedPct ?? a.overallPct)}% in the coming weeks. Your shrinkage is ${f1(group.shrinkage * 100)}%.`, links: [{ label: 'Open the headcount plan', module: 'forecasting', sub: 'capacity' }] }));
    }
    case 'EXPLAIN':
      return res.json(done({
        answer: `For each 15 minutes, the people needed on the phones come from the forecast's contacts and handling time: the workload in Erlangs (contacts x handling time / 900 s), then the fewest agents for whom ${Math.round(group.serviceLevel * 100)}% of contacts are answered in ${group.answerSec} seconds (${group.method === 'erlang_a' ? 'Erlang A, which allows for callers who give up' : 'Erlang C'}), never above ${Math.round(group.occupancyCap * 100)}% occupancy. People on the schedule are that number divided by (1 - shrinkage of ${f1(group.shrinkage * 100)}%), rounded up. Chat divides handling time by concurrency x chat efficiency; email and back office are worked against their deadline.`,
        rows: [{ label: 'Service level', value: `${Math.round(group.serviceLevel * 100)}% in ${group.answerSec}s` }, { label: 'Occupancy cap', value: `${Math.round(group.occupancyCap * 100)}%` }, { label: 'Shrinkage', value: `${f1(group.shrinkage * 100)}%` }, { label: 'Method', value: group.method === 'erlang_a' ? 'Erlang A' : 'Erlang C' }],
        links: [{ label: 'Open the Forecast Dashboard to click an interval and see its working', module: 'forecasting', sub: 'dashboard' }],
      }));
    default:
      return res.json(done({ answer: 'I did not recognise that. I can answer questions about who is off, how many people are needed, where the schedule is short, forecast accuracy, allocation, leave room, attrition and absence, and how staffing is worked out.', suggestions: SUGGESTIONS }));
  }
});

assistant.get('/suggestions', requires('workforce:read'), (_req, res) => { res.json(SUGGESTIONS); });
