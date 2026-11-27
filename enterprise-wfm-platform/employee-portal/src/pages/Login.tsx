/**
 * Sign-in: same /auth/login endpoint as the admin app and the mobile app. Rejects an account with no self-service access.
 * Nobody should have to know an "organisation code": it comes from the link they were sent (?org=), the address (/org/acme, or acme.example.com when that
 * is switched on), the organisation used last on this device, or, when there is only one organisation, nowhere at all. Failing that, they type it, or find
 * it from their work email.
 */
import React, { useEffect, useState } from 'react';
import { api, ApiError, Session, storeSession } from '../api';
import { Banner, Btn, Field, Input, PasswordInput } from '../ui';
import { ForgotPassword } from './ForgotPassword';
import { LanguagePicker } from '../LanguagePicker';
import { infoUrl, loginMode, startUrl, type SsoInfo } from '../sso';
import { orgFromAddress, type OrgSource } from '../orgAddress';
import { applyTheme, NO_THEME, useAppTheme } from '../themeApply';

import { t as tr } from '../i18n';
const ORG_KEY = 'wfm_org';                                   // the organisation signed in to last on this device
const FROM_SUBDOMAIN = (import.meta as any).env?.VITE_ORG_FROM_SUBDOMAIN === 'true';
type Org = { code: string; name: string };
type Known = Org & { source: OrgSource | 'only' | 'email' | 'typed' };
type Options = { singleOrganisation: Org | null; discovery: boolean };
const NOT_FOUND = "We couldn't find that organisation. Check the code on your welcome message, or ask your manager.";

