/**
 * Workforce: Employees, Teams, Skills, Availability, Time Off. All data comes from the gateway.
 */
import { LoadState, TableSkeleton, Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, AvailabilityWindow, DOW, Employee, Skill, Team, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { PersonPicker } from '../common/PersonPicker';
import { Banner, Btn, Card, Empty, Field, Input, PageHeader, Pill, Select, Table } from '../forecasting/ui';
import { NoticeBanner } from '../forecasting/VersionBar';
import { EmployeesPanel } from './EmployeesPanel';
import { AttendancePanel } from './AttendancePanel';
import { PayrollPanel } from './PayrollPanel';
import { OrgChartPanel } from './OrgChartPanel';
import { LoansPanel } from './LoansPanel';
import { Confirm } from '../configuration/groups/shared';
import { DeleteTeamDialog, LeadSetup, RowMenu, SpreadNotice } from './TeamsExtras';
import { PeopleFinder, setTeam, TeamMembers } from './TeamMembers';
import { AvailabilityGrid } from './AvailabilityGrid';
import { TimeOffPanel } from './TimeOffPanel';
import { CoverageSummary, DeleteSkillDialog, FixSkillDialog, LevelBar, PeopleLink, RiskFlag } from './SkillsExtras';

import { t as tx } from '../../i18n';
const TITLES: Record<string, { title: string; sub: string }> = {
  employees: { title: 'Employees', sub: 'People, contracts and the limits a schedule must respect.' },
  teams: { title: 'Teams', sub: 'How people are organised and who leads them.' },
  'org-chart': { title: 'Org chart', sub: 'Who reports to whom, from the top down.' },
  skills: { title: 'Skills', sub: 'What people can do, and how well. A WFM group can require skills: see the Skills tab of the group.' },
  availability: { title: 'Availability', sub: 'When each person can and cannot be scheduled.' },
  'time-off': { title: 'Time Off', sub: 'Leave requests. Approved time off is never scheduled over.' },
  attendance: { title: 'Time & Attendance', sub: 'Punches compared against the published schedule, and the payroll export.' },
  'cross-site-cover': { title: 'Cross-Site Cover', sub: 'Have someone cover at another site for a few days, and see who is covering where.' },
  payroll: { title: 'Payroll', sub: 'Turn a pay period into pay codes, check it, approve it and export it for payroll.' },
};

export const WorkforceHub: React.FC<{ activeSubSection?: string }> = ({ activeSubSection = 'employees' }) => {
  const meta = TITLES[activeSubSection] ?? TITLES.employees;
  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto bg-[#FFFFFF] p-6 space-y-6">
      <PageHeader title={tx(meta.title)} sub={tx(meta.sub)} />
      <NoticeBanner />
      {activeSubSection === 'org-chart' ? <OrgChartPanel /> : activeSubSection === 'teams' ? <TeamsPanel /> : activeSubSection === 'skills' ? <SkillsPanel /> : activeSubSection === 'availability' ? <AvailabilityPanel /> : activeSubSection === 'time-off' ? <TimeOffPanel /> : activeSubSection === 'attendance' ? <AttendancePanel /> : activeSubSection === 'cross-site-cover' ? <LoansPanel /> : activeSubSection === 'payroll' ? <PayrollPanel /> : <EmployeesPanel />}
    </div>
  );
};

// ---------------------------------------------------------------- teams

const TeamsPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const [tick, setTick] = useState(0);
  // teams come a page at a time and can be searched, so a company with thousands of them opens as fast as one with ten
  const [find, setFind] = useState(''); const [shown, setShown] = useState(100);
  const teams = useApi<Team[]>(`/workforce/teams?limit=${shown}${find.trim() ? `&q=${encodeURIComponent(find.trim())}` : ''}`, [tick]);
  const [f, setF] = useState<{ id: string | null; name: string; description: string; location: string; managerId: string; deputyId: string; people: Employee[] } | null>(null);
  const [openTeam, setOpenTeam] = useState<string | null>(null);          // the team whose people are showing under its row
  const [error, setError] = useState('');
  const w = can('workforce:write');
  const [lines, setLines] = useState<Team | null>(null);          // putting everyone in a team under its supervisor
  const [overwrite, setOverwrite] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);               // the "teams without a lead" box is open, with a picker on each
  const [leadFor, setLeadFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Team | null>(null);
  const [linesError, setLinesError] = useState('');
  const applyLines = async (reason: string) => {
    if (!lines) return; setLinesError('');
    try { const r = await api<{ updated: number }>(`/workforce/teams/${lines.id}/apply-reports-to`, { method: 'POST', body: { reason, overwrite } }); setNotice({ kind: 'ok', text: `${r.updated} ${r.updated === 1 ? 'person now reports' : 'people now report'} to ${lines.managerName}.` }); setLines(null); setOverwrite(false); }
    catch (e: any) { setLinesError(e.message); }
  };
  const save = async () => {
    if (!f) return; setError('');
    try {
      const body = { name: f.name, description: f.description, location: f.location, managerId: f.managerId || null, deputyId: f.deputyId || null };
      if (f.id) await api(`/workforce/teams/${f.id}`, { method: 'PUT', body });
      else {
        const made = await api<Team>('/workforce/teams', { method: 'POST', body });
        if (f.people.length) { const r = await setTeam(f.people.map((e) => e.id), made.id, 'Added when the team was created'); setNotice({ kind: 'ok', text: `${made.name} created with ${r.updated} ${r.updated === 1 ? 'person' : 'people'}.${r.skipped.length ? ` ${r.skipped.length} could not be added.` : ''}` }); setOpenTeam(made.id); }
      }
      setF(null); setTick((t) => t + 1);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Card title={tx("a.WorkforceHub.teams")} actions={w && <Btn variant="primary" onClick={() => { setError(''); setF({ id: null, name: '', description: '', location: '', managerId: '', deputyId: '', people: [] }); }}><Plus className="w-3.5 h-3.5" />{tx("a.WorkforceHub.addTeam")}</Btn>}>
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-4 items-start">
          <Field label={tx("a.WorkforceHub.name")}><Input value={tx(f.name)} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={tx("a.WorkforceHub.location")}><Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
          <Field label={tx("a.WorkforceHub.teamLeadSupervisor")} hint={tx("a.WorkforceHub.approvesAndCoversThisTeam")}><PersonPicker ariaLabel="Team lead" value={f.managerId} statuses="ONBOARDING,ACTIVE,LEAVE" only="supervisor" placeholder={tx("a.WorkforceHub.chooseTheTeamLead")} onChange={(id) => setF({ ...f, managerId: id })} /></Field>
          <Field label={tx("a.WorkforceHub.deputy")} hint={tx("a.WorkforceHub.coversWhenTheLeadIs")}><PersonPicker ariaLabel="Deputy" value={f.deputyId} statuses="ONBOARDING,ACTIVE,LEAVE" only="supervisor" placeholder={tx("a.WorkforceHub.chooseADeputyOptional")} onChange={(id) => setF({ ...f, deputyId: id })} /></Field>
          <div className="md:col-span-4"><Field label={tx("a.WorkforceHub.description")}><Input value={tx(f.description)} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
          {!f.id && <div className="md:col-span-4"><Field label={tx("a.WorkforceHub.people")} hint={tx("a.WorkforceHub.optionalYouCanAlsoAdd")}><PeopleFinder team={null} chosen={f.people} onChange={(people) => setF({ ...f, people })} /></Field></div>}
          <div className="md:col-span-4 flex items-center gap-2"><Btn variant="primary" disabled={!f.name.trim()} onClick={save}>{tx("a.WorkforceHub.saveTeam")}</Btn><Btn onClick={() => setF(null)}>{tx("a.WorkforceHub.cancel")}</Btn>{error && <span className="text-[12px] text-[#BC3F3F]">{error}</span>}</div>
        </div>
      )}
      {teams.data && <LeadSetup teams={teams.data} canWrite={w} open={leadOpen} setOpen={setLeadOpen} autoFocusId={leadFor} onDone={() => { setTick((x) => x + 1); setLeadFor(null); }} />}
      {teams.data && <SpreadNotice teams={teams.data} />}
      <div className="max-w-xs"><Input aria-label={tx("a.WorkforceHub.findATeam")} placeholder={tx("a.WorkforceHub.findATeamByName")} value={find} onChange={(e) => { setFind(e.target.value); setShown(100); }} /></div>
      {teams.data === null ? <LoadState state={teams} what="the teams" skeleton={<TableSkeleton rows={6} cols={6} />}>{() => null}</LoadState> : teams.data.length === 0 ? <Empty title={find.trim() ? tx("a.WorkforceHub.noTeamMatchesThatSearch") : tx("a.WorkforceHub.noTeamsYet")}>{find.trim() ? tx("a.WorkforceHub.tryPartOfTheName") : tx("a.WorkforceHub.teamsGroupPeopleUnderA")}</Empty> : (
        <Table head={['Team', 'Team lead', 'Deputy', 'Location', 'People', 'Status', '']} right={[4]}>
          {teams.data?.map((t) => (
            <React.Fragment key={t.id}>
            <tr>
              <td className="p-3"><div className="font-semibold">{tx(t.name)}</div><div className="text-[11px] text-[#6B6B6B]">{tx(t.description)}</div></td>
              <td className="p-3">{t.managerName ?? (t.status === 'ACTIVE' ? (w ? <button className="text-[12px] font-semibold text-[#8F6200] underline" onClick={() => { setLeadFor(t.id); setLeadOpen(true); }}>{tx("a.WorkforceHub.noLeadAssign")}</button> : <span className="text-[#8F6200]">{tx("a.WorkforceHub.noLead")}</span>) : <span className="text-[#6B6B6B]">–</span>)}</td><td className="p-3">{t.deputyName ?? '–'}</td><td className="p-3">{t.location || '–'}</td><td className="p-3 text-end font-mono"><button type="button" className="underline decoration-dotted underline-offset-2 hover:text-[#171717]" aria-expanded={openTeam === t.id} aria-label={tx("a.WorkforceHub.peopleIn", { memberCount: t.memberCount, name: t.name })} onClick={() => setOpenTeam(openTeam === t.id ? null : t.id)}>{t.memberCount}</button></td>
              <td className="p-3"><Pill tone={t.status === 'ACTIVE' ? 'good' : 'neutral'}>{t.status === 'ACTIVE' ? tx("a.WorkforceHub.active") : tx("a.WorkforceHub.inactive")}</Pill></td>
              <td className="p-3 text-end whitespace-nowrap">{<button className="text-[12px] underline me-2" onClick={() => setOpenTeam(openTeam === t.id ? null : t.id)}>{openTeam === t.id ? tx("a.WorkforceHub.hidePeople") : tx("a.WorkforceHub.people")}</button>}{w && <><button className="text-[12px] underline me-2" onClick={() => setF({ id: t.id, name: t.name, description: t.description, location: t.location, managerId: t.managerId ?? '', deputyId: t.deputyId ?? '', people: [] })}>{tx("a.WorkforceHub.edit")}</button><RowMenu label={tx("a.WorkforceHub.moreActionsFor", { name: t.name })} items={[...(t.managerId ? [{ label: tx("a.WorkforceHub.setReportingLines"), onClick: () => { setLinesError(''); setLines(t); } }] : []), { label: tx("a.WorkforceHub.deleteTeam"), danger: true, onClick: () => setDeleting(t) }]} /></>}</td>
            </tr>
            {openTeam === t.id && <tr><td colSpan={7} className="p-3"><TeamMembers team={t} canWrite={w} onChanged={() => setTick((x) => x + 1)} notify={(text) => setNotice({ kind: 'ok', text })} /></td></tr>}
            </React.Fragment>
          ))}
        </Table>
      )}
      {(teams.data?.length ?? 0) >= shown && <button type="button" className="text-[12px] underline" onClick={() => setShown(shown + 200)}>{tx("a.WorkforceHub.showMoreTeams")}</button>}
      {deleting && <DeleteTeamDialog team={deleting} others={teams.data ?? []} onCancel={() => setDeleting(null)} onDeleted={(text) => { setDeleting(null); setNotice({ kind: 'ok', text }); setTick((x) => x + 1); }} />}
      {lines && (
        <Confirm title={tx("a.WorkforceHub.putUnder", { name: lines.name, managerName: lines.managerName })} confirmLabel={tx("a.WorkforceHub.setReportingLines")} reason error={linesError} onCancel={() => setLines(null)} onConfirm={applyLines}>
          <p>{tx("a.WorkforceHub.everyoneInWillReportTo", { name: lines.name, managerName: lines.managerName })}</p>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />{tx("a.WorkforceHub.changeThemToo")}</label>
        </Confirm>
      )}
      <CoverPanel />
    </Card>
  );
};

