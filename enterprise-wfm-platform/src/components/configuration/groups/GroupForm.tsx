/**
 * Create or edit a WFM group. Fields are grouped by what they do; a change that moves staffing numbers or weekly hours asks for a reason, and says
 * what already exists that the change touches.
 */
import React, { useMemo, useState } from 'react';
import { api, Employee, GroupDto, RotationPattern, Team } from '../../../services/api';
import { Banner, Btn, Card, Field, Input, Select } from '../../forecasting/ui';
import { PersonPicker } from '../../common/PersonPicker';
import { useApi } from '../../forecasting/hooks';
import { LIBRARY, type SavedTemplate } from '../../scheduling/rotationLibrary';
import { Combobox } from '../../common/Combobox';
import type { ComboGroup } from '../../../services/comboFilter';
import { DAYS_LONG, GroupImpact, IMPACT_LABEL, Section, Site, useDebounced } from './shared';
import { ZoneField } from './ZoneField';
import { Switch } from '../../common/Switch';
import { useForecast } from '../../../services/forecastStore';
import { defaultZone } from '../../../services/timeZones';

import { t as tr } from '../../../i18n';
export type GroupFormValues = {
  name: string; description: string; siteId: string | null; managerId: string | null; timezone: string; defaultRotationRef: string | null; serviceLevelGoal: number; serviceLevelThresholdSec: number; targetOccupancy: number;
  shrinkagePercent: number; chatEfficiency: number; method: 'erlang_c' | 'erlang_a'; patienceSec: number; blended: boolean; model: string; fteHoursWeek: number; payWeekStart: number | null; weekendDays: number[] | null; allocationEnabled: boolean; allocationAdjust: boolean; chatConcurrency: number; messagingConcurrency: number; smsConcurrency: number; deferrableConcurrency: number; channelTargets: Record<string, { answerSec?: number; serviceLevelGoal?: number }>;
};
export const DEFAULTS: GroupFormValues = {
  name: '', description: '', siteId: null, managerId: null, timezone: 'UTC', defaultRotationRef: null, serviceLevelGoal: 80, serviceLevelThresholdSec: 20, targetOccupancy: 85, shrinkagePercent: 30, chatEfficiency: 0.85, method: 'erlang_c', patienceSec: 120, blended: false, model: 'auto', fteHoursWeek: 40, payWeekStart: null, weekendDays: null, allocationEnabled: false, allocationAdjust: false, chatConcurrency: 2, messagingConcurrency: 3, smsConcurrency: 4, deferrableConcurrency: 1, channelTargets: {},
};
export const valuesOf = (g: GroupDto): GroupFormValues => ({
  name: g.name, description: g.description ?? '', siteId: g.siteId ?? null, managerId: g.managerId ?? null, timezone: g.timezone, defaultRotationRef: g.defaultRotationRef ?? null, serviceLevelGoal: g.serviceLevelGoal, serviceLevelThresholdSec: g.serviceLevelThresholdSec, targetOccupancy: g.targetOccupancy,
  shrinkagePercent: g.shrinkagePercent, chatEfficiency: g.chatEfficiency ?? 0.85, method: g.method, patienceSec: g.patienceSec, blended: g.blended, model: g.model, fteHoursWeek: g.fteHoursWeek, payWeekStart: g.payWeekStart ?? null, weekendDays: g.weekendDays ?? null, allocationEnabled: !!g.allocationEnabled, allocationAdjust: !!g.allocationAdjust, chatConcurrency: g.chatConcurrency ?? 2, messagingConcurrency: g.messagingConcurrency ?? 3, smsConcurrency: g.smsConcurrency ?? 4, deferrableConcurrency: g.deferrableConcurrency ?? 1, channelTargets: g.channelTargets ?? {},
});

/** Plain-language names of the staffing and pay settings this edit moves. */
export const movedBy = (before: GroupFormValues, now: GroupFormValues): string[] =>
  Object.entries(IMPACT_LABEL).filter(([k]) => JSON.stringify((before as any)[k]) !== JSON.stringify((now as any)[k])).map(([, label]) => label);

