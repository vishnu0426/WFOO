/** Staffing, forecast and service-level reports. */
import { bad } from '../../http.ts';
import { EVER_PUBLISHED, inForceOrder, dayRange } from '../forecast/service.ts';
import { DEMAND_SQL } from '../forecast/demand.ts';
import { lightLive, loadVersion } from '../scheduleRoutes.ts';
import { addShiftCoverage } from '../shiftCoverage.ts';
import { bucketOf, bucketSql, col, grainLabel, groupBy, hhmm, limitRows, pct, r1, r2, sum, teamOnSql, type Ctx, type Report, type Row } from './core.ts';
import { isSignedOut, stateDurations } from './math.ts';

const SPD = 96;

/** Needed against scheduled people for every 15 minutes of the published schedule covering the dates. */
async function coverageSlots(c: Ctx) {
  if (!c.groupId) throw bad('Choose a WFM group for this report.');
  const versions = await c.tx.q<any>(
    `SELECT id FROM schedule_versions WHERE tenant_id = :t AND wfm_group_id = $1 AND status = 'PUBLISHED' AND kind = 'DEMAND' AND period_start <= $3::date AND period_end >= $2::date ORDER BY seq`, [c.groupId, c.from, c.to]);
  if (!versions.length) throw bad('There is no published schedule for that group over these dates.');
  const wanted = new Set(dayRange(c.from, c.to, 400));
  const byDay = new Map<string, { need: number[]; have: number[] }>();          // a later version of the same day replaces an earlier one
  const unknown = new Set<string>();                                           // days whose need cannot be worked out: left out, never shown as "nobody needed"
  for (const v of versions) {
    const live = await lightLive(c.tenantId, await loadVersion(c.tx, v.id));
    const days = live.days as string[], have = new Array(days.length * SPD).fill(0), idx = new Map(days.map((d, i) => [d, i]));
    for (const s of live.shifts as any[]) { const i = idx.get(s.day); if (i !== undefined) addShiftCoverage(have, i, s); }
    const none = new Set(live.uncovered);
    days.forEach((d, i) => { if (none.has(d)) { if (wanted.has(d) && !byDay.has(d)) unknown.add(d); } else if (wanted.has(d)) byDay.set(d, { need: (live.required as number[]).slice(i * SPD, (i + 1) * SPD), have: have.slice(i * SPD, (i + 1) * SPD) }); });
  }
  for (const d of byDay.keys()) unknown.delete(d);
  if (!byDay.size) throw bad('The number of people needed could not be worked out for these dates: there is no forecast covering them, or the calculation service is not answering.');
  const notes = unknown.size ? [`${unknown.size} day${unknown.size === 1 ? ' is' : 's are'} left out because the number of people needed is not known for ${unknown.size === 1 ? 'it' : 'them'}.`] : [];
  return { slots: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)), notes };
}

export const coverage: Report = {
  id: 'COVERAGE', area: 'Staffing', label: 'Coverage against the forecast', needs: ['schedule:read'], filters: ['group'], groupRequired: true, future: true,
  help: 'For each day: hours the forecast needs, hours scheduled and the share covered.',
  how: 'Hours needed come from the staffing requirement of the published schedule. Covered % is the needed hours that have someone scheduled, counted quarter-hour by quarter-hour, so extra people at a quiet time do not hide a gap at a busy one. Meals do not count as cover.',
  grains: ['day', 'week', 'month'],
  async run(c) {
    const { slots, notes } = await coverageSlots(c);
    const per = slots.map(([day, x]) => {
      let need = 0, have = 0, met = 0, short = 0;
      for (let k = 0; k < SPD; k++) { need += x.need[k]; have += x.have[k]; met += Math.min(x.need[k], x.have[k]); if (x.have[k] < x.need[k]) short++; }
      return { day, bucket: bucketOf(day, c.grain, c.weekStart), need, have, met, short };
    });
    const rows: Row[] = [...groupBy(per, (p) => p.bucket)].map(([bucket, l]) => ({
      date: bucket, needed: r1(sum(l, (x) => x.need) / 4), scheduled: r1(sum(l, (x) => x.have) / 4), covered: pct(sum(l, (x) => x.met), sum(l, (x) => x.need)), short: sum(l, (x) => x.short),
    }));
    return {
      columns: [col('date', grainLabel(c.grain), 'date'), col('needed', 'Hours needed', 'hours'), col('scheduled', 'Hours scheduled', 'hours'), col('covered', 'Covered %', 'percent'), col('short', 'Quarter-hours short', 'number')],
      rows, notes,
      summary: [{ label: 'Covered', value: pct(sum(per, (x) => x.met), sum(per, (x) => x.need)), type: 'percent' }, { label: 'Hours needed', value: r1(sum(per, (x) => x.need) / 4), type: 'hours' }, { label: 'Hours scheduled', value: r1(sum(per, (x) => x.have) / 4), type: 'hours' }],
      chart: { type: 'line', x: 'date', series: [{ key: 'needed', label: 'Needed' }, { key: 'scheduled', label: 'Scheduled' }] },
    };
  },
};

