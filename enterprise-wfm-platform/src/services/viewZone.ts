/** Whether the forecasting screens show interval times on the group's clock (default) or on the viewer's own: remembered between visits and shared by every screen that asks. */
import { useSyncExternalStore } from 'react';

const KEY = 'wfm_view_zone';
const listeners = new Set<() => void>();
const read = (): 'group' | 'mine' => { try { return localStorage.getItem(KEY) === 'mine' ? 'mine' : 'group'; } catch { return 'group'; } };
export function setViewZone(v: 'group' | 'mine') { try { localStorage.setItem(KEY, v); } catch { /* the choice just is not remembered */ } listeners.forEach((l) => l()); }
export function useViewZone(): 'group' | 'mine' {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, read, () => 'group');
}
/** The viewer's own time zone (the browser's). */
export function myZone(): string { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }
