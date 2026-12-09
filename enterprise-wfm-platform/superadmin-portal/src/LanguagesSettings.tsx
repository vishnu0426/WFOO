/**
 * Platform settings > Languages. Every language the product can speak, how much of it each covers, and the way to add or correct one without a rebuild: download the English texts
 * next to a language's current translation, translate or fix them, and upload the file. Corrections are kept on the platform and win over the translations shipped with the product.
 * A language can be switched off (it then disappears from every picker, and from organisations that had chosen it, which fall back to English).
 */
import React, { useEffect, useRef, useState } from 'react';
import { languageInfo, validLanguageId } from './languages';

import { t as tx } from './i18n';
import { loc } from './i18n/locale';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
interface Row { id: string; label: string; dir: 'ltr' | 'rtl'; coverage: number; machine: boolean; enabled: boolean; translated: number; total: number; overrides: number }
type Msg = { ok: boolean; text: string } | null;

const card = 'bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-5';
const btn = 'px-3 py-1.5 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold';
const btn2 = 'px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] disabled:opacity-50 text-[13px] font-semibold text-[#171717]';
const input = 'h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]';

/** A file of translations, in any of the shapes we hand out or people make: { strings: {key: text} }, the export { texts: {key: {translation}} }, or a plain {key: text}. */
export function readTranslations(json: any): Record<string, string> {
  const out: Record<string, string> = {};
  const src = json?.texts ?? json?.strings ?? json;
  if (!src || typeof src !== 'object') return out;
  for (const [k, v] of Object.entries(src)) {
    const text = typeof v === 'string' ? v : typeof (v as any)?.translation === 'string' ? (v as any).translation : '';
    if (text.trim()) out[k] = text;
  }
  return out;
}

