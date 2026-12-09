/** Super Admin account: profile, password and signed-in devices. */
import React, { useEffect, useState } from 'react';
import { PasswordInput } from './PasswordInput';
import QRCode from 'qrcode';

import { t as tx } from './i18n';
import { LanguagePicker } from './LanguagePicker';
import { loc } from './i18n/locale';
import { isDark, setDark } from './displayMode';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;

interface Me {
  email: string;
  displayName?: string;
  lastLoginAt?: string | null;
  passwordChangedAt?: string | null;
  mfaEnabled?: boolean;
}
interface SessionRow {
  id: string;
  current: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

const inputCls = 'w-full h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]';
const card = 'bg-white border border-[#E5E5E0] rounded-lg shadow-xs';

const deviceName = (ua?: string | null) => {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown system';
  return `${browser} on ${os}`;
};
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(loc()) : 'Never');

const RULES: [string, (p: string) => boolean][] = [
  ['At least 12 characters', (p) => p.length >= 12],
  ['A lowercase letter', (p) => /[a-z]/.test(p)],
  ['An uppercase letter', (p) => /[A-Z]/.test(p)],
  ['A number', (p) => /[0-9]/.test(p)],
];

export const AccountPage: React.FC<{ api: Api; onProfileSaved: (displayName: string) => void; setupRequired?: boolean; onMfaChanged?: () => void }> = ({ api, onProfileSaved, setupRequired, onMfaChanged }) => {
  const [me, setMe] = useState<Me | null>(null);
  const [name, setName] = useState('');
  const [dark, setDarkState] = useState(isDark);
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [sessMsg, setSessMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');

  // two-factor sign-in
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [mfaPw, setMfaPw] = useState('');
  const [mfaOff, setMfaOff] = useState('');
  const [mfaMsg, setMfaMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [mfaAction, setMfaAction] = useState<'' | 'disable' | 'codes'>('');

  const reloadMe = () => api<{ admin: Me }>('/auth/me').then((r) => { setMe(r.admin); setName(r.admin.displayName || ''); }).catch(() => {});
  const startSetup = async () => {
    setBusy('mfa'); setMfaMsg(null);
    try {
      const r = await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST', body: '{}' });
      setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 180 }) });
    } catch (err: any) { setMfaMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };
  const enableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('mfa'); setMfaMsg(null);
    try {
      const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code: mfaCode }) });
      setRecovery(r.recoveryCodes); setSetup(null); setMfaCode('');
      await reloadMe(); onMfaChanged?.();
    } catch (err: any) { setMfaMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };
  const mfaChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('mfa'); setMfaMsg(null);
    try {
      if (mfaAction === 'disable') {
        await api('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ password: mfaPw, code: mfaOff }) });
        setMfaMsg({ ok: true, text: tx("s.AccountPage.twoFactorSignInIs") });
      } else {
        const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', body: JSON.stringify({ password: mfaPw, code: mfaOff }) });
        setRecovery(r.recoveryCodes);
      }
      setMfaPw(''); setMfaOff(''); setMfaAction('');
      await reloadMe(); onMfaChanged?.();
    } catch (err: any) { setMfaMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };
  const downloadCodes = () => {
    const blob = new Blob([`Enterprise WFM recovery codes for ${me?.email}\nEach code works once.\n\n${(recovery || []).join('\n')}\n`], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'wfm-recovery-codes.txt'; a.click(); URL.revokeObjectURL(a.href);
  };

  const loadSessions = () => api<SessionRow[]>('/auth/sessions').then(setSessions).catch((e) => setSessMsg({ ok: false, text: e.message }));
  useEffect(() => {
    api<{ admin: Me }>('/auth/me').then((r) => { setMe(r.admin); setName(r.admin.displayName || ''); }).catch(() => {});
    loadSessions();
  }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('profile'); setProfileMsg(null);
    try {
      await api('/auth/profile', { method: 'PATCH', body: JSON.stringify({ displayName: name }) });
      setProfileMsg({ ok: true, text: tx("s.AccountPage.profileSaved") });
      onProfileSaved(name.trim());
    } catch (err: any) { setProfileMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (!RULES.every(([, ok]) => ok(next))) return setPwMsg({ ok: false, text: tx("s.AccountPage.theNewPasswordDoesNot") });
    if (next !== again) return setPwMsg({ ok: false, text: tx("s.AccountPage.theNewPasswordAndIts") });
    setBusy('password');
    try {
      const r = await api<{ otherSessionsEnded: number }>('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: cur, newPassword: next }) });
      setCur(''); setNext(''); setAgain('');
      setPwMsg({ ok: true, text: `Password changed.${r.otherSessionsEnded ? ` ${r.otherSessionsEnded} other session${r.otherSessionsEnded !== 1 ? 's were' : ' was'} signed out.` : ''}` });
      api<{ admin: Me }>('/auth/me').then((x) => setMe(x.admin)).catch(() => {});
      loadSessions();
    } catch (err: any) { setPwMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };

  const revoke = async (id: string) => {
    setBusy(id); setSessMsg(null);
    try { await api(`/auth/sessions/${id}`, { method: 'DELETE' }); await loadSessions(); } catch (err: any) { setSessMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };
  const revokeOthers = async () => {
    if (!window.confirm('Sign out every other device?')) return;
    setBusy('others'); setSessMsg(null);
    try {
      const r = await api<{ ended: number }>('/auth/sessions/revoke-others', { method: 'POST', body: '{}' });
      setSessMsg({ ok: true, text: `${r.ended} other session${r.ended !== 1 ? 's' : ''} signed out.` });
      await loadSessions();
    } catch (err: any) { setSessMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };

  const Msg: React.FC<{ m: { ok: boolean; text: string } | null }> = ({ m }) => m ? (
    <p role="status" className={`text-[12px] mt-2 ${m.ok ? 'text-[#2A7553]' : 'text-[#BC3F3F]'}`}>{m.text}</p>
  ) : null;

  return (
    <div className="space-y-5 max-w-4xl">
      <section className={card}>
        <div className="px-5 py-3.5 border-b border-[#E5E5E0]"><h2 className="text-[14px] font-semibold text-[#171717]">{tx("s.AccountPage.profile")}</h2></div>
        <div className="px-5 pt-4 flex flex-wrap items-center gap-4"><LanguagePicker /><label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={dark} onChange={(e) => { setDark(e.target.checked); setDarkState(e.target.checked); }} />Dark mode</label></div>
        <form onSubmit={saveProfile} className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="acc-email">{tx("s.AccountPage.email")}</label>
            <input id="acc-email" className={`${inputCls} bg-[#FAFAF8] text-[#737373]`} value={me?.email || ''} readOnly />
            <p className="text-[11px] text-[#737373] mt-1">{tx("s.AccountPage.yourSignInItCan")}</p>
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="acc-name">{tx("s.AccountPage.displayName")}</label>
            <input id="acc-name" className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={tx("s.AccountPage.shownInTheHeader")} />
          </div>
          <div className="text-[12px] text-[#737373] md:col-span-2">{tx("s.AccountPage.lastSignIn")}{' '}{when(me?.lastLoginAt)}. Password last changed: {me?.passwordChangedAt ? when(me.passwordChangedAt) : 'never'}.
          </div>
          <div className="md:col-span-2">
            <button disabled={busy === 'profile'} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{tx("s.AccountPage.saveProfile")}</button>
            <Msg m={profileMsg} />
          </div>
        </form>
      </section>

      <section className={card}>
        <div className="px-5 py-3.5 border-b border-[#E5E5E0]"><h2 className="text-[14px] font-semibold text-[#171717]">{tx("s.AccountPage.changePassword")}</h2></div>
        <form onSubmit={changePassword} className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4" autoComplete="off">
          <div className="md:col-span-2 max-w-sm">
            <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="acc-cur">{tx("s.AccountPage.currentPassword")}</label>
            <PasswordInput id="acc-cur" autoComplete="current-password" className={inputCls} value={cur} onChange={(e) => setCur(e.target.value)} />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="acc-new">{tx("s.AccountPage.newPassword")}</label>
            <PasswordInput id="acc-new" autoComplete="new-password" className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="acc-again">{tx("s.AccountPage.confirmNewPassword")}</label>
            <PasswordInput id="acc-again" autoComplete="new-password" className={inputCls} value={again} onChange={(e) => setAgain(e.target.value)} />
          </div>
          <ul className="md:col-span-2 grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-[12px]">
            {RULES.map(([label, ok]) => (
              <li key={label} className={next && ok(next) ? 'text-[#2A7553]' : 'text-[#737373]'}>{next && ok(next) ? tx("s.AccountPage.met") : tx("s.AccountPage.needs")}{label}</li>
            ))}
          </ul>
          <div className="md:col-span-2">
            <button disabled={busy === 'password' || !cur || !next} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{tx("s.AccountPage.changePassword")}</button>
            <p className="text-[11px] text-[#737373] mt-1.5">{tx("s.AccountPage.changingYourPasswordSignsOut")}</p>
            <Msg m={pwMsg} />
          </div>
        </form>
      </section>

      <section className={card}>
        <div className="px-5 py-3.5 border-b border-[#E5E5E0] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#171717]">{tx("s.AccountPage.twoFactorSignIn")}</h2>
          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${me?.mfaEnabled ? 'bg-[#EAF5EF] text-[#2A7553] border-[#2F7D5A]/20' : 'bg-[#FAFAF8] text-[#525252] border-[#E5E5E0]'}`}>{me?.mfaEnabled ? tx("s.AccountPage.on") : tx("s.AccountPage.off")}</span>
        </div>
        <div className="p-5 space-y-4">
          {setupRequired && <div role="alert" className="text-[13px] rounded px-3.5 py-2.5 border bg-[#FFF5DD] text-[#8F6200] border-[#B7791F]/20">{tx("s.AccountPage.twoFactorSignInIs2")}</div>}
          {recovery ? (
            <div className="space-y-3">
              <p className="text-[13px] text-[#171717] font-semibold">{tx("s.AccountPage.saveYourRecoveryCodes")}</p>
              <p className="text-[12px] text-[#737373]">{tx("s.AccountPage.eachCodeWorksOnceIf")}</p>
              <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[13px] text-[#171717] bg-[#FAFAF8] border border-[#E5E5E0] rounded p-3 max-w-sm">{recovery.map((c) => <li key={c}>{c}</li>)}</ul>
              <div className="flex gap-2">
                <button onClick={downloadCodes} className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold">{tx("s.AccountPage.download")}</button>
                <button onClick={() => setRecovery(null)} className="px-3 py-1.5 rounded bg-[#171717] hover:bg-[#333] text-white text-[12px] font-semibold">{tx("s.AccountPage.iHaveSavedThem")}</button>
              </div>
            </div>
          ) : me?.mfaEnabled ? (
            <div className="space-y-3">
              <p className="text-[13px] text-[#525252]">{tx("s.AccountPage.signingInAsksForA")}</p>
              {!mfaAction && (
                <div className="flex gap-2">
                  <button onClick={() => { setMfaAction('codes'); setMfaMsg(null); }} className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold">{tx("s.AccountPage.newRecoveryCodes")}</button>
                  <button onClick={() => { setMfaAction('disable'); setMfaMsg(null); }} className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold text-[#BC3F3F]">{tx("s.AccountPage.turnOff")}</button>
                </div>
              )}
              {mfaAction && (
                <form onSubmit={mfaChange} className="grid grid-cols-1 md:grid-cols-2 gap-3 max-w-lg" autoComplete="off">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="mfa-pw">{tx("s.AccountPage.password")}</label>
                    <PasswordInput id="mfa-pw" className={inputCls} value={mfaPw} onChange={(e) => setMfaPw(e.target.value)} autoComplete="current-password" />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#171717] mb-1" htmlFor="mfa-off">{tx("s.AccountPage.codeFromYourApp")}</label>
                    <input id="mfa-off" inputMode="numeric" className={inputCls} value={mfaOff} onChange={(e) => setMfaOff(e.target.value)} placeholder="123456" />
                  </div>
                  <div className="md:col-span-2 flex gap-2">
                    <button disabled={busy === 'mfa' || !mfaPw || !mfaOff} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{mfaAction === 'disable' ? tx("s.AccountPage.turnOffTwoFactor") : tx("s.AccountPage.createNewCodes")}</button>
                    <button type="button" onClick={() => setMfaAction('')} className="px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold">{tx("s.AccountPage.cancel")}</button>
                  </div>
                </form>
              )}
            </div>
          ) : setup ? (
            <form onSubmit={enableMfa} className="space-y-3">
              <p className="text-[13px] text-[#171717]">{tx("s.AccountPage.1ScanThisCodeWith")}</p>
              <div className="flex items-start gap-4">
                <img src={setup.qr} alt={tx("s.AccountPage.authenticatorSetupCode")} width={180} height={180} className="border border-[#E5E5E0] rounded" />
                <div className="text-[12px] text-[#737373] max-w-xs">{tx("s.AccountPage.cannotScanEnterThisKey")}<div className="mt-1 font-mono text-[13px] text-[#171717] break-all select-all">{setup.secret}</div>
                </div>
              </div>
              <p className="text-[13px] text-[#171717]">{tx("s.AccountPage.2EnterThe6Digit")}</p>
              <div className="flex gap-2 max-w-xs">
                <input aria-label={tx("s.AccountPage.codeFromYourApp")} inputMode="numeric" autoFocus className={inputCls} value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="123456" />
                <button disabled={busy === 'mfa' || mfaCode.length < 6} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{tx("s.AccountPage.turnOn")}</button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-[13px] text-[#525252]">{tx("s.AccountPage.addASecondStepTo")}</p>
              <button onClick={startSetup} disabled={busy === 'mfa'} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{tx("s.AccountPage.setUpTwoFactor")}</button>
            </div>
          )}
          <Msg m={mfaMsg} />
        </div>
      </section>

      <section className={card}>
        <div className="px-5 py-3.5 border-b border-[#E5E5E0] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#171717]">{tx("s.AccountPage.signedInDevices")}</h2>
          <button onClick={revokeOthers} disabled={busy === 'others' || sessions.filter((s) => !s.current).length === 0} className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] disabled:opacity-50 text-[12px] font-semibold">{tx("s.AccountPage.signOutAllOtherDevices")}</button>
        </div>
        <table className="w-full text-start text-[13px]">
          <thead className="bg-[#FAFAF8] text-[#737373] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
            <tr><th className="px-5 py-2">{tx("s.AccountPage.device")}</th><th className="px-5 py-2">{tx("s.AccountPage.ipAddress")}</th><th className="px-5 py-2">{tx("s.AccountPage.signedIn")}</th><th className="px-5 py-2">{tx("s.AccountPage.lastActive")}</th><th className="px-5 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-[#E5E5E0]">
            {sessions.length === 0 && <tr><td colSpan={5} className="px-5 py-6 text-[#737373]">{tx("s.AccountPage.noSessionsRecordedSessionsStarted")}</td></tr>}
            {sessions.map((s) => (
              <tr key={s.id}>
                <td className="px-5 py-2.5 text-[#171717]">{deviceName(s.userAgent)} {s.current && <span className="ms-1.5 text-[11px] font-semibold px-2 py-0.5 rounded border bg-[#EAF5EF] text-[#2A7553] border-[#2F7D5A]/20">{tx("s.AccountPage.thisDevice")}</span>}</td>
                <td className="px-5 py-2.5 text-[#525252]">{s.ipAddress || tx("s.AccountPage.unknown")}</td>
                <td className="px-5 py-2.5 text-[#525252] whitespace-nowrap">{when(s.createdAt)}</td>
                <td className="px-5 py-2.5 text-[#525252] whitespace-nowrap">{when(s.lastSeenAt)}</td>
                <td className="px-5 py-2.5 text-end">{!s.current && <button onClick={() => revoke(s.id)} disabled={busy === s.id} className="text-[12px] font-semibold text-[#BC3F3F] hover:underline">{tx("s.AccountPage.signOut")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="px-5 pb-3"><Msg m={sessMsg} /></div>
      </section>
    </div>
  );
};
