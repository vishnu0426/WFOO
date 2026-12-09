/** Adherence, attendance, shrinkage, time off, shift, pay and audit reports. */
import { bad } from '../../http.ts';
import { dayRange } from '../forecast/service.ts';
import { fillHistory } from '../adherenceRoutes.ts';
import { summarize } from '../attendance.ts';
import { computeRun } from '../payroll.ts';
import { weekendDaysFor, weekdayOf } from '../payWeek.ts';
import { loadSelfPolicy } from '../selfService.ts';
import { ledgerBalances } from '../leaveLedger.ts';
import { AWAY_ACTIVITIES } from '../shiftCoverage.ts';
import { bucketOf, col, grainLabel, groupBy, hhmm, limitRows, pct, people, peopleParams, peopleWhere, r1, r2, sum, teamOnSql, type Ctx, type Report, type Row } from './core.ts';
import { bradford, shrinkage } from './math.ts';

const clock = (minute: number) => hhmm(Math.floor(minute / 15)).slice(0, 2) + ':' + String(minute % 60).padStart(2, '0');

/** Adherence is judged per day and kept; build any day of the period that has not been judged yet. Returns how many days are still missing. */
async function judgeDays(c: Ctx): Promise<number> {
  const groups = c.groupId ? [{ id: c.groupId }] : await c.tx.q<{ id: string }>(`SELECT id FROM wfm_groups WHERE tenant_id = :t AND status = 'ACTIVE' ORDER BY name`);
  const until = Date.now() + 20_000;                    // one report must not judge for minutes: what is left is judged next time
  let left = 0;
  for (const g of groups) {
    let remaining = await fillHistory(c.tenantId, g.id, c.from, c.to);
    while (remaining > 0 && Date.now() < until) remaining = await fillHistory(c.tenantId, g.id, c.from, c.to);
    left += remaining;
  }
  return left;
}