/** What is wrong with the form, in words; empty when it can be saved. */
export function problemsOf(f: GroupFormValues): string[] {
  const out: string[] = [];
  if (!f.name.trim()) out.push('Give the group a name.');
  const range = (v: number, lo: number, hi: number, what: string) => { if (!Number.isFinite(v) || v < lo || v > hi) out.push(`${what} must be between ${lo} and ${hi}.`); };
  range(f.serviceLevelGoal, 1, 99, 'Service level goal'); range(f.serviceLevelThresholdSec, 1, 600, 'Answer within'); range(f.targetOccupancy, 31, 100, 'Occupancy cap');
  range(f.shrinkagePercent, 0, 90, 'Shrinkage'); range(f.chatEfficiency, 0.3, 1, 'Chat efficiency'); range(f.fteHoursWeek, 10, 60, 'Full-time hours');
  if (f.weekendDays && (f.weekendDays.length < 1 || f.weekendDays.length > 3)) out.push('Choose one to three weekend days, or use the company setting.');
  if (f.method === 'erlang_a') range(f.patienceSec, 10, 3600, 'Customer patience');
  return out;
}

export type PeopleChoice = { teamIds: string[]; employees: { id: string; name: string }[] };

/** Choose whole teams and named people to put in the group as soon as it exists. */
const PeoplePicker: React.FC<{ teams: Team[]; value: PeopleChoice; onChange: (v: PeopleChoice) => void }> = ({ teams, value, onChange }) => {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const [found, setFound] = useState<Employee[]>([]);
  React.useEffect(() => {
    if (search.length < 2) { setFound([]); return; }
    let live = true;
    api<Employee[]>(`/workforce/employees?q=${encodeURIComponent(search)}&status=ACTIVE`).then((r) => live && setFound(r.slice(0, 20))).catch(() => live && setFound([]));
    return () => { live = false; };
  }, [search]);
  const chosen = new Set(value.employees.map((e) => e.id));
  const teamCount = teams.filter((t) => value.teamIds.includes(t.id)).reduce((n, t) => n + t.memberCount, 0);
  return (
    <div className="space-y-3">
      {teams.length > 0 && (
        <div>
          <div className="text-[12px] font-semibold text-[#171717] mb-1">{tr("a.GroupForm.teams")}{' '}<span className="font-normal text-[#6B6B6B]">{tr("a.GroupForm.everyActiveMemberIsAdded")}</span></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-1.5 max-h-40 overflow-auto">
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-2 text-[13px] border border-[#E5E5E0] rounded px-2.5 py-1.5 bg-white cursor-pointer">
                <input type="checkbox" checked={value.teamIds.includes(t.id)} onChange={(e) => onChange({ ...value, teamIds: e.target.checked ? [...value.teamIds, t.id] : value.teamIds.filter((x) => x !== t.id) })} />
                <span className="flex-1 truncate">{t.name}</span><span className="text-[11px] text-[#6B6B6B]">{t.memberCount}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="max-w-md">
        <Field label={tr("a.GroupForm.individualPeople")} hint={tr("a.GroupForm.searchByNameOrNumber")}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("a.GroupForm.typeAtLeastTwoLetters")} />
        </Field>
        {search.length >= 2 && (
          <div className="border border-[#E5E5E0] rounded-md bg-white divide-y divide-[#E5E5E0] max-h-40 overflow-auto mt-1">
            {found.filter((e) => !chosen.has(e.id)).length === 0 ? <div className="p-2 text-[12px] text-[#6B6B6B]">{tr("a.GroupForm.noOneNewMatches")}</div>
              : found.filter((e) => !chosen.has(e.id)).map((e) => <button key={e.id} type="button" className="w-full text-start p-2 text-[12px] hover:bg-[#F5F5F0]" onClick={() => { onChange({ ...value, employees: [...value.employees, { id: e.id, name: e.name }] }); setQ(''); }}>{e.name} <span className="text-[#6B6B6B]">{e.employeeNumber} · {e.teamName ?? tr("a.GroupForm.noTeam")}</span></button>)}
          </div>
        )}
      </div>
      {value.employees.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.employees.map((e) => <span key={e.id} className="inline-flex items-center gap-1 text-[12px] bg-[#F5F5F0] rounded-full ps-2.5 pe-1.5 py-0.5">{e.name}<button type="button" aria-label={tr("a.GroupForm.remove", { name: e.name })} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => onChange({ ...value, employees: value.employees.filter((x) => x.id !== e.id) })}>×</button></span>)}
        </div>
      )}
      <p className="text-[12px] text-[#6B6B6B]">{value.teamIds.length + value.employees.length === 0 ? tr("a.GroupForm.optionalYouCanAlsoAdd") : `${value.teamIds.length} team${value.teamIds.length === 1 ? '' : 's'} (about ${teamCount} people) and ${value.employees.length} named ${value.employees.length === 1 ? 'person' : 'people'} will be added. Anyone without a primary group gets this one.`}</p>
    </div>
  );
};

