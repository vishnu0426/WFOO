/**
 * Address bar <-> screen. Every screen has its own URL, /<module>/<section> (for example /workforce/employees,
 * /workforce/teams, /scheduling/generate-schedule), so a screen can be bookmarked, shared and reloaded, and the
 * browser's back and forward buttons work. Plain History API: no router library.
 */

export const MODULES = ['overview', 'workforce', 'forecasting', 'scheduling', 'intraday', 'reports', 'configuration', 'data-management', 'audit', 'administration', 'profile'] as const;
export type ModuleId = (typeof MODULES)[number];

/** The section a module opens on: the first item under it in the sidebar. */
export const DEFAULT_SUB: Record<ModuleId, string> = {
  overview: '', workforce: 'employees', forecasting: 'forecast-dashboard', scheduling: 'schedule-timeline', intraday: 'live-coverage',
  reports: 'report-library', configuration: 'wfm-groups', 'data-management': 'staged-imports', audit: '', administration: 'workspaces', profile: '',
};

/** Where signing in, signing out and a bare "/" land: the Overview. */
export const HOME = { module: 'overview' as ModuleId, sub: DEFAULT_SUB.overview };

export const toPath = (module: string, sub?: string) => `/${module}${sub ? `/${sub}` : ''}`;

export function fromPath(pathname: string): { module: ModuleId; sub: string } {
  const [m, s] = pathname.split('/').filter(Boolean);
  if (!m || !(MODULES as readonly string[]).includes(m)) return HOME;
  const module = m as ModuleId;
  if (module === 'workforce' && s === 'site-loans') return { module, sub: 'cross-site-cover' };   // the old address of Cross-Site Cover
  if (module === 'configuration' && s === 'sites-skills') return { module, sub: 'organisation' };   // sites moved to Organisation; a group's skills are on the group
  if (module === 'configuration' && s === 'holiday-calendar') return { module, sub: 'work-calendar' };   // the old address of the Work Calendar
  return { module, sub: s || DEFAULT_SUB[module] };
}
