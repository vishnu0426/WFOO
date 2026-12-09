/**
 * Workforce > Time Off. The list opens on what is waiting (then Upcoming and History), each waiting row saying whether it passes the checks. There is also a calendar; opening one shows a drawer with the person's balance, the rules, the team's daily limit and what approving does to
 * cover on each day, so a manager decides with the risk in front of them. Waiting requests can be ticked and approved together: only those that pass every check are approved.
 */
import { orgToday } from '../../services/orgDay';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ColDef } from 'ag-grid-community';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { api, TimeOff, addDays, dayYear, fmtDate, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { LeavePlanPanel } from './LeavePlanPanel';
import { PersonPicker } from '../common/PersonPicker';
import { MultiSelect } from '../common/MultiSelect';
import { Grid } from '../forecasting/Grid';
import { Banner, Btn, Card, Empty, Field, Input, Pill, Select, Seg } from '../forecasting/ui';
import { LoadFailed, Waiting } from '../common/loading';
import { Confirm } from '../configuration/groups/shared';
import { LeaveBalances } from './LeaveBalances';
import { OffRequestsPanel } from './OffRequestsPanel';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
const STATUS_TONE = { REQUESTED: 'warn', APPROVED: 'good', REJECTED: 'bad', CANCELLED: 'neutral' } as const;
const STATUS_LABEL = { REQUESTED: 'Waiting', APPROVED: 'Approved', REJECTED: 'Declined', CANCELLED: 'Cancelled' } as const;
const cap = (s: string) => s[0] + s.slice(1).toLowerCase();

export interface Impact {
  request: TimeOff;
  balance: { type: string; entitledDays: number; remainingDays: number; usedDays: number; asksFor: number; afterDays: number; mode: string } | null;
  rules: { blockers: string[]; reasons: string[] };
  cap: { percent: number; limit: number; groupSize: number; busiest: { day: string; n: number } | null; breach: { day: string; off: number; cap: number } | null } | null;
  target: number;
  coverage: {
    source: 'forecast' | 'template' | null; groups: string[]; projectedDays: string[]; judgedDays: number; clipped: boolean; headline: string; tone: 'good' | 'warn' | 'bad' | 'unknown';
    days: { day: string; dayName: string; groupName: string | null; scheduled: boolean; published: boolean; judged: boolean; beforePercent: number | null; afterPercent: number | null; worst: { from: string; to: string; percent: number; short: number } | null }[];
  };
  passes: { ok: boolean; why: string[] };
}
interface BulkResult { decided: number; skipped: number; left: { id: string; employeeName?: string; why: string[] }[] }
interface Check { id: string; ok: boolean; issues: string[]; why: string[] }
type Tab = 'waiting' | 'upcoming' | 'history';
const ISSUE: Record<string, string> = { RULE: 'issueRule', BALANCE: 'issueBalance', TEAM_LIMIT: 'issueTeamLimit', SHORT_COVER: 'issueShortCover', COVER_UNKNOWN: 'issueCoverUnknown', OTHER: 'issueOther' };

/** "Thu, 3 Apr 2031" for one day, "3 – 4 Mar 2031" for a stretch, in the reader's language. */
export function dateSpan(from: string, to: string, locale?: string): string {
  const at = (day: string) => new Date(`${day}T00:00:00Z`);
  const base = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } as const;
  return from === to ? new Intl.DateTimeFormat(locale, { ...base, weekday: 'short' }).format(at(from)) : new Intl.DateTimeFormat(locale, base).formatRange(at(from), at(to));
}

const TONE_BANNER = { good: 'ok', warn: 'warn', bad: 'err', unknown: 'info' } as const;
const pctClass = (p: number | null, target: number) => p === null ? 'text-[#6B6B6B]' : p < target ? 'text-[#BC3F3F] font-semibold' : 'text-[#171717]';

// ---------------------------------------------------------------- the drawer