export const adherence: Report = {
  id: 'ADHERENCE', area: 'Adherence', label: 'Schedule adherence', needs: ['intraday:read'], filters: ['group', 'team', 'employee'], grains: ['day', 'week', 'month'],
  by: [{ id: 'team', label: 'By team' }, { id: 'person', label: 'By person' }, { id: 'group', label: 'By WFM group' }, { id: 'period', label: 'By period' }],
  help: 'How closely people followed their schedule.',
  how: 'Adherence % is adherent minutes out of scheduled minutes, judged day by day from the phone system states against the published schedule, with accepted explanations not held against the person. Days that have not finished are not included. The team is the one the person was in on that day.',
  async run(c) {
    const left = await judgeDays(c);
    const raw = await c.tx.q<any>(
      `SELECT d.day::text AS day, e.id AS employee_id, e.employee_number, e.first_name || ' ' || e.last_name AS name, coalesce(d.team, '') AS team, tm.id AS team_id, g.name AS grp, d.wfm_group_id AS group_id,
              d.scheduled_min, d.adherent_min
         FROM adherence_daily d JOIN employees e ON e.id = d.employee_id LEFT JOIN wfm_groups g ON g.id = d.wfm_group_id LEFT JOIN teams tm ON tm.id = ${teamOnSql('d.day')}
        WHERE d.tenant_id = :t AND d.day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR d.wfm_group_id = $3) AND ($4::uuid IS NULL OR tm.id = $4) AND ($5::uuid IS NULL OR e.id = $5)
        ORDER BY d.day`, [c.from, c.to, c.groupId, c.teamId, c.employeeId]);
    const by = c.by || 'team';
    const key = (r: any) => (by === 'person' ? r.employeeId : by === 'group' ? r.groupId : by === 'period' ? bucketOf(r.day, c.grain, c.weekStart) : r.team);
    const figures = (l: any[]) => ({ scheduled: r1(sum(l, (x) => x.scheduledMin) / 60), adherent: r1(sum(l, (x) => x.adherentMin) / 60), out: r1((sum(l, (x) => x.scheduledMin) - sum(l, (x) => x.adherentMin)) / 60), adherence: pct(sum(l, (x) => x.adherentMin), sum(l, (x) => x.scheduledMin)) });
    const head = by === 'person' ? [col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team')] : by === 'group' ? [col('group', 'WFM group')] : by === 'period' ? [col('date', grainLabel(c.grain), 'date')] : [col('team', 'Team'), col('people', 'People', 'number')];
    const rows: Row[] = [...groupBy(raw, key)].map(([k, l]: [string, any[]]) => ({
      ...(by === 'person' ? { _employeeId: k, number: l[0].employeeNumber, name: l[0].name, team: l[l.length - 1].team }
        : by === 'group' ? { _groupId: k, group: l[0].grp }
        : by === 'period' ? { date: k }
        : { _teamId: l[l.length - 1].teamId, team: k || '(no team)', people: new Set(l.map((x) => x.employeeId)).size }),
      ...figures(l) }));
    rows.sort((a, b) => (by === 'period' ? String(a.date).localeCompare(String(b.date)) : (Number(a.adherence ?? 101) - Number(b.adherence ?? 101))));
    const series: Row[] = [...groupBy(raw, (r: any) => bucketOf(r.day, c.grain, c.weekStart))].map(([date, l]: [string, any[]]) => ({ date, adherence: figures(l).adherence }));
    const all = figures(raw);
    return {
      columns: [...head, col('scheduled', 'Scheduled hours', 'hours'), col('adherent', 'Adherent hours', 'hours'), col('out', 'Out of adherence hours', 'hours'), col('adherence', 'Adherence %', 'percent')],
      ...limitRows(rows),
      summary: raw.length ? [{ label: 'Adherence', value: all.adherence, type: 'percent' }, { label: 'Out of adherence (hours)', value: all.out, type: 'hours' }, { label: 'People', value: new Set(raw.map((x: any) => x.employeeId)).size, type: 'number' }] : [],
      chart: { type: 'line', x: 'date', series: [{ key: 'adherence', label: 'Adherence %' }], rows: series },
      notes: left ? [`${left} days are still being worked out. Run the report again to include them.`] : raw.length ? undefined : ['Nothing has been judged for this period. Adherence needs published schedules and agent states from the phone system.'],
    };
  },
};

export const exceptions: Report = {
  id: 'ADHERENCE_EXCEPTIONS', area: 'Adherence', label: 'Adherence explanations', needs: ['intraday:read'], filters: ['group', 'team', 'employee'],
  help: 'Every recorded explanation for time out of adherence, and whether it was accepted.',
  how: 'One row per explanation recorded by a supervisor. "Accepted" means the time is not held against the person\'s adherence.',
  async run(c) {
    const rows = await c.tx.q<any>(
      `SELECT x.day::text AS date, e.id AS employee_id, e.employee_number, e.first_name || ' ' || e.last_name AS name, coalesce(tm.name, '') AS team, x.from_minute, x.to_minute, x.category, x.note, x.excused, coalesce(x.created_by, '') AS created_by
         FROM adherence_exceptions x JOIN employees e ON e.id = x.employee_id LEFT JOIN teams tm ON tm.id = ${teamOnSql('x.day')}
        WHERE x.tenant_id = :t AND x.day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR e.primary_group_id = $3) AND ($4::uuid IS NULL OR tm.id = $4) AND ($5::uuid IS NULL OR e.id = $5)
        ORDER BY x.day, name LIMIT 20001`, [c.from, c.to, c.groupId, c.teamId, c.employeeId]);
    return {
      columns: [col('date', 'Date', 'date'), col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('from', 'From'), col('to', 'To'), col('minutes', 'Minutes', 'number'), col('category', 'Reason'), col('note', 'Note'), col('accepted', 'Accepted'), col('by', 'Recorded by')],
      ...limitRows(rows.map((r: any) => ({ _employeeId: r.employeeId, date: r.date, number: r.employeeNumber, name: r.name, team: r.team, from: clock(r.fromMinute), to: clock(r.toMinute), minutes: r.toMinute - r.fromMinute,
        category: String(r.category).replace(/_/g, ' ').toLowerCase(), note: r.note, accepted: r.excused ? 'Yes' : 'No', by: r.createdBy }))),
      summary: [{ label: 'Explanations', value: rows.length, type: 'number' }, { label: 'Hours accepted', value: r1(sum(rows.filter((r: any) => r.excused), (r: any) => r.toMinute - r.fromMinute) / 60), type: 'hours' }],
    };
  },
};

/** Attendance days of the people a filter means (the summary itself filters by group only). */
async function attendanceDays(c: Ctx) {
  const who = new Map((await people(c)).map((p) => [p.id, p]));
  const s = await summarize(c.tx, c.groupId, c.from, c.to);
  return { who, days: (s.days as any[]).filter((d) => who.has(d.employeeId)), anyPunch: (s.days as any[]).some((d) => d.punches.length > 0) };
}
const NO_PUNCHES = 'No clock-in records exist for this period, so attendance cannot be judged. Import them under Time & Attendance, or connect your time clock.';

export const attendance: Report = {
  id: 'ATTENDANCE', area: 'Attendance', label: 'Attendance', needs: ['workforce:read'], filters: ['group', 'team', 'employee'],
  help: 'Scheduled against worked hours for each person and day, with missed, late and unscheduled days.',
  how: 'Scheduled hours leave out an unpaid meal. Worked hours come from clock-in and clock-out records. Late and early use the grace period set in Self-Service Rules.',
  async run(c) {
    const { who, days, anyPunch } = await attendanceDays(c);
    return {
      columns: [col('date', 'Date', 'date'), col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('scheduled', 'Scheduled hours', 'hours'), col('worked', 'Worked hours', 'hours'), col('difference', 'Difference', 'hours'),
        col('late', 'Late (min)', 'number'), col('early', 'Left early (min)', 'number'), col('status', 'Status')],
      ...limitRows(days.map((d) => ({ _employeeId: d.employeeId, date: d.day, number: d.employeeNumber, name: d.name, team: who.get(d.employeeId)!.team, scheduled: d.scheduledHours, worked: d.actualHours, difference: d.varianceHours,
        late: d.lateMinutes || null, early: d.earlyLeaveMinutes || null, status: String(d.status).toLowerCase() }))),
      notes: !anyPunch && days.length ? [NO_PUNCHES] : undefined,
    };
  },
};

export const conformance: Report = {
  id: 'CONFORMANCE', area: 'Adherence', label: 'Conformance (time worked against time scheduled)', needs: ['workforce:read'], filters: ['group', 'team', 'employee'], grains: ['day', 'week', 'month'],
  by: [{ id: 'person', label: 'By person' }, { id: 'team', label: 'By team' }, { id: 'period', label: 'By period' }],
  help: 'Hours actually worked as a share of hours scheduled, whenever they were worked.',
  how: 'Conformance % is worked hours (from clock records) out of scheduled hours, for days that are over. 100% means the scheduled amount was worked, even if at other times; adherence is the measure of the times themselves.',
  async run(c) {
    const { who, days, anyPunch } = await attendanceDays(c);
    const done = days.filter((d) => d.status !== 'UPCOMING' && d.status !== 'OPEN');
    const by = c.by || 'person';
    const key = (d: any) => (by === 'person' ? d.employeeId : by === 'team' ? who.get(d.employeeId)!.team : bucketOf(d.day, c.grain, c.weekStart));
    const figures = (l: any[]) => ({ scheduled: r1(sum(l, (x) => x.scheduledHours)), worked: r1(sum(l, (x) => x.actualHours)), conformance: pct(sum(l, (x) => x.actualHours), sum(l, (x) => x.scheduledHours)) });
    const head = by === 'person' ? [col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team')] : by === 'team' ? [col('team', 'Team')] : [col('date', grainLabel(c.grain), 'date')];
    const rows: Row[] = anyPunch ? [...groupBy(done, key)].map(([k, l]) => ({
      ...(by === 'person' ? { _employeeId: k, number: l[0].employeeNumber, name: l[0].name, team: who.get(k)!.team } : by === 'team' ? { _teamId: who.get(l[0].employeeId)!.teamId, team: k || '(no team)' } : { date: k }), ...figures(l) })) : [];
    if (by === 'period') rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return {
      columns: [...head, col('scheduled', 'Scheduled hours', 'hours'), col('worked', 'Worked hours', 'hours'), col('conformance', 'Conformance %', 'percent')], ...limitRows(rows),
      summary: anyPunch ? [{ label: 'Conformance', value: figures(done).conformance, type: 'percent' }] : [], notes: anyPunch ? undefined : [NO_PUNCHES],
      chart: by === 'period' ? { type: 'line', x: 'date', series: [{ key: 'conformance', label: 'Conformance %' }] } : undefined,
    };
  },
};

export const absence: Report = {
  id: 'ABSENCE', area: 'Attendance', label: 'Absence patterns', needs: ['workforce:read'], filters: ['group', 'team'],
  help: 'Missed shifts and sickness for each person: how many days, in how many separate spells.',
  how: 'A day counts when a scheduled shift was missed and not excused, or approved sick leave covers it. Days that follow each other are one spell. The Bradford score is spells x spells x days, so frequent short absences score higher than one long one. Use it as a prompt to talk, not as a judgement.',
  async run(c) {
    const { who, days } = await attendanceDays(c);
    const sick = await c.tx.q<{ employeeId: string; day: string }>(
      `SELECT o.employee_id, d::date::text AS day FROM time_off o, generate_series(greatest(o.start_day, $1::date), least(o.end_day, $2::date), interval '1 day') d
        WHERE o.tenant_id = :t AND o.status = 'APPROVED' AND o.type = 'SICK' AND o.end_day >= $1::date AND o.start_day <= $2::date`, [c.from, c.to]);
    const anyPunch = days.some((d) => d.punches.length > 0);
    const by = new Map<string, { missed: Set<string>; sick: Set<string> }>();
    const of = (id: string) => { let v = by.get(id); if (!v) by.set(id, (v = { missed: new Set(), sick: new Set() })); return v; };
    if (anyPunch) for (const d of days) if (d.issues.includes('missed')) of(d.employeeId).missed.add(d.day);
    for (const s of sick) if (who.has(s.employeeId)) of(s.employeeId).sick.add(s.day);
    const rows: Row[] = [...by].map(([id, v]) => {
      const p = who.get(id)!, b = bradford([...v.missed, ...v.sick]);
      return { _employeeId: id, number: p.employeeNumber, name: p.name, team: p.team, missed: v.missed.size, sick: v.sick.size, days: b.days, spells: b.spells, bradford: b.score };
    }).sort((a, b) => b.bradford - a.bradford);
    return {
      columns: [col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('missed', 'Missed shifts', 'number'), col('sick', 'Sick days', 'number'), col('days', 'Absent days', 'number'), col('spells', 'Spells', 'number'), col('bradford', 'Bradford score', 'number')],
      ...limitRows(rows), summary: [{ label: 'People absent', value: rows.length, type: 'number' }, { label: 'Absent days', value: sum(rows, (r) => r.days as number), type: 'number' }],
      notes: anyPunch ? undefined : ['No clock-in records for this period, so only sick leave is counted.'],
    };
  },
};

export const shrinkageReport: Report = {
  id: 'SHRINKAGE', area: 'Shrinkage', label: 'Shrinkage: planned against actual', needs: ['schedule:read', 'workforce:read'], filters: ['group', 'team'], grains: ['week', 'month', 'day'],
  help: 'How much paid time was not available for contacts, against what the plan assumed.',
  how: 'Paid hours are published shift hours (without meals) plus leave hours. Actual shrinkage % is, out of paid hours: approved leave (the person\'s contract hours a week divided by their days a week, for each working day of leave); missed shifts; activities on the schedule that are not contact work (breaks, training, meetings, coaching); and time out of adherence. Planned is the group\'s shrinkage setting. A part that could not be measured is left empty and the total says so.',
  async run(c) {
    if (dayRange(c.from, c.to, 400).length > 186) throw bad('Shrinkage covers up to six months at a time.');
    const left = await judgeDays(c);
    const groups = await c.tx.q<any>(
      `SELECT g.id, g.name, coalesce((SELECT sum(k.pct) FROM shrinkage_categories k WHERE k.tenant_id = g.tenant_id AND k.wfm_group_id = g.id), g.shrinkage * 100)::float8 AS planned
         FROM wfm_groups g WHERE g.tenant_id = :t AND ($1::uuid IS NULL OR g.id = $1) ORDER BY g.name`, [c.groupId]);
    const who = new Map((await people(c)).map((p) => [p.id, p]));
    const att = await attendanceDays(c);
    const shifts = await c.tx.q<any>(
      `SELECT s.employee_id, s.day::text AS day, s.length_slots, s.activities, v.wfm_group_id AS group_id FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id
        WHERE s.tenant_id = :t AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through) AND s.day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR v.wfm_group_id = $3)`, [c.from, c.to, c.groupId]);
    const leave = await c.tx.q<any>(
      `SELECT o.employee_id, d::date::text AS day FROM time_off o, generate_series(greatest(o.start_day, $1::date), least(o.end_day, $2::date), interval '1 day') d
        WHERE o.tenant_id = :t AND o.status = 'APPROVED' AND o.end_day >= $1::date AND o.start_day <= $2::date`, [c.from, c.to]);
    const adh = await c.tx.q<any>(`SELECT employee_id, day::text AS day, (scheduled_min - adherent_min) / 60.0 AS hours FROM adherence_daily WHERE tenant_id = :t AND day BETWEEN $1::date AND $2::date`, [c.from, c.to]);
    const weekend = new Map<string, Set<number>>();
    for (const g of groups) weekend.set(g.id, new Set(await weekendDaysFor(c.tx, g.id)));

    interface Part { groupId: string; day: string; scheduledHours: number; leaveHours: number; absentHours: number; offPhoneHours: number; outOfAdherenceHours: number }
    const parts: Part[] = [];
    const add = (groupId: string, day: string, p: Partial<Part>) => parts.push({ groupId, day, scheduledHours: 0, leaveHours: 0, absentHours: 0, offPhoneHours: 0, outOfAdherenceHours: 0, ...p });
    const groupOfShift = new Map<string, string>();
    for (const s of shifts) {
      if (!who.has(s.employeeId)) continue;
      const acts = (s.activities ?? []) as { type: string; slots: number }[];
      const away = sum(acts.filter((a) => AWAY_ACTIVITIES.has(a.type)), (a) => a.slots);
      const off = sum(acts.filter((a) => !AWAY_ACTIVITIES.has(a.type) && a.type !== 'WORK'), (a) => a.slots);
      groupOfShift.set(`${s.employeeId}|${s.day}`, s.groupId);
      add(s.groupId, s.day, { scheduledHours: Math.max(0, s.lengthSlots - away) / 4, offPhoneHours: off / 4 });
    }
    for (const l of leave) {
      const p = who.get(l.employeeId), g = p?.groupId;
      if (!p || !g || !weekend.has(g) || weekend.get(g)!.has(weekdayOf(l.day)) || groupOfShift.has(`${p.id}|${l.day}`)) continue;   // a day they are rostered on anyway is already paid time
      add(g, l.day, { leaveHours: (p.weeklyContractHours ?? 40) / (p.workDaysPerWeek || 5) });
    }
    const missed = new Set<string>();
    if (att.anyPunch) for (const d of att.days) {
      const g = groupOfShift.get(`${d.employeeId}|${d.day}`);
      if (g && d.issues.includes('missed')) { missed.add(`${d.employeeId}|${d.day}`); add(g, d.day, { absentHours: d.scheduledHours }); }
    }
    for (const a of adh) {
      const k = `${a.employeeId}|${a.day}`, g = groupOfShift.get(k);
      if (g && !missed.has(k)) add(g, a.day, { outOfAdherenceHours: Math.max(0, Number(a.hours)) });   // a missed shift is already counted as absent
    }
    const total = (l: Part[]) => shrinkage({ scheduledHours: sum(l, (x) => x.scheduledHours), leaveHours: sum(l, (x) => x.leaveHours), absentHours: sum(l, (x) => x.absentHours), offPhoneHours: sum(l, (x) => x.offPhoneHours), outOfAdherenceHours: sum(l, (x) => x.outOfAdherenceHours) });
    const noAdh = !adh.length;
    const rows: Row[] = [];
    for (const g of groups) for (const [date, l] of [...groupBy(parts.filter((p) => p.groupId === g.id), (p) => bucketOf(p.day, c.grain, c.weekStart))].sort(([a], [b]) => a.localeCompare(b))) {
      const t = total(l);
      rows.push({ _groupId: g.id, date, group: g.name, paid: r1(t.paidHours), leave: t.leavePct, absent: att.anyPunch ? t.absentPct : null, offPhone: t.offPhonePct, outOfAdherence: noAdh ? null : t.outOfAdherencePct, actual: t.actualPct,
        planned: r1(g.planned), difference: t.actualPct === null ? null : r1(t.actualPct - g.planned) });
    }
    const all = total(parts);
    const planned = parts.length ? sum(parts, (p) => (p.scheduledHours + p.leaveHours) * (groups.find((g) => g.id === p.groupId)?.planned ?? 0)) / Math.max(1e-9, all.paidHours) : null;
    const chartRows: Row[] = [...groupBy(rows, (r) => String(r.date))].sort(([a], [b]) => a.localeCompare(b)).map(([date, l]) => ({ date, actual: pct(sum(l, (r) => (Number(r.actual ?? 0) / 100) * Number(r.paid)), sum(l, (r) => Number(r.paid))), planned: r1(sum(l, (r) => Number(r.planned) * Number(r.paid)) / Math.max(1e-9, sum(l, (r) => Number(r.paid)))) }));
    const notes = [!att.anyPunch ? 'Missed shifts are not included: there are no clock-in records for this period.' : '', noAdh ? 'Time out of adherence is not included: no adherence has been judged for this period.' : '',
      left ? `${left} days of adherence are still being worked out. Run the report again to include them.` : ''].filter(Boolean);
    return {
      columns: [col('date', grainLabel(c.grain), 'date'), col('group', 'WFM group'), col('paid', 'Paid hours', 'hours'), col('leave', 'Leave %', 'percent'), col('absent', 'Missed shifts %', 'percent'), col('offPhone', 'Scheduled off-phone %', 'percent'),
        col('outOfAdherence', 'Out of adherence %', 'percent'), col('actual', 'Actual %', 'percent'), col('planned', 'Planned %', 'percent'), col('difference', 'Actual minus planned', 'percent')],
      ...limitRows(rows),
      summary: parts.length ? [{ label: 'Actual shrinkage', value: all.actualPct, type: 'percent' }, { label: 'Planned shrinkage', value: planned === null ? null : r1(planned), type: 'percent' }] : [],
      chart: { type: 'line', x: 'date', series: [{ key: 'actual', label: 'Actual %' }, { key: 'planned', label: 'Planned %' }], rows: chartRows },
      notes: notes.length ? notes : undefined,
    };
  },
};

export const timeOff: Report = {
  id: 'TIME_OFF', area: 'Time off', label: 'Time off requests', needs: ['workforce:read'], filters: ['group', 'team', 'employee'], future: true,
  help: 'Requests and approved leave that touch the dates.',
  how: 'Days counts calendar days from the first to the last day of the request.',
  async run(c) {
    const rows = await c.tx.q<any>(
      `SELECT e.id AS employee_id, e.employee_number, e.first_name || ' ' || e.last_name AS name, coalesce(tm.name, '') AS team, o.type, o.start_day::text AS s, o.end_day::text AS e, o.status, (o.end_day - o.start_day + 1) AS days, coalesce(o.decided_by, '') AS decided_by
         FROM time_off o JOIN employees e ON e.id = o.employee_id LEFT JOIN teams tm ON tm.id = ${teamOnSql('o.start_day')}
        WHERE o.tenant_id = :t AND o.end_day >= $1::date AND o.start_day <= $2::date AND ($3::uuid IS NULL OR e.primary_group_id = $3) AND ($4::uuid IS NULL OR tm.id = $4) AND ($5::uuid IS NULL OR e.id = $5)
        ORDER BY o.start_day, name LIMIT 20001`, [c.from, c.to, c.groupId, c.teamId, c.employeeId]);
    return {
      columns: [col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('type', 'Type'), col('from', 'From', 'date'), col('to', 'To', 'date'), col('days', 'Days', 'number'), col('status', 'Status'), col('by', 'Decided by')],
      ...limitRows(rows.map((r: any) => ({ _employeeId: r.employeeId, number: r.employeeNumber, name: r.name, team: r.team, type: String(r.type).toLowerCase(), from: r.s, to: r.e, days: r.days, status: String(r.status).toLowerCase(), by: r.decidedBy }))),
      summary: [{ label: 'Requests', value: rows.length, type: 'number' }, { label: 'Approved days', value: sum(rows.filter((r: any) => r.status === 'APPROVED'), (r: any) => r.days), type: 'number' }],
    };
  },
};

export const leaveBalances: Report = {
  id: 'LEAVE_BALANCES', area: 'Time off', label: 'Leave balances', needs: ['workforce:read'], filters: ['group', 'team', 'employee'],
  help: 'What each person has left in the leave year, by leave type, on the last day of the period.',
  how: 'Uses the leave rules of Self-Service Rules and the same figures as the Time Off screen: entitlement (or what has built up), carried in, adjustments and days used. For up to 2,000 people at a time.',
  async run(c) {
    const who = await people(c, { activeOnly: true });
    if (who.length > 2000) throw bad(`That is ${who.length} people. Choose a WFM group or team (up to 2,000 people).`);
    const pol = await loadSelfPolicy(c.tx);
    const rows: Row[] = [];
    for (const p of who) for (const b of await ledgerBalances(c.tx, p.id, pol, c.to) as any[]) {
      rows.push({ _employeeId: p.id, number: p.employeeNumber, name: p.name, team: p.team, type: String(b.type).toLowerCase(), entitled: b.entitledDays, accrued: b.accruedDays, carried: b.carriedOverDays, adjusted: b.adjustedDays, used: b.usedDays, remaining: b.remainingDays });
    }
    return {
      columns: [col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('type', 'Leave type'), col('entitled', 'Entitled', 'number'), col('accrued', 'Built up', 'number'), col('carried', 'Carried in', 'number'), col('adjusted', 'Adjusted', 'number'), col('used', 'Used', 'number'), col('remaining', 'Remaining', 'number')],
      ...limitRows(rows), notes: rows.length ? [`Balances as of ${c.to}.`] : ['No leave entitlements are set (Self-Service Rules).'],
    };
  },
};

export const shiftTrades: Report = {
  id: 'SHIFT_TRADES', area: 'Shifts', label: 'Swaps, overtime and time-off offers', needs: ['schedule:read'], filters: ['group', 'team', 'employee'],
  help: 'Shift swaps and give-aways, and the overtime and voluntary time-off offers, with what happened to each.',
  how: 'Dates are when the swap was asked for, or the day the offer is for.',
  async run(c) {
    const swaps = await c.tx.q<any>(
      `SELECT s.created_at::date::text AS date, s.kind, e.id AS employee_id, e.first_name || ' ' || e.last_name AS name, coalesce(p.first_name || ' ' || p.last_name, '') AS other, s.status, coalesce(s.decided_by, CASE WHEN s.auto_approved THEN 'automatic' ELSE '' END) AS by
         FROM shift_swaps s JOIN employees e ON e.id = s.requester_id LEFT JOIN employees p ON p.id = s.partner_id
        WHERE s.tenant_id = :t AND s.created_at::date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR e.primary_group_id = $3) AND ($4::uuid IS NULL OR e.team_id = $4) AND ($5::uuid IS NULL OR e.id = $5) ORDER BY s.created_at LIMIT 10001`, [c.from, c.to, ...peopleParams(c)]);
    const offers = await c.tx.q<any>(
      `SELECT o.day::text AS date, o.kind, e.id AS employee_id, e.first_name || ' ' || e.last_name AS name, i.status, coalesce(o.created_by, '') AS by, o.start_slot, o.end_slot
         FROM offers o JOIN offer_invites i ON i.offer_id = o.id JOIN employees e ON e.id = i.employee_id
        WHERE o.tenant_id = :t AND o.day BETWEEN $1::date AND $2::date AND ${peopleWhere('o.day', 3)} ORDER BY o.day LIMIT 10001`, [c.from, c.to, ...peopleParams(c)]);
    const word = (s: string) => String(s).replace(/_/g, ' ').toLowerCase();
    const rows: Row[] = [
      ...swaps.map((s: any) => ({ _employeeId: s.employeeId, date: s.date, kind: s.kind === 'SWAP' ? 'swap' : 'give-away', name: s.name, other: s.other, time: '', status: word(s.status), by: s.by })),
      ...offers.map((o: any) => ({ _employeeId: o.employeeId, date: o.date, kind: o.kind === 'VTO' ? 'voluntary time off' : 'overtime', name: o.name, other: '', time: `${hhmm(o.startSlot)}-${hhmm(o.endSlot)}`, status: word(o.status), by: o.by })),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { columns: [col('date', 'Date', 'date'), col('kind', 'What'), col('name', 'Person'), col('other', 'With'), col('time', 'Time'), col('status', 'Outcome'), col('by', 'Decided or offered by')], ...limitRows(rows),
      summary: [{ label: 'Swaps and give-aways', value: swaps.length, type: 'number' }, { label: 'Offers sent', value: offers.length, type: 'number' }, { label: 'Offers accepted', value: offers.filter((o: any) => o.status === 'ACCEPTED').length, type: 'number' }] };
  },
};

export const hours: Report = {
  id: 'HOURS', area: 'Pay', label: 'Scheduled against worked hours', needs: ['workforce:read'], filters: ['group', 'team', 'employee'],
  by: [{ id: 'week', label: 'By person and week' }, { id: 'person', label: 'By person' }],
  help: 'Scheduled hours, worked hours and hours over contract, week by week.',
  how: 'Weeks are pay weeks. Over contract is worked hours above the person\'s weekly contract hours in that week. Only whole weeks inside the period compare fairly with a contract.',
  async run(c) {
    const who = new Map((await people(c)).map((p) => [p.id, p]));
    const s = await summarize(c.tx, c.groupId, c.from, c.to);
    const weeks = (s.weeks as any[]).filter((w) => who.has(w.employeeId));
    const over = (w: any) => { const k = who.get(w.employeeId)!.weeklyContractHours ?? 0; return k > 0 ? Math.max(0, w.actualHours - k) : 0; };
    const byWeek = (c.by || 'week') === 'week';
    const rows: Row[] = byWeek
      ? weeks.map((w) => { const p = who.get(w.employeeId)!; return { _employeeId: w.employeeId, date: w.weekStart, number: p.employeeNumber, name: p.name, team: p.team, contract: p.weeklyContractHours, scheduled: w.scheduledHours, worked: w.actualHours, difference: r2(w.actualHours - w.scheduledHours), over: r2(over(w)) }; })
        .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
      : [...groupBy(weeks, (w) => w.employeeId)].map(([id, l]) => { const p = who.get(id)!; return { _employeeId: id, number: p.employeeNumber, name: p.name, team: p.team, scheduled: r2(sum(l, (w) => w.scheduledHours)), worked: r2(sum(l, (w) => w.actualHours)), difference: r2(sum(l, (w) => w.actualHours - w.scheduledHours)), over: r2(sum(l, over)) }; });
    return {
      columns: [...(byWeek ? [col('date', 'Week starting', 'date')] : []), col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), ...(byWeek ? [col('contract', 'Contract hours', 'hours')] : []),
        col('scheduled', 'Scheduled hours', 'hours'), col('worked', 'Worked hours', 'hours'), col('difference', 'Difference', 'hours'), col('over', 'Over contract', 'hours')],
      ...limitRows(rows),
      summary: [{ label: 'Scheduled hours', value: r1(sum(weeks, (w) => w.scheduledHours)), type: 'hours' }, { label: 'Worked hours', value: r1(sum(weeks, (w) => w.actualHours)), type: 'hours' }, { label: 'Over contract', value: r1(sum(weeks, over)), type: 'hours' }],
      notes: (s.days as any[]).some((d) => d.punches.length) ? undefined : [NO_PUNCHES],
    };
  },
};

export const payroll: Report = {
  id: 'PAYROLL_PREVIEW', area: 'Pay', label: 'Payroll hours (preview)', needs: ['workforce:read'], filters: ['group', 'team', 'employee'], pdf: false,
  help: 'Hours by pay code for each person, worked out with the payroll settings. A preview: approve a payroll run to lock and export one.',
  how: 'The same calculation as the Payroll screen, up to 62 days. Rates and amounts are shown only to people whose role may see pay.',
  async run(c) {
    const run = await computeRun(c.tx, c.groupId, c.from, c.to);
    const who = new Set((await people(c)).map((p) => p.id));
    const lines = (run.lines as any[]).filter((l) => (!c.teamId && !c.employeeId) || who.has(l.employeeId));
    const priced = c.money && lines.some((l) => typeof l.amount === 'number');
    return {
      columns: [col('number', 'Employee number'), col('name', 'Name'), col('department', 'Department'), col('code', 'Pay code'), col('hours', 'Hours', 'hours'), ...(priced ? [col('rate', 'Rate', 'money'), col('amount', 'Amount', 'money')] : [])],
      ...limitRows(lines.map((l) => ({ _employeeId: l.employeeId, number: l.employeeNumber, name: l.name, department: l.department, code: l.payCode, hours: l.hours, ...(priced ? { rate: l.rate ?? null, amount: l.amount ?? null } : {}) }))),
      summary: [{ label: 'Hours', value: r1(sum(lines.filter((l) => !l.supplement), (l) => l.hours)), type: 'hours' }, { label: 'Overtime hours', value: r1(sum(lines.filter((l) => l.category === 'OVERTIME'), (l) => l.hours)), type: 'hours' },
        ...(priced ? [{ label: (run.st as any).currency ? `Amount (${(run.st as any).currency})` : 'Amount', value: r2(sum(lines, (l) => l.amount)), type: 'money' as const }] : [])],
    };
  },
};

export const auditReport: Report = {
  id: 'AUDIT', area: 'Audit', label: 'Who changed what', needs: ['audit:read'], filters: [], by: [{ id: 'all', label: 'All changes' }, { id: 'access', label: 'Users, roles and access only' }, { id: 'summary', label: 'Counts by person' }],
  help: 'Changes recorded in the audit log, including changes to users, roles and access.',
  how: 'Straight from the audit log. Dates are in UTC. The newest 20,000 entries of the period.',
  async run(c) {
    const access = c.by === 'access';
    if (c.by === 'summary') {
      const rows = await c.tx.q<any>(
        `SELECT actor_name AS name, actor_role AS role, count(*)::int AS changes, max(at)::date::text AS last FROM audit_log WHERE tenant_id = :t AND at >= $1::date AND at < $2::date + 1 GROUP BY actor_name, actor_role ORDER BY changes DESC LIMIT 2000`, [c.from, c.to]);
      return { columns: [col('name', 'Person'), col('role', 'Role'), col('changes', 'Changes', 'number'), col('last', 'Last change', 'date')], rows, chart: { type: 'bar', x: 'name', series: [{ key: 'changes', label: 'Changes' }], rows: rows.slice(0, 15) } };
    }
    const rows = await c.tx.q<any>(
      `SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS at, actor_name AS name, actor_role AS role, action, entity_type AS what, coalesce(entity_name, entity_id) AS item, coalesce(reason, diff_summary, '') AS reason
         FROM audit_log WHERE tenant_id = :t AND at >= $1::date AND at < $2::date + 1 AND (NOT $3::boolean OR entity_type IN ('USER','ROLE','API_KEY','SSO','ORGANISATION_LOGO','WORKSPACE')) ORDER BY audit_log.at DESC LIMIT 20001`, [c.from, c.to, access]);
    return { columns: [col('at', 'When (UTC)'), col('name', 'Person'), col('role', 'Role'), col('action', 'Action'), col('what', 'Kind'), col('item', 'Item'), col('reason', 'Reason or summary')], ...limitRows(rows as Row[]) };
  },
};
