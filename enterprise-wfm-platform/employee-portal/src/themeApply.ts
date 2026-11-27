/**
 * Puts the organisation's theme and the person's own display choices on the employee portal: the accent colour (the portal's blue until the organisation chooses its own), the font,
 * light or dark mode, high contrast, text size, the page title and the logo. Same rules as the admin app (theme.ts); the portal's accent is its own set of colour variables.
 * With nothing chosen nothing is overridden, so the portal looks as it always has.
 */
import { useEffect, useState } from 'react';
import { setOrgLanguage } from './i18n';
import { BUILT_IN_BRAND, brandForDark, cssVars, hoverOf, mix, NO_PERSONAL, onBrand, resolveDisplay, type FontId, type ModeId, type Personal, type SizeId } from './theme';

export interface Applied { brand: string | null; font: FontId; productName: string | null; logo: string | null; mode: ModeId; textSize: SizeId; language: string | null }
export const NO_THEME: Applied = { brand: null, font: 'inter', productName: null, logo: null, mode: 'light', textSize: 'comfortable', language: null };

const KEY = 'wfm_theme', LOGO_KEY = 'wfm_theme_logo', PERSONAL_KEY = 'wfm_personal_display', DEFAULT_TITLE = 'AgnoWFM';
const PORTAL_BLUE = '#2458a8';
const VARS = ['--brand', '--brand-hover', '--on-brand', '--primary', '--ring', '--color-accent', '--color-accent-dark', '--color-accent-bg'];
let current: Applied = NO_THEME;
let personal: Personal = readPersonal();
const listeners = new Set<() => void>();

function readPersonal(): Personal {
  try { const raw = localStorage.getItem(PERSONAL_KEY); if (raw) return { ...NO_PERSONAL, ...JSON.parse(raw) }; } catch { /* unreadable: no personal choices */ }
  return NO_PERSONAL;
}
const media = (q: string) => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false);

export function resolvedDisplay() {
  return resolveDisplay(current, personal, { systemDark: media('(prefers-color-scheme: dark)'), systemHighContrast: media('(prefers-contrast: more)') });
}

/** The portal's accent colours: its own blue unless the organisation chose a brand colour; lightened on a dark page. Empty when nothing needs overriding. */
export function accentVars(brand: string | null, dark: boolean): Record<string, string> {
  const custom = !!brand && brand.toLowerCase() !== BUILT_IN_BRAND;
  if (!dark) return custom ? { '--color-accent': brand!, '--color-accent-dark': hoverOf(brand!), '--color-accent-bg': mix(brand!, '#ffffff', 0.9) } : {};
  const a = brandForDark(custom ? brand : PORTAL_BLUE);
  return { '--color-accent': a, '--color-accent-dark': mix(a, '#ffffff', 0.12), '--color-accent-bg': mix(a, '#121212', 0.82), '--on-brand': onBrand(a) };
}

function paint() {
  const root = document.documentElement;
  const d = resolvedDisplay();
  for (const v of VARS) root.style.removeProperty(v);
  for (const [k, v] of Object.entries({ ...cssVars({ brand: current.brand }, d.dark), ...accentVars(current.brand, d.dark) })) root.style.setProperty(k, v);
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
    } catch { /* storage full or off */ }
  }
}

export function applyStoredTheme(): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) applyTheme({ ...JSON.parse(raw), logo: localStorage.getItem(LOGO_KEY) }, false); else paint();
  } catch { /* ignored */ }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    for (const q of ['(prefers-color-scheme: dark)', '(prefers-contrast: more)']) window.matchMedia(q).addEventListener?.('change', () => paint());
  }
}

export const getPersonal = (): Personal => personal;
export function setPersonal(next: Partial<Personal>): void {
  personal = { ...personal, ...next };
  try { localStorage.setItem(PERSONAL_KEY, JSON.stringify(personal)); } catch { /* not kept */ }
  paint();
}

export function useAppTheme(): Applied {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return current;
}
export function usePersonal() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { personal, resolved: resolvedDisplay(), set: setPersonal };
}

/** Loads the signed-in organisation's theme from the gateway. */
export function reloadOrgTheme(api: <T>(path: string) => Promise<T>): () => void {
  let live = true;
  api<{ effective: { brand: string | null; font: FontId; productName: string | null; mode: ModeId; textSize: SizeId; language: string }; logo: string | null }>('/theme').then((t) => {
    if (live) applyTheme({ brand: t.effective.brand, font: t.effective.font, productName: t.effective.productName, mode: t.effective.mode, textSize: t.effective.textSize, language: t.effective.language, logo: t.logo });
  }).catch(() => {});
  return () => { live = false; };
}
