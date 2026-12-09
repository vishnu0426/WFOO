/**
 * Reports › Connect tools, step 1: make an API key here, without leaving for the admin screen. It uses the same server call and the same permission as Administration › API & Single Sign-On
 * (which stays the place to manage every key), so the key is read-only and its creation is in the audit log. The key is shown once and kept only while this card shows it.
 */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Select } from '../forecasting/ui';

/** Ticked to begin with: what a reporting tool usually reads. Nothing about people is ticked until someone chooses it. */
export const DEFAULT_SCOPES = ['schedule:read', 'intraday:read'];

export const KeyCard: React.FC<{ onNavigate: (module: string, sub?: string) => void }> = ({ onNavigate }) => {
  const { can } = useForecast();
  const canMake = can('users:write'), canList = can('users:read');
  const scopes = useApi<{ id: string; label: string }[]>(canList ? '/developer/scopes' : null);
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [picked, setPicked] = useState<string[]>(DEFAULT_SCOPES);
  const [made, setMade] = useState<{ name: string; key: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const generate = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ key: string }>('/developer/keys', { method: 'POST', body: { name: name.trim(), scopes: picked, expiresInDays: days ? Number(days) : null } });
      setMade({ name: name.trim(), key: r.key }); setName(''); setCopied(false);
    } catch (e: any) { setMsg({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  const test = async (key: string) => {
    setMsg(null);
    try {
      const r = await fetch('/api/v1/export/ping', { headers: { Authorization: `Bearer ${key.trim()}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message ?? `The server answered ${r.status}`);
      setMsg({ kind: 'ok', text: `The key works for ${j.organisation}. It can read: ${j.datasets.join(', ') || 'nothing yet: give it something to read'}.` });
    } catch (e: any) { setMsg({ kind: 'err', text: e.message }); }
  };
  return (
    <Card title="1. Get a key" sub="Your tool signs in with a key. A key can only read, and only what you tick here.">
      <div className="space-y-3">
        {!canMake && <p className="text-[13px] text-[#525252]">Ask your administrator for a key. They make it under Administration › API &amp; Single Sign-On, or here.</p>}
        {canMake && !made && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Name"><Input className="!w-64" value={name} maxLength={80} placeholder="Power BI – finance" onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Expires after"><Select className="!w-36" value={days} onChange={(e) => setDays(e.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></Select></Field>
              <Btn variant="primary" disabled={busy || name.trim().length < 2 || picked.length === 0} onClick={() => void generate()}>{busy ? 'Making…' : 'Generate key'}</Btn>
            </div>
            <div role="group" aria-label="What the key can read">
              <div className="text-[12px] font-semibold mb-1">Can read</div>
              <div className="grid gap-1 sm:grid-cols-2 text-[13px]">{(scopes.data ?? []).map((s) => (
                <label key={s.id} className="flex items-center gap-2"><input type="checkbox" checked={picked.includes(s.id)} onChange={() => setPicked(picked.includes(s.id) ? picked.filter((x) => x !== s.id) : [...picked, s.id])} />{s.label}</label>))}</div>
            </div>
          </>)}
        {made && (
          <div role="status" className="rounded-lg border border-[#B7791F]/40 bg-[#FFF5DD] p-3 space-y-2">
            <div className="text-[13px] font-semibold text-[#8F6200]">Copy “{made.name}” now. It is shown only once.</div>
            <code dir="ltr" className="block break-all rounded border border-[#E5E5E0] bg-white px-2 py-1.5 text-[12px]">{made.key}</code>
            <div className="flex flex-wrap gap-2">
              <Btn variant="primary" onClick={() => void navigator.clipboard?.writeText(made.key).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</Btn>
              <Btn onClick={() => void test(made.key)}>Test it</Btn>
              <Btn onClick={() => { setMade(null); setMsg(null); }}>I have saved it</Btn>
            </div>
          </div>)}
        {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
        <details className="text-[12px]">
          <summary className="cursor-pointer text-[#525252]">Already have a key? Test it</summary>
          <div className="flex flex-wrap items-end gap-2 mt-2">
            <Field label="Key"><Input type="password" className="!w-96" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="wfm_…" autoComplete="off" /></Field>
            <Btn disabled={!typed.trim()} onClick={() => void test(typed)}>Test connection</Btn>
          </div>
        </details>
        {canList && <button type="button" className="text-[12px] underline" onClick={() => onNavigate('administration', 'api-access')}>Manage all keys</button>}
      </div>
    </Card>
  );
};
