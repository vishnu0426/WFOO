/**
 * Languages. A small translation layer with no dependency: screens ask for text by key, tr('LoginView.signIn'), and get it in the person's language, falling back to English for any
 * text not translated yet, so a half-translated screen is still complete. Values can hold {name} placeholders, and a key can have _one / _other (and _few, _many, ...) forms
 * chosen by the language's own plural rules (Intl.PluralRules) when you pass { count }.
 *
 * English is bundled. Every other language is fetched from the gateway (/api/v1/i18n/<language>) the first time it is chosen and kept on the device, so adding a language, or
 * correcting a translation, never needs the app rebuilt. Arabic, Hebrew, Persian and Urdu switch the page to right-to-left.
 *
 * Which language: the person's own choice (kept on the device), else the one their organisation chose (Appearance), else the browser's, else English.
 * Messages that come from the server (errors, audit text) are still English: translating those is a separate piece of work.
 */
import { useEffect, useState } from 'react';
import { en } from './en';
import { KNOWN_LANGUAGES, languageInfo, validLanguageId, type LanguageInfo } from './languages';

export type { LanguageInfo };
export { KNOWN_LANGUAGES, languageInfo };
const STORE = 'wfm_lang', CACHE = 'wfm_i18n:', LIST = 'wfm_i18n_languages';

/** What the server says it has: each language with how much of the product it covers. */
export interface Available extends LanguageInfo { coverage: number; machine: boolean }

const catalogs: Record<string, Record<string, string>> = { en };
export const registerCatalog = (lang: string, strings: Record<string, string>) => { catalogs[lang] = { ...(catalogs[lang] ?? {}), ...strings }; };

/** The language to start in: what the person chose, else the organisation's, else the browser's, else English. Only languages in `have` are considered when it is given. */
export function pickLanguage(stored: string | null, browser: readonly string[] = [], org: string | null = null, have?: readonly string[]): string {
  const ok = (id: string | null | undefined): id is string => !!id && validLanguageId(id) && (!have || have.includes(id));
  if (ok(stored)) return stored;
  if (ok(org)) return org;
  for (const b of browser) {
    const full = b.replace('_', '-'), base = full.toLowerCase().split('-')[0];
    for (const c of have ? [full, base] : [base]) if (ok(c)) return c;       // a regional variant (pt-BR) only when the server has that exact catalogue
  }
  return 'en';
}

let current = 'en';
let orgLanguage: string | null = null;
let available: Available[] = [{ ...languageInfo('en'), coverage: 100, machine: false }];
const host = globalThis as any;
const listeners = new Set<() => void>();
let loadedStamp = 0;                         // bumps when a catalogue arrives, so the screens draw again with the new text

type Vars = Record<string, string | number | boolean | null | undefined>;

/** The text for a key in a language, with {placeholders} filled in and the right plural form for { count }. English is the fallback, then the key itself. */
export function translate(lang: string, key: string, vars?: Vars): string {
  const cat = catalogs[lang] ?? {}, base = catalogs.en;
  let k = key;
  if (vars && typeof vars.count === 'number') {
    const form = new Intl.PluralRules(lang).select(vars.count);
    k = [`${key}_${form}`, `${key}_other`, key].find((c) => c in cat || c in base) ?? key;
  }
  const raw = cat[k] ?? base[k] ?? cat[key] ?? base[key] ?? key;
  // a value that is nothing on screen (undefined, null, false) stays nothing, as it did when the text sat in the screen
  return vars ? raw.replace(/\{(\w+)\}/g, (m, name) => { if (!(name in vars)) return m; const v = vars[name]; return v === undefined || v === null || v === false ? '' : String(v); }) : raw;
}

export const t = (key: string, vars?: Vars) => translate(current, key, vars);
/** Like t(), for text that may not have a key yet: the fallback is shown when there is none. */
export const tOr = (key: string, fallback: string, vars?: Vars) => (key in (catalogs[current] ?? {}) || key in catalogs.en ? translate(current, key, vars) : fallback);
/** Text kept in a module-level list (a tab, a menu): looked up by its English wording, so the list can stay a plain constant and it still follows the language. */
export const tx = (text: string): string => (typeof text === 'string' && text ? tOr('x.' + text, text) : text);
export const getLanguage = () => current;
export const directionOf = (lang: string): 'ltr' | 'rtl' => languageInfo(lang).dir;

