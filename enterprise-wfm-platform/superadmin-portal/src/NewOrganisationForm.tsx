/**
 * New organisation: one page, no wizard. Sections on the left, a live summary on the right,
 * and a sticky action bar. Required fields are marked and checked together on submit.
 */
import { ZoneSelect } from './ZoneSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MODULE_LABELS, type CountryTemplate, type Plan } from './PlansSettings';

import { t as tr } from './i18n';
import { loc } from './i18n/locale';
interface Props {
  existingCodes: string[];
  currencies: string[];
  plans: Plan[];
  templates: CountryTemplate[];
  packs: { code: string; name: string; region: string }[];
  onSubmit: (payload: Record<string, any>) => Promise<any>;
  onCancel: () => void;
  onDone: () => void;
}

const COUNTRIES = ['India', 'United States', 'United Kingdom', 'Canada', 'Australia', 'Singapore', 'United Arab Emirates', 'Germany', 'France', 'Netherlands', 'Ireland', 'Spain', 'Italy', 'Philippines', 'Malaysia', 'South Africa', 'Saudi Arabia', 'Japan', 'Brazil', 'Mexico', 'New Zealand', 'Other'];
const INDUSTRIES = ['Contact centre / BPO', 'Banking and financial services', 'Insurance', 'Healthcare', 'Telecom', 'Retail and e-commerce', 'Travel and hospitality', 'Technology and software', 'Utilities', 'Government', 'Education', 'Other'];
const SIZES = ['1 to 200', '201 to 1,000', '1,001 to 5,000', '5,001 to 20,000', 'More than 20,000'];
const LOCALES: [string, string][] = [['en', 'English'], ['en-GB', 'English (UK)'], ['en-IN', 'English (India)'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German']];

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
const inputCls = 'w-full h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]';

const blank = () => ({
  name: '', legalName: '', code: '', country: '', industry: '', companySize: '', registrationId: '', website: '',
  contactName: '', contactEmail: '', contactPhone: '', billingContactName: '', billingContactEmail: '', securityContactName: '', securityContactEmail: '',
  addr1: '', addr2: '', city: '', state: '', postalCode: '',
  billingSame: true, bAddr1: '', bAddr2: '', bCity: '', bState: '', bPostalCode: '',
  timezone: 'UTC', currency: 'USD', locale: 'en', mainSiteName: '',
  payWeekStart: '0', weekend: [5, 6] as number[], addHolidays: true, compliancePack: '',
  planTier: '', maxEmployees: '', term: '12', startDate: iso(new Date()), endDate: '', isTrial: false,
  customise: false, maxUsers: '', maxSites: '', maxWorkspaces: '', modules: [] as string[], customReason: '',
  adminName: '', adminEmail: '',
  accountOwner: '', contractRef: '', internalNotes: '', termsAccepted: false,
});
type Form = ReturnType<typeof blank>;

const Section: React.FC<{ id: string; title: string; hint?: string; children: React.ReactNode }> = ({ id, title, hint, children }) => (
  <section id={id} className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs scroll-mt-4">
    <div className="px-5 py-3.5 border-b border-[#E5E5E0]">
      <h2 className="text-[14px] font-semibold text-[#171717]">{title}</h2>
      {hint && <p className="text-[12px] text-[#737373] mt-0.5">{hint}</p>}
    </div>
    <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-4">{children}</div>
  </section>
);

const Field: React.FC<{ label: string; required?: boolean; error?: string; hint?: string; wide?: boolean; htmlFor: string; children: React.ReactNode }> = ({ label, required, error, hint, wide, htmlFor, children }) => (
  <div className={wide ? 'md:col-span-2' : ''}>
    <label htmlFor={htmlFor} className="block text-[12px] font-semibold text-[#171717] mb-1">
      {label}{required && <span className="text-[#BC3F3F]"> *</span>}
    </label>
    {children}
    {error ? <p role="alert" className="text-[11px] text-[#BC3F3F] mt-1">{error}</p> : hint ? <p className="text-[11px] text-[#737373] mt-1">{hint}</p> : null}
  </div>
);

export const NewOrganisationForm: React.FC<Props> = ({ existingCodes, currencies, plans, templates, packs, onSubmit, onCancel, onDone }) => {
  const [f, setF] = useState<Form>(blank);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [result, setResult] = useState<any | null>(null);
  const [copied, setCopied] = useState(false);
  const codeTouched = useRef(false);
  const touched = useRef(new Set<string>());      // regional fields the person set by hand: a later country change leaves them alone

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const setRegional = <K extends keyof Form>(k: K, v: Form[K]) => { touched.current.add(k as string); set(k, v); };
  const pickCountry = (country: string) => {
    const t = templates.find((x) => x.name === country);
    setF((p) => ({
      ...p, country,
      ...(t && !touched.current.has('timezone') ? { timezone: t.timezone } : {}),
      ...(t && !touched.current.has('currency') ? { currency: t.currency } : {}),
      ...(t && !touched.current.has('locale') ? { locale: t.locale } : {}),
      ...(t && !touched.current.has('payWeekStart') ? { payWeekStart: String(t.payWeekStart) } : {}),
      ...(t && !touched.current.has('weekend') ? { weekend: t.weekendDays } : {}),
      ...(!touched.current.has('compliancePack') ? { compliancePack: t?.compliancePack ?? '' } : {}),
      addHolidays: !!t && t.addHolidays,
    }));
  };
  const info = templates.find((x) => x.name === f.country);
  const countryOptions = useMemo(() => [...new Set([...COUNTRIES.filter((c) => c !== 'Other'), ...templates.map((t) => t.name)])].sort((a, b) => a.localeCompare(b)).concat('Other'), [templates]);

  // the plan and its terms
  const plan = plans.find((x) => x.code === f.planTier);
  useEffect(() => {
    if (!f.planTier && plans.length) setF((p) => ({ ...p, planTier: (plans.find((x) => x.code === 'ENTERPRISE') ?? plans[0]).code }));
  }, [plans]);
  const showLimits = !!plan && (plan.isCustom || f.customise);
  const limit = (k: 'maxUsers' | 'maxSites' | 'maxWorkspaces') => (showLimits && f[k] !== '' ? Number(f[k]) : plan ? plan[k] : 0);
  const addMonthsIso = (from: string, months: number) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };
  const licenceEnd = !plan ? '' : f.isTrial ? new Date(new Date(`${f.startDate}T00:00:00Z`).getTime() + plan.trialDays * 86400000).toISOString().slice(0, 10) : f.term === 'custom' ? f.endDate : addMonthsIso(f.startDate, Number(f.term));
  const text = (k: keyof Form) => ({
    value: f[k] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(k, e.target.value as any),
  });

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    const req = (k: keyof Form, label: string) => { if (!String(f[k]).trim()) e[k] = `${label} is required`; };
    req('name', 'Organisation name'); req('legalName', 'Legal name'); req('country', 'Country');
    req('contactName', 'Primary contact name'); req('adminName', 'Administrator name');
    if (!f.code.trim()) e.code = 'Code is required';
    else if (!/^[A-Za-z0-9._-]+$/.test(f.code)) e.code = 'Use letters, numbers, dot, dash or underscore';
    else if (existingCodes.some((c) => c.toUpperCase() === f.code.trim().toUpperCase())) e.code = 'This code is already in use';
    if (!emailOk(f.contactEmail)) e.contactEmail = 'Enter a valid email address';
    if (!emailOk(f.adminEmail)) e.adminEmail = 'Enter a valid email address';
    if (f.billingContactEmail && !emailOk(f.billingContactEmail)) e.billingContactEmail = 'Enter a valid email address';
    if (f.securityContactEmail && !emailOk(f.securityContactEmail)) e.securityContactEmail = 'Enter a valid email address';
    if (!plan) e.planTier = 'Choose a plan';
    if (showLimits) {
      const seats = Number(f.maxEmployees);
      if (!Number.isInteger(seats) || seats < 1) e.maxEmployees = 'Enter the number of employee seats';
      const pos = (k: 'maxUsers' | 'maxSites' | 'maxWorkspaces', label: string) => { const n = Number(f[k]); if (!Number.isInteger(n) || n < 1) e[k] = `${label} must be a whole number of at least 1`; };
      pos('maxUsers', 'User accounts'); pos('maxSites', 'Sites'); pos('maxWorkspaces', 'Workspaces');
      if (f.modules.length === 0) e.modules = 'Enable at least one module';
      if (!plan?.isCustom && f.customReason.trim().length < 5) e.customReason = 'Say why this customer differs from the plan';
    }
    if (!f.isTrial && f.term === 'custom' && !f.endDate) e.endDate = 'End date is required';
    if (licenceEnd && licenceEnd <= f.startDate) e.endDate = 'The licence must end after it starts';
    return e;
  }, [f, existingCodes, plan, showLimits, licenceEnd]);

  const labels: Record<string, string> = { name: 'Organisation name', legalName: 'Legal name', code: 'Code', country: 'Country', contactName: 'Primary contact', contactEmail: 'Primary contact email', adminName: 'Administrator name', adminEmail: 'Administrator email', endDate: 'Licence end date', planTier: 'Plan', customReason: 'Reason for custom terms', maxUsers: 'User accounts', maxSites: 'Sites', maxWorkspaces: 'Workspaces', maxEmployees: 'Employee seats', modules: 'Modules' };
  const missing = Object.keys(errors).map((k) => labels[k] || k);
  const err = (k: string) => (submitted ? errors[k] : undefined);

  const pickPlan = (code: string) => {
    const next = plans.find((x) => x.code === code);
    setF((prev) => {
      return { ...prev, planTier: code, customise: false, maxEmployees: '', maxUsers: '', maxSites: '', maxWorkspaces: '', modules: [], customReason: '' };
    });
  };
  const startCustomise = () => plan && setF((prev) => ({ ...prev, customise: true, maxEmployees: String(plan.seatsMax), maxUsers: String(plan.maxUsers), maxSites: String(plan.maxSites), maxWorkspaces: String(plan.maxWorkspaces), modules: plan.modules }));
  const stopCustomise = () => setF((prev) => ({ ...prev, customise: false, maxEmployees: '', maxUsers: '', maxSites: '', maxWorkspaces: '', modules: [], customReason: '' }));

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSubmitted(true);
    setServerError('');
    const firstBad = Object.keys(errors)[0];
    if (firstBad) {
      document.getElementById(`f-${firstBad}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (document.getElementById(`f-${firstBad}`) as HTMLElement | null)?.focus?.();
      return;
    }
    const registered = { line1: f.addr1, line2: f.addr2, city: f.city, state: f.state, postalCode: f.postalCode, country: f.country };
    const billing = f.billingSame ? registered : { line1: f.bAddr1, line2: f.bAddr2, city: f.bCity, state: f.bState, postalCode: f.bPostalCode, country: f.country };
    setBusy(true);
    try {
      const res = await onSubmit({
        name: f.name.trim(), code: f.code.trim().toUpperCase(), legalName: f.legalName.trim(),
        timezone: f.timezone, currency: f.currency, locale: f.locale,
        ...(f.mainSiteName.trim() ? { mainSiteName: f.mainSiteName.trim() } : {}),
        payWeekStart: Number(f.payWeekStart), weekendDays: f.weekend, ...(f.compliancePack ? { compliancePack: f.compliancePack } : {}), ...(f.addHolidays && info ? { holidayCountry: info.code } : {}),
        country: f.country, industry: f.industry, companySize: f.companySize, registrationId: f.registrationId.trim(), website: f.website.trim(),
        contactName: f.contactName.trim(), contactEmail: f.contactEmail.trim(), contactPhone: f.contactPhone.trim(),
        billingContactName: f.billingContactName.trim(), billingContactEmail: f.billingContactEmail.trim(),
        securityContactName: f.securityContactName.trim(), securityContactEmail: f.securityContactEmail.trim(),
        registeredAddress: registered, billingAddress: billing, billingSameAsRegistered: f.billingSame,
        contractRef: f.contractRef.trim(), accountOwner: f.accountOwner.trim(), internalNotes: f.internalNotes.trim(),
        termsAcceptedAt: f.termsAccepted ? new Date().toISOString() : null, isTrial: f.isTrial,
        adminName: f.adminName.trim(), adminEmail: f.adminEmail.trim(),
        planTier: f.planTier, startDate: f.startDate,
        ...(f.isTrial ? {} : f.term === 'custom' ? { endDate: f.endDate } : { termMonths: Number(f.term) }),
        ...(showLimits ? { maxEmployees: Number(f.maxEmployees), maxUsers: Number(f.maxUsers), maxSites: Number(f.maxSites), maxWorkspaces: Number(f.maxWorkspaces), modules: f.modules, customReason: f.customReason.trim() } : {}),
      });
      setResult(res);
    } catch (e: any) {
      setServerError(e.message || 'The organisation could not be created');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- created
  if (result) {
    return (
      <div className="max-w-2xl bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">{tr("s.NewOrganisationForm.organisationCreated")}</h2>
          <p className="text-[13px] text-[#737373] mt-1">{result.organization?.name} ({result.organization?.code}{tr("s.NewOrganisationForm.isReadyWithItsDefault")}{result.holidaysAdded ? tr("s.NewOrganisationForm.publicHolidaysWereAddedTo", { holidaysAdded: result.holidaysAdded }) : ''}</p>
        </div>
        {result.admin && (
          <div className="border border-[#E5E5E0] rounded p-4 bg-[#FAFAF8] space-y-2 text-[13px]">
            <div className="font-semibold text-[#171717]">{tr("s.NewOrganisationForm.firstAdministrator")}</div>
            <div>{tr("s.NewOrganisationForm.name")}{' '}<span className="text-[#171717]">{result.admin.displayName}</span></div>
            <div>{tr("s.NewOrganisationForm.signIn")}{' '}<span className="text-[#171717] select-all">{result.admin.username}</span></div>
            {result.invite ? (
              result.invite.email?.sent ? (
                <p className="text-[#2A7553]">{tr("s.NewOrganisationForm.anEmailWithAOne", { email: result.admin.email })}</p>
              ) : (
                <>
                  <p className="text-[#8F6200]">{result.invite.email ? tr("s.NewOrganisationForm.theInvitationEmailCouldNot", { error: result.invite.email.error }) : tr("s.NewOrganisationForm.noEmailAddressWasGiven")}{' '}{tr("s.NewOrganisationForm.sendThisOneTimeLink")}</p>
                  <input readOnly aria-label={tr("s.NewOrganisationForm.oneTimeSetPasswordLink")} value={result.invite.link} onFocus={(e) => e.currentTarget.select()} className="w-full h-9 px-3 border border-[#D4D4CF] rounded text-[12px] bg-white text-[#171717] font-mono" />
                  <button onClick={() => { navigator.clipboard?.writeText(result.invite.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); }} className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[12px] font-semibold">{copied ? tr("s.NewOrganisationForm.copied") : tr("s.NewOrganisationForm.copyLink")}</button>
                </>
              )
            ) : (
              <p className="text-[12px] text-[#737373]">{tr("s.NewOrganisationForm.thePasswordWasSetBy")}</p>
            )}
          </div>
        )}
        <div className="flex gap-2 pt-2">
          <button onClick={onDone} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] text-white text-[13px] font-semibold">{tr("s.NewOrganisationForm.backToOrganisations")}</button>
          <button onClick={() => { setResult(null); setF(blank()); setSubmitted(false); codeTouched.current = false; }} className="px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold">{tr("s.NewOrganisationForm.createAnother")}</button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- form
  
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-6 items-start">
      <div className="space-y-5 pb-24">
        {submitted && missing.length > 0 && (
          <div role="alert" className="text-[13px] rounded px-3.5 py-2.5 border bg-[#FCEBEC] text-[#BC3F3F] border-[#C84A4A]/20">
            {missing.length} field{missing.length !== 1 ? 's' : ''}{' '}{tr("s.NewOrganisationForm.needAttention")}{' '}{missing.join(', ')}.
          </div>
        )}
        {serverError && <div role="alert" className="text-[13px] rounded px-3.5 py-2.5 border bg-[#FCEBEC] text-[#BC3F3F] border-[#C84A4A]/20">{serverError}</div>}

        <Section id="s-org" title={tr("s.NewOrganisationForm.organisation")} hint={tr("s.NewOrganisationForm.whoTheCustomerIsThe")}>
          <Field label={tr("s.NewOrganisationForm.organisationName")} required htmlFor="f-name" error={err('name')}>
            <input id="f-name" className={inputCls} placeholder={tr("s.NewOrganisationForm.eGAcmeServices")} value={f.name} onChange={(e) => {
              const name = e.target.value;
              setF((p) => ({ ...p, name, legalName: p.legalName || '', code: codeTouched.current ? p.code : name.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase() }));
            }} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.legalEntityName")} required htmlFor="f-legalName" error={err('legalName')}>
            <input id="f-legalName" className={inputCls} placeholder={tr("s.NewOrganisationForm.eGAcmeServicesPrivate")} {...text('legalName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.organisationCode")} required htmlFor="f-code" error={err('code')} hint={tr("s.NewOrganisationForm.lettersAndNumbersUpTo")}>
            <input id="f-code" className={inputCls} placeholder="ACME" value={f.code} onChange={(e) => { codeTouched.current = true; set('code', e.target.value.toUpperCase()); }} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.country")} required htmlFor="f-country" error={err('country')}>
            <select id="f-country" className={inputCls} value={f.country} onChange={(e) => pickCountry(e.target.value)}>
              <option value="">{tr("s.NewOrganisationForm.selectACountry")}</option>
              {countryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.industry")} htmlFor="f-industry">
            <select id="f-industry" className={inputCls} {...text('industry')}>
              <option value="">{tr("s.NewOrganisationForm.selectAnIndustry")}</option>
              {INDUSTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.companySizeEmployees")} htmlFor="f-companySize">
            <select id="f-companySize" className={inputCls} {...text('companySize')}>
              <option value="">{tr("s.NewOrganisationForm.selectASize")}</option>
              {SIZES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.registrationOrTaxNumber")} htmlFor="f-registrationId">
            <input id="f-registrationId" className={inputCls} {...text('registrationId')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.website")} htmlFor="f-website">
            <input id="f-website" className={inputCls} placeholder="https://" {...text('website')} />
          </Field>
        </Section>

        <Section id="s-contacts" title={tr("s.NewOrganisationForm.contacts")} hint={tr("s.NewOrganisationForm.whoWeSpeakToAbout")}>
          <Field label={tr("s.NewOrganisationForm.primaryContactName")} required htmlFor="f-contactName" error={err('contactName')}>
            <input id="f-contactName" className={inputCls} {...text('contactName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.primaryContactEmail")} required htmlFor="f-contactEmail" error={err('contactEmail')}>
            <input id="f-contactEmail" type="email" className={inputCls} placeholder={tr("s.NewOrganisationForm.nameCompanyCom")} {...text('contactEmail')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.primaryContactPhone")} htmlFor="f-contactPhone">
            <input id="f-contactPhone" className={inputCls} placeholder="+91 98765 43210" {...text('contactPhone')} />
          </Field>
          <div className="hidden md:block" />
          <Field label={tr("s.NewOrganisationForm.billingContactName")} htmlFor="f-billingContactName">
            <input id="f-billingContactName" className={inputCls} {...text('billingContactName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.billingContactEmail")} htmlFor="f-billingContactEmail" error={err('billingContactEmail')}>
            <input id="f-billingContactEmail" type="email" className={inputCls} {...text('billingContactEmail')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.securityContactName")} htmlFor="f-securityContactName" hint={tr("s.NewOrganisationForm.receivesSecurityNotices")}>
            <input id="f-securityContactName" className={inputCls} {...text('securityContactName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.securityContactEmail")} htmlFor="f-securityContactEmail" error={err('securityContactEmail')}>
            <input id="f-securityContactEmail" type="email" className={inputCls} {...text('securityContactEmail')} />
          </Field>
        </Section>

        <Section id="s-address" title={tr("s.NewOrganisationForm.address")}>
          <Field label={tr("s.NewOrganisationForm.registeredAddressLine1")} htmlFor="f-addr1" wide><input id="f-addr1" className={inputCls} {...text('addr1')} /></Field>
          <Field label={tr("s.NewOrganisationForm.line2")} htmlFor="f-addr2" wide><input id="f-addr2" className={inputCls} {...text('addr2')} /></Field>
          <Field label={tr("s.NewOrganisationForm.city")} htmlFor="f-city"><input id="f-city" className={inputCls} {...text('city')} /></Field>
          <Field label={tr("s.NewOrganisationForm.stateOrRegion")} htmlFor="f-state"><input id="f-state" className={inputCls} {...text('state')} /></Field>
          <Field label={tr("s.NewOrganisationForm.postalCode")} htmlFor="f-postalCode"><input id="f-postalCode" className={inputCls} {...text('postalCode')} /></Field>
          <div className="md:col-span-2 flex items-center gap-2">
            <input id="f-billingSame" type="checkbox" checked={f.billingSame} onChange={(e) => set('billingSame', e.target.checked)} />
            <label htmlFor="f-billingSame" className="text-[13px] text-[#171717]">{tr("s.NewOrganisationForm.billingAddressIsTheSame")}</label>
          </div>
          {!f.billingSame && (
            <>
              <Field label={tr("s.NewOrganisationForm.billingAddressLine1")} htmlFor="f-bAddr1" wide><input id="f-bAddr1" className={inputCls} {...text('bAddr1')} /></Field>
              <Field label={tr("s.NewOrganisationForm.line2")} htmlFor="f-bAddr2" wide><input id="f-bAddr2" className={inputCls} {...text('bAddr2')} /></Field>
              <Field label={tr("s.NewOrganisationForm.city")} htmlFor="f-bCity"><input id="f-bCity" className={inputCls} {...text('bCity')} /></Field>
              <Field label={tr("s.NewOrganisationForm.stateOrRegion")} htmlFor="f-bState"><input id="f-bState" className={inputCls} {...text('bState')} /></Field>
              <Field label={tr("s.NewOrganisationForm.postalCode")} htmlFor="f-bPostalCode"><input id="f-bPostalCode" className={inputCls} {...text('bPostalCode')} /></Field>
            </>
          )}
        </Section>

        <Section id="s-regional" title={tr("s.NewOrganisationForm.regionalDefaults")} hint={tr("s.NewOrganisationForm.usedAsTheStartingPoint")}>
          <Field label={tr("s.NewOrganisationForm.mainSiteName")} htmlFor="f-mainSiteName" hint={tr("s.NewOrganisationForm.theFirstSiteIsCreated")}>
            <input id="f-mainSiteName" className={inputCls} placeholder={tr("s.NewOrganisationForm.headOffice")} maxLength={80} {...text('mainSiteName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.timezone")} required htmlFor="f-timezone">
            <ZoneSelect id="f-timezone" value={f.timezone} onChange={(z) => setRegional('timezone', z)} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.currency")} required htmlFor="f-currency">
            <select id="f-currency" className={inputCls} value={f.currency} onChange={(e) => setRegional('currency', e.target.value)}>{currencies.map((z) => <option key={z} value={z}>{z}</option>)}</select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.language")} htmlFor="f-locale">
            <select id="f-locale" className={inputCls} value={f.locale} onChange={(e) => setRegional('locale', e.target.value)}>{LOCALES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.payWeekStartsOn")} required htmlFor="f-payWeekStart" hint={tr("s.NewOrganisationForm.weeklyHoursDaysPerWeek")}>
            <select id="f-payWeekStart" className={inputCls} value={f.payWeekStart} onChange={(e) => setRegional('payWeekStart', e.target.value)}>{DAY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
          </Field>
          <div className="md:col-span-2">
            <div id="f-weekend" className="text-[12px] font-semibold text-[#171717] mb-1.5">{tr("s.NewOrganisationForm.weekendDays")}{' '}<span className="text-[#BC3F3F]">*</span></div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5" role="group" aria-label={tr("s.NewOrganisationForm.weekendDays")}>
              {DAY_NAMES.map((n, i) => {
                const on = f.weekend.includes(i);
                return (
                  <label key={n} className="flex items-center gap-1.5 text-[13px] text-[#171717]">
                    <input type="checkbox" checked={on} disabled={(!on && f.weekend.length >= 3) || (on && f.weekend.length <= 1)} onChange={() => setRegional('weekend', on ? f.weekend.filter((x) => x !== i) : [...f.weekend, i].sort((a, b) => a - b))} /> {n}
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-[#737373] mt-1">{tr("s.NewOrganisationForm.usedForWeekendPayFair")}</p>
          </div>
          <Field label={tr("s.NewOrganisationForm.labourLawPack")} htmlFor="f-compliancePack" hint={tr("s.NewOrganisationForm.rulesEveryScheduleAndRotation")} wide>
            <select id="f-compliancePack" className={inputCls} value={f.compliancePack} onChange={(e) => setRegional('compliancePack', e.target.value)}>
              <option value="">{tr("s.NewOrganisationForm.noneForNow")}</option>
              {packs.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
          <div className="md:col-span-2 flex items-center gap-2">
            <input id="f-addHolidays" type="checkbox" checked={f.addHolidays} disabled={!info} onChange={(e) => set('addHolidays', e.target.checked)} />
            <label htmlFor="f-addHolidays" className="text-[13px] text-[#171717]">{tr("s.NewOrganisationForm.add")}{' '}{f.country && info ? tr("s.NewOrganisationForm.s", { country: f.country }) : tr("s.NewOrganisationForm.theCountryS")}{' '}{tr("s.NewOrganisationForm.publicHolidaysForThisYear")}</label>
            {!info && f.country && <span className="text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.notAvailableForThisCountry")}</span>}
          </div>
          {info && <p className="md:col-span-2 text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.suggestedForChangeAnythingThat", { country: f.country })}</p>}
        </Section>

        <Section id="s-licence" title={tr("s.NewOrganisationForm.licence")} hint={tr("s.NewOrganisationForm.chooseThePlanTheCustomer")}>
          <Field label={tr("s.NewOrganisationForm.plan")} required htmlFor="f-planTier" error={err('planTier')}>
            <select id="f-planTier" className={inputCls} value={f.planTier} onChange={(e) => pickPlan(e.target.value)}>
              {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.term")} required htmlFor="f-term">
            <select id="f-term" className={inputCls} value={f.isTrial ? 'trial' : f.term} disabled={f.isTrial} onChange={(e) => set('term', e.target.value)}>
              {f.isTrial && <option value="trial">{tr("s.NewOrganisationForm.trial")}{plan?.trialDays ?? 30}{' '}{tr("s.NewOrganisationForm.days")}</option>}
              <option value="12">{tr("s.NewOrganisationForm.1Year")}</option><option value="24">{tr("s.NewOrganisationForm.2Years")}</option><option value="36">{tr("s.NewOrganisationForm.3Years")}</option><option value="custom">{tr("s.NewOrganisationForm.chooseTheEndDate")}</option>
            </select>
          </Field>
          <Field label={tr("s.NewOrganisationForm.starts")} required htmlFor="f-startDate">
            <input id="f-startDate" type="date" className={inputCls} {...text('startDate')} />
          </Field>
          {!f.isTrial && f.term === 'custom' ? (
            <Field label={tr("s.NewOrganisationForm.ends")} required htmlFor="f-endDate" error={err('endDate')}>
              <input id="f-endDate" type="date" className={inputCls} {...text('endDate')} />
            </Field>
          ) : (
            <div>
              <div className="block text-[12px] font-semibold text-[#171717] mb-1">{tr("s.NewOrganisationForm.ends")}</div>
              <div id="f-endDate" tabIndex={-1} className="h-9 px-3 flex items-center border border-[#E5E5E0] rounded text-[13px] bg-[#FAFAF8] text-[#171717]">{licenceEnd || tr("s.NewOrganisationForm.chooseAPlan")}</div>
              {err('endDate') && <p role="alert" className="text-[11px] text-[#BC3F3F] mt-1">{errors.endDate}</p>}
            </div>
          )}
          <div className="flex items-center gap-2 self-end h-9">
            <input id="f-isTrial" type="checkbox" checked={f.isTrial} onChange={(e) => set('isTrial', e.target.checked)} />
            <label htmlFor="f-isTrial" className="text-[13px] text-[#171717]">{tr("s.NewOrganisationForm.thisIsATrial")}</label>
          </div>

          {plan && (
            <div className="md:col-span-2 border border-[#E5E5E0] rounded-lg bg-[#FAFAF8] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-[#171717]">{plan.name}{plan.isCustom ? tr("s.NewOrganisationForm.negotiatedTerms") : ' includes'}</div>
                  {plan.description && <p className="text-[12px] text-[#737373] mt-0.5">{plan.description}</p>}
                </div>
                {!plan.isCustom && (f.customise
                  ? <button type="button" onClick={stopCustomise} className="text-[12px] font-semibold text-[#2A7553] hover:underline shrink-0">{tr("s.NewOrganisationForm.backToThePlan")}</button>
                  : <button type="button" onClick={startCustomise} className="text-[12px] font-semibold text-[#2A7553] hover:underline shrink-0">{tr("s.NewOrganisationForm.customiseForThisCustomer")}</button>)}
              </div>
              {!showLimits ? (
                <>
                  <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[13px]">
                    <div><dt className="text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.employeeSeats")}</dt><dd className="tabular-nums text-[#171717]">{plan.seatsMax.toLocaleString(loc())}</dd></div>
                    <div><dt className="text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.userAccounts")}</dt><dd className="tabular-nums text-[#171717]">{plan.maxUsers.toLocaleString(loc())}</dd></div>
                    <div><dt className="text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.sites")}</dt><dd className="tabular-nums text-[#171717]">{plan.maxSites.toLocaleString(loc())}</dd></div>
                    <div><dt className="text-[11px] text-[#737373]">{tr("s.NewOrganisationForm.workspaces")}</dt><dd className="tabular-nums text-[#171717]">{plan.maxWorkspaces.toLocaleString(loc())}</dd></div>
                  </dl>
                  <div className="text-[12px] text-[#525252]"><span className="text-[#737373]">{tr("s.NewOrganisationForm.modules")}{' '}</span>{MODULE_LABELS.filter(([k]) => plan.modules.includes(k)).map(([, l]) => l).join(', ')}</div>
                </>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <Field label={tr("s.NewOrganisationForm.employeeSeats")} required htmlFor="f-maxEmployees" error={err('maxEmployees')}><input id="f-maxEmployees" type="number" min={1} className={inputCls} {...text('maxEmployees')} /></Field>
                  <Field label={tr("s.NewOrganisationForm.userAccounts")} required htmlFor="f-maxUsers" error={err('maxUsers')}><input id="f-maxUsers" type="number" min={1} className={inputCls} {...text('maxUsers')} /></Field>
                  <Field label={tr("s.NewOrganisationForm.sites")} required htmlFor="f-maxSites" error={err('maxSites')}><input id="f-maxSites" type="number" min={1} className={inputCls} {...text('maxSites')} /></Field>
                  <Field label={tr("s.NewOrganisationForm.workspaces")} required htmlFor="f-maxWorkspaces" error={err('maxWorkspaces')}><input id="f-maxWorkspaces" type="number" min={1} className={inputCls} {...text('maxWorkspaces')} /></Field>
                  <div className="md:col-span-3">
                    <div id="f-modules" tabIndex={-1} className="text-[12px] font-semibold text-[#171717] mb-1.5">{tr("s.NewOrganisationForm.modules2")}{' '}<span className="text-[#BC3F3F]">*</span></div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1.5">
                      {MODULE_LABELS.map(([k, label]) => (
                        <label key={k} className="flex items-center gap-2 text-[13px] text-[#171717]">
                          <input type="checkbox" checked={f.modules.includes(k)} onChange={() => set('modules', f.modules.includes(k) ? f.modules.filter((m) => m !== k) : [...f.modules, k])} /> {label}
                        </label>
                      ))}
                    </div>
                    {err('modules') && <p role="alert" className="text-[11px] text-[#BC3F3F] mt-1">{errors.modules}</p>}
                  </div>
                  <div className="md:col-span-3">
                    <Field label={plan.isCustom ? tr("s.NewOrganisationForm.notesOnTheAgreementOptional") : tr("s.NewOrganisationForm.whyThisCustomerDiffersFrom")} required={!plan.isCustom} htmlFor="f-customReason" error={err('customReason')} hint={plan.isCustom ? undefined : tr("s.NewOrganisationForm.recordedOnTheLicenceAs")}>
                      <input id="f-customReason" className={inputCls} {...text('customReason')} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          )}
        </Section>

        <Section id="s-admin" title={tr("s.NewOrganisationForm.firstAdministrator")} hint={tr("s.NewOrganisationForm.theCustomerSOwnAdministrator")}>
          <Field label={tr("s.NewOrganisationForm.fullName")} required htmlFor="f-adminName" error={err('adminName')}>
            <input id="f-adminName" className={inputCls} {...text('adminName')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.emailUsedToSignIn")} required htmlFor="f-adminEmail" error={err('adminEmail')}>
            <input id="f-adminEmail" type="email" className={inputCls} placeholder={tr("s.NewOrganisationForm.adminCompanyCom")} {...text('adminEmail')} />
          </Field>
        </Section>

        <Section id="s-internal" title={tr("s.NewOrganisationForm.internal")} hint={tr("s.NewOrganisationForm.forOurOwnRecordsThe")}>
          <Field label={tr("s.NewOrganisationForm.accountOwner")} htmlFor="f-accountOwner" hint={tr("s.NewOrganisationForm.whoLooksAfterThisCustomer")}>
            <input id="f-accountOwner" className={inputCls} {...text('accountOwner')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.contractOrPurchaseOrderReference")} htmlFor="f-contractRef">
            <input id="f-contractRef" className={inputCls} {...text('contractRef')} />
          </Field>
          <Field label={tr("s.NewOrganisationForm.notes")} htmlFor="f-internalNotes" wide>
            <textarea id="f-internalNotes" rows={3} className={`${inputCls} h-auto py-2`} {...text('internalNotes')} />
          </Field>
          <div className="md:col-span-2 flex items-center gap-2">
            <input id="f-termsAccepted" type="checkbox" checked={f.termsAccepted} onChange={(e) => set('termsAccepted', e.target.checked)} />
            <label htmlFor="f-termsAccepted" className="text-[13px] text-[#171717]">{tr("s.NewOrganisationForm.theCustomerHasAcceptedThe")}</label>
          </div>
        </Section>
      </div>

      {/* Summary */}
      <aside className="xl:sticky xl:top-0 space-y-4">
        <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E5E0] text-[14px] font-semibold text-[#171717]">{tr("s.NewOrganisationForm.summary")}</div>
          <dl className="p-4 space-y-2.5 text-[13px]">
            {([
              ['Organisation', f.name || 'Not set'],
              ['Code', f.code || 'Not set'],
              ['Country', f.country || 'Not set'],
              ['Plan', plan ? `${plan.name}${f.isTrial ? ' (trial)' : ''}${showLimits && !plan.isCustom ? ', custom terms' : ''}` : 'Not set'],
              ['Employee seats', plan ? (showLimits && Number(f.maxEmployees) ? Number(f.maxEmployees) : plan.seatsMax).toLocaleString(loc()) : 'Not set'],
              ['Licence ends', licenceEnd || 'Not set'],
              ['Administrator', f.adminEmail || 'Not set'],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-[#737373]">{k}</dt><dd className="text-[#171717] text-end break-all">{v}</dd></div>
            ))}
          </dl>
          <div className="px-4 py-3 border-t border-[#E5E5E0] text-[12px]">
            {missing.length === 0 ? <span className="text-[#2A7553] font-semibold">{tr("s.NewOrganisationForm.allRequiredFieldsAreFilled")}</span> : <span className="text-[#8F6200]">{tr("s.NewOrganisationForm.requiredField", { length: missing.length })}{missing.length !== 1 ? 's' : ''} left.</span>}
          </div>
        </div>
      </aside>

      {/* Action bar */}
      <div className="fixed bottom-0 start-56 end-0 z-20 border-t border-[#E5E5E0] bg-white/95 backdrop-blur px-6 py-3 flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[13px] font-semibold">{tr("s.NewOrganisationForm.cancel")}</button>
        <button type="submit" disabled={busy} className="px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold">{busy ? tr("s.NewOrganisationForm.creating") : tr("s.NewOrganisationForm.createOrganisation")}</button>
      </div>
    </form>
  );
};