// ---------------------------------------------------------------- cover while a supervisor is away

type Cover = { id: string; fromEmployeeId: string; fromName: string; toEmployeeId: string; toName: string; startsOn: string; endsOn: string; note: string; teams: string[]; active: boolean };
const CoverPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const mayAsk = can('workforce:write') || can('requests:approve');
  const [tick, setTick] = useState(0);
  const list = useApi<Cover[]>('/workforce/cover', [tick]);
  const today = new Date().toISOString().slice(0, 10), week = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10);
  const [f, setF] = useState<{ from: string; to: string; startsOn: string; endsOn: string; note: string } | null>(null);
  const [error, setError] = useState('');
  const save = async () => {
    if (!f) return; setError('');
    try { await api('/workforce/cover', { method: 'POST', body: { fromEmployeeId: f.from, toEmployeeId: f.to, startsOn: f.startsOn, endsOn: f.endsOn, note: f.note } }); setF(null); setTick((t) => t + 1); setNotice({ kind: 'ok', text: tx("a.WorkforceHub.coverSetThePersonCovering") }); }
    catch (e: any) { setError(e.message); }
  };
  const end = async (c: Cover) => { try { await api(`/workforce/cover/${c.id}`, { method: 'DELETE' }); setTick((t) => t + 1); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } };
  return (
    <div className="mt-5 pt-4 border-t border-[#E5E5E0] space-y-3">
      <div className="flex items-center justify-between gap-2"><div><div className="text-[14px] font-semibold">{tx("a.WorkforceHub.coverWhileASupervisorIs")}</div><div className="text-[12px] text-[#6B6B6B]">{tx("a.WorkforceHub.someoneTakesOverASupervisor")}</div></div>{mayAsk && !f && <Btn onClick={() => { setError(''); setF({ from: '', to: '', startsOn: today, endsOn: week, note: '' }); }}><Plus className="w-3.5 h-3.5" />{tx("a.WorkforceHub.handOverTeams")}</Btn>}</div>
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-3 grid grid-cols-1 md:grid-cols-4 gap-3 items-start bg-[#FAFAF8]">
          <Field label={tx("a.WorkforceHub.supervisorGoingAway")}><PersonPicker ariaLabel="Supervisor going away" value={f.from} statuses="ONBOARDING,ACTIVE,LEAVE" only="supervisor" onChange={(id) => setF({ ...f, from: id })} /></Field>
          <Field label={tx("a.WorkforceHub.coveredBy")} hint={tx("a.WorkforceHub.needsALoginWithThe")}><PersonPicker ariaLabel="Covered by" value={f.to} statuses="ACTIVE" placeholder={tx("a.WorkforceHub.chooseWhoCovers")} onChange={(id) => setF({ ...f, to: id })} /></Field>
          <Field label={tx("a.WorkforceHub.from")}><Input type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
          <Field label={tx("a.WorkforceHub.to")}><Input type="date" value={f.endsOn} min={f.startsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
          <div className="md:col-span-4"><Field label={tx("a.WorkforceHub.noteOptional")}><Input value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={tx("a.WorkforceHub.forExampleAnnualLeave")} /></Field></div>
          <div className="md:col-span-4 flex items-center gap-2"><Btn variant="primary" disabled={!f.from || !f.to || !f.startsOn || !f.endsOn} onClick={save}>{tx("a.WorkforceHub.setCover")}</Btn><Btn onClick={() => setF(null)}>{tx("a.WorkforceHub.cancel")}</Btn>{error && <span className="text-[12px] text-[#BC3F3F]">{error}</span>}</div>
        </div>
      )}
      {list.data && list.data.length === 0 && !f && <p className="text-[12px] text-[#6B6B6B]">{tx("a.WorkforceHub.noCoverSet")}</p>}
      {list.data && list.data.length > 0 && (
        <Table head={['Supervisor', 'Covered by', 'Teams', 'From', 'To', 'Note', '']}>
          {list.data.map((c) => (
            <tr key={c.id}>
              <td className="p-3 font-medium">{c.fromName}</td><td className="p-3">{c.toName} {c.active && <Pill tone="good">{tx("a.WorkforceHub.coveringNow")}</Pill>}</td><td className="p-3 text-[12px]">{c.teams.join(', ')}</td>
              <td className="p-3 font-mono text-[12px]">{c.startsOn}</td><td className="p-3 font-mono text-[12px]">{c.endsOn}</td><td className="p-3 text-[12px] text-[#6B6B6B]">{c.note}</td>
              <td className="p-3 text-end">{mayAsk && <button className="text-[12px] underline" onClick={() => end(c)}>{c.active ? tx("a.WorkforceHub.endNow") : tx("a.WorkforceHub.cancel")}</button>}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- skills

const SkillsPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const [tick, setTick] = useState(0);
  // how few people make a skill thin: a setting of this browser, asked of the server so the flag and its reason are worked out in one place
  const [thin, setThin] = useState<number>(() => { const v = Number(localStorage.getItem('wfm.skills.thin')); return v >= 1 && v <= 100 ? v : 3; });
  useEffect(() => { try { localStorage.setItem('wfm.skills.thin', String(thin)); } catch { /* not kept */ } }, [thin]);
  const skills = useApi<Skill[]>(`/workforce/skills?thin=${thin}`, [tick]);
  const [deleting, setDeleting] = useState<Skill | null>(null);
  const [fixing, setFixing] = useState<Skill | null>(null);
  const [f, setF] = useState<{ id: string | null; name: string; category: Skill['category']; type: Skill['type']; requiresCertification: boolean } | null>(null);
  const [error, setError] = useState('');
  const w = can('workforce:write');
  const save = async () => {
    if (!f) return; setError('');
    try {
      const body = { name: f.name, category: f.category, type: f.type, requiresCertification: f.requiresCertification };
      if (f.id) await api(`/workforce/skills/${f.id}`, { method: 'PUT', body }); else await api('/workforce/skills', { method: 'POST', body });
      setF(null); setTick((t) => t + 1);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Card title={tx("a.WorkforceHub.skills")} sub={tx("a.WorkforceHub.assignSkillsAndLevelsOn")} actions={w && <Btn variant="primary" onClick={() => { setError(''); setF({ id: null, name: '', category: 'PRODUCTS', type: 'CORE', requiresCertification: false }); }}><Plus className="w-3.5 h-3.5" />{tx("a.WorkforceHub.addSkill")}</Btn>}>
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <Field label={tx("a.WorkforceHub.name")}><Input value={tx(f.name)} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={tx("a.WorkforceHub.category")}><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Skill['category'] })}>{['CHANNELS', 'LANGUAGES', 'PRODUCTS', 'TIERS'].map((c) => <option key={c} value={c}>{c[0] + c.slice(1).toLowerCase()}</option>)}</Select></Field>
          <Field label={tx("a.WorkforceHub.importance")}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Skill['type'] })}>{['CORE', 'SECONDARY', 'SPECIALTY'].map((c) => <option key={c} value={c}>{c[0] + c.slice(1).toLowerCase()}</option>)}</Select></Field>
          <Field label={tx("a.WorkforceHub.certification")}><Select value={f.requiresCertification ? 'y' : 'n'} onChange={(e) => setF({ ...f, requiresCertification: e.target.value === 'y' })}><option value="n">{tx("a.WorkforceHub.notRequired")}</option><option value="y">{tx("a.WorkforceHub.required")}</option></Select></Field>
          <div className="md:col-span-4 flex items-center gap-2"><Btn variant="primary" disabled={!f.name.trim()} onClick={save}>{tx("a.WorkforceHub.saveSkill")}</Btn><Btn onClick={() => setF(null)}>{tx("a.WorkforceHub.cancel")}</Btn>{error && <span className="text-[12px] text-[#BC3F3F]">{error}</span>}</div>
        </div>
      )}
      {skills.data && skills.data.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <CoverageSummary skills={skills.data as any} thin={thin} />
          <label className="ms-auto text-[12px] text-[#525252] flex items-center gap-2">{tx("a.WorkforceHub.flagSkillsHeldByFewer")}<input type="number" min={1} max={100} value={thin} aria-label={tx("a.WorkforceHub.thinCoverageThresholdPeople")} onChange={(e) => setThin(Math.min(100, Math.max(1, Number(e.target.value) || 1)))} className="w-14 rounded border border-[#E5E5E0] px-1.5 py-1 text-[13px]" />people</label>
        </div>
      )}
      {skills.data === null ? (skills.error ? <LoadFailed what="skills" error={skills.error} reload={skills.reload} /> : <Waiting what="skills" shape="table" reload={skills.reload} />) : skills.data.length === 0 ? <Empty title={tx("a.WorkforceHub.noSkillsYet")}>{tx("a.WorkforceHub.skillsDescribeWhatPeopleCan")}</Empty> : (
        <Table head={['Skill', 'Category', 'Importance', ...(skills.data.some((s) => s.requiresCertification) ? ['Certification'] : []), 'Levels', 'People', '']} right={[skills.data.some((s) => s.requiresCertification) ? 5 : 4]}>
          {skills.data?.map((s) => (
            <tr key={s.id}><td className="p-3 font-semibold"><span title={tx("a.WorkforceHub.code", { code: s.code })}>{tx(s.name)}</span><span className="sr-only"> code {s.code}</span><RiskFlag s={s as any} />{s.risk?.reason && s.risk.level !== 'OK' && <div className="text-[11px] text-[#6B6B6B] font-normal">{s.risk.reason}{w && s.risk.fixGroupId && <> · <button className="underline font-semibold text-[#171717]" onClick={() => setFixing(s)}>{tx("a.WorkforceHub.fix")}</button></>}</div>}</td>
              <td className="p-3">{s.category[0] + s.category.slice(1).toLowerCase()}</td><td className="p-3">{s.type[0] + s.type.slice(1).toLowerCase()}</td>
              {skills.data!.some((x) => x.requiresCertification) && <td className="p-3">{s.requiresCertification ? <Pill tone="info">{tx("a.WorkforceHub.required")}</Pill> : ''}</td>}
              <td className="p-3"><LevelBar levels={s.levels} name={tx(s.name)} /></td>
              <td className="p-3 text-end"><PeopleLink s={s as any} />{s.holders > (s.activeHolders ?? s.holders) && <div className="text-[11px] text-[#6B6B6B]" title={tx("a.WorkforceHub.peopleWhoHaveTheSkill")}>+{s.holders - (s.activeHolders ?? s.holders)}{' '}{tx("a.WorkforceHub.notActive")}</div>}</td>
              <td className="p-3 text-end whitespace-nowrap">{w && <><button className="text-[12px] underline me-2" onClick={() => setF({ id: s.id, name: s.name, category: s.category, type: s.type, requiresCertification: s.requiresCertification })}>{tx("a.WorkforceHub.edit")}</button><RowMenu label={tx("a.WorkforceHub.moreActionsFor", { name: s.name })} items={[{ label: tx("a.WorkforceHub.deleteSkill"), danger: true, onClick: () => setDeleting(s) }]} /></>}</td></tr>
          ))}
        </Table>
      )}
      {fixing && <FixSkillDialog skill={fixing as any} onClose={() => setFixing(null)} onChanged={() => setTick((x) => x + 1)} />}
      {deleting && <DeleteSkillDialog skill={deleting as any} onCancel={() => setDeleting(null)} onDeleted={(text) => { setDeleting(null); setNotice({ kind: 'ok', text }); setTick((x) => x + 1); }} />}
    </Card>
  );
};

