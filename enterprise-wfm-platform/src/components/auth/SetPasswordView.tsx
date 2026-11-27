/**
 * Opened from the one-time link in an invitation or a password reset (/reset-password?token=...&org=CODE).
 * The link works once: choosing a password uses it up, and the person then signs in as usual.
 */
import { PasswordStrength } from '../common/PasswordStrength';
import React, { useEffect, useState } from 'react';
import { PasswordInput } from '../common/PasswordInput';
import { api } from '../../services/api';

import { t as tr } from '../../i18n';
interface Link { valid: boolean; username?: string; name?: string; organisation?: string; code?: string }

export const SetPasswordView: React.FC = () => {
  const q = new URLSearchParams(location.search);
  const token = q.get('token') || '';
  const invite = q.get('invite') === '1';
  const [info, setInfo] = useState<Link | null>(null);
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) { setInfo({ valid: false }); return; }
    api<Link>('/auth/emergency-reset/check', { method: 'POST', body: { token } }).then(setInfo).catch(() => setInfo({ valid: false }));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (next !== again) { setError(tr("a.SetPasswordView.theTwoPasswordsDoNot")); return; }
    setBusy(true);
    try {
      await api('/auth/emergency-reset/complete', { method: 'POST', body: { token, newPassword: next } });
      setDone(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const signInHref = `/${info?.code || q.get('org') ? `?org=${encodeURIComponent(info?.code || q.get('org') || '')}` : ''}`;
  const field = 'w-full mt-1 p-2 border border-[#E5E5E0] rounded text-[13px] font-normal';
  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded bg-brand flex items-center justify-center text-white font-bold text-[11px] tracking-wider">WFM</div>
          <div className="text-[15px] font-bold text-[#171717] tracking-tight">{tr("a.SetPasswordView.enterpriseWfm")}</div>
        </div>
        {children}
      </div>
    </div>
  );

  if (!info) return shell(<p className="text-[13px] text-[#6B6B6B]">{tr("a.SetPasswordView.checkingYourLink")}</p>);

  if (!info.valid) {
    return shell(
      <>
        <h1 className="text-[16px] font-semibold text-[#171717]">{tr("a.SetPasswordView.thisLinkNoLongerWorks")}</h1>
        <p className="text-[13px] text-[#6B6B6B]">{tr("a.SetPasswordView.itMayHaveBeenUsed")}</p>
        <a href="/" className="inline-block px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold text-[#171717]">{tr("a.SetPasswordView.goToSignIn")}</a>
      </>
    );
  }

  if (done) {
    return shell(
      <>
        <h1 className="text-[16px] font-semibold text-[#171717]">{tr("a.SetPasswordView.passwordSaved")}</h1>
        <p className="text-[13px] text-[#6B6B6B]">{tr("a.SetPasswordView.youCanNowSignIn")}{info.organisation ? ` to ${info.organisation}` : ''}{info.username ? ` as ${info.username}` : ''}.</p>
        <a href={signInHref} className="block text-center px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold">{tr("a.SetPasswordView.goToSignIn")}</a>
      </>
    );
  }

  return shell(
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="text-[16px] font-semibold text-[#171717]">{invite ? tr("a.SetPasswordView.welcomeSetYourPassword") : tr("a.SetPasswordView.chooseANewPassword")}</h1>
        <p className="text-[12px] text-[#6B6B6B] mt-1">
          {info.name ? `${info.name}, ` : ''}{info.organisation ? `for ${info.organisation}` : ''}{info.username ? tr("a.SetPasswordView.signIn", { username: info.username }) : ''}
        </p>
      </div>
      <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.SetPasswordView.newPassword")}<PasswordInput wrapperClassName="mt-1" value={next} onChange={(e) => setNext(e.target.value)} autoFocus autoComplete="new-password" className={field.replace('mt-1', '')} />
        <PasswordStrength value={next} />
      </label>
      <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.SetPasswordView.newPasswordAgain")}<PasswordInput wrapperClassName="mt-1" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" className={field.replace('mt-1', '')} />
      </label>
      <p className="text-[11px] text-[#6B6B6B]">{tr("a.SetPasswordView.atLeast8CharactersMixing")}</p>
      {error && <div role="alert" className="text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2">{error}</div>}
      <button disabled={busy || next.length < 8 || !again} className="w-full px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold disabled:opacity-50">
        {busy ? tr("a.SetPasswordView.saving") : tr("a.SetPasswordView.savePassword")}
      </button>
    </form>
  );
};
