/**
 * Two-step sign-in screens: the second step of signing in, and the panel where a person chooses how (an authenticator app, a code by email or SMS, a passkey),
 * plus ten one-time recovery codes, shown once.
 */
import { t, useT } from '../../i18n';
import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api, ApiError, Session } from '../../services/api';
import { PasswordInput } from '../common/PasswordInput';

import { t as tr } from '../../i18n';
const field = 'w-full mt-1 p-2 border border-[#E5E5E0] rounded text-[13px] font-normal';
const btn = 'px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold disabled:opacity-50';
const btn2 = 'px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold text-[#171717] disabled:opacity-50';
const small = 'px-3 py-1 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold text-[#171717] disabled:opacity-50';
const link = 'block w-full text-center text-[12px] text-[#6B6B6B] underline';
const err = 'text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2';

type Method = 'passkey' | 'app' | 'email' | 'sms';
export interface SecondStep { mfaToken: string; methods?: Method[]; hints?: { email?: string; sms?: string }; sent?: 'email' | 'sms' | null; sendError?: string | null }

/** Browsers only allow passkeys on https (or localhost), and never on a bare IP address. */
const passkeysHere = () => window.isSecureContext && browserSupportsWebAuthn() && !/^[\d.]+$|^\[/.test(window.location.hostname);
/** The browser throws its own wording when the person closes its passkey box; say it plainly. */
const passkeyMessage = (x: any) => (x instanceof ApiError ? x.message : t('mfa.passkeyCancelled'));

/** The second step of signing in: a passkey, or a code from the app, by email, by SMS, or a recovery code. */
export const MfaCodeStep: React.FC<{ step: SecondStep; onDone: (r: { token: string } & Session) => void; onBack: () => void }> = ({ step, onDone, onBack }) => {
  useT();
  const { mfaToken, hints = {} } = step;
  const methods = (step.methods ?? ['app']).filter((m) => m !== 'passkey' || passkeysHere());
  const [method, setMethod] = useState<Method | 'recovery'>(methods[0] ?? 'recovery');
  const [code, setCode] = useState('');
  const [error, setError] = useState(step.sendError ?? '');
  const [sent, setSent] = useState<Partial<Record<'email' | 'sms', boolean>>>(step.sent ? { [step.sent]: true } : {});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const fail = (x: any) => setError(x instanceof ApiError && x.code === 'UNAUTHENTICATED' ? tr("a.MfaPanels.thisStepTimedOutGo") : x.message);

  const send = async (m: 'email' | 'sms') => {
    setBusy(true); setError(''); setNote('');
    try {
      const r = await api<{ sent: boolean; to: string }>('/auth/login/mfa/send', { method: 'POST', body: { mfaToken, method: m } });
      setSent((s) => ({ ...s, [m]: true }));
      if (!r.sent) setNote(t('mfa.alreadySent', { to: r.to }));
    } catch (x: any) { fail(x); } finally { setBusy(false); }
  };
  const choose = (m: Method | 'recovery') => {
    setMethod(m); setCode(''); setError(''); setNote('');
    if ((m === 'email' || m === 'sms') && !sent[m]) void send(m);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { onDone(await api<{ token: string } & Session>('/auth/login/mfa', { method: 'POST', body: { mfaToken, code } })); }
    catch (x: any) { fail(x); setCode(''); } finally { setBusy(false); }
  };
  const usePasskey = async () => {
    setBusy(true); setError('');
    try {
      const optionsJSON = await api<any>('/auth/login/mfa/passkey', { method: 'POST', body: { mfaToken } });
      const passkey = await startAuthentication({ optionsJSON });
      onDone(await api<{ token: string } & Session>('/auth/login/mfa', { method: 'POST', body: { mfaToken, passkey } }));
    } catch (x: any) { setError(x instanceof ApiError ? x.message : passkeyMessage(x)); } finally { setBusy(false); }
  };

  const help = method === 'passkey' ? t('mfa.passkeyStep')
    : method === 'app' ? t('mfa.codeHelp')
    : method === 'recovery' ? t('mfa.recoveryHelp')
    : sent[method] ? t('mfa.sentTo', { to: hints[method] ?? '' }) : t('mfa.willSendTo', { to: hints[method] ?? '' });
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h2 className="text-[15px] font-semibold text-[#171717]">{method === 'passkey' ? t('mfa.method.passkey') : t('mfa.codeTitle')}</h2>
        <p className="text-[12px] text-[#6B6B6B] mt-0.5">{help}</p>
      </div>
      {method !== 'passkey' && (
        <label className="block text-[12px] font-semibold text-[#171717]">{t('mfa.code')}
          <input value={code} onChange={(e) => setCode(e.target.value)} autoFocus inputMode="text" autoComplete="one-time-code" maxLength={24} className={`${field} font-mono tracking-widest`} aria-label={tr("a.MfaPanels.twoStepSignInCode")} />
        </label>
      )}
      {note && <div className="text-[12px] text-[#6B6B6B]" role="status">{note}</div>}
      {error && <div className={err} role="alert">{error}</div>}
      {method === 'passkey'
        ? <button type="button" onClick={usePasskey} disabled={busy} className={`w-full ${btn}`}>{busy ? t('mfa.checking') : t('mfa.usePasskey')}</button>
        : <button disabled={busy || code.trim().length < 6} className={`w-full ${btn}`}>{busy ? t('mfa.checking') : t('login.signIn')}</button>}
      <div className="space-y-1.5 pt-1">
        {(method === 'email' || method === 'sms') && <button type="button" disabled={busy} onClick={() => send(method)} className={link}>{t('mfa.resend')}</button>}
        {[...methods, 'recovery' as const].filter((m) => m !== method).map((m) => <button key={m} type="button" onClick={() => choose(m)} className={link}>{t(`mfa.other.${m}`)}</button>)}
        <button type="button" onClick={onBack} className={link}>{t('common.back')}</button>
      </div>
    </form>
  );
};