export const staffingGaps: Report = {
  id: 'STAFFING_GAPS', area: 'Staffing', label: 'Short and over-staffed times', needs: ['schedule:read'], filters: ['group'], groupRequired: true, future: true,
  help: 'Every stretch of the day where the schedule has fewer, or clearly more, people than needed.',
  how: 'Each 15 minutes of the published schedule is compared with its requirement. Neighbouring quarter-hours that are short (or over by 2 or more people) are joined into one line. "People" is the largest difference within the stretch; "Hours" is the total difference.',
  by: [{ id: 'both', label: 'Short and over' }, { id: 'short', label: 'Short only' }, { id: 'over', label: 'Over only' }],
  async run(c) {
    const rows: Row[] = [];
    let shortH = 0, overH = 0;
    const { slots, notes } = await coverageSlots(c);
    for (const [day, x] of slots) {
      let kind = '', start = 0, peak = 0, area = 0;
      const flush = (end: number) => {
        if (!kind) return;
        if (kind === 'Short') shortH += area / 4; else overH += area / 4;
        if (c.by === 'both' || c.by === '' || c.by === kind.toLowerCase()) rows.push({ date: day, from: hhmm(start), to: hhmm(end), kind, people: r1(peak), hours: r2(area / 4) });
        kind = ''; peak = 0; area = 0;
      };
      for (let k = 0; k <= SPD; k++) {
        const diff = k < SPD ? x.have[k] - x.need[k] : 0;
        const now = diff < -1e-9 ? 'Short' : diff >= 2 ? 'Over' : '';
        if (now !== kind) { flush(k); kind = now; start = k; }
        if (now) { peak = Math.max(peak, Math.abs(diff)); area += Math.abs(diff); }
      }
    }
    return { columns: [col('date', 'Date', 'date'), col('from', 'From'), col('to', 'To'), col('kind', 'Short or over'), col('people', 'People', 'number'), col('hours', 'Hours', 'hours')], ...limitRows(rows), notes,
      summary: [{ label: 'Hours short', value: r1(shortH), type: 'hours' }, { label: 'Hours over', value: r1(overH), type: 'hours' }] };
  },
};

export const skillCover: Report = {
  id: 'SKILL_COVERAGE', area: 'Staffing', label: 'Skill cover', needs: ['schedule:read', 'workforce:read'], filters: ['group', 'team'], future: true,
  help: 'For each skill: how many people hold it, how many are scheduled each day and for how many hours.',
  how: 'Counts the published shifts of people who hold the skill. A person with several skills counts under each, so the rows do not add up to the total hours. "Holders" is the number of active people with the skill now.',
  async run(c) {
    const rows = await c.tx.q<any>(
      `WITH h AS (SELECT es.skill_id, count(*)::int AS holders FROM employee_skills es JOIN employees e ON e.id = es.employee_id
                   WHERE es.tenant_id = :t AND e.status = 'ACTIVE' AND ($3::uuid IS NULL OR e.primary_group_id = $3) AND ($4::uuid IS NULL OR e.team_id = $4) GROUP BY es.skill_id)
       SELECT s.day::text AS date, k.name AS skill, h.holders, count(DISTINCT s.employee_id)::int AS people, round(sum(s.length_slots) / 4.0, 1)::float8 AS hours
         FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through)
         JOIN employees e ON e.id = s.employee_id JOIN employee_skills es ON es.employee_id = e.id JOIN skills k ON k.id = es.skill_id JOIN h ON h.skill_id = k.id
        WHERE s.tenant_id = :t AND s.day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR v.wfm_group_id = $3) AND ($4::uuid IS NULL OR ${teamOnSql('s.day')} = $4)
        GROUP BY s.day, k.name, h.holders ORDER BY s.day, k.name`, [c.from, c.to, c.groupId, c.teamId]);
    return { columns: [col('date', 'Date', 'date'), col('skill', 'Skill'), col('holders', 'Holders', 'number'), col('people', 'People scheduled', 'number'), col('hours', 'Hours scheduled (shift time)', 'hours')], ...limitRows(rows as Row[]) };
  },
};

