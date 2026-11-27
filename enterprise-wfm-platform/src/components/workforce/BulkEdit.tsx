/**
 * Workforce › Employees › edit several people at once. Tick "Change" next to each thing to set it on everyone selected; anything not ticked is left
 * exactly as it is. Groups and skills can be added or removed without touching the rest of what each person has. A reason is required and is
 * kept in the audit trail for every person changed.
 */
import React, { useState } from 'react';
import { api, Employee, EMP_STATUS_LABEL, EmploymentType, EmployeeStatus, ShiftConsistency, ShiftTemplate, Skill, Team, TYPE_LABEL } from '../../services/api';
import { Banner, Btn, Busy, Card, Input, Select } from '../forecasting/ui';

import { t as tr } from '../../i18n';
type Result = { updated: number; skipped: { id: string; name: string; reason: string }[] };
const slotOfTime = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim()); return m ? Math.min(95, Math.floor((+m[1] * 60 + +m[2]) / 15)) : null; };

/** One thing that can be changed: a checkbox to opt in, then the control. */
const Row: React.FC<{ on: boolean; toggle: () => void; label: string; hint?: string; /** the label already says what happens ("Add skills"), so it is not prefixed with "Change" */ plain?: boolean; children: React.ReactNode }> = ({ on, toggle, label, hint, plain, children }) => (
  <div className={`rounded-md border p-2.5 ${on ? 'border-brand bg-white' : 'border-[#E5E5E0] bg-[#FAFAF8]'}`}>
    <label className="flex items-center gap-2 text-[12px] font-semibold cursor-pointer"><input type="checkbox" checked={on} onChange={toggle} />{plain ? label : `Change ${label[0].toLowerCase()}${label.slice(1)}`}</label>
    {hint && <div className="text-[11px] text-[#6B6B6B] ms-6">{hint}</div>}
    <div className={`mt-1.5 ${on ? '' : 'opacity-40 pointer-events-none'}`}>{children}</div>
  </div>
);

/**
 * A long list to tick from (groups, skills): what is ticked shows as chips at the top, a search box narrows the list, and the list scrolls inside
 * its own box instead of running down the page. `levels` adds a 1 to 5 level to each row, for skills.
 */
