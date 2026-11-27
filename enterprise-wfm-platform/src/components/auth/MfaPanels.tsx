/**
 * Two-step sign-in screens: the code step of signing in, and the panel where a person turns it on or off (an authenticator app plus ten one-time recovery codes).
 * The set-up shows a QR code to scan and, for anyone who cannot scan, the key to type. Recovery codes are shown once.
 */
import { t, useT } from '../../i18n';
import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError, Session } from '../../services/api';
import { PasswordInput } from '../common/PasswordInput';

import { t as tr } from '../../i18n';
const field = 'w-full mt-1 p-2 border border-[#E5E5E0] rounded text-[13px] font-normal';
const btn = 'px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold disabled:opacity-50';
const btn2 = 'px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold text-[#171717] disabled:opacity-50';
const err = 'text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2';

/** The second step of signing in: the six-digit code from the app, or one recovery code. */
export const MfaCodeStep: React.FC<{ mfaToken: string; onDone: (r: { token: string } & Session) => void; onBack: () => void }> = ({ mfaToken, onDone, onBack }) => {
  useT();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { onDone(await api<{ token: string } & Session>('/auth/login/mfa', { method: 'POST', body: { mfaToken, code } })); }
    catch (x: any) { setError(x instanceof ApiError && x.code === 'UNAUTHENTICATED' ? tr("a.MfaPanels.thisStepTimedOutGo") : x.message); setCode(''); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h2 className="text-[15px] font-semibold text-[#171717]">{t('mfa.codeTitle')}</h2>
        <p className="text-[12px] text-[#6B6B6B] mt-0.5">{t('mfa.codeHelp')}</p>
      </div>
      <label className="block text-[12px] font-semibold text-[#171717]">{t('mfa.code')}
        <input value={code} onChange={(e) => setCode(e.target.value)} autoFocus inputMode="text" autoComplete="one-time-code" maxLength={24} className={`${field} font-mono tracking-widest`} aria-label={tr("a.MfaPanels.twoStepSignInCode")} />
      </label>
      {error && <div className={err} role="alert">{error}</div>}
      <button disabled={busy || code.trim().length < 6} className={`w-full ${btn}`}>{busy ? t('mfa.checking') : t('login.signIn')}</button>
      <button type="button" onClick={onBack} className="block w-full text-center text-[12px] text-[#6B6B6B] underline">{t('common.back')}</button>
    </form>
  );
};

interface Status { enabled: boolean; required: boolean; recoveryCodesLeft: number }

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