export const roster: Report = {
  id: 'ROSTER', area: 'Staffing', label: 'Roster', needs: ['schedule:read'], filters: ['group', 'team', 'employee'], future: true,
  help: 'Who works when: one row per shift in the published schedule.',
  how: 'Shifts of published schedules only. The team is the one the person was in on that day. Times are on the group\'s clock.',
  async run(c) {
    const rows = await c.tx.q<any>(
      `SELECT s.day::text AS date, e.id AS "_employeeId", e.employee_number AS number, e.first_name || ' ' || e.last_name AS name, coalesce(tm.name, '') AS team, g.name AS grp, s.start_slot, s.length_slots, coalesce(t.name, '') AS shift
         FROM schedule_shifts s JOIN schedule_versions v ON v.id = s.version_id JOIN employees e ON e.id = s.employee_id LEFT JOIN teams tm ON tm.id = ${teamOnSql('s.day')}
         LEFT JOIN wfm_groups g ON g.id = v.wfm_group_id LEFT JOIN shift_templates t ON t.id = s.template_id
        WHERE s.tenant_id = :t AND v.status = 'PUBLISHED' AND (v.publish_through IS NULL OR s.day <= v.publish_through) AND s.day BETWEEN $1::date AND $2::date
          AND ($3::uuid IS NULL OR v.wfm_group_id = $3) AND ($4::uuid IS NULL OR tm.id = $4) AND ($5::uuid IS NULL OR e.id = $5)
        ORDER BY s.day, s.start_slot, e.last_name LIMIT 20001`, [c.from, c.to, c.groupId, c.teamId, c.employeeId]);
    return {
      columns: [col('date', 'Date', 'date'), col('number', 'Employee number'), col('name', 'Name'), col('team', 'Team'), col('group', 'Group'), col('start', 'Start'), col('end', 'End'), col('shift', 'Shift')],
      ...limitRows(rows.map((r: any) => ({ _employeeId: r._employeeId, date: r.date, number: r.number, name: r.name, team: r.team, group: r.grp, start: hhmm(r.startSlot), end: hhmm(r.startSlot + r.lengthSlots), shift: r.shift }))),
    };
  },
};

