/**
 * Scheduling › Schedule Quality. What a schedule is worth and why it falls short:
 *   the score and the estimated service level, where it is short of the requirement (with who could and could not cover it and what to do),
 *   what happened in the generation run (who was left out and why), and re-placing meals and breaks inside their slack.
 */
import { Waiting } from '../common/loading';
import React, { useState } from 'react';
import { AlertTriangle, Download, Info } from 'lucide-react';
import { api, dayName, dayYear, dec, download, Evaluation, GenerationReport, ScheduleVersion, Shortage, TemplateProposal } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { StaleBanner } from './StaleBanner';
import { CHART, LineChart } from '../forecasting/charts';
import { Banner, Btn, Busy, Card, Empty, Input, Kpi, KpiRow, Pill, Select, Table } from '../forecasting/ui';
import { StressTest } from './StressTest';
import { TemplatesUsed } from './TemplatesUsed';

import { t as tx } from '../../i18n';
import { soft } from '../../services/softColor';
const GRADE: Record<Evaluation['grade'], { label: string; tone: 'good' | 'warn' | 'bad' }> = { EXCELLENT: { label: 'Excellent', tone: 'good' }, GOOD: { label: 'Good', tone: 'good' }, FAIR: { label: 'Fair', tone: 'warn' }, POOR: { label: 'Poor', tone: 'bad' } };
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** One colour per kind of fix, so the choices are told apart at a glance. */
const FIX: Record<string, { color: string; bg: string; cta: string }> = {
  ASSIGN: { color: '#2A7553', bg: soft('#EAF5EF'), cta: 'Open the day' },
  OVERTIME: { color: '#2B6CB0', bg: soft('#EBF2FB'), cta: 'Offer overtime…' },
  ADD_TEMPLATE: { color: '#6B4FA3', bg: soft('#F2EEFA'), cta: 'Review the template…' },
  RELAX: { color: '#8F6200', bg: soft('#FFF5DD'), cta: 'Open shift templates' },
  TEMP: { color: '#737373', bg: soft('#F3F3F0'), cta: '' },
};
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Add the shift template a gap needs, after showing what it would do. It joins the group's templates; the next schedule generated can use it. */
const AddTemplateHere: React.FC<{ groupId: string; proposal: TemplateProposal; canEdit: boolean; onClose: () => void; onTemplates: () => void; onGenerate: () => void }> = ({ groupId, proposal: p, canEdit, onClose, onTemplates, onGenerate }) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const eligible = Math.max(0, ...p.days.map((d) => d.eligible));
  const create = async () => {
    setBusy(true); setErr('');
    try {
      await api('/scheduling/templates', { method: 'POST', body: { name: p.name, description: `Added from Schedule Quality: ${reason.trim()}`, workDays: p.workDays, earliestStart: p.earliestStart, latestStart: p.latestStart, durationHours: p.durationHours, mealMinutes: p.mealMinutes, breakCount: p.breakCount, breakMinutes: p.breakMinutes, groupIds: [groupId] } });
      setDone(true);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-lg border p-3 space-y-2 text-[13px]" style={{ background: FIX.ADD_TEMPLATE.bg, borderColor: FIX.ADD_TEMPLATE.color + '55' }}>
      {done ? (
        <>
          <Banner kind="ok">{tx("a.QualityPanel.shiftTemplateAddedForThis", { name: p.name })}</Banner>
          <div className="flex gap-2"><Btn variant="primary" onClick={onGenerate}>{tx("a.QualityPanel.generateAgain")}</Btn><Btn onClick={onTemplates}>{tx("a.QualityPanel.seeShiftTemplates")}</Btn><Btn onClick={onClose}>{tx("a.QualityPanel.close")}</Btn></div>
        </>
      ) : (
        <>
          <div className="font-semibold" style={{ color: soft(FIX.ADD_TEMPLATE.color, 'text') }}>{tx("a.QualityPanel.newShiftTemplate", { name: p.name })}</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
            <div><div className="font-semibold">{tx("a.QualityPanel.theShape")}</div>{tx("a.QualityPanel.startsHours", { earliestStart: p.earliestStart, durationHours: p.durationHours })}{p.mealMinutes ? tx("a.QualityPanel.minuteMeal", { mealMinutes: p.mealMinutes }) : ''}{p.breakCount ? `, ${p.breakCount} × ${p.breakMinutes}-minute ${p.breakCount === 1 ? 'break' : 'breaks'}` : ''}. Runs on {p.workDays.map((d) => DOW[d]).join(', ')}{tx("a.QualityPanel.forThisGroupOnly")}</div>
            <div><div className="font-semibold">{tx("a.QualityPanel.whatItWouldDo")}</div>{tx("a.QualityPanel.upTo", { eligible })}{' '}{eligible === 1 ? 'person' : 'people'}{' '}{tx("a.QualityPanel.whoCannotCoverThisToday", { gainPeopleHours: p.gainPeopleHours, coverageBefore: p.coverageBefore, coverageAfter: p.coverageAfter })}</div>
            <div><div className="font-semibold">{tx("a.QualityPanel.whatItDoesNotDo")}</div>{tx("a.QualityPanel.itChangesNoScheduleBy")}</div>
          </div>
          <label className="text-[12px] font-semibold block">{tx("a.QualityPanel.whyAddItRequired")}<Input className="mt-1" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx("a.QualityPanel.forExampleNobodyCouldCover")} /></label>
          <div className="flex flex-wrap gap-2"><Btn variant="primary" disabled={busy || !canEdit || reason.trim().length < 3} onClick={create}>{busy ? tx("a.QualityPanel.adding") : tx("a.QualityPanel.addTheTemplate")}</Btn><Btn onClick={onClose}>{tx("a.QualityPanel.cancel")}</Btn></div>
          {!canEdit && <p className="text-[12px] text-[#6B6B6B]">{tx("a.QualityPanel.youNeedPermissionToEdit")}</p>}
          {err && <Banner kind="err">{err}</Banner>}
        </>
      )}
    </div>
  );
};

