/** Reports sent on a timetable: setting one up for the report being looked at, the list of them with past runs, and the logo shown on PDF reports. */
import React, { useEffect, useRef, useState } from 'react';
import { api, download } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Pill, Select } from '../forecasting/ui';
import { LoadFailed, Waiting } from '../common/loading';
import { whenText, type Catalog, type Column, type Params } from './shared';
import { notReady, summary, type Planned } from './scheduleText';

interface Recipients { emails: string[]; roles: string[]; webhooks: string[] }
interface Sched {
  id: string; name: string; report: string; groupId: string | null; groupName: string | null; range: string; frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY'; dayOfWeek: number | null; dayOfMonth: number | null; hour: number; timezone: string;
  recipients: Recipients; params: Params; condition: { column: string; op: string; value: number } | null; enabled: boolean; format: string; nextRunAt: string | null; lastRunAt: string | null; createdBy: string | null;
}
interface Run { id: string; status: string; rows: number | null; error: string | null; note: string | null; ranAt: string; sentTo: number; from: string; to: string; hasCsv: boolean; hasPdf: boolean; hasXlsx: boolean }

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const BASE_ROLES: [string, string][] = [['WFM_ADMIN', 'Administrators'], ['WFM_MANAGER', 'Managers'], ['SCHEDULER', 'Schedulers'], ['FORECAST_PLANNER', 'Planners'], ['SUPERVISOR_RTA', 'Supervisors'], ['ANALYST', 'Analysts']];
const FORMATS: [string, string][] = [['XLSX', 'Excel'], ['CSV', 'CSV'], ['PDF', 'PDF'], ['BOTH', 'CSV and PDF']];

/** Roles that can be sent to: the built-in ones and any the organisation made (listed for people who may see users). */
function useRoles(): [string, string][] {
  const { can } = useForecast();
  const m = useApi<{ custom?: { code: string; name: string }[] }>(can('users:read') ? '/rbac/matrix' : null);
  return [...BASE_ROLES, ...(m.data?.custom ?? []).map((c) => [c.code, c.name] as [string, string])];
}

