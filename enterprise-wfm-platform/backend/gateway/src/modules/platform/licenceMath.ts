/**
 * The rules for moving a licence from one plan to another. No database here.
 *
 * Extras are what a customer has ON TOP of their plan (extra seats or modules granted on request, or agreed by us). They stay when the plan changes.
 * They are recorded on the licence when they are granted: they cannot be worked out afterwards by subtracting the plan, because a licence's own limits can
 * sit below its plan's.
 */
export interface Limits { maxEmployees: number; maxUsers: number; maxSites: number; maxWorkspaces: number; modules: string[] }
export interface PlanLimits { isCustom: boolean; seatsMax: number; maxUsers: number; maxSites: number; maxWorkspaces: number; modules: string[] }
export type Extras = Limits;

const over = (have: number, base: number) => Math.max(0, have - base);

/** As stored, with anything missing read as nothing extra. */
export const readExtras = (stored: Partial<Extras> | null | undefined): Extras => ({
  maxEmployees: stored?.maxEmployees ?? 0, maxUsers: stored?.maxUsers ?? 0, maxSites: stored?.maxSites ?? 0, maxWorkspaces: stored?.maxWorkspaces ?? 0, modules: [...(stored?.modules ?? [])].sort(),
});

/**
 * Extras after we edit a licence by hand: for each limit we typed, what is above the plan is the extra; what we did not touch keeps what was recorded.
 * A negotiated plan has no standard limits, so nothing on it is an extra.
 */
export function extrasAfterEdit(recorded: Extras, typed: Partial<Limits>, plan: PlanLimits): Extras {
  if (plan.isCustom) return readExtras(null);
  return {
    maxEmployees: typed.maxEmployees === undefined ? recorded.maxEmployees : over(typed.maxEmployees, plan.seatsMax),
    maxUsers: typed.maxUsers === undefined ? recorded.maxUsers : over(typed.maxUsers, plan.maxUsers),
    maxSites: typed.maxSites === undefined ? recorded.maxSites : over(typed.maxSites, plan.maxSites),
    maxWorkspaces: typed.maxWorkspaces === undefined ? recorded.maxWorkspaces : over(typed.maxWorkspaces, plan.maxWorkspaces),
    modules: typed.modules === undefined ? recorded.modules : typed.modules.filter((m) => !plan.modules.includes(m)).sort(),
  };
}

/** The target plan with the extras on top: what the licence would hold after the move. A module the new plan already includes is not listed as kept. */
export function withExtras<P extends PlanLimits>(target: P, extras: Extras): { plan: P; kept: Extras } {
  const modules = extras.modules.filter((m) => !target.modules.includes(m));
  const kept = { ...extras, modules };
  return {
    plan: { ...target, seatsMax: target.seatsMax + kept.maxEmployees, maxUsers: target.maxUsers + kept.maxUsers, maxSites: target.maxSites + kept.maxSites, maxWorkspaces: target.maxWorkspaces + kept.maxWorkspaces, modules: [...target.modules, ...modules] },
    kept,
  };
}

/** Anything the customer has now and would have less of afterwards. Such a change waits for the end of the term they paid for. */
export function takesAway(now: Limits, after: PlanLimits): boolean {
  return after.seatsMax < now.maxEmployees || after.maxUsers < now.maxUsers || after.maxSites < now.maxSites || after.maxWorkspaces < now.maxWorkspaces
    || now.modules.some((m) => !after.modules.includes(m));
}

const MODULE_NAMES: Record<string, string> = {
  FORECASTING: 'Forecasting', SCHEDULING: 'Scheduling', INTRADAY: 'Intraday', ADHERENCE: 'Adherence', TIME_OFF: 'Time off',
  SHIFT_BIDDING: 'Shift bidding', EMPLOYEE_SELF_SERVICE: 'Employee self-service', REPORTING: 'Reporting', AI_COPILOT: 'AI assistant',
};

/** "+25 employee seats, +2 sites, Reporting"; empty when there is nothing extra. */
export function describeExtras(e: Extras): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => { if (n > 0) parts.push(`+${n} ${n === 1 ? one : many}`); };
  add(e.maxEmployees, 'employee seat', 'employee seats');
  add(e.maxUsers, 'user account', 'user accounts');
  add(e.maxSites, 'site', 'sites');
  add(e.maxWorkspaces, 'workspace', 'workspaces');
  for (const m of e.modules) parts.push(MODULE_NAMES[m] ?? m);
  return parts.join(', ');
}
