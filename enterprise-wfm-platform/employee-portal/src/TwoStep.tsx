/**
 * Two-step sign-in for the person themselves: the second step of signing in, and the card where they choose how (an authenticator app, a code by email or SMS,
 * a passkey) or turn it off again where the organisation allows.
 */
import React, { useEffect, useState } from 'react';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api, ApiError } from './api';
import { Banner, Btn, Card, Field, Input, PasswordInput } from './ui';
import { t as tr } from './i18n';

type Method = 'passkey' | 'app' | 'email' | 'sms';
type CodeMethod = 'email' | 'sms';
export type SecondStep = { mfaToken: string; methods?: Method[]; hints?: { email?: string; sms?: string }; sent?: CodeMethod | null; sendError?: string | null };

/** Browsers only allow passkeys on https (or localhost), and never on a bare IP address. */
const passkeysHere = () => window.isSecureContext && browserSupportsWebAuthn() && !/^[\d.]+$|^\[/.test(window.location.hostname);
const passkeyMessage = (x: any) => (x instanceof ApiError ? x.message : 'The passkey was not used. Try again, or choose another way.');
const sentText = (r: { sent: boolean; to: string }) => (r.sent ? `We sent a six-digit code to ${r.to}. It works for 10 minutes.` : `A code was sent to ${r.to} a moment ago. It still works.`);
const LABEL: Record<Method | 'recovery', string> = { app: 'Use the authenticator app', email: 'Email me a code', sms: 'Text me a code', passkey: 'Use a passkey', recovery: 'Use a recovery code' };
const quiet = 'block w-full text-center text-[12px] text-[#6B6B6B] underline';

/** The second step of signing in. `onDone` gets the same answer a password-only sign-in gives. */
export function SecondStepForm<T>({ step, onDone, onBack }: { step: SecondStep; onDone: (r: T) => void; onBack: () => void }) {
  const { mfaToken, hints = {} } = step;
  const methods = (step.methods ?? ['app']).filter((m) => m !== 'passkey' || passkeysHere());
  const [method, setMethod] = useState<Method | 'recovery'>(methods[0] ?? 'recovery');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<Partial<Record<CodeMethod, boolean>>>(step.sent ? { [step.sent]: true } : {});
  const [note, setNote] = useState('');
  const [error, setError] = useState(step.sendError ?? '');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, explain: (x: any) => string = (x) => (x instanceof ApiError ? x.message : tr("p.Login.signInFailed"))) => {
    setBusy(true); setError(''); setNote('');
    try { await fn(); } catch (x: any) { setError(x instanceof ApiError && x.code === 'UNAUTHENTICATED' ? tr("p.Login.thisStepTimedOutGo") : explain(x)); setCode(''); } finally { setBusy(false); }
  };
  const send = (m: CodeMethod) => run(async () => {
    const r = await api<{ sent: boolean; to: string }>('/auth/login/mfa/send', { method: 'POST', body: { mfaToken, method: m } });
    setSent((s) => ({ ...s, [m]: true }));
    if (!r.sent) setNote(sentText(r));
  });
  const choose = (m: Method | 'recovery') => { setMethod(m); setCode(''); setError(''); setNote(''); if ((m === 'email' || m === 'sms') && !sent[m]) void send(m); };
  const submit = (e: React.FormEvent) => { e.preventDefault(); void run(async () => onDone(await api<any>('/auth/login/mfa', { method: 'POST', body: { mfaToken, code: code.trim() } }))); };
  const usePasskey = () => run(async () => {
    const optionsJSON = await api<any>('/auth/login/mfa/passkey', { method: 'POST', body: { mfaToken } });
    const passkey = await startAuthentication({ optionsJSON });
    onDone(await api<any>('/auth/login/mfa', { method: 'POST', body: { mfaToken, passkey } }));
  }, passkeyMessage);

  const help = method === 'passkey' ? 'Confirm it is you with the passkey on this device or your security key.'
    : method === 'app' ? tr("p.Login.openYourAuthenticatorAppAnd")
    : method === 'recovery' ? 'Type one of your recovery codes.'
    : sent[method] ? `We sent a six-digit code to ${hints[method] ?? 'you'}. It works for 10 minutes.` : `A code can be sent to ${hints[method] ?? 'you'}.`;
  return (
    <form onSubmit={submit} className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4" data-testid="mfa-step">
      <div><h2 className="text-[15px] font-semibold text-[#171717]">{method === 'passkey' ? 'Passkey' : tr("p.Login.enterYourCode")}</h2><p className="text-[12px] text-[#6B6B6B] mt-0.5">{help}</p></div>
      {method !== 'passkey' && (
        <label className="block text-[12px] font-semibold text-[#171717]">{tr("p.Login.code")}<input value={code} onChange={(e) => setCode(e.target.value)} autoFocus inputMode="text" autoComplete="one-time-code" maxLength={24} aria-label={tr("p.Login.code")} className="mt-1 w-full rounded border border-[#E5E5E0] px-3 py-2 font-mono tracking-widest text-[14px]" /></label>
      )}
      {note && <div className="text-[12px] text-[#6B6B6B]" role="status">{note}</div>}
      {error && <div className="text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2" role="alert">{error}</div>}
      {method === 'passkey'
        ? <button type="button" onClick={usePasskey} disabled={busy} className="w-full rounded bg-brand text-white py-2 text-[13px] font-semibold disabled:opacity-50">{busy ? tr("p.Login.checking") : 'Use passkey'}</button>
        : <button disabled={busy || code.trim().length < 6} className="w-full rounded bg-brand text-white py-2 text-[13px] font-semibold disabled:opacity-50">{busy ? tr("p.Login.checking") : tr("p.Login.signIn")}</button>}
      <div className="space-y-1.5">
        {(method === 'email' || method === 'sms') && <button type="button" disabled={busy} onClick={() => send(method)} className={quiet}>Send the code again</button>}
        {[...methods, 'recovery' as const].filter((m) => m !== method).map((m) => <button key={m} type="button" onClick={() => choose(m)} className={quiet}>{LABEL[m]}</button>)}
        <button type="button" onClick={onBack} className={quiet}>{tr("p.Login.back")}</button>
      </div>
    </form>
  );
}

