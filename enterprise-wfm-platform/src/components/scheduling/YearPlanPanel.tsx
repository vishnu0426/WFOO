/**
 * Scheduling › Year Plan. A long schedule seen from above: one row per week with how well it covers the forecast, whether its shifts were solved or
 * repeated from a cycle, which forecast it rests on and how far to trust it, and whether the week is locked. Click a week to open it in the roster.
 * Publishing goes a window at a time (the weeks up to a date are locked and live, the rest stay planned) and the planned weeks can be re-solved on today's
 * forecast as they come closer. The weeks far ahead are described by rotation lines: who works which days and times, repeating.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import { addDays, api, dayYear, dec, PlanView, PlanWeek, RotationLines, ScheduleJob, ScheduleVersion } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Input, Pill, Select } from '../forecasting/ui';
import { Metric } from '../wfm/app-shell';
import { JobCard } from './JobCard';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type Quality = 'SHORT' | 'BALANCED' | 'OVER' | 'NONE';
const COLORS: Record<Quality, string> = { SHORT: '#C84A4A', BALANCED: '#2F7D5A', OVER: '#4F6F8F', NONE: '#D4D4CF' };
const LABEL: Record<Quality, string> = { SHORT: 'Short', BALANCED: 'Balanced', OVER: 'Overstaffed', NONE: 'No target' };
const quality = (w: PlanWeek): Quality => (w.coveragePercent === null || w.needSlots === 0 ? 'NONE' : w.coveragePercent < 95 ? 'SHORT' : w.overSlots / Math.max(1, w.needSlots) > 0.15 ? 'OVER' : 'BALANCED');
const md = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString(loc('en'), { day: 'numeric', month: 'short' });
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** "Weeks run Sunday to Saturday (your pay week)." */
const weekRule = (start?: number) => (start === undefined ? '' : `Weeks run ${WEEKDAY[start]} to ${WEEKDAY[(start + 6) % 7]} (your pay week).`);
/** "7 days" or "4 wk": whole weeks only when the length is a multiple of 7 */
const lengthText = (from: string, to: string) => { const d = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000) + 1; return d % 7 === 0 ? `${d / 7} wk` : `${d} days`; };
/** the week's dates, cut to the schedule: a week that begins before the schedule starts shows its first real day */
const weekSpan = (w: PlanWeek, periodStart: string) => `${md(w.weekStart < periodStart ? periodStart : w.weekStart)} – ${md(w.weekEnd)}`;
const CONF: Record<string, { tone: 'good' | 'warn' | 'bad' | 'neutral'; text: string }> = {
  HIGH: { tone: 'good', text: 'High' }, MEDIUM: { tone: 'warn', text: 'Medium' }, LOW: { tone: 'bad', text: 'Lower' }, NONE: { tone: 'neutral', text: 'No forecast' },
};
const FORECAST: Record<string, string> = { SHORT: 'Short-term forecast', LONG: 'Long-term projection', MIXED: 'Both', NONE: 'None' };
const SOURCE: Record<string, string> = { SOLVED: 'Solved', PATTERN: 'Repeated cycle', MIXED: 'Solved + repeated', EMPTY: 'No shifts' };

