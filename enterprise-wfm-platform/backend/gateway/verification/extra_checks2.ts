/** Checks 10 to 14 of the gateway report: capacity planning, leave planning and bidding, the report builder's safety, the assistant's reading of questions, and connector proof. */
import { absenceProfile, classFte, monthsFrom, productivityAt, projectPlan, type HiringClass } from '../src/modules/capacityPlan.ts';
import { awardBids, turnOrder, weekAllowance } from '../src/modules/leavePlan.ts';
import { compileReport, SpecError } from '../src/modules/reportBuilder.ts';
import { parseWhen, readQuestion } from '../src/modules/assistantCore.ts';
import { connectorProof } from '../src/modules/integrations/proof.ts';

type Say = (s?: string) => void;
type Table = (head: string[], rows: (string | number)[][]) => void;
type Verdict = (ok: boolean, label: string) => string;

export function moreChecks(say: Say, table: Table, verdict: Verdict) {
  // ------------------------------------------------------------ 10
  say('## 10. Capacity planning: absence, new-hire ramp and the month-by-month plan');
  say('**Standard (the rules we set):** unplanned absence = absent person-days / scheduled person-days; a new hire gives nothing while training, then a straight line from the starting productivity to 100% over the ramp; people from a class = size x (1 - training dropout) x productivity; people we have thin by the yearly leaving rate, compounded monthly.');
  say('**Data:** class of 10, 4 weeks training, 8 weeks ramp, 50% on day one, 10% leave during training. 100 people each worth one full-time person, leaving at 12% a year, each month needing 100.');
  say();
  const cls: HiringClass = { name: 'C', start: '2026-01-05', size: 10, trainingWeeks: 4, rampWeeks: 8, startProductivityPct: 50, trainingDropoutPct: 10 };
  const prod = [0, 3.9, 4, 8, 12].map((w) => productivityAt(cls, w));
  const aug = Math.round(classFte(cls, '2026-08') * 100) / 100;
  const jan = classFte(cls, '2026-01');
  const days = Array.from({ length: 28 }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 5 + i)); const w = (d.getUTCDay() + 6) % 7; return { day: d.toISOString().slice(0, 10), absent: w === 0 ? 5 : 2, scheduled: 100 - (w === 0 ? 5 : 2) }; });
  const ab = absenceProfile(days, '2026-11-01');
  const rows = projectPlan({ months: monthsFrom('2026-12', 6).map((month) => ({ month, needFte: 100 })), people: Array.from({ length: 100 }, () => ({ tenureMonths: 30, fte: 1 })), curve: { bands: [], overallPct: 12 }, classes: [] });
  const expected5 = Math.round(100 * Math.pow(0.88, 5 / 12) * 10) / 10;
  table(['Quantity', 'Hand calculation', 'Expected', 'Actual', 'Result'], [
    ['Productivity at 0, 3.9, 4, 8, 12 weeks', 'training 4 weeks: 0 until then; then 50% + 50% x (weeks in ramp / 8)', '0, 0, 50%, 75%, 100%', prod.map((x) => `${Math.round(x * 100)}%`).join(', '), verdict(prod.join() === '0,0,0.5,0.75,1', 'productivity')],
    ['Class in January (still training)', 'training runs to 2 February', 0, jan, verdict(jan === 0, 'class jan')],
    ['Class in August (fully ramped)', '10 x (1 - 10%) x 100%', 9, aug, verdict(aug === 9, 'class aug')],
    ['Absence on Mondays', '5 of 100 person-days', '5.0%', `${ab.weekdayPct[0]}%`, verdict(ab.weekdayPct[0] === 5, 'absence monday')],
    ['Absence overall', '(4 Mondays x 5 + 24 other days x 2) / 2,800 = 68 / 2,800', '2.4%', `${ab.overallPct}%`, verdict(ab.overallPct === 2.4, 'absence overall')],
    ['People left after 5 months at 12% a year', '100 x 0.88^(5/12)', expected5, rows[5].currentFte, verdict(Math.abs(rows[5].currentFte - expected5) <= 0.1, 'projection')],
    ['Short of the 100 needed by then', 'have - need', `${Math.round((expected5 - 100) * 10) / 10}`, rows[5].gapFte, verdict(Math.abs(rows[5].gapFte - (expected5 - 100)) <= 0.1, 'gap')],
  ]);

  // ------------------------------------------------------------ 11
  say('## 11. Leave planning and vacation bidding');
  say('**Standard (the rules we set):** people who can be off in a week = people we have less (need x (1 + margin)), never more than the share allowed; a bidding round takes people in order (longest service first), each ranked choice is granted if every week in it still has room and the person has weeks left; nothing is granted beyond the room.');
  say('**Data:** 50 people (50 full-time), margin 10%, at most 12% off. Week W1 has room for 1; three people (hired 2015, 2020, 2022) all rank W1 first.');
  say();
  const rules = { peopleFte: 50, people: 50, marginPct: 10, maxOffPct: 12 };
  const a40 = weekAllowance(40, rules), a46 = weekAllowance(46, rules), anone = weekAllowance(null, rules);
  const people = [{ id: 'a', hire: '2015-01-01', name: 'Ann' }, { id: 'b', hire: '2020-01-01', name: 'Bob' }, { id: 'c', hire: '2022-01-01', name: 'Cy' }];
  const r = awardBids({ order: turnOrder([people[2], people[0], people[1]], 'SENIORITY'), picks: [{ employeeId: 'a', rank: 1, weeks: ['W1'] }, { employeeId: 'b', rank: 1, weeks: ['W1'] }, { employeeId: 'b', rank: 2, weeks: ['W2'] }, { employeeId: 'c', rank: 1, weeks: ['W1'] }, { employeeId: 'c', rank: 2, weeks: ['W2'] }, { employeeId: 'c', rank: 3, weeks: ['W3'] }], allowed: { W1: 1, W2: 1, W3: 1 }, alreadyBooked: {}, maxWeeksPerPerson: 2 });
  const got = r.awards.map((x) => `${x.employeeId}:${x.weeks}`).join(', ');
  const many = awardBids({ order: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, hire: null, name: `p${i}` })), picks: Array.from({ length: 20 }, (_, i) => ({ employeeId: `p${i}`, rank: 1, weeks: ['W1'] })), allowed: { W1: 5 }, alreadyBooked: { W1: 1 }, maxWeeksPerPerson: 1 });
  table(['Case', 'Hand calculation', 'Expected', 'Actual', 'Result'], [
    ['Need 40 FTE', 'spare = 50 - 44 = 6; 12% of 50 = 6', 6, a40, verdict(a40 === 6, 'allow 40')],
    ['Need 46 FTE', '46 x 1.1 = 50.6 > 50: nobody can be spared', 0, a46, verdict(a46 === 0, 'allow 46')],
    ['No forecast for the week', 'only the share: 12% of 50', 6, anone, verdict(anone === 6, 'allow none')],
    ['Who gets what (room 1 in each of W1, W2, W3)', 'Ann (2015) takes W1; Bob (2020) loses W1 so takes W2; Cy (2022) loses W1 and W2 so takes W3', 'a:W1, b:W2, c:W3', got, verdict(got === 'a:W1, b:W2, c:W3', 'awards')],
    ['20 people ask for a week with room for 4 more (5 allowed, 1 booked)', 'at most 4 can be granted', 4, many.awards.length, verdict(many.awards.length === 4 && many.used.W1 === 4, 'never beyond room')],
  ]);

  // ------------------------------------------------------------ 12
  say('## 12. The report builder cannot be turned against the database');
  say('**Standard:** every table and column in the SQL comes from fixed datasets; every value a caller sends is a bound parameter; a name that is not in the dataset is refused.');
  say();
  const evil = "x'; DROP TABLE employees; --";
  const ok = compileReport({ dataset: 'employees', filters: [{ col: 'status', op: '=', value: evil }] });
  const refused = (fn: () => unknown) => { try { fn(); return false; } catch (e) { return e instanceof SpecError; } };
  const r1 = refused(() => compileReport({ dataset: 'employees; drop', columns: [] }));
  const r2 = refused(() => compileReport({ dataset: 'employees', columns: ['name; select 1'] }));
  const r3 = refused(() => compileReport({ dataset: 'employees', filters: [{ col: 'status', op: 'like' as any, value: 'x' }] }));
  table(['Attack', 'Expected', 'Actual', 'Result'], [
    ["A value of x'; DROP TABLE employees; --", 'bound as a parameter, not in the SQL', ok.sql.includes('DROP') ? 'in the SQL' : `not in the SQL; parameter ${JSON.stringify(ok.params[0])}`, verdict(!ok.sql.includes('DROP') && ok.params[0] === evil, 'value bound')],
    ['An invented dataset name', 'refused', r1 ? 'refused' : 'accepted', verdict(r1, 'dataset')],
    ['An invented column name with SQL in it', 'refused', r2 ? 'refused' : 'accepted', verdict(r2, 'column')],
    ['An invented comparison', 'refused', r3 ? 'refused' : 'accepted', verdict(r3, 'op')],
    ['The organisation filter', 'always present', ok.sql.includes('e.tenant_id = :t') ? 'present' : 'missing', verdict(ok.sql.includes('e.tenant_id = :t'), 'tenant')],
  ]);

  // ------------------------------------------------------------ 13
  say('## 13. The planner assistant reads questions');
  say('**Standard (the rules we set):** it recognises what is asked and when from the words, and says how it read the question. **Data:** today is Thursday 2026-11-26.');
  say();
  const T = '2026-11-26';
  const qs: [string, string, string][] = [
    ['Who is off tomorrow?', 'WHO_OFF', '2026-11-27'], ['How many people do we need next week?', 'NEED', '2026-11-30 to 2026-12-06'], ['Which days are we short in the next 14 days?', 'SHORT_DAYS', '2026-11-26 to 2026-12-09'],
    ['How accurate is the forecast?', 'ACCURACY', 'no time named'], ['How many people can be off in the week of 2026-12-21?', 'LEAVE_ROOM', '2026-12-21'], ['How is required staff calculated?', 'EXPLAIN', 'no time named'], ['tell me a joke', 'HELP', 'no time named'],
  ];
  table(['Question', 'Expected reading', 'Actual reading', 'Result'], qs.map(([q, intent, when]) => {
    const rd = readQuestion(q, T), w = parseWhen(q, T);
    const got = w ? (w.from === w.to ? w.from : `${w.from} to ${w.to}`) : 'no time named';
    return [q, `${intent}, ${when}`, `${rd.intent}, ${got}`, verdict(rd.intent === intent && got === when, `q ${q}`)];
  }));

  // ------------------------------------------------------------ 14
  say('## 14. Connector proof');
  say('**Standard (the rules we set):** proven = data came through in the last 30 days, the latest run did not fail, and at most 5% of rows were rejected. Anything else is named for what it is.');
  say();
  const NOW = Date.parse('2026-11-26T12:00:00Z');
  const base = { rowsOk30d: 0, rowsIn30d: 0, rowsRejected30d: 0, okRuns30d: 0, failedRuns30d: 0, lastRunStatus: null as any, lastGoodAt: null as string | null, lastError: null as string | null };
  const cases: [string, any, string][] = [
    ['Never ran', base, 'NOT_PROVEN'],
    ['12,340 rows in 41 runs, 60 rejected (0.5%), last good yesterday', { ...base, rowsOk30d: 12340, rowsIn30d: 12400, rowsRejected30d: 60, okRuns30d: 41, lastRunStatus: 'OK', lastGoodAt: '2026-11-25T10:00:00Z' }, 'PROVEN'],
    ['1,000 rows, 200 rejected (20%)', { ...base, rowsOk30d: 800, rowsIn30d: 1000, rowsRejected30d: 200, okRuns30d: 5, lastRunStatus: 'PARTIAL', lastGoodAt: '2026-11-26T08:00:00Z' }, 'REJECTING'],
    ['Latest run failed', { ...base, rowsOk30d: 5000, rowsIn30d: 5000, okRuns30d: 20, lastRunStatus: 'FAILED', lastError: 'login failed', lastGoodAt: '2026-11-20T00:00:00Z' }, 'FAILING'],
    ['Last good run 16 days ago', { ...base, rowsOk30d: 900, rowsIn30d: 900, okRuns30d: 4, lastRunStatus: 'OK', lastGoodAt: '2026-11-10T00:00:00Z' }, 'STALE'],
  ];
  table(['Case', 'Expected', 'Actual', 'Result'], cases.map(([name, s, want]) => { const p = connectorProof(s, NOW); return [name, want, p.state, verdict(p.state === want, `proof ${name}`)]; }));
}
