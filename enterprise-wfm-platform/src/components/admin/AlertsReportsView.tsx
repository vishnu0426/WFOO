/**
 * Administration › Alerts & Reports. How the platform reaches people outside the app (email, and SMS through your own SMS gateway), which events tell which roles, and
 * reports that arrive on a timetable. Passwords and gateway keys are never shown again after they are saved.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useState } from 'react';
import { api, download } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Field, Input, Pill, Select } from '../forecasting/ui';
import { HelpTip } from '../common/HelpTip';
import { ScheduledList } from '../reports/ScheduledList';
import type { Catalog } from '../reports/shared';

import { t as tx } from '../../i18n';
type Field = { key: string; label: string; secret?: boolean; required?: boolean; help?: string; placeholder?: string; options?: { value: string; label: string }[]; default?: string; advanced?: boolean; multiline?: boolean };
type Provider = { id: string; label: string; kind: 'SMTP' | 'API' | 'HTTP'; help: string; fields: Field[] };
type Side = { enabled: boolean; provider: string; values: Record<string, string>; saved: Record<string, boolean> };
type Settings = { email: Side & { from: string }; sms: Side; defaults: Record<string, string[]>; passwordReset?: 'OFF' | 'EMAIL' | 'SMS' | 'EITHER'; /** reset codes by email go through the platform's mail server */ platformEmail?: boolean };
type Rule = { id: string; name: string; event: string; roles: string[]; channels: string[]; active: boolean };
type Sched = { id: string; name: string; report: string; groupName: string | null; groupId: string | null; range: string; frequency: string; dayOfWeek: number | null; dayOfMonth: number | null; hour: number; timezone: string; recipients: { emails: string[]; roles: string[] }; enabled: boolean; format: 'CSV' | 'PDF' | 'BOTH'; nextRunAt: string | null; lastRunAt: string | null };
type SRun = { id: string; status: 'OK' | 'FAILED'; rows: number; error: string | null; ranAt: string; sentTo: number; from: string; to: string; hasCsv: boolean; hasPdf: boolean };
type Delivery = { id: string; channel: 'EMAIL' | 'SMS'; to: string; subject: string; status: 'PENDING' | 'SENT' | 'FAILED'; attempts: number; error: string | null; ref: string | null; createdAt: string };
const KINDS: [string, string][] = [['TIME_OFF', 'Time off'], ['SWAP', 'Shift swaps'], ['SCHEDULE', 'Schedule changes'], ['OFFER', 'Time-off and overtime offers'], ['BID', 'Shift bidding'], ['INFO', 'Everything else']];
const ROLES: [string, string][] = [['WFM_ADMIN', 'Administrators'], ['WFM_MANAGER', 'Managers'], ['SCHEDULER', 'Schedulers'], ['FORECAST_PLANNER', 'Planners'], ['SUPERVISOR_RTA', 'Supervisors'], ['ANALYST', 'Analysts']];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const when = (d: string | null) => (d ? new Date(d).toLocaleString(loc('en'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const tone = (s: string) => (s === 'SENT' || s === 'OK' ? 'good' : s === 'PENDING' ? 'warn' : 'bad') as 'good' | 'warn' | 'bad';

import { loc } from '../../i18n/locale';
export const AlertsReportsView: React.FC = () => {
  const { can } = useForecast();
  const [tab, setTab] = useState<'CHANNELS' | 'RULES' | 'SENT' | 'SCHEDULED'>('CHANNELS');
  const tabs: [typeof tab, string][] = [['CHANNELS', tx("a.AlertsReportsView.emailSms")], ['RULES', tx("a.AlertsReportsView.alertRules")], ['SENT', tx("a.AlertsReportsView.sentMessages")], ...(can('report:schedule') ? [['SCHEDULED', 'Scheduled reports'] as [typeof tab, string]] : [])];
  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto bg-white p-6 space-y-6">
      <div><h1 className="text-[22px] font-bold text-[#171717]">Alerts &amp; Messaging<HelpTip title="Alerts and messaging" text="Reach people by email and SMS and tell the right roles when something happens. Reports can be sent on a timetable from the Scheduled reports tab." /></h1></div>
      <div className="flex gap-1 border-b border-[#E5E5E0]">{tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-[13px] font-medium border-b-2 -mb-px ${tab === k ? 'border-brand text-[#171717]' : 'border-transparent text-[#6B6B6B]'}`}>{l}</button>)}</div>
      {tab === 'CHANNELS' && <Channels canWrite={can('users:write')} />}
      {tab === 'RULES' && <Rules canWrite={can('users:write')} />}
      {tab === 'SENT' && <Sent canWrite={can('users:write')} />}
      {tab === 'SCHEDULED' && <ScheduledReports />}
    </div>
  );
};

/** Reports on a timetable: set up and managed here, beside the settings that send them. */
const ScheduledReports: React.FC = () => {
  const catalog = useApi<Catalog>('/reports/catalog');
  if (!catalog.data) return catalog.error ? <LoadFailed what="scheduled reports" error={catalog.error} reload={catalog.reload} /> : <Waiting what="scheduled reports" shape="table" reload={catalog.reload} />;
  return <ScheduledList catalog={catalog.data} />;
};

/** The boxes a provider needs. Which boxes there are, and what each one is for, comes from the provider chosen. */
const ProviderForm: React.FC<{ provider: Provider; values: Record<string, string>; saved: Record<string, boolean>; canWrite: boolean; onChange: (key: string, v: string) => void }> = ({ provider, values, saved, canWrite, onChange }) => {
  const [more, setMore] = useState(false);
  const shown = provider.fields.filter((f) => !f.advanced || more);
  const advanced = provider.fields.some((f) => f.advanced);
  return (
    <div className="space-y-3">
      <p className="text-[12px] text-[#525252]">{provider.help}</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
        {shown.map((f) => {
          const v = values[f.key] ?? f.default ?? '';
          const hint = f.help ?? (f.secret && saved[f.key] ? 'One is saved. Leave empty to keep it' : undefined);
          return (
            <div key={f.key} className={f.multiline ? 'md:col-span-2' : ''}>
              <Field label={`${f.label}${f.required ? '' : ' (optional)'}`} hint={f.secret && saved[f.key] && f.help ? tx("a.AlertsReportsView.oneIsSavedLeaveEmpty", { help: f.help }) : hint}>
                {f.options ? <Select disabled={!canWrite} value={v} onChange={(e) => onChange(f.key, e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                  : f.multiline ? <textarea disabled={!canWrite} rows={3} className="w-full p-2 border border-[#E5E5E0] rounded text-[12px] font-mono" value={v} onChange={(e) => onChange(f.key, e.target.value)} placeholder={f.secret && saved[f.key] ? tx("a.AlertsReportsView.saved") : f.placeholder} />
                  : <Input type={f.secret ? 'password' : 'text'} autoComplete="off" disabled={!canWrite} value={v} onChange={(e) => onChange(f.key, e.target.value)} placeholder={f.secret && saved[f.key] ? '••••••••' : f.placeholder} />}
              </Field>
            </div>
          );
        })}
      </div>
      {advanced && <button type="button" className="text-[12px] underline" onClick={() => setMore(!more)}>{more ? tx("a.AlertsReportsView.hideTheAdvancedBoxes") : tx("a.AlertsReportsView.showAdvancedBoxes")}</button>}
    </div>
  );
};

const Channels: React.FC<{ canWrite: boolean }> = ({ canWrite }) => {
  const res = useApi<Settings>('/channels/settings');
  const cat = useApi<{ email: Provider[]; sms: Provider[] }>('/channels/providers');
  const [d, setD] = useState<Settings | null>(null);
  const [savedState, setSavedState] = useState('');        // what the server holds, to tell whether there is something unsaved
  const [testTo, setTestTo] = useState({ EMAIL: '', SMS: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (res.data) { setD(res.data); setSavedState(JSON.stringify(res.data)); } }, [res.data]);
  if (!d || !cat.data) return res.error || cat.error ? <LoadFailed what="the alert settings" error={res.error || cat.error} reload={res.error ? res.reload : cat.reload} /> : <Waiting what="the alert settings" shape="panel" />;
  const emailP = cat.data.email.find((p) => p.id === d.email.provider) ?? cat.data.email[0], smsP = cat.data.sms.find((p) => p.id === d.sms.provider) ?? cat.data.sms[0];
  // choosing another provider starts its boxes fresh: nothing typed for one provider is sent to another
  const pick = (side: 'email' | 'sms', id: string) => setD({ ...d, [side]: { ...d[side], provider: id, values: {}, saved: {} } });
  const set = (side: 'email' | 'sms', k: string, v: string) => setD({ ...d, [side]: { ...d[side], values: { ...d[side].values, [k]: v } } });
  const body = () => ({ email: { enabled: d.email.enabled, provider: emailP.id, from: d.email.from, values: d.email.values }, sms: { enabled: d.sms.enabled, provider: smsP.id, values: d.sms.values }, defaults: d.defaults, passwordReset: d.passwordReset ?? 'OFF' });
  const save = async (quiet = false) => {
    try { const out = await api<Settings>('/channels/settings', { method: 'PUT', body: body() }); setD(out); setSavedState(JSON.stringify(out)); if (!quiet) setMsg({ kind: 'ok', text: tx("a.AlertsReportsView.saved2") }); return true; }
    catch (e: any) { setMsg({ kind: 'err', text: e.message }); return false; }
  };
  const test = async (channel: 'EMAIL' | 'SMS') => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ ok: boolean; error?: string }>('/channels/test', { method: 'POST', body: { channel, to: testTo[channel] } });
      setMsg(r.ok ? { kind: 'ok', text: `The test ${channel === 'EMAIL' ? 'email' : 'text'} was accepted by the provider.` } : { kind: 'err', text: `The test failed: ${r.error ?? 'it was not accepted'}` });
    } catch (e: any) { setMsg({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  const unsaved = JSON.stringify(d) !== savedState;          // a test uses the saved settings, so it waits for a save
  const toggleDefault = (kind: string, ch: string) => { const cur = new Set(d.defaults[kind] ?? []); cur.has(ch) ? cur.delete(ch) : cur.add(ch); setD({ ...d, defaults: { ...d.defaults, [kind]: [...cur] } }); };
  const options = (list: Provider[]) => <>{(['SMTP', 'API', 'HTTP'] as const).map((k) => { const items = list.filter((p) => p.kind === k); return items.length ? <optgroup key={k} label={k === 'SMTP' ? tx("a.AlertsReportsView.throughSmtpAMailServer") : k === 'API' ? tx("a.AlertsReportsView.throughTheProviderSWeb") : tx("a.AlertsReportsView.custom")}>{items.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup> : null; })}</>;
  return (
    <div className="space-y-6">
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      <Card title={tx("a.AlertsReportsView.email")} sub={tx("a.AlertsReportsView.chooseTheServiceThatSends")}>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" disabled={!canWrite} checked={d.email.enabled} onChange={(e) => setD({ ...d, email: { ...d.email, enabled: e.target.checked } })} /><b>{tx("a.AlertsReportsView.sendEmail")}</b></label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
          <Field label={tx("a.AlertsReportsView.emailProvider")}><Select disabled={!canWrite} value={emailP.id} onChange={(e) => pick('email', e.target.value)}>{options(cat.data.email)}</Select></Field>
          <Field label={tx("a.AlertsReportsView.sendFrom")} hint={tx("a.AlertsReportsView.theSenderAddressMostProviders")}><Input disabled={!canWrite} value={d.email.from} onChange={(e) => setD({ ...d, email: { ...d.email, from: e.target.value } })} placeholder={tx("a.AlertsReportsView.wfmWfmExampleCom")} /></Field>
        </div>
        <ProviderForm key={`e-${emailP.id}`} provider={emailP} values={d.email.values} saved={d.email.saved} canWrite={canWrite} onChange={(k, v) => set('email', k, v)} />
        {canWrite && <div className="flex flex-wrap items-end gap-2 border-t border-[#E5E5E0] pt-3"><Field label={tx("a.AlertsReportsView.sendATestTo")}><Input className="!w-72" value={testTo.EMAIL} onChange={(e) => setTestTo({ ...testTo, EMAIL: e.target.value })} placeholder={tx("a.AlertsReportsView.youExampleCom")} /></Field><Btn disabled={!testTo.EMAIL || busy || unsaved} title={unsaved ? 'Save first: the test uses the saved settings' : undefined} onClick={() => test('EMAIL')}>Send now</Btn><Btn variant="primary" disabled={busy || !unsaved} onClick={() => save()}>{tx("a.AlertsReportsView.save")}</Btn>{unsaved && <span className="self-center text-[12px] text-[#8F6200]">Unsaved changes: save before sending a test.</span>}</div>}
      </Card>

      <Card title="SMS" sub={tx("a.AlertsReportsView.chooseTheServiceThatSends2")}>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" disabled={!canWrite} checked={d.sms.enabled} onChange={(e) => setD({ ...d, sms: { ...d.sms, enabled: e.target.checked } })} /><b>{tx("a.AlertsReportsView.sendSms")}</b></label>
        <div className="max-w-xl"><Field label={tx("a.AlertsReportsView.smsProvider")}><Select disabled={!canWrite} value={smsP.id} onChange={(e) => pick('sms', e.target.value)}>{cat.data.sms.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field></div>
        <ProviderForm key={`s-${smsP.id}`} provider={smsP} values={d.sms.values} saved={d.sms.saved} canWrite={canWrite} onChange={(k, v) => set('sms', k, v)} />
        {canWrite && <div className="flex flex-wrap items-end gap-2 border-t border-[#E5E5E0] pt-3"><Field label={tx("a.AlertsReportsView.sendATestTo")}><Input className="!w-72" value={testTo.SMS} onChange={(e) => setTestTo({ ...testTo, SMS: e.target.value })} placeholder="+15551234567" /></Field><Btn disabled={!testTo.SMS || busy || unsaved} title={unsaved ? 'Save first: the test uses the saved settings' : undefined} onClick={() => test('SMS')}>Send now</Btn><Btn variant="primary" disabled={busy || !unsaved} onClick={() => save()}>{tx("a.AlertsReportsView.save")}</Btn>{unsaved && <span className="self-center text-[12px] text-[#8F6200]">Unsaved changes: save before sending a test.</span>}</div>}
      </Card>

      <Card title={tx("a.AlertsReportsView.whoGetsWhatByDefault")} sub={tx("a.AlertsReportsView.everyoneSeesTheseInThe")}>
        <table className="text-[13px]"><thead className="text-start text-[#6B6B6B]"><tr><th className="pe-8 py-1">{tx("a.AlertsReportsView.kindOfMessage")}</th><th className="px-4">{tx("a.AlertsReportsView.email")}</th><th className="px-4">SMS</th></tr></thead>
          <tbody>{KINDS.map(([k, l]) => <tr key={k} className="border-t border-[#E5E5E0]"><td className="py-1.5 pe-8">{l}</td>{['EMAIL', 'SMS'].map((ch) => <td key={ch} className="px-4"><input type="checkbox" aria-label={`${l} by ${ch === 'EMAIL' ? 'email' : 'SMS'}`} disabled={!canWrite} checked={(d.defaults[k] ?? []).includes(ch)} onChange={() => toggleDefault(k, ch)} /></td>)}</tr>)}</tbody></table>
      </Card>
      <Card title={tx("a.AlertsReportsView.forgottenPasswords")} sub={tx("a.AlertsReportsView.letPeopleResetTheirOwn")}>
        <div className="max-w-xl">
          <Field label={tx("a.AlertsReportsView.howPeopleCanResetTheir")} hint={(d.passwordReset === 'EMAIL' || d.passwordReset === 'EITHER') && !d.platformEmail ? tx("mfa.emailResetOff") : (d.passwordReset === 'SMS' || d.passwordReset === 'EITHER') && !d.sms.enabled ? tx("a.AlertsReportsView.smsIsNotSwitchedOn") : tx("a.AlertsReportsView.peopleWithoutAnEmailAddress")}>
            <Select disabled={!canWrite} value={d.passwordReset ?? 'OFF'} onChange={(e) => setD({ ...d, passwordReset: e.target.value as Settings['passwordReset'] })}>
              <option value="OFF">{tx("a.AlertsReportsView.offAskAnAdministrator")}</option><option value="EMAIL">{tx("a.AlertsReportsView.byEmail")}</option><option value="SMS">{tx("a.AlertsReportsView.bySms")}</option><option value="EITHER">{tx("a.AlertsReportsView.byEmailOrSmsThe")}</option>
            </Select>
          </Field>
        </div>
      </Card>
      {canWrite && <div><Btn variant="primary" disabled={busy} onClick={() => save()}>{tx("a.AlertsReportsView.save")}</Btn></div>}
    </div>
  );
};

const Rules: React.FC<{ canWrite: boolean }> = ({ canWrite }) => {
  const [tick, setTick] = useState(0);
  const rules = useApi<Rule[]>('/channels/alert-rules', [tick]);
  const events = useApi<{ id: string; label: string }[]>('/developer/events');
  const [f, setF] = useState({ name: '', event: 'schedule.published', roles: ['WFM_MANAGER'] as string[], channels: ['INBOX', 'EMAIL'] as string[] });
  const [err, setErr] = useState('');
  const toggle = (l: string[], v: string) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const label = (id: string) => (id === '*' ? 'Everything' : events.data?.find((e) => e.id === id)?.label ?? id);
  return (
    <Card title={tx("a.AlertsReportsView.alertRules")} sub={tx("a.AlertsReportsView.whenOneOfTheseThings")}>
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      {rules.data === null ? (rules.error ? <LoadFailed what="alert rules" error={rules.error} reload={rules.reload} /> : <Waiting what="alert rules" shape="table" reload={rules.reload} />) : rules.data.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.AlertsReportsView.noRulesYet")}</p> : (
        <table className="w-full text-[12px]"><thead className="text-start text-[#6B6B6B]"><tr><th className="py-1">{tx("a.AlertsReportsView.rule")}</th><th>{tx("a.AlertsReportsView.when")}</th><th>{tx("a.AlertsReportsView.who")}</th><th>{tx("a.AlertsReportsView.how")}</th><th /></tr></thead>
          <tbody>{rules.data!.map((r) => <tr key={r.id} className="border-t border-[#E5E5E0]"><td className="py-1.5 font-semibold">{r.name}</td><td>{label(r.event)}</td><td>{r.roles.map((x) => ROLES.find((y) => y[0] === x)?.[1] ?? x).join(', ')}</td><td>{r.channels.map((c) => c === 'INBOX' ? 'In the app' : c === 'EMAIL' ? 'Email' : 'SMS').join(', ')}</td>
            <td className="text-end">{canWrite && <button className="underline text-[#BC3F3F]" onClick={async () => { try { await api(`/channels/alert-rules/${r.id}`, { method: 'DELETE' }); setTick((n) => n + 1); } catch (e: any) { setErr(e.message); } }}>{tx("a.AlertsReportsView.remove")}</button>}</td></tr>)}</tbody></table>
      )}
      {canWrite && (
        <div className="border-t border-[#E5E5E0] pt-3 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label={tx("a.AlertsReportsView.name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tx("a.AlertsReportsView.tellManagersAboutSchedules")} /></Field>
            <Field label={tx("a.AlertsReportsView.when")}><Select value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })} className="!w-auto"><option value="*">{tx("a.AlertsReportsView.anythingHappens")}</option>{(events.data ?? []).filter((e) => e.id !== 'webhook.ping').map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</Select></Field>
            <Btn variant="primary" disabled={f.name.trim().length < 2 || !f.roles.length || !f.channels.length} onClick={async () => { try { await api('/channels/alert-rules', { method: 'POST', body: f }); setF({ ...f, name: '' }); setTick((n) => n + 1); } catch (e: any) { setErr(e.message); } }}>{tx("a.AlertsReportsView.addRule")}</Btn>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]"><b>{tx("a.AlertsReportsView.tell")}</b>{ROLES.map(([k, l]) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={f.roles.includes(k)} onChange={() => setF({ ...f, roles: toggle(f.roles, k) })} />{l}</label>)}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]"><b>{tx("a.AlertsReportsView.by")}</b>{[['INBOX', tx("a.AlertsReportsView.inTheApp")], ['EMAIL', tx("a.AlertsReportsView.email")], ['SMS', 'SMS']].map(([k, l]) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={f.channels.includes(k)} onChange={() => setF({ ...f, channels: toggle(f.channels, k) })} />{l}</label>)}</div>
        </div>
      )}
    </Card>
  );
};

const Sent: React.FC<{ canWrite: boolean }> = ({ canWrite }) => {
  const [tick, setTick] = useState(0);
  const rows = useApi<Delivery[]>('/channels/deliveries', [tick]);
  return (
    <Card title={tx("a.AlertsReportsView.sentMessages")} sub={tx("a.AlertsReportsView.theLastHundredEmailsAnd")}>
      <div><Btn onClick={() => setTick((n) => n + 1)}>{tx("a.AlertsReportsView.refresh")}</Btn></div>
      {rows.data === null ? (rows.error ? <LoadFailed what="sent messages" error={rows.error} reload={rows.reload} /> : <Waiting what="sent messages" shape="table" reload={rows.reload} />) : rows.data.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.AlertsReportsView.nothingSentYet")}</p> : (
        <table className="w-full text-[12px]"><thead className="text-start text-[#6B6B6B]"><tr><th className="py-1">{tx("a.AlertsReportsView.when")}</th><th>{tx("a.AlertsReportsView.how")}</th><th>{tx("a.AlertsReportsView.to2")}</th><th>{tx("a.AlertsReportsView.about")}</th><th>{tx("a.AlertsReportsView.result")}</th><th /></tr></thead>
          <tbody>{rows.data!.map((r) => <tr key={r.id} className="border-t border-[#E5E5E0]"><td className="py-1">{when(r.createdAt)}</td><td>{r.channel === 'EMAIL' ? tx("a.AlertsReportsView.email") : 'SMS'}</td><td>{r.to}</td><td>{r.subject || (r.ref ?? '')}</td>
            <td><Pill tone={tone(r.status)}>{r.status === 'SENT' ? tx("a.AlertsReportsView.sent") : r.status === 'PENDING' ? `Trying again (${r.attempts})${r.error ? `: ${r.error}` : ''}` : `Failed: ${r.error ?? ''}`}</Pill></td>
            <td>{canWrite && r.status === 'FAILED' && <button className="underline" onClick={async () => { await api(`/channels/deliveries/${r.id}/retry`, { method: 'POST', body: {} }).catch(() => {}); setTick((n) => n + 1); }}>{tx("a.AlertsReportsView.tryAgain")}</button>}</td></tr>)}</tbody></table>
      )}
    </Card>
  );
};