export const YearPlanPanel: React.FC<{ versions: ScheduleVersion[]; version: ScheduleVersion | null; select: (id: string) => void; reload: (id?: string) => Promise<void>; go: (sub: string) => void }> = ({ versions, version, select, reload, go }) => {
  const { can, setNotice } = useForecast();
  const demand = versions.filter((v) => (v.kind ?? 'DEMAND') === 'DEMAND' && v.status !== 'ARCHIVED');
  const [through, setThrough] = useState('');
  const [reason, setReason] = useState('');
  const [needReason, setNeedReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [job, setJob] = useState<string | null>(null);
  const [resolveWeeks, setResolveWeeks] = useState(4);
  const [bump, setBump] = useState(0);

  const key = version ? `${version.id}-${version.rev}-${version.status}-${version.publishThrough ?? ''}-${bump}` : '';
  const plan = useApi<PlanView>(version ? `/scheduling/versions/${version.id}/plan` : null, [key]);
  const lines = useApi<RotationLines>(version && plan.data?.plan?.patternFrom ? `/scheduling/versions/${version.id}/lines` : null, [key, plan.data?.plan?.patternFrom]);
  useEffect(() => { setThrough(''); setNeedReason(''); setError(''); }, [version?.id]);

  // is a build for this group already running (started here, or from another screen or session)?
  const active = useApi<ScheduleJob[]>(version ? `/scheduling/jobs?groupId=${version.wfmGroupId}&active=true` : null, [version?.id, bump]);
  useEffect(() => { if (!job && active.data?.length) setJob(active.data[0].id); }, [active.data]);

  const weeks = plan.data?.weeks ?? [];
  const lockedEnd = plan.data?.publishThrough ?? (version?.status === 'PUBLISHED' ? version.periodEnd : null);
  const candidates = useMemo(() => weeks.filter((w) => !lockedEnd || w.weekEnd > lockedEnd).map((w) => w.weekEnd), [weeks, lockedEnd]);
  useEffect(() => { if (!through && candidates.length) setThrough(candidates[Math.min(3, candidates.length - 1)]); }, [candidates.join(',')]);

  if (demand.length === 0) return <Empty title={tx("a.YearPlanPanel.noScheduleToPlanYet")}>{tx("a.YearPlanPanel.generateAScheduleFirstChoose")}</Empty>;
  const planned = weeks.filter((w) => w.state === 'PLANNED' || w.state === 'PARTLY_LOCKED');

  const publishWindow = async (ack?: string) => {
    if (!version || !through) return;
    setBusy(true); setError('');
    try {
      await api(`/scheduling/versions/${version.id}/publish-window`, { method: 'POST', body: { through, ...(ack ? { acknowledgeReason: ack } : {}) } });
      setNeedReason(''); setReason(''); await reload(version.id); setBump((n) => n + 1);
      setNotice({ kind: 'ok', text: through >= version.periodEnd ? `${version.name} is published in full.` : `${version.name} is published through ${dayYear(through)}. Later weeks stay planned.` });
    } catch (e: any) {
      if (e?.code === 'CHECKS_NOT_ACKNOWLEDGED') setNeedReason(e.message); else setError(e.message);
    } finally { setBusy(false); }
  };
  const resolve = async () => {
    if (!version) return;
    setBusy(true); setError('');
    try { const j = await api<ScheduleJob>(`/scheduling/versions/${version.id}/resolve`, { method: 'POST', body: { weeks: resolveWeeks } }); setJob(j.id); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const openWeek = (w: PlanWeek) => { if (!version) return; sessionStorage.setItem('wfm.focusDay', JSON.stringify({ versionId: version.id, day: w.weekStart < version.periodStart ? version.periodStart : w.weekStart })); go('schedule-timeline'); };

  return (
    <div className="space-y-6">
      <Card title={tx("a.YearPlanPanel.yearPlan")} sub={tx("a.YearPlanPanel.pickAScheduleToSee")}
        actions={<Select value={version?.id ?? ''} onChange={(e) => select(e.target.value)} className="!w-auto" aria-label={tx("a.YearPlanPanel.schedule")}>{demand.map((v) => <option key={v.id} value={v.id}>{tx(v.name)} · {lengthText(v.periodStart, v.periodEnd)} · {v.status.toLowerCase()}</option>)}</Select>}>
        {!version ? <Waiting what="the plan" shape="table" /> : plan.loading && !plan.data ? <Waiting what="the plan" shape="table" reload={plan.reload} /> : plan.error && !plan.data ? <LoadFailed what="the plan" error={plan.error} reload={plan.reload} /> : plan.data && (
          <>
            {/* the same tiles as the Forecast Dashboard */}
            <div className="grid grid-cols-2 divide-x divide-y rounded-lg border md:grid-cols-3 xl:grid-cols-5 xl:divide-y-0">
              <Metric label={tx("a.YearPlanPanel.forecastCovered")} value={`${dec(plan.data.summary.coverage, 1)}%`} hint={`${weeks.length} week${weeks.length === 1 ? '' : 's'}`} delta={plan.data.summary.coverage >= 95 ? 'On target' : plan.data.summary.coverage >= 85 ? 'A little short' : 'Short of the forecast'} tone={plan.data.summary.coverage >= 95 ? 'success' : plan.data.summary.coverage >= 85 ? 'warning' : 'critical'} />
              <Metric label={tx("a.YearPlanPanel.shifts")} value={plan.data.summary.shifts.toLocaleString(loc())} hint={`${plan.data.summary.people} people`} />
              <Metric label={tx("a.YearPlanPanel.liveLockedThrough")} value={<span className="text-[20px]">{lockedEnd ? dayYear(lockedEnd) : tx("a.YearPlanPanel.notPublished")}</span>} hint={plan.data.status === 'PUBLISHED' ? (plan.data.publishThrough ? tx("a.YearPlanPanel.weeksStillPlanned", { length: planned.length }) : tx("a.YearPlanPanel.wholeSchedule")) : 'draft'} />
              <Metric label={tx("a.YearPlanPanel.solvedWeeks")} value={weeks.filter((w) => w.shiftSource === 'SOLVED' || w.shiftSource === 'MIXED').length} hint={`${weeks.filter((w) => w.shiftSource === 'PATTERN').length} repeated`} />
              <Metric label={tx("a.YearPlanPanel.ruleViolations")} value={plan.data.summary.violations} hint={plan.data.summary.violations ? undefined : 'none'} delta={plan.data.summary.violations ? 'fix before publishing' : undefined} tone={plan.data.summary.violations ? 'critical' : undefined} />
            </div>

            {/* the year at a glance: one square per week, a quarter (13 weeks) to a row */}
            <div>
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <h3 className="text-[13px] font-semibold text-[#171717]">{tx("a.YearPlanPanel.weeksAtAGlance")}</h3>
                <span className="text-[12px] text-[#6B6B6B]">{tx("a.YearPlanPanel.oneSquarePerWeekIn")}{' '}{weekRule(plan.data.weekStartDay)}</span>
              </div>
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${weeks.length > 13 ? 13 : Math.max(1, weeks.length)}, 1.5rem)` }} role="group" aria-label={tx("a.YearPlanPanel.weeksAtAGlance")}>
                {weeks.map((w, i) => (
                  <button key={w.weekStart} type="button" onClick={() => openWeek(w)} aria-label={`Week ${i + 1}, ${weekSpan(w, plan.data!.periodStart)}: ${LABEL[quality(w)]}${w.coveragePercent !== null ? `, ${w.coveragePercent}% covered` : ''}${w.state === 'LOCKED' ? ', locked' : ''}`} title={`Week ${i + 1} · ${weekSpan(w, plan.data!.periodStart)}: ${LABEL[quality(w)]}${w.coveragePercent !== null ? `, ${w.coveragePercent}% covered` : ''}${w.state === 'LOCKED' ? ', locked' : ''}`}
                    className="relative w-6 h-6 rounded-sm" style={{ background: COLORS[quality(w)], opacity: w.shiftSource === 'PATTERN' ? 0.55 : 1, outline: w.state === 'LOCKED' ? '2px solid #171717' : undefined, outlineOffset: -2 }} />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-4 mt-2 text-[11px] text-[#6B6B6B]">
                {(['BALANCED', 'SHORT', 'OVER', 'NONE'] as Quality[]).map((q) => <span key={q} className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm" style={{ background: COLORS[q] }} />{LABEL[q]}</span>)}
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#2F7D5A] opacity-55" />{tx("a.YearPlanPanel.lighterRepeatedCycleNotSolved")}</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm border-2 border-brand" />{tx("a.YearPlanPanel.locked")}</span>
              </div>
            </div>

            <div className="overflow-x-auto border border-[#E5E5E0] rounded-lg">
              <table className="w-full text-[12px]">
                <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-start"><tr>
                  <th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.week")}</th><th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.coverage")}</th><th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.shifts")}</th>
                  <th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.builtFrom")}</th><th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.forecast")}</th><th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.confidence")}</th><th className="px-3 py-2 font-semibold">{tx("a.YearPlanPanel.state")}</th><th><span className="sr-only">{tx("a.YearPlanPanel.open")}</span></th>
                </tr></thead>
                <tbody>
                  {weeks.map((w, i) => {
                    const q = quality(w), c = CONF[w.confidence] ?? CONF.NONE;
                    return (
                      <tr key={w.weekStart} className="border-t border-[#E5E5E0] hover:bg-[#FAFAF8] cursor-pointer" onClick={() => openWeek(w)}>
                        <td className="px-3 py-1.5 whitespace-nowrap"><span className="font-semibold">{tx("a.YearPlanPanel.week")}{' '}{i + 1}</span> <span className="text-[#6B6B6B]">{weekSpan(w, plan.data!.periodStart)}</span>{(w.days ?? 7) < 7 && <span className="ms-1 text-[11px] text-[#8F6200]" title={tx("a.YearPlanPanel.theScheduleStartsOrEnds")}>{w.days} day{w.days === 1 ? '' : 's'} only</span>}</td>
                        <td className="px-3 py-1.5 w-56">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-28 rounded bg-[#E5E5E0] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, w.coveragePercent ?? 0)}%`, background: COLORS[q] }} /></div>
                            <span className="tabular-nums w-12">{w.coveragePercent === null ? '–' : `${w.coveragePercent}%`}</span>
                            <span className="text-[11px]" style={{ color: COLORS[q] }}>{q === 'BALANCED' ? '' : LABEL[q]}</span>
                          </div>
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">{w.shifts} <span className="text-[#6B6B6B]">{tx("a.YearPlanPanel.people", { people: w.people })}</span></td>
                        <td className="px-3 py-1.5">{SOURCE[w.shiftSource]}</td>
                        <td className="px-3 py-1.5">{FORECAST[w.forecast]}</td>
                        <td className="px-3 py-1.5"><Pill tone={c.tone}>{tx(c.text)}</Pill></td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{w.state === 'LOCKED' ? <span className="inline-flex items-center gap-1 text-[#171717] font-semibold"><Lock className="w-3 h-3" />{tx("a.YearPlanPanel.locked")}</span> : w.state === 'PARTLY_LOCKED' ? tx("a.YearPlanPanel.partLocked") : w.state === 'PAST' ? <span className="text-[#6B6B6B]">{tx("a.YearPlanPanel.over")}</span> : <span className="text-[#6B6B6B]">{tx("a.YearPlanPanel.planned")}</span>}</td>
                        <td className="px-3 py-1.5 text-end text-[#6B6B6B]">{tx("a.YearPlanPanel.open2")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {weeks.some((w) => w.confidence === 'LOW' && w.state === 'PLANNED') && <p className="text-[12px] text-[#6B6B6B]">{tx("a.YearPlanPanel.confidenceIsLowerForWeeks")}</p>}
          </>
        )}
      </Card>

      {job && <JobCard jobId={job} canCancel={can('schedule:generate')} onFinished={() => { void reload(version?.id); setBump((n) => n + 1); }} />}

      {version && plan.data && version.status !== 'ARCHIVED' && (can('schedule:publish') || can('schedule:generate')) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {can('schedule:publish') && (
            <Card title={tx("a.YearPlanPanel.publishAWindow")} sub={tx("a.YearPlanPanel.theWeeksUpToThe")}>
              {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
              {candidates.length === 0 ? <p className="text-[13px] text-[#525252]">{tx("a.YearPlanPanel.everyWeekIsAlreadyPublished")}</p> : (
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span>{tx("a.YearPlanPanel.publishThroughTheEndOf")}</span>
                  <Select value={through} onChange={(e) => setThrough(e.target.value)} className="!w-auto">{weeks.filter((w) => candidates.includes(w.weekEnd)).map((w) => <option key={w.weekEnd} value={w.weekEnd}>{`week ${weeks.indexOf(w) + 1} (${md(w.weekEnd)})`}</option>)}</Select>
                  <Btn variant="primary" disabled={busy || !through} onClick={() => publishWindow()}>{through >= version.periodEnd ? tx("a.YearPlanPanel.publishInFull") : tx("a.YearPlanPanel.publishThisWindow")}</Btn>
                </div>
              )}
              {needReason && (
                <Banner kind="warn">
                  <div className="font-semibold">{needReason.replace(' Give a reason to publish anyway.', '')}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Input className="!w-72" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx("a.YearPlanPanel.whyPublishAnywayThisIs")} />
                    <Btn variant="success" disabled={busy || reason.trim().length < 3} onClick={() => publishWindow(reason.trim())}>{tx("a.YearPlanPanel.publishAnyway")}</Btn>
                  </div>
                </Banner>
              )}
              <p className="text-[11px] text-[#6B6B6B]">{tx("a.YearPlanPanel.anOlderPublishedScheduleFor")}</p>
            </Card>
          )}
          {can('schedule:generate') && (
            <Card title={tx("a.YearPlanPanel.reSolveThePlannedWeeks")} sub={tx("a.YearPlanPanel.rebuildsTheNextWeeksThat")}>
              {planned.length === 0 ? <p className="text-[13px] text-[#525252]">{tx("a.YearPlanPanel.noPlannedWeeksAreLeft")}</p> : (
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span>{tx("a.YearPlanPanel.reSolveTheNext")}</span>
                  <Select value={resolveWeeks} onChange={(e) => setResolveWeeks(Number(e.target.value))} className="!w-auto">{[2, 4, 8, 13].map((n) => <option key={n} value={n}>{n} weeks</option>)}</Select>
                  <Btn disabled={busy || !!job && !!active.data?.length} onClick={resolve}>{tx("a.YearPlanPanel.reSolve")}</Btn>
                </div>
              )}
              {version.status === 'PUBLISHED' && !plan.data.publishThrough && <p className="text-[12px] text-[#8F6200]">{tx("a.YearPlanPanel.thisScheduleIsPublishedIn")}</p>}
            </Card>
          )}
        </div>
      )}

      {lines.data && lines.data.lines.length > 0 && (
        <Card title={tx("a.YearPlanPanel.rotationLines")} sub={`From ${dayYear(lines.data.from)}, the weeks far ahead are described by lines, not by named shifts. People on the same line work the same days and times. The real shifts are filled in when each window is re-solved.`}>
          <div className="space-y-3">
            {lines.data.lines.map((l) => <LineRow key={l.id} line={l} />)}
          </div>
        </Card>
      )}
    </div>
  );
};

const LineRow: React.FC<{ line: RotationLines['lines'][number] }> = ({ line }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-[#E5E5E0] rounded-lg">
      <button type="button" className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-start" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span><span className="font-semibold text-[13px]">{tx(line.name)}</span> <span className="text-[12px] text-[#525252]">{line.summary}</span></span>
        <Pill>{line.size} {line.size === 1 ? 'person' : 'people'}</Pill>
      </button>
      {open && (
        <div className="border-t border-[#E5E5E0] p-3 space-y-3">
          <table className="text-[12px]"><tbody>
            {line.weeks.map((w) => <tr key={w.week}><td className="pe-3 py-0.5 text-[#6B6B6B]">{tx("a.YearPlanPanel.week2", { week: w.week })}</td><td className="py-0.5">{tx(w.text)}</td></tr>)}
          </tbody></table>
          <div className="flex flex-wrap gap-1.5">{line.people.map((p) => <span key={p.id} className="text-[11px] px-2 py-0.5 rounded border border-[#E5E5E0] bg-[#FAFAF8]" title={p.number}>{tx(p.name)}</span>)}</div>
        </div>
      )}
    </div>
  );
};