type Status = {
  enabled: boolean; required: boolean; recoveryCodesLeft: number; app: boolean; email: string | null; sms: string | null;
  passkeys: { id: string; name: string; site: string }[]; canAdd: { email: string; sms: string };
};
type Doing =
  | { kind: 'add'; method: Method }
  | { kind: 'key'; secret: string; uri: string }
  | { kind: 'code'; method: CodeMethod; to: string }
  | { kind: 'remove'; method: Method; id?: string; label: string }
  | { kind: 'off' };
const WHY: Record<string, string> = { 'channel-off': 'Not set up by your organisation yet.', 'no-address': 'Your account has no email address.', 'no-number': 'No mobile number on your employee record.' };
const NAMES: Record<Method, string> = { app: 'Authenticator app', email: 'Code by email', sms: 'Code by SMS', passkey: 'Passkey' };

const Row: React.FC<{ label: string; detail: string; on?: boolean; children?: React.ReactNode }> = ({ label, detail, on, children }) => (
  <div className="flex items-center justify-between gap-3 py-2.5" data-method={label}>
    <div className="min-w-0"><div className="font-semibold">{label}{on && <span className="ms-2 text-[11px] text-[#2A7553]">On</span>}</div><div className="text-[12px] text-[#6B6B6B] break-words">{detail}</div></div>
    <div className="shrink-0">{children}</div>
  </div>
);

