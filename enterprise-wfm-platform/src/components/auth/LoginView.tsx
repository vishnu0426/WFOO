/**
 * Sign-in screen. The gateway issues a JWT; what each person can do follows their role's permissions.
 * The organisation comes from the link or address when it can (?org=ACME, /org/acme), else the one used last on this device, else the only one there is;
 * failing that they type the code, or find it from their work email.
 */
import { t, useT } from '../../i18n';
import { MfaCodeStep, type SecondStep } from './MfaPanels';
import { applyTheme, NO_THEME, useAppTheme } from '../../services/themeApply';
import React, { useEffect, useState } from 'react';
import { LogIn } from 'lucide-react';
import { api, ApiError, storeSession, Session } from '../../services/api';
import { orgFromAddress, type OrgSource } from '../../services/orgAddress';
import { PasswordInput } from '../common/PasswordInput';
import { ForgotPassword, type ResetChannel } from './ForgotPassword';

import { t as tr } from '../../i18n';
import { BrandLogo, BrandMark } from '../layout/BrandLogo';
const ORG_KEY = 'wfm_tenant';                                // the organisation signed in to last on this device
const FROM_SUBDOMAIN = (import.meta as any).env?.VITE_ORG_FROM_SUBDOMAIN === 'true';
type Org = { code: string; name: string };
type Known = Org & { source: OrgSource | 'only' | 'email' | 'typed' };
type Options = { singleOrganisation: Org | null; discovery: boolean };
const NOT_FOUND = "We couldn't find that organisation. Check the code on your welcome message, or ask your manager.";

