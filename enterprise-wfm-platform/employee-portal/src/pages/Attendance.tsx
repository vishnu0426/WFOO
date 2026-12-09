/**
 * Attendance: the person's own days for a month (shift, clock times, anything marked as a problem) and a way to dispute a problem. A manager or supervisor decides; the answer shows here.
 */
import React, { useState } from 'react';
import { api, ApiError } from '../api';
import { useLoad, Banner, Btn, Busy, Card, Empty, Field, Pill, Stat, Textarea, dayLabel } from '../ui';
import { loc } from '../i18n/locale';

const KIND: Record<string, string> = { missed: 'Missed punch', late: 'Late', early: 'Left early', open: 'No clock-out' };
const STATUS: Record<string, { text: string; tone: 'good' | 'bad' | 'warn' }> = { OPEN: { text: 'Waiting for an answer', tone: 'warn' }, ACCEPTED: { text: 'Accepted', tone: 'good' }, REJECTED: { text: 'Not accepted', tone: 'bad' } };
interface Day { day: string; shift: string | null; scheduledHours: number; actualHours: number; issues: string[]; lateMinutes: number; earlyLeaveMinutes: number; punches: { clockIn: string; clockOut: string | null }[]; excused: string[] }
interface Dispute { id: string; day: string; kind: string; note: string; status: string; response: string }

const shiftMonth = (m: string, by: number) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7); };
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(loc('en'), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const clock = (s: string) => s.slice(11, 16);

interface Mine { linked: boolean; adherence?: { scheduledMin: number; adherentMin: number }[]; worked?: { hours: number }[]; scheduled?: { hours: number }[] }

/** The person's own figures for the last 28 days. A figure with nothing behind it is a dash, never zero. */
const MyFigures: React.FC = () => {
  const { data } = useLoad<Mine>('/reports/mine');
  if (!data?.linked) return null;
  const sum = <T,>(list: T[] | undefined, f: (x: T) => number) => (list ?? []).reduce((t, x) => t + Number(f(x)), 0);
  const planned = sum(data.adherence, (x) => x.scheduledMin);
  const hours = (list?: { hours: number }[]) => (list?.length ? `${Math.round(sum(list, (x) => x.hours) * 10) / 10} h` : '—');
  return (
    <Card title="My figures" sub="The last 28 days.">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Schedule adherence" value={planned > 0 ? `${Math.round((sum(data.adherence, (x) => x.adherentMin) / planned) * 1000) / 10}%` : '—'} sub="Time you were doing what your schedule said" />
        <Stat label="Scheduled" value={hours(data.scheduled)} sub="Shift time in published schedules" />
        <Stat label="Clocked" value={hours(data.worked)} sub="From your clock-in and clock-out times" />
      </div>
    </Card>
  );
};

export const Attendance: React.FC = () => {
  const [month, setMonth] = useState('');
  const { data, error, loading, reload } = useLoad<{ month: string; today: string; days: Day[]; disputes: Dispute[] }>(`/me/attendance${month ? `?month=${month}` : ''}`, [month]);
  const [asking, setAsking] = useState<{ day: string; kind: string } | null>(null);
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const send = async () => {
    if (!asking) return;
    setBusy(true); setErr('');
    try { await api('/me/attendance/disputes', { method: 'POST', body: { ...asking, note: note.trim() } }); setAsking(null); setNote(''); reload(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not send it. Try again.'); } finally { setBusy(false); }
  };
  const withdraw = async (id: string) => {
    setErr('');
    try { await api(`/me/attendance/disputes/${id}/withdraw`, { method: 'POST' }); reload(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not withdraw it.'); }
  };

  if (loading && !data) return <Busy />;
  if (error) return <Banner kind="err">{error}</Banner>;
  if (!data) return null;
  const days = data.days.filter((d) => d.day <= data.today).slice().reverse();
  return (
    <div className="space-y-4">
      <MyFigures />
      <Card title="My attendance" sub="Your shifts and clock times. If something marked here is wrong, say so and your manager will look at it."
        actions={<span className="flex items-center gap-2"><Btn onClick={() => setMonth(shiftMonth(data.month, -1))}>Previous</Btn><span className="text-[13px] font-semibold">{monthName(data.month)}</span><Btn onClick={() => setMonth(shiftMonth(data.month, 1))} disabled={data.month >= data.today.slice(0, 7)}>Next</Btn></span>}>
        {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
        {!days.length ? <Empty title="Nothing for this month yet" /> : (
          <ul className="divide-y divide-[#E5E5E0]">
            {days.map((d) => (
              <li key={d.day} className="py-2.5 space-y-1.5 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{dayLabel(d.day)}</span>
                  <span className="text-[#6B6B6B]">{d.shift ? `Shift ${d.shift}` : 'Not scheduled'}</span>
                  <span className="text-[#6B6B6B]">{d.punches.length ? d.punches.map((p) => `${clock(p.clockIn)}–${p.clockOut ? clock(p.clockOut) : '…'}`).join(', ') : 'No clock times'}</span>
                  {d.excused.length > 0 && <Pill tone="neutral">Excused</Pill>}
                </div>
                {d.issues.filter((i) => KIND[i]).map((i) => {
                  const dispute = data.disputes.find((x) => x.day === d.day && x.kind === i);
                  const open = asking?.day === d.day && asking.kind === i;
                  return (
                    <div key={i} className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={i === 'missed' ? 'bad' : 'warn'}>{KIND[i]}{i === 'late' ? ` ${d.lateMinutes} min` : i === 'early' ? ` ${d.earlyLeaveMinutes} min` : ''}</Pill>
                        {dispute && <Pill tone={STATUS[dispute.status].tone}>{STATUS[dispute.status].text}</Pill>}
                        {dispute?.response && <span className="text-[12px] text-[#525252]">{dispute.response}</span>}
                        {dispute?.status === 'OPEN' ? <button className="text-[12px] underline" onClick={() => void withdraw(dispute.id)}>Withdraw</button>
                          : !open && <button className="text-[12px] underline" onClick={() => { setAsking({ day: d.day, kind: i }); setNote(''); setErr(''); }}>This is wrong</button>}
                      </div>
                      {open && (
                        <div className="space-y-2">
                          <Field label="What happened?"><Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
                          <div className="flex gap-2"><Btn variant="primary" disabled={busy || note.trim().length < 3} onClick={() => void send()}>Send</Btn><Btn onClick={() => setAsking(null)}>Cancel</Btn></div>
                        </div>)}
                    </div>);
                })}
              </li>))}
          </ul>)}
      </Card>
    </div>
  );
};
