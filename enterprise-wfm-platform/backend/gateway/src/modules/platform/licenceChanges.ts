/**
 * Changing a licence: what a move would give, applying it, scheduling one that takes something away for the end of the term, and the history of every change.
 */
import { raw } from '../../db.ts';
import { describeExtras, extrasAfterEdit, readExtras, takesAway, withExtras, type Extras, type Limits } from './licenceMath.ts';
import { ALL_MODULES, forget, getPlan, usageOf, whyNotFit, type PlanRow } from './plans.ts';
import { notifyPlatformAdmins } from './settings.ts';

export interface Snapshot extends Limits {
  id: string; tenantId: string; planTier: string; gracePeriodDays: number; endDate: Date; status: string;
  customTerms: boolean; customReason: string; pendingPlan: string | null; pendingFrom: Date | null;
  extras: Partial<Extras> | null;
}

export async function snapshot(licenceId: string): Promise<Snapshot | null> {
  const [l] = await raw<any>(
    `SELECT l.*, (SELECT coalesce(array_agg(module_code ORDER BY module_code), '{}') FROM wfm.license_modules m WHERE m.license_id = l.id AND m.enabled) AS modules
     FROM wfm.licenses l WHERE l.id = $1`, [licenceId]);
  return l ?? null;
}

export type Actor = { kind: 'PROVIDER' | 'CUSTOMER' | 'SYSTEM'; name: string };
export const SYSTEM: Actor = { kind: 'SYSTEM', name: 'System' };

const terms = (s: Snapshot) => ({ plan: s.planTier, maxEmployees: s.maxEmployees, maxUsers: s.maxUsers, maxSites: s.maxSites, maxWorkspaces: s.maxWorkspaces, gracePeriodDays: s.gracePeriodDays, modules: s.modules, endDate: s.endDate, status: s.status });