export const LoginView: React.FC<{ onLogin: (session: Session) => void }> = ({ onLogin }) => {
  const [known, setKnown] = useState<Known | null>(null);
  const [resolving, setResolving] = useState(true);
  const [opts, setOpts] = useState<Options | null>(null);
  const [tenant, setTenant] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SecondStep | null>(null);           // set once the password is right and a second step is still needed
  const [lockedUntil, setLockedUntil] = useState(0);                    // too many wrong passwords: when signing in is possible again
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!lockedUntil) return; const t = setInterval(() => { setNow(Date.now()); if (Date.now() >= lockedUntil) { setLockedUntil(0); setError(''); } }, 1000); return () => clearInterval(t); }, [lockedUntil]);
  const lockLeft = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - now) / 1000)) : 0;
  const [finder, setFinder] = useState(false);
  const [email, setEmail] = useState('');
  const [choices, setChoices] = useState<Org[] | null>(null);
  const [needCode, setNeedCode] = useState(false);          // the code box shows only when the organisation could not be worked out
  const [codeError, setCodeError] = useState('');
  // single sign-on: offered when the organisation has switched it on; a failed attempt comes back with the reason
  const [sso, setSso] = useState<{ enabled: boolean; name: string | null; passwordLogin: boolean } | null>(null);
  const theme = useAppTheme();
  useT();                                  // draw again when the language changes
  // the organisation's colours, font, logo and product name, before anyone has signed in; an unknown organisation shows the default look
  useEffect(() => {
    if (resolving) return;
    if (!known) { applyTheme(NO_THEME, false); return; }
    let live = true;
    api<Parameters<typeof applyTheme>[0]>(`/auth/org/${encodeURIComponent(known.code)}/theme`)
      .then((t) => { if (live) applyTheme(t); }).catch(() => {});
    return () => { live = false; };
  }, [known?.code, resolving]);
  useEffect(() => {
    const e = sessionStorage.getItem('wfm_sso_error');
    if (e) { setError(e); sessionStorage.removeItem('wfm_sso_error'); }
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      // read the address before anything is waited for: by the time the answer arrives the app may have rewritten it
      const where = orgFromAddress(location, localStorage.getItem(ORG_KEY), { subdomain: FROM_SUBDOMAIN });
      const o = await api<Options>('/auth/login-options').catch(() => null);
      if (!live) return;
      setOpts(o);
      let found: Known | null = null;
      if (where) {
        try { const r = await api<Org>(`/auth/org/${encodeURIComponent(where.code)}`); found = { ...r, source: where.source }; }
        catch (e) {
          if (e instanceof ApiError && e.status === 404) {
            if (where.source === 'remembered') localStorage.removeItem(ORG_KEY);
            else if (where.source === 'link' || where.source === 'path') setError(tr("a.LoginView.thisSignInLinkNames", { code: where.code }));
          }
        }
      }
      if (!found && o?.singleOrganisation) found = { ...o.singleOrganisation, source: 'only' };
      if (!live) return;
      if (found && found.source !== 'only') localStorage.setItem(ORG_KEY, found.code);     // kept at once: a refresh must not forget it
      setKnown(found); setResolving(false);
    })();
    return () => { live = false; };
  }, []);

  const orgCode = known?.code ?? tenant.trim();
  useEffect(() => {
    if (resolving) return;
    const id = setTimeout(() => { api<{ enabled: boolean; name: string | null; passwordLogin: boolean }>(`/auth/sso/${encodeURIComponent(orgCode || '_')}/info`).then(setSso).catch(() => setSso(null)); }, 300);
    return () => clearTimeout(id);
  }, [orgCode, resolving]);

  // "Forgot your password?" is offered when the organisation has turned reset by email or SMS on
  const [reset, setReset] = useState<ResetChannel[]>([]);
  const [forgot, setForgot] = useState(false);
  useEffect(() => {
    if (resolving || !orgCode) { setReset([]); return undefined; }
    let live = true;
    const id = setTimeout(() => { api<{ channels: ResetChannel[] }>('/auth/password-reset/options', { method: 'POST', body: { tenant: orgCode } }).then((r) => live && setReset(r.channels ?? [])).catch(() => live && setReset([])); }, 300);
    return () => { live = false; clearTimeout(id); };
  }, [orgCode, resolving]);

  const change = () => { localStorage.removeItem(ORG_KEY); setNeedCode(true); setKnown(null); setTenant(''); setSso(null); setCodeError(''); setError(''); };
  const checkTyped = async () => {
    const c = tenant.trim();
    if (!c) { setCodeError(''); return; }
    try { const r = await api<Org>(`/auth/org/${encodeURIComponent(c)}`); setKnown({ ...r, source: 'typed' }); localStorage.setItem(ORG_KEY, r.code); setCodeError(''); }
    catch { setCodeError(NOT_FOUND); }
  };
  const pick = (o: Org) => { localStorage.setItem(ORG_KEY, o.code); setKnown({ ...o, source: 'email' }); setChoices(null); setFinder(false); if (!username) setUsername(email.trim()); };
  const find = async () => {
    setBusy(true); setError(''); setChoices(null);
    try {
      const r = await api<{ organisations: Org[] }>('/auth/discover', { method: 'POST', body: { identifier: email.trim() } });
      if (r.organisations.length === 1) pick(r.organisations[0]); else setChoices(r.organisations);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  /** Signed in (after the password, or after the code too): keep the session and go in. */
  const finish = (r: { token: string } & Session) => {
    const { token, ...session } = r;
    storeSession(token, session);
    localStorage.setItem(ORG_KEY, session.tenant.code);
    onLogin(session);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      // The administrator screen does not ask for an organisation code (that is for the employee portal): it finds the organisation from the username, and only asks which one when the
      // same name exists in more than one, or falls back to the code field when finding it by name is switched off.
      let code = orgCode;
      if (!code) {
        try {
          const d = await api<{ organisations: Org[] }>('/auth/discover', { method: 'POST', body: { identifier: username.trim() } });
          if (d.organisations.length === 1) code = d.organisations[0].code;
          else if (d.organisations.length > 1) { setChoices(d.organisations); setFinder(true); setError(tr("a.LoginView.chooseYourOrganisationThenSign")); setBusy(false); return; }
        } catch { /* finding by name is off or limited: try without it, the server says if a code is needed */ }
      }
      const r = await api<({ token: string } & Session) | ({ mfaRequired: true } & SecondStep)>('/auth/login', { method: 'POST', body: { username, password, tenant: code || undefined, mfaCapable: true } });
      if ('mfaRequired' in r) { setStep(r); setPassword(''); return; }
      finish(r);
    } catch (err: any) {
      setError(err.message);
      const wait = err instanceof ApiError ? Number((err.details as any)?.retryAfterSec) : 0;
      if (wait > 0) { setLockedUntil(Date.now() + wait * 1000); setNow(Date.now()); }
      if (err instanceof ApiError && (err.code === 'ORG_REQUIRED' || err.code === 'ORG_UNKNOWN')) { setKnown(null); setError(tr("a.LoginView.weCouldNotTellWhich")); }
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full mt-1 p-2 border border-[#E5E5E0] rounded text-[13px] font-normal';
  if (forgot && reset.length > 0) return <ForgotPassword orgCode={orgCode} orgName={known?.name} channels={reset} initialUsername={username} onCancel={() => setForgot(false)} onDone={(u) => { setUsername(u); setPassword(''); setForgot(false); setError(''); }} />;
  // the code step is a form of its own: inside the sign-in form it would make the browser reload the page instead of signing in
  const Box: React.ElementType = step ? 'div' : 'form';
  return (
    <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
      <Box onSubmit={step ? undefined : submit} className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
        {!theme.logo && !theme.productName ? (
          <div className="space-y-2">
            <h1 className="text-[#171717]"><BrandLogo className="h-10" /></h1>
            <p className="text-[12px] text-[#6B6B6B]">{t('login.subtitle')}</p>
          </div>
        ) : (
        <div className="flex items-center gap-2.5">
          {theme.logo
            ? <img src={theme.logo} alt={`${theme.productName || known?.name || 'Organisation'} logo`} className="h-9 max-w-[140px] object-contain" />
            : <BrandMark className="h-9 shrink-0 text-[#171717]" />}
          <div>
            <h1 className="text-[16px] font-semibold text-[#171717] leading-tight">{theme.productName || tr("a.LoginView.agnowfm")}</h1>
            <p className="text-[12px] text-[#6B6B6B]">{t('login.subtitle')}</p>
          </div>
        </div>
        )}

        {step ? <MfaCodeStep step={step} onDone={finish} onBack={() => setStep(null)} /> : <>
        {resolving ? <div className="text-[12px] text-[#6B6B6B]">{t('common.loading')}</div> : known ? (
          <div className="rounded border border-[#E5E5E0] bg-[#FAFAF8] px-3 py-2">
            <div className="text-[11px] text-[#6B6B6B]">{t('login.signingInTo')}</div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[14px] text-[#171717]">{known.name}</span>
              {<button type="button" onClick={change} className="text-[12px] text-[#6B6B6B] hover:text-[#171717] underline">{t('login.notYourOrg')}</button>}
            </div>
          </div>
        ) : !known && (
          <div className="space-y-2">
            <label className="block text-[12px] font-semibold text-[#171717]">
              {t('login.orgCode')}
              <input value={tenant} onChange={(e) => { setTenant(e.target.value); setCodeError(''); }} onBlur={checkTyped} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void checkTyped(); } }} autoCapitalize="none" autoFocus className={field} />
            </label>
            {codeError && <div className="text-[12px] text-[#BC3F3F]">{codeError}</div>}
            {opts?.discovery && <button type="button" onClick={() => setFinder((v) => !v)} className="text-[12px] text-[#6B6B6B] hover:text-[#171717] underline">{finder ? tr("a.LoginView.hide") : tr("a.LoginView.donTKnowItFind")}</button>}
            {finder && (
              <div className="rounded border border-[#E5E5E0] bg-[#FAFAF8] p-3 space-y-2">
                <label className="block text-[12px] font-semibold text-[#171717]">{tr("a.LoginView.yourWorkEmailOrUsername")}<input value={email} onChange={(e) => { setEmail(e.target.value); setChoices(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (email.trim().length >= 3) void find(); } }} autoCapitalize="none" className={field} />
                </label>
                <button type="button" disabled={busy || email.trim().length < 3} onClick={find} className="w-full px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold disabled:opacity-50">{busy ? tr("a.LoginView.looking") : tr("a.LoginView.findMyOrganisation")}</button>
                {choices && choices.length === 0 && <div className="text-[12px] text-[#525252]">{tr("a.LoginView.weCouldnTFindAn")}</div>}
                {choices && choices.length > 1 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] text-[#525252]">{tr("a.LoginView.youHaveAnAccountIn")}</div>
                    {choices.map((o) => <button key={o.code} type="button" onClick={() => pick(o)} className="w-full text-start rounded border border-[#E5E5E0] bg-white px-3 py-2 text-[13px] hover:bg-[#FAFAF8]">{o.name}</button>)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <label className="block text-[12px] font-semibold text-[#171717]">
          {t('login.username')}
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!!known} autoComplete="username" className={field} />
        </label>
        <label className="block text-[12px] font-semibold text-[#171717]">
          {t('login.password')}
          <PasswordInput wrapperClassName="mt-1" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={field.replace('mt-1', '')} />
        </label>

        {reset.length > 0 && orgCode && <button type="button" onClick={() => setForgot(true)} className="-mt-2 text-[12px] text-[#6B6B6B] hover:text-[#171717] underline">{t('login.forgot')}</button>}

        {sso?.enabled && (
          <a href={`/api/v1/auth/sso/${encodeURIComponent(orgCode || '_')}/start`} className="w-full px-4 py-2 rounded border border-brand text-[#171717] hover:bg-[#FAFAF8] text-[13px] font-semibold flex items-center justify-center gap-2">
            <LogIn className="w-4 h-4" />{tr("a.LoginView.signInWith")}{' '}{sso.name || tr("a.LoginView.singleSignOn")}
          </a>
        )}
        {sso?.enabled && !sso.passwordLogin && <p className="text-[11px] text-[#6B6B6B]">{tr("a.LoginView.yourOrganisationUsesSingleSign")}</p>}

        {error && <div className="text-[12px] text-[#BC3F3F] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2" role="alert">{lockLeft > 0 ? t('login.locked', { time: `${Math.floor(lockLeft / 60)}:${String(lockLeft % 60).padStart(2, '0')}` }) : error}</div>}

        <button disabled={busy || resolving || lockLeft > 0 || !username || !password || (!known && !!opts && !tenant.trim())} className="w-full px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
          <LogIn className="w-4 h-4" />
          {busy ? t('login.signingIn') : t('login.signIn')}
        </button>
        </>}
      </Box>
    </div>
  );
};