export const forecastActual: Report = {
  id: 'FORECAST_ACTUAL', area: 'Forecast', label: 'Forecast against actual', needs: ['forecast:read'], filters: ['group', 'queue'], grains: ['day', 'week', 'month'],
  by: [{ id: 'period', label: 'By period' }, { id: 'queue', label: 'By queue' }, { id: 'queue_period', label: 'By queue and period' }],
  help: 'Contacts and handling time forecast against what really arrived.',
  how: 'Compares the published (or since archived) short-term forecast with imported history, where two cover the same day, using the latest one published before that day began (or the latest published, if none was). Accuracy is 100% minus the weighted error of each queue\'s daily totals (WAPE). Bias is forecast minus actual as a share of actual: above zero means over-forecast. Callers who gave up are counted for queues whose history holds answered calls only. Days with no actuals are left out.',
  async run(c) {
    const raw = await c.tx.q<any>(
      `WITH f AS (SELECT DISTINCT ON (fi.queue_id, fi.day, fi.slot) fi.queue_id, fi.day, fi.slot, coalesce(fi.manual, fi.volume)::float8 AS f, fi.aht_sec::float8 AS faht
                    FROM forecast_intervals fi JOIN forecast_versions v ON v.id = fi.version_id AND v.kind = 'SHORT' AND ${EVER_PUBLISHED} JOIN wfm_groups g ON g.id = v.wfm_group_id
                   WHERE fi.tenant_id = :t AND fi.slot >= 0 AND fi.day BETWEEN $1::date AND $2::date ORDER BY fi.queue_id, fi.day, fi.slot, ${inForceOrder('fi.day')})
       SELECT f.queue_id, q.name AS queue, f.day::text AS day, sum(${DEMAND_SQL})::float8 AS actual, sum(f.f)::float8 AS forecast,
              sum(h.volume * h.aht_sec)::float8 AS actual_work, sum(h.volume)::float8 AS handled, sum(f.f * f.faht)::float8 AS forecast_work
         FROM f JOIN interval_history h ON h.queue_id = f.queue_id AND h.day = f.day AND h.slot = f.slot JOIN queues q ON q.id = f.queue_id
        WHERE h.tenant_id = :t AND ($3::uuid IS NULL OR q.wfm_group_id = $3) AND ($4::uuid IS NULL OR q.id = $4) GROUP BY f.queue_id, q.name, f.day ORDER BY f.day, q.name`, [c.from, c.to, c.groupId, c.queueId]);
    const by = c.by || 'period';
    const key = (r: any) => (by === 'queue' ? r.queue : by === 'queue_period' ? `${r.queue}|${bucketOf(r.day, c.grain, c.weekStart)}` : bucketOf(r.day, c.grain, c.weekStart));
    const figures = (l: any[]) => {
      const a = sum(l, (x) => x.actual), f = sum(l, (x) => x.forecast), err = sum(l, (x) => Math.abs(x.actual - x.forecast));
      return { forecast: Math.round(f), actual: Math.round(a), difference: Math.round(a - f), accuracy: a > 0 ? Math.max(0, r1(100 - (100 * err) / a)) : null, bias: a > 0 ? r1((100 * (f - a)) / a) : null,
        forecastAht: f > 0 ? Math.round(sum(l, (x) => x.forecastWork) / f) : null, actualAht: sum(l, (x) => x.handled) > 0 ? Math.round(sum(l, (x) => x.actualWork) / sum(l, (x) => x.handled)) : null };
    };
    const rows: Row[] = [...groupBy(raw, key)].map(([, l]) => ({
      ...(by !== 'period' ? { _queueId: l[0].queueId, queue: l[0].queue } : {}), ...(by !== 'queue' ? { date: bucketOf(l[0].day, c.grain, c.weekStart) } : {}), ...figures(l) }));
    const all = figures(raw);
    return {
      columns: [...(by !== 'period' ? [col('queue', 'Queue')] : []), ...(by !== 'queue' ? [col('date', grainLabel(c.grain), 'date')] : []), col('forecast', 'Forecast contacts', 'number'), col('actual', 'Actual contacts', 'number'),
        col('difference', 'Difference', 'number'), col('accuracy', 'Accuracy %', 'percent'), col('bias', 'Bias %', 'percent'), col('forecastAht', 'Forecast handling time (s)', 'number'), col('actualAht', 'Actual handling time (s)', 'number')],
      ...limitRows(rows),
      summary: raw.length ? [{ label: 'Accuracy', value: all.accuracy, type: 'percent' }, { label: 'Bias', value: all.bias, type: 'percent' }, { label: 'Actual contacts', value: all.actual, type: 'number' }, { label: 'Forecast contacts', value: all.forecast, type: 'number' }] : [],
      chart: by === 'period' ? { type: 'line', x: 'date', series: [{ key: 'forecast', label: 'Forecast' }, { key: 'actual', label: 'Actual' }] } : { type: 'bar', x: 'queue', series: [{ key: 'forecast', label: 'Forecast' }, { key: 'actual', label: 'Actual' }] },
      notes: raw.length ? undefined : ['No day in this period has both a published forecast and imported history.'],
    };
  },
};

