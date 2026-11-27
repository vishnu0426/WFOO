/**
 * Planning people over the coming months: how often people are absent, how fast they leave (by how long they have been here), and how new hires ramp up. Pure functions, no database, tested alone.
 *
 *   absenceProfile   unplanned absence (sick leave and absence recorded after the day) as a share of scheduled person-days: by weekday, by month, and an expected rate for the next weeks
 *   attritionCurve   leavers per person-year in each band of tenure (people leave most in their first months, so one flat rate misleads)
 *   classFte         the productive full-time people a hiring class gives each month: it trains first, then ramps up, losing some people on the way
 *   projectPlan      month by month: people we have (aged and thinned by the attrition curve), people from classes, against the people needed, with the gap
 *   suggestClasses   the classes that would close the gaps, started early enough to finish training in time
 */
export const BANDS = [
  { id: '0-3', label: 'First 3 months', from: 0, to: 3 },
  { id: '3-6', label: '3 to 6 months', from: 3, to: 6 },
  { id: '6-12', label: '6 to 12 months', from: 6, to: 12 },
  { id: '12-24', label: '1 to 2 years', from: 12, to: 24 },
  { id: '24+', label: 'Over 2 years', from: 24, to: Infinity },
] as const;
const MONTH_DAYS = 30.4375;
const DAY_MS = 86_400_000;
const day = (s: string) => Date.parse(`${s}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- absence

export interface AbsenceDay { day: string; absent: number; scheduled: number }           // person-days absent without having been planned, person-days scheduled
export interface AbsenceProfile {
  overallPct: number | null; weekdayPct: (number | null)[]; monthPct: { month: string; pct: number }[]; sampleDays: number;
  expectedPct: number | null; expectedByWeekday: (number | null)[]; seasonalFactor: number; note: string;
}
const dow = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;      // Monday = 0

/** Share of scheduled time lost to unplanned absence. The expected rate leans on the last 8 weeks (0.6) and the whole history (0.4), then on how the coming month ran a year ago. */
export function absenceProfile(days: AbsenceDay[], asOf: string, forMonth?: string): AbsenceProfile {
  const clean = days.filter((d) => d.scheduled + d.absent > 0);
  const rate = (rows: AbsenceDay[]) => { const a = rows.reduce((t, r) => t + r.absent, 0), s = rows.reduce((t, r) => t + r.absent + r.scheduled, 0); return s > 0 ? a / s : null; };
  const pct = (x: number | null) => (x === null ? null : r1(x * 100));
  const overall = rate(clean);
  const weekday = Array.from({ length: 7 }, (_, w) => rate(clean.filter((d) => dow(d.day) === w)));
  const byMonth = new Map<string, AbsenceDay[]>();
  for (const d of clean) { const m = d.day.slice(0, 7); byMonth.set(m, [...(byMonth.get(m) ?? []), d]); }
  const monthPct = [...byMonth.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, rows]) => ({ month, pct: r1((rate(rows) ?? 0) * 100) }));
  const cut = iso(day(asOf) - 56 * DAY_MS);
  const recent = rate(clean.filter((d) => d.day > cut && d.day <= asOf));
  const base = recent !== null && overall !== null ? 0.6 * recent + 0.4 * overall : overall;
  const target = forMonth ?? asOf.slice(0, 7);
  const lastYear = `${Number(target.slice(0, 4)) - 1}${target.slice(4)}`;
  const ly = byMonth.get(lastYear), lyRate = ly && ly.length >= 20 ? rate(ly) : null;
  const seasonal = lyRate !== null && overall !== null && overall > 0 ? Math.min(1.5, Math.max(0.7, lyRate / overall)) : 1;
  const expected = base === null ? null : base * seasonal;
  const wdShare = (w: number) => (weekday[w] !== null && overall ? (weekday[w]! / overall) : 1);
  const note = clean.length < 28 ? 'Under four weeks of history: treat the figure as a rough guide.' : lyRate === null ? 'Less than a year of history: no seasonal adjustment.' : `Adjusted by ${r2(seasonal)} for how this month ran a year ago.`;
  return { overallPct: pct(overall), weekdayPct: weekday.map(pct), monthPct, sampleDays: clean.length, expectedPct: pct(expected), expectedByWeekday: weekday.map((_, w) => (expected === null ? null : r1(expected * wdShare(w) * 100))), seasonalFactor: r2(seasonal), note };
}

// ---------------------------------------------------------------- attrition

export interface Person { hire: string | null; end: string | null }
export interface BandRate { id: string; label: string; leavers: number; personYears: number; annualPct: number | null }

/**
 * Leavers per person-year in each tenure band over the window. A person is exposed in a band for the days they were employed in the window and had that much tenure; a leaver counts in the
 * band they were in on their last day. People with no hire date are left out (their tenure is not known), and the count of them is returned so it can be said.
 */
export function attritionCurve(people: Person[], asOf: string, windowDays = 365): { bands: BandRate[]; overallPct: number | null; unknownTenure: number; leavers: number } {
  const w1 = day(asOf), w0 = w1 - windowDays * DAY_MS;
  const exposure = BANDS.map(() => 0), leavers = BANDS.map(() => 0);
  let unknown = 0;
  for (const p of people) {
    if (!p.hire) { unknown++; continue; }
    const hire = day(p.hire), end = p.end ? day(p.end) : Infinity;
    const from = Math.max(hire, w0), to = Math.min(end, w1);
    if (to <= from) continue;
    BANDS.forEach((b, i) => {
      const lo = hire + b.from * MONTH_DAYS * DAY_MS, hi = b.to === Infinity ? Infinity : hire + b.to * MONTH_DAYS * DAY_MS;
      const a = Math.max(from, lo), z = Math.min(to, hi);
      if (z > a) exposure[i] += (z - a) / DAY_MS / 365;
    });
    if (p.end && end >= w0 && end <= w1) {
      const months = (end - hire) / DAY_MS / MONTH_DAYS;
      const i = BANDS.findIndex((b) => months >= b.from && months < b.to);
      leavers[i === -1 ? BANDS.length - 1 : i]++;
    }
  }
  const bands = BANDS.map((b, i) => ({ id: b.id, label: b.label, leavers: leavers[i], personYears: r2(exposure[i]), annualPct: exposure[i] > 0.05 ? r1((leavers[i] / exposure[i]) * 100) : null }));
  const totalExp = exposure.reduce((t, x) => t + x, 0), totalLeft = leavers.reduce((t, x) => t + x, 0);
  return { bands, overallPct: totalExp > 0.05 ? r1((totalLeft / totalExp) * 100) : null, unknownTenure: unknown, leavers: totalLeft };
}

/** The yearly leaving rate for someone with this many months of tenure: their band's rate, or the overall rate where the band has too little data to say. */
export function hazardAt(months: number, curve: { bands: BandRate[]; overallPct: number | null }): number {
  const i = BANDS.findIndex((b) => months >= b.from && months < b.to);
  const band = curve.bands[i === -1 ? BANDS.length - 1 : i];
  return (band?.annualPct ?? curve.overallPct ?? 0) / 100;
}

// ---------------------------------------------------------------- hiring classes

export interface HiringClass { id?: string; name: string; start: string; size: number; trainingWeeks: number; rampWeeks: number; startProductivityPct: number; trainingDropoutPct: number }

/** Productive share (0..1) of a new hire `weeks` weeks after the class starts: nothing while training, then a straight line from the starting productivity to 100% over the ramp. */
export function productivityAt(c: Pick<HiringClass, 'trainingWeeks' | 'rampWeeks' | 'startProductivityPct'>, weeks: number): number {
  if (weeks < c.trainingWeeks) return 0;
  if (c.rampWeeks <= 0) return 1;
  const into = weeks - c.trainingWeeks;
  return into >= c.rampWeeks ? 1 : (c.startProductivityPct + (100 - c.startProductivityPct) * (into / c.rampWeeks)) / 100;
}

/** Productive full-time people from a class in a calendar month (average over its days), after those who drop out of training and the yearly leaving rate afterwards. */
export function classFte(c: HiringClass, month: string, annualLeaving = 0): number {
  const m0 = day(`${month}-01`), next = new Date(m0); next.setUTCMonth(next.getUTCMonth() + 1);
  const days = Math.round((next.getTime() - m0) / DAY_MS);
  const survive = 1 - c.trainingDropoutPct / 100;
  let sum = 0;
  for (let i = 0; i < days; i++) {
    const t = m0 + i * DAY_MS, w = (t - day(c.start)) / DAY_MS / 7;
    if (w < 0) continue;
    const afterTraining = Math.max(0, w - c.trainingWeeks) / 52;
    sum += productivityAt(c, w) * Math.pow(1 - Math.min(0.95, annualLeaving), afterTraining);
  }
  return (c.size * survive * sum) / days;
}

// ---------------------------------------------------------------- projection

export interface Month { month: string; needFte: number }
export interface PlanRow { month: string; needFte: number; currentFte: number; classFte: number; totalFte: number; gapFte: number; leaversThisMonth: number }

const addMonths = (m: string, n: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

/**
 * Month by month, the people we have (each aged and thinned by the yearly leaving rate of the tenure band they are in) plus what the classes give, against what is needed.
 * `people` are the current people with their tenure in months and their share of a full-time person.
 */
export function projectPlan(a: { months: Month[]; people: { tenureMonths: number; fte: number }[]; curve: { bands: BandRate[]; overallPct: number | null }; classes: HiringClass[]; absencePct?: number }): PlanRow[] {
  const survivors = a.people.map((p) => ({ ...p, alive: 1 }));
  const flat = (a.curve.overallPct ?? 0) / 100;
  const abs = 1 - (a.absencePct ?? 0) / 100;       // only when the need does not already include absence
  const first = a.months[0]?.month;
  return a.months.map((m, k) => {
    let leavers = 0;
    if (k > 0) for (const p of survivors) { const h = hazardAt(p.tenureMonths + k, a.curve); const lose = p.alive * (1 - Math.pow(1 - Math.min(0.95, h), 1 / 12)); p.alive -= lose; leavers += lose * p.fte; }
    const current = survivors.reduce((t, p) => t + p.alive * p.fte, 0) * abs;
    const cls = a.classes.reduce((t, c) => t + classFte(c, m.month, flat), 0) * abs;
    return { month: m.month, needFte: r1(m.needFte), currentFte: r1(current), classFte: r1(cls), totalFte: r1(current + cls), gapFte: r1(current + cls - m.needFte), leaversThisMonth: r1(leavers) };
  }).map((r, i) => (a.months[i].month === first ? { ...r, leaversThisMonth: 0 } : r));
}

export interface Suggestion { start: string; size: number; coversMonth: string; why: string }

/**
 * The classes that would close the shortfalls: for each month still short (earliest first), a class sized for what it will give that month (after dropouts, ramp and leavers), started early enough
 * to have finished training by then. Classes already planned are counted, and each suggestion is counted for the months after it.
 */
export function suggestClasses(a: { months: Month[]; people: { tenureMonths: number; fte: number }[]; curve: { bands: BandRate[]; overallPct: number | null }; classes: HiringClass[]; template: Omit<HiringClass, 'name' | 'start' | 'size'>; today: string; maxSize?: number }): Suggestion[] {
  const out: Suggestion[] = [];
  const classes = [...a.classes];
  const flat = (a.curve.overallPct ?? 0) / 100;
  for (let guard = 0; guard < a.months.length * 2; guard++) {
    const rows = projectPlan({ months: a.months, people: a.people, curve: a.curve, classes });
    const short = rows.find((r) => r.gapFte < -0.5);
    if (!short) break;
    const monthStart = `${short.month}-01`;
    const lead = (a.template.trainingWeeks + 1) * 7 * DAY_MS;
    let start = iso(Math.max(day(a.today), day(monthStart) - lead));
    const probe: HiringClass = { ...a.template, name: 'probe', start, size: 1 };
    const perHead = classFte(probe, short.month, flat);
    if (perHead <= 0.01) { out.push({ start, size: 0, coversMonth: short.month, why: 'Too late for a class to be productive by then: cover this month with overtime or other help.' }); classes.push({ ...probe, size: 0 }); continue; }
    const size = Math.min(a.maxSize ?? 200, Math.ceil(-short.gapFte / perHead));
    classes.push({ ...a.template, name: `Suggested ${out.length + 1}`, start, size });
    out.push({ start, size, coversMonth: short.month, why: `Short by ${r1(-short.gapFte)} people in ${short.month}; each hire gives about ${r2(perHead)} of a full-time person by then.` });
    if (out.length >= 12) break;
  }
  return out.filter((s) => s.size > 0 || s.why.startsWith('Too late'));
}

export const monthsFrom = (from: string, n: number): string[] => Array.from({ length: n }, (_, i) => addMonths(from, i));
