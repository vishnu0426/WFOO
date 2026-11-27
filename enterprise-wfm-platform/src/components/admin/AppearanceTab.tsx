/**
 * Security & Access › Workspaces & Organisation › Appearance. The organisation's own look: one brand colour, a font, a product name and a logo, with a live preview.
 * Per organisation. The Super Admin can lock it (resellers who want one look for every customer), in which case it is shown here read-only.
 * Default = today's look: leaving everything empty changes nothing.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { api } from '../../services/api';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input } from '../forecasting/ui';
import { BUILT_IN_BRAND, BUILT_IN_BRAND_HOVER, brandForDark, checkBrand, FONTS, hoverOf, isHex, onBrand, sizeOf, type FontId, type ModeId, type SizeId } from '../../services/theme';
import type { ThemeResponse } from '../../services/themeLoad';
import { useT, translate, loadLanguage, directionOf } from '../../i18n';

import { t as tr } from '../../i18n';
const MAX_LOGO_CHARS = 300_000;
/** The product name and logo fields are hidden for now: what is saved is kept, the preview still follows it, and this switch brings the fields back. */
const SHOW_BRANDING_FIELDS = false;

export const AppearanceTab: React.FC = () => {
  const data = useApi<ThemeResponse>('/theme');
  const t = data.data;
  const [brand, setBrand] = useState<string | null>(null);
  const [font, setFont] = useState<FontId | null>(null);
  const [name, setName] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeId | null>(null);
  const [size, setSize] = useState<SizeId | null>(null);
  const [language, setLanguageChoice] = useState<string | null>(null);
  const { languages } = useT();
  const [logo, setLogo] = useState<string | null>(null);
  const [logoChanged, setLogoChanged] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hex, setHex] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const load = () => {
    if (!t) return;
    setBrand(t.saved?.brand ?? null); setFont(t.saved?.font ?? null); setName(t.saved?.productName ?? ''); setPreset(t.saved?.preset ?? null); setMode(t.saved?.mode ?? null); setSize(t.saved?.textSize ?? null); setLanguageChoice(t.saved?.language ?? null);
    setLogo(t.logo); setLogoChanged(false); setHex(t.saved?.brand ?? ''); setReason('');
  };
  useEffect(load, [t]);

  // the preview speaks the language and uses the text size that are chosen here, whoever is looking at it
  const previewLang = language ?? t?.platformDefault.language ?? 'en';
  const [, bumpPreview] = useState(0);
  useEffect(() => { void loadLanguage(previewLang).then(() => bumpPreview((n) => n + 1)); }, [previewLang]);
  const pt = (key: string) => translate(previewLang, key);
  const pSize: SizeId = size ?? t?.platformDefault.textSize ?? 'comfortable';
  const readOnly = !t || !t.canEdit;
  const shownBrand = brand ?? t?.platformDefault.brand ?? null;           // what the preview shows: own choice, else the default
  const shownFont: FontId = font ?? t?.platformDefault.font ?? 'inter';
  const shownMode: ModeId = mode ?? t?.platformDefault.mode ?? 'light';
  const previewDark = shownMode === 'dark' || (shownMode === 'system' && typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true);
  const check = useMemo(() => (hex && isHex(hex) ? checkBrand(hex) : null), [hex]);
  const dirty = !!t && (brand !== (t.saved?.brand ?? null) || font !== (t.saved?.font ?? null) || mode !== (t.saved?.mode ?? null) || size !== (t.saved?.textSize ?? null) || language !== (t.saved?.language ?? null) || name.trim() !== (t.saved?.productName ?? '') || logoChanged);
  const failed = check && check.ok === false ? check : null;
  const passed = check && check.ok === true ? check : null;
  const hexProblem = hex.trim() !== '' && !isHex(hex.trim());

  const pickPreset = (id: string, b: string | null) => { setPreset(id); setBrand(b); setHex(b ?? ''); };
  const typeHex = (v: string) => {
    setHex(v); setPreset(null);
    if (v.trim() === '') setBrand(null);
    else if (isHex(v.trim())) { const c = checkBrand(v.trim()); setBrand(c.ok ? c.brand : null); }
  };
  const chooseFile = (f: File | undefined) => {
    if (!f) return;
    setError('');
    if (!/^image\/(png|jpeg)$/.test(f.type)) { setError(tr("a.AppearanceTab.theLogoMustBeA")); return; }
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      if (url.length > MAX_LOGO_CHARS) { setError(tr("a.AppearanceTab.theLogoIsTooLarge")); return; }
      setLogo(url); setLogoChanged(true);
    };
    r.readAsDataURL(f);
    if (file.current) file.current.value = '';
  };

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/theme', { method: 'PUT', body: { brand, font, productName: name.trim() || null, preset, mode, textSize: size, language, ...(logoChanged ? { logo } : {}), reason: reason.trim() } });
      setNotice(tr("a.AppearanceTab.appearanceSavedEveryoneInThe"));
      window.dispatchEvent(new Event('wfm:theme-changed')); data.reload();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/theme?reason=${encodeURIComponent(reason.trim())}`, { method: 'DELETE' });
      setNotice(tr("a.AppearanceTab.backToTheDefaultAppearance"));
      window.dispatchEvent(new Event('wfm:theme-changed')); data.reload();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (!t) return <Card title={tr("a.AppearanceTab.appearance")}><div className="text-[13px] text-[#6B6B6B]">{data.error ? tr("a.AppearanceTab.theAppearanceCouldNotBe", { error: data.error }) : tr("a.AppearanceTab.loading")}</div></Card>;

  const lightBrand = shownBrand && isHex(shownBrand) ? shownBrand : BUILT_IN_BRAND;
  const previewBrand = previewDark ? brandForDark(shownBrand) : lightBrand;
  const previewHover = previewDark ? (shownBrand ? hoverOf(previewBrand) : '#f5f5f2') : shownBrand ? hoverOf(previewBrand) : BUILT_IN_BRAND_HOVER;
  const onBtn = previewDark ? onBrand(previewBrand) : '#ffffff';
  const pv = previewDark ? { page: '#1a1a19', bar: '#121212', line: '#2c2c2a', ink: '#e3e3e3', muted: '#9a9a9a', card: '#20201f', ok: ['#14281f', '#7fcaa4'], warn: ['#2c2410', '#e0b95c'], bad: ['#2c1717', '#e88a8a'] } : { page: '#FAFAF8', bar: '#ffffff', line: '#E5E5E0', ink: '#171717', muted: '#6B6B6B', card: '#ffffff', ok: ['#EAF5EF', '#2A7553'], warn: ['#FFF5DD', '#8F6200'], bad: ['#FCEBEC', '#BC3F3F'] };
  const reasonOk = reason.trim().length >= 3;

  return (
    <div className="space-y-5">
      {t.locked && <Banner kind="info">{tr("a.AppearanceTab.yourAppearanceIsSetBy")}{t.lockedBy ? '' : ''}{' '}{tr("a.AppearanceTab.andCannotBeChangedHere")}</Banner>}
      {!t.locked && !t.canEdit && t.readOnlyReason && <Banner kind="info">{t.readOnlyReason}</Banner>}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {notice && <Banner kind="ok" onClose={() => setNotice('')}>{notice}</Banner>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)] lg:h-[calc(100vh-14rem)] lg:min-h-[28rem] items-stretch">
        <div className="min-w-0 lg:h-full lg:overflow-y-auto lg:pe-3">
        <Card title={tr("a.AppearanceTab.yourChoices")} sub={tr("a.AppearanceTab.leaveAChoiceEmptyTo")}>
          <div className="space-y-6 max-w-3xl">
            <Field label={tr("a.AppearanceTab.startFromAReadyMade")}>
              <div className="flex flex-wrap gap-2">
                {t.presets.map((p) => (
                  <button key={p.id} type="button" disabled={readOnly} onClick={() => pickPreset(p.id, p.brand)} aria-pressed={preset === p.id || (preset === null && brand === p.brand && p.brand !== null)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded border text-[13px] disabled:opacity-60 ${(preset ?? (brand === null ? 'default' : null)) === p.id ? 'border-[#171717] bg-[#FAFAF8] font-semibold' : 'border-[#E5E5E0] bg-white hover:bg-[#FAFAF8]'}`}>
                    <span className="w-3.5 h-3.5 rounded-full border border-black/10" style={{ background: p.brand ?? BUILT_IN_BRAND }} />{p.label}
                  </button>
                ))}
              </div>
            </Field>
  
            <Field label={tr("a.AppearanceTab.brandColour")} tip={tr("a.AppearanceTab.usedForMainButtonsThe")}>
              <div className="flex flex-wrap items-center gap-3">
                <input type="color" aria-label={tr("a.AppearanceTab.pickABrandColour")} disabled={readOnly} value={brand ?? BUILT_IN_BRAND} onChange={(e) => typeHex(e.target.value)} className="h-9 w-12 rounded border border-[#E5E5E0] bg-white p-0.5 disabled:opacity-60" />
                <Input className="!w-32 font-mono" aria-label={tr("a.AppearanceTab.brandColourAsRrggbb")} placeholder="#RRGGBB" maxLength={7} disabled={readOnly} value={hex} onChange={(e) => typeHex(e.target.value)} />
                {brand && !readOnly && <button type="button" className="text-[13px] text-[#1D4ED8] hover:underline" onClick={() => { setBrand(null); setHex(''); setPreset(null); }}>{tr("a.AppearanceTab.useTheDefault")}</button>}
              </div>
              <div className="mt-1.5 text-[12px]" aria-live="polite">
                {hexProblem ? <span className="text-[#BC3F3F]">{tr("a.AppearanceTab.writeTheColourAsRrggbb")}</span>
                  : passed ? <span className="text-[#2A7553]">{tr("a.AppearanceTab.passesWhiteTextOnThis", { ratio: passed.ratio })}</span>
                  : failed ? <span className="text-[#BC3F3F]">{failed.message}{failed.suggestion && <> <button type="button" className="underline font-semibold" onClick={() => typeHex(failed.suggestion!)}>{tr("a.AppearanceTab.use", { suggestion: failed.suggestion })}</button></>}</span>
                  : <span className="text-[#6B6B6B]">{t.platformDefault.brand ? tr("a.AppearanceTab.followingTheDefaultSetBy") : tr("a.AppearanceTab.usingTheDefaultBlack")}</span>}
              </div>
            </Field>
  
            <Field label={tr("a.AppearanceTab.font")}>
              <div className="space-y-2">
                {t.fonts.map((f) => (
                  <label key={f.id} className="flex items-start gap-3 cursor-pointer">
                    <input type="radio" name="font" className="mt-1" disabled={readOnly} checked={shownFont === f.id && (font !== null || f.id === shownFont)} onChange={() => setFont(f.id)} />
                    <span><span className="text-[13px] font-semibold text-[#171717]" style={{ fontFamily: FONTS[f.id].stack }}>{f.label}</span><span className="block text-[12px] text-[#6B6B6B]">{f.note} <span style={{ fontFamily: FONTS[f.id].stack }}>{tr("a.AppearanceTab.theQuickBrownFox0123456789")}</span></span></span>
                  </label>
                ))}
                {font !== null && !readOnly && <button type="button" className="text-[13px] text-[#1D4ED8] hover:underline" onClick={() => setFont(null)}>{tr("a.AppearanceTab.useTheDefaultFont")}</button>}
              </div>
            </Field>
  
            <Field label={tr("a.AppearanceTab.lightOrDark")} tip={tr("a.AppearanceTab.theLookEveryoneInThe")}>
              <div className="space-y-2">
                {t.modes.map((m) => (
                  <label key={m.id} className="flex items-center gap-3 cursor-pointer text-[13px]"><input type="radio" name="mode" disabled={readOnly} checked={shownMode === m.id} onChange={() => setMode(m.id)} />{m.label}{m.id === 'light' && <span className="text-[12px] text-[#6B6B6B]">{tr("a.AppearanceTab.theDefault")}</span>}</label>
                ))}
                {mode !== null && !readOnly && <button type="button" className="text-[13px] text-[#1D4ED8] hover:underline" onClick={() => setMode(null)}>{tr("a.AppearanceTab.useTheDefault")}</button>}
              </div>
            </Field>
  
            <Field label={tr("a.AppearanceTab.language")} tip={tr("a.AppearanceTab.theLanguageEveryoneInThe")}>
              <select aria-label={tr("a.AppearanceTab.language")} disabled={readOnly} value={language ?? ''} onChange={(e) => setLanguageChoice(e.target.value || null)} className="w-full max-w-xs p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] disabled:bg-[#FAFAF8]">
                <option value="">{t.platformDefault.language ? `Use the default (${languages.find((l) => l.id === t.platformDefault.language)?.label ?? t.platformDefault.language})` : tr("a.AppearanceTab.useTheDefaultEnglish")}</option>
                {languages.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}{l.coverage < 100 ? tr("a.AppearanceTab.translated", { coverage: l.coverage }) : ''}</option>)}
              </select>
            </Field>
  
            <Field label={tr("a.AppearanceTab.textSize")} tip={tr("a.AppearanceTab.changesTheSizeOfText")}>
              <div className="space-y-2">
                {t.sizes.map((z) => (
                  <label key={z.id} className="flex items-start gap-3 cursor-pointer"><input type="radio" name="size" className="mt-1" disabled={readOnly} checked={(size ?? t.platformDefault.textSize ?? 'comfortable') === z.id} onChange={() => setSize(z.id)} /><span><span className="text-[13px] font-semibold text-[#171717]">{z.label}</span><span className="block text-[12px] text-[#6B6B6B]">{z.note}</span></span></label>
                ))}
                {size !== null && !readOnly && <button type="button" className="text-[13px] text-[#1D4ED8] hover:underline" onClick={() => setSize(null)}>{tr("a.AppearanceTab.useTheDefault")}</button>}
              </div>
            </Field>
  
            {SHOW_BRANDING_FIELDS && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label={tr("a.AppearanceTab.productName")} hint={tr("a.AppearanceTab.shownOnTheSignIn")}>
                  <Input value={name} maxLength={40} disabled={readOnly} placeholder={tr("a.AppearanceTab.agnowfm")} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label={tr("a.AppearanceTab.logo")} hint={tr("a.AppearanceTab.pngOrJpegASmall")}>
                  <div className="flex items-center gap-3">
                    {logo ? <img src={logo} alt={tr("a.AppearanceTab.yourLogo")} className="h-10 max-w-[140px] object-contain rounded border border-[#E5E5E0] bg-white p-1" /> : <span className="text-[13px] text-[#6B6B6B]">{tr("a.AppearanceTab.noLogo")}</span>}
                    {!readOnly && <>
                      <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => chooseFile(e.target.files?.[0])} />
                      <Btn onClick={() => file.current?.click()}><Upload className="w-3.5 h-3.5" />{logo ? tr("a.AppearanceTab.change") : tr("a.AppearanceTab.upload")}</Btn>
                      {logo && <Btn onClick={() => { setLogo(null); setLogoChanged(true); }}><X className="w-3.5 h-3.5" />{tr("a.AppearanceTab.remove")}</Btn>}
                    </>}
                  </div>
                </Field>
              </div>
            )}
  
            {!readOnly && (
              <div className="border-t border-[#E5E5E0] pt-4 space-y-3">
                <Field label={tr("a.AppearanceTab.whyIsItChanging")} hint={tr("a.AppearanceTab.keptInTheAuditTrail")}>
                  <Input value={reason} maxLength={300} placeholder={tr("a.AppearanceTab.forExampleNewCorporateColours")} onChange={(e) => setReason(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Btn variant="primary" disabled={busy || !dirty || !reasonOk || hexProblem || !!failed} onClick={save}>{busy ? tr("a.AppearanceTab.saving") : tr("a.AppearanceTab.saveAppearance")}</Btn>
                  <Btn disabled={busy || !dirty} onClick={load}>{tr("a.AppearanceTab.discardChanges")}</Btn>
                  <Btn disabled={busy || !reasonOk || (!t.saved && !t.logo)} onClick={reset}>{tr("a.AppearanceTab.resetToDefault")}</Btn>
                </div>
                <p className="text-[12px] text-[#6B6B6B]">{tr("a.AppearanceTab.resetForgetsYourOwnColour")}</p>
              </div>
            )}
          </div>
        </Card>
        </div>
        <div className="order-first lg:order-none lg:h-full lg:overflow-y-auto min-w-0">
        <Card title={pt("a.AppearanceTab.preview")} sub={pt("a.AppearanceTab.thisIsHowYourChoices")}>
          <div className="rounded-lg border overflow-hidden " dir={directionOf(previewLang)} lang={previewLang} style={{ fontFamily: FONTS[shownFont].stack, borderColor: pv.line, color: pv.ink }}>
            <div className="h-12 border-b px-3 flex items-center gap-2" style={{ background: pv.bar, borderColor: pv.line }}>
              {logo ? <img src={logo} alt={pt("a.AppearanceTab.yourLogo")} className="h-8 max-w-[120px] object-contain" style={previewDark ? { background: '#ffffff', borderRadius: 4 } : undefined} /> : <div className="w-8 h-8 rounded flex items-center justify-center font-bold text-xs tracking-wider" style={{ background: previewBrand, color: onBtn }}>WFM</div>}
              <div className="font-semibold" style={{ fontSize: sizeOf(14, pSize),  color: pv.ink }}>{name.trim() || pt("a.AppearanceTab.agnowfm")}</div>
            </div>
            <div className="p-4 space-y-3" style={{ background: pv.page }}>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="px-4 py-2 rounded  font-semibold" style={{ fontSize: sizeOf(13, pSize),  background: previewBrand, color: onBtn }} onMouseEnter={(e) => { e.currentTarget.style.background = previewHover; }} onMouseLeave={(e) => { e.currentTarget.style.background = previewBrand; }}>{pt("a.AppearanceTab.primaryButton")}</button>
                <button type="button" className="px-4 py-2 rounded border  font-semibold" style={{ fontSize: sizeOf(13, pSize),  background: pv.card, borderColor: pv.line, color: pv.ink }}>{pt("a.AppearanceTab.secondary")}</button>
                <span className="font-semibold border-b-2 pb-1" style={{ fontSize: sizeOf(13, pSize),  borderColor: previewBrand, color: pv.ink }}>{pt("a.AppearanceTab.selectedTab")}</span>
                <span className="font-semibold" style={{ fontSize: sizeOf(13, pSize),  color: previewBrand }}>{pt("a.AppearanceTab.aLink")}</span>
                <input readOnly value="Focus ring" aria-label={pt("a.AppearanceTab.focusRingSample")} className="px-2 py-1.5 rounded border  w-28" style={{ fontSize: sizeOf(13, pSize),  background: pv.card, color: pv.ink, borderColor: previewBrand, boxShadow: `0 0 0 3px ${previewBrand}33` }} />
              </div>
              <div className="flex flex-wrap items-center gap-2" style={{ fontSize: sizeOf(12, pSize) }}>
                <span className="px-2 py-0.5 rounded font-semibold" style={{ background: pv.ok[0], color: pv.ok[1] }}>{pt("a.AppearanceTab.healthy")}</span>
                <span className="px-2 py-0.5 rounded font-semibold" style={{ background: pv.warn[0], color: pv.warn[1] }}>{pt("a.AppearanceTab.late")}</span>
                <span className="px-2 py-0.5 rounded font-semibold" style={{ background: pv.bad[0], color: pv.bad[1] }}>{pt("a.AppearanceTab.failing")}</span>
                <span style={{ color: pv.muted }}>{pt("a.AppearanceTab.statusColoursStayTheSame")}</span>
              </div>
            </div>
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
};
