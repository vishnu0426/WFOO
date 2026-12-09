/**
 * Configuration › Self-Service Rules. What employees can ask for in the app and what is approved without a manager:
 * time off (notice, balances, how many colleagues may be off at once), availability, and shift swaps.
 * A request that passes every rule is approved on the spot; anything else waits for a person.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Field, Input, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Policy = {
  timeOffAutoApprove: boolean; timeOffMinNoticeDays: number; timeOffMaxOffPercent: number; entitlements: Record<string, number>; agentCanEditAvailability: boolean;
  swapAutoApprove: boolean; swapMaxExtraGapSlots: number; swapMinNoticeHours: number; swapBoardHours: number;
  accrualMode: 'UPFRONT' | 'MONTHLY'; carryOverDays: Record<string, number>; carryExpiry?: Record<string, string>; leaveYearStart?: string; proRataJoiners?: boolean; serviceBonus?: { type: string; afterYears: number; days: number }[]; autoCloseAfterDays?: number | null;
  supervisorFirst: boolean; escalateHours: number; limitSupervisorsToTeams: boolean;
  teamView?: 'MANAGERS' | 'PEERS_NOW' | 'PEERS_ROSTER';
};
const TYPES: { id: string; label: string }[] = [
  { id: 'VACATION', label: 'Vacation' }, { id: 'SICK', label: 'Sick leave' }, { id: 'PERSONAL', label: 'Personal' }, { id: 'HOLIDAY', label: 'Holiday' },
  { id: 'TRAINING', label: 'Training' }, { id: 'LEAVE', label: 'Other leave' }, { id: 'OTHER', label: 'Other' },
];
const yesNo = (v: boolean) => (v ? 'y' : 'n');

type OfferPolicy = { vtoOrdering: string; overtimeOrdering: string; reverseSeniority: boolean; waveSize: number; waveMinutes: number; offerMinutes: number };
const ORDER: [string, string][] = [
  ['SENIORITY', 'Seniority (earliest hire date first)'], ['FIRST_COME', 'First to accept (everyone is asked at once)'], ['FEWEST_HOURS', 'Fewest hours worked this week'],
  ['MOST_HOURS', 'Most hours worked this week'], ['ROUND_ROBIN', 'Longest since they last accepted an offer'], ['RANDOM', 'Random (fair over time)'],
];

type OffRule = { id: string; kind: 'BLACKOUT' | 'CAP'; groupId: string | null; groupName: string | null; startDate: string; endDate: string; maxOff: number | null; types: string[]; strict: boolean; reason: string };

/** Dates when leave cannot be taken (blackouts) or is limited to a number of people (daily limits), for everyone or one WFM group. */
const TimeOffRules: React.FC = () => {
  const { can, groups } = useForecast();
  const [tick, setTick] = useState(0);
  const rules = useApi<OffRule[]>('/self-service/time-off-rules', [tick]);
  const blank = { kind: 'BLACKOUT' as 'BLACKOUT' | 'CAP', groupId: '', startDate: '', endDate: '', maxOff: 1, strict: false, reason: '' };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const canWrite = can('config:write');
  const add = async () => {
    setErr('');
    try { await api('/self-service/time-off-rules', { method: 'POST', body: { kind: f.kind, groupId: f.groupId || null, startDate: f.startDate, endDate: f.endDate || f.startDate, maxOff: f.kind === 'CAP' ? f.maxOff : null, strict: f.strict, reason: f.reason } }); setF(blank); setTick((n) => n + 1); }
    catch (e: any) { setErr(e.message); }
  };
  const del = async (r: OffRule) => { try { await api(`/self-service/time-off-rules/${r.id}`, { method: 'DELETE' }); setTick((n) => n + 1); } catch (e: any) { setErr(e.message); } };
  return (
    <Card title={tx("a.SelfServicePanel.blackoutDatesAndDailyLimits")} sub={tx("a.SelfServicePanel.datesWhenLeaveCannotBe")}>
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      {rules.data === null ? (rules.error ? <LoadFailed what="the rules" error={rules.error} reload={rules.reload} /> : <Waiting what="the rules" shape="table" reload={rules.reload} />) : rules.data.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.SelfServicePanel.noRulesYet")}</p> : (
        <table className="w-full text-[12px]">
          <thead className="text-start text-[#6B6B6B]"><tr><th className="py-1">{tx("a.SelfServicePanel.rule")}</th><th>{tx("a.SelfServicePanel.dates")}</th><th>{tx("a.SelfServicePanel.appliesTo")}</th><th>{tx("a.SelfServicePanel.ifSomeoneAsks")}</th><th /></tr></thead>
          <tbody>{rules.data!.map((r) => (
            <tr key={r.id} className="border-t border-[#E5E5E0]">
              <td className="py-1.5"><span className="font-semibold">{r.kind === 'BLACKOUT' ? tx("a.SelfServicePanel.noLeave") : tx("a.SelfServicePanel.atMostOffADay", { maxOff: r.maxOff })}</span>{r.reason ? <span className="text-[#6B6B6B]"> · {r.reason}</span> : null}</td>
              <td className="tabular-nums">{r.startDate}{r.endDate !== r.startDate ? ` to ${r.endDate}` : ''}</td>
              <td>{r.groupName ?? tx("a.SelfServicePanel.everyone")}</td><td>{r.strict ? tx("a.SelfServicePanel.refused") : tx("a.SelfServicePanel.aManagerDecides")}</td>
              <td className="text-end">{canWrite && <button type="button" className="underline text-[#BC3F3F]" onClick={() => del(r)}>{tx("a.SelfServicePanel.remove")}</button>}</td>
            </tr>))}</tbody>
        </table>
      )}
      {canWrite && (
        <div className="border-t border-[#E5E5E0] pt-3 flex flex-wrap items-end gap-3">
          <Field label={tx("a.SelfServicePanel.rule")}><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'BLACKOUT' | 'CAP' })}><option value="BLACKOUT">{tx("a.SelfServicePanel.noLeaveOnTheseDates")}</option><option value="CAP">{tx("a.SelfServicePanel.limitHowManyAreOff")}</option></Select></Field>
          {f.kind === 'CAP' && <Field label={tx("a.SelfServicePanel.mostPeopleOffADay")}><Input type="number" min={0} className="!w-20" value={f.maxOff} onChange={(e) => setF({ ...f, maxOff: Number(e.target.value) })} /></Field>}
          <Field label={tx("a.SelfServicePanel.from")}><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate })} /></Field>
          <Field label={tx("a.SelfServicePanel.to")}><Input type="date" value={f.endDate} min={f.startDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          <Field label={tx("a.SelfServicePanel.appliesTo")}><Select value={f.groupId} onChange={(e) => setF({ ...f, groupId: e.target.value })}><option value="">{tx("a.SelfServicePanel.everyone")}</option>{groups.map((g) => <option key={g.id} value={g.id}>{tx(g.name)}</option>)}</Select></Field>
          <Field label={tx("a.SelfServicePanel.ifSomeoneAsks")}><Select value={f.strict ? 'y' : 'n'} onChange={(e) => setF({ ...f, strict: e.target.value === 'y' })}><option value="n">{tx("a.SelfServicePanel.aManagerDecides")}</option><option value="y">{tx("a.SelfServicePanel.refuseIt")}</option></Select></Field>
          <Field label={tx("a.SelfServicePanel.reasonShownToStaff")}><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={tx("a.SelfServicePanel.yearEndClose")} /></Field>
          <Btn variant="primary" disabled={!f.startDate} onClick={add}>{tx("a.SelfServicePanel.addRule")}</Btn>
        </div>
      )}
    </Card>
  );
};

