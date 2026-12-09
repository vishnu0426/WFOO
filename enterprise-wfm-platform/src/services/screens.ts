/**
 * What a person needs to be allowed to see each screen. The menu and the screen itself both read this list, so a role's permissions decide what is shown.
 * (The server checks every request on its own; this only stops people being offered screens that would refuse them.)
 * An entry holds the permissions any ONE of which is enough; an empty list means everyone who can sign in. A test fails when a menu item has no entry.
 */
export const SCREEN_NEEDS: Record<string, string[]> = {
  overview: [],
  'workforce/employees': ['workforce:read'], 'workforce/teams': ['workforce:read'], 'workforce/cross-site-cover': ['workforce:read'], 'workforce/org-chart': ['workforce:read'],
  'workforce/skills': ['workforce:read'], 'workforce/availability': ['workforce:read'], 'workforce/time-off': ['workforce:read', 'requests:approve'], 'workforce/attendance': ['workforce:read'], 'workforce/payroll': ['workforce:read'],
  'forecasting/forecast-dashboard': ['forecast:read'], 'forecasting/all-forecasts': ['forecast:read'], 'forecasting/forecast-builder': ['forecast:read'], 'forecasting/adjustments': ['forecast:read'],
  'forecasting/scenarios': ['forecast:read'], 'forecasting/capacity-plan': ['forecast:read'], 'forecasting/accuracy-heatmap': ['forecast:read'],
  'scheduling/schedule-timeline': ['schedule:read'], 'scheduling/generate-schedule': ['schedule:generate'], 'scheduling/year-plan': ['schedule:read'], 'scheduling/schedule-quality': ['schedule:read'],
  'scheduling/shift-templates': ['schedule:read', 'config:read'], 'scheduling/all-schedules': ['schedule:read'], 'scheduling/multi-site': ['schedule:read'], 'scheduling/rotations': ['schedule:read'],
  'scheduling/shift-swaps': ['schedule:read', 'requests:approve'], 'scheduling/vto-overtime': ['schedule:read'], 'scheduling/shift-bidding': ['schedule:read'], 'scheduling/schedule-compare': ['schedule:read'], 'scheduling/schedule-replay': ['schedule:read'],
  'intraday/live-coverage': ['intraday:read'], 'intraday/adherence': ['intraday:read'], 'intraday/break-optimizer': ['intraday:read'], 'intraday/ai-recommendations': ['intraday:read'],
  'reports/report-library': ['report:read'], 'reports/report-builder': ['report:build'], 'reports/report-data': ['report:bi'],
  'configuration/organisation': ['config:read'], 'configuration/wfm-groups': ['config:read'], 'configuration/activities': ['config:read'], 'configuration/scheduling-rules': ['config:read'], 'configuration/work-calendar': ['config:read'],
  'configuration/integration-station': ['config:read'], 'configuration/hr-system': ['config:read'], 'configuration/compliance-packs': ['config:read'], 'configuration/self-service-rules': ['config:read'], 'configuration/rta-mapping': ['config:read'], 'configuration/optimization-objectives': ['config:read'],
  'data-management/staged-imports': ['data:read'], 'data-management/data-quality': ['data:read'], 'data-management/scheduled-syncs': ['data:read'],
  audit: ['audit:read'],
  profile: [],
  'administration/workspaces': ['workspace:read', 'organization:read'], 'administration/users': ['users:read'], 'administration/roles': ['users:read'], 'administration/api-access': ['users:read'],
  'administration/alerts-reports': ['config:read'], 'administration/license': ['organization:read', 'users:read'],
};

export const screenKey = (module: string, sub?: string) => (sub && SCREEN_NEEDS[`${module}/${sub}`] !== undefined ? `${module}/${sub}` : module);

/** Whether this person may be shown the screen. A screen with no entry (an old address, say) is left to the server to guard. */
export function canSee(module: string, sub: string | undefined, can: (permission: string) => boolean): boolean {
  const needs = SCREEN_NEEDS[screenKey(module, sub)];
  return !needs || needs.length === 0 || needs.some(can);
}