interface Status {
  enabled: boolean; required: boolean; recoveryCodesLeft: number; app: boolean; email: string | null; sms: string | null;
  passkeys: { id: string; name: string; site: string; createdAt: string; lastUsedAt: string | null }[];
  /** the masked address a code would go to, or why it cannot be added */
  canAdd: { email: string; sms: string };
}
/** What the person is doing in the panel right now. */
type Doing =
  | { kind: 'add'; method: Method }                                          // asking for the password and, for a passkey, its name
  | { kind: 'scan'; secret: string; qr: string }
  | { kind: 'code'; method: 'email' | 'sms'; to: string }
  | { kind: 'remove'; method: Method; id?: string; label: string }
  | { kind: 'disable' } | { kind: 'renew' };

const Codes: React.FC<{ codes: string[]; onDone: () => void }> = ({ codes, onDone }) => (
  <div className="space-y-3">
    <div className="rounded border border-[#E9D9B4] bg-[#FFF8E6] p-3 text-[12px] text-[#8F6200]">{tr("a.MfaPanels.saveTheseRecoveryCodesSomewhere")}</div>
    <div className="grid grid-cols-2 gap-2 font-mono text-[13px] bg-[#FAFAF8] border border-[#E5E5E0] rounded p-3" aria-label={tr("a.MfaPanels.recoveryCodes")}>{codes.map((c) => <span key={c}>{c}</span>)}</div>
    <div className="flex gap-2">
      <button type="button" className={btn2} onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>{tr("a.MfaPanels.copy")}</button>
      <button type="button" className={btn} onClick={onDone}>{tr("a.MfaPanels.iHaveSavedThem")}</button>
    </div>
  </div>
);