/** How VTO and overtime offers are ordered and released. The administrator decides; nothing is fixed in code. */
const OfferRules: React.FC = () => {
  const { can } = useForecast();
  const res = useApi<OfferPolicy>('/self-service/offer-policy');
  const [d, setD] = useState<OfferPolicy | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { if (res.data) setD(res.data); }, [res.data]);
  if (!d) return res.error ? <LoadFailed what="the offer rules" error={res.error} reload={res.reload} /> : <Waiting what="the offer rules" shape="lines" />;
  const canWrite = can('config:write');
  const set = <K extends keyof OfferPolicy>(k: K, v: OfferPolicy[K]) => { setD({ ...d, [k]: v }); setMsg(''); };
  const save = async () => { setErr(''); try { await api('/self-service/offer-policy', { method: 'PUT', body: d }); setMsg(tx("a.SelfServicePanel.savedNewOffersUseThese")); } catch (e: any) { setErr(e.message); } };
  return (
    <Card title={tx("a.SelfServicePanel.vtoAndOvertimeOffers")} sub={tx("a.SelfServicePanel.whoIsAskedFirstWhen")}>
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      {msg && <Banner kind="ok">{msg}</Banner>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
        <Field label={tx("a.SelfServicePanel.timeOffVtoWhoIs")}><Select disabled={!canWrite} value={d.vtoOrdering} onChange={(e) => set('vtoOrdering', e.target.value)}>{ORDER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label={tx("a.SelfServicePanel.overtimeWhoIsAskedFirst")}><Select disabled={!canWrite} value={d.overtimeOrdering} onChange={(e) => set('overtimeOrdering', e.target.value)}>{ORDER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label={tx("a.SelfServicePanel.seniorityOrder")} hint={tx("a.SelfServicePanel.onlyUsedWhenSeniorityIs")}><Select disabled={!canWrite} value={d.reverseSeniority ? 'y' : 'n'} onChange={(e) => set('reverseSeniority', e.target.value === 'y')}><option value="n">{tx("a.SelfServicePanel.mostSeniorFirst")}</option><option value="y">{tx("a.SelfServicePanel.leastSeniorFirst")}</option></Select></Field>
        <Field label={tx("a.SelfServicePanel.offerStaysOpen")} hint={tx("a.SelfServicePanel.neverLongerThanUntilThe")}><div className="flex items-center gap-2"><Input type="number" min={5} max={10080} disabled={!canWrite} value={d.offerMinutes} onChange={(e) => set('offerMinutes', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">minutes</span></div></Field>
        <Field label={tx("a.SelfServicePanel.askInWavesOf")} hint={tx("a.SelfServicePanel.0AsksEveryoneAtOnce")}><div className="flex items-center gap-2"><Input type="number" min={0} max={500} disabled={!canWrite} value={d.waveSize} onChange={(e) => set('waveSize', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">people</span></div></Field>
        <Field label={tx("a.SelfServicePanel.waitBetweenWaves")}><div className="flex items-center gap-2"><Input type="number" min={1} max={1440} disabled={!canWrite} value={d.waveMinutes} onChange={(e) => set('waveMinutes', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">minutes</span></div></Field>
      </div>
      {canWrite && <div><Btn variant="primary" onClick={save}>{tx("a.SelfServicePanel.saveOfferRules")}</Btn></div>}
    </Card>
  );
};

export const SelfServicePanel: React.FC = () => {
  const { can } = useForecast();
  const res = useApi<Policy>('/self-service/policy');
  const [d, setD] = useState<Policy | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const canWrite = can('config:write');
  useEffect(() => { if (res.data) setD(res.data); }, [res.data]);
  if (res.loading && !d) return <Waiting what="the self-service rules" shape="lines" reload={res.reload} />;
  if (!d) return <LoadFailed what="the self-service rules" error={res.error || 'Try again in a moment.'} reload={res.reload} />;

  const set = <K extends keyof Policy>(k: K, v: Policy[K]) => { setD({ ...d, [k]: v }); setSaved(false); };
  const setEnt = (t: string, raw: string) => { const e = { ...d.entitlements }; if (raw === '') delete e[t]; else e[t] = Number(raw); set('entitlements', e); };
  const save = async () => { setError(''); try { await api('/self-service/policy', { method: 'PUT', body: d }); setSaved(true); } catch (e: any) { setError(e.message); } };

  return (
    <div className="space-y-6">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {saved && <Banner kind="ok">{tx("a.SelfServicePanel.savedTheAppUsesThese")}</Banner>}

      <Card title={tx("a.SelfServicePanel.timeOff")} sub={tx("a.SelfServicePanel.aRequestThatIsFar")}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-4xl">
          <Field label={tx("a.SelfServicePanel.approveAutomatically")} hint={tx("a.SelfServicePanel.offEveryRequestGoesTo")}><Select disabled={!canWrite} value={yesNo(d.timeOffAutoApprove)} onChange={(e) => set('timeOffAutoApprove', e.target.value === 'y')}><option value="n">{tx("a.SelfServicePanel.noAManagerDecides")}</option><option value="y">{tx("a.SelfServicePanel.yesWhenTheRulesPass")}</option></Select></Field>
          <Field label={tx("a.SelfServicePanel.noticeNeeded")} hint={tx("a.SelfServicePanel.daysBeforeTheFirstDay")}><div className="flex items-center gap-2"><Input type="number" min={0} max={365} disabled={!canWrite} value={d.timeOffMinNoticeDays} onChange={(e) => set('timeOffMinNoticeDays', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">days</span></div></Field>
          <Field label={tx("a.SelfServicePanel.mostPeopleOffAtOnce")} hint={tx("a.SelfServicePanel.shareOfAWfmGroup")}><div className="flex items-center gap-2"><Input type="number" min={0} max={100} disabled={!canWrite} value={d.timeOffMaxOffPercent} onChange={(e) => set('timeOffMaxOffPercent', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">%</span></div></Field>
        </div>
        <div className="max-w-4xl border-t border-[#E5E5E0] pt-4">
          <div className="text-[12px] font-semibold mb-2">{tx("a.SelfServicePanel.daysEachPersonGetsA")}</div>
          <p className="text-[11px] text-[#6B6B6B] mb-3">{tx("a.SelfServicePanel.leaveABoxEmptyFor")}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {TYPES.map((t) => <Field key={t.id} label={tx(t.label)}><Input type="number" min={0} max={366} placeholder={tx("a.SelfServicePanel.noBalance")} disabled={!canWrite} value={d.entitlements[t.id] ?? ''} onChange={(e) => setEnt(t.id, e.target.value)} /></Field>)}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
            <Field label="Leave year starts on" hint="Month and day, for example 04-01. Change it between leave years: closed years are not recalculated.">
              <Input maxLength={5} placeholder="01-01" disabled={!canWrite} value={d.leaveYearStart ?? '01-01'} onChange={(e) => set('leaveYearStart', e.target.value)} />
            </Field>
            <Field label="People who join part way through">
              <Select disabled={!canWrite} value={yesNo(!!d.proRataJoiners)} onChange={(e) => set('proRataJoiners', e.target.value === 'y')}><option value="n">Get the full year</option><option value="y">Get a share from their hire date</option></Select>
            </Field>
            <Field label="Close a finished year by itself" hint="Days to wait after the year ends. Empty: someone closes it by hand.">
              <Input type="number" min={0} max={180} placeholder="By hand" disabled={!canWrite} value={d.autoCloseAfterDays ?? ''} onChange={(e) => set('autoCloseAfterDays', e.target.value === '' ? null : Number(e.target.value))} />
            </Field>
          </div>
          <div className="mt-4">
            <div className="text-[12px] font-semibold mb-1">Extra days for length of service</div>
            <p className="text-[11px] text-[#6B6B6B] mb-2">Counted on the first day of the leave year, from the hire date. The highest step reached applies; steps do not add up.</p>
            <div className="space-y-2">{(d.serviceBonus ?? []).map((b, i) => {
              const change = (patch: Partial<typeof b>) => set('serviceBonus', (d.serviceBonus ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} className="flex flex-wrap items-center gap-2 text-[12px]">
                  <Select className="!w-auto" disabled={!canWrite} value={b.type} onChange={(e) => change({ type: e.target.value })}>{TYPES.map((t) => <option key={t.id} value={t.id}>{tx(t.label)}</option>)}</Select>
                  <span>after</span><Input className="!w-20" type="number" min={1} max={60} disabled={!canWrite} value={b.afterYears} onChange={(e) => change({ afterYears: Number(e.target.value) })} />
                  <span>years, add</span><Input className="!w-20" type="number" min={0.5} step={0.5} disabled={!canWrite} value={b.days} onChange={(e) => change({ days: Number(e.target.value) })} /><span>days</span>
                  {canWrite && <button type="button" className="underline" onClick={() => set('serviceBonus', (d.serviceBonus ?? []).filter((_, j) => j !== i))}>Remove</button>}
                </div>
              );
            })}</div>
            {canWrite && <button type="button" className="underline text-[12px] mt-2" onClick={() => set('serviceBonus', [...(d.serviceBonus ?? []), { type: 'VACATION', afterYears: 5, days: 1 }])}>Add a step</button>}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <Field label={tx("a.SelfServicePanel.whenTheDaysBecomeAvailable")} hint={d.accrualMode === 'MONTHLY' ? tx("a.SelfServicePanel.oneTwelfthBuildsUpEach") : tx("a.SelfServicePanel.theWholeYearIsAvailable")}>
              <Select disabled={!canWrite} value={d.accrualMode ?? 'UPFRONT'} onChange={(e) => set('accrualMode', e.target.value as 'UPFRONT' | 'MONTHLY')}><option value="UPFRONT">{tx("a.SelfServicePanel.allAtTheStartOf")}</option><option value="MONTHLY">{tx("a.SelfServicePanel.buildingUpMonthByMonth")}</option></Select>
            </Field>
            <Field label={tx("a.SelfServicePanel.unusedDaysCarriedIntoNext")} hint={tx("a.SelfServicePanel.upToThisManyPer")}>
              <div className="grid grid-cols-3 gap-2">{TYPES.filter((t) => d.entitlements[t.id] !== undefined).map((t) => (
                <label key={t.id} className="text-[11px] text-[#6B6B6B]">{tx(t.label)}<Input type="number" min={0} max={366} placeholder="0" disabled={!canWrite} value={d.carryOverDays?.[t.id] ?? ''} onChange={(e) => { const c = { ...(d.carryOverDays ?? {}) }; if (e.target.value === '') delete c[t.id]; else c[t.id] = Number(e.target.value); set('carryOverDays', c); }} /></label>
              ))}</div>
            </Field>
            <Field label={tx("a.SelfServicePanel.carriedDaysMustBeUsed")} hint={tx("a.SelfServicePanel.monthAndDayForExample")}>
              <div className="grid grid-cols-3 gap-2">{TYPES.filter((t) => (d.carryOverDays?.[t.id] ?? 0) > 0).map((t) => (
                <label key={t.id} className="text-[11px] text-[#6B6B6B]">{tx(t.label)}<Input placeholder={tx("a.SelfServicePanel.mmDd")} maxLength={5} disabled={!canWrite} value={d.carryExpiry?.[t.id] ?? ''} onChange={(e) => { const c = { ...(d.carryExpiry ?? {}) }; if (e.target.value === '') delete c[t.id]; else c[t.id] = e.target.value; setD({ ...d, carryExpiry: c }); }} /></label>
              ))}{TYPES.every((t) => (d.carryOverDays?.[t.id] ?? 0) === 0) && <span className="col-span-3 text-[11px] text-[#6B6B6B]">{tx("a.SelfServicePanel.setALimitForCarried")}</span>}</div>
            </Field>
          </div>
        </div>
      </Card>

      <TimeOffRules />

      <Card title={tx("a.SelfServicePanel.availability")} sub={tx("a.SelfServicePanel.hoursAPersonPrefersAre")}>
        <div className="max-w-md"><Field label={tx("a.SelfServicePanel.employeesCanSetHoursThey")}><Select disabled={!canWrite} value={yesNo(d.agentCanEditAvailability)} onChange={(e) => set('agentCanEditAvailability', e.target.value === 'y')}><option value="n">{tx("a.SelfServicePanel.noPreferredHoursOnly")}</option><option value="y">{tx("a.SelfServicePanel.yes")}</option></Select></Field></div>
      </Card>

      <Card title={tx("a.SelfServicePanel.shiftSwapsAndGiveaways")} sub={tx("a.SelfServicePanel.everySwapIsTriedOn")}>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 max-w-5xl">
          <Field label={tx("a.SelfServicePanel.approveAutomatically")} hint={tx("a.SelfServicePanel.whenTheChangeIsClean")}><Select disabled={!canWrite} value={yesNo(d.swapAutoApprove)} onChange={(e) => set('swapAutoApprove', e.target.value === 'y')}><option value="n">{tx("a.SelfServicePanel.noAManagerDecides")}</option><option value="y">{tx("a.SelfServicePanel.yesWhenTheRulesPass")}</option></Select></Field>
          <Field label={tx("a.SelfServicePanel.coverASwapMayGive")} hint={tx("a.SelfServicePanel.extra15MinuteIntervalsBelow")}><div className="flex items-center gap-2"><Input type="number" min={0} max={96} disabled={!canWrite} value={d.swapMaxExtraGapSlots} onChange={(e) => set('swapMaxExtraGapSlots', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">intervals</span></div></Field>
          <Field label={tx("a.SelfServicePanel.noticeNeeded")} hint={tx("a.SelfServicePanel.hoursBeforeTheEarlierShift")}><div className="flex items-center gap-2"><Input type="number" min={0} max={720} disabled={!canWrite} value={d.swapMinNoticeHours} onChange={(e) => set('swapMinNoticeHours', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">hours</span></div></Field>
          <Field label={tx("a.SelfServicePanel.boardStaysOpen")} hint={tx("a.SelfServicePanel.howLongAnOfferedShift")}><div className="flex items-center gap-2"><Input type="number" min={1} max={720} disabled={!canWrite} value={d.swapBoardHours} onChange={(e) => set('swapBoardHours', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">hours</span></div></Field>
        </div>
      </Card>

      <Card title={tx("a.SelfServicePanel.whoApprovesFirst")} sub={tx("a.SelfServicePanel.aTeamSSupervisorDeputy")}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-4xl items-start">
          <Field label={tx("a.SelfServicePanel.supervisorDecidesFirst")} hint={tx("a.SelfServicePanel.offOnlyManagersAndSchedulers")}><Select disabled={!canWrite} value={yesNo(d.supervisorFirst)} onChange={(e) => set('supervisorFirst', e.target.value === 'yes')}><option value="yes">{tx("a.SelfServicePanel.yes")}</option><option value="no">{tx("a.SelfServicePanel.no")}</option></Select></Field>
          <Field label={tx("a.SelfServicePanel.tellTheManagersAfter")} hint={tx("a.SelfServicePanel.hoursARequestWaitsFor")}><div className="flex items-center gap-2"><Input type="number" min={1} max={720} disabled={!canWrite || !d.supervisorFirst} value={d.escalateHours} onChange={(e) => set('escalateHours', Number(e.target.value))} /><span className="text-[12px] text-[#6B6B6B]">hours</span></div></Field>
          <Field label={tx("a.SelfServicePanel.supervisorsSeeOnlyTheirOwn")} hint={tx("a.SelfServicePanel.offTheyCanReadEveryone")}><Select disabled={!canWrite} value={yesNo(d.limitSupervisorsToTeams)} onChange={(e) => set('limitSupervisorsToTeams', e.target.value === 'yes')}><option value="yes">{tx("a.SelfServicePanel.yes")}</option><option value="no">{tx("a.SelfServicePanel.no")}</option></Select></Field>
        </div>
        {d.limitSupervisorsToTeams && <p className="text-[12px] text-[#B7791F]">{tx("a.SelfServicePanel.beforeYouSwitchThisOn")}</p>}
      </Card>

      <Card title={tx("a.SelfServicePanel.whoCanSeeTheTeam")} sub={tx("a.SelfServicePanel.theTeamPageInThe")}>
        <div className="max-w-xl">
          <Field label={tx("a.SelfServicePanel.colleaguesCanSee")} hint={tx("a.SelfServicePanel.nobodyIsEverToldThat")}>
            <Select disabled={!canWrite} value={d.teamView ?? 'MANAGERS'} onChange={(e) => set('teamView', e.target.value as Policy['teamView'])}>
              <option value="MANAGERS">{tx("a.SelfServicePanel.nothingOnlyTeamLeadsRecommended")}</option>
              <option value="PEERS_NOW">{tx("a.SelfServicePanel.whoInTheirTeamIs")}</option>
              <option value="PEERS_ROSTER">{tx("a.SelfServicePanel.theirTeamSRosterFor")}</option>
            </Select>
          </Field>
        </div>
      </Card>

      {canWrite && <div><Btn variant="primary" onClick={save}>{tx("a.SelfServicePanel.saveRules")}</Btn></div>}

      <OfferRules />
    </div>
  );
};