// ---------------------------------------------------------------- availability

const AvailabilityPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const [empId, setEmpId] = useState('');
  const [teamId, setTeamId] = useState('');                    // narrows the list, and lets the planner step through the team one person at a time
  const [tick, setTick] = useState(0);
  const loaded = useApi<AvailabilityWindow[]>(empId ? `/workforce/employees/${empId}/availability` : null, [tick]);
  const teams = useApi<Team[]>('/workforce/teams?fields=pick');
  const crew = useApi<Employee[]>(teamId ? `/workforce/employees?teamId=${teamId}&status=ACTIVE&sort=name&limit=500` : null, []);
  const everyone = useApi<{ employeeId: string }[]>(teamId ? '/workforce/availability' : null, [tick]);
  const at = crew.data ? crew.data.findIndex((p) => p.id === empId) : -1;
  const withRows = new Set((everyone.data ?? []).map((r) => r.employeeId));
  const unset = crew.data ? crew.data.filter((p) => !withRows.has(p.id)).length : 0;
  const [rows, setRows] = useState<AvailabilityWindow[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { setRows(loaded.data ?? []); }, [loaded.data]);
  const w = can('workforce:write');
  const upd = (i: number, p: Partial<AvailabilityWindow>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const save = async () => {
    setError('');
    try { await api(`/workforce/employees/${empId}/availability`, { method: 'PUT', body: { windows: rows.map(({ id, ...r }) => r) } }); setNotice({ kind: 'ok', text: tx("a.WorkforceHub.availabilitySavedNewSchedulesWill") }); setTick((t) => t + 1); return true; }
    catch (e: any) { setError(e.message); return false; }
  };
  const step = (d: number) => { const next = crew.data?.[at + d]; if (next) setEmpId(next.id); };
  const saveAndNext = async () => { if (await save()) step(1); };
  return (
    <div className="space-y-6">
      <Card title={tx("a.WorkforceHub.teamWeek")} sub={tx("a.WorkforceHub.withNothingEnteredAPerson")}>
        <AvailabilityGrid onOpenDetail={(id) => { setEmpId(id); window.setTimeout(() => document.getElementById('availability-detail')?.scrollIntoView({ block: 'start' }), 50); }} />
      </Card>
      {empId && <div id="availability-detail"><Card title={tx("a.WorkforceHub.onePersonInDetail")} sub={tx("a.WorkforceHub.withNothingEnteredAPerson2")}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="w-56"><Field label={tx("a.WorkforceHub.team")} hint={tx("a.WorkforceHub.optionalStepThroughOneTeam")}><Select value={teamId} onChange={(e) => { setTeamId(e.target.value); setEmpId(''); }}><option value="">{tx("a.WorkforceHub.everyone")}</option>{teams.data?.map((t) => <option key={t.id} value={t.id}>{tx(t.name)} ({t.memberCount})</option>)}</Select></Field></div>
        <div className="w-full max-w-sm"><Field label={tx("a.WorkforceHub.employee")}><PersonPicker ariaLabel="Employee" value={empId} status="ACTIVE" teamId={teamId || undefined} placeholder={tx("a.WorkforceHub.chooseAPerson")} onChange={(id) => setEmpId(id)} /></Field></div>
        {teamId && crew.data && (
          <div className="pt-[22px] flex items-center gap-2 text-[12px] text-[#6B6B6B]">
            <Btn aria-label={tx("a.WorkforceHub.previousPerson")} disabled={at <= 0} onClick={() => step(-1)}>{tx("a.WorkforceHub.previous")}</Btn>
            <Btn aria-label={tx("a.WorkforceHub.nextPerson")} disabled={at < 0 || at >= crew.data.length - 1} onClick={() => step(1)}>{tx("a.WorkforceHub.next")}</Btn>
            <span>{at >= 0 ? `Person ${at + 1} of ${crew.data.length}` : `${crew.data.length} people`} · {crew.data.length - unset}{' '}{tx("a.WorkforceHub.ofHaveAvailabilityEntered", { length: crew.data.length })}</span>
          </div>
        )}
      </div>
      {empId && (
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-1.5"><span className="text-[12px] font-semibold text-[#6B6B6B]">{tx("a.WorkforceHub.editingAvailability")}{at >= 0 && crew.data ? ` · person ${at + 1} of ${crew.data.length}` : ''}</span><button type="button" className="text-[12px] font-semibold text-[#6B6B6B] hover:text-[#171717]" onClick={() => setEmpId('')}>{tx("a.WorkforceHub.close")}</button></div>
          {rows.length === 0 && <p className="text-[12px] text-[#6B6B6B]">{tx("a.WorkforceHub.noRestrictionsAvailableWheneverA")}</p>}
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
              <Field label={tx("a.WorkforceHub.day")}><Select disabled={!w} value={r.dayOfWeek} onChange={(e) => upd(i, { dayOfWeek: Number(e.target.value) })}>{DOW.map((d, n) => <option key={d} value={n}>{d}</option>)}</Select></Field>
              <Field label={tx("a.WorkforceHub.from")}><Input disabled={!w} type="time" step={900} value={r.startTime} onChange={(e) => upd(i, { startTime: e.target.value })} /></Field>
              <Field label={tx("a.WorkforceHub.to")}><Input disabled={!w} type="time" step={900} value={r.endTime === '24:00' ? '23:59' : r.endTime} onChange={(e) => upd(i, { endTime: e.target.value === '23:59' ? '24:00' : e.target.value })} /></Field>
              <div className="md:col-span-2"><Field label={tx("a.WorkforceHub.meaning")}><Select disabled={!w} value={r.kind} onChange={(e) => upd(i, { kind: e.target.value as AvailabilityWindow['kind'] })}><option value="AVAILABLE">{tx("a.WorkforceHub.onlyAvailableInThisWindow")}</option><option value="UNAVAILABLE">{tx("a.WorkforceHub.unavailable")}</option><option value="PREFERRED">{tx("a.WorkforceHub.preferToWork")}</option></Select></Field></div>
              {w && <button aria-label={tx("a.WorkforceHub.removeWindow")} className="pb-2 text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>}
            </div>
          ))}
          {error && <Banner kind="err">{error}</Banner>}
          {w && <div className="flex gap-2"><Btn onClick={() => setRows((r) => [...r, { dayOfWeek: 0, startTime: '09:00', endTime: '17:00', kind: 'UNAVAILABLE' }])}><Plus className="w-3.5 h-3.5" />{tx("a.WorkforceHub.addWindow")}</Btn><Btn variant="primary" onClick={() => void save()}>{tx("a.WorkforceHub.saveAvailability")}</Btn>{teamId && at >= 0 && at < (crew.data?.length ?? 0) - 1 && <Btn onClick={saveAndNext}>{tx("a.WorkforceHub.saveAndNextPerson")}</Btn>}</div>}
        </div>
      )}
    </Card></div>}
    </div>
  );
};

