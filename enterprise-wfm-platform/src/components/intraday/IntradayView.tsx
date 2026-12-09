/**
 * Intraday & RTA, live against the gateway. Layout follows the market WFM products (NICE, Verint/Calabrio, Genesys):
 *  - Live Coverage: contacts so far vs forecast, the reforecast for the rest of the day, and scheduled vs needed staff per 15 minutes.
 *  - Real-Time Adherence: who is in / out of adherence right now (actual state mapped to an activity vs the published schedule),
 *    with counts, the day's adherence %, and states that still need mapping.
 *  - Recommended Actions: plain rule-based suggestions for the coming shortfalls and surpluses. Nothing is applied automatically.
 * Nothing is seeded: every screen says what is missing and where to add it.
 */

import { Waiting, LoadFailed, StaleNote } from '../common/loading';
import React, { useEffect, useMemo, useState } from 'react';
import { ColDef, ICellRendererParams } from 'ag-grid-community';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { Activity, Adherence, AdherenceAgent, AdherenceStatus, ACTIVITY_CATEGORY_LABEL, api, BreakSuggestions, Coverage, CoverageSlot } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Grid } from '../forecasting/Grid';
import { CHART, LineChart } from '../forecasting/charts';
import { ZoneChip } from '../forecasting/ContextBar';
import { Banner, Btn, Busy, Card, Empty, Input, Kpi, KpiRow, PageHeader, Pill, Select } from '../forecasting/ui';

import { AdherenceScreen } from './AdherencePanel';
import { useTick } from './adherenceShared';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
interface IntradayViewProps { activeSubSection?: string }

const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const signed = (n: number, d = 1) => `${n > 0 ? '+' : ''}${n.toFixed(d)}`;

export const IntradayView: React.FC<IntradayViewProps> = ({ activeSubSection = 'live-coverage' }) => {
  const { group } = useForecast();
  const [day, setDay] = useState('');           // '' = today in the group's time zone
  const todayInZone = useMemo(() => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: group?.timezone || undefined }).format(new Date()); } catch { return ''; } }, [group?.timezone]);   // shown in the date box while the screen follows today
  const title = activeSubSection === 'adherence' ? 'Real-Time Adherence' : activeSubSection === 'ai-recommendations' ? 'Recommended Actions' : activeSubSection === 'break-optimizer' ? 'Break Optimizer' : 'Live Coverage';
  const sub = activeSubSection === 'adherence'
    ? 'Each person’s actual state, turned into an activity, against what the published schedule says they should be doing right now.'
    : activeSubSection === 'ai-recommendations'
      ? 'Suggestions for the coming intervals, worked out from the reforecast and the published schedule. Nothing is changed automatically.'
      : activeSubSection === 'break-optimizer'
        ? 'Moves only breaks and meals that have not started yet, to where the forecast needs the person less right now. Never touches a shift’s own start, end or paid hours.'
        : 'Contacts so far against the published forecast, the reforecast for the rest of the day, and scheduled against needed staff.';

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto bg-[#FFFFFF] p-6 space-y-6 select-none">
      <PageHeader title={title} sub={sub} badge={!day && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF5EF] text-[#2A7553] border border-[#2F7D5A]/20">{tx("a.IntradayView.today")}</span>}
        actions={activeSubSection !== 'break-optimizer' && <><Input type="date" value={day || todayInZone} onChange={(e) => setDay(e.target.value)} aria-label={tx("a.IntradayView.day")} className="w-40" />{day && <Btn onClick={() => setDay('')}>{tx("a.IntradayView.backToToday")}</Btn>}</>} />
      {group && activeSubSection !== 'break-optimizer' && <div className="flex"><ZoneChip zone={group.timezone} /></div>}
      {!group
        ? <Empty title={tx("a.IntradayView.noWfmGroupYet")}>{tx("a.IntradayView.createAWfmGroupFirst")}</Empty>
        : activeSubSection === 'adherence' ? <AdherenceScreen groupId={group.id} day={day} />
          : activeSubSection === 'ai-recommendations' ? <ActionsScreen groupId={group.id} day={day} />
            : activeSubSection === 'break-optimizer' ? <BreakOptimizerScreen groupId={group.id} />
              : <CoverageScreen groupId={group.id} day={day} />}
    </div>
  );
};

// ---------------------------------------------------------------- live coverage

