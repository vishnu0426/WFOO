/**
 * Workforce > Time Off. A list or a calendar of leave requests; opening one shows a drawer with the person's balance, the rules, the team's daily limit and what approving does to
 * cover on each day, so a manager decides with the risk in front of them. Waiting requests can be ticked and approved together: only those that pass every check are approved.
 */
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
                      <div><b>{c.oldLabel}</b> to <b>{c.newLabel}</b> · {c.actor} · {new Date(c.at).toLocaleString()}</div>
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
  const [statuses, setStatuses] = useState<string[]>([]);
  const [view, setView] = useState<'list' | 'calendar' | 'plan'>('list');
  const list = useApi<TimeOff[]>(`/workforce/time-off${statuses.length ? `?statuses=${statuses.join(',')}` : ''}`, [tick, statuses.join(',')]);
  const [f, setF] = useState<{ employeeId: string; type: string; startDate: string; endDate: string; reason: string; approve: boolean } | null>(null);
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState<string | null>(null);
  const [picked, setPicked] = useState<TimeOff[]>([]);
  const [bulk, setBulk] = useState<null | 'decline'>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; left: BulkResult['left'] } | null>(null);
  const gridApi = useRef<any>(null);
  const w = can('workforce:write') || can('requests:approve');
  const waiting = (list.data ?? []).filter((t) => t.status === 'REQUESTED').length;
  const refresh = useCallback(() => setTick((x) => x + 1), []);

  const todayLocal = new Date().toISOString().slice(0, 10);
  const sixMonthsBack = new Date(Date.now() - 183 * 86_400_000).toISOString().slice(0, 10);
  const isPast = !!f && !!f.startDate && f.startDate < todayLocal;
  const create = async () => {
    if (!f) return; setError('');
    try { await api('/workforce/time-off', { method: 'POST', body: f }); setF(null); refresh(); } catch (e: any) { setError(e.message); }
  };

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

  const cols = useMemo<ColDef<TimeOff>[]>(() => [
    { headerName: tx("a.TimeOffPanel.employee"), field: 'employeeName', minWidth: 170, cellRenderer: (p: any) => <button className="underline text-start font-medium" aria-label={tx("a.TimeOffPanel.reviewRequest", { value: p.value })} onClick={() => setDrawer(p.data.id)}>{p.value}</button> },
    { headerName: tx("a.TimeOffPanel.type"), field: 'type', valueFormatter: (p) => cap(p.value), width: 110 },
    { headerName: tx("a.TimeOffPanel.from"), field: 'startDate', valueFormatter: (p) => dayYear(p.value) },
    { headerName: tx("a.TimeOffPanel.to"), field: 'endDate', valueFormatter: (p) => dayYear(p.value) },
    { headerName: tx("a.TimeOffPanel.days"), field: 'days', type: 'rightAligned', width: 80 },
    { headerName: tx("a.TimeOffPanel.status"), field: 'status', width: 130, cellRenderer: (p: any) => <span className="flex items-center gap-1 h-full"><Pill tone={STATUS_TONE[p.value as keyof typeof STATUS_TONE]}>{STATUS_LABEL[p.value as keyof typeof STATUS_LABEL]}</Pill>{p.data?.escalatedAt && p.value === 'REQUESTED' && <Pill tone="warn" title={tx("a.TimeOffPanel.waitedLongerThanTheEscalation")}>{tx("a.TimeOffPanel.overdue")}</Pill>}</span> },
    { headerName: tx("a.TimeOffPanel.reasonNote"), field: 'reason', flex: 2, minWidth: 150 },
    { headerName: tx("a.TimeOffPanel.decided"), valueGetter: (p) => (p.data!.decidedBy ? `${p.data!.decidedBy}${p.data!.decidedLevel ? ` (${p.data!.decidedLevel === 'SUPERVISOR' ? 'supervisor' : 'manager'})` : ''} · ${when(p.data!.decidedAt)}` : ''), minWidth: 190 },
    { headerName: '', width: 190, sortable: false, filter: false, cellRenderer: (p: any) => (
      <span className="flex gap-3 items-center h-full text-[12px]">
        {w && p.data.status === 'REQUESTED' && <><button className="font-semibold text-[#2A7553] underline" aria-label={tx("a.TimeOffPanel.approve2", { employeeName: p.data.employeeName })} onClick={() => void quickApprove(p.data)}>{tx("a.TimeOffPanel.approve")}</button><button className="font-semibold text-[#BC3F3F] underline" aria-label={tx("a.TimeOffPanel.decline3", { employeeName: p.data.employeeName })} onClick={() => setDrawer(p.data.id)}>{tx("a.TimeOffPanel.decline2")}</button></>}
        <button className="underline text-[#525252]" aria-label={tx("a.TimeOffPanel.review2", { employeeName: p.data.employeeName })} onClick={() => setDrawer(p.data.id)}>{tx("a.TimeOffPanel.review")}</button>
      </span>) },
  ], [w]);

  const rows = list.data ?? [];
  return (
    <div className="space-y-4">
    <Card title={tx("a.TimeOffPanel.timeOff")} sub={tx("a.TimeOffPanel.approvedTimeOffBlocksScheduling")}
      actions={<>
        <Seg options={[{ id: 'list', label: tx("a.TimeOffPanel.list") }, { id: 'calendar', label: tx("a.TimeOffPanel.calendar") }, { id: 'plan', label: tx("a.TimeOffPanel.plan") }]} value={view} onChange={(v) => setView(v as 'list' | 'calendar' | 'plan')} />
        <MultiSelect ariaLabel="Status" allLabel="All requests" noun={['status', 'statuses']} value={statuses} onChange={setStatuses} options={[{ value: 'REQUESTED', label: tx("a.TimeOffPanel.waiting") }, { value: 'APPROVED', label: tx("a.TimeOffPanel.approved") }, { value: 'REJECTED', label: tx("a.TimeOffPanel.declined") }, { value: 'CANCELLED', label: tx("a.TimeOffPanel.cancelled") }]} />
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

      {view === 'list' && w && picked.length > 0 && (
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
        : list.data === null ? (list.error ? <LoadFailed what="time-off requests" error={list.error} reload={list.reload} /> : <Waiting what="time-off requests" shape="table" reload={list.reload} />)
          : rows.length === 0 ? <Empty title={tx("a.TimeOffPanel.noTimeOffRequests")}>{tx("a.TimeOffPanel.requestsAndApprovedLeaveAppear")}</Empty>
            : <>
              {waiting > 0 && <p className="text-[12px] text-[#6B6B6B]">{tx("a.TimeOffPanel.waitingForADecisionTick", { waiting })}</p>}
              <Grid<TimeOff> rowData={rows} columnDefs={cols} defaultColDef={{ sortable: true, resizable: true }} loading={list.loading} height={Math.min(560, 90 + rows.length * 42)}
                getRowId={(p) => p.data.id}
                rowSelection={w ? { mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false, isRowSelectable: (n) => n.data?.status === 'REQUESTED' } : undefined}
                selectionColumnDef={{ pinned: 'left', width: 48, resizable: false, suppressHeaderMenuButton: true }}
                onGridReady={(e) => { gridApi.current = e.api; }} onSelectionChanged={(e) => setPicked(e.api.getSelectedRows())} />
            </>}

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
