/**
 * Release notes in the app: what has been published, what this person has already looked at, and which screens still carry a "New" tag.
 */
import { useSyncExternalStore } from 'react';
import { api } from './api';

export const AREAS = ['PAY', 'SCHEDULING', 'REPORTS', 'FORECASTING', 'ACCOUNT', 'OTHER'] as const;
export interface ReleaseItem { kind: 'NEW' | 'IMPROVED' | 'FIXED'; title: string; body: string; screen: string; area?: (typeof AREAS)[number]; highlight?: boolean }
export interface Release { id: string; version: string; title: string; summary: string; checks: { text: string; screen: string }[]; items: ReleaseItem[]; publishedAt: string; pdfUrl: string }
interface State {
  releases: Release[]; seen: Set<string>; email: { off: boolean } | null;
  /** the screens in this person's menu ("module" or "module/screen"); changes about other screens are not shown to them */
  visible: Set<string> | null;
}

const TAG_DAYS = 30;

// the button in a release email arrives as ?news=1; remembered here because signing in comes first and may change the address
const ASKED = 'wfm_open_news';
if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('news')) sessionStorage.setItem(ASKED, '1');
/** True once, when the person followed that button. */
export function takeNewsRequest(): boolean {
  const asked = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(ASKED) === '1';
  if (asked) sessionStorage.removeItem(ASKED);
  return asked;
}
const empty: State = { releases: [], seen: new Set(), email: null, visible: null };
let state: State = empty;
let owner = '';
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
export const useReleases = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);

export async function loadReleases(userId: string) {
  if (owner !== userId) { owner = userId; set({ releases: [], seen: new Set(), email: null }); }
  try {
    const r = await api<{ releases: Release[]; seen: string[]; email: { off: boolean } | null }>('/releases');
    if (owner === userId) set({ releases: r.releases, seen: new Set(r.seen), email: r.email });
  } catch { /* the app works without release notes */ }
}

export function setVisibleScreens(screens: string[]) {
  if (state.visible && state.visible.size === screens.length && screens.every((s) => state.visible!.has(s))) return;
  set({ visible: new Set(screens) });
}

export function markSeen(keys: string[]) {
  const fresh = keys.filter((k) => !state.seen.has(k));
  if (!fresh.length) return;
  set({ seen: new Set([...state.seen, ...fresh]) });
  api('/releases/seen', { method: 'POST', body: { keys: fresh } }).catch(() => {});
}

export async function setReleaseEmail(off: boolean) {
  await api('/releases/email', { method: 'PUT', body: { off } });
  set({ email: { off } });
}

export const canShow = (s: State, item: { screen: string }) => !item.screen || !s.visible || s.visible.has(item.screen);

/** Screens that carry a "New" tag right now, each with the keys to record when it is opened. */
export function newScreens(s: State, now = Date.now()): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of s.releases) {
    if (now - new Date(r.publishedAt).getTime() > TAG_DAYS * 86_400_000) continue;
    for (const i of r.items) {
      const key = `s:${r.id}:${i.screen}`;
      if (i.kind === 'NEW' && i.screen && !s.seen.has(key)) out.set(i.screen, [...(out.get(i.screen) ?? []), key]);
    }
  }
  return out;
}
