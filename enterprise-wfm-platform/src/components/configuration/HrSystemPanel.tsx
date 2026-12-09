/**
 * Configuration › HR System. Tells an HR / payroll system when an absence is recorded, changed or cancelled, so leave balances there stay right without entering anything twice.
 * Three things to set: where messages go (an address and a token), which leave code in the HR system each of our activities means, and each person's id in the HR system.
 * What was sent, and what was held back and why, is listed below. A vendor-specific connector (for example ADP's) is not offered until it can be tested against a real account.
 */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type Settings = {
  providers: { id: string; label: string; available: boolean; note: string }[]; provider: string; url: string; hasToken: boolean; enabled: boolean;
  types: string[]; map: { type: string; code: string }[]; linked: number; last30Days: Record<string, number>;
};
type Msg = { id: string; action: string; state: string; why: string | null; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null; name: string | null; words: string };
const cap = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();

export const HrSystemPanel: React.FC = () => {
  const [tick, setTick] = useState(0);
  const st = useApi<Settings>('/hr/settings', [tick]);
  const out = useApi<Msg[]>('/hr/outbox?limit=30', [tick]);
  const [url, setUrl] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = st.data;
  const refresh = () => setTick((x) => x + 1);
  const run = async (fn: () => Promise<string>) => { setBusy(true); setNotice(null); try { setNotice({ kind: 'ok', text: await fn() }); refresh(); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } finally { setBusy(false); } };

  if (!d) return <Card title={tx("a.HrSystemPanel.hrSystem")}>{st.error ? <Banner kind="err">{st.error}</Banner> : <p className="text-[13px] text-[#6B6B6B]">{tx("a.HrSystemPanel.loading")}</p>}</Card>;
  const shownUrl = url ?? d.url;
  const code = (t: string) => codes[t] ?? d.map.find((m) => m.type === t)?.code ?? '';
  const sent30 = d.last30Days;

  const saveConnection = (enabled: boolean) => run(async () => {
    await api('/hr/settings', { method: 'PUT', body: { url: shownUrl, enabled, ...(token ? { token } : {}) } });
    setToken(''); setUrl(null);
    return enabled ? 'The HR link is on. Approved absences are now sent.' : 'Saved. The HR link is off.';
  });
  const saveMap = () => run(async () => { await api('/hr/map', { method: 'PUT', body: { map: d.types.map((t) => ({ type: t, code: code(t) })) } }); setCodes({}); return 'Leave codes saved.'; });
  const saveLinks = () => run(async () => {
    const rows = paste.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [employeeNumber, externalId] = l.split(/[,\t;]+/).map((x) => x.trim()); return { employeeNumber, externalId: externalId ?? '' }; }).filter((r) => r.employeeNumber);
    if (!rows.length) throw new Error('Paste one person a line: employee number, then their id in the HR system.');
    const r = await api<{ set: number; cleared: number; unmatched: string[]; clashes: string[] }>('/hr/links', { method: 'PUT', body: { rows } });
    setPaste('');
    return `${r.set} linked${r.cleared ? `, ${r.cleared} cleared` : ''}${r.unmatched.length ? `. Not found: ${r.unmatched.slice(0, 5).join(', ')}${r.unmatched.length > 5 ? '…' : ''}` : ''}${r.clashes.length ? `. Not linked: ${r.clashes[0]}` : ''}.`;
  });
  const test = () => run(async () => { const r = await api<{ ok: boolean; error: string | null }>('/hr/test', { method: 'POST' }); if (!r.ok) throw new Error(`The test did not go through: ${r.error}`); return 'A test message was delivered.'; });
  const retry = (id: string) => run(async () => { await api(`/hr/outbox/${id}/retry`, { method: 'POST' }); return 'Sending again.'; });

  return (
    <div className="space-y-4" data-testid="hr-system">
      {notice && <Banner kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Banner>}
      <Card title={tx("a.HrSystemPanel.hrSystemLink")} sub={tx("a.HrSystemPanel.absencesYouApproveChangeOr")}>
        <div className="space-y-3 max-w-3xl">
          <Field label={tx("a.HrSystemPanel.connector")}>
            <Select value={d.provider} onChange={() => undefined} aria-label={tx("a.HrSystemPanel.connector")}>
              {d.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? '' : tx("a.HrSystemPanel.notAvailableYet")}</option>)}
            </Select>
          </Field>
          <p className="text-[12px] text-[#6B6B6B]">{d.providers.map((p) => p.note).join(' ')}</p>
          <Field label={tx("a.HrSystemPanel.addressMessagesAreSentTo")}><Input value={shownUrl} onChange={(e) => setUrl(e.target.value)} placeholder="https://hr.example.com/absences" /></Field>
          <Field label={d.hasToken ? tx("a.HrSystemPanel.accessTokenLeaveBlankTo") : tx("a.HrSystemPanel.accessToken")}><Input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="new-password" /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <Btn variant="primary" disabled={busy || !shownUrl} onClick={() => void saveConnection(true)}>{d.enabled ? tx("a.HrSystemPanel.save") : tx("a.HrSystemPanel.saveAndSwitchOn")}</Btn>
            {d.enabled && <Btn disabled={busy} onClick={() => void saveConnection(false)}>{tx("a.HrSystemPanel.switchOff")}</Btn>}
            <Btn disabled={busy || !d.url} onClick={() => void test()}>{tx("a.HrSystemPanel.sendATestMessage")}</Btn>
            <span className="text-[12px] text-[#6B6B6B]">{d.enabled ? tx("a.HrSystemPanel.on") : tx("a.HrSystemPanel.off")} · {d.linked} {d.linked === 1 ? 'person' : 'people'} linked{Object.keys(sent30).length ? ` · last 30 days: ${Object.entries(sent30).map(([k, n]) => `${n} ${k.toLowerCase().replace('_', ' ')}`).join(', ')}` : ''}</span>
          </div>
        </div>
      </Card>

      <Card title={tx("a.HrSystemPanel.leaveCodes")} sub={tx("a.HrSystemPanel.theCodeYourHrSystem")}>
        <div className="grid gap-3 sm:grid-cols-3 max-w-3xl">
          {d.types.map((t) => <Field key={t} label={cap(t)}><Input value={code(t)} onChange={(e) => setCodes({ ...codes, [t]: e.target.value })} placeholder={tx("a.HrSystemPanel.eGAl")} /></Field>)}
        </div>
        <div className="mt-3"><Btn variant="primary" disabled={busy} onClick={() => void saveMap()}>{tx("a.HrSystemPanel.saveLeaveCodes")}</Btn></div>
      </Card>

      <Card title={tx("a.HrSystemPanel.people")} sub={tx("a.HrSystemPanel.eachPersonSIdIn")}>
        <textarea className="w-full max-w-3xl h-28 rounded border border-[#E5E5E0] p-2 font-mono text-[12px]" aria-label={tx("a.HrSystemPanel.employeeNumbersAndHrIds")} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={tx("a.HrSystemPanel.1001Hr00011002Hr")} />
        <div className="mt-2"><Btn variant="primary" disabled={busy || !paste.trim()} onClick={() => void saveLinks()}>{tx("a.HrSystemPanel.saveLinks")}</Btn></div>
      </Card>

      <Card title={tx("a.HrSystemPanel.whatWasSent")} sub={tx("a.HrSystemPanel.theLatestMessagesAndAny")}>
        {!out.data?.length ? <p className="text-[13px] text-[#6B6B6B]">{tx("a.HrSystemPanel.nothingYet")}</p> : (
          <div className="overflow-x-auto border border-[#E5E5E0] rounded">
            <table className="w-full text-[13px]">
              <thead className="bg-[#FAFAF8] text-[12px] text-[#6B6B6B]"><tr><th className="p-2 text-start font-semibold">{tx("a.HrSystemPanel.when")}</th><th className="p-2 text-start font-semibold">{tx("a.HrSystemPanel.person")}</th><th className="p-2 text-start font-semibold">{tx("a.HrSystemPanel.what")}</th><th className="p-2 text-start font-semibold">{tx("a.HrSystemPanel.state")}</th><th className="p-2" /></tr></thead>
              <tbody>{out.data.map((m) => (
                <tr key={m.id} className="border-t border-[#F0F0EB]">
                  <td className="p-2 whitespace-nowrap">{new Date(m.createdAt).toLocaleString(loc())}</td><td className="p-2">{m.name ?? ''}</td>
                  <td className="p-2">{m.action === 'CREATE' ? tx("a.HrSystemPanel.recorded") : m.action === 'CHANGE' ? tx("a.HrSystemPanel.changed") : tx("a.HrSystemPanel.cancelled")}</td>
                  <td className="p-2"><span className={m.state === 'SENT' ? 'text-[#2A7553]' : m.state === 'PENDING' ? 'text-[#6B6B6B]' : 'text-[#BC3F3F]'}>{m.words}</span>{(m.why || m.lastError) && <span className="block text-[12px] text-[#6B6B6B]">{m.why ?? m.lastError}</span>}</td>
                  <td className="p-2 text-end">{m.state === 'FAILED' && <button className="underline" onClick={() => void retry(m.id)}>{tx("a.HrSystemPanel.tryAgain")}</button>}</td>
                </tr>))}</tbody>
            </table>
          </div>)}
      </Card>
    </div>
  );
};