const useCoverage = (groupId: string, day: string) => {
  const tick = useTick(30_000, !day);
  const res = useApi<Coverage>(`/intraday/coverage?groupId=${groupId}${day ? `&day=${day}` : ''}`, [tick, groupId, day]);
  return res;
};

const CoverageScreen: React.FC<{ groupId: string; day: string }> = ({ groupId, day }) => {
  const { go } = useForecast();
  const cov = useCoverage(groupId, day);
  const c = cov.data;
  const cols = useMemo<ColDef<CoverageSlot>[]>(() => [
    { headerName: tx("a.IntradayView.time"), field: 'time', width: 90, pinned: 'left' },
    { headerName: tx("a.IntradayView.forecast"), field: 'forecast', width: 105, type: 'rightAligned' },
    { headerName: tx("a.IntradayView.actual"), field: 'actual', width: 100, type: 'rightAligned', valueFormatter: (p) => (p.value === null ? '–' : String(p.value)) },
    { headerName: tx("a.IntradayView.vsForecast"), width: 120, type: 'rightAligned', valueGetter: (p) => (p.data && p.data.actual !== null && p.data.forecast > 0 ? ((p.data.actual - p.data.forecast) / p.data.forecast) * 100 : null), valueFormatter: (p) => (p.value === null ? '–' : `${signed(p.value, 0)}%`) },
    { headerName: tx("a.IntradayView.reforecast"), field: 'reforecast', width: 115, type: 'rightAligned', valueFormatter: (p) => (p.value === null ? '–' : String(p.value)) },
    { headerName: tx("a.IntradayView.needed"), field: 'required', width: 100, type: 'rightAligned' },
    { headerName: tx("a.IntradayView.neededNow"), field: 'requiredReforecast', width: 120, type: 'rightAligned', valueFormatter: (p) => (p.value === null ? '–' : String(p.value)) },
    { headerName: tx("a.IntradayView.scheduled"), field: 'scheduled', width: 110, type: 'rightAligned' },
    { headerName: tx("a.IntradayView.overUnder"), width: 125, type: 'rightAligned', valueGetter: (p) => (p.data ? p.data.scheduled - (p.data.requiredReforecast ?? p.data.required) : null),
      cellRenderer: (p: ICellRendererParams<CoverageSlot>) => { const v = p.value as number | null; return v === null ? null : <span className={v <= -1 ? 'text-[#BC3F3F] font-semibold' : v >= 2 ? 'text-[#8F6200] font-semibold' : 'text-[#2A7553]'}>{signed(v)}</span>; } },
  ], []);

  if (cov.loading && !c) return <Waiting what="coverage" shape="table" reload={cov.reload} />;
  if (cov.error && !c) return <LoadFailed what="coverage" error={cov.error} reload={cov.reload} />;
  if (!c) return null;
  if (c.ready === false) return <Empty title={tx("a.IntradayView.nothingToCompareYet")}>{c.reason}</Empty>;

  const slots = c.slots.slice(c.first, c.last + 1);
  const labels = slots.map((s) => s.time);
  const cur = c.slots[Math.min(95, c.nowSlot)];
  const isToday = c.nowTime !== null;
  const gapNow = cur ? cur.scheduled - (cur.requiredReforecast ?? cur.required) : 0;
  const soon = c.gaps.slice(0, 8);
  const worst = soon.reduce<{ time: string; gap: number } | null>((w, g) => (!w || g.gap < w.gap ? g : w), null);
  const vsFc = c.totals.forecastSoFar > 0 && c.hasActuals ? ((c.totals.actualSoFar - c.totals.forecastSoFar) / c.totals.forecastSoFar) * 100 : null;

  return (
    <div className="space-y-6">
      <StaleNote state={cov} what="coverage" />
      {!c.hasActuals && isToday && <Banner kind="info">{tx("a.IntradayView.noLiveContactCountsHave")}</Banner>}
      {!c.hasSchedule && <Banner kind="warn">{tx("a.IntradayView.thereIsNoPublishedSchedule")}</Banner>}
      <KpiRow>
        <Kpi label={tx("a.IntradayView.contactsSoFar")} value={c.hasActuals ? c.totals.actualSoFar.toLocaleString(loc()) : '–'} sub={vsFc === null ? `Forecast ${c.totals.forecastSoFar.toLocaleString(loc())}` : `${signed(vsFc, 0)}% vs forecast (${c.totals.forecastSoFar.toLocaleString(loc())})`} tone={vsFc === null ? undefined : Math.abs(vsFc) > 15 ? 'bad' : Math.abs(vsFc) > 7 ? 'warn' : 'good'} />
        <Kpi label={tx("a.IntradayView.expectedForTheDay")} value={(c.totals.reforecastDay ?? c.totals.forecastDay).toLocaleString(loc())} sub={c.reforecast.applied ? `Reforecast (${c.reforecast.ratio}× the forecast). Forecast was ${c.totals.forecastDay.toLocaleString(loc())}` : tx("a.IntradayView.from", { forecastName: c.forecastName })} />
        {isToday
          ? <Kpi label={tx("a.IntradayView.staffingAt", { nowTime: c.nowTime })} value={`${cur?.scheduled ?? 0} of ${Math.round(cur ? cur.requiredReforecast ?? cur.required : 0)}`} sub={gapNow <= -1 ? `Short by ${Math.abs(gapNow).toFixed(1)}` : gapNow >= 2 ? `${gapNow.toFixed(1)} more than needed` : tx("a.IntradayView.aboutRight")} tone={gapNow <= -1 ? 'bad' : gapNow >= 2 ? 'warn' : 'good'} />
          : <Kpi label={tx("a.IntradayView.busiestInterval")} value={`${Math.max(...slots.map((s) => s.forecast))} contacts`} sub={slots.reduce((b, s) => (s.forecast > b.forecast ? s : b), slots[0]).time} />}
        {isToday && <Kpi label={tx("a.IntradayView.nextTwoHours")} value={worst && worst.gap <= -1 ? `Short ${Math.abs(worst.gap).toFixed(1)}` : 'On track'} sub={worst && worst.gap <= -1 ? tx("a.IntradayView.tightestAt", { time: worst.time }) : tx("a.IntradayView.scheduledCoversWhatIsNeeded")} tone={worst && worst.gap <= -1 ? 'bad' : 'good'} />}
      </KpiRow>

      <Card title={tx("a.IntradayView.contacts")} sub={`Per 15 minutes. ${c.reforecast.applied ? `The reforecast reads today’s actuals and adjusts the rest of the day (trusted ${Math.round(c.reforecast.credibility * 100)}%).` : 'The reforecast appears once contacts start arriving.'}`}>
        <LineChart labels={labels} height={260} xEvery={4} leftLabel="Contacts"
          series={[
            { name: 'Forecast', color: CHART.forecast, kind: 'dashed', values: slots.map((s) => s.forecast) },
            { name: 'Actual', color: CHART.success, kind: 'bar', values: slots.map((s) => s.actual) },
            { name: 'Reforecast', color: CHART.reforecast, kind: 'line', values: slots.map((s) => s.reforecast) },
          ]} />
      </Card>
      <Card title={tx("a.IntradayView.staffing")} sub={tx("a.IntradayView.peopleOnShiftAgainstPeople")}>
        <LineChart labels={labels} height={260} xEvery={4} leftLabel="People"
          series={[
            { name: 'Needed', color: CHART.baseline, kind: 'dashed', values: slots.map((s) => s.required) },
            { name: 'Needed after reforecast', color: CHART.agents, kind: 'line', values: slots.map((s) => s.requiredReforecast) },
            { name: 'Scheduled', color: CHART.scheduled, kind: 'step', values: slots.map((s) => s.scheduled) },
          ]} />
      </Card>
      <Card title={tx("a.IntradayView.every15Minutes")} actions={<Btn onClick={() => go('scheduled-syncs', 'data-management')}>{tx("a.IntradayView.howToSendLiveCounts")}</Btn>}>
        <Grid<CoverageSlot> rowData={slots} columnDefs={cols} defaultColDef={{ sortable: true, resizable: true }} height={420} getRowStyle={(p) => (p.data && isToday && p.data.slot === c.nowSlot ? { background: '#FFF5DD' } : undefined)} />
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------- recommended actions

type Window = { from: string; to: string; kind: 'short' | 'over'; size: number; slots: number };

/** Runs of upcoming intervals that are short (1+ people) or over (2+ people), at least 30 minutes long. */
function windows(gaps: { slot: number; time: string; gap: number }[]): Window[] {
  const out: Window[] = []; let cur: { kind: 'short' | 'over'; g: typeof gaps } | null = null;
  const flush = () => { if (cur && cur.g.length >= 2) { const worst = cur.kind === 'short' ? Math.min(...cur.g.map((x) => x.gap)) : Math.max(...cur.g.map((x) => x.gap)); out.push({ kind: cur.kind, from: cur.g[0].time, to: nextTime(cur.g.at(-1)!.slot), size: Math.abs(worst), slots: cur.g.length }); } cur = null; };
  for (const g of gaps) {
    const kind = g.gap <= -1 ? 'short' : g.gap >= 2 ? 'over' : null;
    if (!kind || (cur && (cur.kind !== kind || g.slot !== cur.g.at(-1)!.slot + 1))) flush();
    if (kind) { if (!cur) cur = { kind, g: [] }; cur.g.push(g); }
  }
  flush();
  return out;
}
const nextTime = (slot: number) => { const m = ((slot + 1) * 15) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

const ActionsScreen: React.FC<{ groupId: string; day: string }> = ({ groupId, day }) => {
  const cov = useCoverage(groupId, day);
  const c = cov.data;
  if (cov.loading && !c) return <Waiting what="the coming intervals" shape="table" reload={cov.reload} />;
  if (cov.error && !c) return <LoadFailed what="the coming intervals" error={cov.error} reload={cov.reload} />;
  if (!c) return null;
  if (c.ready === false) return <Empty title={tx("a.IntradayView.nothingToRecommendYet")}>{c.reason}</Empty>;
  if (c.nowTime === null) return <Empty title={tx("a.IntradayView.pickToday")}>{tx("a.IntradayView.recommendationsLookAheadFromNow")}</Empty>;
  const ws = windows(c.gaps);
  return (
    <div className="space-y-4">
      <StaleNote state={cov} what="the coming intervals" />
      {!c.reforecast.applied && <Banner kind="info">{tx("a.IntradayView.contactsHaveNotStartedArriving")}</Banner>}
      {ws.length === 0
        ? <Card><div className="flex items-center gap-2 text-[14px]"><CheckCircle2 className="w-5 h-5 text-[#2A7553]" />{tx("a.IntradayView.theRestOfTheDay")}</div></Card>
        : ws.map((w, i) => (
          <Card key={i}>
            <div className="flex items-start gap-3">
              <AlertTriangle className={`w-5 h-5 mt-0.5 ${w.kind === 'short' ? 'text-[#BC3F3F]' : 'text-[#8F6200]'}`} />
              <div className="space-y-1.5">
                <div className="text-[14px] font-semibold">{w.kind === 'short' ? `Short by up to ${w.size.toFixed(1)} people` : `${w.size.toFixed(1)} more people than needed at the most`} · {w.from}–{w.to}</div>
                <ul className="text-[13px] text-[#525252] list-disc ps-5 space-y-0.5">
                  {w.kind === 'short'
                    ? <><li>{tx("a.IntradayView.moveTrainingCoachingOrMeetings")}</li><li>{tx("a.IntradayView.offerOvertimeOrVoluntaryExtra")}</li><li>{tx("a.IntradayView.holdBackBreaksAndMeals")}</li></>
                    : <><li>{tx("a.IntradayView.offerVoluntaryTimeOffOr")}</li><li>{tx("a.IntradayView.useTheTimeForTraining")}</li><li>{tx("a.IntradayView.bringForwardBreaksAndMeals")}</li></>}
                </ul>
                <div className="text-[12px] text-[#6B6B6B]">{tx("a.IntradayView.basedOn")}{' '}{c.reforecast.applied ? tx("a.IntradayView.todaySReforecastTheForecast", { ratio: c.reforecast.ratio }) : tx("a.IntradayView.thePublishedForecast")}{' '}{tx("a.IntradayView.againstThePublishedSchedule")}</div>
              </div>
            </div>
          </Card>
        ))}
      <GapFixPanel groupId={groupId} />
    </div>
  );
};

// ---------------------------------------------------------------- who could close the gap (named, rule-checked)

interface GapFix { kind: string; action: string; employeeId: string; name: string; newStart: number; newLength: number; newStartTime: string; newEndTime: string; coverFromTime: string; coverToTime: string; slotsClosed: number; slotsWasted: number; paidMinutes: number; pastContractMinutes: number; why: string }
interface GapFixes { day: string; ready: boolean; reason?: string; nowTime?: string; reforecastApplied?: boolean; before?: { shortSlots: number }; after?: { shortSlots: number }; fixes: GapFix[] }

const GapFixPanel: React.FC<{ groupId: string }> = ({ groupId }) => {
  const { can } = useForecast();
  const canAct = can('intraday:act');
  const [tick, setTick] = useState(0);
  const t = useTick(60_000, true);
  const res = useApi<GapFixes>(`/intraday/gap-fixes?groupId=${groupId}`, [t, tick, groupId]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const s = res.data;
  useEffect(() => { setPicked(new Set()); }, [s?.fixes.length]);
  if (!s || !s.ready || !s.fixes.length) return s && s.ready ? <Card title={tx("a.IntradayView.whoCouldHelp")}><div className="text-[13px] text-[#525252]">{tx("a.IntradayView.nobodyNeedsToChangeNo", { nowTime: s.nowTime })}</div></Card> : null;
  const key = (f: GapFix) => `${f.employeeId}|${f.kind}`;
  const apply = async (list: GapFix[]) => {
    if (!list.length) return;
    if (reason.trim().length < 3) { setError(tx("a.IntradayView.sayWhyYouAreChanging")); return; }
    setBusy(true); setError(''); setNote('');
    try {
      const r = await api<{ applied: number; notes: string[]; refused: { name: string; why: string }[]; needsRepublish: boolean }>('/intraday/gap-fixes/apply', { method: 'POST', body: { groupId, day: s.day, reason: reason.trim(), fixes: list.map((f) => ({ employeeId: f.employeeId, kind: f.kind, newStart: f.newStart, newLength: f.newLength })) } });
      setNote(`${r.applied} change${r.applied === 1 ? '' : 's'} made.${r.refused.length ? ` Not made: ${r.refused.map((x) => `${x.name} (${x.why})`).join('; ')}` : ''}${r.needsRepublish ? ' The schedule now has unpublished changes: publish it again so people see theirs.' : ''}`);
      setTick((x) => x + 1);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const chosen = s.fixes.filter((f) => picked.has(key(f)));
  return (
    <Card title={tx("a.IntradayView.whoCouldHelp")} sub={`As of ${s.nowTime}. Each person has to agree. Their weekly limit, rest between shifts, availability and time off have been checked.${s.before && s.after ? ` Doing all of these takes the shortage from ${s.before.shortSlots} to ${s.after.shortSlots} person-quarter-hours.` : ''}`}>
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {note && <Banner kind="info" onClose={() => setNote('')}>{note}</Banner>}
      <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
            <tr>{canAct && <th className="p-3 w-8"></th>}<th className="p-3 text-start">{tx("a.IntradayView.person")}</th><th className="p-3 text-start">{tx("a.IntradayView.ask")}</th><th className="p-3 text-start">{tx("a.IntradayView.newShift")}</th><th className="p-3 text-start">{tx("a.IntradayView.helps")}</th><th className="p-3 text-start">{tx("a.IntradayView.cost")}</th></tr>
          </thead>
          <tbody className="divide-y divide-[#E5E5E0]">
            {s.fixes.map((f) => (
              <tr key={key(f)} className="hover:bg-[#FAFAF8]">
                {canAct && <td className="p-3"><input type="checkbox" checked={picked.has(key(f))} onChange={() => setPicked((p) => { const n = new Set(p); n.has(key(f)) ? n.delete(key(f)) : n.add(key(f)); return n; })} /></td>}
                <td className="p-3 font-semibold">{f.name}</td>
                <td className="p-3">{f.action}<div className="text-[12px] text-[#6B6B6B]">{f.why}</div></td>
                <td className="p-3 font-mono">{f.newStartTime}–{f.newEndTime}</td>
                <td className="p-3">{f.kind.startsWith('RELEASE') ? `${f.slotsClosed * 15} min with fewer people` : `${f.coverFromTime}–${f.coverToTime}, closes ${(f.slotsClosed * 15 / 60).toFixed(1)} person-hours${f.slotsWasted ? ` (${(f.slotsWasted * 15 / 60).toFixed(1)} h not needed)` : ''}`}</td>
                <td className="p-3">{f.paidMinutes > 0 ? `+${f.paidMinutes / 60} h paid${f.pastContractMinutes ? `, ${f.pastContractMinutes / 60} h past contract` : ''}` : `${f.paidMinutes / 60} h paid`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canAct && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx("a.IntradayView.reasonRequiredEGVolume")} className="max-w-md" />
          <Btn variant="primary" disabled={busy || !chosen.length} onClick={() => apply(chosen)}>{chosen.length ? `Make ${chosen.length} selected change${chosen.length === 1 ? '' : 's'}` : tx("a.IntradayView.selectWhoToAsk")}</Btn>
        </div>
      )}
    </Card>
  );
};

// ---------------------------------------------------------------- dynamic break re-optimization

const BreakOptimizerScreen: React.FC<{ groupId: string }> = ({ groupId }) => {
  const { can } = useForecast();
  const canAct = can('intraday:act');
  const [tick, setTick] = useState(0);
  const t = useTick(60_000, true);
  const res = useApi<BreakSuggestions>(`/intraday/break-suggestions?groupId=${groupId}`, [t, tick, groupId]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const s = res.data;
  const key = (x: { shiftId: string; type: string; fromSlot: number }) => `${x.shiftId}|${x.type}|${x.fromSlot}`;

  useEffect(() => { setPicked(new Set()); }, [s?.suggestions.length]);
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const apply = async (moves: BreakSuggestions['suggestions']) => {
    if (!moves.length) return;
    setBusy(true); setError('');
    try {
      await api(`/intraday/break-suggestions/apply`, { method: 'POST', body: { groupId, day: s!.day, moves: moves.map((m) => ({ shiftId: m.shiftId, type: m.type, fromSlot: m.fromSlot, toSlot: m.toSlot })) } });
      setTick((x) => x + 1);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (res.loading && !s) return <Waiting what="break suggestions" shape="table" reload={res.reload} />;
  if (res.error && !s) return <LoadFailed what="break suggestions" error={res.error} reload={res.reload} />;
  if (!s) return null;
  if (!s.ready) return <Empty title={tx("a.IntradayView.nothingToOptimizeYet")}>{s.reason}</Empty>;
  if (!s.suggestions.length) return (
    <Card><div className="flex items-center gap-2 text-[14px]"><CheckCircle2 className="w-5 h-5 text-[#2A7553]" />{tx("a.IntradayView.noUpcomingBreakOrMeal", { nowTime: s.nowTime })}</div></Card>
  );

  return (
    <div className="space-y-4">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-[#6B6B6B]">{tx("a.IntradayView.asOfSuggestion", { nowTime: s.nowTime, length: s.suggestions.length })}{s.suggestions.length === 1 ? '' : 's'}{tx("a.IntradayView.biggestImprovementFirst")}{s.reforecastApplied ? tx("a.IntradayView.weighedAgainstHowTodayIs") : ''}</p>
        {canAct && <Btn variant="primary" disabled={busy} onClick={() => apply(s.suggestions.filter((m) => picked.size === 0 || picked.has(key(m))))}>{picked.size ? tx("a.IntradayView.applySelected", { size: picked.size }) : tx("a.IntradayView.applyAll")}</Btn>}
      </div>
      <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
            <tr>{canAct && <th className="p-3 w-8"></th>}<th className="p-3 text-start">{tx("a.IntradayView.person")}</th><th className="p-3 text-start">{tx("a.IntradayView.what")}</th><th className="p-3 text-start">{tx("a.IntradayView.from2")}</th><th className="p-3 text-start">{tx("a.IntradayView.to")}</th><th className="p-3 text-end">{tx("a.IntradayView.helpsBy")}</th><th className="p-3"></th></tr>
          </thead>
          <tbody className="divide-y divide-[#E5E5E0]">
            {s.suggestions.map((m) => (
              <tr key={key(m)} className="hover:bg-[#FAFAF8]">
                {canAct && <td className="p-3"><input type="checkbox" checked={picked.has(key(m))} onChange={() => toggle(key(m))} /></td>}
                <td className="p-3 font-semibold">{m.employeeName}</td>
                <td className="p-3">{m.type === 'MEAL' ? tx("a.IntradayView.meal") : tx("a.IntradayView.break")}</td>
                <td className="p-3 font-mono">{m.from}</td>
                <td className="p-3 font-mono">{m.to}</td>
                <td className="p-3 text-end">{m.deficitReduction.toFixed(1)}{' '}{tx("a.IntradayView.fewerShortSlots")}</td>
                <td className="p-3 text-end">{canAct && <button className="text-[12px] underline" disabled={busy} onClick={() => apply([m])}>{tx("a.IntradayView.apply")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
