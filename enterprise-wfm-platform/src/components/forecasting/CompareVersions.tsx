/**
 * One version of a forecast set against another, day by day: a headline in plain words, the figures side by side, and the two daily volumes on one chart.
 * `with` is the baseline (usually the live version); every difference is "this version minus the baseline".
 */
import React, { useEffect, useRef, useState } from 'react';
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { X } from 'lucide-react';
import { dayName, int, MODEL_LABEL, STATUS_LABEL, type VersionMeta } from '../../services/api';
import { horizonLabel } from '../../services/forecastLineage';
import { useApi } from './hooks';
import { useForecast } from '../../services/forecastStore';
import { Waiting } from '../common/loading';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type Side = { a: number | null; b: number | null };
export interface CompareResp {
  base: VersionMeta & { model?: string | null; wape?: number | null }; version: VersionMeta & { model?: string | null; wape?: number | null };
  adjusted: { base: number; version: number };
  overlap: { from: string; to: string; days: number } | null; onlyA: number; onlyB: number;
  summary: { volume: Side & { deltaPct: number | null }; avgAht: Side; peakRequired: Side; agentHours: Side; busiestDay: { a: { day: string; volume: number } | null; b: { day: string; volume: number } | null } };
  biggest: { day: string; delta: number; deltaPct: number | null } | null;
  rows: { day: string; a: number | null; b: number | null; delta: number | null; deltaPct: number | null }[];
  queues?: { queueId: string; name: string; a: number | null; b: number | null; delta: number | null; deltaPct: number | null; ahtA: number | null; ahtB: number | null }[];
}

