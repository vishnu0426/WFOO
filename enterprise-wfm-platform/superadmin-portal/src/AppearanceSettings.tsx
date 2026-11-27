/**
 * Platform settings > Appearance: the default look for every organisation that has not chosen its own, and which organisations are locked to it (resellers who want one look
 * for every customer). A locked organisation sees the platform default and cannot change it; its product name and logo stay its own.
 * Default = today's look: leaving this empty changes nothing for anyone.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { BUILT_IN_BRAND, checkBrand, FONTS, isHex, MODES, PRESETS, SIZES, type FontId, type ModeId, type SizeId } from './theme';

import { t as tx } from './i18n';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
interface View {
  default: { brand: string | null; font: FontId | null; preset: string | null; mode: ModeId | null; textSize: SizeId | null; language: string | null };
  organisations: { id: string; name: string; code: string; locked: boolean; lockedBy: string | null; lockedAt: string | null; hasOwnTheme: boolean; brand: string | null }[];
}
type Msg = { ok: boolean; text: string } | null;

const inputCls = 'h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717]';
const card = 'bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-5';
const btn = 'px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold';
const btn2 = 'px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] disabled:opacity-50 text-[13px] font-semibold text-[#171717]';

export const AppearanceSettings: React.FC<{ api: Api }> = ({ api }) => {
  const [view, setView] = useState<View | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [hex, setHex] = useState('');
  const [font, setFont] = useState<FontId | null>(null);
  const [preset, setPreset] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeId | null>(null);
  const [size, setSize] = useState<SizeId | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [langs, setLangs] = useState<{ id: string; label: string; coverage: number }[]>([]);
  useEffect(() => { api<{ languages: { id: string; label: string; coverage: number; enabled: boolean }[] }>('/settings/languages').then((r) => setLangs(r.languages.filter((l) => l.enabled))).catch(() => {}); }, []);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [lockFor, setLockFor] = useState<{ id: string; name: string; to: boolean } | null>(null);
  const [reason, setReason] = useState('');

  const load = () => api<View>('/settings/theme').then((v) => { setView(v); setBrand(v.default.brand); setHex(v.default.brand ?? ''); setFont(v.default.font); setPreset(v.default.preset); setMode(v.default.mode ?? null); setSize(v.default.textSize ?? null); setLanguage(v.default.language ?? null); }).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { load(); }, []);

  const check = useMemo(() => (hex && isHex(hex) ? checkBrand(hex) : null), [hex]);
  const failed = check && check.ok === false ? check : null;
  const passed = check && check.ok === true ? check : null;
  const typeHex = (v: string) => { setHex(v); setPreset(null); if (!v.trim()) setBrand(null); else if (isHex(v.trim())) { const c = checkBrand(v.trim()); setBrand(c.ok ? c.brand : null); } };
  const dirty = !!view && (brand !== view.default.brand || font !== view.default.font || mode !== (view.default.mode ?? null) || size !== (view.default.textSize ?? null) || language !== (view.default.language ?? null));
  const badHex = hex.trim() !== '' && !isHex(hex.trim());

  const save = async () => {
    setBusy(true); setMsg(null);
    try { await api('/settings/theme', { method: 'PUT', body: JSON.stringify({ brand, font, preset, mode, textSize: size, language }) }); setMsg({ ok: true, text: tx("s.AppearanceSettings.defaultAppearanceSavedOrganisationsThat") }); await load(); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const doLock = async () => {
    if (!lockFor) return;
    setBusy(true); setMsg(null);
    try { await api('/settings/theme/lock', { method: 'PUT', body: JSON.stringify({ organizationId: lockFor.id, locked: lockFor.to, reason: reason.trim() }) }); setMsg({ ok: true, text: lockFor.to ? `${lockFor.name} is locked to the default appearance.` : `${lockFor.name} can change its own appearance again.` }); setLockFor(null); setReason(''); await load(); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  if (!view) return <div className={card}><p className="text-[13px] text-[#6B6B6B]">{msg?.text ?? tx("s.AppearanceSettings.loading")}</p></div>;
  const current = preset ?? (brand === null ? 'default' : null);
  return (
    <div className="space-y-5">
      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("s.AppearanceSettings.defaultAppearance")}</h2>
        <p className="text-[13px] text-[#525252] mt-1 max-w-3xl">{tx("s.AppearanceSettings.whatAnOrganisationSeesUntil")}</p>
        <div className="mt-4 space-y-4 max-w-3xl">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => { setPreset(p.id); setBrand(p.brand); setHex(p.brand ?? ''); }} aria-pressed={current === p.id}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded border text-[13px] ${current === p.id ? 'border-[#171717] bg-[#FAFAF8] font-semibold' : 'border-[#E5E5E0] bg-white hover:bg-[#FAFAF8]'}`}>
                <span className="w-3.5 h-3.5 rounded-full border border-black/10" style={{ background: p.brand ?? BUILT_IN_BRAND }} />{p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input type="color" aria-label={tx("s.AppearanceSettings.pickABrandColour")} value={brand ?? BUILT_IN_BRAND} onChange={(e) => typeHex(e.target.value)} className="h-9 w-12 rounded border border-[#E5E5E0] bg-white p-0.5" />
            <input className={`${inputCls} w-32 font-mono`} aria-label={tx("s.AppearanceSettings.brandColourAsRrggbb")} placeholder="#RRGGBB" maxLength={7} value={hex} onChange={(e) => typeHex(e.target.value)} />
            <span className="text-[12px]" aria-live="polite">
              {badHex ? <span className="text-[#BC3F3F]">{tx("s.AppearanceSettings.writeItAsRrggbb")}</span>
                : passed ? <span className="text-[#2A7553]">{tx("s.AppearanceSettings.passesContrastWithWhiteText", { ratio: passed.ratio })}</span>
                : failed ? <span className="text-[#BC3F3F]">{failed.message}{failed.suggestion && <> <button type="button" className="underline font-semibold" onClick={() => typeHex(failed.suggestion!)}>{tx("s.AppearanceSettings.use", { suggestion: failed.suggestion })}</button></>}</span> : null}
            </span>
          </div>
          <div className="space-y-1.5">
            {(Object.keys(FONTS) as FontId[]).map((id) => (
              <label key={id} className="flex items-center gap-2 text-[13px] cursor-pointer"><input type="radio" name="platform-font" checked={(font ?? 'inter') === id} onChange={() => setFont(id === 'inter' ? null : id)} /><span style={{ fontFamily: FONTS[id].stack }}>{FONTS[id].label}</span></label>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-[#171717]">{tx("s.AppearanceSettings.lightOrDark")}</div>
              {(Object.keys(MODES) as ModeId[]).map((id) => (
                <label key={id} className="flex items-center gap-2 text-[13px] cursor-pointer"><input type="radio" name="platform-mode" checked={(mode ?? 'light') === id} onChange={() => setMode(id === 'light' ? null : id)} />{MODES[id]}</label>
              ))}
            </div>
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-[#171717]">{tx("s.AppearanceSettings.textSize")}</div>
              {(Object.keys(SIZES) as SizeId[]).map((id) => (
                <label key={id} className="flex items-center gap-2 text-[13px] cursor-pointer"><input type="radio" name="platform-size" checked={(size ?? 'comfortable') === id} onChange={() => setSize(id === 'comfortable' ? null : id)} />{SIZES[id].label}</label>
              ))}
            </div>
          </div>
          <label className="block text-[12px] font-semibold text-[#171717]">{tx("s.AppearanceSettings.defaultLanguage")}<select aria-label={tx("s.AppearanceSettings.defaultLanguage")} value={language ?? ''} onChange={(e) => setLanguage(e.target.value || null)} className={`${inputCls} block mt-1 w-64`}>
              <option value="">{tx("s.AppearanceSettings.english")}</option>
              {langs.filter((l) => l.id !== 'en').map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}{l.coverage < 100 ? ` · ${l.coverage}%` : ''}</option>)}
            </select>
          </label>
          <div className="flex gap-2">
            <button className={btn} disabled={busy || !dirty || !!failed || badHex} onClick={save}>{busy ? tx("s.AppearanceSettings.saving") : tx("s.AppearanceSettings.saveDefaultAppearance")}</button>
            <button className={btn2} disabled={busy || !dirty} onClick={() => { setBrand(view.default.brand); setHex(view.default.brand ?? ''); setFont(view.default.font); setPreset(view.default.preset); setMode(view.default.mode ?? null); setSize(view.default.textSize ?? null); setLanguage(view.default.language ?? null); }}>{tx("s.AppearanceSettings.discard")}</button>
          </div>
        </div>
      </div>

      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("s.AppearanceSettings.organisations")}</h2>
        <p className="text-[13px] text-[#525252] mt-1 max-w-3xl">{tx("s.AppearanceSettings.lockAnOrganisationToGive")}</p>
        <div className="overflow-x-auto mt-3 border border-[#E5E5E0] rounded">
          <table className="w-full text-[13px]">
            <thead className="bg-[#FAFAF8] text-left text-[12px] text-[#6B6B6B]"><tr><th className="p-2.5 font-semibold">{tx("s.AppearanceSettings.organisation")}</th><th className="p-2.5 font-semibold">{tx("s.AppearanceSettings.code")}</th><th className="p-2.5 font-semibold">{tx("s.AppearanceSettings.itsOwnColour")}</th><th className="p-2.5 font-semibold">{tx("s.AppearanceSettings.appearance")}</th><th className="p-2.5" /></tr></thead>
            <tbody>
              {view.organisations.map((o) => (
                <tr key={o.id} className="border-t border-[#F0F0EB]">
                  <td className="p-2.5 font-medium text-[#171717]">{o.name}</td>
                  <td className="p-2.5 font-mono text-[12px] text-[#525252]">{o.code}</td>
                  <td className="p-2.5">{o.brand ? <span className="inline-flex items-center gap-2"><span className="w-3.5 h-3.5 rounded-full border border-black/10" style={{ background: o.brand }} />{o.brand}</span> : <span className="text-[#6B6B6B]">{o.hasOwnTheme ? tx("s.AppearanceSettings.defaultColour") : tx("s.AppearanceSettings.noneChosen")}</span>}</td>
                  <td className="p-2.5">{o.locked ? <span className="text-[#8F6200] font-semibold">{tx("s.AppearanceSettings.lockedToTheDefault")}{o.lockedBy ? ` by ${o.lockedBy}` : ''}</span> : <span className="text-[#525252]">{tx("s.AppearanceSettings.chosenByTheOrganisation")}</span>}</td>
                  <td className="p-2.5 text-right"><button className={btn2} disabled={busy} onClick={() => { setLockFor({ id: o.id, name: o.name, to: !o.locked }); setReason(''); }}>{o.locked ? tx("s.AppearanceSettings.unlock") : tx("s.AppearanceSettings.lock")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lockFor && (
          <div className="mt-3 p-3 border border-[#E5E5E0] rounded bg-[#FAFAF8] space-y-2 max-w-xl">
            <div className="text-[13px] font-semibold">{lockFor.to ? tx("s.AppearanceSettings.lockToTheDefaultAppearance", { name: lockFor.name }) : tx("s.AppearanceSettings.letChangeItsAppearanceAgain", { name: lockFor.name })}</div>
            <input className={`${inputCls} w-full`} aria-label={tx("s.AppearanceSettings.reason")} placeholder={tx("s.AppearanceSettings.whyRecordedInTheAudit")} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex gap-2"><button className={btn} disabled={busy || reason.trim().length < 3} onClick={doLock}>{lockFor.to ? tx("s.AppearanceSettings.lock") : tx("s.AppearanceSettings.unlock")}</button><button className={btn2} onClick={() => setLockFor(null)}>{tx("s.AppearanceSettings.cancel")}</button></div>
          </div>
        )}
      </div>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? 'text-[#2A7553]' : 'text-[#BC3F3F]'}`}>{msg.text}</p>}
    </div>
  );
};