export const Login: React.FC<{ onLogin: (s: Session) => void; initialError?: string }> = ({ onLogin, initialError }) => {
  const [known, setKnown] = useState<Known | null>(null);      // the organisation we are signing in to, once we are sure it exists
  const [resolving, setResolving] = useState(true);
  const [opts, setOpts] = useState<Options | null>(null);
  const [tenant, setTenant] = useState('');                    // a code typed by hand
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError ?? '');
  const [done, setDone] = useState('');
  const [sso, setSso] = useState<SsoInfo | null>(null);
  const [adminForm, setAdminForm] = useState(false);
  const [finder, setFinder] = useState(false);                 // "find my organisation by email" is open
  const [email, setEmail] = useState('');
  const [choices, setChoices] = useState<Org[] | null>(null);
  const [codeError, setCodeError] = useState('');

  // work out the organisation before showing the form: from the link or address, else the last one used here, else the only one there is
  useEffect(() => {
    let live = true;
    (async () => {
      const o = await api<Options>('/auth/login-options').catch(() => null);
      if (!live) return;
      setOpts(o);
      const where = orgFromAddress(location, localStorage.getItem(ORG_KEY), { subdomain: FROM_SUBDOMAIN });
      let found: Known | null = null;
      if (where) {
        try { const r = await api<Org>(`/auth/org/${encodeURIComponent(where.code)}`); found = { ...r, source: where.source }; }
        catch (e) {
          if (e instanceof ApiError && e.status === 404) {
            if (where.source === 'remembered') localStorage.removeItem(ORG_KEY);
            else if (where.source === 'link' || where.source === 'path') setError(tr("p.Login.thisSignInLinkNames", { code: where.code }));
          }
        }
      }
      if (!found && o?.singleOrganisation) found = { ...o.singleOrganisation, source: 'only' };
      if (!live) return;
      setKnown(found); setResolving(false);
    })();
    return () => { live = false; };
  }, []);

  const theme = useAppTheme();
  // the organisation's look, before anyone has signed in; an unknown organisation shows the default
  useEffect(() => {
    if (resolving) return;
    if (!known) { applyTheme(NO_THEME, false); return; }
    let live = true;
    api<Parameters<typeof applyTheme>[0]>(`/auth/org/${encodeURIComponent(known.code)}/theme`).then((t) => { if (live) applyTheme(t); }).catch(() => {});
    return () => { live = false; };
  }, [known?.code, resolving]);
  const orgCode = known?.code ?? tenant.trim();
  // does this organisation use single sign-on? Asked again when the organisation changes; no answer means the password form, never a dead end
  useEffect(() => {
    if (resolving) return;
    let live = true;
    const h = setTimeout(() => { api<SsoInfo>(infoUrl(orgCode)).then((i) => live && setSso(i)).catch(() => live && setSso(null)); }, 350);
    return () => { live = false; clearTimeout(h); };
  }, [orgCode, resolving]);
  const mode = loginMode(sso);
  const showForm = mode === 'password' || mode === 'both' || adminForm;
  const [forgot, setForgot] = useState(false);

  const change = () => { localStorage.removeItem(ORG_KEY); setKnown(null); setTenant(''); setSso(null); setCodeError(''); setError(''); };
  /** A typed code is checked when they leave the box, so a typing slip is caught before the password. */
  const checkTyped = async () => {
    const c = tenant.trim();
    if (!c) { setCodeError(''); return; }
    try { const r = await api<Org>(`/auth/org/${encodeURIComponent(c)}`); setKnown({ ...r, source: 'typed' }); setCodeError(''); }
    catch (e) { setCodeError(e instanceof ApiError && e.status === 404 ? NOT_FOUND : e instanceof ApiError ? e.message : NOT_FOUND); }
  };
  const find = async () => {
    setBusy(true); setError(''); setChoices(null);
    try {
      const r = await api<{ organisations: Org[] }>('/auth/discover', { method: 'POST', body: { identifier: email.trim() } });
      if (r.organisations.length === 1) pick(r.organisations[0]); else setChoices(r.organisations);
    } catch (e) { setError(e instanceof ApiError ? e.message : tr("p.Login.couldNotLookThatUp")); } finally { setBusy(false); }
  };
  const pick = (o: Org) => { setKnown({ ...o, source: 'email' }); setChoices(null); setFinder(false); if (!username) setUsername(email.trim()); };

  type Done = { token: string; user: Session['user']; tenant: Session['tenant']; permissions: string[]; mustChangePassword?: boolean };
  const [mfa, setMfa] = useState<string | null>(null);          // set once the password is right and a code is asked for
  const [code, setCode] = useState('');
  const finish = (r: Done) => {
    if (!r.permissions.includes('self:use')) throw new ApiError('This account cannot use the employee portal. Ask your administrator to set one up for you.', 403);
    const session: Session = { user: r.user, tenant: r.tenant, permissions: r.permissions, mustChangePassword: !!r.mustChangePassword };
    localStorage.setItem(ORG_KEY, r.tenant.code);        // next time on this device, no code to type
    storeSession(r.token, session);
    onLogin(session);
  };
  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { finish(await api<Done>('/auth/login/mfa', { method: 'POST', body: { mfaToken: mfa, code: code.trim() } })); }
    catch (x: any) { setError(x instanceof ApiError && x.code === 'UNAUTHENTICATED' ? tr("p.Login.thisStepTimedOutGo") : x instanceof ApiError ? x.message : tr("p.Login.signInFailed")); setCode(''); } finally { setBusy(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      // mfaCapable: this app can ask for the second step, so an account with two-step sign-in is answered with a request for the code instead of being refused
      const r = await api<Done | { mfaRequired: true; mfaToken: string }>('/auth/login', { method: 'POST', body: { tenant: orgCode || undefined, username: username.trim(), password, mfaCapable: true } });
      if ('mfaRequired' in r) { setMfa(r.mfaToken); setPassword(''); return; }
      finish(r);
    } catch (e: any) {
      setError(e instanceof ApiError ? e.message : tr("p.Login.signInFailed"));
      if (e instanceof ApiError && (e.code === 'ORG_REQUIRED' || e.code === 'ORG_UNKNOWN')) { setKnown(null); setFinder(!!opts?.discovery); }
    } finally { setBusy(false); }
  };

  if (mfa) return (
    <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
      <form onSubmit={submitCode} className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4" data-testid="mfa-step">
        <div><h2 className="text-[15px] font-semibold text-[#171717]">{tr("p.Login.enterYourCode")}</h2>
          <p className="text-[12px] text-[#6B6B6B] mt-0.5">{tr("p.Login.openYourAuthenticatorAppAnd")}</p></div>
        <label className="block text-[12px] font-semibold text-[#171717]">{tr("p.Login.code")}<input value={code} onChange={(e) => setCode(e.target.value)} autoFocus inputMode="text" autoComplete="one-time-code" maxLength={24} aria-label={tr("p.Login.code")} className="mt-1 w-full rounded border border-[#E5E5E0] px-3 py-2 font-mono tracking-widest text-[14px]" />
        </label>
        {error && <div className="text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2" role="alert">{error}</div>}
        <button disabled={busy || code.trim().length < 6} className="w-full rounded bg-brand text-white py-2 text-[13px] font-semibold disabled:opacity-50">{busy ? tr("p.Login.checking") : tr("p.Login.signIn")}</button>
        <button type="button" onClick={() => { setMfa(null); setCode(''); setError(''); }} className="block w-full text-center text-[12px] text-[#6B6B6B] underline">{tr("p.Login.back")}</button>
      </form>
    </div>);

  return (
    <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
        <div className="flex items-center gap-2 mb-2">
          {theme.logo
            ? <img src={theme.logo} alt={`${theme.productName || known?.name || 'Organisation'} logo`} className="h-8 max-w-[130px] object-contain" />
            : <div className="w-8 h-8 rounded-md bg-brand text-white flex items-center justify-center text-[12px] font-bold">W</div>}
          <div>
            <div className="font-semibold text-[15px] text-[#171717]">{theme.productName || tr("p.Login.agnowfm")}</div>
            <div className="text-[11px] text-[#6B6B6B]">{tr("p.Login.yourScheduleTimeOffSwaps")}</div>
          </div>
        </div>
        {done && !error && <Banner kind="ok" onClose={() => setDone('')}>{done}</Banner>}
        {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
        {mode === 'blocked' && <Banner kind="err">{tr("p.Login.yourOrganisationSignsInWith")}</Banner>}

        {resolving ? <div className="text-[12px] text-[#6B6B6B]">{tr("p.Login.loading")}</div> : known && known.source !== 'only' ? (
          <div className="rounded-md border border-[#E5E5E0] bg-[#FAFAF8] px-3 py-2">
            <div className="text-[11px] text-[#6B6B6B]">{tr("p.Login.signingInTo")}</div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[14px] text-[#171717]">{known.name}</span>
              <button type="button" onClick={change} className="text-[12px] text-[#6B6B6B] hover:text-accent underline">{tr("p.Login.notYourOrganisation")}</button>
            </div>
          </div>
        ) : !known && (
          <div className="space-y-2">
            <Field label={tr("p.Login.organisationCode")} hint={tr("p.Login.itIsOnYourWelcome")}>
              <Input value={tenant} onChange={(e) => { setTenant(e.target.value); setCodeError(''); }} onBlur={checkTyped} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void checkTyped(); } }} autoCapitalize="none" autoFocus />
            </Field>
            {codeError && <div className="text-[12px] text-[#BC3F3F]">{codeError}</div>}
            {opts?.discovery ? (
              <button type="button" onClick={() => setFinder((v) => !v)} className="text-[12px] text-[#6B6B6B] hover:text-accent underline">{finder ? tr("p.Login.hide") : tr("p.Login.donTKnowItFind")}</button>
            ) : <div className="text-[12px] text-[#6B6B6B]">{tr("p.Login.donTHaveItAsk")}</div>}
            {finder && (
              <div className="rounded-md border border-[#E5E5E0] bg-[#FAFAF8] p-3 space-y-2">
                <Field label={tr("p.Login.yourWorkEmailOrUsername")}><Input value={email} onChange={(e) => { setEmail(e.target.value); setChoices(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (email.trim().length >= 3) void find(); } }} autoCapitalize="none" /></Field>
                <Btn type="button" disabled={busy || email.trim().length < 3} onClick={find} className="w-full justify-center">{busy ? tr("p.Login.looking") : tr("p.Login.findMyOrganisation")}</Btn>
                {choices && choices.length === 0 && <div className="text-[12px] text-[#525252]">{tr("p.Login.weCouldnTFindAn")}</div>}
                {choices && choices.length > 1 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] text-[#525252]">{tr("p.Login.youHaveAnAccountIn")}</div>
                    {choices.map((o) => <button key={o.code} type="button" onClick={() => pick(o)} className="w-full text-start rounded-md border border-[#E5E5E0] bg-white px-3 py-2 text-[13px] hover:bg-[#F5F5F0]">{o.name}</button>)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {(mode === 'both' || mode === 'sso-only') && (
          <>
            <a href={startUrl(orgCode, sso)} className="block w-full text-center rounded-md bg-accent text-white text-[13px] font-medium py-2 hover:opacity-90">{tr("p.Login.signInWith")}{' '}{sso?.name || tr("p.Login.singleSignOn")}</a>
            {mode === 'both' && <div className="text-center text-[11px] text-[#6B6B6B]">{tr("p.Login.orSignInWithA")}</div>}
          </>
        )}
        {showForm && (
          <>
          <Field label={tr("p.Login.username")} hint={known ? tr("p.Login.yourUsernameOrYourWork") : undefined}><Input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="username" autoFocus={!!known} /></Field>
          <Field label={tr("p.Login.password")}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
          <Btn variant="primary" type="submit" disabled={busy || resolving || !username.trim() || !password || (!known && !!opts && !tenant.trim())} className="w-full">{busy ? tr("p.Login.signingIn") : tr("p.Login.signIn")}</Btn>
          </>
        )}
        {mode === 'sso-only' && !adminForm && <button type="button" onClick={() => setAdminForm(true)} className="block w-full text-center text-[12px] text-[#6B6B6B] hover:text-accent underline">{tr("p.Login.administratorSignIn")}</button>}
        {mode === 'blocked' && !adminForm && <button type="button" onClick={() => setAdminForm(true)} className="block w-full text-center text-[12px] text-[#6B6B6B] hover:text-accent underline">{tr("p.Login.administratorSignIn")}</button>}
        {showForm && <button type="button" onClick={() => setForgot(true)} className="block w-full text-center text-[12px] text-[#6B6B6B] hover:text-accent underline">{tr("p.Login.forgotYourPassword")}</button>}
      <LanguagePicker />
      </form>
      {forgot && <ForgotPassword org={orgCode} username={username} onClose={() => setForgot(false)} onDone={(u) => { setForgot(false); setUsername(u); setPassword(''); setError(''); setDone(tr("p.Login.yourPasswordIsChangedSign")); }} />}
    </div>
  );
};