/** Offer overtime for one gap without leaving the page: the window is the gap's, the people asked are whoever the offer rules allow. */
const OvertimeHere: React.FC<{ groupId: string; day: string; from: string; to: string; short: number; draft: boolean; canEdit: boolean; onClose: () => void; onOffers: () => void }> = ({ groupId, day, from, to, short, draft, canEdit, onClose, onOffers }) => {
  const [spots, setSpots] = useState(Math.max(1, Math.min(500, Math.round(short))));
  const [noteText, setNoteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState<{ spots: number; total: number; invited: number } | null>(null);
  const send = async () => {
    setBusy(true); setErr('');
    try { setSent(await api<{ spots: number; total: number; invited: number }>('/scheduling/offers', { method: 'POST', body: { groupId, kind: 'OVERTIME', day, startTime: from, endTime: to, spots, note: noteText } })); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-lg border p-3 space-y-2 text-[13px]" style={{ background: FIX.OVERTIME.bg, borderColor: FIX.OVERTIME.color + "55" }}>
      {sent ? (
        <>
          <Banner kind="ok">{tx("a.QualityPanel.overtimeOfferedFor")}{' '}{dayName(day)} {from}–{to}: {sent.spots} {sent.spots === 1 ? 'spot' : 'spots'}{tx("a.QualityPanel.eligible", { total: sent.total })}{' '}{sent.total === 1 ? 'person' : 'people'}{tx("a.QualityPanel.askedSoFar", { invited: sent.invited })}</Banner>
          <div className="flex gap-2"><Btn onClick={onOffers}>{tx("a.QualityPanel.trackItInVtoOvertime")}</Btn><Btn onClick={onClose}>{tx("a.QualityPanel.close")}</Btn></div>
        </>
      ) : (
        <>
          <div className="text-[#525252]">{tx("a.QualityPanel.askPeopleToTakeExtra")}{' '}{dayName(day)}{tx("a.QualityPanel.onlyPeopleWhoCanTake", { from, to })}{draft && tx("a.QualityPanel.offersChangeThePublishedSchedule")}</div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-[12px] font-semibold">{tx("a.QualityPanel.howManyPeople")}<Input type="number" min={1} max={500} className="mt-1 !w-24" value={spots} onChange={(e) => setSpots(Math.min(500, Math.max(1, Number(e.target.value) || 1)))} /></label>
            <label className="text-[12px] font-semibold flex-1 min-w-[200px]">{tx("a.QualityPanel.noteToThemOptional")}<Input className="mt-1" maxLength={200} value={noteText} onChange={(e) => setNoteText(e.target.value)} /></label>
            <Btn variant="primary" disabled={busy || !canEdit} onClick={send}>{busy ? tx("a.QualityPanel.sending") : tx("a.QualityPanel.sendTheOffer")}</Btn>
            <Btn onClick={onClose}>{tx("a.QualityPanel.cancel")}</Btn>
          </div>
          {err && <Banner kind="err">{err}</Banner>}
        </>
      )}
    </div>
  );
};

type ClockChanges = { timezone: string; changes: { day: string; kind: 'FORWARD' | 'BACK'; minutes: number; at: string; people: { employeeId: string; name: string; day: string; start: string; end: string; scheduledHours: number; workedHours: number }[] }[] };

/** Shifts that run over a daylight-saving change are scheduled for one length and worked for another. Shown only when this schedule has any. */
const ClockChangesCard: React.FC<{ versionId: string; rev: number | undefined }> = ({ versionId, rev }) => {
  const r = useApi<ClockChanges>(`/scheduling/versions/${versionId}/clock-changes`, [versionId, rev]);
  const list = (r.data?.changes ?? []).filter((c) => c.people.length);
  if (!list.length) return null;
  return (
    <Card title={tx("a.QualityPanel.daylightSaving")} sub={`The clocks change in ${r.data!.timezone} during this schedule. A shift that runs over the change is worked for a different time than it is scheduled for. Whether payroll pays the scheduled hours or the hours actually worked is set under Payroll › Settings (Scheduled shifts over a clock change). Hours limits in the schedule itself still count scheduled hours.`}>
      <div className="space-y-4">
        {list.map((c) => (
          <div key={c.day}>
            <div className="text-[13px] font-semibold">{dayYear(c.day)}{tx("a.QualityPanel.clocksGo")}{' '}{c.kind === 'FORWARD' ? 'forward' : 'back'}{' '}{tx("a.QualityPanel.minutesAt", { minutes: c.minutes, at: c.at })}</div>
            <p className="text-[12px] text-[#525252] mt-0.5">{c.people.length} {c.people.length === 1 ? tx("a.QualityPanel.personWorks") : tx("a.QualityPanel.peopleWork")} {c.minutes} minutes {c.kind === 'FORWARD' ? 'less' : 'more'}{' '}{tx("a.QualityPanel.thanScheduled")}</p>
            <div className="mt-2 overflow-x-auto"><table className="w-full text-[13px]"><thead><tr className="text-start text-[11px] uppercase tracking-wide text-[#6B6B6B]"><th className="py-1 pe-3">{tx("a.QualityPanel.person")}</th><th className="py-1 pe-3">{tx("a.QualityPanel.shift")}</th><th className="py-1 pe-3 text-end">{tx("a.QualityPanel.scheduled")}</th><th className="py-1 text-end">{tx("a.QualityPanel.worked")}</th></tr></thead>
              <tbody>{c.people.slice(0, 12).map((p) => <tr key={p.employeeId + p.day} className="border-t border-[#E5E5E0]"><td className="py-1 pe-3">{tx(p.name)}</td><td className="py-1 pe-3">{dayYear(p.day)} {p.start} to {p.end}</td><td className="py-1 pe-3 text-end">{p.scheduledHours}h</td><td className="py-1 text-end font-semibold">{p.workedHours}h</td></tr>)}</tbody></table>
              {c.people.length > 12 && <p className="text-[12px] text-[#6B6B6B] mt-1">and {c.people.length - 12} more</p>}</div>
          </div>
        ))}
      </div>
    </Card>
  );
};

export const QualityPanel: React.FC<{ versions: ScheduleVersion[]; version: ScheduleVersion | null; select: (id: string) => void; reload: (selectId?: string) => Promise<void> | void; go: (sub: string) => void }> = ({ versions, version, select, reload, go }) => {
  const { can } = useForecast();
  const dep = [version?.rev, version?.status];
  const evalR = useApi<Evaluation>(version ? `/scheduling/versions/${version.id}/evaluation` : null, dep);
  const short = useApi<Shortage>(version ? `/scheduling/versions/${version.id}/shortage` : null, dep);
  const rep = useApi<GenerationReport>(version ? `/scheduling/versions/${version.id}/report` : null, [version?.id]);
  const [slack, setSlack] = useState(60);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [openFix, setOpenFix] = useState<string | null>(null);   // the fix whose form is open, as `gap|type`

  if (!versions.length) return <Empty title={tx("a.QualityPanel.noScheduleToAssessYet")}>{tx("a.QualityPanel.generateAScheduleFirstThen")}<div className="mt-3"><Btn variant="primary" onClick={() => go('generate-schedule')}>{tx("a.QualityPanel.generateSchedule")}</Btn></div></Empty>;

  const ev = evalR.data, sh = short.data, r = rep.data;
  const draft = version?.status === 'DRAFT';
  const optimise = async () => {
    if (!version) return;
    setBusy(true); setNote(null);
    try {
      const out = await api<{ shiftsChanged: number; phoneShortfallBefore: number; phoneShortfallAfter: number }>(`/scheduling/versions/${version.id}/optimize-breaks`, { method: 'POST', body: { slackMinutes: slack, reason } });
      setNote({ kind: 'ok', text: out.shiftsChanged ? `Meals and breaks moved on ${out.shiftsChanged} shifts. People-time short on the phones went from ${dec(out.phoneShortfallBefore / 4, 1)}h to ${dec(out.phoneShortfallAfter / 4, 1)}h.` : 'Nothing to improve: the meals and breaks are already where the phones need them.' });
      setReason(''); await reload(version.id);
    } catch (e: any) { setNote({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  const goTo = (type: string) => go(type === 'OVERTIME' ? 'vto-overtime' : type === 'RELAX' ? 'shift-templates' : 'schedule-timeline');

  return (
    <div className="space-y-6">
      <Card title={tx("a.QualityPanel.schedule")} sub={tx("a.QualityPanel.pickTheScheduleToAssess")}
        actions={<Select value={version?.id ?? ''} onChange={(e) => select(e.target.value)} className="!w-auto" aria-label={tx("a.QualityPanel.scheduleVersion")}>{versions.map((v) => <option key={v.id} value={v.id}>{tx(v.name)} · {v.status.toLowerCase()}</option>)}</Select>}>
        {version && <StaleBanner version={version} reload={reload} go={go} />}
        {version?.acknowledged && <Banner kind="info">{tx("a.QualityPanel.publishedWithKnownIssuesAccepted", { by: version.acknowledged.by })}{' '}{dayYear(version.acknowledged.at.slice(0, 10))}: “{version.acknowledged.reason}”. {version.acknowledged.issues.join(' ')}</Banner>}
      </Card>

      <Card title={tx("a.QualityPanel.score")} sub={tx("a.QualityPanel.oneNumberForHowWell")}>
        {evalR.loading && !ev && <Waiting what="the service-level estimate" shape="cards" reload={evalR.reload} />}
        {evalR.error && <p className="text-[13px] text-[#BC3F3F]">{evalR.error}</p>}
        {ev && !ev.available && <Banner kind="info">{ev.reason}</Banner>}
        {ev && ev.available && (
          <>
            <KpiRow>
              <Kpi label={tx("a.QualityPanel.scheduleScore")} value={<span>{ev.score}<span className="text-[14px] text-[#6B6B6B]"> / 100</span></span>} tone={GRADE[ev.grade].tone} sub={GRADE[ev.grade].label} />
              <Kpi label={tx("a.QualityPanel.estimatedServiceLevel")} value={pct(ev.summary.serviceLevel)} tone={ev.summary.serviceLevel >= ev.summary.target ? 'good' : ev.summary.serviceLevel >= ev.summary.target - 0.1 ? 'warn' : 'bad'} sub={`target ${pct(ev.summary.target)} in ${ev.summary.answerSec}s`} />
              <Kpi label={tx("a.QualityPanel.onABusyDay")} value={pct(ev.summary.serviceLevelBusyDay)} sub={`quiet day ${pct(ev.summary.serviceLevelQuietDay)}`} />
              <Kpi label={tx("a.QualityPanel.contactsMeetingTarget")} value={pct(ev.summary.volumeMeetingTarget)} sub={tx("a.QualityPanel.ofIntervalsFallShort", { intervalsBelowTarget: ev.summary.intervalsBelowTarget, intervals: ev.summary.intervals })} />
              <Kpi label={tx("a.QualityPanel.occupancy")} value={pct(ev.summary.averageOccupancy)} sub={tx("a.QualityPanel.averageOnThePhones")} />
            </KpiRow>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-2">
                <h3 className="text-[13px] font-semibold">{tx("a.QualityPanel.whatTheScoreIsMade")}</h3>
                {ev.parts.map((p) => (
                  <div key={p.key}>
                    <div className="flex justify-between text-[12px]"><span className="font-medium">{tx(p.label)}</span><span className="font-mono text-[#525252]">{dec(p.points, 1)} / {p.max}</span></div>
                    <div className="h-1.5 rounded bg-[#EFEFEA] overflow-hidden"><div className={`h-full ${p.points >= p.max * 0.85 ? 'bg-[#2F7D5A]' : p.points >= p.max * 0.6 ? 'bg-[#B7791F]' : 'bg-[#C84A4A]'}`} style={{ width: `${(p.points / p.max) * 100}%` }} /></div>
                    <div className="text-[11px] text-[#6B6B6B]">{p.detail}</div>
                  </div>
                ))}
              </div>
              <div>
                <h3 className="text-[13px] font-semibold mb-1">{tx("a.QualityPanel.estimatedServiceLevelByDay")}</h3>
                <LineChart height={210} leftLabel="% answered in time" labels={ev.byDay.map((d) => d.day.slice(5))}
                  series={[{ name: 'Estimated', color: CHART.forecast, values: ev.byDay.map((d) => Math.round(d.serviceLevel * 100)) }, { name: 'Target', color: CHART.baseline, kind: 'dashed', values: ev.byDay.map(() => Math.round(ev.summary.target * 100)) }]} />
              </div>
            </div>
            {ev.worst.length > 0 && (
              <div>
                <h3 className="text-[13px] font-semibold mb-1">{tx("a.QualityPanel.intervalsFurthestBelowTarget")}</h3>
                <Table head={['Day', 'Time', 'Contacts', 'On shift', 'On phones', 'Service level', 'Busy / quiet', 'Wait']} right={[2, 3, 4, 5, 6, 7]}>
                  {ev.worst.slice(0, 12).map((w) => (
                    <tr key={`${w.day}${w.slot}`}><td className="p-3 whitespace-nowrap">{dayName(w.day)}</td><td className="p-3 font-mono">{w.time}</td><td className="p-3 font-mono text-end">{dec(w.volume, 0)}</td><td className="p-3 font-mono text-end">{w.scheduled}</td><td className="p-3 font-mono text-end">{dec(w.onPhones, 1)}</td>
                      <td className="p-3 font-mono text-end text-[#BC3F3F]">{pct(w.sl)}</td><td className="p-3 font-mono text-end text-[12px] text-[#6B6B6B] whitespace-nowrap">{pct(w.slHigh)} / {pct(w.slLow)}</td><td className="p-3 font-mono text-end whitespace-nowrap">{w.asa < 0 ? tx("a.QualityPanel.notAnswered") : `${dec(w.asa, 0)}s`}</td></tr>
                  ))}
                </Table>
              </div>
            )}
          </>
        )}
      </Card>

      {version && version.coverageSource !== 'MANUAL' && version.forecastVersionId && <StressTest version={version} />}

      <Card title={tx("a.QualityPanel.whereItFallsShort")} sub={tx("a.QualityPanel.gapsAgainstTheRequirementWorst")}>
        {short.loading && !sh && <Waiting what="the gap check" shape="table" reload={short.reload} />}
        {short.error && <p className="text-[13px] text-[#BC3F3F]">{short.error}</p>}
        {sh && (
          <>
            <Banner kind={sh.meetsTarget ? 'ok' : 'warn'}>{sh.headline}{!sh.meetsTarget && ` ${sh.gaps} gap${sh.gaps === 1 ? '' : 's'}, ${dec(sh.shortPeopleHours, 0)} people-hours short in total.`}</Banner>
            {sh.topCauses.length > 0 && !sh.meetsTarget && (
              <div className="text-[13px]">
                <div className="font-semibold mb-1">{tx("a.QualityPanel.mainReasonsNobodyCouldCover")}</div>
                <ul className="list-disc ms-5 text-[#525252]">{sh.topCauses.filter((c) => c.key !== 'COULD_WORK').slice(0, 4).map((c) => <li key={c.key}>{tx("a.QualityPanel.people", { text: c.text })}</li>)}
                  {sh.topCauses.some((c) => c.key === 'COULD_WORK') && <li>{tx("a.QualityPanel.somePeopleCouldWorkIt")}</li>}</ul>
              </div>
            )}
            {sh.blocks.length > 0 && (
              <div className="space-y-3">
                {sh.blocks.slice(0, 15).map((b) => (
                  <div key={`${b.day}${b.from}`} className="border border-[#E5E5E0] rounded-lg p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-[13px]">{dayName(b.day)} · {b.from}–{b.to} <span className="font-normal text-[#6B6B6B]">{tx("a.QualityPanel.shortByAtWorst", { peakShort: b.peakShort })}{' '}{dec(b.shortPeopleHours, 1)} people-hours</span></div>
                      <div className="flex flex-wrap gap-1.5">{b.actions.filter((a) => a.type !== 'TEMP').map((a) => {
                        const k = `${b.day}${b.from}|${a.type}`;
                        return <Btn key={a.type} onClick={() => (['OVERTIME', 'ADD_TEMPLATE', 'RELAX'].includes(a.type) ? setOpenFix(openFix === k ? null : k) : goTo(a.type))} title={a.detail}>{tx(a.label)}</Btn>;
                      })}</div>
                    </div>
                    {openFix === `${b.day}${b.from}|OVERTIME` && version && <OvertimeHere groupId={version.wfmGroupId} day={b.day} from={b.from} to={b.to} short={b.peakShort} draft={version.status !== 'PUBLISHED'} canEdit={can('schedule:edit')} onClose={() => setOpenFix(null)} onOffers={() => go('vto-overtime')} />}
                    {openFix === `${b.day}${b.from}|ADD_TEMPLATE` && version && b.actions.find((x) => x.type === 'ADD_TEMPLATE')?.proposal && <AddTemplateHere groupId={version.wfmGroupId} proposal={b.actions.find((x) => x.type === 'ADD_TEMPLATE')!.proposal!} canEdit={can('workforce:write')} onClose={() => setOpenFix(null)} onTemplates={() => go('shift-templates')} onGenerate={() => go('generate-schedule')} />}
                    {openFix === `${b.day}${b.from}|RELAX` && (
                      <div className="rounded-lg border p-3 space-y-2 text-[13px]" style={{ background: FIX.RELAX.bg, borderColor: FIX.RELAX.color + '55' }}>
                        <div className="font-semibold" style={{ color: soft(FIX.RELAX.color, 'text') }}>{tx("a.QualityPanel.relaxARule")}</div>
                        <div className="text-[12px] text-[#404040]">{b.actions.find((x) => x.type === 'RELAX')?.detail}{' '}{tx("a.QualityPanel.rulesAreChangedUnderShift")}</div>
                        <div className="flex gap-2"><Btn variant="primary" onClick={() => go('shift-templates')}>{tx("a.QualityPanel.openShiftTemplates")}</Btn><Btn onClick={() => setOpenFix(null)}>{tx("a.QualityPanel.close")}</Btn></div>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">{b.causes.slice(0, 5).map((c) => <Pill key={c.key} tone={c.key === 'COULD_WORK' ? 'info' : 'neutral'} title={tx(c.text)}>{c.people} {c.text.length > 44 ? c.text.slice(0, 42) + '…' : c.text}</Pill>)}</div>
                    <ul className="text-[12px] text-[#525252] list-disc ms-5">{b.actions.map((a) => <li key={a.type}><span className="font-medium">{tx(a.label)}.</span> {a.detail}</li>)}</ul>
                  </div>
                ))}
                {sh.blocks.length > 15 && <p className="text-[12px] text-[#6B6B6B]">{tx("a.QualityPanel.showingThe15WorstOf", { length: sh.blocks.length })}</p>}
              </div>
            )}
            <p className="text-[12px] text-[#6B6B6B] flex items-start gap-1.5"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />{tx("a.QualityPanel.toPublishWithAGap", { targetCoverage: sh.targetCoverage })}</p>
          </>
        )}
      </Card>

      {version && <ClockChangesCard versionId={version.id} rev={version.rev} />}

      <Card title={tx("a.QualityPanel.mealsAndBreaks")} sub={tx("a.QualityPanel.moveEachMealAndBreak")}
        actions={r?.breaks ? <Pill tone="info">{tx("a.QualityPanel.atGenerationShiftsAdjusted", { shiftsChanged: r.breaks.shiftsChanged })}</Pill> : undefined}>
        {!draft && <p className="text-[13px] text-[#6B6B6B]">{tx("a.QualityPanel.onlyADraftCanBe")}</p>}
        {draft && can('schedule:edit') && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-[12px] font-semibold">{tx("a.QualityPanel.window")}<Select value={slack} onChange={(e) => setSlack(Number(e.target.value))} className="mt-1 !w-44">{[0, 30, 60, 90, 120].map((m) => <option key={m} value={m}>{m === 0 ? 'Template flex only' : tx("a.QualityPanel.upToMin", { m })}</option>)}</Select></label>
            <label className="text-[12px] font-semibold flex-1 min-w-[220px]">{tx("a.QualityPanel.why")}<Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx("a.QualityPanel.sayWhyTheBreaksAre")} className="mt-1" /></label>
            <Btn variant="primary" disabled={busy || reason.trim().length < 3} onClick={optimise}>{tx("a.QualityPanel.rePlaceMealsAndBreaks")}</Btn>
            {busy && <Busy text="Working…" />}
          </div>
        )}
        {note && <Banner kind={note.kind} onClose={() => setNote(null)}>{tx(note.text)}</Banner>}
      </Card>

      <Card title={tx("a.QualityPanel.whatHappenedWhenItWas")} sub={tx("a.QualityPanel.whoWasScheduledWhoWas")}
        actions={r?.available ? <Btn onClick={() => download(`/scheduling/versions/${version!.id}/report.csv`, `schedule-report-v${version!.seq}.csv`).catch(() => {})}><Download className="w-3.5 h-3.5" />{tx("a.QualityPanel.downloadReport")}</Btn> : undefined}>
        {rep.loading && !r && <Waiting what="the build report" shape="lines" reload={rep.reload} />}
        {r && !r.available && <p className="text-[13px] text-[#6B6B6B]">{tx("a.QualityPanel.thisScheduleWasMadeBefore")}</p>}
        {r?.available && r.people && r.exceptions && (
          <>
            <KpiRow>
              <Kpi label={tx("a.QualityPanel.result")} value={<span className="text-[16px]">{r.status === 'SUCCEEDED' ? tx("a.QualityPanel.succeeded") : tx("a.QualityPanel.succeededWithWarnings")}</span>} tone={r.status === 'SUCCEEDED' ? 'good' : 'warn'} />
              <Kpi label={tx("a.QualityPanel.peopleScheduled")} value={`${r.people.scheduled} of ${r.people.inPool}`} />
              <Kpi label={tx("a.QualityPanel.notScheduled")} value={r.people.notScheduled} sub={tx("a.QualityPanel.withNoPossibleShift", { noPossibleShift: r.people.noPossibleShift })} tone={r.people.noPossibleShift ? 'warn' : undefined} />
            </KpiRow>
            {r.templates && r.templates.length > 0 && <TemplatesUsed rows={r.templates} />}
            {r.exceptions.length === 0 && <p className="text-[13px] text-[#2A7553]">{tx("a.QualityPanel.nothingToReportEveryoneWas")}</p>}
            <div className="space-y-2">
              {r.exceptions.map((e, i) => (
                <div key={i} className={`border rounded-lg p-3 ${e.level === 'WARNING' ? 'border-[#B7791F]/30 bg-[#FFF5DD]/50' : 'border-[#E5E5E0] bg-[#FAFAF8]'}`}>
                  <div className="flex items-center gap-2 text-[13px] font-semibold">{e.level === 'WARNING' ? <AlertTriangle className="w-3.5 h-3.5 text-[#8F6200]" /> : <Info className="w-3.5 h-3.5 text-[#6B6B6B]" />}{e.subject}</div>
                  <p className="text-[12px] text-[#525252] mt-0.5">{e.message}</p>
                  {e.people && e.people.length > 0 && <p className="text-[12px] text-[#6B6B6B] mt-1">{e.people.slice(0, 12).map((p) => p.name).join(', ')}{e.people.length > 12 ? ` and ${e.people.length - 12} more (see the report)` : ''}</p>}
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
};