export const TwoStepCard: React.FC<{ onEnabled?: () => void }> = ({ onEnabled }) => {
  const [status, setStatus] = useState<Status | null>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('My phone');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => api<Status>('/auth/mfa/status').then(setStatus).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const stop = () => { setDoing(null); setCode(''); setPassword(''); setError(''); setNote(''); };
  const run = async (fn: () => Promise<void>, explain: (x: any) => string = (x) => x.message) => { setBusy(true); setError(''); setNote(''); try { await fn(); } catch (e: any) { setError(explain(e)); } finally { setBusy(false); } };
  const added = async (recoveryCodes: string[]) => { stop(); await load(); if (recoveryCodes.length) setCodes(recoveryCodes); else onEnabled?.(); };

  const beginApp = (pw?: string) => run(async () => { const r = await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST', body: { password: pw } }); setPassword(''); setDoing({ kind: 'key', secret: r.secret, uri: r.otpauthUri }); });
  const beginCode = (method: CodeMethod, pw?: string) => run(async () => {
    const r = await api<{ sent: boolean; to: string }>('/auth/mfa/code/start', { method: 'POST', body: { method, password: pw } });
    setPassword(''); setCode(''); setDoing({ kind: 'code', method, to: r.to }); if (!r.sent) setNote(sentText(r));
  });
  const pick = (method: Method) => { stop(); if (method === 'passkey' || status?.enabled) setDoing({ kind: 'add', method }); else if (method === 'app') void beginApp(); else void beginCode(method); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!doing || !status) return;
    if (doing.kind === 'add') {
      if (doing.method === 'app') return void beginApp(password);
      if (doing.method !== 'passkey') return void beginCode(doing.method, password);
      return void run(async () => {
        const optionsJSON = await api<any>('/auth/mfa/passkey/options', { method: 'POST', body: { password: password || undefined } });
        const response = await startRegistration({ optionsJSON });
        await added((await api<{ recoveryCodes: string[] }>('/auth/mfa/passkey', { method: 'POST', body: { name: name.trim(), response } })).recoveryCodes);
      }, passkeyMessage);
    }
    if (doing.kind === 'key') return void run(async () => added((await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code: code.trim() } })).recoveryCodes));
    if (doing.kind === 'code') return void run(async () => added((await api<{ recoveryCodes: string[] }>('/auth/mfa/code/confirm', { method: 'POST', body: { method: doing.method, code: code.trim() } })).recoveryCodes));
    if (doing.kind === 'remove') return void run(async () => { await api('/auth/mfa/remove', { method: 'POST', body: { method: doing.method, id: doing.id, password } }); stop(); await load(); });
    return void run(async () => { await api('/auth/mfa/disable', { method: 'POST', body: { password, code: code.trim() || undefined } }); stop(); await load(); });
  };

  const needsCode = !!status && (status.app || !!status.email || !!status.sms);
  const removable = !!status && Number(status.app) + Number(!!status.email) + Number(!!status.sms) + status.passkeys.length > 1;
  const remove = (method: Method, label: string, id?: string) => removable && <Btn type="button" onClick={() => { stop(); setDoing({ kind: 'remove', method, id, label }); }}>Remove</Btn>;
  const add = (method: Method) => <Btn type="button" disabled={busy} onClick={() => pick(method)} aria-label={`Add: ${NAMES[method]}`}>Add</Btn>;
  const passwordField = <Field label="Password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>;
  const actions = (label: string, ready: boolean, danger = false) => <div className="flex gap-2"><Btn variant={danger ? 'danger' : 'primary'} type="submit" disabled={busy || !ready}>{label}</Btn><Btn type="button" onClick={stop}>Cancel</Btn></div>;
  const sendFor = (method: CodeMethod) => run(async () => setNote(sentText(await api<{ sent: boolean; to: string }>('/auth/mfa/send', { method: 'POST', body: { method } }))));

  return (
    <Card title="Two-step sign-in" sub="A code or a passkey as well as your password.">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {note && <p className="text-[12px] text-[#6B6B6B] mb-2" role="status">{note}</p>}
      {codes ? (
        <div className="space-y-3 text-[13px]">
          <p>Two-step sign-in is on. Keep these recovery codes somewhere safe: each works once if you lose your phone, and they are not shown again.</p>
          <ul className="grid grid-cols-2 gap-1 font-mono" aria-label="Recovery codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <Btn variant="primary" onClick={() => { setCodes(null); onEnabled?.(); }}>I have saved them</Btn>
        </div>
      ) : !status ? <p className="text-[13px] text-[#6B6B6B]">Loading…</p> : doing ? (
        <form onSubmit={submit} className="space-y-3 text-[13px]">
          {doing.kind === 'add' && <>
            <p>{doing.method === 'passkey' ? 'A fingerprint, face, PIN or security key on this device.' : 'Enter your password to add another way of signing in.'}</p>
            {doing.method === 'passkey' && <Field label="Name for this passkey"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>}
            {status.enabled && passwordField}
            {actions(doing.method === 'passkey' ? 'Add a passkey' : 'Add', (!status.enabled || !!password) && (doing.method !== 'passkey' || !!name.trim()))}
          </>}
          {doing.kind === 'key' && <>
            <p>In your authenticator app, add an account and enter this key. On this phone you can also <a className="underline" href={doing.uri}>open it in the app</a>.</p>
            <p className="font-mono text-[14px] break-all select-all border border-[#E5E5E0] rounded px-3 py-2">{doing.secret}</p>
            <Field label="The 6-digit code the app shows"><Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={10} /></Field>
            {actions('Turn on', code.trim().length >= 6)}
          </>}
          {doing.kind === 'code' && <>
            <p>We sent a six-digit code to {doing.to}.</p>
            <Field label="Code"><Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={10} /></Field>
            {actions('Turn on', code.trim().length >= 6)}
            <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => beginCode(doing.method)}>Send the code again</button>
          </>}
          {doing.kind === 'remove' && <>
            <p><b>{doing.label}.</b> Enter your password to remove this way of signing in.</p>
            {passwordField}
            {actions('Remove', !!password, true)}
          </>}
          {doing.kind === 'off' && <>
            {passwordField}
            {needsCode && <Field label="A code, or a recovery code"><Input value={code} onChange={(e) => setCode(e.target.value)} maxLength={24} /></Field>}
            {(status.email || status.sms) && <div className="flex flex-wrap gap-3">
              {status.email && <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => sendFor('email')}>Email me a code</button>}
              {status.sms && <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => sendFor('sms')}>Text me a code</button>}
            </div>}
            {actions('Turn off', !!password && (!needsCode || code.trim().length >= 6), true)}
          </>}
        </form>
      ) : (
        <div className="text-[13px]">
          <div className="divide-y divide-[#E5E5E0]">
            <Row label={NAMES.app} on={status.app} detail="A six-digit code from an app on your phone.">{status.app ? remove('app', NAMES.app) : add('app')}</Row>
            {(['email', 'sms'] as const).map((m) => (
              <Row key={m} label={NAMES[m]} on={!!status[m]} detail={status[m] ?? (m === 'email' && status.canAdd[m] === 'channel-off' ? 'Codes by email are not available yet.' : WHY[status.canAdd[m]]) ?? `Sends a code to ${status.canAdd[m]}.`}>{status[m] ? remove(m, NAMES[m]) : !WHY[status.canAdd[m]] && add(m)}</Row>
            ))}
            {status.passkeys.map((k) => <Row key={k.id} label={`Passkey: ${k.name}`} on detail={`Works on ${k.site}`}>{remove('passkey', k.name, k.id)}</Row>)}
            <Row label={NAMES.passkey} detail={passkeysHere() ? 'A fingerprint, face, PIN or security key on this device.' : 'Needs a secure (https) address with a host name, and a browser that supports passkeys.'}>{passkeysHere() && add('passkey')}</Row>
          </div>
          {status.enabled
            ? <div className="flex items-center justify-between gap-3 pt-3"><span className="text-[12px] text-[#6B6B6B]">{status.recoveryCodesLeft} recovery codes left.</span>{!status.required && <Btn onClick={() => { stop(); setDoing({ kind: 'off' }); }}>Turn off</Btn>}</div>
            : <p className="pt-3 text-[12px] text-[#6B6B6B]">{status.required ? 'Your organisation requires it. Choose one way above.' : 'Off.'}</p>}
        </div>
      )}
    </Card>
  );
};
