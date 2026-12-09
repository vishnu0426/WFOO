/** The words under the timetable form: what will happen, said back before it is saved, and why the button is not ready yet. */
export interface Planned { name: string; rangeLabel: string; frequency: string; dayOfWeek: number; dayOfMonth: number; hour: number; zone: string; format: string; emails: number; roles: string[]; webhook: boolean }

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const AS: Record<string, string> = { XLSX: 'Excel', CSV: 'CSV', PDF: 'PDF', BOTH: 'CSV and PDF' };
const join = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

export function summary(p: Planned): string {
  const when = p.frequency === 'DAILY' ? 'every day' : p.frequency === 'WEEKLY' ? `every ${DAYS[p.dayOfWeek]}` : `on day ${p.dayOfMonth} of each month`;
  const to = [p.emails ? `${p.emails} email ${p.emails === 1 ? 'address' : 'addresses'}` : '', p.roles.length ? `everyone in ${join(p.roles)}` : '', p.webhook ? 'a Teams or Slack notice' : ''].filter(Boolean);
  const range = p.rangeLabel ? ` for ${p.rangeLabel.replace(/^./, (c) => c.toLowerCase())}` : '';
  return `${p.name.trim() || 'This report'}${range}, ${when} at ${String(p.hour).padStart(2, '0')}:00 (${p.zone}), as ${AS[p.format] ?? p.format}${to.length ? `, to ${join(to)}` : ''}.`;
}

/** Why it cannot be scheduled yet, or an empty string when it can. */
export function notReady(p: Planned): string {
  if (p.name.trim().length < 2) return 'Give it a name of at least 2 characters.';
  if (!p.emails && !p.roles.length && !p.webhook) return 'Add at least one recipient to schedule it.';
  return '';
}
