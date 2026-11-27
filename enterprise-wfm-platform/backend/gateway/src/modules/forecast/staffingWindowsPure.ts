/** Hours-not-forecast and minimum-staffing windows laid over the staffing a forecast needs. Pure: no database. */
import type { Rec } from './service.ts';

export interface StaffingWindow { kind: 'DEFAULT' | 'FLOOR'; dow: number; startSlot: number; endSlot: number; headcount: number }

/**
 * Put the windows over the staffing the forecast needs. In a DEFAULT window the forecast is ignored and the window's headcount is planned (a slot with no forecast row gets one);
 * in a FLOOR window the plan is the larger of the forecast's need and the floor. Only days the forecast has rows for are touched, so a short forecast does not grow days.
 */
export function applyStaffingWindows(records: Rec[], windows: StaffingWindow[]): Rec[] {
  if (!windows.length || !records.length) return records;
  const dowOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days = [...new Set(records.map((r) => r.day))];
  const at = new Map(records.map((r) => [`${r.day}|${r.slot}`, r]));
  const out = [...records];
  for (const day of days) {
    const dw = dowOf(day);
    for (const w of windows) {
      if (w.dow !== dw) continue;
      for (let slot = w.startSlot; slot < w.endSlot; slot++) {
        const k = `${day}|${slot}`;
        let r = at.get(k);
        if (!r) { r = { day, slot, volume: 0, aht: 0, p10: 0, p90: 0, edited: false, required: 0, base: 0, sl: 1, occ: 0, warn: false }; at.set(k, r); out.push(r); }
        if (w.kind === 'DEFAULT') { r.required = w.headcount; r.base = w.headcount; r.fixed = 'DEFAULT'; r.warn = false; }
      }
    }
    for (const w of windows) {            // a floor lifts what the forecast needs, including inside a default window's hours only if it asks for more
      if (w.kind !== 'FLOOR' || w.dow !== dw) continue;
      for (let slot = w.startSlot; slot < w.endSlot; slot++) {
        const r = at.get(`${day}|${slot}`)!;
        if (r.required < w.headcount) { r.required = w.headcount; if (r.fixed !== 'DEFAULT') r.fixed = 'FLOOR'; }
      }
    }
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.slot - b.slot));
}