const signed = (n: number, d = 0) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString(loc('en'), { maximumFractionDigits: d })}`;
const label = (v: { seq: number; status: string }) => `v${v.seq}${v.status === 'PUBLISHED' ? ' (live)' : ''}`;
const modelName = (m?: string | null) => (m ? (m === 'mixed' ? 'Mixed by queue' : MODEL_LABEL[m] ?? m) : '–');

/** The sentence at the top: what changes, by how much, and where it is biggest. */
export function headline(r: CompareResp): string {
  const me = label(r.version), base = label(r.base);
  if (!r.overlap) return `${me} and ${base} share no days, so there is nothing to compare day by day.`;
  const s = r.summary.volume, diff = (s.b ?? 0) - (s.a ?? 0);
  const days = `${r.overlap.days} day${r.overlap.days === 1 ? '' : 's'} they share`;
  const where = r.biggest ? ` They differ most on ${dayName(r.biggest.day)} (${signed(r.biggest.delta)} contacts${r.biggest.deltaPct !== null ? `, ${signed(r.biggest.deltaPct, 1)}%` : ''}).` : '';
  if (diff === 0 && !r.biggest) return `${me} and ${base} give the same volume on every one of the ${days}.`;
  if (s.deltaPct === null) return `${me} is ${signed(diff)} contacts against ${base} over the ${days}.${where}`;
  return `${me} is ${Math.abs(s.deltaPct).toLocaleString(loc('en'), { maximumFractionDigits: 1 })}% ${diff >= 0 ? 'higher' : 'lower'} than ${base} over the ${days} (${signed(diff)} contacts).${where}`;
}

export const CompareDrawer: React.FC<{ version: VersionMeta; members: VersionMeta[]; baseId: string; onBase: (id: string) => void; onClose: () => void }> = ({ version, members, baseId, onBase, onClose }) => {
  const [queueId, setQueueId] = useState('');
  const { groups } = useForecast();
  const groupQueues = groups.find((g) => g.id === version.wfmGroupId)?.queues ?? [];
  const res = useApi<CompareResp>(`/forecast/versions/${version.id}/compare?with=${baseId}${queueId ? `&queueId=${queueId}` : ''}`, [version.rev]);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const others = members.filter((m) => m.id !== version.id);
  const r = res.data;
  const row = (name: string, side: Side, fmt: (n: number) => string, unit = '') => (
    <tr key={name} className="border-t">
      <td className="px-3 py-2 text-muted-foreground">{name}</td>
      <td className="px-3 py-2 num">{side.a === null ? '–' : fmt(side.a)}</td>
      <td className="px-3 py-2 num font-medium">{side.b === null ? '–' : fmt(side.b)}</td>
      <td className="px-3 py-2 num">{side.a === null || side.b === null ? '–' : `${signed(side.b - side.a, 1)}${unit}`}</td>
    </tr>
  );
  // the overlay is the dialog: the app's Escape handler leaves role=dialog layers to themselves
  return (
    <div role="dialog" aria-modal="true" aria-label={tx("a.CompareVersions.compareV", { seq: version.seq })} className="fixed inset-0 z-40 flex justify-end bg-black/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="h-full w-full max-w-3xl space-y-4 overflow-y-auto border-s bg-background p-5 shadow-xl select-text">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold">{tx("a.CompareVersions.compareVWithAnotherVersion", { seq: version.seq })}</h2>
            <p className="text-[12px] text-muted-foreground">{version.name} · {STATUS_LABEL[version.status]} · {horizonLabel(version.fromDay, version.toDay)}</p>
          </div>
          <button ref={closeRef} onClick={onClose} aria-label={tx("a.CompareVersions.close")} className="rounded p-1 hover:bg-surface"><X className="size-4" /></button>
        </div>

        <label className="flex items-center gap-2 text-[13px]">
          <span className="text-subtle-foreground">{tx("a.CompareVersions.compareWith")}</span>
          <select value={baseId} onChange={(e) => onBase(e.target.value)} aria-label={tx("a.CompareVersions.compareWith")} className="h-9 max-w-full rounded-md border bg-background px-2">
            {others.map((m) => <option key={m.id} value={m.id}>{`v${m.seq} · ${STATUS_LABEL[m.status]}${m.status === 'PUBLISHED' ? ' (live)' : ''} · ${m.name}`}</option>)}
          </select>
        </label>

        {groupQueues.length > 1 && (
          <label className="flex items-center gap-2 text-[13px]">
            <span className="text-subtle-foreground">Queue</span>
            <select value={queueId} onChange={(e) => setQueueId(e.target.value)} aria-label="Queue" className="h-9 max-w-full rounded-md border bg-background px-2">
              <option value="">All queues together</option>
              {groupQueues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
            </select>
          </label>)}

        {res.error && !r && <p className="text-[13px] text-critical" role="alert">{res.error}</p>}
        {!r && !res.error && <Waiting what="the comparison" shape="table" reload={res.reload} />}
        {r && (
          <>
            <p className="rounded-lg border bg-surface px-4 py-3 text-[14px]" role="status" data-testid="compare-headline">{headline(r)}</p>
            {r.overlap && (r.onlyA > 0 || r.onlyB > 0) && (
              <p className="text-[12px] text-muted-foreground">{tx("a.CompareVersions.totalsCountOnlyTheDays", { days: r.overlap.days })}{horizonLabel(r.overlap.from, r.overlap.to)}).{r.onlyA > 0 ? ` ${label(r.base)} has ${r.onlyA} more day${r.onlyA === 1 ? '' : 's'}.` : ''}{r.onlyB > 0 ? ` ${label(r.version)} has ${r.onlyB} more day${r.onlyB === 1 ? '' : 's'}.` : ''}</p>)}

            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-[13px]">
                <thead className="bg-surface text-start text-[12px] text-subtle-foreground">
                  <tr><th className="px-3 py-2 font-medium" /><th className="px-3 py-2 font-medium">{label(r.base)}</th><th className="px-3 py-2 font-medium">{label(r.version)}</th><th className="px-3 py-2 font-medium">{tx("a.CompareVersions.difference")}</th></tr>
                </thead>
                <tbody>
                  {row('Contacts (shared days)', r.summary.volume, int)}
                  <tr className="border-t"><td className="px-3 py-2 text-muted-foreground">{tx("a.CompareVersions.busiestDay")}</td><td className="px-3 py-2 num">{r.summary.busiestDay.a ? `${dayName(r.summary.busiestDay.a.day)} · ${int(r.summary.busiestDay.a.volume)}` : '–'}</td><td className="px-3 py-2 num font-medium">{r.summary.busiestDay.b ? `${dayName(r.summary.busiestDay.b.day)} · ${int(r.summary.busiestDay.b.volume)}` : '–'}</td><td className="px-3 py-2 num">–</td></tr>
                  {row('Average handle time', r.summary.avgAht, (n) => `${n} s`, ' s')}
                  {row('Peak agents needed', r.summary.peakRequired, String)}
                  {row('Agent hours', r.summary.agentHours, (n) => int(n))}
                  <tr className="border-t"><td className="px-3 py-2 text-muted-foreground">{tx("a.CompareVersions.adjustedIntervals")}</td><td className="px-3 py-2 num">{int(r.adjusted.base)}</td><td className="px-3 py-2 num font-medium">{int(r.adjusted.version)}</td><td className="px-3 py-2 num">{signed(r.adjusted.version - r.adjusted.base)}</td></tr>
                  <tr className="border-t"><td className="px-3 py-2 text-muted-foreground">{tx("a.CompareVersions.model")}</td><td className="px-3 py-2">{modelName(r.base.model)}</td><td className="px-3 py-2 font-medium">{modelName(r.version.model)}</td><td className="px-3 py-2">{r.base.model === r.version.model ? tx("a.CompareVersions.same") : tx("a.CompareVersions.different")}</td></tr>
                  <tr className="border-t"><td className="px-3 py-2 text-muted-foreground">{tx("a.CompareVersions.typicalDailyMissWape")}</td><td className="px-3 py-2 num">{r.base.wape == null ? '–' : `${(r.base.wape * 100).toFixed(1)}%`}</td><td className="px-3 py-2 num font-medium">{r.version.wape == null ? '–' : `${(r.version.wape * 100).toFixed(1)}%`}</td><td className="px-3 py-2 num">–</td></tr>
                </tbody>
              </table>
            </div>

            {r.rows.length > 1 && (
              <div className="h-60" aria-label={tx("a.CompareVersions.dailyVolumeOfBothVersions")}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={r.rows.map((x) => ({ ...x, label: new Date(`${x.day}T00:00:00`).toLocaleDateString(loc('en'), { month: 'short', day: 'numeric' }) }))} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--color-border)" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} minTickGap={24} />
                    <YAxis tickLine={false} axisLine={false} fontSize={12} width={48} />
                    <Tooltip formatter={(v: any) => (typeof v === 'number' ? int(v) : v)} />
                    <Legend />
                    <Line name={label(r.base)} dataKey="a" stroke="var(--color-border-strong)" strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line name={label(r.version)} dataKey="b" stroke="var(--color-chart-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>)}

            {(r.queues?.length ?? 0) > 1 && (
              <div className="overflow-auto rounded-lg border" data-testid="compare-queues">
                <table className="w-full text-[13px]">
                  <thead className="bg-surface text-start text-[12px] text-subtle-foreground"><tr><th className="px-3 py-2 font-medium">Queue (contacts on shared days)</th><th className="px-3 py-2 font-medium">{label(r.base)}</th><th className="px-3 py-2 font-medium">{label(r.version)}</th><th className="px-3 py-2 font-medium">Difference</th><th className="px-3 py-2 font-medium">Handle time</th></tr></thead>
                  <tbody>
                    {r.queues!.map((q) => (
                      <tr key={q.queueId} className={`border-t ${q.queueId === queueId ? 'bg-surface' : ''}`}>
                        <td className="px-3 py-1.5"><button type="button" className="hover:underline" onClick={() => setQueueId(q.queueId === queueId ? '' : q.queueId)}>{q.name}</button></td>
                        <td className="px-3 py-1.5 num">{q.a === null ? '–' : int(q.a)}</td><td className="px-3 py-1.5 num">{q.b === null ? '–' : int(q.b)}</td>
                        <td className={`px-3 py-1.5 num ${Math.abs(q.deltaPct ?? 0) >= 10 ? 'text-critical' : ''}`}>{q.delta === null ? '–' : `${signed(q.delta)}${q.deltaPct === null ? '' : ` (${signed(q.deltaPct, 1)}%)`}`}</td>
                        <td className="px-3 py-1.5 num">{q.ahtA ?? '–'} → {q.ahtB ?? '–'} s</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}

            <details className="rounded-lg border">
              <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium">{tx("a.CompareVersions.dayByDayDays", { length: r.rows.length })}</summary>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-surface text-start text-[12px] text-subtle-foreground"><tr><th className="px-3 py-2 font-medium">{tx("a.CompareVersions.day")}</th><th className="px-3 py-2 font-medium">{label(r.base)}</th><th className="px-3 py-2 font-medium">{label(r.version)}</th><th className="px-3 py-2 font-medium">{tx("a.CompareVersions.difference")}</th></tr></thead>
                  <tbody>
                    {r.rows.map((x) => (
                      <tr key={x.day} className="border-t"><td className="px-3 py-1.5">{dayName(x.day)}</td><td className="px-3 py-1.5 num">{x.a === null ? '–' : int(x.a)}</td><td className="px-3 py-1.5 num">{x.b === null ? '–' : int(x.b)}</td>
                        <td className={`px-3 py-1.5 num ${x.delta === null || x.delta === 0 ? 'text-subtle-foreground' : Math.abs(x.deltaPct ?? 0) >= 10 ? 'text-critical' : ''}`}>{x.delta === null ? '–' : `${signed(x.delta)}${x.deltaPct === null ? '' : ` (${signed(x.deltaPct, 1)}%)`}`}</td></tr>))}
                  </tbody>
                </table>
              </div>
            </details>
          </>)}
      </aside>
    </div>
  );
};
