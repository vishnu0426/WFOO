/** Pure helpers for the allocation adjustment: no database. */
import type { Daily, Rec } from './service.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The people needed, multiplied by a factor above 1 (rounded up to whole people); volumes and service figures are untouched. */
export function scaleStaffing(r: { records: Rec[]; daily: Daily[] }, f: number): { records: Rec[]; daily: Daily[] } {
  const up = (n: number) => (n > 0 ? Math.ceil(n * f - 1e-9) : n);
  return {
    records: r.records.map((x) => ({ ...x, required: up(x.required), base: up(x.base) })),
    daily: r.daily.map((d) => ({ ...d, ...(d.peakRequired !== undefined ? { peakRequired: up(d.peakRequired) } : {}), ...(d.agentHours !== undefined ? { agentHours: r2(d.agentHours * f) } : {}) })),
  };
}

/** The time one contact takes an agent: for chat, messaging and SMS a person holds several at once, each slower than a lone one (handling time / (concurrency x chat efficiency)), the same conversion staffing.py makes. */
export function effectiveAht(q: { channel: string; concurrency: number }, aht: number, chatEfficiency: number): number {
  return ['chat', 'messaging', 'sms'].includes(q.channel) && q.concurrency > 1 ? aht / (q.concurrency * (chatEfficiency > 0 ? chatEfficiency : 0.85)) : aht;
}
