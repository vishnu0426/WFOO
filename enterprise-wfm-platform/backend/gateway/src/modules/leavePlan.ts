/**
 * Planning leave across the year, and bidding for it. Pure functions, no database, tested alone.
 *
 *   weekAllowance   how many people can be off in a week without going short: the people we have, less the people the forecast needs plus a safety margin, and never more than a set share of the team
 *   leaveWeeks      the weeks of a year (starting on the group's pay-week day) with need, people, booked leave, what is still open and a state
 *   awardBids       a vacation bidding round: people take turns in order (by length of service by default), each ranked choice is granted if its weeks still have room and the person has picks left
 */
export type WeekState = 'OPEN' | 'LIMITED' | 'FULL' | 'OVER';
export interface WeekIn { week: string; needFte: number | null; bookedPeople: number }
export interface WeekOut { week: string; needFte: number | null; peopleOnTeam: number; allowedOff: number; booked: number; remaining: number; state: WeekState }

export interface AllowanceRules { peopleFte: number; people: number; marginPct: number; maxOffPct: number }

/** The most people who can be off in a week: what is spare after the forecast's need and a margin, capped at a share of the team; with no forecast, just the share. At least 0. */
export function weekAllowance(needFte: number | null, r: AllowanceRules): number {
  const cap = Math.floor((r.people * r.maxOffPct) / 100 + 1e-9);
  if (needFte === null) return Math.max(0, cap);
  const spare = Math.floor(r.peopleFte - needFte * (1 + r.marginPct / 100) + 1e-9);
  return Math.max(0, Math.min(cap, spare));
}

export function leaveWeeks(weeks: WeekIn[], r: AllowanceRules): WeekOut[] {
  return weeks.map((w) => {
    const allowed = weekAllowance(w.needFte, r), remaining = allowed - w.bookedPeople;
    const state: WeekState = w.bookedPeople > allowed ? 'OVER' : remaining === 0 ? 'FULL' : remaining <= Math.max(1, Math.floor(allowed * 0.25)) ? 'LIMITED' : 'OPEN';
    return { week: w.week, needFte: w.needFte, peopleOnTeam: r.people, allowedOff: allowed, booked: w.bookedPeople, remaining, state };
  });
}

// ---------------------------------------------------------------- bidding

export interface Bidder { id: string; hire: string | null; name: string }
export interface Pick { employeeId: string; rank: number; weeks: string[] }                   // a pick is one or more whole weeks, named by the first day of each
export interface Award { employeeId: string; rank: number; weeks: string[] }
export interface Denial { employeeId: string; rank: number; weeks: string[]; why: string }

/** Order people take their turn in: longest service first (no hire date last), ties by name, or a fixed shuffle for a lottery round. */
export function turnOrder(people: Bidder[], by: 'SENIORITY' | 'LOTTERY', seed = 1): Bidder[] {
  if (by === 'SENIORITY') return [...people].sort((a, b) => (a.hire ?? '9999') < (b.hire ?? '9999') ? -1 : (a.hire ?? '9999') > (b.hire ?? '9999') ? 1 : a.name.localeCompare(b.name));
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const out = [...people].sort((a, b) => a.id.localeCompare(b.id));
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/**
 * Grant picks in turn order. A person's picks are tried best first; one is granted when every week in it still has room (allowed minus already granted and already booked) and the person has not
 * reached their limit of weeks. A denied pick says why, so a person can see whether it was full or they had used their weeks.
 */
export function awardBids(a: { order: Bidder[]; picks: Pick[]; allowed: Record<string, number>; alreadyBooked: Record<string, number>; maxWeeksPerPerson: number; alreadyHad?: Record<string, string[]> }): { awards: Award[]; denials: Denial[]; used: Record<string, number> } {
  const used: Record<string, number> = {};
  const room = (w: string) => (a.allowed[w] ?? 0) - (a.alreadyBooked[w] ?? 0) - (used[w] ?? 0);
  const awards: Award[] = [], denials: Denial[] = [];
  for (const person of a.order) {
    const mine = a.picks.filter((p) => p.employeeId === person.id).sort((x, y) => x.rank - y.rank);
    const had = new Set(a.alreadyHad?.[person.id] ?? []);
    let weeksGot = 0;
    for (const p of mine) {
      const weeks = [...new Set(p.weeks)].sort();
      if (weeksGot + weeks.length > a.maxWeeksPerPerson) { denials.push({ employeeId: person.id, rank: p.rank, weeks, why: `This would take you over your ${a.maxWeeksPerPerson} weeks.` }); continue; }
      const clash = weeks.find((w) => had.has(w));
      if (clash) { denials.push({ employeeId: person.id, rank: p.rank, weeks, why: `You already have leave in the week of ${clash}.` }); continue; }
      const full = weeks.find((w) => room(w) <= 0);
      if (full) { denials.push({ employeeId: person.id, rank: p.rank, weeks, why: `The week of ${full} was already full.` }); continue; }
      for (const w of weeks) { used[w] = (used[w] ?? 0) + 1; had.add(w); }
      weeksGot += weeks.length;
      awards.push({ employeeId: person.id, rank: p.rank, weeks });
    }
  }
  return { awards, denials, used };
}

/** The first day of each week of a year, starting from the first `weekStart` day (0 = Monday) on or after 1 January and stopping before the next year's first such day. */
export function weekStarts(year: number, weekStart = 0): string[] {
  const d = new Date(Date.UTC(year, 0, 1));
  while (((d.getUTCDay() + 6) % 7) !== weekStart) d.setUTCDate(d.getUTCDate() + 1);
  const out: string[] = [];
  while (d.getUTCFullYear() === year) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 7); }
  return out;
}

export const weekOf = (isoDay: string, weekStart = 0): string => {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (((d.getUTCDay() + 6) % 7) - weekStart + 7) % 7);
  return d.toISOString().slice(0, 10);
};
export const addDaysIso = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
