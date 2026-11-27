/**
 * Staffing › Plan with hiring classes. Month by month: the people we have (thinned by how fast people at each length of service leave), the hiring classes (who train first, then ramp up),
 * and what unplanned absence to expect, against the people the long-term forecast needs. Classes that would close the gaps are suggested and can be added with one click.
 */
import React, { useState } from 'react';
import { api, dec } from '../../services/api';
import { useApi } from './hooks';
import { Banner, Btn, Field, Input } from './ui';
import { Metric, Section } from '../wfm/app-shell';
import { RefTable } from './RefScope';

import { t as tx } from '../../i18n';
type Capacity = { periods: { period: string; fte: number }[] };
type Cls = { id: string; name: string; start: string; size: number; trainingWeeks: number; rampWeeks: number; startProductivityPct: number; trainingDropoutPct: number };
type Row = { month: string; needFte: number; currentFte: number; classFte: number; totalFte: number; gapFte: number; leaversThisMonth: number };
type Plan = {
  today: string; current: { people: number; fte: number }; usedAttritionPct: number | null; rows: Row[]; classes: Cls[]; expectedAbsencePct: number | null; note: string;
  suggestions: { start: string; size: number; coversMonth: string; why: string }[];
  curve: { bands: { id: string; label: string; leavers: number; personYears: number; annualPct: number | null }[]; overallPct: number | null; unknownTenure: number; leavers: number };
};
type Absence = { overallPct: number | null; weekdayPct: (number | null)[]; expectedPct: number | null; expectedByWeekday: (number | null)[]; sampleDays: number; note: string; monthPct: { month: string; pct: number }[] };
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BLANK = { name: '', start: '', size: 10, trainingWeeks: 4, rampWeeks: 8, startProductivityPct: 50, trainingDropoutPct: 10 };

