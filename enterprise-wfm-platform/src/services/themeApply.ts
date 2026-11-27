/**
 * Puts an organisation's theme, and the person's own display choices, on the page: the brand colour as CSS variables, the font, light or dark mode, high contrast, text size,
 * the page title, and the logo for the header and the sign-in page. The last theme is kept on the device so the next visit (and the sign-in page) starts in the right colours
 * instead of flashing the default. With nothing chosen nothing is overridden, so the interface is exactly today's.
 */
import { useEffect, useState } from 'react';
import { setOrgLanguage } from '../i18n';
import { BUILT_IN_BRAND, cssVars, NO_PERSONAL, resolveDisplay, type FontId, type ModeId, type Personal, type SizeId } from './theme';

export interface Applied { brand: string | null; font: FontId; productName: string | null; logo: string | null; mode: ModeId; textSize: SizeId; language: string | null }
export const NO_THEME: Applied = { brand: null, font: 'inter', productName: null, logo: null, mode: 'light', textSize: 'comfortable', language: null };

const KEY = 'wfm_theme', LOGO_KEY = 'wfm_theme_logo', PERSONAL_KEY = 'wfm_personal_display', DEFAULT_TITLE = 'AgnoWFM';
const VARS = ['--brand', '--brand-hover', '--on-brand', '--primary', '--ring'];
let current: Applied = NO_THEME;
let personal: Personal = readPersonal();
const listeners = new Set<() => void>();

function readPersonal(): Personal {
  try { const raw = localStorage.getItem(PERSONAL_KEY); if (raw) return { ...NO_PERSONAL, ...JSON.parse(raw) }; } catch { /* unreadable: no personal choices */ }
  return NO_PERSONAL;
}
const media = (q: string) => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false);

/** What applies now, for the screens that need to know (the preview, a chart that reads the mode). */
export function resolvedDisplay() {
  return resolveDisplay(current, personal, { systemDark: media('(prefers-color-scheme: dark)'), systemHighContrast: media('(prefers-contrast: more)') });
}

function paint() {
  const root = document.documentElement;
  const d = resolvedDisplay();
  for (const v of VARS) root.style.removeProperty(v);                      // clear what an earlier theme set, so switching organisation never keeps its colours
  for (const [k, v] of Object.entries(cssVars({ brand: current.brand }, d.dark))) root.style.setProperty(k, v);
  const set = (name: string, on: string | null) => { if (on) root.setAttribute(name, on); else root.removeAttribute(name); };
  set('data-mode', d.dark ? 'dark' : null);
  set('data-contrast', d.high ? 'high' : null);
  set('data-size', d.size === 'comfortable' ? null : d.size);
  set('data-font', current.font === 'inter' ? null : current.font);
  document.title = current.productName || DEFAULT_TITLE;
  listeners.forEach((l) => l());
}

export function applyTheme(t: Partial<Applied>, remember = true): void {
  current = { ...NO_THEME, ...t, brand: t.brand && t.brand.toLowerCase() !== BUILT_IN_BRAND ? t.brand : null };
  paint();
  setOrgLanguage(current.language);                  // the organisation's language, unless the person chose their own
  if (remember) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ brand: current.brand, font: current.font, productName: current.productName, mode: current.mode, textSize: current.textSize, language: current.language }));
      if (current.logo) localStorage.setItem(LOGO_KEY, current.logo); else localStorage.removeItem(LOGO_KEY);
    } catch { /* storage full or off: the theme still applies for this visit */ }
  }
}

/** At start-up, before anything is drawn: the theme from the last visit. */
export function applyStoredTheme(): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) applyTheme({ ...JSON.parse(raw), logo: localStorage.getItem(LOGO_KEY) }, false); else paint();
  } catch { /* an unreadable stored theme is ignored */ }
  // "match the computer" follows the computer when it changes (sunset, a switch in system settings) without a reload
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    for (const q of ['(prefers-color-scheme: dark)', '(prefers-contrast: more)']) window.matchMedia(q).addEventListener?.('change', () => paint());
  }
}

/** Signing out or leaving an organisation: back to the default look until the next theme arrives. */
export function clearTheme(): void {
  try { localStorage.removeItem(KEY); localStorage.removeItem(LOGO_KEY); } catch { /* ignore */ }
  applyTheme(NO_THEME, false);
}

export const currentTheme = () => current;

// ---------------------------------------------------------------- the person's own choices (kept on this device)

export const getPersonal = (): Personal => personal;
export function setPersonal(next: Partial<Personal>): void {
  personal = { ...personal, ...next };
  try { localStorage.setItem(PERSONAL_KEY, JSON.stringify(personal)); } catch { /* not kept: still applies for this visit */ }
  paint();
}

/** The applied theme, for the parts of the screen that show the logo or product name. */
export function useAppTheme(): Applied {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return current;
}

/** The person's own display choices, and what applies now. */
export function usePersonal() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { personal, resolved: resolvedDisplay(), set: setPersonal };
}