export const LanguagesSettings: React.FC<{ api: Api }> = ({ api }) => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  const [newCode, setNewCode] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = () => api<{ languages: Row[] }>('/settings/languages').then((r) => setRows(r.languages)).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { load(); }, []);

  const download = async (id: string) => {
    setBusy(id);
    try {
      const data = await api<unknown>(`/settings/languages/${encodeURIComponent(id)}/export`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
      a.download = `translations-${id}.json`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const upload = async (f: File | undefined) => {
    if (!f || !target) return;
    setBusy(target); setMsg(null);
    try {
      const strings = readTranslations(JSON.parse(await f.text()));
      if (!Object.keys(strings).length) throw new Error('That file has no translations in it. Use a file made with Download, and fill in the "translation" of each text.');
      const r = await api<{ imported: number; rejected: { key: string; why: string }[]; rejectedCount: number }>(`/settings/languages/${encodeURIComponent(target)}/import`, { method: 'POST', body: JSON.stringify({ strings, reason: 'Imported from a file' }) });
      setMsg({ ok: true, text: `${r.imported} translations saved for ${languageInfo(target).label}.${r.rejectedCount ? ` ${r.rejectedCount} were left out, for example ${r.rejected[0].key}: ${r.rejected[0].why}.` : ''}` });
      setNewCode(''); await load();
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); setTarget(null); if (file.current) file.current.value = ''; }
  };
  const toggle = async (r: Row) => {
    setBusy(r.id); setMsg(null);
    try { await api(`/settings/languages/${encodeURIComponent(r.id)}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled: !r.enabled }) }); await load(); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const reset = async (r: Row) => {
    if (!window.confirm(`Remove the ${r.overrides} corrections made on the platform for ${r.label}? It goes back to the translations shipped with the product.`)) return;
    setBusy(r.id); setMsg(null);
    try { await api(`/settings/languages/${encodeURIComponent(r.id)}/overrides`, { method: 'DELETE' }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };

  return (
    <div className="space-y-5">
      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("s.LanguagesSettings.languages")}</h2>
        <p className="text-[13px] text-[#525252] mt-1 max-w-3xl">{tx("s.LanguagesSettings.everyLanguageHereIsOffered")}</p>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        <div className="overflow-x-auto mt-3 border border-[#E5E5E0] rounded">
          <table className="w-full text-[13px]">
            <thead className="bg-[#FAFAF8] text-start text-[12px] text-[#6B6B6B]"><tr><th className="p-2.5 font-semibold">{tx("s.LanguagesSettings.language")}</th><th className="p-2.5 font-semibold">{tx("s.LanguagesSettings.code")}</th><th className="p-2.5 font-semibold">{tx("s.LanguagesSettings.covers")}</th><th className="p-2.5 font-semibold">{tx("s.LanguagesSettings.source")}</th><th className="p-2.5 font-semibold">{tx("s.LanguagesSettings.offered")}</th><th className="p-2.5" /></tr></thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.id} className="border-t border-[#F0F0EB]">
                  <td className="p-2.5 font-medium text-[#171717]" lang={r.id}>{r.label}{r.dir === 'rtl' && <span className="ms-2 text-[11px] text-[#6B6B6B]">{tx("s.LanguagesSettings.rightToLeft")}</span>}</td>
                  <td className="p-2.5 font-mono text-[12px] text-[#525252]">{r.id}</td>
                  <td className="p-2.5 w-52"><div className="flex items-center gap-2"><div className="h-1.5 flex-1 rounded-full bg-[#E5E5E0] overflow-hidden"><div className="h-full" style={{ width: `${r.coverage}%`, background: r.coverage >= 95 ? '#2F7D5A' : r.coverage >= 60 ? '#B7791F' : '#C84A4A' }} /></div><span className="text-[12px] tabular-nums">{r.coverage}%</span></div><div className="text-[11px] text-[#6B6B6B]">{r.translated.toLocaleString(loc())} of {r.total.toLocaleString(loc())} texts</div></td>
                  <td className="p-2.5 text-[12px]">{r.id === 'en' ? tx("s.LanguagesSettings.theOriginal") : r.machine ? <span className="text-[#8F6200] font-semibold">{tx("s.LanguagesSettings.machineTranslated")}</span> : r.overrides ? tx("s.LanguagesSettings.reviewedOnThePlatform", { overrides: r.overrides }) : tx("s.LanguagesSettings.supplied")}</td>
                  <td className="p-2.5">{r.id === 'en' ? tx("s.LanguagesSettings.always") : <button className={btn2} disabled={!!busy} onClick={() => toggle(r)}>{r.enabled ? tx("s.LanguagesSettings.on") : tx("s.LanguagesSettings.off")}</button>}</td>
                  <td className="p-2.5 text-end whitespace-nowrap">
                    {r.id !== 'en' && <>
                      <button className={`${btn2} me-2`} disabled={!!busy} onClick={() => download(r.id)}>{tx("s.LanguagesSettings.download")}</button>
                      <button className={`${btn2} me-2`} disabled={!!busy} onClick={() => { setTarget(r.id); file.current?.click(); }}>{tx("s.LanguagesSettings.upload")}</button>
                      {r.overrides > 0 && <button className={btn2} disabled={!!busy} onClick={() => reset(r)}>{tx("s.LanguagesSettings.removeCorrections")}</button>}
                    </>}
                  </td>
                </tr>
              ))}
              {rows === null && <tr><td className="p-3 text-[#6B6B6B]" colSpan={6}>{tx("s.LanguagesSettings.loading")}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">{tx("s.LanguagesSettings.addALanguage")}</h2>
        <p className="text-[13px] text-[#525252] mt-1 max-w-3xl">{tx("s.LanguagesSettings.typeItsCodeForExample")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input className={`${input} w-40 font-mono`} aria-label={tx("s.LanguagesSettings.languageCode")} placeholder={tx("s.LanguagesSettings.eGSw")} maxLength={11} value={newCode} onChange={(e) => setNewCode(e.target.value.trim())} />
          {newCode && validLanguageId(newCode) && <span className="text-[12px] text-[#525252]">{languageInfo(newCode).label}</span>}
          <button className={btn2} disabled={!!busy || !validLanguageId(newCode) || newCode === 'en'} onClick={() => { setTarget(newCode); file.current?.click(); }}>{tx("s.LanguagesSettings.uploadTranslations")}</button>
          {newCode && newCode !== 'en' && validLanguageId(newCode) && <button className={btn2} disabled={!!busy} onClick={() => download(newCode)}>{tx("s.LanguagesSettings.downloadABlankFile")}</button>}
        </div>
      </div>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? 'text-[#2A7553]' : 'text-[#BC3F3F]'}`}>{msg.text}</p>}
    </div>
  );
};