export function CapacityPlanSection({ groupId, versionId, rev, canWrite }: { groupId: string; versionId: string; rev: number; canWrite: boolean }) {
  const cap = useApi<Capacity>(`/forecast/versions/${versionId}/capacity?grain=month`, [versionId, rev]);
  const abs = useApi<Absence>(`/plan/absence?groupId=${groupId}`, [groupId]);
  const [tick, setTick] = useState(0);
  const [tpl, setTpl] = useState({ trainingWeeks: 4, rampWeeks: 8, startProductivityPct: 50, trainingDropoutPct: 10 });
  const needs = cap.data?.periods.map((p) => ({ month: p.period.slice(0, 7), needFte: p.fte })) ?? [];
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<typeof BLANK | null>(null);
  const key = `${tick}-${JSON.stringify(tpl)}-${needs.length}`;
  const lastKey = React.useRef('');
  React.useEffect(() => {
    if (!needs.length || lastKey.current === key) return;
    lastKey.current = key; setError('');
    api<Plan>('/plan/project', { method: 'POST', body: { groupId, needs, template: tpl, suggest: true } }).then(setPlan).catch((e) => setError(e.message));
  }, [key]);                                                                     // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setError(''); try { await fn(); setTick((x) => x + 1); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const add = (c: typeof BLANK) => act(() => api('/plan/classes', { method: 'POST', body: { groupId, ...c } }));
  const a = abs.data;

  if (!needs.length) return null;
  const short = plan?.rows.find((r) => r.gapFte < -0.5);
  return (
    <Section title={tx("a.CapacityPlanSection.planWithHiringClassesRamp")}>
      <p className="max-w-4xl px-6 pb-3 text-[13px] text-muted-foreground">{tx("a.CapacityPlanSection.peopleWeHaveAreThinned")}</p>
      {error && <div className="px-6 pb-3"><Banner kind="err" onClose={() => setError('')}>{error}</Banner></div>}
      {plan && (
        <>
          <div className="grid grid-cols-2 divide-x border-y md:grid-cols-4 md:divide-y-0">
            <Metric label={tx("a.CapacityPlanSection.peopleToday")} value={String(plan.current.people)} hint={`${dec(plan.current.fte, 1)} full-time`} />
            <Metric label={tx("a.CapacityPlanSection.leavingAYear")} value={plan.usedAttritionPct === null ? 'Not enough history' : `${dec(plan.usedAttritionPct, 1)}%`} hint={tx("a.CapacityPlanSection.fromTheGroupSOwn")} />
            <Metric label={tx("a.CapacityPlanSection.unplannedAbsenceToExpect")} value={a?.expectedPct === null || a?.expectedPct === undefined ? 'No history' : `${dec(a.expectedPct, 1)}%`} hint={a?.note} />
            <Metric label={tx("a.CapacityPlanSection.shortFrom")} value={short ? short.month : 'Never in this period'} tone={short ? 'critical' : undefined} />
          </div>
          <RefTable right={[1, 2, 3, 4, 5, 6]} head={['Month', 'People needed (FTE)', 'People we have', 'From classes', 'Total', 'Over / short', 'Leaving this month']}>
            {plan.rows.map((r) => (
              <tr key={r.month} className="border-b hover:bg-surface">
                <td className="px-6 py-3 font-medium">{r.month}</td><td className="px-6 py-3 text-end">{dec(r.needFte, 1)}</td><td className="px-6 py-3 text-end">{dec(r.currentFte, 1)}</td>
                <td className="px-6 py-3 text-end">{r.classFte > 0 ? `+${dec(r.classFte, 1)}` : '-'}</td><td className="px-6 py-3 text-end font-semibold">{dec(r.totalFte, 1)}</td>
                <td className={`px-6 py-3 text-end font-semibold ${r.gapFte < -0.5 ? 'text-critical' : r.gapFte > 0.5 ? 'text-success' : ''}`}>{r.gapFte > 0 ? '+' : ''}{dec(r.gapFte, 1)}</td>
                <td className="px-6 py-3 text-end text-muted-foreground">{r.leaversThisMonth > 0 ? `-${dec(r.leaversThisMonth, 1)}` : '-'}</td>
              </tr>))}
          </RefTable>
          <p className="px-6 py-2 text-[12px] text-subtle-foreground">{plan.note}</p>

          <div className="grid gap-6 px-6 py-4 lg:grid-cols-2">
            <div data-testid="attrition-curve">
              <h3 className="mb-1.5 text-[13px] font-semibold">{tx("a.CapacityPlanSection.leavingByLengthOfService")}</h3>
              <RefTable right={[1, 2, 3]} head={['Length of service', 'Leavers (12 months)', 'Person-years', 'Leaving a year']}>
                {plan.curve.bands.map((b) => <tr key={b.id} className="border-b"><td className="px-4 py-2">{b.label}</td><td className="px-4 py-2 text-end">{b.leavers}</td><td className="px-4 py-2 text-end">{dec(b.personYears, 1)}</td><td className="px-4 py-2 text-end">{b.annualPct === null ? tx("a.CapacityPlanSection.tooFew") : `${dec(b.annualPct, 1)}%`}</td></tr>)}
              </RefTable>
              {plan.curve.unknownTenure > 0 && <p className="text-[12px] text-subtle-foreground">{tx("a.CapacityPlanSection.peopleHaveNoHireDate", { unknownTenure: plan.curve.unknownTenure })}</p>}
            </div>
            <div data-testid="absence-profile">
              <h3 className="mb-1.5 text-[13px] font-semibold">{tx("a.CapacityPlanSection.unplannedAbsenceByWeekday")}</h3>
              {a && a.overallPct !== null ? (
                <RefTable right={[1, 2]} head={['Weekday', 'Last year', 'Expected next weeks']}>
                  {DOW.map((d, i) => <tr key={d} className="border-b"><td className="px-4 py-2">{d}</td><td className="px-4 py-2 text-end">{a.weekdayPct[i] === null ? '-' : `${dec(a.weekdayPct[i]!, 1)}%`}</td><td className="px-4 py-2 text-end">{a.expectedByWeekday[i] === null ? '-' : `${dec(a.expectedByWeekday[i]!, 1)}%`}</td></tr>)}
                </RefTable>
              ) : <p className="text-[13px] text-muted-foreground">{tx("a.CapacityPlanSection.noSickLeaveOrAfter")}</p>}
              <p className="text-[12px] text-subtle-foreground">{tx("a.CapacityPlanSection.sickLeaveAndAbsenceRecorded")}</p>
            </div>
          </div>

          <div className="px-6 pb-4" data-testid="classes">
            <div className="mb-1.5 flex items-center gap-3"><h3 className="text-[13px] font-semibold">{tx("a.CapacityPlanSection.hiringClasses")}</h3>{canWrite && <Btn onClick={() => setF({ ...BLANK, ...tpl })}>{tx("a.CapacityPlanSection.addAClass")}</Btn>}</div>
            {f && (
              <div className="mb-3 grid gap-3 rounded-lg border p-3 md:grid-cols-4">
                <Field label={tx("a.CapacityPlanSection.name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
                <Field label={tx("a.CapacityPlanSection.starts")}><Input type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
                <Field label={tx("a.CapacityPlanSection.people")}><Input type="number" min={1} value={f.size} onChange={(e) => setF({ ...f, size: Number(e.target.value) })} /></Field>
                <Field label={tx("a.CapacityPlanSection.trainingWeeks")}><Input type="number" min={0} value={f.trainingWeeks} onChange={(e) => setF({ ...f, trainingWeeks: Number(e.target.value) })} /></Field>
                <Field label={tx("a.CapacityPlanSection.rampUpWeeks")}><Input type="number" min={0} value={f.rampWeeks} onChange={(e) => setF({ ...f, rampWeeks: Number(e.target.value) })} /></Field>
                <Field label={tx("a.CapacityPlanSection.productiveOnDayOne")}><Input type="number" min={0} max={100} value={f.startProductivityPct} onChange={(e) => setF({ ...f, startProductivityPct: Number(e.target.value) })} /></Field>
                <Field label={tx("a.CapacityPlanSection.leaveDuringTraining")}><Input type="number" min={0} max={90} value={f.trainingDropoutPct} onChange={(e) => setF({ ...f, trainingDropoutPct: Number(e.target.value) })} /></Field>
                <div className="flex items-end gap-2"><Btn variant="primary" disabled={busy || !f.name.trim() || !f.start} onClick={() => void add(f).then(() => setF(null))}>{tx("a.CapacityPlanSection.save")}</Btn><Btn onClick={() => setF(null)}>{tx("a.CapacityPlanSection.cancel")}</Btn></div>
              </div>)}
            {plan.classes.length === 0 ? <p className="text-[13px] text-muted-foreground">{tx("a.CapacityPlanSection.noClassesPlanned")}</p> : (
              <RefTable right={[2, 3, 4, 5, 6]} head={['Class', 'Starts', 'People', 'Training', 'Ramp-up', 'Day-one productivity', '']}>
                {plan.classes.map((c) => (
                  <tr key={c.id} className="border-b"><td className="px-4 py-2 font-medium">{c.name}</td><td className="px-4 py-2">{c.start}</td><td className="px-4 py-2 text-end">{c.size}</td><td className="px-4 py-2 text-end">{c.trainingWeeks} wk</td><td className="px-4 py-2 text-end">{c.rampWeeks} wk</td><td className="px-4 py-2 text-end">{c.startProductivityPct}%</td>
                    <td className="px-4 py-2 text-end">{canWrite && <button className="underline text-critical" disabled={busy} onClick={() => void act(() => api(`/plan/classes/${c.id}`, { method: 'DELETE' }))}>{tx("a.CapacityPlanSection.remove")}</button>}</td></tr>))}
              </RefTable>)}
            {plan.suggestions.length > 0 && (
              <div className="mt-3" data-testid="suggested-classes">
                <h3 className="mb-1.5 text-[13px] font-semibold">{tx("a.CapacityPlanSection.classesThatWouldCloseThe")}</h3>
                <ul className="space-y-1.5 text-[13px]">
                  {plan.suggestions.map((s, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2 rounded border px-3 py-2">
                      <span><b>{s.size > 0 ? tx("a.CapacityPlanSection.peopleFrom", { size: s.size, start: s.start }) : tx("a.CapacityPlanSection.noClassCanHelp")}</b>{' '}{tx("a.CapacityPlanSection.for", { coversMonth: s.coversMonth })}{' '}<span className="text-muted-foreground">{s.why}</span></span>
                      {canWrite && s.size > 0 && <Btn disabled={busy} onClick={() => void add({ name: `Class from ${s.start}`, start: s.start, size: s.size, ...tpl })}>{tx("a.CapacityPlanSection.addThisClass")}</Btn>}
                    </li>))}
                </ul>
                <div className="mt-2 flex flex-wrap items-end gap-3 text-[12px] text-muted-foreground">{tx("a.CapacityPlanSection.suggestionsAssume")}<label>training <input type="number" min={0} className="w-14 rounded border px-1" value={tpl.trainingWeeks} onChange={(e) => setTpl({ ...tpl, trainingWeeks: Number(e.target.value) })} /> wk</label>
                  <label>ramp-up <input type="number" min={0} className="w-14 rounded border px-1" value={tpl.rampWeeks} onChange={(e) => setTpl({ ...tpl, rampWeeks: Number(e.target.value) })} /> wk</label>
                  <label>{tx("a.CapacityPlanSection.dayOneProductivity")}{' '}<input type="number" min={0} max={100} className="w-14 rounded border px-1" value={tpl.startProductivityPct} onChange={(e) => setTpl({ ...tpl, startProductivityPct: Number(e.target.value) })} />%</label>
                  <label>{tx("a.CapacityPlanSection.dropOutOfTraining")}{' '}<input type="number" min={0} max={90} className="w-14 rounded border px-1" value={tpl.trainingDropoutPct} onChange={(e) => setTpl({ ...tpl, trainingDropoutPct: Number(e.target.value) })} />%</label>
                </div>
              </div>)}
          </div>
        </>)}
    </Section>
  );
}