function paint() {
  const doc = host.document;
  if (!doc) return;
  doc.documentElement.lang = current;
  doc.documentElement.dir = directionOf(current);
}
const notify = () => listeners.forEach((l) => l());

function readCache(lang: string): { version: string; strings: Record<string, string> } | null {
  try { const raw = host.localStorage?.getItem(CACHE + lang); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

/** Fetches a language's catalogue from the gateway (unless the device already has the current one) and puts it in use. */
export async function loadLanguage(lang: string): Promise<void> {
  if (lang === 'en' || !host.fetch) return;
  const cached = readCache(lang);
  if (cached && !catalogs[lang]) { registerCatalog(lang, cached.strings); loadedStamp++; notify(); }          // from this device at once, then checked against the server
  try {
    const res = await host.fetch(`/api/v1/i18n/${encodeURIComponent(lang)}?apps=a`, { headers: cached ? { 'If-None-Match': cached.version } : {} });
    if (res.status === 304 || !res.ok) return;
    const body = await res.json() as { version: string; strings: Record<string, string> };
    catalogs[lang] = body.strings; loadedStamp++;
    try { host.localStorage?.setItem(CACHE + lang, JSON.stringify(body)); } catch { /* storage full: still in use for this visit */ }
    if (current === lang) notify();
  } catch { /* offline: whatever the device has, then English */ }
}

/** The languages the server offers, with coverage. English alone until the answer arrives. */
export async function loadAvailable(): Promise<Available[]> {
  try {
    const res = await host.fetch?.('/api/v1/i18n/languages');
    if (res?.ok) { available = (await res.json()).languages as Available[]; try { host.localStorage?.setItem(LIST, JSON.stringify(available)); } catch { /* ignore */ } notify(); }
  } catch { /* keep what we have */ }
  return available;
}
export const availableLanguages = () => available;

export function setLanguage(id: string, remember = true): void {
  current = validLanguageId(id) ? id : 'en';
  paint();
  if (remember) { try { host.localStorage?.setItem(STORE, current); } catch { /* not kept: still applies for this visit */ } }
  notify();
  void loadLanguage(current);
}
export const hasPersonalLanguage = () => { try { return !!host.localStorage?.getItem(STORE); } catch { return false; } };
/** Back to the organisation's choice (or the browser's): the person's own choice is forgotten. */
export function clearPersonalLanguage(): void {
  try { host.localStorage?.removeItem(STORE); } catch { /* ignore */ }
  const nav = host.navigator;
  setLanguage(pickLanguage(null, nav ? nav.languages ?? [nav.language] : [], orgLanguage), false);
}

/** The organisation's language (Appearance): used unless the person chose their own. */
export function setOrgLanguage(id: string | null): void {
  orgLanguage = id && validLanguageId(id) ? id : null;
  if (!hasPersonalLanguage() && orgLanguage && orgLanguage !== current) setLanguage(orgLanguage, false);
}

/** At start-up, before anything is drawn. */
export function initLanguage(): void {
  try { const l = host.localStorage?.getItem(LIST); if (l) available = JSON.parse(l); } catch { /* ignore */ }
  let stored: string | null = null;
  try { stored = host.localStorage?.getItem(STORE) ?? null; } catch { /* ignore */ }
  const nav = host.navigator;
  setLanguage(pickLanguage(stored, nav ? nav.languages ?? [nav.language] : [], null), false);
  void loadAvailable();
}

/** For a component that shows translated text: it draws again when the language (or its catalogue) changes. */
export function useT() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { t, lang: current, setLanguage, languages: available };
}

/** A key that changes when the language or its text does: put it on the app's root so every screen draws again in the new language. */
export function useLanguageKey(): string {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return `${current}:${loadedStamp}`;
}