export const GroupForm: React.FC<{
  id: string | null; initial: GroupFormValues; sites: Site[]; teams?: Team[]; onSave: (v: GroupFormValues, reason: string, people: PeopleChoice) => Promise<void>; onCancel: () => void;
}> = ({ id, initial, sites, teams = [], onSave, onCancel }) => {
  const [people, setPeople] = useState<PeopleChoice>({ teamIds: [], employees: [] });
  const [f, setF] = useState<GroupFormValues>(initial);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [impact, setImpact] = useState<GroupImpact | null>(null);
  const library = useApi<SavedTemplate[]>('/scheduling/rotations/templates');
  const { session, go } = useForecast();
  const siteGroups = useMemo<ComboGroup[]>(() => [{ label: tr("a.GroupForm.sites"), items: [{ value: '', label: tr("a.GroupForm.noSite") }, ...sites.filter((s) => s.status !== 'CLOSED' || s.id === f.siteId).map((s) => ({ value: s.id, label: s.name + (s.status === 'CLOSED' ? ' (closed)' : ''), right: s.regionName ?? undefined, keywords: s.code + ' ' + s.country + ' ' + s.timezone }))] }], [sites, f.siteId]);
  // only what has been created: the patterns made for this group on Rotation Patterns, and the patterns saved to the organisation's library. The built-in shapes are offered when a pattern is created, not here.
  const made = useApi<RotationPattern[]>(id ? '/scheduling/rotations?groupId=' + id : null, [id]);
  const createdPatterns = (made.data ?? []).filter((p) => p.templateRef);
  const nothingCreated = !!made.data || !id ? createdPatterns.length === 0 && (library.data ?? []).length === 0 : false;
  const rotationGroups = useMemo<ComboGroup[]>(() => {
    const seen = new Set<string>(['']);
    const fresh = <T extends { value: string }>(list: T[]) => list.filter((i) => !seen.has(i.value) && (seen.add(i.value), true));
    const patterns = fresh(createdPatterns.map((p) => ({ value: p.templateRef as string, label: p.name, right: p.cycleDays + '-day cycle' + (p.status === 'INACTIVE' ? ' · inactive' : '') })));
    const saved = fresh((library.data ?? []).map((t) => ({ value: t.id, label: t.name })));
    const cur = f.defaultRotationRef, builtIn = cur ? LIBRARY.find((p) => p.id === cur) : undefined;
    return [
      { label: tr("a.GroupForm.noPattern"), items: [{ value: '', label: tr("a.GroupForm.none") }] },
      ...(patterns.length ? [{ label: tr("a.GroupForm.createdForThisGroup"), items: patterns }] : []),
      ...(saved.length ? [{ label: tr("a.GroupForm.yourLibrary"), items: saved }] : []),
      ...(cur && !seen.has(cur) ? [{ label: tr("a.GroupForm.currentChoice"), items: [{ value: cur, label: builtIn ? builtIn.label : 'A pattern that is no longer available' }] }] : []),
    ];
  }, [made.data, library.data, f.defaultRotationRef]);
  const orgZone = session?.tenant?.timezone ?? null;
  const site = sites.find((s) => s.id === f.siteId) ?? null, siteZone = site?.timezone ?? null;
  // a new group starts on its site's clock (else the organisation's), and follows the site until someone chooses a zone themselves
  const [zoneTouched, setZoneTouched] = useState(!!id);
  React.useEffect(() => { if (!id && !zoneTouched) setF((s) => (s.timezone === defaultZone(siteZone, orgZone) ? s : { ...s, timezone: defaultZone(siteZone, orgZone) })); }, [id, zoneTouched, siteZone, orgZone]);
  const set = <K extends keyof GroupFormValues>(k: K, v: GroupFormValues[K]) => setF((s) => ({ ...s, [k]: v }));
  const num = (k: keyof GroupFormValues) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never);
  const moved = id ? movedBy(initial, f) : [];
  const problems = problemsOf(f);
  const needsReason = moved.length > 0;
  const touchesSchedules = id && (f.payWeekStart !== initial.payWeekStart || JSON.stringify(f.weekendDays) !== JSON.stringify(initial.weekendDays) || f.timezone !== initial.timezone);

  React.useEffect(() => { if (id && touchesSchedules && !impact) api<GroupImpact>(`/config/groups/${id}/impact`).then(setImpact).catch(() => undefined); }, [id, touchesSchedules, impact]);

  const save = async () => {
    setBusy(true); setError('');
    try { await onSave(f, reason.trim(), people); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Card title={id ? tr("a.GroupForm.editWfmGroup") : tr("a.GroupForm.newWfmGroup")} sub={id ? tr("a.GroupForm.staffingNumbersUseTheNew") : tr("a.GroupForm.setTheTargetsThenChoose")}>
      <div className="space-y-5">
        <Section title={tr("a.GroupForm.general")}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <Field label={tr("a.GroupForm.name")}><Input value={f.name} maxLength={80} onChange={(e) => set('name', e.target.value)} autoFocus={!id} /></Field>
            <Field label={tr("a.GroupForm.site")} hint={tr("a.GroupForm.whereThisGroupSPeople")}>
              <Combobox value={f.siteId ?? ''} onChange={(v) => set('siteId', v || null)} ariaLabel="Site" placeholder={tr("a.GroupForm.noSite")} searchPlaceholder="Search sites…" groups={siteGroups} />
            </Field>
            <Field label={tr("a.GroupForm.timeZone")} hint={tr("a.GroupForm.theClockThisGroupS")}>
              <ZoneField value={f.timezone} siteZone={siteZone} siteName={site?.name} orgZone={orgZone} onChange={(z, byPerson) => { if (byPerson) setZoneTouched(true); set('timezone', z); }} />
            </Field>
            <Field label={tr("a.GroupForm.groupManager")} hint={tr("a.GroupForm.getsWhatIsEscalatedAbove")}><PersonPicker ariaLabel="Group manager" value={f.managerId ?? ''} statuses="ONBOARDING,ACTIVE,LEAVE" only="manager" placeholder={tr("a.GroupForm.chooseTheManagerOptional")} onChange={(id) => set('managerId', id || null)} /></Field>
            <Field label={tr("a.GroupForm.rotationPattern")} hint={tr("a.GroupForm.optionalWhereRotationPatternsAnd")}>
              <Combobox value={f.defaultRotationRef ?? ''} onChange={(v) => set('defaultRotationRef', v || null)} ariaLabel="Rotation pattern" placeholder={tr("a.GroupForm.none")} searchPlaceholder="Search patterns…" groups={rotationGroups} />
              {nothingCreated && <div className="mt-1 text-[12px] text-[#6B6B6B]">{tr("a.GroupForm.noPatternsCreatedYet")}{' '}<button type="button" className="underline" onClick={() => go('rotations', 'scheduling')}>{tr("a.GroupForm.createOneInRotationPatterns")}</button></div>}
            </Field>
            <div className="md:col-span-2"><Field label={tr("a.GroupForm.description")}><Input value={f.description} maxLength={500} onChange={(e) => set('description', e.target.value)} /></Field></div>
          </div>
        </Section>

        <Section title={tr("a.GroupForm.serviceTargets")}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-start">
            <Field label={tr("a.GroupForm.serviceLevelGoal")} hint={tr("a.GroupForm.shareOfContactsAnsweredIn")}><Input type="number" min={1} max={99} value={f.serviceLevelGoal} onChange={num('serviceLevelGoal')} /></Field>
            <Field label={tr("a.GroupForm.answerWithinSeconds")} hint={tr("a.GroupForm.theTimeThatGoalIs")}><Input type="number" min={1} max={600} value={f.serviceLevelThresholdSec} onChange={num('serviceLevelThresholdSec')} /></Field>
            <Field label={tr("a.GroupForm.occupancyCap")} hint={tr("a.GroupForm.mostTimeAgentsShouldBe")}><Input type="number" min={31} max={100} value={f.targetOccupancy} onChange={num('targetOccupancy')} /></Field>
            <Field label={tr("a.GroupForm.shrinkage")} hint={tr("a.GroupForm.breaksTrainingAbsence")}><Input type="number" min={0} max={90} value={f.shrinkagePercent} onChange={num('shrinkagePercent')} /></Field>
            <Field label={tr("a.GroupForm.chatEfficiency")} hint={tr("a.GroupForm.howWellAgentsHandleChats")}><Input type="number" min={0.3} max={1} step={0.01} value={f.chatEfficiency} onChange={num('chatEfficiency')} /></Field>
          </div>
          <div className="mt-4">
            <div className="text-[13px] font-semibold">Other targets for some channels</div>
            <p className="text-[12px] text-[#6B6B6B] mb-2">Leave a box empty to use the target above.</p>
            <div className="space-y-2">{([['VIDEO', 'Video'], ['CHAT', 'Chat'], ['MESSAGING', 'Messaging'], ['SMS', 'SMS']] as const).map(([c, label]) => {
              const cur = f.channelTargets[c] ?? {};
              const change = (k: 'answerSec' | 'serviceLevelGoal', v: string) => {
                const next = { ...cur, [k]: v === '' ? undefined : Number(v) }, all = { ...f.channelTargets, [c]: next };
                if (next.answerSec === undefined && next.serviceLevelGoal === undefined) delete all[c];
                set('channelTargets', all);
              };
              return (
                <div key={c} className="grid grid-cols-[120px_160px_200px] items-center gap-3 text-[13px]">
                  <span>{label}</span>
                  <Input type="number" min={1} max={99} aria-label={`${label} service level goal`} placeholder="Goal %" value={cur.serviceLevelGoal ?? ''} onChange={(e) => change('serviceLevelGoal', e.target.value)} />
                  <Input type="number" min={1} max={86400} aria-label={`${label} answer within seconds`} placeholder="Answer within (seconds)" value={cur.answerSec ?? ''} onChange={(e) => change('answerSec', e.target.value)} />
                </div>
              );
            })}</div>
          </div>
        </Section>

        <Section title={tr("a.GroupForm.staffingMethod")}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-start">
            <Field label={tr("a.GroupForm.method")} hint={tr("a.GroupForm.erlangAAllowsForCustomers")}><Select value={f.method} onChange={(e) => set('method', e.target.value as GroupFormValues['method'])}><option value="erlang_c">{tr("a.GroupForm.erlangC")}</option><option value="erlang_a">{tr("a.GroupForm.erlangAWithAbandonment")}</option></Select></Field>
            <Field label={tr("a.GroupForm.customerPatienceSeconds")} hint={f.method === 'erlang_a' ? tr("a.GroupForm.howLongCallersWaitBefore") : tr("a.GroupForm.onlyUsedByErlangA")}><Input type="number" min={10} max={3600} disabled={f.method !== 'erlang_a'} value={f.patienceSec} onChange={num('patienceSec')} /></Field>
            <Field label={tr("a.GroupForm.chatsAtOnce")} tip={tr("a.GroupForm.howManyChatConversationsOne")}><Input type="number" min={1} max={10} value={f.chatConcurrency} onChange={num('chatConcurrency')} /></Field>
            <Field label={tr("a.GroupForm.messagingAtOnce")} tip={tr("a.GroupForm.howManyMessagingConversationsMessaging")}><Input type="number" min={1} max={10} value={f.messagingConcurrency} onChange={num('messagingConcurrency')} /></Field>
            <Field label={tr("a.GroupForm.smsAtOnce")} tip={tr("a.GroupForm.howManySmsConversationsOne")}><Input type="number" min={1} max={10} value={f.smsConcurrency} onChange={num('smsConcurrency')} /></Field>
            <Field label={tr("a.GroupForm.workItemsAtOnce")} tip={tr("a.GroupForm.howManyEmailOrWork")}><Input type="number" min={1} max={10} value={f.deferrableConcurrency} onChange={num('deferrableConcurrency')} /></Field>
            <Field label={tr("a.GroupForm.voiceAndChatShareAgents")} hint={tr("a.GroupForm.blendTheTwoIntoOne")}><Select value={f.blended ? 'yes' : 'no'} onChange={(e) => set('blended', e.target.value === 'yes')}><option value="no">{tr("a.GroupForm.noSeparate")}</option><option value="yes">{tr("a.GroupForm.yesBlended")}</option></Select></Field>
          </div>
        </Section>

        <Section title={tr("a.GroupForm.allocationOfAgents")}>
          <div className="space-y-2">
            <div className="flex items-center gap-2"><span className="text-[13px] font-semibold text-[#171717]">{tr("a.GroupForm.allocationOfAgents")}</span><span className="rounded-full border border-[#BFD3F5] bg-[#EEF4FF] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#1D4ED8]">{tr("a.GroupForm.new")}</span></div>
            <p className="text-[13px] text-[#525252] max-w-2xl">{tr("a.GroupForm.whenEnabledSupervisorsAndAdmins")}</p>
            <Switch checked={f.allocationEnabled} onChange={(on) => set('allocationEnabled', on)} label={tr("a.GroupForm.enableAllocationOfAgentsTime")} />
            {f.allocationEnabled && (
              <div className="pt-1" data-testid="allocation-adjust">
                <Switch checked={f.allocationAdjust} onChange={(on) => set('allocationAdjust', on)} label={tr("a.GroupForm.planThePeopleNeededFor")} />
                <p className="mt-1 text-[12px] text-[#6B6B6B] max-w-2xl">{tr("a.GroupForm.offThePeopleNeededOn")}</p>
              </div>
            )}
          </div>
        </Section>

        <Section title={tr("a.GroupForm.workingWeek")}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-start">
            <Field label={tr("a.GroupForm.payWeekStartsOn")} hint={tr("a.GroupForm.weeklyHoursAndOvertimeAre")}>
              <Select value={f.payWeekStart ?? ''} onChange={(e) => set('payWeekStart', e.target.value === '' ? null : Number(e.target.value))}><option value="">{tr("a.GroupForm.companySetting")}</option>{DAYS_LONG.map((n, i) => <option key={n} value={i}>{n}</option>)}</Select>
            </Field>
            <Field label={tr("a.GroupForm.weekendDays")} hint={tr("a.GroupForm.usedForWeekendPayAnd")}>
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-[13px] text-[#171717]"><input type="checkbox" checked={f.weekendDays === null} onChange={(e) => set('weekendDays', e.target.checked ? null : [5, 6])} />{' '}{tr("a.GroupForm.useTheCompanySetting")}</label>
                {f.weekendDays !== null && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1" role="group" aria-label={tr("a.GroupForm.weekendDays")}>
                    {DAYS_LONG.map((n, i) => { const on = f.weekendDays!.includes(i); return (
                      <label key={n} className="flex items-center gap-1 text-[13px] text-[#171717]">
                        <input type="checkbox" checked={on} disabled={(!on && f.weekendDays!.length >= 3) || (on && f.weekendDays!.length <= 1)} onChange={() => set('weekendDays', on ? f.weekendDays!.filter((x) => x !== i) : [...f.weekendDays!, i].sort((a, b) => a - b))} /> {n.slice(0, 3)}
                      </label>); })}
                  </div>
                )}
              </div>
            </Field>
            <Field label={tr("a.GroupForm.fullTimeHoursPerWeek")} hint={tr("a.GroupForm.whatCountsAs1Full")}><Input type="number" min={10} max={60} value={f.fteHoursWeek} onChange={num('fteHoursWeek')} /></Field>
          </div>
        </Section>

        {!id && (
          <Section title={tr("a.GroupForm.people")}>
            <PeoplePicker teams={teams} value={people} onChange={setPeople} />
          </Section>
        )}

        {touchesSchedules && impact && impact.scheduleVersions + impact.forecastVersions > 0 && (
          <Banner kind="warn">{tr("a.GroupForm.thisGroupAlreadyHasSchedule", { scheduleVersions: impact.scheduleVersions })}{impact.scheduleVersions === 1 ? '' : 's'}{impact.publishedSchedules ? tr("a.GroupForm.publishedAndStillRunning", { publishedSchedules: impact.publishedSchedules }) : ''}{' '}{tr("a.GroupForm.andForecast", { forecastVersions: impact.forecastVersions })}{impact.forecastVersions === 1 ? '' : 's'}.
            Changing the pay week or time zone does not move their shifts, but weekly hours, overtime and adherence on them may be counted differently. Check them in Schedule Quality afterwards.
          </Banner>
        )}
        {needsReason && (
          <div className="max-w-xl">
            <Field label={`Why are you changing the ${moved.join(', ')}?`} hint={tr("a.GroupForm.staffingNumbersAndWeeklyHours")}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("a.GroupForm.forExampleNewClientContract")} />
            </Field>
          </div>
        )}
        {problems.length > 0 && <ul className="text-[12px] text-[#BC3F3F] list-disc ps-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
        <div className="flex gap-2">
          <Btn variant="primary" disabled={busy || problems.length > 0 || (needsReason && reason.trim().length < 3)} onClick={save}>{busy ? tr("a.GroupForm.saving") : id ? tr("a.GroupForm.saveChanges") : tr("a.GroupForm.createGroup")}</Btn>
          <Btn onClick={onCancel}>{tr("a.GroupForm.cancel")}</Btn>
        </div>
      </div>
    </Card>
  );
};