const Drawer: React.FC<{ id: string; canDecide: boolean; onClose: () => void; onDecided: (text: string) => void }> = ({ id, canDecide, onClose, onDecided }) => {
  const [imp, setImp] = useState<Impact | null>(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<null | 'anyway' | 'decline' | 'cancel' | 'change'>(null);
  const [newType, setNewType] = useState('');
  const [changes, setChanges] = useState<{ id: string; oldLabel: string; newLabel: string; reason: string; actor: string; at: string; hrSync: string }[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => { let live = true; api<typeof changes>(`/workforce/time-off/${id}/changes`).then((d) => live && setChanges(d)).catch(() => undefined); return () => { live = false; }; }, [id, reloadTick]);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { let live = true; setImp(null); setError(''); api<Impact>(`/workforce/time-off/${id}/impact`).then((d) => live && setImp(d)).catch((e) => live && setError(e.message)); return () => { live = false; }; }, [id]);
  useEffect(() => { closeRef.current?.focus(); }, [id]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !ask) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose, ask]);

  const decide = async (status: 'APPROVED' | 'REJECTED' | 'CANCELLED', reason: string, done: string) => {
    setBusy(true); setError('');
    try { await api(`/workforce/time-off/${id}/decide`, { method: 'POST', body: { status, reason } }); setAsk(null); onDecided(done); }
    catch (e: any) { setError(e.message); setAsk(null); } finally { setBusy(false); }
  };
  const r = imp?.request;
  const waiting = r?.status === 'REQUESTED';
  const change = async (why: string) => {
    setBusy(true); setError('');
    try { await api(`/workforce/time-off/${id}/change-type`, { method: 'POST', body: { type: newType, reason: why } }); setAsk(null); setReloadTick((x) => x + 1); onDecided(`Changed the activity to ${cap(newType)}.`); }
    catch (e: any) { setError(e.message); setAsk(null); } finally { setBusy(false); }
  };
  // the overlay is the dialog: the app's Escape handler leaves role=dialog layers to themselves (otherwise it would press "Cancel leave…")
  return (
    <div role="dialog" aria-modal="true" aria-label={r ? tx("a.TimeOffPanel.timeOffRequestFor", { employeeName: r.employeeName }) : tx("a.TimeOffPanel.timeOffRequest")} className="fixed inset-0 z-40 bg-black/20 flex justify-end" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="w-full max-w-xl bg-white border-s border-[#E5E5E0] shadow-xl h-full overflow-y-auto p-5 space-y-4 select-text">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#171717]">{r ? r.employeeName : tx("a.TimeOffPanel.timeOffRequest")}</h2>
            {r && <p className="text-[12px] text-[#6B6B6B] mt-0.5">{cap(r.type)} · {dayYear(r.startDate)}{r.endDate !== r.startDate ? ` to ${dayYear(r.endDate)}` : ''}{' '}{tx("a.TimeOffPanel.day", { days: r.days })}{r.days === 1 ? '' : 's'}</p>}
          </div>
          <div className="flex items-center gap-2">{r && <Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>}<button ref={closeRef} onClick={onClose} aria-label={tx("a.TimeOffPanel.close")} className="p-1 rounded hover:bg-[#FAFAF8]"><X className="w-4 h-4" /></button></div>
        </div>
        {error && <Banner kind="err">{error}</Banner>}
        {!imp && !error && <p className="text-[12px] text-[#6B6B6B]" role="status">{tx("a.TimeOffPanel.checkingTheBalanceTheRules")}</p>}
        {imp && r && (
          <>
            {r.reason && <p className="text-[13px] text-[#525252]"><span className="font-semibold text-[#171717]">{tx("a.TimeOffPanel.note")}{' '}</span>{r.reason}</p>}
            {r.decidedBy && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.decidedBy", { decidedBy: r.decidedBy })}{r.decidedLevel ? ` (${r.decidedLevel === 'SUPERVISOR' ? 'supervisor' : 'manager'})` : ''} · {when(r.decidedAt)}</p>}

            <Banner kind={TONE_BANNER[imp.coverage.tone]}><span className="font-semibold">{imp.coverage.headline}</span></Banner>

            <section aria-label={tx("a.TimeOffPanel.checks")} className="space-y-1.5">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#6B6B6B]">{tx("a.TimeOffPanel.checks")}</h3>
              <ul className="text-[13px] space-y-1">
                <li>{imp.balance
                  ? <><span className={imp.balance.afterDays < 0 ? 'text-[#BC3F3F] font-semibold' : ''}>{cap(imp.balance.type)}{' '}{tx("a.TimeOffPanel.balanceDay", { remainingDays: imp.balance.remainingDays })}{imp.balance.remainingDays === 1 ? '' : 's'} {imp.balance.mode === 'MONTHLY' ? tx("a.TimeOffPanel.availableByThen") : 'left'}</span>{r.status === 'REQUESTED' ? tx("a.TimeOffPanel.thisUsesLeaving", { asksFor: imp.balance.asksFor, afterDays: imp.balance.afterDays }) : '.'}</>
                  : <span className="text-[#6B6B6B]">{tx("a.TimeOffPanel.noYearlyAllowanceIsSet")}{' '}{cap(r.type)}{tx("a.TimeOffPanel.soThereIsNoBalance")}</span>}</li>
                <li>{imp.cap
                  ? <span className={imp.cap.breach ? 'text-[#BC3F3F] font-semibold' : ''}>{tx("a.TimeOffPanel.teamLimitAtMostOf", { limit: imp.cap.limit, groupSize: imp.cap.groupSize, percent: imp.cap.percent })}{' '}{imp.cap.breach ? tx("a.TimeOffPanel.onAreAlreadyOff", { day: imp.cap.breach.day, off: imp.cap.breach.off }) : imp.cap.busiest ? tx("a.TimeOffPanel.theBusiestOfTheseDays", { n: imp.cap.busiest.n }) : tx("a.TimeOffPanel.nobodyElseIsOffOn")}</span>
                  : <span className="text-[#6B6B6B]">{tx("a.TimeOffPanel.noTeamLimitAppliesTo")}</span>}</li>
                {imp.rules.blockers.map((t) => <li key={t} className="text-[#BC3F3F] font-semibold">{t}</li>)}
                {imp.rules.reasons.map((t) => <li key={t} className="text-[#8F6200]">{t}</li>)}
                {!imp.rules.blockers.length && !imp.rules.reasons.length && <li className="text-[#6B6B6B]">{tx("a.TimeOffPanel.noBlackoutDatesOrDaily")}</li>}
              </ul>
            </section>

            <section aria-label={tx("a.TimeOffPanel.coverOnEachDay")} className="space-y-1.5">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#6B6B6B]">{tx("a.TimeOffPanel.coverOnEachDay")}{' '}<span className="normal-case font-normal">{tx("a.TimeOffPanel.target", { target: imp.target })}</span></h3>
              {imp.coverage.source === null && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.noPublishedForecastOrWeekly")}</p>}
              <div className="overflow-x-auto border border-[#E5E5E0] rounded">
                <table className="w-full text-[12px]">
                  <thead><tr className="bg-[#FAFAF8] text-start text-[#6B6B6B]"><th className="px-2 py-1.5 font-semibold">{tx("a.TimeOffPanel.day2")}</th><th className="px-2 py-1.5 font-semibold">{tx("a.TimeOffPanel.working")}</th><th className="px-2 py-1.5 font-semibold text-end">{tx("a.TimeOffPanel.now")}</th><th className="px-2 py-1.5 font-semibold text-end">{tx("a.TimeOffPanel.ifApproved")}</th><th className="px-2 py-1.5 font-semibold">{tx("a.TimeOffPanel.weakestStretch")}</th></tr></thead>
                  <tbody>
                    {imp.coverage.days.map((d) => (
                      <tr key={d.day} className="border-t border-[#E5E5E0]">
                        <td className="px-2 py-1.5 whitespace-nowrap">{d.dayName} {d.day.slice(5)}</td>
                        <td className="px-2 py-1.5">{d.scheduled ? tx("a.TimeOffPanel.yes") : <span className="text-[#6B6B6B]">{tx("a.TimeOffPanel.no")}</span>}{d.groupName && <span className="block text-[11px] text-[#6B6B6B]">{d.groupName}</span>}</td>
                        <td className="px-2 py-1.5 text-end">{d.beforePercent === null ? '–' : `${d.beforePercent}%`}</td>
                        <td className={`px-2 py-1.5 text-end ${d.scheduled ? pctClass(d.afterPercent, imp.target) : 'text-[#6B6B6B]'}`}>{d.afterPercent === null ? '–' : `${d.afterPercent}%`}</td>
                        <td className="px-2 py-1.5">{d.worst ? tx("a.TimeOffPanel.atShort", { from: d.worst.from, to: d.worst.to, percent: d.worst.percent, short: d.worst.short }) : !d.published ? <span className="text-[#6B6B6B]">{tx("a.TimeOffPanel.noSchedulePublishedYet")}</span> : d.scheduled && !d.judged ? <span className="text-[#6B6B6B]">{tx("a.TimeOffPanel.notKnown")}</span> : <span className="text-[#6B6B6B]">–</span>}</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>
              {imp.coverage.groups.length > 1 && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.theyWorkInMoreThan")}{imp.coverage.groups.join(', ')}{tx("a.TimeOffPanel.eachDayIsJudgedIn")}</p>}
              {imp.coverage.clipped && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.onlyTheFirstDaysAre", { judgedDays: imp.coverage.judgedDays })}</p>}
              {imp.coverage.projectedDays.length > 0 && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.ofTheseDaysComeFrom", { length: imp.coverage.projectedDays.length })}</p>}
              {imp.coverage.source === 'template' && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.judgedAgainstTheGroupS")}</p>}
            </section>

            {changes.length > 0 && (
              <section data-testid="time-off-changes">
                <h3 className="text-[13px] font-semibold mb-1.5">{tx("a.TimeOffPanel.changesToThisAbsence")}</h3>
                <ul className="space-y-1.5 text-[12px]">
                  {changes.map((c) => (
                    <li key={c.id} className="rounded border border-[#E5E5E0] p-2">
                      <div><b>{c.oldLabel}</b> to <b>{c.newLabel}</b> · {c.actor} · {new Date(c.at).toLocaleString(loc())}</div>
                      <div className="text-[#525252]">{tx("a.TimeOffPanel.reason", { reason: c.reason })}</div>
                      <div className="text-[#6B6B6B]">{c.hrSync}</div>
                    </li>))}
                </ul>
              </section>)}

            {waiting && (imp.passes.ok
              ? <Banner kind="ok">{tx("a.TimeOffPanel.thisRequestPassesEveryCheck")}</Banner>
              : <Banner kind="warn"><div className="font-semibold">{tx("a.TimeOffPanel.needsYourJudgement")}</div><ul className="list-disc ps-4 mt-1">{imp.passes.why.map((t) => <li key={t}>{t}</li>)}</ul></Banner>)}

            {canDecide && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {waiting && (imp.passes.ok
                  ? <Btn variant="success" disabled={busy} onClick={() => void decide('APPROVED', '', `Approved ${r.employeeName}'s time off.`)}>{tx("a.TimeOffPanel.approve")}</Btn>
                  : <Btn variant="primary" disabled={busy} onClick={() => setAsk('anyway')}>{tx("a.TimeOffPanel.approveAnyway")}</Btn>)}
                {waiting && <Btn disabled={busy} onClick={() => setAsk('decline')}>{tx("a.TimeOffPanel.decline")}</Btn>}
                {r.status === 'APPROVED' && <Btn disabled={busy} onClick={() => { setNewType(['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER'].find((t) => t !== r.type) ?? 'SICK'); setAsk('change'); }}>{tx("a.TimeOffPanel.changeActivity")}</Btn>}
                {(waiting || r.status === 'APPROVED') && <Btn disabled={busy} onClick={() => setAsk('cancel')}>{waiting ? tx("a.TimeOffPanel.withdrawRequest") : tx("a.TimeOffPanel.cancelLeave")}…</Btn>}
              </div>)}
          </>
        )}
      </aside>
      {ask === 'change' && r && (
        <Confirm title={tx("a.TimeOffPanel.changeTheActivityOfS", { employeeName: r.employeeName })} confirmLabel={tx("a.TimeOffPanel.changeActivity2")} reason busy={busy} onCancel={() => setAsk(null)} onConfirm={(why) => void change(why)}>
          <p className="mb-2">{tx("a.TimeOffPanel.datesAndApprovalStayAs")}{' '}{cap(r.type)}{' '}{tx("a.TimeOffPanel.isCreditedAndTheBalance")}</p>
          <Field label={tx("a.TimeOffPanel.newActivity")}><Select value={newType} onChange={(e) => setNewType(e.target.value)}>{['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER'].filter((t) => t !== r.type).map((t) => <option key={t} value={t}>{cap(t)}</option>)}</Select></Field>
        </Confirm>)}
      {ask === 'anyway' && r && (
        <Confirm title={tx("a.TimeOffPanel.approveSTimeOffAnyway", { employeeName: r.employeeName })} confirmLabel={tx("a.TimeOffPanel.approveAnyway2")} reason busy={busy} onCancel={() => setAsk(null)}
          onConfirm={(why) => void decide('APPROVED', `${r.reason ? `${r.reason} · ` : ''}Approved with the checks open: ${why}`.slice(0, 300), `Approved ${r.employeeName}'s time off.`)}>
          <p>{tx("a.TimeOffPanel.notEverythingAboveIsClear")}</p>
        </Confirm>)}
      {ask === 'decline' && r && (
        <Confirm title={tx("a.TimeOffPanel.declineSRequest", { employeeName: r.employeeName })} confirmLabel={tx("a.TimeOffPanel.decline2")} danger reason busy={busy} onCancel={() => setAsk(null)}
          onConfirm={(why) => void decide('REJECTED', why, `Declined ${r.employeeName}'s request.`)}>
          <p>{tx("a.TimeOffPanel.theyAreToldItWas")}</p>
        </Confirm>)}
      {ask === 'cancel' && r && (
        <Confirm title={waiting ? tx("a.TimeOffPanel.withdrawThisRequest") : tx("a.TimeOffPanel.cancelSApprovedLeave", { employeeName: r.employeeName })} confirmLabel={waiting ? tx("a.TimeOffPanel.withdraw") : tx("a.TimeOffPanel.cancelLeave")} danger busy={busy} onCancel={() => setAsk(null)}
          onConfirm={() => void decide('CANCELLED', '', waiting ? 'Request withdrawn.' : 'Leave cancelled.')}>
          <p>{waiting ? tx("a.TimeOffPanel.theRequestIsClosedWithout") : tx("a.TimeOffPanel.theyGoBackOnThe")}</p>
        </Confirm>)}
    </div>
  );
};

// ---------------------------------------------------------------- the calendar

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CHIP = { REQUESTED: 'bg-[#FFF5DD] text-[#8F6200] border-[#B7791F]/30', APPROVED: 'bg-[#EAF5EF] text-[#2A7553] border-[#2F7D5A]/30', REJECTED: 'bg-[#FCEBEC] text-[#BC3F3F] border-[#C84A4A]/30', CANCELLED: 'bg-[#FAFAF8] text-[#525252] border-[#E5E5E0]' } as const;

/** The weeks (Monday first) that make up a month, as arrays of seven dates. */
export function monthWeeks(year: number, month: number): string[][] {
  const first = fmtDate(new Date(year, month, 1)), lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const start = addDays(first, -lead), last = new Date(year, month + 1, 0), total = Math.ceil((lead + last.getDate()) / 7) * 7;
  return Array.from({ length: total / 7 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

const Calendar: React.FC<{ statuses: string[]; reloadKey: number; onOpen: (id: string) => void }> = ({ statuses, reloadKey, onOpen }) => {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [open, setOpen] = useState<string | null>(null);
  const weeks = useMemo(() => monthWeeks(ym.y, ym.m), [ym]);
  const from = weeks[0][0], to = weeks.at(-1)![6];
  const want = statuses.length ? statuses : ['REQUESTED', 'APPROVED'];
  const data = useApi<TimeOff[]>(`/workforce/time-off?from=${from}&to=${to}&statuses=${want.join(',')}`, [from, to, want.join(','), reloadKey]);
  const byDay = useMemo(() => {
    const m = new Map<string, TimeOff[]>();
    for (const t of data.data ?? []) for (let d = t.startDate < from ? from : t.startDate; d <= t.endDate && d <= to; d = addDays(d, 1)) m.set(d, [...(m.get(d) ?? []), t]);
    for (const l of m.values()) l.sort((a, b) => (a.status === b.status ? a.employeeName.localeCompare(b.employeeName) : a.status === 'REQUESTED' ? -1 : 1));
    return m;
  }, [data.data, from, to]);
  const step = (n: number) => setYm((v) => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const today = fmtDate(now);
  const SHOW = 3;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button aria-label={tx("a.TimeOffPanel.previousMonth")} className="p-1.5 border border-[#E5E5E0] rounded hover:bg-[#FAFAF8]" onClick={() => step(-1)}><ChevronLeft className="w-4 h-4" /></button>
        <h3 className="text-[14px] font-semibold w-40 text-center" aria-live="polite">{MONTHS[ym.m]} {ym.y}</h3>
        <button aria-label={tx("a.TimeOffPanel.nextMonth")} className="p-1.5 border border-[#E5E5E0] rounded hover:bg-[#FAFAF8]" onClick={() => step(1)}><ChevronRight className="w-4 h-4" /></button>
        <Btn onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })}>{tx("a.TimeOffPanel.thisMonth")}</Btn>
        <span className="ms-auto flex items-center gap-3 text-[11px] text-[#6B6B6B]"><span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-[#FFF5DD] border border-[#B7791F]/40" />{tx("a.TimeOffPanel.waiting")}</span><span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-[#EAF5EF] border border-[#2F7D5A]/40" />{tx("a.TimeOffPanel.approved")}</span></span>
      </div>
      {data.error && !data.data ? <LoadFailed what="time off" error={data.error} reload={data.reload} /> : (
        <table aria-label={tx("a.TimeOffPanel.timeOffCalendar")} className="w-full table-fixed border-collapse text-[12px]">
          <thead><tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="text-start text-[11px] font-semibold uppercase tracking-wide text-[#6B6B6B] px-2 py-1 border border-[#E5E5E0] bg-[#FAFAF8]">{d}</th>)}</tr></thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w[0]}>
                {w.map((d) => {
                  const list = byDay.get(d) ?? [], inMonth = Number(d.slice(5, 7)) - 1 === ym.m, all = open === d, shown = all ? list : list.slice(0, SHOW);
                  return (
                    <td key={d} className={`align-top border border-[#E5E5E0] p-1.5 h-28 ${inMonth ? 'bg-white' : 'bg-[#FAFAF8]'}`}>
                      <div className={`text-[11px] mb-1 ${d === today ? 'inline-block px-1.5 rounded bg-brand text-white font-semibold' : inMonth ? 'text-[#171717]' : 'text-[#6B6B6B]'}`}>{Number(d.slice(8))}</div>
                      <div className="space-y-0.5">
                        {shown.map((t) => (
                          <button key={t.id} onClick={() => onOpen(t.id)} aria-label={`${t.employeeName}, ${cap(t.type)}, ${STATUS_LABEL[t.status].toLowerCase()}, ${d}`}
                            className={`block w-full truncate text-start px-1.5 py-0.5 rounded border text-[11px] ${CHIP[t.status]}`}>{t.employeeName}</button>))}
                        {list.length > SHOW && <button className="text-[11px] underline text-[#525252]" aria-expanded={all} onClick={() => setOpen(all ? null : d)}>{all ? tx("a.TimeOffPanel.showFewer") : `+${list.length - SHOW} more`}</button>}
                      </div>
                    </td>);
                })}
              </tr>))}
          </tbody>
        </table>)}
    </div>
  );
};

// ---------------------------------------------------------------- the page

export const TimeOffPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const [tick, setTick] = useState(0);
  const [statuses, setStatuses] = useState<string[]>([]);          // the calendar's own filter
  const [view, setView] = useState<'list' | 'calendar' | 'plan'>('list');
  const [tab, setTab] = useState<Tab>('waiting');
  const [search, setSearch] = useState('');
  const [checks, setChecks] = useState<Map<string, Check>>(new Map());
  const todayLocal = orgToday();
  const waitingList = useApi<TimeOff[]>('/workforce/time-off?statuses=REQUESTED', [tick]);
  const upcomingList = useApi<TimeOff[]>(`/workforce/time-off?statuses=APPROVED&from=${todayLocal}`, [tick, todayLocal]);
  const everyList = useApi<TimeOff[]>('/workforce/time-off', [tick]);
  const [f, setF] = useState<{ employeeId: string; type: string; startDate: string; endDate: string; reason: string; approve: boolean } | null>(null);
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState<string | null>(null);
  const [picked, setPicked] = useState<TimeOff[]>([]);
  const [bulk, setBulk] = useState<null | 'decline'>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; left: BulkResult['left'] } | null>(null);
  const gridApi = useRef<any>(null);
  const w = can('workforce:write') || can('requests:approve');
  const soonest = (a: TimeOff, b: TimeOff) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.employeeName.localeCompare(b.employeeName));
  const groups: Record<Tab, TimeOff[] | null> = {
    waiting: waitingList.data ? [...waitingList.data].sort(soonest) : null,
    upcoming: upcomingList.data ? [...upcomingList.data].sort(soonest) : null,
    history: everyList.data ? everyList.data.filter((t) => t.status !== 'REQUESTED' && !(t.status === 'APPROVED' && t.endDate >= todayLocal)) : null,     // newest first, as the server sends it
  };
  const list = { waiting: waitingList, upcoming: upcomingList, history: everyList }[tab];
  const refresh = useCallback(() => setTick((x) => x + 1), []);

  const sixMonthsBack = new Date(Date.now() - 183 * 86_400_000).toISOString().slice(0, 10);
  const isPast = !!f && !!f.startDate && f.startDate < todayLocal;
  const create = async () => {
    if (!f) return; setError('');
    try { await api('/workforce/time-off', { method: 'POST', body: f }); setF(null); refresh(); } catch (e: any) { setError(e.message); }
  };

  const toCheck = (groups.waiting ?? []).slice(0, 100).map((t) => t.id).join(',');
  useEffect(() => {
    let live = true;
    setChecks(new Map());
    if (!toCheck) return;
    const ids = toCheck.split(',');
    void (async () => {
      for (let at = 0; at < ids.length && live; at += 20) {
        const found = await api<Check[]>('/workforce/time-off/checks', { method: 'POST', body: { ids: ids.slice(at, at + 20) } }).catch(() => [] as Check[]);
        if (live) setChecks((m) => new Map([...m, ...found.map((c) => [c.id, c] as const)]));
      }
    })();
    return () => { live = false; };
  }, [toCheck, tick]);

  /** Inline Approve: approves at once when the request passes every check, otherwise opens the drawer to show what is in the way. */
  const quickApprove = async (t: TimeOff) => {
    try {
      const imp = await api<Impact>(`/workforce/time-off/${t.id}/impact`);
      if (!imp.passes.ok) { setDrawer(t.id); return; }
      await api(`/workforce/time-off/${t.id}/decide`, { method: 'POST', body: { status: 'APPROVED', reason: '' } });
      setNotice({ kind: 'ok', text: tx("a.TimeOffPanel.approvedSTimeOff", { employeeName: t.employeeName }) }); refresh();
    } catch (e: any) { setNotice({ kind: 'err', text: e.message }); }
  };

  const runBulk = async (status: 'APPROVED' | 'REJECTED', reason = '') => {
    setBusy(true);
    try {
      const r = await api<BulkResult>('/workforce/time-off/bulk-decide', { method: 'POST', body: { ids: picked.map((t) => t.id), status, reason, onlyIfPasses: true } });
      setResult({ text: `${status === 'APPROVED' ? 'Approved' : 'Declined'} ${r.decided} request${r.decided === 1 ? '' : 's'}.${r.skipped ? ` ${r.skipped} left for you to look at.` : ''}`, left: r.left });
      setBulk(null); gridApi.current?.deselectAll(); setPicked([]); refresh();
    } catch (e: any) { setNotice({ kind: 'err', text: e.message }); setBulk(null); } finally { setBusy(false); }
  };

  const decidedOn = (t: TimeOff) => (t.decidedBy
    ? `${t.decidedBy}${t.decidedLevel ? ` (${t.decidedLevel === 'SUPERVISOR' ? 'supervisor' : 'manager'})` : ''} · ${new Date(t.decidedAt!).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' })}` : '');
  // the name is pinned on the left and the buttons on the right, so scrolling sideways can never separate a decision from the person it is about
  const cols = useMemo<ColDef<TimeOff>[]>(() => [
    { headerName: tx("a.TimeOffPanel.employee"), field: 'employeeName', pinned: 'left', width: 205, minWidth: 170, cellRenderer: (p: any) => (
      <div className="flex flex-col justify-center w-full leading-tight min-w-0">
        <span className="flex items-center gap-1.5 min-w-0">
          <button className="text-start font-medium truncate hover:underline" aria-label={tx("a.TimeOffPanel.reviewRequest", { value: p.value })} onClick={() => setDrawer(p.data.id)}>{p.value}</button>
          {p.data.escalatedAt && p.data.status === 'REQUESTED' && <Pill tone="warn" title={tx("a.TimeOffPanel.waitedLongerThanTheEscalation")}>{tx("a.TimeOffPanel.overdue")}</Pill>}
        </span>
        {p.data.reason && <span className="text-[12px] text-[#6B6B6B] truncate" title={p.data.reason}>{p.data.reason}</span>}
      </div>) },
    { headerName: tx("a.TimeOffPanel.type"), field: 'type', valueFormatter: (p) => cap(p.value), width: 100 },
    { headerName: tx("a.TimeOffPanel.dates"), field: 'startDate', flex: 1, minWidth: 160, valueFormatter: (p) => dateSpan(p.data!.startDate, p.data!.endDate, loc()) },
    { headerName: tx("a.TimeOffPanel.days"), field: 'days', type: 'rightAligned', width: 72, cellStyle: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end' } },
    ...(tab === 'waiting' ? [{ colId: 'checks', headerName: tx("a.TimeOffPanel.checkResult"), flex: 1, minWidth: 125, sortable: false, cellRenderer: (p: any) => {
      const c = checks.get(p.data.id);
      if (!c) return <span className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.checking")}</span>;
      return c.ok
        ? <span className="text-[12px] font-semibold text-[#2A7553]">✓ {tx("a.TimeOffPanel.passes")}</span>
        : <span className="text-[12px] font-semibold text-[#8F6200]" title={c.why.join('\n')}>⚠ {tx(`a.TimeOffPanel.${ISSUE[c.issues[0]] ?? 'issueOther'}`)}{c.issues.length > 1 ? ` +${c.issues.length - 1}` : ''}</span>;
    } }] as ColDef<TimeOff>[] : []),
    ...(tab === 'history' ? [{ headerName: tx("a.TimeOffPanel.status"), field: 'status', width: 120, cellRenderer: (p: any) => <Pill tone={STATUS_TONE[p.value as keyof typeof STATUS_TONE]}>{STATUS_LABEL[p.value as keyof typeof STATUS_LABEL]}</Pill> }] as ColDef<TimeOff>[] : []),
    ...(tab !== 'waiting' ? [{ colId: 'decided', headerName: tx("a.TimeOffPanel.decidedByColumn"), flex: 2, minWidth: 190, valueGetter: (p: any) => decidedOn(p.data), tooltip: (p: any) => decidedOn(p.data) }] as ColDef<TimeOff>[] : []),
    ...(tab === 'waiting' && w ? [{ colId: 'actions', headerName: '', pinned: 'right', width: 180, sortable: false, resizable: false, cellRenderer: (p: any) => (
      <span className="flex gap-2 items-center justify-end w-full leading-5">
        <Btn variant="success" aria-label={tx("a.TimeOffPanel.approve2", { employeeName: p.data.employeeName })} onClick={() => void quickApprove(p.data)}>{tx("a.TimeOffPanel.approve")}</Btn>
        <Btn aria-label={tx("a.TimeOffPanel.decline3", { employeeName: p.data.employeeName })} onClick={() => setDrawer(p.data.id)}>{tx("a.TimeOffPanel.decline2")}</Btn>
      </span>) }] as ColDef<TimeOff>[] : []),
  ], [w, tab, checks]);

  const inTab = groups[tab];
  const rows = (inTab ?? []).filter((t) => t.employeeName.toLowerCase().includes(search.trim().toLowerCase()));
  const count = (id: Tab) => (groups[id] === null ? '' : ` ${groups[id]!.length}${id === 'history' && everyList.data!.length >= 500 ? '+' : ''}`);
  return (
    <div className="space-y-4">
    <Card title={tx("a.TimeOffPanel.timeOff")} sub={tx("a.TimeOffPanel.approvedTimeOffBlocksScheduling")}
      actions={<>
        <Seg options={[{ id: 'list', label: tx("a.TimeOffPanel.list") }, { id: 'calendar', label: tx("a.TimeOffPanel.calendar") }, { id: 'plan', label: tx("a.TimeOffPanel.plan") }]} value={view} onChange={(v) => setView(v as 'list' | 'calendar' | 'plan')} />
        {view === 'calendar' && <MultiSelect ariaLabel="Status" allLabel="All requests" noun={['status', 'statuses']} value={statuses} onChange={setStatuses} options={[{ value: 'REQUESTED', label: tx("a.TimeOffPanel.waiting") }, { value: 'APPROVED', label: tx("a.TimeOffPanel.approved") }, { value: 'REJECTED', label: tx("a.TimeOffPanel.declined") }, { value: 'CANCELLED', label: tx("a.TimeOffPanel.cancelled") }]} />}
        {w && <Btn variant="primary" onClick={() => { setError(''); setF({ employeeId: '', type: 'VACATION', startDate: '', endDate: '', reason: '', approve: false }); }}><Plus className="w-3.5 h-3.5" />{tx("a.TimeOffPanel.newRequest")}</Btn>}
      </>}>
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
          <div className="md:col-span-2"><Field label={tx("a.TimeOffPanel.employee")}><PersonPicker ariaLabel="Employee" value={f.employeeId} status="ACTIVE" placeholder={tx("a.TimeOffPanel.chooseTypeANameOr")} onChange={(id) => setF({ ...f, employeeId: id })} /></Field></div>
          <Field label={tx("a.TimeOffPanel.type")}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['VACATION', 'SICK', 'PERSONAL', 'HOLIDAY', 'TRAINING', 'LEAVE', 'OTHER'].map((t) => <option key={t} value={t}>{cap(t)}</option>)}</Select></Field>
          <Field label={tx("a.TimeOffPanel.from")}><Input type="date" min={sixMonthsBack} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: f.endDate || e.target.value })} /></Field>
          <Field label={tx("a.TimeOffPanel.to")}><Input type="date" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          <Field label={tx("a.TimeOffPanel.decision")}><Select disabled={isPast} value={isPast || f.approve ? 'y' : 'n'} onChange={(e) => setF({ ...f, approve: e.target.value === 'y' })}><option value="n">{tx("a.TimeOffPanel.leaveForApproval")}</option><option value="y">{tx("a.TimeOffPanel.approveNow")}</option></Select></Field>
          {isPast && <div className="md:col-span-6" data-testid="past-note"><Banner kind="info">{tx("a.TimeOffPanel.thisDateHasAlreadyPassed")}</Banner></div>}
          <div className="md:col-span-6"><Field label={isPast ? tx("a.TimeOffPanel.reasonRequired") : tx("a.TimeOffPanel.reasonOptional")}><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field></div>
          <div className="md:col-span-6 flex items-center gap-2"><Btn variant="primary" disabled={!f.employeeId || !f.startDate || !f.endDate || (isPast && f.reason.trim().length < 3)} onClick={create}>{tx("a.TimeOffPanel.save")}</Btn><Btn onClick={() => setF(null)}>{tx("a.TimeOffPanel.cancel")}</Btn>{error && <span className="text-[12px] text-[#BC3F3F]">{error}</span>}</div>
        </div>
      )}

      {result && (
        <Banner kind={result.left.length ? 'warn' : 'ok'} onClose={() => setResult(null)}>
          <div className="font-semibold">{result.text}</div>
          {result.left.length > 0 && <ul className="list-disc ps-4 mt-1 space-y-0.5">{result.left.slice(0, 8).map((l) => <li key={l.id}>{l.employeeName ?? tx("a.TimeOffPanel.aRequest")}: {l.why.join(' ')}</li>)}{result.left.length > 8 && <li>and {result.left.length - 8} more</li>}</ul>}
        </Banner>)}

      {view === 'list' && tab === 'waiting' && w && picked.length > 0 && (
        <div role="region" aria-label={tx("a.TimeOffPanel.selectedRequests")} className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] px-3.5 py-2.5">
          <span className="text-[13px] font-semibold">{picked.length} selected</span>
          <Btn variant="success" disabled={busy} onClick={() => void runBulk('APPROVED')}>{tx("a.TimeOffPanel.approveThatPassTheRules", { length: picked.length })}</Btn>
          <Btn disabled={busy} onClick={() => setBulk('decline')}>{tx("a.TimeOffPanel.decline4", { length: picked.length })}</Btn>
          <button className="text-[12px] underline text-[#525252]" onClick={() => gridApi.current?.deselectAll()}>{tx("a.TimeOffPanel.clear")}</button>
          <span className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.anythingThatDoesNotPass")}</span>
        </div>)}

      {view === 'plan'
        ? <LeavePlanPanel canWrite={can('workforce:write')} />
        : view === 'calendar'
        ? <Calendar statuses={statuses} reloadKey={tick} onOpen={setDrawer} />
        : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div aria-label={tx("a.TimeOffPanel.whichRequests")} role="group">
                <Seg options={[{ id: 'waiting', label: tx("a.TimeOffPanel.tabWaiting") + count('waiting') }, { id: 'upcoming', label: tx("a.TimeOffPanel.tabUpcoming") + count('upcoming') }, { id: 'history', label: tx("a.TimeOffPanel.tabHistory") + count('history') }]}
                  value={tab} onChange={(v) => { setTab(v as Tab); setPicked([]); }} />
              </div>
              <div className="w-60"><Input type="search" aria-label={tx("a.TimeOffPanel.searchAName")} placeholder={tx("a.TimeOffPanel.searchAName")} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            </div>
            {inTab === null ? (list.error ? <LoadFailed what="time-off requests" error={list.error} reload={list.reload} /> : <Waiting what="time-off requests" shape="table" reload={list.reload} />)
              : rows.length === 0 ? <Empty title={inTab.length ? tx("a.TimeOffPanel.noNameMatches") : tx(`a.TimeOffPanel.${{ waiting: 'nothingWaiting', upcoming: 'nothingUpcoming', history: 'nothingInHistory' }[tab]}`)}>{inTab.length ? '' : tx("a.TimeOffPanel.requestsAndApprovedLeaveAppear")}</Empty>
                : <Grid<TimeOff> key={tab} rowData={rows} columnDefs={cols} defaultColDef={{ sortable: true, resizable: true, cellStyle: { display: 'flex', alignItems: 'center' } }} loading={list.loading && !inTab.length} rowHeight={52} height={Math.min(580, 66 + rows.length * 52)}
                    getRowId={(p) => p.data.id} rowStyle={{ cursor: 'pointer' }}
                    onRowClicked={(e) => {
                      const on = e.event?.target as HTMLElement | null;
                      if (on?.closest('button, input, [col-id="ag-Grid-SelectionColumn"], [col-id="actions"]')) return;       // those do their own thing
                      setDrawer(e.data!.id);
                    }}
                    rowSelection={w && tab === 'waiting' ? { mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false } : undefined}
                    selectionColumnDef={{ pinned: 'left', width: 48, resizable: false, suppressHeaderMenuButton: true }}
                    onGridReady={(e) => { gridApi.current = e.api; }} onSelectionChanged={(e) => setPicked(e.api.getSelectedRows())} />}
          </>
        )}

      {drawer && <Drawer id={drawer} canDecide={w} onClose={() => setDrawer(null)} onDecided={(text) => { setDrawer(null); setNotice({ kind: 'ok', text }); refresh(); }} />}
      {bulk === 'decline' && (
        <Confirm title={`Decline ${picked.length} request${picked.length === 1 ? '' : 's'}?`} confirmLabel={tx("a.TimeOffPanel.decline2")} danger reason busy={busy} onCancel={() => setBulk(null)} onConfirm={(why) => void runBulk('REJECTED', why)}>
          <p>{tx("a.TimeOffPanel.eachPersonIsToldIt")}</p>
        </Confirm>)}
    </Card>
    <OffRequestsPanel />
    <LeaveBalances />
    </div>
  );
};
