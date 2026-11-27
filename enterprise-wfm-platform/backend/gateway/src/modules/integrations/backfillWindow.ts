/**
 * How far back "Load history" reads. The person picks a start day (up to two years back); without one, the connector's own
 * "weeks" setting is used (8 if it has none). Pure, so the limits are tested without a database.
 */
export const MAX_BACKFILL_DAYS = 730;

const addDays = (iso: string, n: number) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);

/** The first day to read, or an error in plain words. */
export function backfillStart(today: string, fromDay: string | undefined, weeks: number): { start: string } | { error: string } {
  if (fromDay === undefined) return { start: addDays(today, -Math.max(1, Math.min(weeks, Math.floor(MAX_BACKFILL_DAYS / 7))) * 7) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || addDays(fromDay, 0) !== fromDay)   // 2025-02-30 would roll over to March, so it is not a date
    return { error: `'${fromDay}' is not a date. Use year-month-day, for example 2025-01-31.` };
  if (fromDay > today) return { error: 'The start day is in the future. History is read up to today, so choose a day in the past.' };
  const back = daysBetween(fromDay, today);
  if (back > MAX_BACKFILL_DAYS) return { error: `That is ${back.toLocaleString()} days back. History can be loaded for up to 2 years (${MAX_BACKFILL_DAYS} days) at a time; choose a later start day, or load the older part from a file.` };
  return { start: fromDay };
}

/** "the last 8 weeks" for a whole number of weeks, else "since 2025-03-02": what the run's message says it read. */
export function backfillLabel(today: string, start: string): string {
  const days = daysBetween(start, today);
  return days % 7 === 0 && days > 0 ? `the last ${days / 7} week${days === 7 ? '' : 's'}` : `since ${start}`;
}
