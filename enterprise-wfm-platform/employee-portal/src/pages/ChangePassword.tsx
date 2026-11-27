/** Shown instead of the portal when someone signs in with a temporary password. The gateway allows nothing else until they have chosen their own. */
import React, { useState } from 'react';
import { api, ApiError, Session, storeSession } from '../api';
import { Banner, Btn, Field, PasswordInput } from '../ui';

import { t as tr } from '../i18n';
export const ChangePassword: React.FC<{ session: Session; onChanged: (s: Session) => void; onSignOut: () => void }> = ({ session, onChanged, onSignOut }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (next !== again) { setError(tr("p.ChangePassword.theTwoNewPasswordsDo")); return; }
    setBusy(true);
    try {
      const r = await api<{ token: string } & Session>('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      const { token, ...fresh } = r;
      storeSession(token, fresh);
      onChanged(fresh);
    } catch (err: any) { setError(err instanceof ApiError ? err.message : tr("p.ChangePassword.couldNotChangeYourPassword")); } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
        <div>
          <div className="font-semibold text-[15px] text-[#171717]">{tr("p.ChangePassword.chooseYourOwnPassword")}</div>
          <div className="text-[12px] text-[#6B6B6B]">{tr("p.ChangePassword.youSignedInWithA", { userName: session.user.userName })}</div>
        </div>
        {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
        <Field label={tr("p.ChangePassword.temporaryPassword")}><PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus autoComplete="current-password" /></Field>
        <Field label={tr("p.ChangePassword.newPassword")} hint={tr("p.ChangePassword.atLeast8CharactersMixing")}><PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
        <Field label={tr("p.ChangePassword.newPasswordAgain")}><PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></Field>
        <Btn variant="primary" type="submit" disabled={busy || !current || next.length < 8 || !again} className="w-full">{busy ? tr("p.ChangePassword.saving") : tr("p.ChangePassword.savePasswordAndContinue")}</Btn>
        <button type="button" onClick={onSignOut} className="block w-full text-center text-[12px] text-[#6B6B6B] hover:text-accent underline">{tr("p.ChangePassword.signOut")}</button>
      </form>
    </div>
  );
};
