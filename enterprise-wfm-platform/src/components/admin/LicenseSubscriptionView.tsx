import React, { useState } from 'react';
import { Waiting } from '../common/loading';
import {
  ShieldCheck,
  Users,
  UserCheck,
  Building2,
  Calendar,
  AlertTriangle,
  Clock,
  CheckCircle2,
  XCircle,
  Plus,
  ArrowUpRight,
  Sparkles,
  Info,
  RefreshCw,
  X,
  Check,
  TrendingUp,
  CalendarDays,
  Activity,
  Target,
  CalendarCheck,
  Repeat,
  Smartphone,
  BarChart3,
  type LucideIcon,
} from 'lucide-react';
import { api, LicenseUsageReport, LicenseCapacityRequest } from '../../services/api';
import { PlanChangeModal } from './PlanChangeModal';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Field, Input } from '../forecasting/ui';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
const MODULE_META: Record<string, { label: string; desc: string; icon: LucideIcon }> = {
  FORECASTING: { label: 'Forecasting', desc: 'Forecasts from your history, with what-if scenarios', icon: TrendingUp },
  SCHEDULING: { label: 'Scheduling', desc: 'Builds schedules from the forecast and your rules', icon: CalendarDays },
  INTRADAY: { label: 'Intraday & RTA', desc: 'Live coverage, break optimisation and real-time monitoring', icon: Activity },
  ADHERENCE: { label: 'Real-time adherence', desc: 'Live agent status, state mapping and alerts', icon: Target },
  TIME_OFF: { label: 'Time off', desc: 'Allowances, blackout rules and approvals', icon: CalendarCheck },
  SHIFT_BIDDING: { label: 'Shift bidding and swaps', desc: 'Bidding rounds, shift giveaways and trades', icon: Repeat },
  EMPLOYEE_SELF_SERVICE: { label: 'Employee self-service', desc: 'Mobile and web app for your people', icon: Smartphone },
  REPORTING: { label: 'Reporting', desc: 'Dashboards, shrinkage and payroll exports', icon: BarChart3 },
  AI_COPILOT: { label: 'AI assistant', desc: 'Suggests schedule repairs and intraday actions', icon: Sparkles },
};
const fmtDate = (d: string | Date) => new Date(d).toLocaleDateString(loc('en-GB'), { day: 'numeric', month: 'short', year: 'numeric' });
const num = (n: number) => n.toLocaleString(loc());
const planName = (tier: string) => (tier === 'CUSTOM' ? 'Custom plan' : tier.split('_').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(' '));
type HistoryRow = { id: string; changedAt: string; action: string; fromPlan: string | null; toPlan: string | null; actorKind: 'PROVIDER' | 'CUSTOMER' | 'SYSTEM'; actorName: string; note: string };
const CHANGE: Record<string, (h: HistoryRow) => string> = {
  LICENCE_ISSUED: (h) => `Licence issued on ${planName(h.toPlan ?? '')}`,
  LICENCE_EDITED: (h) => (h.fromPlan && h.fromPlan !== h.toPlan ? `Moved from ${planName(h.fromPlan)} to ${planName(h.toPlan ?? '')}` : 'Licence updated'),
  PLAN_CHANGED: (h) => `Moved from ${planName(h.fromPlan ?? '')} to ${planName(h.toPlan ?? '')}`,
  PLAN_UPDATED: (h) => `${planName(h.toPlan ?? '')} plan updated`,
  EXTRA_ADDED: () => 'Extra added',
  CHANGE_SCHEDULED: (h) => `Move to ${planName(h.toPlan ?? '')} scheduled`,
  CHANGE_CANCELLED: (h) => `Scheduled move to ${planName(h.toPlan ?? '')} cancelled`,
  CHANGE_NOT_APPLIED: (h) => `Move to ${planName(h.toPlan ?? '')} not applied`,
};