export const serviceLevel: Report = {
  id: 'SERVICE_LEVEL', area: 'Service', label: 'Service level and contacts', needs: ['data:read'], filters: ['group', 'queue'], grains: ['day', 'week', 'month'],
  by: [{ id: 'period', label: 'By period' }, { id: 'queue', label: 'By queue' }, { id: 'interval', label: 'By time of day' }],
  help: 'Contacts offered and abandoned, and (where your phone system sends them) service level and speed of answer.',
  how: 'Abandoned % is abandoned contacts out of the contacts offered in intervals where an abandoned count was sent. Service level is contacts answered within the queue\'s target time out of all offered, and average speed of answer is weighted by contacts answered. Both appear only for intervals where answered figures were imported; "Measured %" says how much of the period that is. Nothing is estimated.',
  async run(c) {
    const by = c.by || 'period';
    const key = by === 'queue' ? 'q.name' : by === 'interval' ? 'h.slot' : bucketSql('h.day', c.grain, c.weekStart);
    const raw = await c.tx.q<any>(
      `SELECT ${key}${by === 'period' ? '::text' : ''} AS k, sum(${DEMAND_SQL})::float8 AS offered, sum(h.abandoned)::float8 AS abandoned, sum(${DEMAND_SQL}) FILTER (WHERE h.abandoned IS NOT NULL)::float8 AS offered_abandon_known, sum(h.volume * h.aht_sec)::float8 / nullif(sum(h.volume), 0) AS aht,
              sum(h.answered)::float8 AS answered, sum(h.answered_in_target)::float8 AS in_target,
              sum(${DEMAND_SQL}) FILTER (WHERE h.answered_in_target IS NOT NULL)::float8 AS offered_measured,
              sum(h.asa_sec * h.answered) FILTER (WHERE h.asa_sec IS NOT NULL AND h.answered IS NOT NULL)::float8 AS asa_work, sum(h.answered) FILTER (WHERE h.asa_sec IS NOT NULL)::float8 AS asa_n
         FROM interval_history h JOIN queues q ON q.id = h.queue_id
        WHERE h.tenant_id = :t AND h.day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR q.wfm_group_id = $3) AND ($4::uuid IS NULL OR q.id = $4) GROUP BY 1 ORDER BY 1`, [c.from, c.to, c.groupId, c.queueId]);
    const figures = (l: any[]) => {
      const offered = sum(l, (x) => x.offered), abandoned = sum(l, (x) => x.abandoned), measured = sum(l, (x) => x.offeredMeasured), asaN = sum(l, (x) => x.asaN), known = sum(l, (x) => x.offeredAbandonKnown);
      return { offered: Math.round(offered), abandoned: known > 0 ? Math.round(abandoned) : null, abandonPct: pct(abandoned, known), aht: l.length === 1 && l[0].aht != null ? Math.round(l[0].aht) : (offered > 0 ? Math.round(sum(l, (x) => (x.aht ?? 0) * x.offered) / offered) : null),
        serviceLevel: pct(sum(l, (x) => x.inTarget), measured), asa: asaN > 0 ? r1(sum(l, (x) => x.asaWork) / asaN) : null, measured: pct(measured, offered) ?? 0 };
    };
    const label = by === 'queue' ? col('queue', 'Queue') : by === 'interval' ? col('time', 'Time of day') : col('date', grainLabel(c.grain), 'date');
    const rows: Row[] = raw.map((r: any) => ({ [label.key]: by === 'interval' ? hhmm(Number(r.k)) : r.k, ...figures([r]) }));
    const all = figures(raw);
    return {
      columns: [label, col('offered', 'Offered', 'number'), col('abandoned', 'Abandoned', 'number'), col('abandonPct', 'Abandoned %', 'percent'), col('aht', 'Handling time (s)', 'number'),
        col('serviceLevel', 'Service level %', 'percent'), col('asa', 'Speed of answer (s)', 'number'), col('measured', 'Measured %', 'percent')],
      ...limitRows(rows),
      summary: raw.length ? [{ label: 'Offered', value: all.offered, type: 'number' }, { label: 'Abandoned', value: all.abandonPct, type: 'percent' }, { label: 'Service level', value: all.serviceLevel, type: 'percent' }, { label: 'Speed of answer (s)', value: all.asa, type: 'number' }] : [],
      chart: { type: by === 'period' ? 'line' : 'bar', x: label.key, series: all.serviceLevel === null ? [{ key: 'offered', label: 'Offered' }, { key: 'abandoned', label: 'Abandoned' }] : [{ key: 'serviceLevel', label: 'Service level %' }, { key: 'abandonPct', label: 'Abandoned %' }] },
      notes: all.serviceLevel === null && raw.length ? ['Service level and speed of answer are not measured for this period. Send "answered" and "answered within target" with your contact history (Reports, Data Access) to see them.'] : undefined,
    };
  },
};