const MultiPick: React.FC<{
  items: { id: string; name: string }[]; selected: string[]; onChange: (ids: string[]) => void; empty: string;
  levels?: { value: Record<string, number>; onChange: (id: string, level: number) => void };
}> = ({ items, selected, onChange, empty, levels }) => {
  const [q, setQ] = useState('');
  if (items.length === 0) return <span className="text-[12px] text-[#6B6B6B]">{empty}</span>;
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const name = (id: string) => items.find((i) => i.id === id)?.name ?? id;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="space-y-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-brand text-white text-[12px] ps-2.5 pe-1.5 py-0.5">
              {name(id)}{levels ? ` · ${levels.value[id] ?? 3}` : ''}
              <button type="button" onClick={() => toggle(id)} aria-label={`Remove ${name(id)}`} className="px-0.5 opacity-80 hover:opacity-100">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Input placeholder={tr("a.BulkEdit.search", { length: items.length })} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="shrink-0 text-[11px] text-[#525252] whitespace-nowrap">
          {q.trim() && shown.length > 0 && <button type="button" className="underline me-2" onClick={() => onChange([...selected, ...shown.map((i) => i.id).filter((id) => !selected.includes(id))])}>{tr("a.BulkEdit.selectAllShown", { length: shown.length })}</button>}
          {selected.length > 0 && <button type="button" className="underline" onClick={() => onChange([])}>{tr("a.BulkEdit.clear")}</button>}
        </span>
      </div>
      <div className="max-h-44 overflow-y-auto rounded border border-[#E5E5E0] bg-white p-1.5">
        {shown.length === 0 ? <div className="px-1 py-1 text-[12px] text-[#6B6B6B]">{tr("a.BulkEdit.noMatch")}</div> : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3">
            {shown.map((i) => (
              <div key={i.id} className="flex items-center gap-2 py-1 text-[13px]">
                <label className="flex flex-1 min-w-0 items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={selected.includes(i.id)} onChange={() => toggle(i.id)} /><span className="truncate" title={i.name}>{i.name}</span></label>
                {levels && <select disabled={!selected.includes(i.id)} value={levels.value[i.id] ?? 3} onChange={(e) => levels.onChange(i.id, Number(e.target.value))} aria-label={tr("a.BulkEdit.levelFor", { name: i.name })} className="border border-[#E5E5E0] rounded p-0.5 text-[12px] disabled:opacity-40">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const BulkEdit: React.FC<{
  people: { id: string; name: string }[]; groups: { id: string; name: string }[]; teams: Team[]; skills: Skill[]; templates: ShiftTemplate[];
  onDone: (text: string) => void; onCancel: () => void;
  /** One change already ticked, for the quick buttons of the bulk bar (assign team, group, skill, contract). */
  preset?: 'team' | 'primaryGroup' | 'addSkills' | 'contract';
}> = ({ people, groups, teams, skills, templates, onDone, onCancel, preset }) => {
  const [on, setOn] = useState<Record<string, boolean>>(preset ? { [preset]: true } : {});
  const flip = (k: string) => setOn((s) => ({ ...s, [k]: !s[k] }));
  const [v, setV] = useState({
    teamId: '', primaryGroupId: '', status: 'ACTIVE' as EmployeeStatus, employmentType: 'FULL_TIME' as EmploymentType, weeklyContractHours: 40, maxWeeklyHours: 40, workDaysPerWeek: 5, minRestHours: 11, maxConsecutiveDays: 6, minDaysOffTogether: 2, minWeekendsOffMonth: 2,
    allowWeekend: true, allowOvernight: false, nightShiftConsent: false, preferredTemplateId: '', shiftConsistency: 'DEFAULT' as ShiftConsistency, fixedStart: '',
  });
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((s) => ({ ...s, [k]: x }));
  const num = (k: 'weeklyContractHours' | 'maxWeeklyHours' | 'workDaysPerWeek' | 'minRestHours' | 'maxConsecutiveDays' | 'minDaysOffTogether' | 'minWeekendsOffMonth') => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value));
  const [addGroups, setAddGroups] = useState<string[]>([]);
  const [removeGroups, setRemoveGroups] = useState<string[]>([]);
  const [addSkills, setAddSkills] = useState<Record<string, number>>({});
  const [removeSkills, setRemoveSkills] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [progress, setProgress] = useState('');

  const activeSkills = skills.filter((s) => s.status === 'ACTIVE');

  const changes: Record<string, unknown> = {};
  if (on.team) changes.teamId = v.teamId || null;
  if (on.primaryGroup) changes.primaryGroupId = v.primaryGroupId || null;
  if (on.status) changes.status = v.status;
  if (on.type) changes.employmentType = v.employmentType;
  if (on.contract) changes.weeklyContractHours = v.weeklyContractHours;
  if (on.maxHours) changes.maxWeeklyHours = v.maxWeeklyHours;
  if (on.days) changes.workDaysPerWeek = v.workDaysPerWeek;
  if (on.rest) changes.minRestHours = v.minRestHours;
  if (on.run) changes.maxConsecutiveDays = v.maxConsecutiveDays;
  if (on.offTogether) changes.minDaysOffTogether = v.minDaysOffTogether;
  if (on.weekendsOff) changes.minWeekendsOffMonth = v.minWeekendsOffMonth;
  if (on.weekend) changes.allowWeekend = v.allowWeekend;
  if (on.overnight) changes.allowOvernight = v.allowOvernight;
  if (on.consent) changes.nightShiftConsent = v.nightShiftConsent;
  if (on.template) changes.preferredTemplateId = v.preferredTemplateId || null;
  if (on.consistency) changes.shiftConsistency = v.shiftConsistency;
  if (on.fixedStart) changes.fixedStartSlot = slotOfTime(v.fixedStart);
  const eligibleGroups = on.addGroups || on.removeGroups ? { add: on.addGroups ? addGroups : [], remove: on.removeGroups ? removeGroups : [] } : undefined;
  const skillChange = on.addSkills || on.removeSkills ? { add: on.addSkills ? Object.entries(addSkills).map(([skillId, proficiency]) => ({ skillId, proficiency })) : [], remove: on.removeSkills ? removeSkills : [] } : undefined;
  const anything = Object.keys(changes).length > 0 || (eligibleGroups && (eligibleGroups.add.length || eligibleGroups.remove.length)) || (skillChange && (skillChange.add.length || skillChange.remove.length));
  const count = Object.keys(changes).length + (eligibleGroups ? 1 : 0) + (skillChange ? 1 : 0);

  /** The server takes up to 500 people per request, so a bigger selection goes in batches, one after another, and the counts are added up. */
  const BATCH = 500;
  const apply = async () => {
    if (people.length > 1000 && !confirm(`This changes ${people.length.toLocaleString('en-US')} people. Continue?`)) return;
    setBusy(true); setError(''); setResult(null); setProgress('');
    const total: Result = { updated: 0, skipped: [] };
    try {
      for (let i = 0; i < people.length; i += BATCH) {
        if (people.length > BATCH) setProgress(`Updating ${Math.min(i + BATCH, people.length).toLocaleString('en-US')} of ${people.length.toLocaleString('en-US')}…`);
        const r = await api<Result>('/workforce/employees/bulk', { method: 'POST', timeoutMs: 120_000, body: { ids: people.slice(i, i + BATCH).map((x) => x.id), changes, ...(eligibleGroups ? { eligibleGroups } : {}), ...(skillChange ? { skills: skillChange } : {}), reason: reason.trim() } });
        total.updated += r.updated; total.skipped.push(...r.skipped);
      }
      setResult(total);
      if (total.updated > 0 && total.skipped.length === 0) onDone(`${total.updated.toLocaleString('en-US')} ${total.updated === 1 ? 'person' : 'people'} updated.`);
    } catch (e: any) {
      setResult(total.updated || total.skipped.length ? total : null);
      setError(total.updated ? `Stopped after ${total.updated.toLocaleString('en-US')} of ${people.length.toLocaleString('en-US')} people were updated: ${e.message}` : e.message);
    } finally { setBusy(false); setProgress(''); }
  };

  return (
    <Card title={`Edit ${people.length.toLocaleString('en-US')} ${people.length === 1 ? 'person' : 'people'} at once`}
      sub={`${people.slice(0, 4).map((p) => p.name).join(', ')}${people.length > 4 ? ` and ${(people.length - 4).toLocaleString('en-US')} more` : ''}. Tick what to change; everything else stays as it is.`}
      actions={<Btn onClick={onCancel}>{tr("a.BulkEdit.cancel")}</Btn>}>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        <Row on={!!on.team} toggle={() => flip('team')} label={tr("a.BulkEdit.team")}><Select value={v.teamId} onChange={(e) => set('teamId', e.target.value)}><option value="">{tr("a.BulkEdit.noTeam")}</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Row>
        <Row on={!!on.primaryGroup} toggle={() => flip('primaryGroup')} label={tr("a.BulkEdit.mainWfmGroup")} hint={tr("a.BulkEdit.keepsTheOtherGroupsThey")}><Select value={v.primaryGroupId} onChange={(e) => set('primaryGroupId', e.target.value)}><option value="">{tr("a.BulkEdit.none")}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></Row>
        <Row on={!!on.status} toggle={() => flip('status')} label={tr("a.BulkEdit.status")}><Select value={v.status} onChange={(e) => set('status', e.target.value as EmployeeStatus)}>{Object.entries(EMP_STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Row>
        <Row on={!!on.type} toggle={() => flip('type')} label={tr("a.BulkEdit.employmentType")}><Select value={v.employmentType} onChange={(e) => set('employmentType', e.target.value as EmploymentType)}>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Row>
        <Row on={!!on.contract} toggle={() => flip('contract')} label={tr("a.BulkEdit.contractHoursWeek")}><Input type="number" min={0} max={80} value={v.weeklyContractHours} onChange={num('weeklyContractHours')} /></Row>
        <Row on={!!on.maxHours} toggle={() => flip('maxHours')} label={tr("a.BulkEdit.maximumHoursWeek")}><Input type="number" min={1} max={84} value={v.maxWeeklyHours} onChange={num('maxWeeklyHours')} /></Row>
        <Row on={!!on.days} toggle={() => flip('days')} label={tr("a.BulkEdit.daysPerWeekMax")}><Input type="number" min={1} max={7} value={v.workDaysPerWeek} onChange={num('workDaysPerWeek')} /></Row>
        <Row on={!!on.rest} toggle={() => flip('rest')} label={tr("a.BulkEdit.restBetweenShiftsH")}><Input type="number" min={0} max={24} step={0.5} value={v.minRestHours} onChange={num('minRestHours')} /></Row>
        <Row on={!!on.run} toggle={() => flip('run')} label={tr("a.BulkEdit.daysInARowMax")}><Input type="number" min={1} max={14} value={v.maxConsecutiveDays} onChange={num('maxConsecutiveDays')} /></Row>
        <Row on={!!on.offTogether} toggle={() => flip('offTogether')} label={tr("a.BulkEdit.daysOffTogetherMin")}><Input type="number" min={0} max={3} value={v.minDaysOffTogether} onChange={num('minDaysOffTogether')} /></Row>
        <Row on={!!on.weekendsOff} toggle={() => flip('weekendsOff')} label={tr("a.BulkEdit.weekendsOffInAMonth")}><Input type="number" min={0} max={4} value={v.minWeekendsOffMonth} onChange={num('minWeekendsOffMonth')} /></Row>
        <Row on={!!on.weekend} toggle={() => flip('weekend')} label={tr("a.BulkEdit.weekends")}><Select value={v.allowWeekend ? 'y' : 'n'} onChange={(e) => set('allowWeekend', e.target.value === 'y')}><option value="y">{tr("a.BulkEdit.canWorkWeekends")}</option><option value="n">{tr("a.BulkEdit.weekdaysOnly")}</option></Select></Row>
        <Row on={!!on.overnight} toggle={() => flip('overnight')} label={tr("a.BulkEdit.overnightShifts")}><Select value={v.allowOvernight ? 'y' : 'n'} onChange={(e) => set('allowOvernight', e.target.value === 'y')}><option value="n">{tr("a.BulkEdit.no")}</option><option value="y">{tr("a.BulkEdit.allowed")}</option></Select></Row>
        <Row on={!!on.consent} toggle={() => flip('consent')} label={tr("a.BulkEdit.nightWorkConsent")}><Select value={v.nightShiftConsent ? 'y' : 'n'} onChange={(e) => set('nightShiftConsent', e.target.value === 'y')}><option value="n">{tr("a.BulkEdit.notGiven")}</option><option value="y">{tr("a.BulkEdit.consented")}</option></Select></Row>
        {on.consent && !on.overnight && <p className="text-[12px] text-[#8F6200] bg-[#FFF7E0] border border-[#F0DDA0] rounded px-3 py-2" data-testid="consent-needs-overnight">Night-work consent does not by itself allow shifts that run past midnight. Switch on "Overnight shifts" above as well, or those people still cannot be given an overnight shift. Schedules already built stay as they are until you generate them again.</p>}
        <Row on={!!on.consistency} toggle={() => flip('consistency')} label={tr("a.BulkEdit.sameStartAndEndTime")} hint={tr("a.BulkEdit.overridesTheCompanySettingFor")}>
          <Select value={v.shiftConsistency} onChange={(e) => set('shiftConsistency', e.target.value as ShiftConsistency)}>
            <option value="DEFAULT">{tr("a.BulkEdit.followTheCompanySetting")}</option><option value="REQUIRE">{tr("a.BulkEdit.required")}</option><option value="PREFER">{tr("a.BulkEdit.preferred")}</option><option value="OFF">{tr("a.BulkEdit.mayVaryDayToDay")}</option>
          </Select>
        </Row>
        <Row on={!!on.fixedStart} toggle={() => flip('fixedStart')} label={tr("a.BulkEdit.assignedStartTime")} hint={tr("a.BulkEdit.leaveTheTimeEmptyTo")}><Input type="time" step={900} value={v.fixedStart} onChange={(e) => set('fixedStart', e.target.value)} /></Row>
        <Row on={!!on.template} toggle={() => flip('template')} label={tr("a.BulkEdit.preferredShiftTemplate")}><Select value={v.preferredTemplateId} onChange={(e) => set('preferredTemplateId', e.target.value)}><option value="">{tr("a.BulkEdit.none")}</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Row>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Row plain on={!!on.addGroups} toggle={() => flip('addGroups')} label={tr("a.BulkEdit.addWfmGroupsTheyCan")} hint={tr("a.BulkEdit.theirOtherGroupsStay")}>
          <MultiPick items={groups} selected={addGroups} onChange={setAddGroups} empty="No WFM groups yet." />
        </Row>
        <Row plain on={!!on.removeGroups} toggle={() => flip('removeGroups')} label={tr("a.BulkEdit.removeWfmGroupsTheyCan")} hint={tr("a.BulkEdit.aPersonIsAlwaysEligible")}>
          <MultiPick items={groups} selected={removeGroups} onChange={setRemoveGroups} empty="No WFM groups yet." />
        </Row>
        <Row plain on={!!on.addSkills} toggle={() => flip('addSkills')} label={tr("a.BulkEdit.addSkills")} hint={tr("a.BulkEdit.setsTheLevelIfThey")}>
          <MultiPick items={activeSkills} selected={Object.keys(addSkills)} empty="No skills defined yet."
            onChange={(ids) => setAddSkills(Object.fromEntries(ids.map((id) => [id, addSkills[id] ?? 3])))}
            levels={{ value: addSkills, onChange: (id, level) => setAddSkills({ ...addSkills, [id]: level }) }} />
        </Row>
        <Row plain on={!!on.removeSkills} toggle={() => flip('removeSkills')} label={tr("a.BulkEdit.removeSkills")}>
          <MultiPick items={activeSkills} selected={removeSkills} onChange={setRemoveSkills} empty="No skills defined yet." />
        </Row>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[12px] font-semibold flex-1 min-w-[260px]">{tr("a.BulkEdit.whyAreYouChangingThese")}<Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("a.BulkEdit.forExampleMovedToThe")} className="mt-1" /></label>
        <Btn variant="primary" disabled={busy || !anything || reason.trim().length < 3} onClick={apply}>{tr("a.BulkEdit.apply")}{' '}{count || ''} {count === 1 ? 'change' : 'changes'} to {people.length.toLocaleString("en-US")} {people.length === 1 ? "person" : "people"}</Btn>
        {busy && <Busy text={progress || "Saving…"} />}
      </div>
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {result && (
        <Banner kind={result.skipped.length ? 'warn' : 'ok'}>
          {result.updated} updated{result.skipped.length ? tr("a.BulkEdit.skipped", { length: result.skipped.length }) : '.'}
          {result.skipped.length > 0 && <ul className="list-disc ms-5 mt-1">{result.skipped.slice(0, 8).map((s) => <li key={s.id}><b>{s.name}</b>: {s.reason}</li>)}{result.skipped.length > 8 && <li>and {result.skipped.length - 8} more</li>}</ul>}
          {result.skipped.length > 0 && result.updated > 0 && <div className="mt-1"><button className="underline" onClick={() => onDone(`${result.updated} updated, ${result.skipped.length} skipped.`)}>{tr("a.BulkEdit.done")}</button></div>}
        </Banner>
      )}
    </Card>
  );
};
