/**
 * The planner assistant's reading of a question. It is not a language model and calls no outside service: it recognises what is being asked (who is off, how many people are needed, which days are short,
 * and so on) and when, from the words, and the answer is then worked out from the organisation's own data. Pure, no database, so it is tested alone.
 */
export type Intent = 'WHO_OFF' | 'NEED' | 'SHORT_DAYS' | 'ACCURACY' | 'ALLOCATION' | 'LEAVE_ROOM' | 'ATTRITION' | 'ABSENCE' | 'EXPLAIN' | 'HELP';
export interface When { from: string; to: string; label: string }
export interface Reading { intent: Intent; when: When | null; matched: string[] }

const MS = 86_400_000;
const dt = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const add = (s: string, n: number) => iso(new Date(dt(s).getTime() + n * MS));
const dow = (s: string) => (dt(s).getUTCDay() + 6) % 7;                                   // Monday = 0
const weekStartOf = (s: string, weekStart: number) => add(s, -((dow(s) - weekStart + 7) % 7));
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const monthEnd = (y: number, m: number) => iso(new Date(Date.UTC(y, m + 1, 0)));

const nice = (a: string, b: string) => (a === b ? a : `${a} to ${b}`);

/** When a question is about: a date, a day name, today / tomorrow, this or next week or month, a named month, or the next N days. Null when it names no time. */
export function parseWhen(text: string, today: string, weekStart = 0): When | null {
  const t = ` ${text.toLowerCase().replace(/[?.,!]/g, ' ')} `;
  const has = (w: string) => t.includes(` ${w} `);
  const isoDay = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (isoDay && !Number.isNaN(dt(isoDay[1]).getTime())) return { from: isoDay[1], to: isoDay[1], label: isoDay[1] };
  const range = /\bfrom (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (range) return { from: range[1], to: range[2], label: nice(range[1], range[2]) };
  if (has('today')) return { from: today, to: today, label: 'today' };
  if (has('tomorrow')) return { from: add(today, 1), to: add(today, 1), label: 'tomorrow' };
  if (has('yesterday')) return { from: add(today, -1), to: add(today, -1), label: 'yesterday' };
  const nextN = /\bnext (\d{1,3}) days\b/.exec(t);
  if (nextN) return { from: today, to: add(today, Math.min(366, Number(nextN[1])) - 1), label: `the next ${nextN[1]} days` };
  if (has('this week')) { const f = weekStartOf(today, weekStart); return { from: f, to: add(f, 6), label: 'this week' }; }
  if (has('next week')) { const f = add(weekStartOf(today, weekStart), 7); return { from: f, to: add(f, 6), label: 'next week' }; }
  if (has('last week')) { const f = add(weekStartOf(today, weekStart), -7); return { from: f, to: add(f, 6), label: 'last week' }; }
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  if (has('this month')) return { from: `${today.slice(0, 7)}-01`, to: monthEnd(y, m), label: 'this month' };
  if (has('next month')) { const ny = m === 11 ? y + 1 : y, nm = (m + 1) % 12; return { from: iso(new Date(Date.UTC(ny, nm, 1))), to: monthEnd(ny, nm), label: 'next month' }; }
  for (let i = 0; i < 12; i++) {
    if (has(MONTHS[i]) || has(MONTHS[i].slice(0, 3) === 'may' ? 'may' : MONTHS[i].slice(0, 3))) {
      const year = i < m || (i === m && false) ? y + 1 : y;                                 // a month already gone means next year's
      return { from: iso(new Date(Date.UTC(year, i, 1))), to: monthEnd(year, i), label: `${MONTHS[i][0].toUpperCase()}${MONTHS[i].slice(1)} ${year}` };
    }
  }
  for (let i = 0; i < 7; i++) {
    if (has(DAYS[i]) || has(DAYS[i].slice(0, 3))) {
      const ahead = (i - dow(today) + 7) % 7, d = add(today, has('last') ? (ahead === 0 ? -7 : ahead - 7) : ahead === 0 && !has('this') ? 7 : ahead);
      return { from: d, to: d, label: `${DAYS[i][0].toUpperCase()}${DAYS[i].slice(1)} ${d}` };
    }
  }
  return null;
}

interface Rule { intent: Intent; any: RegExp[]; needAll?: RegExp[]; weight: number }
const RULES: Rule[] = [
  { intent: 'WHO_OFF', weight: 3, any: [/\b(who|which people|which agents|anyone|anybody)\b.*\b(off|absent|away|on leave|on holiday|on vacation|sick|out of office|out)\b/, /\b(off|absent|on leave|sick)\b.*\b(who|which)\b/, /\bwho'?s (off|out|away|on leave)\b/] },
  { intent: 'SHORT_DAYS', weight: 3, any: [/\b(short|understaffed|under-staffed|uncovered|gap|gaps|not covered|shortfall)\b/, /\bwhere (are|do) we (short|lack)\b/, /\bcoverage\b/] },
  { intent: 'NEED', weight: 3, any: [/\bhow many (people|agents|fte|staff|heads)\b.*\b(need|require|needed|required)\b/, /\b(need|require)\w*\b.*\b(people|agents|fte|staff|headcount)\b/, /\bheadcount\b/, /\bstaffing (need|requirement)/] },
  { intent: 'ACCURACY', weight: 3, any: [/\baccura/, /\bforecast (error|quality|wape)\b/, /\bhow good is (the|our) forecast\b/] },
  { intent: 'ALLOCATION', weight: 3, any: [/\ballocat/, /\b100 ?%\b.*\bperson|people\b.*\b100 ?%/, /\bnot fully (assigned|allocated)\b/] },
  { intent: 'LEAVE_ROOM', weight: 3, any: [/\b(can|could) (people|agents|anyone|we)\b.*\b(leave|holiday|vacation|time off|off)\b/, /\bhow many (people |agents |staff )?(can|could)\b.*\b(be )?(off|on leave|on holiday|on vacation)\b/, /\broom for (leave|holiday|vacation)\b/, /\b(leave|vacation|holiday) (room|capacity|allowance)\b/] },
  { intent: 'ATTRITION', weight: 3, any: [/\battrition\b/, /\b(turnover|leaving rate|quit|resign)\w*\b/, /\bhow (fast|many) .*\b(leaving|leave us)\b/] },
  { intent: 'ABSENCE', weight: 3, any: [/\b(absenteeism|absence rate|sickness|sick rate|unplanned absence)\b/, /\bhow much (sickness|absence)\b/] },
  { intent: 'EXPLAIN', weight: 3, any: [/\bhow (is|are|do|does) .*\b(calculated|worked out|computed)\b/, /\bwhy do we need\b/, /\bexplain\b.*\b(staffing|required|erlang|shrinkage)\b/, /\bwhat is (shrinkage|erlang|occupancy)\b/] },
];

/** What the question is, and when it is about. Anything not recognised is HELP, which lists what can be asked. */
export function readQuestion(text: string, today: string, weekStart = 0): Reading {
  const t = text.toLowerCase();
  let best: { intent: Intent; score: number; hits: string[] } | null = null;
  for (const r of RULES) {
    const hits = r.any.filter((re) => re.test(t)).map((re) => re.source.slice(0, 30));
    if (!hits.length) continue;
    const score = r.weight + hits.length;
    // "who is off" beats "short" and "need" when both words appear ("who is off next week, are we short?"): the first thing asked wins ties
    if (!best || score > best.score || (score === best.score && t.search(r.any.find((re) => re.test(t))!) < t.search(RULES.find((x) => x.intent === best!.intent)!.any.find((re) => re.test(t))!))) best = { intent: r.intent, score, hits };
  }
  return { intent: best?.intent ?? 'HELP', when: parseWhen(text, today, weekStart), matched: best?.hits ?? [] };
}

export const SUGGESTIONS = [
  'Who is off tomorrow?', 'How many people do we need next week?', 'Which days are we short in the next 14 days?', 'How accurate is the forecast?',
  'Who is not fully allocated?', 'How many people can be off in the week of 2026-12-21?', 'How fast are people leaving?', 'How much sickness do we have?', 'How is required staff calculated?',
];

/** Per day: person-slots needed, person-slots short, and the worst quarter hour. `required` and `staffed` are per 15-minute slot, 96 a day, from the first day. */
export function shortByDay(days: string[], required: number[], staffed: number[]): { day: string; needSlots: number; shortSlots: number; worstSlot: number | null; worstShort: number; coveragePct: number | null }[] {
  return days.map((day, i) => {
    let need = 0, short = 0, worst = 0, worstSlot: number | null = null;
    for (let s = 0; s < 96; s++) {
      const r = required[i * 96 + s] ?? 0, h = staffed[i * 96 + s] ?? 0;
      need += r; const gap = Math.max(0, r - h); short += gap;
      if (gap > worst) { worst = gap; worstSlot = s; }
    }
    return { day, needSlots: need, shortSlots: short, worstSlot, worstShort: worst, coveragePct: need > 0 ? Math.round(((need - short) / need) * 100) : null };
  });
}

export const slotTime = (s: number) => `${String(Math.floor(s / 4)).padStart(2, '0')}:${String((s % 4) * 15).padStart(2, '0')}`;

// ---------------------------------------------------------------- follow-up questions

/** What the last answered question was about. The browser sends it back with the next one; nothing is kept on the server. */
export interface Previous { intent: Intent; when: When | null }

/** The answers that change with the dates asked about. The others are one figure for now, so "and next week?" after them has to say so. */
export const BY_DATE: ReadonlySet<Intent> = new Set<Intent>(['WHO_OFF', 'NEED', 'SHORT_DAYS', 'LEAVE_ROOM']);

const TIME_NAMES = ['today', 'tomorrow', 'yesterday', 'this', 'next', 'last', 'week', 'weeks', 'month', 'months', 'day', 'days', ...MONTHS, ...MONTHS.map((m) => m.slice(0, 3)), ...DAYS, ...DAYS.map((d) => d.slice(0, 3))];
const TIME_WORDS = new RegExp('\\b(' + TIME_NAMES.join('|') + ')\\b', 'g');
const FILLER = /\b(and|or|also|then|so|what|how|about|for|in|on|the|of|same|again|from|to)\b/g;

/** True when the message says nothing but a time: "and next week?", "what about Friday", "in the next 14 days". */
export function onlyATime(text: string): boolean {
  const rest = text.toLowerCase().replace(/\d{4}-\d{2}-\d{2}|\d{1,3}|[?.,!'’]/g, ' ').replace(TIME_WORDS, ' ').replace(FILLER, ' ');
  return rest.trim() === '';
}

/**
 * Reads a question with the one before it in mind. A message that is only a time keeps the earlier topic and takes the new time. A message that starts "and ..." or "what about ..." and names
 * a topic but no time keeps the earlier time. Everything else is read on its own, so an unrelated sentence that happens to hold "tomorrow" is not taken for a follow-up.
 */
export function readFollowUp(text: string, today: string, weekStart = 0, previous?: Previous | null): Reading & { followUp: boolean } {
  const read = readQuestion(text, today, weekStart);
  const alone = { ...read, followUp: false };
  if (!previous || previous.intent === 'HELP') return alone;
  if (read.intent === 'HELP') return read.when && onlyATime(text) ? { intent: previous.intent, when: read.when, matched: [], followUp: true } : alone;
  const continues = /^\s*(and|what about|how about)\b/i.test(text);
  return continues && !read.when && previous.when ? { ...read, when: previous.when, followUp: true } : alone;
}
