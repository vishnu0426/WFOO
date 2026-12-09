/**
 * Two additions to Time & attendance: one person's month on a calendar, and the list of disputes employees have raised about their days, to accept or reject.
 */
import React, { useState } from 'react';
import { api, AttendanceDay, AttendanceReason, dayYear, dec } from '../../services/api';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Pill, Select } from '../forecasting/ui';
import { loc } from '../../i18n/locale';

const KIND: Record<string, string> = { missed: 'Missed punch', late: 'Late', early: 'Early leave', open: 'Still clocked in' };
const REASON: Record<AttendanceReason, string> = {
  APPROVED_ABSENCE: 'Approved absence not entered', CLOCK_FAULT: 'Clock or badge fault', SYSTEM_OUTAGE: 'System outage', WORKED_ELSEWHERE: 'Worked at another site', MANAGER_OVERRIDE: 'Manager decision', OTHER: 'Other (say what happened)',
};

export interface Dispute { id: string; employeeId: string; employeeName: string; employeeNumber: string; day: string; kind: string; note: string; status: string; response: string; createdAt: string; decidedBy: string | null }

const shiftMonth = (m: string, by: number) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7); };
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(loc('en'), { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A month as weeks of seven, the first day of the week being the group's pay week. */
export const MonthCalendar: React.FC<{ employeeId: string; month: string; weekStart: number }> = ({ employeeId, month: first, weekStart }) => {
  const [month, setMonth] = useState(first);
  const res = useApi<{ days: AttendanceDay[]; from: string; to: string }>(`/attendance/month?employeeId=${employeeId}&month=${month}`);
  const byDay = new Map((res.data?.days ?? []).map((d) => [d.day, d]));
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const dow = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  const lead = (dow(`${month}-01`) - weekStart + 7) % 7;
  const worked = (res.data?.days ?? []).reduce((s, d) => s + d.actualHours, 0), planned = (res.data?.days ?? []).reduce((s, d) => s + d.scheduledHours, 0);
  const problems = (res.data?.days ?? []).filter((d) => d.issues.some((i) => i === 'missed' || i === 'late' || i === 'early')).length;
  const names = Array.from({ length: 7 }, (_, i) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(weekStart + i) % 7]);
  return (
    <div className="space-y-2" data-testid="month-calendar">
      <div className="flex items-center justify-between gap-2">
        <Btn onClick={() => setMonth(shiftMonth(month, -1))}>Previous</Btn>
        <span className="text-[13px] font-semibold">{monthName(month)}</span>
        <Btn onClick={() => setMonth(shiftMonth(month, 1))}>Next</Btn>
      </div>
      {res.error && <Banner kind="err">{res.error}</Banner>}
      {res.data && <p className="text-[12px] text-[#6B6B6B]">Scheduled {dec(planned, 1)} h · worked {dec(worked, 1)} h · {problems} day{problems === 1 ? '' : 's'} with a problem</p>}
      <div className="grid grid-cols-7 gap-1 text-[11px]">
        {names.map((n) => <div key={n} className="text-center font-semibold text-[#6B6B6B]">{n}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`lead${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, '0')}`, d = byDay.get(day);
          const bad = d?.issues.includes('missed'), warn = d?.issues.some((x) => x === 'late' || x === 'early' || x === 'unscheduled');
          const text = !d ? '' : bad ? 'Missed' : d.issues.includes('late') ? 'Late' : d.issues.includes('early') ? 'Early' : d.issues.includes('excused') ? 'Excused' : d.issues.includes('upcoming') ? 'Not due' : `${dec(d.actualHours, 1)} h`;
          return (
            <div key={day} title={d ? `${d.shift ? `Scheduled ${d.shift}` : 'Not scheduled'}; worked ${dec(d.actualHours, 1)} h` : 'No shift, no punch'}
              className={`min-h-[44px] rounded border p-1 ${bad ? 'border-[#BC3F3F] text-[#BC3F3F]' : warn ? 'border-[#8F6200] text-[#8F6200]' : 'border-[#E5E5E0]'} ${d ? '' : 'bg-[#FAFAF8] text-[#6B6B6B]'}`}>
              <div className="font-semibold">{i + 1}</div><div>{text}</div>
            </div>);
        })}
      </div>
    </div>
  );
};

