/**
 * "Forgot your password?" Asks the server which ways the organisation allows (email, SMS, both or neither). With neither it says to ask an administrator,
 * as before. Otherwise: username (and email or SMS when both are allowed) -> a code arrives -> the code and a new password -> sign in.
 * The server never says whether the account exists, so this screen does not either.
 */
import React, { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { Banner, Btn, Field, Input, Modal, PasswordInput } from '../ui';

import { t as tr } from '../i18n';
type Channel = 'EMAIL' | 'SMS';

export const ForgotPassword: React.FC<{ org: string; username: string; onClose: () => void; onDone: (username: string) => void }> = ({ org, username: initialName, onClose, onDone }) => {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [step, setStep] = useState<'ask' | 'code'>('ask');
  const [name, setName] = useState(initialName);
  const [channel, setChannel] = useState<Channel | ''>('');
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    api<{ channels: Channel[] }>('/auth/password-reset/options', { method: 'POST', body: { tenant: org || undefined } })
      .then((r) => { setChannels(r.channels); if (r.channels.length === 1) setChannel(r.channels[0]); })
      .catch((e) => { setChannels([]); if (e instanceof ApiError && (e.code === 'ORG_REQUIRED' || e.code === 'ORG_UNKNOWN')) setError(e.message); });
  }, [org]);
  useEffect(() => { if (wait <= 0) return; const h = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(h); }, [wait]);

  const request = async () => {
    setBusy(true); setError(''); setNote('');
    try {
      const r = await api<{ message: string; resendSeconds: number }>('/auth/password-reset/request', { method: 'POST', body: { tenant: org || undefined, username: name.trim(), channel: channel || undefined } });
      setNote(r.message); setWait(r.resendSeconds); setStep('code');
    } catch (e: any) { setError(e instanceof ApiError ? e.message : tr("p.ForgotPassword.couldNotSendACode")); } finally { setBusy(false); }
  };
  const confirm = async () => {
    setError('');
    if (next !== again) { setError(tr("p.ForgotPassword.theTwoNewPasswordsAre")); return; }
    setBusy(true);
    try {
      await api('/auth/password-reset/confirm', { method: 'POST', body: { tenant: org || undefined, username: name.trim(), code: code.trim(), newPassword: next } });
      onDone(name.trim());
    } catch (e: any) { setError(e instanceof ApiError ? e.message : tr("p.ForgotPassword.couldNotChangeThePassword")); } finally { setBusy(false); }
  };

  if (channels === null) return <Modal title={tr("p.ForgotPassword.forgotYourPassword")} onClose={onClose}><p className="text-[13px] text-[#525252]">{tr("p.ForgotPassword.oneMoment")}</p></Modal>;

  if (!channels.length) {
    return (
      <Modal title={tr("p.ForgotPassword.forgotYourPassword")} onClose={onClose}>
        {error && <Banner kind="err">{error}</Banner>}
        <p className="text-[13px] text-[#525252]">{tr("p.ForgotPassword.yourOrganisationDoesNotOffer")}{' '}<span className="font-semibold">{tr("p.ForgotPassword.mePassword")}</span>.
        </p>
        <Btn variant="primary" className="w-full mt-4" onClick={onClose}>{tr("p.ForgotPassword.gotIt")}</Btn>
      </Modal>
    );
  }

  return (
    <Modal title={tr("p.ForgotPassword.forgotYourPassword")} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (step === 'ask') void request(); else void confirm(); }}>
        {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
        {step === 'ask' ? (
          <>
            <p className="text-[13px] text-[#525252]">{tr("p.ForgotPassword.weWillSendAOne")}{' '}{channels.length === 2 ? tr("p.ForgotPassword.emailAddressOrMobileNumber") : channels[0] === 'EMAIL' ? tr("p.ForgotPassword.emailAddress") : tr("p.ForgotPassword.mobileNumber")}{' '}{tr("p.ForgotPassword.onYourRecord")}</p>
            <Field label={tr("p.ForgotPassword.username")} hint={tr("p.ForgotPassword.yourUsernameOrYourWork")}><Input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" autoComplete="username" autoFocus /></Field>
            {channels.length === 2 && (
              <div role="radiogroup" aria-label={tr("p.ForgotPassword.sendTheCodeBy")} className="flex gap-4 text-[13px] text-[#171717]">
                {(['EMAIL', 'SMS'] as const).map((c) => <label key={c} className="flex items-center gap-1.5"><input type="radio" name="reset-channel" checked={channel === c} onChange={() => setChannel(c)} /> {c === 'EMAIL' ? tr("p.ForgotPassword.emailMe") : tr("p.ForgotPassword.textMe")}</label>)}
              </div>
            )}
            <Btn variant="primary" type="submit" className="w-full" disabled={busy || !name.trim() || !channel}>{busy ? tr("p.ForgotPassword.sending") : tr("p.ForgotPassword.sendMeACode")}</Btn>
            <p className="text-[11px] text-[#6B6B6B]">{tr("p.ForgotPassword.noEmailAddressOrMobile")}</p>
          </>
        ) : (
          <>
            {note && <Banner kind="ok">{note}</Banner>}
            <Field label={tr("p.ForgotPassword.code")} hint={tr("p.ForgotPassword.theSixDigitsWeSent")}><Input value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))} inputMode="numeric" autoComplete="one-time-code" autoFocus /></Field>
            <Field label={tr("p.ForgotPassword.newPassword")} hint={tr("p.ForgotPassword.atLeast8CharactersMixing")}><PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
            <Field label={tr("p.ForgotPassword.newPasswordAgain")}><PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></Field>
            <Btn variant="primary" type="submit" className="w-full" disabled={busy || code.replace(/\s/g, '').length !== 6 || !next || !again}>{busy ? tr("p.ForgotPassword.saving") : tr("p.ForgotPassword.setNewPassword")}</Btn>
            <div className="flex items-center justify-between text-[12px] text-[#6B6B6B]">
              <button type="button" className="underline disabled:no-underline disabled:opacity-50" disabled={busy || wait > 0} onClick={() => void request()}>{wait > 0 ? tr("p.ForgotPassword.sendANewCodeIn", { wait }) : tr("p.ForgotPassword.sendANewCode")}</button>
              <button type="button" className="underline" onClick={() => { setStep('ask'); setCode(''); setError(''); }}>{tr("p.ForgotPassword.startAgain")}</button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
};