export const LicenseSubscriptionView: React.FC = () => {
  const { session } = useForecast();
  const [tick, setTick] = useState(0);
  const licenseReq = useApi<LicenseUsageReport>('/license', [tick]);
  const requestsReq = useApi<LicenseCapacityRequest[]>('/license/requests', [tick]);
  const historyReq = useApi<HistoryRow[]>('/license/history', [tick]);

  const [modalOpen, setModalOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [resourceType, setResourceType] = useState<'EMPLOYEES' | 'USERS' | 'SITES' | 'WORKSPACES' | 'MODULES'>('EMPLOYEES');
  const [wantedModules, setWantedModules] = useState<string[]>([]);
  const [additionalNeeded, setAdditionalNeeded] = useState(25);
  const [justification, setJustification] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  if (licenseReq.loading && !licenseReq.data) {
    return <div className="space-y-4"><Waiting what="license and subscription details" shape="cards" reload={licenseReq.reload} /></div>;
  }

  const report = licenseReq.data;
  if (!report) {
    return (
      <div className="p-8">
        <Banner kind="warn">{tx("a.LicenseSubscriptionView.noActiveLicenseFoundFor")}</Banner>
      </div>
    );
  }

  const { license, modules, capacity, lifecycle } = report;

  const currentCap =
    resourceType === 'EMPLOYEES'
      ? capacity.employees.max
      : resourceType === 'USERS'
      ? capacity.users.max
      : resourceType === 'WORKSPACES'
      ? license.maxWorkspaces
      : license.maxSites;
  const UNIT: Record<string, string> = { EMPLOYEES: 'seats', USERS: 'logins', SITES: 'sites', WORKSPACES: 'workspaces' };
  const notEntitled = Object.keys(MODULE_META).filter((code) => !(modules.find((m) => m.moduleCode === code)?.enabled));
  const pendingKinds = new Set((requestsReq.data ?? []).filter((r) => r.status === 'PENDING').map((r) => r.resourceType));
  const pendingModules = new Set((requestsReq.data ?? []).filter((r) => r.status === 'PENDING' && r.resourceType === 'MODULES').flatMap((r) => r.requestedModules ?? []));
  const openRequest = (kind: typeof resourceType, mods: string[] = []) => { setResourceType(kind); setWantedModules(mods); setAdditionalNeeded(kind === 'EMPLOYEES' ? 25 : 1); setModalOpen(true); };

  const cancelScheduled = async () => {
    if (!confirm('Cancel the scheduled change and stay on your current plan?')) return;
    setError(''); setNotice('');
    try { await api('/license/scheduled-change', { method: 'DELETE' }); setNotice('The scheduled change was cancelled. You stay on your current plan.'); setTick((t) => t + 1); }
    catch (err: any) { setError(err.message); }
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await api('/license/requests', {
        method: 'POST',
        body: resourceType === 'MODULES'
          ? { resourceType, modules: wantedModules, justification: justification.trim() }
          : { resourceType, additionalNeeded: Number(additionalNeeded), justification: justification.trim() },
      });
      setModalOpen(false);
      setJustification('');
      setNotice(tx("a.LicenseSubscriptionView.yourRequestWasSentFor"));
      setTick((t) => t + 1);
    } catch (err: any) {
      setError(err.message || tx("a.LicenseSubscriptionView.failedToSubmitRequest"));
    } finally {
      setSubmitting(false);
    }
  };

  const getCapacityColor = (percent: number) => {
    if (percent >= 100) return 'bg-[#DC2626]';
    if (percent >= 85) return 'bg-[#F59E0B]';
    return 'bg-brand';
  };

  const status = lifecycle.status === 'ACTIVE' ? { label: lifecycle.daysRemaining <= 30 ? 'Expiring soon' : 'Active', cls: lifecycle.daysRemaining <= 30 ? 'bg-[#FEF3C7] text-[#B45309]' : 'bg-[#DCFCE7] text-[#15803D]' }
    : lifecycle.status === 'GRACE_PERIOD' ? { label: tx("a.LicenseSubscriptionView.inGracePeriod"), cls: 'bg-[#FEF3C7] text-[#B45309]' } : { label: tx("a.LicenseSubscriptionView.expired"), cls: 'bg-[#FEE2E2] text-[#B91C1C]' };
  const anyPending = (requestsReq.data ?? []).some((r) => r.status === 'PENDING');

  /** One limit: what is used, how much is left, and what happens at the limit. */
  const Limit: React.FC<{ icon: LucideIcon; title: string; m: { current: number; max: number; remaining: number; percentage: number }; unit: string; kind?: 'EMPLOYEES' | 'USERS' | 'SITES' | 'WORKSPACES'; atLimit: string }> = ({ icon: Icon, title, m, unit, kind, atLimit }) => {
    const pct = Math.min(100, Math.round(m.percentage));
    const level = m.percentage >= 100 ? 'full' : m.percentage >= 80 ? 'near' : 'ok';
    return (
      <div className="border border-[#E5E5E0] rounded-lg p-4 space-y-3 bg-white">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0"><Icon className="w-4 h-4 text-[#525252] shrink-0" /><span className="font-semibold text-[13px] text-[#171717] truncate">{title}</span></div>
          {level !== 'ok' && <span className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${level === 'full' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#B45309]'}`}>{level === 'full' ? tx("a.LicenseSubscriptionView.limitReached") : tx("a.LicenseSubscriptionView.nearlyFull")}</span>}
        </div>
        <div>
          <div className="flex items-baseline gap-1.5"><span className="text-[22px] font-semibold tabular-nums text-[#171717]">{num(m.current)}</span><span className="text-[12px] text-[#737373]">of {num(m.max)} {unit}</span></div>
          <div className="mt-2 w-full bg-[#EDEDE8] h-2 rounded-full overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${title} used`}>
            <div className={`h-full transition-all duration-500 ${level === 'full' ? 'bg-[#DC2626]' : level === 'near' ? 'bg-[#F59E0B]' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
        <p className={`text-[12px] ${level === 'ok' ? 'text-[#737373]' : level === 'near' ? 'text-[#92400E]' : 'text-[#991B1B]'}`}>{m.remaining > 0 ? `You can add ${num(m.remaining)} more.${level === 'near' ? ' Consider asking for more soon.' : ''}` : atLimit}</p>
        {kind && pendingKinds.has(kind) && <p className="text-[11px] text-[#B45309]">{tx("a.LicenseSubscriptionView.aRequestForMoreIs")}</p>}
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-white p-6 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5E5E0] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-[20px] font-semibold text-[#171717]">{tx("a.LicenseSubscriptionView.licenceAndSubscription")}</h1>
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${status.cls}`}>{tx(status.label)}</span>
          </div>
          <p className="text-[13px] text-[#737373]">{tx("a.LicenseSubscriptionView.whatYourPlanIncludesFor", { name: session.tenant.name })}</p>
        </div>
        <div className="flex items-center gap-2">
          <Btn onClick={() => setTick((t) => t + 1)}><RefreshCw className="w-3.5 h-3.5" />{tx("a.LicenseSubscriptionView.refresh")}</Btn>
          <Btn onClick={() => setPlanOpen(true)}>{tx("a.LicenseSubscriptionView.changePlan")}</Btn>
          <Btn variant="primary" onClick={() => setModalOpen(true)}>{tx("a.LicenseSubscriptionView.requestAChange")}</Btn>
        </div>
      </div>

      {notice && <Banner kind="ok">{notice}</Banner>}
      {error && <Banner kind="err">{error}</Banner>}
      {lifecycle.message && (
        <div className={`p-4 rounded-lg border flex items-start gap-3 ${lifecycle.isReadOnly ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]' : lifecycle.isRestricted ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]' : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'}`}>
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div><div className="font-semibold text-[13px]">{tx("a.LicenseSubscriptionView.aboutYourSubscription")}</div><div className="text-[12px] mt-0.5">{lifecycle.message}</div></div>
        </div>
      )}

      {license.pendingPlan && license.pendingFrom && (
        <div className="p-4 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] text-[#92400E] flex flex-wrap items-center justify-between gap-3">
          <div className="text-[13px]"><span className="font-semibold">Your plan changes to {planName(license.pendingPlan)} on {fmtDate(license.pendingFrom)}.</span> You keep {planName(license.planTier)} until then.</div>
          <Btn onClick={cancelScheduled}>Cancel this change</Btn>
        </div>
      )}

      <section aria-label={tx("a.LicenseSubscriptionView.yourPlan")} className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="border border-[#E5E5E0] bg-[#FAFAF8] p-4 rounded-lg"><div className="text-[11px] uppercase tracking-wider text-[#737373] font-semibold">{tx("a.LicenseSubscriptionView.yourPlan")}</div><div className="text-[20px] font-semibold text-[#171717] mt-1">{planName(license.planTier)}</div><div className="text-[12px] text-[#737373]">{modules.filter((m) => m.enabled).length} of {Object.keys(MODULE_META).length}{' '}{tx("a.LicenseSubscriptionView.modulesIncluded")}</div></div>
        <div className="border border-[#E5E5E0] bg-[#FAFAF8] p-4 rounded-lg"><div className="text-[11px] uppercase tracking-wider text-[#737373] font-semibold">{tx("a.LicenseSubscriptionView.validUntil")}</div><div className="text-[20px] font-semibold text-[#171717] mt-1">{fmtDate(license.endDate)}</div><div className="text-[12px] text-[#737373]">{lifecycle.daysRemaining > 0 ? `${num(lifecycle.daysRemaining)} days left` : `Ended ${num(Math.abs(lifecycle.daysRemaining))} days ago`}</div></div>
        <div className="border border-[#E5E5E0] bg-[#FAFAF8] p-4 rounded-lg"><div className="text-[11px] uppercase tracking-wider text-[#737373] font-semibold">{tx("a.LicenseSubscriptionView.requests")}</div><div className="text-[20px] font-semibold text-[#171717] mt-1">{anyPending ? tx("a.LicenseSubscriptionView.waiting") : tx("a.LicenseSubscriptionView.noneOpen")}</div><div className="text-[12px] text-[#737373]">{anyPending ? tx("a.LicenseSubscriptionView.seeRequestHistoryBelow") : tx("a.LicenseSubscriptionView.useRequestAChangeTo")}</div></div>
      </section>
      {lifecycle.status === 'ACTIVE' && lifecycle.daysRemaining > 0 && lifecycle.daysRemaining <= 30 && (
        <p className="text-[12px] text-[#92400E] -mt-4">{tx("a.LicenseSubscriptionView.yourSubscriptionEndsInDays", { daysRemaining: lifecycle.daysRemaining, gracePeriodDays: license.gracePeriodDays })}</p>
      )}

      <section aria-label={tx("a.LicenseSubscriptionView.yourPlanLimits")}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("a.LicenseSubscriptionView.yourPlanLimits")}</h2>
        <p className="text-[12px] text-[#737373] mb-3">{tx("a.LicenseSubscriptionView.whatYouAreUsingNow")}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <Limit icon={Users} title={tx("a.LicenseSubscriptionView.employees")} m={capacity.employees} unit="people" kind="EMPLOYEES" atLimit="The limit is reached, so no more people can be added." />
          <Limit icon={UserCheck} title={tx("a.LicenseSubscriptionView.userAccounts")} m={capacity.users} unit="accounts" kind="USERS" atLimit="The limit is reached, so no more accounts can be created." />
          <Limit icon={ShieldCheck} title={tx("a.LicenseSubscriptionView.supervisorSeats")} m={capacity.supervisors} unit="seats" atLimit="All supervisor seats are in use." />
          <Limit icon={Building2} title={tx("a.LicenseSubscriptionView.workspaces")} m={capacity.workspaces} unit="workspaces" kind="WORKSPACES" atLimit="The limit is reached. Archive one, or ask for more." />
          <Limit icon={Building2} title={tx("a.LicenseSubscriptionView.sites")} m={capacity.sites} unit="sites" kind="SITES" atLimit="The limit is reached. Close a site, or ask for more." />
        </div>
      </section>

      <section aria-label={tx("a.LicenseSubscriptionView.whatIsIncluded")}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("a.LicenseSubscriptionView.whatIsIncluded")}</h2>
        <p className="text-[12px] text-[#737373] mb-3">{tx("a.LicenseSubscriptionView.modulesInYourPlanAre")}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {Object.entries(MODULE_META).map(([code, meta]) => {
            const isEnabled = !!modules.find((m) => m.moduleCode === code)?.enabled;
            const Icon = meta.icon;
            return (
              <div key={code} className={`p-4 rounded-lg border border-[#E5E5E0] ${isEnabled ? 'bg-white' : 'bg-[#FAFAF8]'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2"><Icon className={`w-4 h-4 ${isEnabled ? 'text-[#171717]' : 'text-[#A3A3A3]'}`} /><span className={`font-semibold text-[13px] ${isEnabled ? 'text-[#171717]' : 'text-[#737373]'}`}>{tx(meta.label)}</span></div>
                  {isEnabled && <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D]"><Check className="w-3.5 h-3.5" />{tx("a.LicenseSubscriptionView.included")}</span>}
                </div>
                <p className="text-[12px] text-[#737373] mt-1.5 leading-snug">{tx(meta.desc)}</p>
                {!isEnabled && (
                  <div className="mt-2.5 text-[12px]">
                    <span className="text-[#737373]">{tx("a.LicenseSubscriptionView.notInYourPlan")}{' '}</span>
                    {pendingModules.has(code) ? <span className="text-[#B45309]">{tx("a.LicenseSubscriptionView.requested")}</span> : <button onClick={() => openRequest('MODULES', [code])} className="font-medium text-[#171717] underline underline-offset-2">{tx("a.LicenseSubscriptionView.askAboutThis")}</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Past Capacity Requests History */}
      {requestsReq.data && requestsReq.data.length > 0 && (
        <div>
          <h2 className="text-[15px] font-semibold text-[#171717] mb-3">{tx("a.LicenseSubscriptionView.requestHistory")}</h2>
          <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
            <table className="w-full text-start text-[13px]">
              <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[11px] font-semibold text-[#737373] uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">{tx("a.LicenseSubscriptionView.date")}</th>
                  <th className="py-2.5 px-4">{tx("a.LicenseSubscriptionView.resource")}</th>
                  <th className="py-2.5 px-4">{tx("a.LicenseSubscriptionView.requestedDelta")}</th>
                  <th className="py-2.5 px-4">{tx("a.LicenseSubscriptionView.yourNoteAndOurReply")}</th>
                  <th className="py-2.5 px-4">{tx("a.LicenseSubscriptionView.status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E0]">
                {requestsReq.data.map((req) => (
                  <tr key={req.id}>
                    <td className="py-2.5 px-4 text-[#737373]">
                      {new Date(req.createdAt).toLocaleDateString(loc())}
                    </td>
                    <td className="py-2.5 px-4 font-medium">{req.resourceType === 'PLAN' ? tx("a.LicenseSubscriptionView.planChange") : req.resourceType === 'MODULES' ? tx("a.LicenseSubscriptionView.modules") : req.resourceType === 'EMPLOYEES' ? tx("a.LicenseSubscriptionView.employees") : req.resourceType === 'USERS' ? tx("a.LicenseSubscriptionView.users") : req.resourceType === 'SITES' ? tx("a.LicenseSubscriptionView.sites") : tx("a.LicenseSubscriptionView.workspaces")}</td>
                    <td className="py-2.5 px-4 font-medium">{req.resourceType === 'PLAN' ? tx("a.LicenseSubscriptionView.moveTo", { requestedPlan: planName(req.requestedPlan ?? '') }) : req.resourceType === 'MODULES' ? (req.requestedModules ?? []).map((m) => MODULE_META[m]?.label ?? m).join(', ') : <span className="font-mono">+{req.additionalNeeded}</span>}</td>
                    <td className="py-2.5 px-4 text-[#737373] max-w-xs" title={`${req.justification || ''}${req.decisionNote ? ` | Reply: ${req.decisionNote}` : ''}`}>
                      <div className="truncate">{req.justification || '—'}</div>
                      {req.decisionNote && <div className="truncate text-[#171717]">{tx("a.LicenseSubscriptionView.reply", { decisionNote: req.decisionNote })}</div>}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          req.status === 'APPROVED'
                            ? 'bg-[#DCFCE7] text-[#15803D]'
                            : req.status === 'REJECTED'
                            ? 'bg-[#FEE2E2] text-[#B91C1C]'
                            : 'bg-[#FEF3C7] text-[#B45309]'
                        }`}
                      >
                        {req.status === 'APPROVED' ? tx("a.LicenseSubscriptionView.approved") : req.status === 'REJECTED' ? tx("a.LicenseSubscriptionView.declined") : tx("a.LicenseSubscriptionView.waiting")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {historyReq.data && historyReq.data.length > 0 && (
        <div>
          <h2 className="text-[15px] font-semibold text-[#171717] mb-3">Licence history</h2>
          <ul className="border border-[#E5E5E0] rounded-lg divide-y divide-[#E5E5E0] text-[13px]">
            {historyReq.data.map((h) => (
              <li key={h.id} className="px-4 py-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
                <span className="text-[#737373] w-24 shrink-0">{fmtDate(h.changedAt)}</span>
                <span className="font-medium text-[#171717]">{CHANGE[h.action]?.(h) ?? h.action}</span>
                {h.note && <span className="text-[#737373]">{h.note}</span>}
                <span className="ms-auto text-[12px] text-[#737373]">{h.actorKind === 'CUSTOMER' ? h.actorName : h.actorKind === 'SYSTEM' ? 'Automatic' : 'Your platform provider'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <footer className="border-t border-[#E5E5E0] pt-4 text-[12px] text-[#737373] flex flex-wrap gap-x-6 gap-y-1">
        <span>{tx("a.LicenseSubscriptionView.licenceKey")}{' '}<span className="font-mono text-[#171717]">{license.licenseKey}</span></span>
        <span>{tx("a.LicenseSubscriptionView.gracePeriodDays", { gracePeriodDays: license.gracePeriodDays })}</span>
        <span>{tx("a.LicenseSubscriptionView.issuedBy")}{' '}{license.issuedBy === 'PLATFORM_ADMIN' ? tx("a.LicenseSubscriptionView.yourPlatformProvider") : license.issuedBy}</span>
      </footer>

      {planOpen && <PlanChangeModal onClose={() => setPlanOpen(false)} onSubmitted={(m) => { setPlanOpen(false); setNotice(m); setTick((t) => t + 1); }} />}

      {/* Request Capacity Increase Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-[#E5E5E0] w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-[#E5E5E0] flex items-center justify-between">
              <h3 className="font-semibold text-[15px] text-[#171717]">{tx("a.LicenseSubscriptionView.requestAChange")}</h3>
              <button
                onClick={() => setModalOpen(false)}
                aria-label={tx("a.LicenseSubscriptionView.close")}
                className="text-[#737373] hover:text-[#171717]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={submitRequest} className="p-5 space-y-4">
              <div>
                <label htmlFor="rq-type" className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("a.LicenseSubscriptionView.whatDoYouNeedMore")}</label>
                <select
                  id="rq-type"
                  value={resourceType}
                  onChange={(e) => { const k = e.target.value as typeof resourceType; setResourceType(k); setAdditionalNeeded(k === 'EMPLOYEES' ? 25 : 1); }}
                  className="w-full border border-[#E5E5E0] rounded px-3 py-2 text-[13px] bg-white focus:outline-none focus:border-brand"
                >
                  <option value="EMPLOYEES">{tx("a.LicenseSubscriptionView.employeeSeats")}</option>
                  <option value="USERS">{tx("a.LicenseSubscriptionView.namedUserLogins")}</option>
                  <option value="SITES">{tx("a.LicenseSubscriptionView.sites")}</option>
                  <option value="WORKSPACES">{tx("a.LicenseSubscriptionView.workspaces")}</option>
                  <option value="MODULES">{tx("a.LicenseSubscriptionView.modules")}</option>
                </select>
              </div>

              {resourceType === 'MODULES' ? (
                <div>
                  <div className="text-[12px] font-semibold text-[#171717] mb-1.5">{tx("a.LicenseSubscriptionView.modulesYouWouldLikeAdded")}</div>
                  {notEntitled.length === 0 ? <p className="text-[12px] text-[#737373]">{tx("a.LicenseSubscriptionView.yourLicenceAlreadyIncludesEvery")}</p> : (
                    <div className="space-y-1.5">
                      {notEntitled.map((code) => (
                        <label key={code} className={`flex items-center gap-2 text-[13px] ${pendingModules.has(code) ? 'text-[#A3A3A3]' : 'text-[#171717]'}`}>
                          <input type="checkbox" disabled={pendingModules.has(code)} checked={wantedModules.includes(code)} onChange={() => setWantedModules((w) => (w.includes(code) ? w.filter((x) => x !== code) : [...w, code]))} />
                          {MODULE_META[code].label}{pendingModules.has(code) ? tx("a.LicenseSubscriptionView.alreadyRequested") : ''}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] text-[#737373] mb-1">{tx("a.LicenseSubscriptionView.yourLimitNow")}</label>
                      <div className="border border-[#E5E5E0] bg-[#FAFAF8] rounded px-3 py-2 text-[13px] font-mono font-medium">{currentCap}</div>
                    </div>
                    <div>
                      <label htmlFor="rq-more" className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("a.LicenseSubscriptionView.howManyMore")}</label>
                      <input id="rq-more" type="number" min="1" max="5000" value={additionalNeeded} onChange={(e) => setAdditionalNeeded(Number(e.target.value))} required className="w-full border border-[#E5E5E0] rounded px-3 py-2 text-[13px] font-mono focus:outline-none focus:border-brand" />
                    </div>
                  </div>
                  <div className="p-3 bg-[#FAFAF8] rounded border border-[#E5E5E0] text-[12px] flex items-center justify-between">
                    <span className="text-[#737373]">{tx("a.LicenseSubscriptionView.limitIfApproved")}</span>
                    <span className="font-bold text-[14px] text-[#171717] font-mono">{currentCap + Number(additionalNeeded)} {UNIT[resourceType]}</span>
                  </div>
                </>
              )}

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("a.LicenseSubscriptionView.whyDoYouNeedIt")}</label>
                <textarea
                  rows={3}
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder={tx("a.LicenseSubscriptionView.eGOnboardingNewQueue")}
                  className="w-full border border-[#E5E5E0] rounded p-2 text-[13px] focus:outline-none focus:border-brand"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E5E0]">
                <Btn onClick={() => setModalOpen(false)}>{tx("a.LicenseSubscriptionView.cancel")}</Btn>
                <Btn variant="primary" type="submit" disabled={submitting || (resourceType === 'MODULES' && wantedModules.length === 0)}>
                  {submitting ? tx("a.LicenseSubscriptionView.submitting") : tx("a.LicenseSubscriptionView.sendRequest")}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