export const ScheduleForm: React.FC<{ report: string; label: string; params: Params; columns: Column[]; ranges: Catalog['ranges']; pdf: boolean; onDone: (message: string) => void; onCancel: () => void; /** the report (and group) fields, when the report is chosen in this form */ chooser?: React.ReactNode; /** why it cannot be saved, from outside the form */ blocked?: string }> = ({ report, label, params, columns, ranges, pdf, onDone, onCancel, chooser, blocked }) => {
  const roles = useRoles();
  const { can } = useForecast();
  const [f, setF] = useState({ name: label.slice(0, 80), range: params.range ?? 'YESTERDAY', frequency: 'WEEKLY', dayOfWeek: 0, dayOfMonth: 1, hour: 7, emails: '', webhook: '', roles: [] as string[], format: 'XLSX', column: '', op: '<', value: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const before = useRef({ report, label });
  useEffect(() => {
    if (before.current.report === report) return;
    const was = before.current.label;
    before.current = { report, label };
    setF((x) => ({ ...x, name: x.name === was.slice(0, 80) ? label.slice(0, 80) : x.name, range: params.range ?? x.range, column: '', value: '', format: !pdf && (x.format === 'PDF' || x.format === 'BOTH') ? 'XLSX' : x.format }));
  }, [report, label, params.range, pdf]);
  const numberColumns = columns.filter((c) => c.type === 'number' || c.type === 'percent' || c.type === 'hours' || c.type === 'money');
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api('/reports/schedules', { method: 'POST', body: {
        name: f.name.trim(), report, groupId: params.groupId ?? null, range: f.range, frequency: f.frequency, dayOfWeek: f.frequency === 'WEEKLY' ? f.dayOfWeek : null, dayOfMonth: f.frequency === 'MONTHLY' ? f.dayOfMonth : null, hour: f.hour, format: f.format,
        recipients: { emails: f.emails.split(/[\s,;]+/).filter(Boolean), roles: f.roles, webhooks: f.webhook.trim() ? [f.webhook.trim()] : [] },
        params: { teamId: params.teamId ?? null, queueId: params.queueId ?? null, employeeId: params.employeeId ?? null, grain: params.grain ?? null, by: params.by ?? null },
        condition: f.column && f.value.trim() !== '' ? { column: f.column, op: f.op, value: Number(f.value) } : null,
      } });
      onDone('Scheduled. It is in the list below.');
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const { groups, session } = useForecast();
  const channels = useApi<{ email: { enabled: boolean } }>(can('users:read') ? '/channels/settings' : null);
  // the clock the timetable runs on: the chosen group's, else the organisation's (the server uses the same)
  const zoneName = groups.find((g) => g.id === params.groupId)?.timezone ?? session?.tenant?.timezone ?? 'UTC';
  const zone = zoneName.includes('/') ? `${zoneName.split('/').pop()!.replace(/_/g, ' ')} time` : `${zoneName} time`;
  const emails = f.emails.split(/[\s,;]+/).filter(Boolean);
  const planned: Planned = { name: f.name, rangeLabel: ranges.find((r) => r.id === f.range)?.label ?? '', frequency: f.frequency, dayOfWeek: f.dayOfWeek, dayOfMonth: f.dayOfMonth, hour: f.hour, zone, format: f.format, emails: emails.length, roles: f.roles.map((r) => roles.find((x) => x[0] === r)?.[1] ?? r), webhook: !!f.webhook.trim() };
  const waiting = blocked || notReady(planned);
  const group = (title: string, children: React.ReactNode) => (
    <div className="grid gap-2 sm:grid-cols-[4rem_minmax(0,1fr)] border-t border-[#F0F0EB] pt-3 first:border-t-0 first:pt-0">
      <div className="text-[12px] font-semibold text-[#6B6B6B] sm:pt-7">{title}</div>
      <div className="space-y-3 min-w-0">{children}</div>
    </div>
  );
  return (
    <Card title="Send this report on a timetable" sub="It shows only what you are allowed to see on the day it runs.">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      <div className="space-y-4">
        {group('What', (
          <div className="flex flex-wrap items-start gap-3">
            {chooser}
            <Field label="Name"><Input className="!w-72" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Dates covered"><Select className="!w-48" value={f.range} onChange={(e) => setF({ ...f, range: e.target.value })}>{ranges.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select></Field>
            <Field label="Send as"><Select className="!w-40" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>{FORMATS.filter(([k]) => pdf || (k !== 'PDF' && k !== 'BOTH')).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            {numberColumns.length > 0 && <>
              <Field label="Only send when"><Select className="!w-48" value={f.column} onChange={(e) => setF({ ...f, column: e.target.value })}><option value="">Always send</option>{numberColumns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select></Field>
              {f.column && <><Field label="Is"><Select className="!w-32" value={f.op} onChange={(e) => setF({ ...f, op: e.target.value })}><option value="<">below</option><option value="<=">at most</option><option value=">">above</option><option value=">=">at least</option><option value="=">exactly</option></Select></Field>
                <Field label="Figure" hint="Only matching rows are sent."><Input type="number" className="!w-28" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field></>}
            </>}
          </div>))}
        {group('When', (
          <div className="flex flex-wrap items-start gap-3">
            <Field label="How often"><Select className="!w-48" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}><option value="DAILY">Every day</option><option value="WEEKLY">Every week</option><option value="MONTHLY">Every month</option></Select></Field>
            {f.frequency === 'WEEKLY' && <Field label="On"><Select className="!w-40" value={f.dayOfWeek} onChange={(e) => setF({ ...f, dayOfWeek: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select></Field>}
            {f.frequency === 'MONTHLY' && <Field label="On day"><Input type="number" min={1} max={31} className="!w-24" value={f.dayOfMonth} onChange={(e) => setF({ ...f, dayOfMonth: Number(e.target.value) })} /></Field>}
            <Field label={`At (${zone})`}><Select className="!w-32" value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select></Field>
          </div>))}
        {group('Who', (
          <>
            <div className="grid gap-3 md:grid-cols-2 items-start max-w-4xl">
              <Field label="Email to (separate with commas)"><Input value={f.emails} onChange={(e) => setF({ ...f, emails: e.target.value })} placeholder="name@example.com" /></Field>
              <Field label="Teams or Slack web address (optional)" hint="A short notice is posted there; the figures are not." keepHint><Input value={f.webhook} onChange={(e) => setF({ ...f, webhook: e.target.value })} placeholder="https://…" /></Field>
            </div>
            <div role="group" aria-label="Also email everyone who is" className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]"><b>Also email everyone who is:</b>{roles.map(([k, l]) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={f.roles.includes(k)} onChange={() => setF({ ...f, roles: f.roles.includes(k) ? f.roles.filter((x) => x !== k) : [...f.roles, k] })} />{l}</label>)}</div>
          </>))}

        <div className="rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] px-3 py-2" aria-live="polite">
          <p className="text-[13px] text-[#171717]">{summary(planned)}</p>
          {waiting && <p className="text-[12px] text-[#8F6200] mt-0.5">{waiting}</p>}
          {channels.data && !channels.data.email.enabled && (emails.length > 0 || f.roles.length > 0) && <p className="text-[12px] text-[#8F6200] mt-0.5">Email is not switched on, so nothing will be mailed. Switch it on under the Email &amp; SMS tab.</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Btn onClick={onCancel}>Cancel</Btn>
          <Btn variant="primary" disabled={busy || !!waiting} onClick={() => void save()}>Schedule it</Btn>
        </div>
      </div>
    </Card>
  );
};

/** A new timetable: the configuration opens at once. Which report to send is one of its fields, filled in to begin with (the roster, or the first there is). */
const NewSchedule: React.FC<{ catalog: Catalog; onDone: (message: string) => void; onCancel: () => void }> = ({ catalog, onDone, onCancel }) => {
  const { groups, group } = useForecast();
  const [report, setReport] = useState(() => (catalog.reports.find((r) => r.id === 'ROSTER') ?? catalog.reports[0])?.id ?? '');
  const [picked, setPicked] = useState('');
  const info = catalog.reports.find((r) => r.id === report);
  const label = info?.label ?? catalog.saved.find((x) => `ADHOC:${x.id}` === report)?.name ?? 'Report';
  const takesGroup = !!info && (info.groupRequired || (info.filters as readonly string[] | undefined)?.includes('group'));
  // a report that must have a group starts with the one being worked on
  const groupId = !takesGroup ? '' : picked || (info!.groupRequired ? group?.id ?? groups[0]?.id ?? '' : '');
  const range = info?.future ? 'NEXT_7_DAYS' : 'LAST_7_DAYS';
  const [columns, setColumns] = useState<Column[]>([]);
  useEffect(() => {
    setColumns([]);
    if (!report || (info?.groupRequired && !groupId)) return;
    let live = true;
    api<{ columns: Column[] }>('/reports/view', { method: 'POST', body: { report, ...(groupId ? { groupId } : {}), range } })
      .then((r) => live && setColumns(r.columns ?? [])).catch(() => {});      // without them the form simply has no 'only send when'
    return () => { live = false; };
  }, [report, groupId, range]);
  const chooser = (
    <>
      <Field label="Report"><Select className="!w-72" value={report} onChange={(e) => { setReport(e.target.value); setPicked(''); }}>
        {[...new Set(catalog.reports.map((r) => r.area))].map((a) => <optgroup key={a} label={a}>{catalog.reports.filter((r) => r.area === a).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
        {catalog.saved.length > 0 && <optgroup label="Saved reports">{catalog.saved.map((x) => <option key={x.id} value={`ADHOC:${x.id}`}>{x.name}</option>)}</optgroup>}
      </Select></Field>
      {takesGroup && <Field label="WFM group"><Select className="!w-56" value={groupId} onChange={(e) => setPicked(e.target.value)}>
        {!info!.groupRequired && <option value="">All groups</option>}{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></Field>}
    </>
  );
  return <ScheduleForm report={report} label={label} params={{ groupId: groupId || undefined, range } as Params} columns={columns} ranges={catalog.ranges} pdf={info?.pdf ?? true}
    chooser={chooser} blocked={info?.groupRequired && !groupId ? 'This report needs a WFM group, and there is none yet.' : ''} onDone={onDone} onCancel={onCancel} />;
};

/** The logo shown at the top of PDF reports. A small PNG or JPEG, kept with the organisation. */
const Branding: React.FC = () => {
  const [tick, setTick] = useState(0);
  const b = useApi<{ name: string; logo: string | null }>('/reports/branding', [tick]);
  const [err, setErr] = useState('');
  const save = async (logo: string | null) => { setErr(''); try { await api('/reports/branding', { method: 'PUT', body: { logo } }); setTick((n) => n + 1); } catch (e: any) { setErr(e.message); } };
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) { setErr('Choose a PNG or JPEG picture.'); return; }
    if (file.size > 200 * 1024) { setErr('That picture is too large. Use one under 200 KB.'); return; }
    const r = new FileReader();
    r.onload = () => void save(String(r.result));
    r.readAsDataURL(file);
  };
  return (
    <Card title="Logo on PDF reports" sub="Shown at the top of every PDF.">
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="h-12 min-w-[120px] px-3 border border-[#E5E5E0] rounded-lg flex items-center gap-3 bg-white">
          {b.data?.logo ? <img src={b.data.logo} alt="Logo" className="max-h-9 max-w-[110px] object-contain" /> : <span className="text-[12px] text-[#6B6B6B]">No logo yet</span>}
          <span className="text-[13px] font-semibold">{b.data?.name}</span>
        </div>
        <label className="inline-flex"><input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /><span className="cursor-pointer px-3 py-1.5 rounded-md border border-[#E5E5E0] text-[13px] hover:bg-[#FAFAF8]">{b.data?.logo ? 'Change logo' : 'Upload logo'}</span></label>
        {b.data?.logo && <Btn onClick={() => void save(null)}>Remove</Btn>}
      </div>
    </Card>
  );
};

export const ScheduledList: React.FC<{ catalog: Catalog }> = ({ catalog }) => {
  const { can } = useForecast();
  const roles = useRoles();
  const [tick, setTick] = useState(0);
  const list = useApi<Sched[]>('/reports/schedules', [tick]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const runs = useApi<Run[]>(open ? `/reports/schedules/${open}/runs` : null, [open, tick]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const act = async (fn: () => Promise<unknown>, ok?: string) => { setMsg(null); try { await fn(); if (ok) setMsg({ kind: 'ok', text: ok }); setTick((n) => n + 1); } catch (e: any) { setMsg({ kind: 'err', text: e.message }); } };
  const label = (id: string) => (id.startsWith('ADHOC:') ? catalog.saved.find((s) => `ADHOC:${s.id}` === id)?.name ?? 'Saved report' : catalog.reports.find((r) => r.id === id)?.label ?? id);
  const describe = (s: Sched) => `${s.frequency === 'DAILY' ? 'Every day' : s.frequency === 'WEEKLY' ? `Every ${DAYS[s.dayOfWeek ?? 0]}` : `On day ${s.dayOfMonth} of the month`} at ${String(s.hour).padStart(2, '0')}:00 (${s.timezone})`;
  const body = (s: Sched, patch: Partial<Sched>) => ({ name: s.name, report: s.report, groupId: s.groupId, range: s.range, frequency: s.frequency, dayOfWeek: s.dayOfWeek, dayOfMonth: s.dayOfMonth, hour: s.hour, timezone: s.timezone, recipients: s.recipients, params: s.params, condition: s.condition, enabled: s.enabled, format: s.format, ...patch });
  const get = (r: Run, s: Sched, format: string) => download(`/reports/runs/${r.id}/download?format=${format}`, `${s.name.replace(/[^\w-]+/g, '-')}-${r.from}.${format}`).catch((e) => setMsg({ kind: 'err', text: e.message }));
  return (
    <div className="space-y-4" data-testid="report-scheduled">
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      {adding && <NewSchedule catalog={catalog} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); setMsg({ kind: 'ok', text: 'Scheduled. It is in the list below.' }); setTick((n) => n + 1); }} />}
      <Card title="Scheduled reports" sub="Reports sent automatically."
        actions={can('report:schedule') && !adding ? <Btn variant="primary" onClick={() => { setMsg(null); setAdding(true); }}>New scheduled report</Btn> : undefined}>
        {list.data === null ? (list.error ? <LoadFailed what="scheduled reports" error={list.error} reload={list.reload} /> : <Waiting what="scheduled reports" shape="table" reload={list.reload} />) : list.data.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">No scheduled reports yet.</p> : (
          <div className="space-y-2">{list.data.map((s) => (
            <div key={s.id} className="border border-[#E5E5E0] rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[13px]">{s.name}</span> <Pill tone={s.enabled ? 'good' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Pill>
                  <div className="text-[11px] text-[#6B6B6B]">{label(s.report)} · {s.groupName ?? 'All groups'} · {catalog.ranges.find((r) => r.id === s.range)?.label} · {describe(s)} · {s.format}{s.condition ? ` · only when ${s.condition.column} ${s.condition.op} ${s.condition.value}` : ''}</div>
                  <div className="text-[11px] text-[#6B6B6B]">To {[...s.recipients.emails, ...s.recipients.roles.map((r) => roles.find((x) => x[0] === r)?.[1] ?? r), ...s.recipients.webhooks].join(', ')}</div>
                  <div className="text-[11px] text-[#6B6B6B]">Next {whenText(s.nextRunAt)} · last {whenText(s.lastRunAt)} · set up by {s.createdBy ?? '—'}</div>
                </div>
                <div className="flex gap-3 text-[12px]">
                  <button className="underline" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Hide runs' : 'Past runs'}</button>
                  <button className="underline" onClick={() => void act(() => api(`/reports/schedules/${s.id}/run-now`, { method: 'POST', body: {} }), 'Ran it now. See Past runs for the result.')}>Run now</button>
                  <button className="underline" onClick={() => void act(() => api(`/reports/schedules/${s.id}`, { method: 'PUT', body: body(s, { enabled: !s.enabled }) }))}>{s.enabled ? 'Switch off' : 'Switch on'}</button>
                  <button className="underline text-[#BC3F3F]" onClick={() => confirm(`Delete “${s.name}”?`) && void act(() => api(`/reports/schedules/${s.id}`, { method: 'DELETE' }))}>Delete</button>
                </div>
              </div>
              {open === s.id && (
                (runs.data ?? []).length === 0 ? <p className="text-[11px] mt-2 text-[#6B6B6B]">It has not run yet.</p> : (
                  <table className="w-full text-[11px] mt-2"><thead className="text-[#6B6B6B]"><tr><th className="text-start">When</th><th className="text-start">Dates</th><th className="text-start">Result</th><th className="text-start">Sent to</th><th /></tr></thead>
                    <tbody>{runs.data!.map((r) => <tr key={r.id} className="border-t border-[#E5E5E0]">
                      <td className="py-1">{whenText(r.ranAt)}</td><td>{r.from} to {r.to}</td>
                      <td><Pill tone={r.status === 'OK' ? 'good' : r.status === 'SKIPPED' ? 'neutral' : 'bad'}>{r.status === 'OK' ? `${r.rows} rows` : r.status === 'SKIPPED' ? 'Not sent: nothing matched' : r.error ?? 'Failed'}</Pill>{r.note && <span className="ms-2 text-[#8F6200]">{r.note}</span>}</td>
                      <td>{r.sentTo}</td>
                      <td className="text-end space-x-3">{r.hasXlsx && <button className="underline" onClick={() => void get(r, s, 'xlsx')}>Excel</button>}{r.hasCsv && <button className="underline" onClick={() => void get(r, s, 'csv')}>CSV</button>}{r.hasPdf && <button className="underline" onClick={() => void get(r, s, 'pdf')}>PDF</button>}</td>
                    </tr>)}</tbody></table>))}
            </div>))}</div>)}
      </Card>
      {can('config:write') && <Branding />}
    </div>
  );
};