/** Turn two-step sign-in on or off, and renew the recovery codes. `forced` is the screen shown when the organisation requires it. */
export const MfaSettings: React.FC<{ onChanged?: () => void; forced?: boolean }> = ({ onChanged, forced }) => {
  useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<null | 'disable' | 'renew'>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api<Status>('/auth/mfa/status').then(setStatus).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const start = async () => {
    setBusy(true); setError('');
    try { const r = await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST' }); setSetup({ secret: r.secret, uri: r.otpauthUri, qr: await QRCode.toString(r.otpauthUri, { type: 'svg', margin: 1, width: 168 }) }); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const enable = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code } }); setCodes(r.recoveryCodes); setSetup(null); setCode(''); await load(); }
    catch (x: any) { setError(x.message); } finally { setBusy(false); }
  };
  const confirmAction = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'disable') { await api('/auth/mfa/disable', { method: 'POST', body: { password, code } }); setMode(null); await load(); onChanged?.(); }
      else { const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', body: { password, code } }); setCodes(r.recoveryCodes); setMode(null); await load(); }
      setPassword(''); setCode('');
    } catch (x: any) { setError(x.message); } finally { setBusy(false); }
  };

  if (!status) return <div className="text-[13px] text-[#6B6B6B]">{error || tr("a.MfaPanels.loading")}</div>;
  if (codes) return <Codes codes={codes} onDone={() => { setCodes(null); onChanged?.(); }} />;
  return (
    <div className="space-y-4 max-w-md">
      {forced && <div className="rounded border border-[#E9D9B4] bg-[#FFF8E6] p-3 text-[12px] text-[#8F6200]">{t('mfa.required')}</div>}
      {error && <div className={err} role="alert">{error}</div>}
      {setup ? (
        <form onSubmit={enable} className="space-y-3">
          <ol className="list-decimal ps-5 space-y-3 text-[13px] text-[#171717]">
            <li>{tr("a.MfaPanels.installAnAuthenticatorAppOn")}</li>
            <li>{tr("a.MfaPanels.scanThisPictureWithThe")}<div className="mt-2 inline-block bg-white p-1 border border-[#E5E5E0] rounded" dangerouslySetInnerHTML={{ __html: setup.qr }} aria-label={tr("a.MfaPanels.qrCodeToScan")} />
              <div className="text-[12px] text-[#6B6B6B] mt-1">{tr("a.MfaPanels.cannotScanTypeThisKey")}{' '}<span className="font-mono text-[#171717] break-all">{setup.secret}</span></div></li>
            <li>{tr("a.MfaPanels.typeTheSixDigitCode")}<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus className={`${field} font-mono tracking-widest`} aria-label={tr("a.MfaPanels.codeFromTheApp")} /></li>
          </ol>
          <div className="flex gap-2"><button disabled={busy || code.trim().length < 6} className={btn}>{busy ? tr("a.MfaPanels.checking") : tr("a.MfaPanels.turnOn")}</button><button type="button" className={btn2} onClick={() => { setSetup(null); setCode(''); setError(''); }}>{tr("a.MfaPanels.cancel")}</button></div>
        </form>
      ) : mode ? (
        <form onSubmit={confirmAction} className="space-y-3">
          <p className="text-[13px] text-[#525252]">{mode === 'disable' ? tr("a.MfaPanels.toTurnItOffConfirm") : tr("a.MfaPanels.toMakeNewRecoveryCodes")}</p>
          <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.MfaPanels.yourPassword")}<PasswordInput wrapperClassName="mt-1" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={field.replace('mt-1', '')} /></label>
          <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.MfaPanels.codeFromYourApp")}{mode === 'disable' ? tr("a.MfaPanels.orARecoveryCode") : ''}<input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" maxLength={24} className={`${field} font-mono tracking-widest`} /></label>
          <div className="flex gap-2"><button disabled={busy || !password || code.trim().length < 6} className={btn}>{busy ? tr("a.MfaPanels.checking") : mode === 'disable' ? tr("a.MfaPanels.turnOff") : tr("a.MfaPanels.makeNewCodes")}</button><button type="button" className={btn2} onClick={() => { setMode(null); setError(''); }}>{tr("a.MfaPanels.cancel")}</button></div>
        </form>
      ) : status.enabled ? (
        <div className="space-y-3">
          <div className="text-[13px] text-[#2A7553] font-semibold">{t('mfa.isOn')}</div>
          <div className="text-[12px] text-[#6B6B6B]">{t('mfa.recoveryLeft', { count: status.recoveryCodesLeft })} {status.recoveryCodesLeft <= 3 && <span className="text-[#8F6200]">{tr("a.MfaPanels.makeNewOnesSoon")}</span>}</div>
          <div className="flex flex-wrap gap-2">
            <button className={btn2} onClick={() => { setMode('renew'); setError(''); }}>{t('mfa.newCodes')}</button>
            {!status.required ? <button className={btn2} onClick={() => { setMode('disable'); setError(''); }}>{t('mfa.turnOff')}</button> : <span className="text-[12px] text-[#6B6B6B] self-center">{tr("a.MfaPanels.yourOrganisationRequiresItSo")}</span>}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[13px] text-[#525252]">{t('mfa.explain')}</p>
          <button className={btn} disabled={busy} onClick={start}>{busy ? t('common.loading') : t('mfa.setUp')}</button>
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
      <button type="button" onClick={onSignOut} className="block w-full text-center text-[12px] text-[#6B6B6B] underline">{tr("a.MfaPanels.signOut")}</button>
    </div>
  </div>
);
