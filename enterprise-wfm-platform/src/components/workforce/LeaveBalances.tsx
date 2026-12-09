/**
 * Workforce › Time Off › Leave balances. Two jobs:
 *   1. A person's balance for a year, and adjusting their days by hand (a grant, a deduction, a payout or a correction), each with a reason that is kept.
 *   2. Closing a leave year: what each person carries into the next year is written down once, so the next year starts from a record and not an estimate.
 */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { PersonPicker } from '../common/PersonPicker';
import { Banner, Btn, Card, Field, Input, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
const TYPES: Record<string, string> = { VACATION: 'Vacation', SICK: 'Sick leave', PERSONAL: 'Personal', HOLIDAY: 'Holiday', TRAINING: 'Training', LEAVE: 'Other leave', OTHER: 'Other' };
const KINDS = [['GRANT', 'Add days (a grant)'], ['DEDUCT', 'Take days off'], ['PAYOUT', 'Paid out in cash'], ['CORRECTION', 'Correction (plus or minus)']] as const;
type Balance = { type: string; entitledDays: number; accruedDays: number; carriedOverDays: number; expiredDays: number; adjustedDays: number; usedDays: number; remainingDays: number; carryExpiresOn: string | null; estimated: boolean };
type Adjustment = { id: string; type: string; year: number; days: number; kind: string; reason: string; createdBy: string; createdAt: string };
type CloseState = { year: number; currentYear: number; from: string; to: string; canClose: boolean; closed: { people: number; closedAt: string; closedBy: string } | null; preview: { people: number; byType: { type: string; people: number; carriedOut: number; lapsed: number; expired: number; used: number }[] } };
const thisYear = new Date().getFullYear();
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString(loc('en-US'));

const PersonBalances: React.FC = () => {
  const { can } = useForecast();
  const [person, setPerson] = useState('');
  const [picked, setYear] = useState<number | null>(null);      // null: the current leave year, which the server knows
  const [tick, setTick] = useState(0);
  const data = useApi<{ year: number; currentYear: number; from: string; to: string; balances: Balance[]; adjustments: Adjustment[] }>(person ? `/self-service/leave/balances?employeeId=${person}${picked ? `&year=${picked}` : ''}` : null, [person, picked, tick]);
  const current = data.data?.currentYear ?? thisYear, year = picked ?? current;
  const [f, setF] = useState({ type: 'VACATION', kind: 'GRANT', days: '', reason: '' });
  const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const canWrite = can('workforce:write');

  const save = async () => {
    setErr(''); setOk(''); setBusy(true);
    try {
      await api('/self-service/leave/adjustments', { method: 'POST', body: { employeeId: person, type: f.type, year, kind: f.kind, days: Number(f.days), reason: f.reason.trim() } });
      setOk('Saved. The balance is updated.'); setF({ ...f, days: '', reason: '' }); setTick((n) => n + 1);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const bad = !f.days || Number(f.days) === 0 || Number.isNaN(Number(f.days)) || f.reason.trim().length < 3 || (f.kind !== 'CORRECTION' && Number(f.days) < 0);

  return (
    <Card title={tx("a.LeaveBalances.aPersonSLeaveBalance")} sub={tx("a.LeaveBalances.whatTheyHaveWhatCarried")}>
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,320px)_120px] gap-3 items-end">
        <Field label={tx("a.LeaveBalances.person")}><PersonPicker value={person} onChange={(id) => { setPerson(id); setErr(''); setOk(''); }} /></Field>
        <Field label={tx("a.LeaveBalances.year")}><Select value={year} onChange={(e) => setYear(Number(e.target.value))}>{[current + 1, current, current - 1, current - 2].map((y) => <option key={y} value={y}>{y}</option>)}</Select></Field>
      </div>
      {person && data.data && !data.data.from.endsWith('-01-01') && <p className="text-[11px] text-[#6B6B6B]">{data.data.from} to {data.data.to}</p>}
      {!person ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.chooseAPersonToSee")}</p> : data.error ? <Banner kind="err">{data.error}</Banner> : !data.data ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.loading")}</p> : (
        <>
          {data.data.balances.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.noLeaveAllowanceIsSet")}</p> : (
            <table className="w-full text-[12px]">
              <thead className="text-start text-[#6B6B6B]"><tr><th className="py-1">{tx("a.LeaveBalances.leave")}</th><th className="text-end">{tx("a.LeaveBalances.entitled")}</th><th className="text-end">{tx("a.LeaveBalances.carriedIn")}</th><th className="text-end">{tx("a.LeaveBalances.adjusted")}</th><th className="text-end">{tx("a.LeaveBalances.used")}</th><th className="text-end">{tx("a.LeaveBalances.lapsed")}</th><th className="text-end">{tx("a.LeaveBalances.left")}</th></tr></thead>
              <tbody>{data.data.balances.map((b) => (
                <tr key={b.type} className="border-t border-[#E5E5E0]">
                  <td className="py-1.5 font-semibold">{TYPES[b.type] ?? b.type}</td>
                  <td className="text-end tabular-nums">{num(b.entitledDays)}</td>
                  <td className="text-end tabular-nums">{num(b.carriedOverDays)}{b.estimated && <span title={tx("a.LeaveBalances.lastYearIsNotClosed")} className="ms-1 text-[#B7791F]">≈</span>}</td>
                  <td className="text-end tabular-nums">{b.adjustedDays > 0 ? '+' : ''}{num(b.adjustedDays)}</td>
                  <td className="text-end tabular-nums">{num(b.usedDays)}</td>
                  <td className="text-end tabular-nums" title={b.carryExpiresOn ? tx("a.LeaveBalances.carriedDaysNotUsedBy", { carryExpiresOn: b.carryExpiresOn }) : undefined}>{num(b.expiredDays)}</td>
                  <td className="text-end tabular-nums font-semibold">{num(b.remainingDays)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {data.data.balances.some((b) => b.estimated) && <p className="text-[11px] text-[#B7791F]">{tx("a.LeaveBalances.meansLastYearHasNot")}</p>}

          {canWrite && data.data.balances.length > 0 && (
            <div className="border-t border-[#E5E5E0] pt-3 space-y-3">
              <div className="text-[12px] font-semibold">{tx("a.LeaveBalances.adjustDaysFor", { year })}</div>
              {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
              {ok && <Banner kind="ok" onClose={() => setOk('')}>{ok}</Banner>}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <Field label={tx("a.LeaveBalances.leave")}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{data.data.balances.map((b) => <option key={b.type} value={b.type}>{TYPES[b.type] ?? b.type}</option>)}</Select></Field>
                <Field label={tx("a.LeaveBalances.whatHappened")}><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
                <Field label={tx("a.LeaveBalances.days")} hint={f.kind === 'CORRECTION' ? tx("a.LeaveBalances.minusTakesDaysOff") : undefined}><Input type="number" step={0.5} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
                <Field label={tx("a.LeaveBalances.why")}><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={tx("a.LeaveBalances.forExampleLongServiceAward")} /></Field>
              </div>
              <Btn variant="primary" disabled={busy || bad} onClick={save}>{busy ? tx("a.LeaveBalances.saving") : tx("a.LeaveBalances.saveAdjustment")}</Btn>
            </div>
          )}

          {data.data.adjustments.length > 0 && (
            <div className="border-t border-[#E5E5E0] pt-3">
              <div className="text-[12px] font-semibold mb-1.5">{tx("a.LeaveBalances.adjustmentsIn", { year })}</div>
              <ul className="space-y-1 text-[12px]">{data.data.adjustments.map((a) => (
                <li key={a.id} className="flex flex-wrap gap-x-3">
                  <span className="font-semibold tabular-nums w-14">{a.days > 0 ? '+' : ''}{num(a.days)} d</span>
                  <span>{TYPES[a.type] ?? a.type} · {KINDS.find(([k]) => k === a.kind)?.[1] ?? a.kind}</span>
                  <span className="text-[#525252]">“{a.reason}”</span>
                  <span className="text-[#6B6B6B]">{a.createdBy}, {new Date(a.createdAt).toLocaleDateString(loc('en-GB'))}</span>
                </li>
              ))}</ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
};

const YearEnd: React.FC = () => {
  const { can } = useForecast();
  const [picked, setYear] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const s = useApi<CloseState>(`/self-service/leave/year-close${picked ? `?year=${picked}` : ''}`, [picked, tick]);
  const current = s.data?.currentYear ?? thisYear, year = picked ?? current - 1;
  const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState(false);
  const canWrite = can('workforce:write');

  const close = async () => {
    setErr(''); setOk(''); setBusy(true);
    try { await api('/self-service/leave/year-close', { method: 'POST', body: { year, reason: reason.trim() } }); setOk(`${year} is closed. ${year + 1} now starts from what each person carries.`); setReason(''); setConfirm(false); setTick((n) => n + 1); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Card title={tx("a.LeaveBalances.closeALeaveYear")} sub={tx("a.LeaveBalances.atTheEndOfThe")}>
      <div className="max-w-[160px]"><Field label={tx("a.LeaveBalances.year")}><Select value={year} onChange={(e) => { setYear(Number(e.target.value)); setOk(''); setErr(''); setConfirm(false); }}>{[current - 1, current - 2, current - 3].map((y) => <option key={y} value={y}>{y}</option>)}</Select></Field></div>
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      {ok && <Banner kind="ok" onClose={() => setOk('')}>{ok}</Banner>}
      {!s.data ? <p className="text-[12px] text-[#6B6B6B]">{s.error ?? tx("a.LeaveBalances.loading")}</p> : (
        <>
          {s.data.closed
            ? <Banner kind="ok">{tx("a.LeaveBalances.wasClosedOn", { year })}{' '}{new Date(s.data.closed.closedAt).toLocaleDateString(loc('en-GB'))}{' '}{tx("a.LeaveBalances.byFor", { closedBy: s.data.closed.closedBy })}{' '}{s.data.closed.people.toLocaleString(loc('en-US'))}{' '}{tx("a.LeaveBalances.peopleClosingAgainRecalculatesIt")}</Banner>
            : <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.hasNotBeenClosedUntil", { year })}</p>}
          {s.data.preview.byType.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.noLeaveAllowanceIsSet2")}</p> : (
            <table className="w-full text-[12px]">
              <thead className="text-start text-[#6B6B6B]"><tr><th className="py-1">{tx("a.LeaveBalances.leave")}</th><th className="text-end">{tx("a.LeaveBalances.people")}</th><th className="text-end">{tx("a.LeaveBalances.daysUsed")}</th><th className="text-end">{tx("a.LeaveBalances.carriedForward")}</th><th className="text-end">{tx("a.LeaveBalances.lapseAtYearEnd")}</th><th className="text-end">{tx("a.LeaveBalances.carriedDaysNotUsedIn")}</th></tr></thead>
              <tbody>{s.data.preview.byType.map((t) => (
                <tr key={t.type} className="border-t border-[#E5E5E0]">
                  <td className="py-1.5 font-semibold">{TYPES[t.type] ?? t.type}</td><td className="text-end tabular-nums">{t.people.toLocaleString(loc('en-US'))}</td><td className="text-end tabular-nums">{num(t.used)}</td>
                  <td className="text-end tabular-nums">{num(t.carriedOut)}</td><td className="text-end tabular-nums">{num(t.lapsed)}</td><td className="text-end tabular-nums">{num(t.expired)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {canWrite && s.data.canClose && (
            <div className="border-t border-[#E5E5E0] pt-3 space-y-3">
              <Field label={tx("a.LeaveBalances.whyAreYouClosingIt")} hint={tx("a.LeaveBalances.keptInTheAuditTrail")}><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx("a.LeaveBalances.forExampleYearEnd")} /></Field>
              {!confirm ? <Btn variant="primary" disabled={reason.trim().length < 3} onClick={() => setConfirm(true)}>{s.data.closed ? tx("a.LeaveBalances.recalculate", { year }) : tx("a.LeaveBalances.close", { year })}</Btn> : (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12px]">{tx("a.LeaveBalances.thisWritesTheBalancesAbove")}{' '}{s.data.preview.people.toLocaleString(loc('en-US'))}{' '}{tx("a.LeaveBalances.peopleContinue")}</span>
                  <Btn variant="primary" disabled={busy} onClick={close}>{busy ? tx("a.LeaveBalances.closing") : tx("a.LeaveBalances.yesClose", { year })}</Btn><Btn disabled={busy} onClick={() => setConfirm(false)}>{tx("a.LeaveBalances.notYet")}</Btn>
                </div>
              )}
            </div>
          )}
          {!s.data.canClose && <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeaveBalances.aYearCanBeClosed")}</p>}
        </>
      )}
    </Card>
  );
};

export const LeaveBalances: React.FC = () => (
  <div className="space-y-4">
    <PersonBalances />
    <YearEnd />
  </div>
);