export const agentTime: Report = {
  id: 'AGENT_TIME', area: 'Service', label: 'Agent time in each state', needs: ['intraday:read'], filters: ['group', 'team', 'employee'],
  by: [{ id: 'state', label: 'By state' }, { id: 'person', label: 'By person and state' }, { id: 'day', label: 'By day and state' }],
  help: 'How long people spent in each state sent by the phone system.',
  how: 'A state lasts until the person\'s next state change. A single stretch is counted for at most 12 hours, so a missed sign-out does not become days of one state. Days are cut at midnight UTC. Signed-out states are shown but left out of the share. At most 31 days.',
  async run(c) {
    if (dayRange(c.from, c.to, 400).length > 31) throw bad('Agent state time covers up to 31 days at a time.');
    const start = Date.parse(`${c.from}T00:00:00Z`), end = Math.min(Date.now(), Date.parse(`${c.to}T00:00:00Z`) + 86_400_000);
    const ev = await c.tx.q<any>(
      `SELECT e.id, e.employee_number, e.first_name || ' ' || e.last_name AS name, a.state, (extract(epoch FROM a.at) * 1000)::float8 AS at
         FROM agent_state_events a JOIN employees e ON e.id = a.employee_id
        WHERE a.tenant_id = :t AND a.at >= to_timestamp($1) - interval '12 hours' AND a.at < to_timestamp($2)
          AND ($3::uuid IS NULL OR e.primary_group_id = $3) AND ($4::uuid IS NULL OR e.team_id = $4) AND ($5::uuid IS NULL OR e.id = $5)
        ORDER BY e.id, a.at LIMIT 400001`, [start / 1000, end / 1000, c.groupId, c.teamId, c.employeeId]);
    const by = c.by || 'state';
    const totals = new Map<string, { employeeId?: string; number?: string; name?: string; date?: string; state: string; min: number }>();
    const add = (k: string, base: Omit<NonNullable<ReturnType<typeof totals.get>>, 'min'>, min: number) => { const t = totals.get(k) ?? { ...base, min: 0 }; t.min += min; totals.set(k, t); };
    for (const [, l] of groupBy(ev.slice(0, 400000) as any[], (x) => x.id)) {
      const events = l.map((x: any) => ({ state: x.state as string, at: x.at as number }));
      if (by === 'day') for (let d = start; d < end; d += 86_400_000) {
        const date = new Date(d).toISOString().slice(0, 10);
        for (const [state, min] of stateDurations(events, d, Math.min(end, d + 86_400_000))) add(`${date}|${state}`, { date, state }, min);
      } else for (const [state, min] of stateDurations(events, start, end)) add(by === 'person' ? `${l[0].id}|${state}` : state, by === 'person' ? { employeeId: l[0].id, number: l[0].employeeNumber, name: l[0].name, state } : { state }, min);
    }
    const list = [...totals.values()];
    const share = new Map<string, number>();
    const owner = (t: (typeof list)[number]) => (by === 'person' ? t.employeeId! : by === 'day' ? t.date! : 'all');
    for (const t of list) if (!isSignedOut(t.state)) share.set(owner(t), (share.get(owner(t)) ?? 0) + t.min);
    const rows: Row[] = list.sort((a, b) => (a.date ?? a.name ?? '').localeCompare(b.date ?? b.name ?? '') || b.min - a.min).map((t) => ({
      ...(by === 'person' ? { _employeeId: t.employeeId!, number: t.number!, name: t.name! } : {}), ...(by === 'day' ? { date: t.date! } : {}),
      state: t.state, hours: r2(t.min / 60), share: isSignedOut(t.state) ? null : pct(t.min, share.get(owner(t)) ?? 0) }));
    return {
      columns: [...(by === 'person' ? [col('number', 'Employee number'), col('name', 'Name')] : []), ...(by === 'day' ? [col('date', 'Date', 'date')] : []), col('state', 'State'), col('hours', 'Hours', 'hours'), col('share', 'Share of signed-in time %', 'percent')],
      ...limitRows(rows), chart: by === 'state' ? { type: 'bar', x: 'state', series: [{ key: 'hours', label: 'Hours' }] } : undefined,
      notes: ev.length > 400000 ? ['Too many state changes for one report: choose a shorter period or one team.'] : ev.length ? undefined : ['No agent states were received for this period. They arrive from the phone system connection (Integration Station).'],
    };
  },
};