/** Write down what the licence holds now, next to what it held before (null for a new licence). */
export async function recordHistory(licenceId: string, before: Snapshot | null, action: string, actor: Actor, note = '', toPlan?: string): Promise<void> {
  const after = await snapshot(licenceId);
  if (!after) return;
  await raw(
    `INSERT INTO wfm.license_history (tenant_id, license_id, action, from_plan, to_plan, before_terms, after_terms, actor_kind, actor_name, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [after.tenantId, licenceId, action, before?.planTier ?? null, toPlan ?? after.planTier, before ? JSON.stringify(terms(before)) : null, JSON.stringify(terms(after)), actor.kind, actor.name, note]);
}

/** Something was granted on top of the plan: remember it. */
export async function addExtra(licenceId: string, what: Partial<Extras>): Promise<void> {
  const licence = await snapshot(licenceId);
  if (!licence) return;
  const have = readExtras(licence.extras), add = readExtras(what);
  const next: Extras = { maxEmployees: have.maxEmployees + add.maxEmployees, maxUsers: have.maxUsers + add.maxUsers, maxSites: have.maxSites + add.maxSites, maxWorkspaces: have.maxWorkspaces + add.maxWorkspaces, modules: [...new Set([...have.modules, ...add.modules])].sort() };
  await raw('UPDATE wfm.licenses SET extras = $2 WHERE id = $1', [licenceId, JSON.stringify(next)]);
}

/** We typed limits onto a licence by hand: what is above its plan is now an extra. */
export async function recordTypedExtras(licenceId: string, typed: Partial<Limits>): Promise<void> {
  const licence = await snapshot(licenceId);
  const plan = licence ? await getPlan(licence.planTier) : null;
  if (!licence || !plan) return;
  await raw('UPDATE wfm.licenses SET extras = $2 WHERE id = $1', [licenceId, JSON.stringify(extrasAfterEdit(readExtras(licence.extras), typed, plan))]);
}

export interface Move { effective: PlanRow; kept: Extras; keptText: string; /** the day it would start, when it has to wait; null when it applies at once */ from: Date | null }

export async function planMove(licence: Snapshot, target: PlanRow): Promise<Move> {
  const { plan: effective, kept } = withExtras(target, readExtras(licence.extras));
  const waits = takesAway(licence, effective) && new Date(licence.endDate) > new Date();
  return { effective, kept, keptText: describeExtras(kept), from: waits ? new Date(licence.endDate) : null };
}

/** Put the licence on the plan now, keeping its extras. Dates and the licence key stay. Any change that was waiting is dropped. */
export async function applyPlanToLicence(licenceId: string, tenantId: string, target: PlanRow): Promise<Move> {
  const licence = (await snapshot(licenceId))!;
  const move = await planMove(licence, target);
  const p = move.effective;
  await raw(
    `UPDATE wfm.licenses SET plan_tier = $2, max_users = $3, max_sites = $4, max_workspaces = $5, grace_period_days = $6, max_employees = $7,
            custom_terms = $8, custom_reason = $9, pending_plan = NULL, pending_from = NULL, updated_at = now() WHERE id = $1`,
    [licenceId, p.code, p.maxUsers, p.maxSites, p.maxWorkspaces, p.gracePeriodDays, p.seatsMax, !!move.keptText, move.keptText ? `Carried over: ${move.keptText}` : '']);
  for (const m of ALL_MODULES) {
    await raw(
      `INSERT INTO wfm.license_modules (license_id, tenant_id, module_code, enabled) VALUES ($1, $2, $3, $4)
       ON CONFLICT (license_id, module_code) DO UPDATE SET enabled = $4`, [licenceId, tenantId, m, p.modules.includes(m)]);
  }
  await forget(tenantId);
  return move;
}

/** An approved plan change: applied at once when it only adds, otherwise at the end of the term. */
export async function approvePlanChange(licenceId: string, tenantId: string, target: PlanRow, actor: Actor, note: string): Promise<{ scheduledFor: Date | null }> {
  const before = (await snapshot(licenceId))!;
  const move = await planMove(before, target);
  if (move.from) {
    await raw('UPDATE wfm.licenses SET pending_plan = $2, pending_from = $3, updated_at = now() WHERE id = $1', [licenceId, target.code, move.from]);
    await recordHistory(licenceId, before, 'CHANGE_SCHEDULED', actor, note, target.code);
    await forget(tenantId);
    return { scheduledFor: move.from };
  }
  await applyPlanToLicence(licenceId, tenantId, target);
  await recordHistory(licenceId, before, 'PLAN_CHANGED', actor, [note, move.keptText && `Extras kept: ${move.keptText}`].filter(Boolean).join('. '));
  return { scheduledFor: null };
}

/** Drop a change that has not started yet. False when there was none. */
export async function cancelScheduled(licenceId: string, actor: Actor): Promise<boolean> {
  const before = await snapshot(licenceId);
  if (!before?.pendingPlan) return false;
  await raw('UPDATE wfm.licenses SET pending_plan = NULL, pending_from = NULL, updated_at = now() WHERE id = $1', [licenceId]);
  await recordHistory(licenceId, before, 'CHANGE_CANCELLED', actor, '', before.pendingPlan);
  await forget(before.tenantId);
  return true;
}

/** Start the changes whose day has come. What the customer uses is checked again: if it no longer fits, they stay where they are and we are told. */
export async function applyDueChanges(now = new Date()): Promise<{ applied: number; refused: number }> {
  const due = await raw<any>('SELECT id FROM wfm.licenses WHERE pending_plan IS NOT NULL AND pending_from <= $1', [now]);
  let applied = 0, refused = 0;
  for (const row of due) {
    const before = await snapshot(row.id);
    if (!before?.pendingPlan) continue;
    // claimed first, so that two processes cannot both apply it
    const claimed = await raw<any>('UPDATE wfm.licenses SET pending_plan = NULL, pending_from = NULL WHERE id = $1 AND pending_plan = $2 RETURNING id', [row.id, before.pendingPlan]);
    if (!claimed.length) continue;
    const target = await getPlan(before.pendingPlan);
    const problems = target ? whyNotFit((await planMove(before, target)).effective, await usageOf(before.tenantId, before.maxEmployees)) : ['The plan no longer exists.'];
    if (!target || problems.length) {
      await recordHistory(row.id, before, 'CHANGE_NOT_APPLIED', SYSTEM, problems.join(' '), before.pendingPlan);
      await forget(before.tenantId);
      const [org] = await raw<any>('SELECT name FROM wfm.tenants WHERE id = $1', [before.tenantId]);
      void notifyPlatformAdmins(`Plan change not applied for ${org?.name ?? 'a customer'}`, `The scheduled move to ${before.pendingPlan} was not applied, so they stay on ${before.planTier}.\n\n${problems.join(' ')}`);
      refused++;
      continue;
    }
    const move = await applyPlanToLicence(row.id, before.tenantId, target);
    await recordHistory(row.id, before, 'PLAN_CHANGED', SYSTEM, ['Scheduled change', move.keptText && `Extras kept: ${move.keptText}`].filter(Boolean).join('. '));
    applied++;
  }
  return { applied, refused };
}

let timer: NodeJS.Timeout | null = null;
export function startLicenceChanges(every = 10 * 60_000) {
  if (timer) return;
  const run = () => { applyDueChanges().catch((e) => console.error('[licence-changes]', (e as Error).message)); };
  timer = setInterval(run, every); timer.unref();
  run();
}
export function stopLicenceChanges() { if (timer) clearInterval(timer); timer = null; }
