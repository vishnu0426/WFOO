/** Today in the organisation's time zone (the one the header shows), as YYYY-MM-DD. The UTC date is a different day for part of every day away from Greenwich. */
import { getStoredSession } from './api';

export function orgToday(addDays = 0): string {
  const at = new Date(Date.now() + addDays * 864e5), zone = getStoredSession()?.tenant.timezone;
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); }
  catch { return at.toISOString().slice(0, 10); }
}
