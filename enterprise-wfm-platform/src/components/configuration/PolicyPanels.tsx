/**
 * Configuration › Scheduling Rules and Optimization Weights. Both are stored in one company-wide scheduling policy.
 * Rules apply to every schedule alongside each person's own contract (the stricter one wins); weights are the starting
 * point on the Generate Schedule screen.
 */
import { Waiting } from '../common/loading';
import React, { useEffect, useState } from 'react';
import { api, SchedulingPolicy } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { WEIGHTS } from '../scheduling/GeneratePanel';
import { Banner, Btn, Busy, Card, Field, Input, Select } from '../forecasting/ui';

import { t as tr, tx } from '../../i18n';
const TOLERANCES = [0, 15, 30, 60, 120];

function usePolicy() {
  const { can } = useForecast();
  const [tick, setTick] = useState(0);
  const res = useApi<SchedulingPolicy>('/config/scheduling-policy', [tick]);
  const [draft, setDraft] = useState<SchedulingPolicy | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (res.data) setDraft(res.data); }, [res.data]);
  const save = async () => {
    if (!draft) return; setError(''); setSaved(false);
    const { updatedAt, updatedBy, ...body } = draft;
    try { await api('/config/scheduling-policy', { method: 'PUT', body }); setSaved(true); setTick((t) => t + 1); } catch (e: any) { setError(e.message); }
  };
  const discard = () => { if (res.data) setDraft(res.data); setSaved(false); setError(''); };
  return { draft, setDraft, save, discard, changed: !!draft && !!res.data && JSON.stringify(draft) !== JSON.stringify(res.data), error, saved, loading: res.loading && !draft, loadError: res.error, canWrite: can('config:write'), current: res.data };
}

const LIMITS: { k: 'minRestHours' | 'maxWeeklyHours' | 'maxConsecutiveDays' | 'maxDaysPerWeek' | 'minDaysOffTogether' | 'minWeekendsOffMonth'; label: string; hint: string; unit: string; min: number; max: number; step: number }[] = [
  { k: 'minRestHours', label: 'Rest between shifts', hint: 'At least this long from the end of one shift to the start of the next', unit: 'hours', min: 0, max: 24, step: 0.5 },
  { k: 'maxWeeklyHours', label: 'Most hours in a week', hint: 'Paid hours in the pay week', unit: 'hours', min: 1, max: 100, step: 0.5 },
  { k: 'maxConsecutiveDays', label: 'Most days in a row', hint: 'Longest run of working days without a day off', unit: 'days', min: 1, max: 14, step: 1 },
  { k: 'maxDaysPerWeek', label: 'Most days in a week', hint: 'Working days in the pay week', unit: 'days', min: 1, max: 7, step: 1 },
  { k: 'minDaysOffTogether', label: 'Days off together', hint: 'Every full pay week has at least this many days off side by side', unit: 'days', min: 1, max: 3, step: 1 },
  { k: 'minWeekendsOffMonth', label: 'Weekends off in a month', hint: "Every month has at least this many full weekends off (all of the group's weekend days)", unit: 'weekends', min: 1, max: 4, step: 1 },
];