const Row: React.FC<{ label: string; detail: string; on?: boolean; children?: React.ReactNode }> = ({ label, detail, on, children }) => (
  <div className="flex items-center justify-between gap-3 px-3 py-2.5" data-method={label}>
    <div className="min-w-0">
      <div className="text-[13px] font-semibold text-[#171717]">{label}{on && <span className="ms-2 text-[11px] font-semibold text-[#2A7553]">{t('profile.on')}</span>}</div>
      <div className="text-[12px] text-[#6B6B6B] break-words">{detail}</div>
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

/** Choose the ways of signing in, renew the recovery codes, or turn it off. `forced` is the screen shown when the organisation requires it. */
export const MfaSettings: React.FC<{ onChanged?: () => void; forced?: boolean }> = ({ onChanged, forced }) => {
  useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api<Status>('/auth/mfa/status').then(setStatus).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const stop = () => { setDoing(null); setCode(''); setPassword(''); setError(''); setNote(''); };
  const run = async (work: () => Promise<void>, explain: (x: any) => string = (x) => x.message) => {
    setBusy(true); setError(''); setNote('');
    try { await work(); } catch (x: any) { setError(explain(x)); } finally { setBusy(false); }
  };
  /** A method has just been turned on: show the recovery codes if this was the first, otherwise tell the app. */
  const added = async (recoveryCodes: string[]) => {
    stop(); await load();
    if (recoveryCodes.length) setCodes(recoveryCodes); else onChanged?.();
  };

  const beginApp = (pw?: string) => run(async () => {
    const r = await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST', body: { password: pw } });
    setPassword(''); setDoing({ kind: 'scan', secret: r.secret, qr: await QRCode.toString(r.otpauthUri, { type: 'svg', margin: 1, width: 168 }) });
  });
  const beginCode = (method: 'email' | 'sms', pw?: string) => run(async () => {
    const r = await api<{ sent: boolean; to: string }>('/auth/mfa/code/start', { method: 'POST', body: { method, password: pw } });
    setPassword(''); setCode(''); setDoing({ kind: 'code', method, to: r.to });
    if (!r.sent) setNote(t('mfa.alreadySent', { to: r.to }));
  });
  /** The authenticator app, email and SMS start at once on an unprotected account; a passkey needs a name, and a protected account the password. */
  const pick = (method: Method) => {
    stop();
    if (method === 'passkey') { setName(t('mfa.passkeyNameDefault')); setDoing({ kind: 'add', method }); }
    else if (status?.enabled) setDoing({ kind: 'add', method });
    else if (method === 'app') void beginApp(); else void beginCode(method);
  };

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
    if (doing.kind === 'scan') return void run(async () => added((await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code } })).recoveryCodes));
    if (doing.kind === 'code') return void run(async () => added((await api<{ recoveryCodes: string[] }>('/auth/mfa/code/confirm', { method: 'POST', body: { method: doing.method, code } })).recoveryCodes));
    if (doing.kind === 'remove') return void run(async () => { await api('/auth/mfa/remove', { method: 'POST', body: { method: doing.method, id: doing.id, password } }); stop(); await load(); onChanged?.(); });
    if (doing.kind === 'disable') return void run(async () => { await api('/auth/mfa/disable', { method: 'POST', body: { password, code: code || undefined } }); stop(); await load(); onChanged?.(); });
    return void run(async () => { const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', body: { password, code: code || undefined } }); stop(); await load(); setCodes(r.recoveryCodes); });
  };

  if (!status) return <div className="text-[13px] text-[#6B6B6B]">{error || tr("a.MfaPanels.loading")}</div>;
  if (codes) return <Codes codes={codes} onDone={() => { setCodes(null); onChanged?.(); }} />;

  const waysOn = Number(status.app) + Number(!!status.email) + Number(!!status.sms) + status.passkeys.length;
  const removable = waysOn > 1;
  const why: Record<string, string> = { 'channel-off': t('mfa.channelOff'), 'no-address': t('mfa.noAddress'), 'no-number': t('mfa.noNumber') };
  const removeButton = (method: Method, label: string, id?: string) => removable && <button type="button" className={small} onClick={() => { stop(); setDoing({ kind: 'remove', method, id, label }); }}>{t('mfa.remove')}</button>;
  const addButton = (method: Method, label = t('mfa.add')) => <button type="button" className={small} disabled={busy} onClick={() => pick(method)} aria-label={`${t('mfa.add')}: ${t(`mfa.method.${method}`)}`}>{label}</button>;

  const passwordBox = <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.MfaPanels.yourPassword")}<PasswordInput wrapperClassName="mt-1" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={field.replace('mt-1', '')} /></label>;
  const codeBox = (label: string) => <label className="block text-[12px] font-semibold text-[#171717]">{label}<input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" maxLength={24} autoFocus={doing?.kind === 'code'} className={`${field} font-mono tracking-widest`} /></label>;
  const buttons = (label: string, ready: boolean) => <div className="flex gap-2"><button disabled={busy || !ready} className={btn}>{busy ? tr("a.MfaPanels.checking") : label}</button><button type="button" className={btn2} onClick={stop}>{tr("a.MfaPanels.cancel")}</button></div>;
  const needsCode = status.app || !!status.email || !!status.sms;
  const sendFor = (method: 'email' | 'sms') => run(async () => { const r = await api<{ sent: boolean; to: string }>('/auth/mfa/send', { method: 'POST', body: { method } }); setNote(t(r.sent ? 'mfa.sentTo' : 'mfa.alreadySent', { to: r.to })); });

  return (
    <div className="space-y-4 max-w-md">
      {forced && <div className="rounded border border-[#E9D9B4] bg-[#FFF8E6] p-3 text-[12px] text-[#8F6200]">{t('mfa.required')}</div>}
      {error && <div className={err} role="alert">{error}</div>}
      {note && <div className="text-[12px] text-[#6B6B6B]" role="status">{note}</div>}
      {doing?.kind === 'scan' ? (
        <form onSubmit={submit} className="space-y-3">
          <ol className="list-decimal ps-5 space-y-3 text-[13px] text-[#171717]">
            <li>{tr("a.MfaPanels.installAnAuthenticatorAppOn")}</li>
            <li>{tr("a.MfaPanels.scanThisPictureWithThe")}<div className="mt-2 mx-auto w-fit bg-white p-1 border border-[#E5E5E0] rounded" dangerouslySetInnerHTML={{ __html: doing.qr }} aria-label={tr("a.MfaPanels.qrCodeToScan")} />
              <div className="text-[12px] text-[#6B6B6B] mt-1">{tr("a.MfaPanels.cannotScanTypeThisKey")}{' '}<span className="font-mono text-[#171717] break-words">{doing.secret.match(/.{1,4}/g)?.join(' ')}</span>{' '}<button type="button" className="underline font-semibold text-[#171717]" onClick={() => navigator.clipboard?.writeText(doing.secret)}>{tr("a.MfaPanels.copy")}</button></div></li>
            <li>{tr("a.MfaPanels.typeTheSixDigitCode")}<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus className={`${field} font-mono tracking-widest`} aria-label={tr("a.MfaPanels.codeFromTheApp")} /></li>
          </ol>
          {buttons(tr("a.MfaPanels.turnOn"), code.trim().length >= 6)}
        </form>
      ) : doing ? (
        <form onSubmit={submit} className="space-y-3">
          {doing.kind === 'add' && <>
            <p className="text-[13px] text-[#525252]">{doing.method === 'passkey' ? t('mfa.passkeyHelp') : t('mfa.toAdd')}</p>
            {doing.method === 'passkey' && <label className="block text-[12px] font-semibold text-[#171717]">{t('mfa.passkeyName')}<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={field} /></label>}
            {status.enabled && passwordBox}
            {buttons(doing.method === 'passkey' ? t('mfa.addPasskey') : t('mfa.add'), (!status.enabled || !!password) && (doing.method !== 'passkey' || !!name.trim()))}
          </>}
          {doing.kind === 'code' && <>
            <p className="text-[13px] text-[#525252]">{t('mfa.sentTo', { to: doing.to })}</p>
            {codeBox(t('mfa.code'))}
            {buttons(tr("a.MfaPanels.turnOn"), code.trim().length >= 6)}
            <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => beginCode(doing.method)}>{t('mfa.resend')}</button>
          </>}
          {doing.kind === 'remove' && <>
            <p className="text-[13px] text-[#525252]"><span className="font-semibold text-[#171717]">{doing.label}.</span> {t('mfa.toRemove')}</p>
            {passwordBox}
            {buttons(t('mfa.remove'), !!password)}
          </>}
          {(doing.kind === 'disable' || doing.kind === 'renew') && <>
            <p className="text-[13px] text-[#525252]">{!needsCode ? t('mfa.confirmPasswordOnly') : doing.kind === 'disable' ? tr("a.MfaPanels.toTurnItOffConfirm") : tr("a.MfaPanels.toMakeNewRecoveryCodes")}</p>
            {passwordBox}
            {needsCode && codeBox(doing.kind === 'disable' ? t('mfa.confirmCode') : t('mfa.code'))}
            {(status.email || status.sms) && <div className="flex flex-wrap gap-3">
              {status.email && <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => sendFor('email')}>{t('mfa.other.email')}</button>}
              {status.sms && <button type="button" className="text-[12px] text-[#6B6B6B] underline" disabled={busy} onClick={() => sendFor('sms')}>{t('mfa.other.sms')}</button>}
            </div>}
            {buttons(doing.kind === 'disable' ? tr("a.MfaPanels.turnOff") : tr("a.MfaPanels.makeNewCodes"), !!password && (!needsCode || code.trim().length >= 6))}
          </>}
        </form>
      ) : (
        <div className="space-y-3">
          {status.enabled ? <div className="text-[13px] text-[#2A7553] font-semibold">{t('mfa.isOn')}</div> : <p className="text-[13px] text-[#525252]">{t('mfa.explainMethods')}</p>}
          <div className="border border-[#E5E5E0] rounded divide-y divide-[#E5E5E0]">
            <Row label={t('mfa.method.app')} on={status.app} detail={t('mfa.appHelp')}>{status.app ? removeButton('app', t('mfa.method.app')) : addButton('app')}</Row>
            <Row label={t('mfa.method.email')} on={!!status.email} detail={status.email ?? (status.canAdd.email === 'channel-off' ? t('mfa.emailOff') : why[status.canAdd.email]) ?? t('mfa.willSendTo', { to: status.canAdd.email })}>{status.email ? removeButton('email', t('mfa.method.email')) : !why[status.canAdd.email] && addButton('email')}</Row>
            <Row label={t('mfa.method.sms')} on={!!status.sms} detail={status.sms ?? why[status.canAdd.sms] ?? t('mfa.willSendTo', { to: status.canAdd.sms })}>{status.sms ? removeButton('sms', t('mfa.method.sms')) : !why[status.canAdd.sms] && addButton('sms')}</Row>
            {status.passkeys.map((k) => <Row key={k.id} label={`${t('mfa.method.passkey')}: ${k.name}`} on detail={t('mfa.passkeyHere', { site: k.site })}>{removeButton('passkey', k.name, k.id)}</Row>)}
            <Row label={t('mfa.method.passkey')} detail={passkeysHere() ? t('mfa.passkeyHelp') : t('mfa.passkeyUnsupported')}>{passkeysHere() && addButton('passkey')}</Row>
          </div>
          {status.enabled && <>
            <div className="text-[12px] text-[#6B6B6B]">{t('mfa.recoveryLeft', { count: status.recoveryCodesLeft })} {status.recoveryCodesLeft <= 3 && <span className="text-[#8F6200]">{tr("a.MfaPanels.makeNewOnesSoon")}</span>}</div>
            <div className="flex flex-wrap gap-2">
              <button className={btn2} onClick={() => { stop(); setDoing({ kind: 'renew' }); }}>{t('mfa.newCodes')}</button>
              {!status.required ? <button className={btn2} onClick={() => { stop(); setDoing({ kind: 'disable' }); }}>{t('mfa.turnOff')}</button> : <span className="text-[12px] text-[#6B6B6B] self-center">{tr("a.MfaPanels.yourOrganisationRequiresItSo")}</span>}
            </div>
          </>}
        </div>
      )}
    </div>
  );
};

/** The full-page version, shown when the organisation requires two-step sign-in and this person has not set it up yet. */
export const MfaSetupView: React.FC<{ session: Session; onDone: () => void; onSignOut: () => void }> = ({ session, onDone, onSignOut }) => (
  <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
    <div className="w-full max-w-lg bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
      <div><h1 className="text-[16px] font-semibold text-[#171717]">{tr("a.MfaPanels.setUpTwoStepSign")}</h1><p className="text-[12px] text-[#6B6B6B]">{session.user.userName}</p></div>
      <MfaSettings forced onChanged={onDone} />
      <button type="button" onClick={onSignOut} className={link}>{tr("a.MfaPanels.signOut")}</button>
    </div>
  </div>
);
