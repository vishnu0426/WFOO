/**
 * The translation catalogues the apps download. A catalogue is the English text with its translation, one JSON file per language shipped with the gateway
 * (backend/gateway/i18n/<language>.json: { "_meta": {...}, "strings": { key: text } }), plus any translations added or corrected on the platform (wfm.i18n_overrides), which win.
 * English (backend/gateway/i18n/en.json, built by scripts/i18n-build.ts from every app's text) is the source: coverage is how much of it a language has.
 * Keys start with a.  (the administrator app), p.  (the employee portal) or m.  (the phone app); keys with none of those are shared.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { languageInfo, validLanguageId } from './languages.ts';

// the database is loaded when a function needs it, so the checks that do not need one can run (and be tested) without one
const raw = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await import('../db.ts')).raw<T>(sql, params);
const DIR = path.resolve(import.meta.dirname, '../../i18n');
export interface Meta { machine?: boolean; engine?: string; generated?: string }
interface File { _meta?: Meta; strings: Record<string, string> }

const cache = new Map<string, { mtime: number; file: File }>();
function readFile(lang: string): File | null {
  const p = path.join(DIR, `${lang}.json`);
  try {
    const st = fs.statSync(p);
    const have = cache.get(lang);
    if (have && have.mtime === st.mtimeMs) return have.file;
    const file = JSON.parse(fs.readFileSync(p, 'utf8')) as File;
    cache.set(lang, { mtime: st.mtimeMs, file });
    return file;
  } catch { return null; }
}

export const english = (): Record<string, string> => readFile('en')?.strings ?? {};
const fileLanguages = (): string[] => { try { return fs.readdirSync(DIR).filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?\.json$/.test(f)).map((f) => f.slice(0, -5)); } catch { return []; } };

async function overrides(lang?: string): Promise<{ lang: string; key: string; value: string }[]> {
  return lang ? raw<any>('SELECT lang, key, value FROM wfm.i18n_overrides WHERE lang = $1', [lang]) : raw<any>('SELECT lang, key, value FROM wfm.i18n_overrides');
}

/** A language's strings: the file, then the platform's own translations on top. */
export async function catalogue(lang: string): Promise<Record<string, string>> {
  if (lang === 'en') return english();
  const base = { ...(readFile(lang)?.strings ?? {}) };
  for (const o of await overrides(lang)) base[o.key] = o.value;
  return base;
}

export const versionOf = (strings: Record<string, string>) => crypto.createHash('sha1').update(JSON.stringify(strings)).digest('hex').slice(0, 16);

/** Only the keys an app uses: its own prefix plus the shared ones. */
export function forApps(strings: Record<string, string>, apps: string[]): Record<string, string> {
  const own = new Set(apps);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(strings)) {
    const m = /^([apms])\./.exec(k);
    if (!m || own.has(m[1])) out[k] = v;
  }
  return out;
}

export interface LanguageRow { id: string; label: string; dir: 'ltr' | 'rtl'; coverage: number; machine: boolean; enabled: boolean; translated: number; total: number; overrides: number }

/** Every language that has a catalogue (a file or platform translations), with coverage of the English source. */
export async function languages(): Promise<LanguageRow[]> {
  const en = english();
  const total = Object.keys(en).length || 1;
  const all = await overrides();
  const ids = new Set<string>(['en', ...fileLanguages(), ...all.map((o) => o.lang)]);
  const flags = new Map((await raw<any>('SELECT lang, enabled FROM wfm.i18n_languages')).map((r) => [r.lang as string, !!r.enabled]));
  const rows: LanguageRow[] = [];
  for (const id of ids) {
    if (!validLanguageId(id)) continue;
    const file = id === 'en' ? null : readFile(id);
    const mine = all.filter((o) => o.lang === id);
    const have = new Set<string>([...Object.keys(file?.strings ?? {}), ...mine.map((o) => o.key)]);
    const translated = id === 'en' ? total : [...have].filter((k) => k in en).length;
    const info = languageInfo(id);
    rows.push({ id, label: info.label, dir: info.dir, coverage: Math.min(100, Math.round((translated / total) * 100)), machine: !!file?._meta?.machine && mine.length === 0, enabled: id === 'en' ? true : flags.get(id) ?? true, translated, total, overrides: mine.length });
  }
  return rows.sort((a, b) => (a.id === 'en' ? -1 : b.id === 'en' ? 1 : a.label.localeCompare(b.label)));
}

/** The {placeholders} in a text, sorted: a translation must keep exactly the ones the English has. */
export const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

/**
 * Check a set of translations before they are saved: the key exists in the English source, the text is not empty or huge, and the {placeholders} match.
 * Plural forms (key_one, key_other, ...) are checked against their base key. Returns what is acceptable and what was left out, with why.
 */
export function checkTranslations(input: Record<string, unknown>): { ok: Record<string, string>; rejected: { key: string; why: string }[] } {
  const en = english();
  const ok: Record<string, string> = {}, rejected: { key: string; why: string }[] = [];
  const stem = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');
  const plurals = new Map<string, string>();                          // key_one / key_other in English: any other form (key_few) is allowed for the same key
  for (const [k, v] of Object.entries(en)) if (stem(k) !== k && !plurals.has(stem(k))) plurals.set(stem(k), v);
  for (const [key, v] of Object.entries(input)) {
    const base = en[key] ?? en[stem(key)] ?? plurals.get(stem(key));
    if (base === undefined) { rejected.push({ key, why: 'not a text we have' }); continue; }
    if (typeof v !== 'string' || !v.trim()) { rejected.push({ key, why: 'empty' }); continue; }
    if (v.length > 2000) { rejected.push({ key, why: 'too long' }); continue; }
    if (!/_(zero|one|two|few|many|other)$/.test(key) && holes(v) !== holes(base)) { rejected.push({ key, why: `the {placeholders} must be ${holes(base) || 'none'}` }); continue; }
    ok[key] = v;
  }
  return { ok, rejected };
}

export async function languageExists(id: string): Promise<boolean> {
  if (id === 'en') return true;
  return validLanguageId(id) && (await languages()).some((l) => l.id === id && l.enabled);
}