export const SchedulingRulesPanel: React.FC = () => {
  const p = usePolicy();
  if (p.loading) return <Waiting what="the scheduling rules" shape="lines" />;
  if (!p.draft) return <Banner kind="err">{p.loadError || tr("a.PolicyPanels.couldNotLoadTheScheduling")}</Banner>;
  const d = p.draft;
  const setLimit = (k: (typeof LIMITS)[number]['k'], raw: string) => p.setDraft({ ...d, [k]: raw === '' ? null : Number(raw) });
  const setSched = (change: Partial<SchedulingPolicy['scheduling']>) => p.setDraft({ ...d, scheduling: { ...d.scheduling, ...change } });
  return (
    <Card title={tr("a.PolicyPanels.schedulingRules")} sub={tr("a.PolicyPanels.companyWideLimitsEveryGenerated")}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl">
        {LIMITS.map((l) => (
          <Field key={l.k} label={tx(l.label)} hint={tx(l.hint)}>
            <div className="flex items-center gap-2">
              <Input type="number" min={l.min} max={l.max} step={l.step} disabled={!p.canWrite} placeholder={tr("a.PolicyPanels.noLimit")} value={d[l.k] ?? ''} onChange={(e) => setLimit(l.k, e.target.value)} />
              <span className="text-[12px] text-[#6B6B6B]">{l.unit}</span>
            </div>
          </Field>
        ))}
      </div>
      <div className="max-w-3xl border-t border-[#E5E5E0] pt-4">
        <Field label={tr("a.PolicyPanels.adherenceGracePeriod")} hint={tr("a.PolicyPanels.realTimeAdherenceOnlyFlags")}>
          <div className="flex items-center gap-2">
            <Input type="number" min={0} max={3600} step={5} disabled={!p.canWrite} value={d.adherenceGraceSeconds} onChange={(e) => p.setDraft({ ...d, adherenceGraceSeconds: Math.max(0, Math.min(3600, Math.round(Number(e.target.value) || 0))) })} />
            <span className="text-[12px] text-[#6B6B6B]">seconds{d.adherenceGraceSeconds >= 60 ? ` (${(d.adherenceGraceSeconds / 60).toFixed(d.adherenceGraceSeconds % 60 ? 1 : 0)} min)` : ''}</span>
          </div>
        </Field>
      </div>
      <div className="max-w-3xl border-t border-[#E5E5E0] pt-4 space-y-3">
        <div>
          <div className="text-[13px] font-semibold text-[#171717]">{tr("a.PolicyPanels.sameStartAndEndTime")}</div>
          <p className="text-[12px] text-[#6B6B6B] mt-0.5">{tr("a.PolicyPanels.theStartingChoiceOnGenerate")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <Field label={tr("a.PolicyPanels.companyDefault")} hint={tr("a.PolicyPanels.requiredKeepsEveryoneToOne")}>
            <Select disabled={!p.canWrite} value={d.scheduling.consistentTimes.mode} onChange={(e) => setSched({ consistentTimes: { ...d.scheduling.consistentTimes, mode: e.target.value as 'OFF' | 'PREFER' | 'REQUIRE' } })}>
              <option value="OFF">{tr("a.PolicyPanels.offTimesCanChangeDay")}</option><option value="PREFER">{tr("a.PolicyPanels.preferred")}</option><option value="REQUIRE">{tr("a.PolicyPanels.required")}</option>
            </Select>
          </Field>
          {d.scheduling.consistentTimes.mode !== 'OFF' && (
            <>
              <Field label={tr("a.PolicyPanels.startMayVaryBy")}><Select disabled={!p.canWrite} value={d.scheduling.consistentTimes.startToleranceMin} onChange={(e) => setSched({ consistentTimes: { ...d.scheduling.consistentTimes, startToleranceMin: Number(e.target.value) } })}>{TOLERANCES.map((m) => <option key={m} value={m}>{m === 0 ? tr("a.PolicyPanels.noTime") : `${m} minutes`}</option>)}</Select></Field>
              <Field label={tr("a.PolicyPanels.endMayVaryBy")}><Select disabled={!p.canWrite} value={d.scheduling.consistentTimes.endToleranceMin} onChange={(e) => setSched({ consistentTimes: { ...d.scheduling.consistentTimes, endToleranceMin: Number(e.target.value) } })}>{TOLERANCES.map((m) => <option key={m} value={m}>{m === 0 ? tr("a.PolicyPanels.noTime") : `${m} minutes`}</option>)}</Select></Field>
            </>
          )}
        </div>
      </div>
      <div className="max-w-3xl border-t border-[#E5E5E0] pt-4 space-y-3">
        <div className="text-[13px] font-semibold text-[#171717]">{tr("a.PolicyPanels.qualityChecks")}</div>
        <p className="text-[12px] text-[#6B6B6B] -mt-1">{tr("a.PolicyPanels.thePayWeekWeekendDays")}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label={tr("a.PolicyPanels.coverageTarget")} hint={tr("a.PolicyPanels.howMuchOfTheRequired")}>
            <div className="flex items-center gap-2"><Input type="number" min={50} max={100} disabled={!p.canWrite} value={d.scheduling.targetCoverage} onChange={(e) => setSched({ targetCoverage: Math.max(50, Math.min(100, Math.round(Number(e.target.value) || 90))) })} /><span className="text-[12px] text-[#6B6B6B]">%</span></div>
          </Field>
          <Field label={tr("a.PolicyPanels.partTimeAndContractStaff")} hint={tr("a.PolicyPanels.partTimeContractAndTemporary")}>
            <Select disabled={!p.canWrite} value={d.scheduling.partTimeToleranceHours === null ? 'off' : String(d.scheduling.partTimeToleranceHours ?? 1)} onChange={(e) => setSched({ partTimeToleranceHours: e.target.value === 'off' ? null : Number(e.target.value) })}>
              {[0, 0.5, 1, 2, 4].map((h) => <option key={h} value={String(h)}>{h === 0 ? tr("a.PolicyPanels.contractHoursOnly") : tr("a.PolicyPanels.upToHPastContract", { h })}</option>)}
              <option value="off">{tr("a.PolicyPanels.noLimitExceptTheirWeekly")}</option>
            </Select>
          </Field>
          <Field label={tr("a.PolicyPanels.overtime")} hint={tr("a.PolicyPanels.hoursPastAPersonS")}>
            <Select disabled={!p.canWrite} value={d.scheduling.overtime ?? 'FREE'} onChange={(e) => setSched({ overtime: e.target.value as 'FREE' | 'WHEN_SHORT' | 'NEVER' })}>
              <option value="FREE">{tr("a.PolicyPanels.allowedFreelyUpToThe")}</option><option value="WHEN_SHORT">{tr("a.PolicyPanels.onlyToFillAShortage")}</option><option value="NEVER">{tr("a.PolicyPanels.neverPlanned")}</option>
            </Select>
          </Field>
          <Field label={tr("a.PolicyPanels.publicHolidays")} hint={tr("a.PolicyPanels.staffedLikeAnyDayStaffed")}>
            <Select disabled={!p.canWrite} value={d.scheduling.holidays ?? 'ALLOW'} onChange={(e) => setSched({ holidays: e.target.value as 'ALLOW' | 'AVOID' | 'CLOSED' })}>
              <option value="ALLOW">{tr("a.PolicyPanels.staffedLikeAnyOtherDay")}</option><option value="AVOID">{tr("a.PolicyPanels.onlyWhereTheCoverIs")}</option><option value="CLOSED">{tr("a.PolicyPanels.notStaffed")}</option>
            </Select>
          </Field>
          <Field label={tr("a.PolicyPanels.noticeForShiftChanges")} hint={tr("a.PolicyPanels.aPublishedShiftThatChanges")}>
            <div className="flex items-center gap-2"><Input type="number" min={0} max={720} disabled={!p.canWrite} value={d.scheduling.changeNoticeHours ?? 48} onChange={(e) => setSched({ changeNoticeHours: Math.max(0, Math.min(720, Math.round(Number(e.target.value) || 0))) })} /><span className="text-[12px] text-[#6B6B6B]">hours</span></div>
          </Field>
          <Field label={tr("a.PolicyPanels.mealAndBreakWindow")} hint={tr("a.PolicyPanels.howFarAMealOr")}>
            <div className="flex items-center gap-2"><Select disabled={!p.canWrite} value={d.scheduling.breakSlackMin} onChange={(e) => setSched({ breakSlackMin: Number(e.target.value) })}>{[0, 30, 60, 90, 120].map((m) => <option key={m} value={m}>{m === 0 ? 'Template flex only' : tr("a.PolicyPanels.minutes", { m })}</option>)}</Select></div>
          </Field>
          <Field label={tr("a.PolicyPanels.workBetweenBreaks")} hint={tr("a.PolicyPanels.theLeastTimeWorked")}>
            <div className="flex items-center gap-2"><Select disabled={!p.canWrite} value={d.scheduling.breakMinGapMin ?? 60} onChange={(e) => setSched({ breakMinGapMin: Number(e.target.value) })}>{[0, 30, 60, 90, 120].map((m) => <option key={m} value={m}>{m === 0 ? tr("a.PolicyPanels.noMinimum") : tr("a.PolicyPanels.atLeastMinutes", { m })}</option>)}</Select></div>
          </Field>
        </div>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" disabled={!p.canWrite} checked={!!d.scheduling.requireApproval} onChange={(e) => setSched({ requireApproval: e.target.checked })} />
          <span><span className="font-medium">{tr("a.PolicyPanels.aScheduleMustBeApproved")}</span> <span className="text-[#6B6B6B]">{tr("a.PolicyPanels.thePlannerSubmitsTheDraft")}</span></span></label>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" disabled={!p.canWrite} checked={d.scheduling.enforcePublishChecks} onChange={(e) => setSched({ enforcePublishChecks: e.target.checked })} />
          <span><span className="font-medium">{tr("a.PolicyPanels.askForAReasonBefore")}</span> <span className="text-[#6B6B6B]">{tr("a.PolicyPanels.whenCoverageIsUnderThe")}</span></span></label>
      </div>
      <div className="max-w-3xl border-t border-[#E5E5E0] pt-4">
        <div className="text-[13px] font-semibold text-[#171717] mb-2">{tr("a.PolicyPanels.scheduleTimelineColours")}</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {([['shift', tr("a.PolicyPanels.shift"), tr("a.PolicyPanels.aNormalGeneratedShift")], ['manual', tr("a.PolicyPanels.byHand"), tr("a.PolicyPanels.aShiftAddedOrChanged")], ['violation', tr("a.PolicyPanels.breaksARule"), tr("a.PolicyPanels.aShiftWithARule")]] as const).map(([k, label, hint]) => (
            <Field key={k} label={label} hint={hint}>
              <Input type="color" disabled={!p.canWrite} value={d.timelineColors[k]} onChange={(e) => p.setDraft({ ...d, timelineColors: { ...d.timelineColors, [k]: e.target.value } })} className="h-9 p-1" />
            </Field>
          ))}
        </div>
      </div>
      <p className="text-[12px] text-[#6B6B6B]">{tr("a.PolicyPanels.availabilityApprovedTimeOffOne")}</p>
      {p.error && <Banner kind="err">{p.error}</Banner>}
      {p.saved && <Banner kind="ok">{tr("a.PolicyPanels.rulesSavedTheyApplyThe")}</Banner>}
      {p.canWrite && <div className="flex gap-2"><Btn variant="primary" onClick={p.save}>{tr("a.PolicyPanels.saveRules")}</Btn><Btn disabled={!p.changed} onClick={p.discard}>{tr("a.PolicyPanels.discardChanges")}</Btn></div>}
    </Card>
  );
};

export const OptimizationPanel: React.FC = () => {
  const p = usePolicy();
  if (p.loading) return <Waiting what="the scoring weights" shape="lines" />;
  if (!p.draft) return <Banner kind="err">{p.loadError || tr("a.PolicyPanels.couldNotLoadTheOptimization")}</Banner>;
  const d = p.draft;
  return (
    <Card title={tr("a.PolicyPanels.optimizationWeights")} sub={tr("a.PolicyPanels.whatTheScheduleGeneratorTrades")}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 max-w-3xl">
        {WEIGHTS.map((x) => (
          <div key={x.k}>
            <div className="flex justify-between text-[12px]"><span className="font-semibold">{tx(x.label)}</span><span className="font-mono text-[#6B6B6B]">{d.weights[x.k]}</span></div>
            <input type="range" min={0} max={100} disabled={!p.canWrite} value={d.weights[x.k]} onChange={(e) => p.setDraft({ ...d, weights: { ...d.weights, [x.k]: Number(e.target.value) } })} className="w-full accent-brand" aria-label={tx(x.label)} />
            <div className="text-[11px] text-[#6B6B6B]">{tx(x.hint)}</div>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-[#6B6B6B]">{tr("a.PolicyPanels.hardRulesRestWeeklyMaximum")}</p>
      {p.error && <Banner kind="err">{p.error}</Banner>}
      {p.saved && <Banner kind="ok">{tr("a.PolicyPanels.weightsSaved")}</Banner>}
      {p.canWrite && <div className="flex gap-2"><Btn variant="primary" onClick={p.save}>{tr("a.PolicyPanels.saveWeights")}</Btn><Btn disabled={!p.changed} onClick={p.discard}>{tr("a.PolicyPanels.discardChanges")}</Btn></div>}
    </Card>
  );
};