export const DisputesCard: React.FC<{ canDecide: boolean; tick: number; onDecided: (text: string) => void }> = ({ canDecide, tick, onDecided }) => {
  const [status, setStatus] = useState('OPEN');
  const res = useApi<Dispute[]>(`/attendance/disputes?status=${status}`, [tick]);
  const [deciding, setDeciding] = useState<{ d: Dispute; accept: boolean } | null>(null);
  const [response, setResponse] = useState(''), [reasonCode, setReason] = useState<AttendanceReason>('CLOCK_FAULT'), [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const start = (d: Dispute, accept: boolean) => { setDeciding({ d, accept }); setResponse(''); setPaid(false); setError(''); };
  const decide = async () => {
    if (!deciding) return;
    setBusy(true); setError('');
    try {
      await api(`/attendance/disputes/${deciding.d.id}/decide`, { method: 'POST', body: { accept: deciding.accept, response: response.trim(), reasonCode, paid } });
      setDeciding(null); res.reload(); onDecided(deciding.accept ? 'Dispute accepted and the day excused.' : 'Dispute rejected.');
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const rows = res.data ?? [];
  if (status === 'OPEN' && !rows.length && !res.error) return null;                 // nothing to decide: stay out of the way
  return (
    <Card title={`Disputes${status === 'OPEN' ? ` waiting (${rows.length})` : ''}`} sub="Employees saying a problem shown on their day is wrong."
      actions={<Select aria-label="Which disputes" value={status} onChange={(e) => setStatus(e.target.value)}><option value="OPEN">Waiting</option><option value="ACCEPTED">Accepted</option><option value="REJECTED">Rejected</option></Select>}>
      {res.error && <Banner kind="err">{res.error}</Banner>}
      {!rows.length && <p className="text-[13px] text-[#6B6B6B]">None.</p>}
      <ul className="divide-y divide-[#E5E5E0]">
        {rows.map((d) => (
          <li key={d.id} className="py-2.5 text-[13px] space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{d.employeeName}</span><span className="text-[#6B6B6B]">{d.employeeNumber} · {dayYear(d.day)}</span><Pill tone="warn">{KIND[d.kind]}</Pill>
              {d.status === 'OPEN' && canDecide && <span className="ms-auto flex gap-2"><Btn onClick={() => start(d, true)}>Accept</Btn><Btn onClick={() => start(d, false)}>Reject</Btn></span>}
              {d.status !== 'OPEN' && <span className="ms-auto text-[12px] text-[#6B6B6B]">{d.status.toLowerCase()} by {d.decidedBy}</span>}
            </div>
            <p className="text-[#525252]">“{d.note}”{d.response ? ` · Answer: ${d.response}` : ''}</p>
            {deciding?.d.id === d.id && (
              <div className="rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] p-3 space-y-2">
                {deciding.accept && <Field label="Reason for excusing the day"><Select value={reasonCode} onChange={(e) => setReason(e.target.value as AttendanceReason)}>{(Object.keys(REASON) as AttendanceReason[]).map((r) => <option key={r} value={r}>{REASON[r]}</option>)}</Select></Field>}
                <Field label={deciding.accept ? 'Answer to the person (optional)' : 'Why it is rejected (the person sees this)'}><Input value={response} maxLength={300} onChange={(e) => setResponse(e.target.value)} /></Field>
                {deciding.accept && d.kind === 'missed' && <label className="flex items-center gap-2"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />Pay the scheduled hours</label>}
                {error && <Banner kind="err">{error}</Banner>}
                <div className="flex gap-2"><Btn variant="primary" disabled={busy || (!deciding.accept && response.trim().length < 3)} onClick={() => void decide()}>{deciding.accept ? 'Accept and excuse' : 'Reject'}</Btn><Btn onClick={() => setDeciding(null)}>Cancel</Btn></div>
              </div>)}
          </li>))}
      </ul>
    </Card>
  );
};
