/**
 * Scheduling > Rotation Patterns. A fixed repeating pattern (4-on-4-off, DuPont, a week of days then a week of lates...) assigned once and
 * projected forward indefinitely, independent of any forecast -- for shift work scheduled by pattern rather than matched to demand each
 * period. Two kinds: a cycle of days, or weekly templates each worked for some weeks. Materializing writes ordinary shifts into a normal
 * schedule version: open it in Schedule Timeline to drag, edit, validate and publish exactly like any other schedule.
 */
import { Waiting, LoadFailed } from '../common/loading';
import { templateLabel } from '../../services/generateFixes';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Employee, RotationAnalysis, RotationCrew, RotationMember, RotationPattern, RotationPreview, RotationRevision, RotationStep, ScheduleVersion, ShiftTemplate, api, dayYear } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Field, Input, Kpi, KpiRow, Pill, Seg, Select } from '../forecasting/ui';
import { Heatmap } from './CoverageView';
import { dayPresetPlan, weeklyCrews, weeklySteps, type DayPreset, type Preset, type WeeklyPreset } from './rotationPresets';
import { LIBRARY, savedToPreset, type SavedTemplate } from './rotationLibrary';
import { RotationLibrary } from './RotationBrowser';
import { HelpTip } from '../common/HelpTip';

import { t as tx } from '../../i18n';
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DOW_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dowOf = (s: string) => (new Date(s + 'T00:00:00').getDay() + 6) % 7;
/** The first date on or after `from` that falls on weekday `dow` (Monday 0 ... Sunday 6). */
const onOrAfter = (from: string, dow: number) => addDays(from, (dow - dowOf(from) + 7) % 7);
const compile = (steps: RotationStep[]) => steps.flatMap((s) => Array.from({ length: Math.max(1, s.weeks) }, () => s.days)).flat();
const blankStep = (n: number): RotationStep => ({ name: `Week type ${n}`, weeks: 1, days: new Array(7).fill(null) });

export const RotationsPanel: React.FC<{ go: (sub: string) => void }> = ({ go }) => {
  const { group, can } = useForecast();
  const canWrite = can('workforce:write');
  const [tick, setTick] = useState(0);
  const patterns = useApi<RotationPattern[]>(group ? `/scheduling/rotations?groupId=${group.id}` : null, [group?.id, tick]);
  const tpls = useApi<ShiftTemplate[]>('/scheduling/templates');
  const [sel, setSel] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (patterns.data && !patterns.data.some((p) => p.id === sel)) setSel(patterns.data[0]?.id ?? ''); }, [patterns.data]);
  // a group that names a pattern but has none set up yet opens straight on the form, with that pattern picked
  const opened = useRef('');
  useEffect(() => { if (group?.defaultRotationRef && patterns.data && patterns.data.length === 0 && opened.current !== group.id) { opened.current = group.id; setCreating(true); } }, [group?.id, group?.defaultRotationRef, patterns.data]);
  const current = patterns.data?.find((p) => p.id === sel) ?? null;

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); setTick((t) => t + 1); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const remove = (p: RotationPattern) => confirm(`Delete "${p.name}"?`) && run(async () => { await api(`/scheduling/rotations/${p.id}`, { method: 'DELETE' }); setSel(''); });

  if (!group) return <Empty title={tx("a.RotationsPanel.noWfmGroupYet")} />;
  if (patterns.loading && !patterns.data) return <Waiting what="rotation patterns" shape="table" reload={patterns.reload} />;
  if (patterns.error && !patterns.data) return <LoadFailed what="rotation patterns" error={patterns.error} reload={patterns.reload} />;

  return (
    <div className="space-y-6">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}

      <Card title={tx("a.RotationsPanel.rotationPatterns")} sub={tx("a.RotationsPanel.fixedRepeatingCycles4On")}
        actions={canWrite && <Btn variant="primary" onClick={() => { setCreating(true); setSel(''); }}><Plus className="w-3.5 h-3.5" />{tx("a.RotationsPanel.newPattern")}</Btn>}>
        {!patterns.data?.length && !creating ? <Empty title={tx("a.RotationsPanel.noRotationPatternsYet")}>{tx("a.RotationsPanel.createOneForCrewsThat")}</Empty> : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(patterns.data ?? []).map((p) => (
              <button key={p.id} onClick={() => { setCreating(false); setSel(p.id); }} className={`text-start p-3 rounded-lg border ${sel === p.id && !creating ? 'border-brand bg-[#FAFAF8]' : 'border-[#E5E5E0] hover:bg-[#FAFAF8]'}`}>
                <div className="flex items-center gap-2 flex-wrap"><span className="font-semibold text-[13px]">{p.name}</span>{p.kind === 'WEEKLY' && <Pill tone="info">{tx("a.RotationsPanel.weekly")}</Pill>}{p.status === 'INACTIVE' && <Pill tone="neutral">{tx("a.RotationsPanel.inactive")}</Pill>}</div>
                <div className="text-[11px] text-[#6B6B6B] mt-1">{p.kind === 'WEEKLY' ? `${p.cycleDays / 7}-week rotation` : tx("a.RotationsPanel.dayCycle", { cycleDays: p.cycleDays })}{' '}{tx("a.RotationsPanel.crew", { length: p.crews.length })}{p.crews.length === 1 ? '' : 's'}{' '}{tx("a.RotationsPanel.people", { memberCount: p.memberCount })}</div>
                <div className="text-[11px] text-[#6B6B6B]">{p.materializedThrough ? `Generated through ${dayYear(p.materializedThrough)}` : tx("a.RotationsPanel.notGeneratedYet")}</div>
              </button>
            ))}
          </div>
        )}
      </Card>

      {creating && <NewPatternForm groupId={group.id} templates={tpls.data ?? []} onCancel={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); setTick((t) => t + 1); }} />}
      {!creating && current && (
        <PatternDetail pattern={current} templates={tpls.data ?? []} canWrite={canWrite} busy={busy} run={run} onDelete={() => remove(current)} go={go} />
      )}
    </div>
  );
};

const NewPatternForm: React.FC<{ groupId: string; templates: ShiftTemplate[]; onCancel: () => void; onCreated: (id: string) => void }> = ({ groupId, templates, onCancel, onCreated }) => {
  const active = templates.filter((t) => t.status === 'ACTIVE');
  const pay = useApi<{ start: number }>(`/scheduling/rotations/pay-week?groupId=${groupId}`);
  const payStart = pay.data?.start ?? 0;
  const [kind, setKind] = useState<'DAY_CYCLE' | 'WEEKLY'>('DAY_CYCLE');
  const [presetId, setPresetId] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [cycleDays, setCycleDays] = useState(8);
  const [anchorDate, setAnchorDate] = useState(todayIso());
  const [observesHolidays, setObservesHolidays] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [libTick, setLibTick] = useState(0);
  const { group } = useForecast();

  const saved = useApi<SavedTemplate[]>('/scheduling/rotations/templates', [libTick]);
  const allPresets = [...LIBRARY, ...(saved.data ?? []).map(savedToPreset)];
  const presets = allPresets.filter((p) => p.kind === kind);
  // the group's own pattern is picked for the planner when the form opens
  const started = useRef(false);
  useEffect(() => {
    const ref = group?.defaultRotationRef; if (started.current || !ref || !saved.data) return;
    const p = allPresets.find((x) => x.id === ref || x.id === `lib:${ref}`); started.current = true;
    if (p) { setKind(p.kind); setTimeout(() => setPresetId(p.id), 0); }
  }, [saved.data, group?.defaultRotationRef]);
  const preset: Preset | undefined = presets.find((p) => p.id === presetId);
  useEffect(() => { setPresetId(''); setPick({}); }, [kind]);
  // a weekly rotation has to begin on the first day of a pay week
  useEffect(() => { if (kind === 'WEEKLY' && dowOf(anchorDate) !== payStart) setAnchorDate(onOrAfter(anchorDate, payStart)); }, [kind, payStart]);
  // default template for each letter of a preset: the first active ones, in order
  // a template whose name says the same thing ("Night 22-06" for a night shift) is preferred; otherwise the next one in order
  useEffect(() => {
    if (!preset) return;
    const word = (s: string) => s.toLowerCase().replace(/\bshift\b|\bworked\b|\([^)]*\)/g, '').trim().split(/\s+/)[0] ?? '';
    setPick(Object.fromEntries(preset.letters.map((l, i) => {
      const w = word(l.label);
      const named = w ? active.find((t) => t.name.toLowerCase().includes(w)) : undefined;
      return [l.letter, (named ?? active[Math.min(i, active.length - 1)])?.id ?? ''];
    })));
  }, [presetId, templates.length]);
  useEffect(() => { if (preset?.kind === 'DAY_CYCLE') setCycleDays(preset.shape.length); }, [presetId]);
  useEffect(() => { if (preset && !name) setName(preset.label); }, [presetId]);
  // some patterns only make sense starting on a given weekday (fixed nights Monday to Friday, weekend cover)
  useEffect(() => { if (preset?.anchorWeekday != null && kind === 'DAY_CYCLE') setAnchorDate((a) => onOrAfter(a, preset.anchorWeekday!)); }, [presetId]);

  const removeSaved = async (id: string, label: string) => {
    if (!confirm(`Remove "${label}" from the library? Patterns already made from it keep working.`)) return;
    try { await api(`/scheduling/rotations/templates/${id}`, { method: 'DELETE' }); setPresetId(''); setLibTick((t) => t + 1); } catch (e: any) { setError(e.message); }
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    try {
      const j = JSON.parse(await f.text());
      if (j?.format !== 'wfm-rotation-template') throw new Error('This file is not a rotation pattern exported from here.');
      const { format, version, ...body } = j;
      const made = await api<SavedTemplate>('/scheduling/rotations/templates', { method: 'POST', body });
      setKind(made.kind); setLibTick((t) => t + 1);
      setTimeout(() => setPresetId(`lib:${made.id}`), 0);
    } catch (e: any) { setError(e.message || tx("a.RotationsPanel.couldNotReadThatFile")); }
  };

  const create = async () => {
    setBusy(true); setError('');
    try {
      let body: any;
      if (kind === 'WEEKLY') {
        const wp = preset as WeeklyPreset | undefined;
        const steps: RotationStep[] = wp ? weeklySteps(wp, pick, payStart) : [blankStep(1)];
        const sequence = compile(steps);
        body = { wfmGroupId: groupId, name, kind: 'WEEKLY', steps, cycleDays: sequence.length, sequence, crews: wp ? weeklyCrews(wp) : [{ name: 'Crew A', offsetDays: 0 }], anchorDate, observesHolidays, templateRef: preset ? preset.id.replace(/^lib:/, '') : undefined };
      } else {
        const dp = preset as DayPreset | undefined;
        const plan = dp ? dayPresetPlan(dp, pick) : { cycleDays, sequence: new Array(cycleDays).fill(null), crews: [{ name: 'Crew A', offsetDays: 0 }] };
        body = { wfmGroupId: groupId, name, kind: 'DAY_CYCLE', ...plan, anchorDate, observesHolidays, templateRef: preset ? preset.id.replace(/^lib:/, '') : undefined };
      }
      const c = await api<RotationPattern>('/scheduling/rotations', { method: 'POST', body });
      onCreated(c.id);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Card title={tx("a.RotationsPanel.newPattern")}>
      <div className="space-y-4">
        <div>
          <div className="text-[12px] font-semibold mb-1.5">{tx("a.RotationsPanel.howDoesItRepeat")}<HelpTip title={tx("a.RotationsPanel.howItRepeats")} text={kind === 'DAY_CYCLE' ? 'A sequence of days, each a shift or a day off, that repeats, such as 4-on-4-off, 2-2-3 or DuPont. Crews run the same cycle a few days apart.' : 'Weekly templates, each worked for one or more weeks before the next, such as a week of days then a week of lates. Crews run it a whole number of weeks apart.'} /></div>
          <Seg options={[{ id: 'DAY_CYCLE', label: tx("a.RotationsPanel.dailyCycleEG4") }, { id: 'WEEKLY', label: tx("a.RotationsPanel.weeklyRotationEGDays") }]} value={kind} onChange={(v) => setKind(v as 'DAY_CYCLE' | 'WEEKLY')} />
        </div>

        <div>
          <div className="flex items-center gap-3 mb-1.5">
            <div className="text-[12px] font-semibold">{tx("a.RotationsPanel.startFromAReadyMade")}<HelpTip title={tx("a.RotationsPanel.readyMadePatterns")} text="Pick one to fill everything in, or leave it unselected and build your own on the next screen." /></div>
            <label className="ms-auto text-[12px] underline cursor-pointer">{tx("a.RotationsPanel.importFromAFile")}<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
          </div>
          <RotationLibrary presets={presets} selectedId={presetId} onSelect={setPresetId} onDeleteSaved={removeSaved} />
        </div>

        {preset && (
          <details className="border border-[#E5E5E0] rounded-lg px-3 py-2">
            <summary className="text-[13px] cursor-pointer">{tx("a.RotationsPanel.shiftsUsed")}{' '}{preset.letters.map((l) => `${l.label} is ${active.find((t) => t.id === pick[l.letter])?.name ?? 'not chosen'}`).join(', ')}. <span className="underline text-[#525252]">{tx("a.RotationsPanel.change")}</span>
            </summary>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end mt-3">
              {preset.letters.map((l) => (
                <Field key={l.letter} label={l.label}>
                  <Select value={pick[l.letter] ?? ''} onChange={(e) => setPick((s) => ({ ...s, [l.letter]: e.target.value }))}>{active.map((t) => <option key={t.id} value={t.id}>{templateLabel(t)}</option>)}</Select>
                </Field>
              ))}
            </div>
          </details>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-start">
          <Field label={tx("a.RotationsPanel.name")}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'WEEKLY' ? tx("a.RotationsPanel.daysLatesNights") : tx("a.RotationsPanel.4On4OffNights")} /></Field>
          {kind === 'DAY_CYCLE' && !preset && <Field label={tx("a.RotationsPanel.cycleLengthDays")} tip={tx("a.RotationsPanel.theNumberOfDaysBefore")}><Input type="number" min={2} max={84} disabled={!!preset} value={cycleDays} onChange={(e) => setCycleDays(Math.max(2, Math.min(84, Number(e.target.value) || 2)))} /></Field>}
          <Field label={tx("a.RotationsPanel.firstDayOfThePattern")} tip={kind === 'WEEKLY' ? `Must be a ${DOW_LONG[payStart]}, the first day of the pay week.` : tx("a.RotationsPanel.theDayTheCycleStarts")}>
            <Input type="date" value={anchorDate} onChange={(e) => setAnchorDate(kind === 'WEEKLY' ? onOrAfter(e.target.value, payStart) : e.target.value)} />
          </Field>
          <div className="flex gap-2 md:pt-[22px]"><Btn variant="primary" disabled={busy || !name.trim() || !active.length} onClick={create}>{tx("a.RotationsPanel.create")}</Btn><Btn onClick={onCancel}>{tx("a.RotationsPanel.cancel")}</Btn></div>
        </div>
      </div>
      <details className="mt-3 text-[12px]">
        <summary className="cursor-pointer text-[#525252]">{tx("a.RotationsPanel.moreOptions")}</summary>
        <label className="flex items-center gap-2 mt-2"><input type="checkbox" checked={observesHolidays} onChange={(e) => setObservesHolidays(e.target.checked)} />{tx("a.RotationsPanel.leaveDaysOffOnPublic")}<HelpTip text="Turn this off for crews that work through public holidays." /></label>
      </details>
      {!active.length && <p className="text-[12px] text-[#BC3F3F] mt-2">{tx("a.RotationsPanel.createAShiftTemplateFirst")}</p>}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
    </Card>
  );
};

const PatternDetail: React.FC<{
  pattern: RotationPattern; templates: ShiftTemplate[]; canWrite: boolean; busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>; onDelete: () => void; go: (sub: string) => void;
}> = ({ pattern, templates, canWrite, busy, run, onDelete, go }) => {
  const weekly = pattern.kind === 'WEEKLY';
  const pay = useApi<{ start: number }>(`/scheduling/rotations/pay-week?groupId=${pattern.wfmGroupId}`);
  const payStart = pay.data?.start ?? 0;
  const [seq, setSeq] = useState<(string | null)[]>(pattern.sequence);
  const [steps, setSteps] = useState<RotationStep[]>(pattern.steps ?? []);
  const [crews, setCrews] = useState<RotationCrew[]>(pattern.crews);
  const [observesHolidays, setObservesHolidays] = useState(pattern.observesHolidays);
  useEffect(() => { setSeq(pattern.sequence); setSteps(pattern.steps ?? []); setCrews(pattern.crews); setObservesHolidays(pattern.observesHolidays); }, [pattern.id, pattern.version]);
  const sequence = weekly ? compile(steps) : seq;
  const dirty = JSON.stringify(sequence) !== JSON.stringify(pattern.sequence) || JSON.stringify(crews) !== JSON.stringify(pattern.crews) || observesHolidays !== pattern.observesHolidays || (weekly && JSON.stringify(steps) !== JSON.stringify(pattern.steps));

  const body = (over: any = {}) => ({ name: pattern.name, kind: pattern.kind, cycleDays: sequence.length, sequence, steps: weekly ? steps : null, crews, anchorDate: pattern.anchorDate, status: pattern.status, observesHolidays, ...over });
  const rostered = !!pattern.versionId && !!pattern.materializedThrough;
  const [effFrom, setEffFrom] = useState(() => { const t = addDays(todayIso(), 1); return weekly ? onOrAfter(t, payStart) : t; });
  const [note, setNote] = useState('');
  useEffect(() => { if (weekly && pay.data) setEffFrom((d) => onOrAfter(d, payStart)); }, [pay.data?.start]);
  const [histTick, setHistTick] = useState(0);
  const save = () => run(async () => {
    if (rostered) { await api(`/scheduling/rotations/${pattern.id}/revise`, { method: 'POST', body: { ...body(), anchorDate: undefined, effectiveFrom: effFrom, note: note.trim() || undefined } }); setNote(''); setHistTick((t) => t + 1); }
    else await api(`/scheduling/rotations/${pattern.id}`, { method: 'PUT', body: body() });
  });
  const exportFile = async () => {
    try {
      const j = await api<any>(`/scheduling/rotations/${pattern.id}/export`);
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' })); a.download = `rotation-${pattern.name.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40)}.json`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e: any) { alert(e.message); }
  };
  const [libMsg, setLibMsg] = useState('');
  const toLibrary = async () => {
    const nm = prompt('Name for the library entry', pattern.name)?.trim();
    if (!nm) return;
    try {
      const { format, version, ...j } = await api<any>(`/scheduling/rotations/${pattern.id}/export`);
      await api('/scheduling/rotations/templates', { method: 'POST', body: { ...j, name: nm } });
      setLibMsg(`Saved "${nm}". It is now under Your library when anyone in this organisation makes a pattern.`);
    } catch (e: any) { setLibMsg(e.message); }
  };
  const toggleActive = () => run(async () => { await api(`/scheduling/rotations/${pattern.id}`, { method: 'PUT', body: body({ cycleDays: pattern.cycleDays, sequence: pattern.sequence, steps: pattern.steps, crews: pattern.crews, status: pattern.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', observesHolidays: pattern.observesHolidays }) }); });

  const [through, setThrough] = useState(addDays(pattern.materializedThrough ?? pattern.anchorDate, 90));
  const [result, setResult] = useState('');
  const materialize = () => run(async () => {
    const r = await api<{ shiftsPlaced: number; days: number; holidaysSkipped: number; versionId: string }>(`/scheduling/rotations/${pattern.id}/materialize`, { method: 'POST', body: { through } });
    setResult(`Generated ${r.shiftsPlaced} shift${r.shiftsPlaced === 1 ? '' : 's'} across ${r.days} days.${r.holidaysSkipped ? ` Skipped ${r.holidaysSkipped} holiday day${r.holidaysSkipped === 1 ? '' : 's'}.` : ''}`);
  });
  const [ver, setVer] = useState<{ status: string; id: string } | null>(null);
  useEffect(() => { setVer(null); if (pattern.versionId) api(`/scheduling/versions/${pattern.versionId}`).then((v: any) => setVer({ status: v.status, id: v.id })).catch(() => {}); }, [pattern.versionId, pattern.materializedThrough]);
  const publish = () => run(async () => { await api(`/scheduling/versions/${pattern.versionId}/publish`, { method: 'POST' }); });

  const opts = (
    <>{<option value="">{tx("a.RotationsPanel.off")}</option>}{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</>
  );
  const setStep = (i: number, change: Partial<RotationStep>) => setSteps((ss) => ss.map((s, j) => (j === i ? { ...s, ...change } : s)));
  const totalWeeks = steps.reduce((n, s) => n + s.weeks, 0);

  return (
    <div className="space-y-6">
      <Card title={pattern.name} sub={weekly ? `Week 1 starts ${dayYear(pattern.anchorDate)}, a ${DOW_LONG[dowOf(pattern.anchorDate)]}. Each crew works the same ${totalWeeks}-week rotation, starting a whole number of weeks apart.` : `Cycle day 0 is ${dayYear(pattern.anchorDate)}. Each crew works the same sequence, offset by its own number of days.`}
        actions={canWrite && <>
          <Btn onClick={toLibrary} disabled={busy || dirty}>{tx("a.RotationsPanel.saveToLibrary")}</Btn>
          <Btn onClick={exportFile} disabled={busy}>{tx("a.RotationsPanel.export")}</Btn>
          <Btn onClick={toggleActive} disabled={busy}>{pattern.status === 'ACTIVE' ? tx("a.RotationsPanel.setInactive") : tx("a.RotationsPanel.setActive")}</Btn>
          <Btn onClick={onDelete} disabled={busy}><Trash2 className="w-3.5 h-3.5" />{tx("a.RotationsPanel.delete")}</Btn>
        </>}>
        {!weekly && (
          <div className="overflow-x-auto border border-[#E5E5E0] rounded-lg">
            <table className="text-[12px]">
              <thead className="bg-[#FAFAF8] text-[#6B6B6B] border-b border-[#E5E5E0]"><tr><th className="p-2 text-start w-24">{tx("a.RotationsPanel.cycleDay")}</th>{seq.map((_, i) => <th key={i} className="p-2 text-center min-w-[100px]">{i + 1}</th>)}</tr></thead>
              <tbody><tr>
                <td className="p-2 font-semibold">{tx("a.RotationsPanel.shift")}</td>
                {seq.map((tplId, i) => (
                  <td key={i} className="p-1.5">
                    <Select disabled={!canWrite} value={tplId ?? ''} onChange={(e) => setSeq((s) => s.map((x, j) => (j === i ? (e.target.value || null) : x)))}>{opts}</Select>
                  </td>
                ))}
              </tr></tbody>
            </table>
          </div>
        )}

        {weekly && (
          <div className="space-y-3">
            {steps.map((s, i) => (
              <div key={i} className="border border-[#E5E5E0] rounded-lg p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#6B6B6B] w-14">{tx("a.RotationsPanel.step")}{' '}{i + 1}</span>
                  <Input disabled={!canWrite} value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} className="max-w-[200px]" />
                  <span className="text-[12px] text-[#6B6B6B]">{tx("a.RotationsPanel.workedFor")}</span>
                  <Input disabled={!canWrite} type="number" min={1} max={12} value={s.weeks} onChange={(e) => setStep(i, { weeks: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} className="max-w-[80px]" />
                  <span className="text-[12px] text-[#6B6B6B]">week{s.weeks === 1 ? '' : 's'}</span>
                  {canWrite && (
                    <span className="ms-auto flex items-center gap-1">
                      <button type="button" aria-label={tx("a.RotationsPanel.moveUp")} disabled={i === 0} className="p-1 text-[#6B6B6B] hover:text-[#171717] disabled:opacity-30" onClick={() => setSteps((ss) => { const c = [...ss]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c; })}><ArrowUp className="w-4 h-4" /></button>
                      <button type="button" aria-label={tx("a.RotationsPanel.moveDown")} disabled={i === steps.length - 1} className="p-1 text-[#6B6B6B] hover:text-[#171717] disabled:opacity-30" onClick={() => setSteps((ss) => { const c = [...ss]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; return c; })}><ArrowDown className="w-4 h-4" /></button>
                      {steps.length > 1 && <button type="button" aria-label={tx("a.RotationsPanel.removeStep")} className="p-1 text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setSteps((ss) => ss.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {s.days.map((tplId, d) => (
                    <div key={d}>
                      <div className="text-[11px] text-[#6B6B6B] text-center mb-0.5">{DOW[(payStart + d) % 7]}</div>
                      <Select disabled={!canWrite} value={tplId ?? ''} onChange={(e) => setStep(i, { days: s.days.map((x, j) => (j === d ? (e.target.value || null) : x)) })}>{opts}</Select>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {canWrite && steps.length < 12 && <Btn onClick={() => setSteps((ss) => [...ss, blankStep(ss.length + 1)])}><Plus className="w-3.5 h-3.5" />{tx("a.RotationsPanel.addAWeeklyTemplate")}</Btn>}
            {totalWeeks > 12 && <p className="text-[12px] text-[#BC3F3F]">{tx("a.RotationsPanel.theRotationIsWeeksThe", { totalWeeks })}</p>}
          </div>
        )}

        <div className="space-y-2">
          <div className="text-[13px] font-semibold">{tx("a.RotationsPanel.crews")}</div>
          {crews.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input disabled={!canWrite} value={c.name} onChange={(e) => setCrews((cs) => cs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="max-w-[180px]" />
              <span className="text-[12px] text-[#6B6B6B]">starts</span>
              {weekly ? (
                <>
                  <Input disabled={!canWrite} type="number" min={0} max={Math.max(0, totalWeeks - 1)} value={c.offsetDays / 7} onChange={(e) => setCrews((cs) => cs.map((x, j) => (j === i ? { ...x, offsetDays: Math.max(0, Math.min(totalWeeks - 1, Math.round(Number(e.target.value) || 0))) * 7 } : x)))} className="max-w-[90px]" />
                  <span className="text-[11px] text-[#6B6B6B]">{tx("a.RotationsPanel.weeksIntoTheRotation")}</span>
                </>
              ) : (
                <>
                  <Input disabled={!canWrite} type="number" min={0} max={pattern.cycleDays - 1} value={c.offsetDays} onChange={(e) => setCrews((cs) => cs.map((x, j) => (j === i ? { ...x, offsetDays: Math.max(0, Math.min(pattern.cycleDays - 1, Number(e.target.value) || 0)) } : x)))} className="max-w-[90px]" />
                  <span className="text-[11px] text-[#6B6B6B]">{tx("a.RotationsPanel.daysIntoTheCycle")}</span>
                </>
              )}
              {canWrite && crews.length > 1 && <button className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setCrews((cs) => cs.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>}
            </div>
          ))}
          {canWrite && <Btn onClick={() => setCrews((cs) => [...cs, { name: `Crew ${String.fromCharCode(65 + cs.length)}`, offsetDays: 0 }])}><Plus className="w-3.5 h-3.5" />{tx("a.RotationsPanel.addCrew")}</Btn>}
        </div>

        <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" disabled={!canWrite} checked={observesHolidays} onChange={(e) => setObservesHolidays(e.target.checked)} />{tx("a.RotationsPanel.skipGeneratingAWorkShift")}</label>

        {libMsg && <p className="text-[12px] text-[#525252]">{libMsg}</p>}
        {canWrite && rostered && dirty && (
          <div className="border border-[#E5E5E0] rounded-lg bg-[#FAFAF8] p-3 flex flex-wrap items-end gap-3">
            <Field label={tx("a.RotationsPanel.changeTakesEffectFrom")} hint={`Shifts from this day to ${dayYear(pattern.materializedThrough!)} are rewritten. Earlier days stay as they were.${weekly ? ` Must be a ${DOW_LONG[payStart]}.` : ''}`}><Input type="date" min={addDays(todayIso(), 1)} value={effFrom} onChange={(e) => setEffFrom(weekly ? onOrAfter(e.target.value, payStart) : e.target.value)} /></Field>
            <Field label={tx("a.RotationsPanel.reasonOptional")}><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="min-w-[240px]" /></Field>
          </div>
        )}
        {canWrite && <div className="flex items-center gap-2"><Btn variant="primary" disabled={busy || !dirty} onClick={save}>{rostered ? tx("a.RotationsPanel.saveChangeFromThisDate") : tx("a.RotationsPanel.saveChanges")}</Btn>{dirty && <span className="text-[12px] text-[#8F6200]">{tx("a.RotationsPanel.unsavedChanges")}</span>}</div>}
      </Card>

      <HistoryCard pattern={pattern} tick={histTick} />

      <AnalysisCard pattern={pattern} sequence={sequence} steps={weekly ? steps : null} crews={crews} />

      <MembersPanel pattern={pattern} canWrite={canWrite} templates={templates} />

      <PreviewCard pattern={pattern} dirty={dirty} />

      {pattern.versionId && <FillCard pattern={pattern} canGenerate={canWrite} go={go} />}

      <Card title={tx("a.RotationsPanel.generateTheRoster")} sub={tx("a.RotationsPanel.turnsThePatternIntoReal")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={tx("a.RotationsPanel.generateThrough")}><Input type="date" value={through} onChange={(e) => setThrough(e.target.value)} /></Field>
          <Btn variant="primary" disabled={busy || !pattern.memberCount || dirty} onClick={materialize}>{tx("a.RotationsPanel.generate")}</Btn>
          {ver && ver.status === 'DRAFT' && canWrite && <Btn variant="success" disabled={busy} onClick={publish}>{tx("a.RotationsPanel.publishRoster")}</Btn>}
          {ver && <Pill tone={ver.status === 'PUBLISHED' ? 'good' : 'warn'}>{ver.status === 'PUBLISHED' ? tx("a.RotationsPanel.published") : tx("a.RotationsPanel.draft")}</Pill>}
        </div>
        {!pattern.memberCount && <p className="text-[12px] text-[#BC3F3F] mt-2">{tx("a.RotationsPanel.addPeopleToACrew")}</p>}
        {dirty && <p className="text-[12px] text-[#8F6200] mt-2">{tx("a.RotationsPanel.saveTheChangesToThe")}</p>}
        {result && <p className="text-[12px] text-[#2A7553] mt-2">{result}</p>}
        {pattern.versionId && <p className="text-[12px] mt-2">{tx("a.RotationsPanel.open")}{' '}<button className="underline" onClick={() => go('schedule-timeline')}>{tx("a.RotationsPanel.scheduleTimeline")}</button>{' '}{tx("a.RotationsPanel.andPickFromTheVersion", { name: pattern.name })}</p>}
      </Card>
    </div>
  );
};

/** Earlier definitions of the pattern and the dates each applied. */
const HistoryCard: React.FC<{ pattern: RotationPattern; tick: number }> = ({ pattern, tick }) => {
  const rev = useApi<RotationRevision[]>(`/scheduling/rotations/${pattern.id}/revisions`, [pattern.id, pattern.version, tick]);
  if (!rev.data?.length) return null;
  return (
    <Card title={tx("a.RotationsPanel.changeHistory")} sub={pattern.effectiveFrom ? `The current definition applies from ${dayYear(pattern.effectiveFrom)}.` : tx("a.RotationsPanel.earlierDefinitionsOfThisPattern")}>
      <ul className="text-[13px] space-y-1">
        {rev.data.map((r) => <li key={`${r.version}-${r.changedAt}`}>{tx("a.RotationsPanel.version", { version: r.version, name: r.name })}{' '}{r.kind === 'WEEKLY' ? `${r.cycleDays / 7}-week rotation` : tx("a.RotationsPanel.dayCycle", { cycleDays: r.cycleDays })}, {r.effectiveFrom ? `from ${dayYear(r.effectiveFrom)}` : tx("a.RotationsPanel.fromTheStart")} until {r.effectiveTo ? dayYear(r.effectiveTo) : 'now'}. Changed by {r.changedBy ?? 'unknown'}{r.note ? `: ${r.note}` : ''}.</li>)}
      </ul>
    </Card>
  );
};

/** What the pattern means for the people on it, worked out as it is edited: before anyone is put on it. */
const AnalysisCard: React.FC<{ pattern: RotationPattern; sequence: (string | null)[]; steps: RotationStep[] | null; crews: RotationCrew[] }> = ({ pattern, sequence, steps, crews }) => {
  const [data, setData] = useState<RotationAnalysis | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const key = useMemo(() => JSON.stringify([pattern.kind, pattern.anchorDate, steps ?? sequence, crews]), [pattern.kind, pattern.anchorDate, steps, sequence, crews]);
  useEffect(() => {
    let live = true; setLoading(true);
    const t = setTimeout(() => {
      api<RotationAnalysis>('/scheduling/rotations/analyse', { method: 'POST', body: { wfmGroupId: pattern.wfmGroupId, kind: pattern.kind, steps, cycleDays: sequence.length, sequence, crews, anchorDate: pattern.anchorDate } })
        .then((d) => { if (live) { setData(d); setError(''); } })
        .catch((e) => { if (live) { setData(null); setError(e.message); } })
        .finally(() => live && setLoading(false));
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  const mark = (l: string) => (l === 'OK' ? 'OK' : l === 'INFO' ? 'i' : '!');
  const tone = (l: string) => (l === 'OK' ? 'text-[#2A7553]' : l === 'INFO' ? 'text-[#525252]' : 'text-[#8F6200] font-medium');
  return (
    <Card title={tx("a.RotationsPanel.whatThisPatternMeans")} sub={tx("a.RotationsPanel.workedOutFromTheDays")}>
      {error && <Banner kind="err">{error}</Banner>}
      {loading && !data && <Busy text="Working it out…" />}
      {data && (
        <>
          {(() => {
            const checks = data.findings.filter((f) => f.level === 'WARN').length + (data.legal?.findings.length ?? 0) + (data.fairness?.notes.length ?? 0);
            return <p className={`text-[14px] font-semibold ${checks ? 'text-[#8F6200]' : 'text-[#2A7553]'}`}>{checks ? `${checks} thing${checks === 1 ? '' : 's'} worth a look before you use this pattern` : tx("a.RotationsPanel.looksFineNothingToCheck")}</p>;
          })()}
          <ul className="space-y-1 text-[13px]">
            {data.findings.map((f, i) => <li key={i} className={tone(f.level)}>{mark(f.level)} {f.text}</li>)}
          </ul>
          <details>
          <summary className="cursor-pointer text-[12px] underline text-[#525252] mb-2">{tx("a.RotationsPanel.seeTheHoursAndRest")}</summary>
          <div className="overflow-x-auto border border-[#E5E5E0] rounded-lg">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAFAF8] text-[#6B6B6B] border-b border-[#E5E5E0]">
                <tr><th className="p-2 text-start">{tx("a.RotationsPanel.crew2")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.hoursAWeekAverage")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.mostInAny7Days")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.longestRun")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.shortestRest")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.weekendDaysAWeek")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.weekendsFullyOff")}</th></tr>
              </thead>
              <tbody>
                {data.crews.map((c) => (
                  <tr key={c.name} className="border-b border-[#F0F0EC] last:border-0">
                    <td className="p-2 font-medium">{c.name}</td>
                    <td className="p-2 text-end tabular-nums">{c.averageWeeklyHours} h</td>
                    <td className="p-2 text-end tabular-nums">{tx("a.RotationsPanel.hDays", { maxHoursInAnyWeek: c.maxHoursInAnyWeek, maxDaysInAnyWeek: c.maxDaysInAnyWeek })}</td>
                    <td className="p-2 text-end tabular-nums">{c.neverOff ? tx("a.RotationsPanel.noDayOff") : `${c.longestRun} day${c.longestRun === 1 ? '' : 's'}`}</td>
                    <td className="p-2 text-end tabular-nums">{c.shortestRestHours === null ? 'n/a' : `${c.shortestRestHours} h`}</td>
                    <td className="p-2 text-end tabular-nums">{c.weekendDaysPerWeek}</td>
                    <td className="p-2 text-end tabular-nums">{Math.round(c.weekendsFullyOff * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </details>
          {data.legal && (
            <div className="space-y-1.5">
              <div className="text-[13px] font-semibold">{tx("a.RotationsPanel.labourLaw")}{data.legal.packName ? `: ${data.legal.packName}` : ''}</div>
              {!data.legal.applied ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.RotationsPanel.noLabourLawPackApplies")}</p>
                : data.legal.findings.length === 0 ? <p className="text-[12px] text-[#2A7553]">{tx("a.RotationsPanel.withinTheLimitsOfThis")}</p>
                : <ul className="space-y-1 text-[13px]">{data.legal.findings.map((f, i) => <li key={i} className={f.severity === 'BLOCK' ? 'text-[#BC3F3F] font-medium' : 'text-[#8F6200]'}>{f.severity === 'BLOCK' ? tx("a.RotationsPanel.overTheLegalLimit") : tx("a.RotationsPanel.worthChecking")}{f.label}{f.count > 1 && f.rule !== 'NIGHT_WORK' ? tx("a.RotationsPanel.times", { count: f.count }) : ''}{f.example ? tx("a.RotationsPanel.forExample", { example: f.example }) : ''}</li>)}</ul>}
            </div>
          )}
          {data.fairness && (
            <div className="space-y-1.5">
              <details>
              <summary className="cursor-pointer text-[12px] underline text-[#525252]">{tx("a.RotationsPanel.seeHowNightsWeekendsAnd")}</summary>
              <div className="overflow-x-auto border border-[#E5E5E0] rounded-lg mt-2">
                <table className="w-full text-[12px]">
                  <thead className="bg-[#FAFAF8] text-[#6B6B6B] border-b border-[#E5E5E0]"><tr><th className="p-2 text-start">{tx("a.RotationsPanel.crew2")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.shifts")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.nights")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.weekendDays")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.sundays")}</th><th className="p-2 text-end">{tx("a.RotationsPanel.holidaysWorked")}</th></tr></thead>
                  <tbody>{data.fairness.perCrew.map((c) => (
                    <tr key={c.crew} className="border-b border-[#F0F0EC] last:border-0"><td className="p-2 font-medium">{c.crew}</td><td className="p-2 text-end tabular-nums">{c.shiftsPerYear}</td><td className="p-2 text-end tabular-nums">{c.nightsPerYear}</td><td className="p-2 text-end tabular-nums">{c.weekendDaysPerYear}</td><td className="p-2 text-end tabular-nums">{c.sundaysPerYear}</td><td className="p-2 text-end tabular-nums">{c.holidaysWorkedPerYear ?? 'n/a'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              </details>
              {data.fairness.notes.map((n, i) => <p key={i} className="text-[12px] text-[#8F6200]">{n}</p>)}
            </div>
          )}
          {data.contractHours && <p className="text-[11px] text-[#6B6B6B]">{tx("a.RotationsPanel.comparedWithAHourWeek", { contractHours: data.contractHours })}</p>}
        </>
      )}
    </Card>
  );
};

/** The saved pattern, with the people in it now, against the staffing target: before generating a roster. */
const PreviewCard: React.FC<{ pattern: RotationPattern; dirty: boolean }> = ({ pattern, dirty }) => {
  const [days, setDays] = useState('14');
  const [source, setSource] = useState('FORECAST');
  const [data, setData] = useState<RotationPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); }, [pattern.id, pattern.version, pattern.memberCount]);
  const check = async () => {
    setBusy(true); setError('');
    try { setData(await api<RotationPreview>(`/scheduling/rotations/${pattern.id}/preview?days=${days}&coverageSource=${source}`)); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Card title={tx("a.RotationsPanel.doesItCoverTheDemand")} sub={tx("a.RotationsPanel.countsThePeopleInThe")}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tx("a.RotationsPanel.lookAt")}><Select value={days} onChange={(e) => setDays(e.target.value)}>{[7, 14, 21, 28].map((n) => <option key={n} value={n}>{tx("a.RotationsPanel.theNextDays", { n })}</option>)}</Select></Field>
        <Field label={tx("a.RotationsPanel.staffingTargetFrom")}><Select value={source} onChange={(e) => setSource(e.target.value)}><option value="FORECAST">{tx("a.RotationsPanel.thePublishedForecast")}</option><option value="MANUAL">{tx("a.RotationsPanel.coverageWindowsSetManually")}</option></Select></Field>
        <Btn variant="primary" disabled={busy || dirty || !pattern.memberCount} onClick={check}>{busy ? tx("a.RotationsPanel.checking") : tx("a.RotationsPanel.checkCoverage")}</Btn>
      </div>
      {dirty && <p className="text-[12px] text-[#8F6200]">{tx("a.RotationsPanel.saveTheChangesToThe2")}</p>}
      {!pattern.memberCount && <p className="text-[12px] text-[#6B6B6B]">{tx("a.RotationsPanel.addPeopleToACrew2")}</p>}
      {error && <Banner kind="err">{error}</Banner>}
      {data && data.available === false && <Banner kind="warn">{data.reason}</Banner>}
      {data && data.available === true && (
        <div className="space-y-3">
          <KpiRow>
            <Kpi label={tx("a.RotationsPanel.covered")} value={`${data.summary.coveragePercent}%`} tone={data.summary.coveragePercent >= 95 ? 'good' : data.summary.coveragePercent >= 85 ? 'warn' : 'bad'} sub={tx("a.RotationsPanel.hNeededHScheduled", { requiredHours: data.summary.requiredHours, scheduledHours: data.summary.scheduledHours })} />
            <Kpi label={tx("a.RotationsPanel.short")} value={`${data.summary.shortHours} h`} tone={data.summary.shortHours === 0 ? 'good' : 'bad'} sub={data.summary.worstShort ? `worst: ${dayYear(data.summary.worstShort.day)} ${data.summary.worstShort.time}, ${data.summary.worstShort.short} people short` : tx("a.RotationsPanel.nowhereShort")} />
            <Kpi label={tx("a.RotationsPanel.over")} value={`${data.summary.overHours} h`} sub={data.summary.requiredHours ? `${Math.round((data.summary.overHours / data.summary.requiredHours) * 100)}% above the need` : ''} />
            <Kpi label={tx("a.RotationsPanel.people2")} value={data.people} sub={tx("a.RotationsPanel.onShiftInTheseDays", { days: data.days })} />
          </KpiRow>
          {data.uncoveredDays.length > 0 && <Banner kind="warn">{tx("a.RotationsPanel.noStaffingTargetForOf", { length: data.uncoveredDays.length })}</Banner>}
          <Heatmap heat={data.heat} daily={data.daily} onPick={() => {}} />
        </div>
      )}
    </Card>
  );
};

type Assign = { crewName: string; effectiveFrom: string; effectiveTo: string; startCycleDay: string };
const blankAssign: Assign = { crewName: '', effectiveFrom: '', effectiveTo: '', startCycleDay: '' };

const MembersPanel: React.FC<{ pattern: RotationPattern; canWrite: boolean; templates: ShiftTemplate[] }> = ({ pattern, canWrite, templates }) => {
  const [tick, setTick] = useState(0);
  // people come a page at a time, searchable, so a group of thousands opens as fast as a small one; anyone already in a crew is always shown
  const [find, setFind] = useState(''); const [shown, setShown] = useState(100);
  const emps = useApi<Employee[]>(`/workforce/employees?groupId=${pattern.wfmGroupId}&status=ACTIVE&limit=${shown}${find.trim() ? `&q=${encodeURIComponent(find.trim())}` : ''}`);
  const current = useApi<RotationMember[]>(`/scheduling/rotations/${pattern.id}/members`, [pattern.id, tick]);
  const [assign, setAssign] = useState<Record<string, Assign>>({});
  useEffect(() => { setAssign(Object.fromEntries((current.data ?? []).map((m) => [m.employeeId, { crewName: m.crewName, effectiveFrom: m.effectiveFrom ?? '', effectiveTo: m.effectiveTo ?? '', startCycleDay: m.startCycleDay == null ? '' : String(m.startCycleDay) }]))); }, [current.data]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const weekly = pattern.kind === 'WEEKLY';
  const tplName = (id: string | null) => (id ? templates.find((t) => t.id === id)?.name ?? '?' : 'off');

  // where in the pattern a person can start: any day of a cycle, or the first day of any week of a weekly rotation
  const starts = useMemo(() => {
    if (weekly) {
      let w = 0;
      return (pattern.steps ?? []).flatMap((s) => Array.from({ length: s.weeks }, (_, k) => { w++; return { value: (w - 1) * 7, label: `Week ${w}: ${s.name}${s.weeks > 1 ? ` (${k + 1} of ${s.weeks})` : ''}` }; }));
    }
    return pattern.sequence.map((id, i) => ({ value: i, label: `Day ${i + 1}: ${tplName(id)}` }));
  }, [pattern.id, pattern.version, templates.length]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const members = Object.entries(assign).filter(([, a]) => a.crewName).map(([employeeId, a]) => ({ employeeId, crewName: a.crewName, effectiveFrom: a.effectiveFrom || null, effectiveTo: a.effectiveTo || null, startCycleDay: a.startCycleDay === '' ? null : Number(a.startCycleDay) }));
      const r = await api<{ resync: { added: number; removed: number } | null }>(`/scheduling/rotations/${pattern.id}/members`, { method: 'PUT', body: { members } });
      if (r.resync && (r.resync.added || r.resync.removed)) setNotice(tx("a.RotationsPanel.alreadyGeneratedShiftsUpdatedTo", { added: r.resync.added, removed: r.resync.removed }));
      setTick((t) => t + 1);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Card title={tx("a.RotationsPanel.crewMembers")} sub={`Who is in each crew, and optionally when. Leave the dates blank for someone who is simply always in the crew; set them for a mid-cycle join or leave. "Starts at" puts a person at a point in the ${weekly ? 'rotation' : 'cycle'} on the day they join, instead of following the crew.`}>
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {notice && <Banner kind="ok" onClose={() => setNotice('')}>{notice}</Banner>}
      <div className="mb-2 max-w-xs"><Input aria-label={tx("a.RotationsPanel.findAPerson")} placeholder={tx("a.RotationsPanel.findAPersonByName")} value={find} onChange={(e) => { setFind(e.target.value); setShown(100); }} /></div>
      {emps.data === null ? (emps.error ? <LoadFailed what="the people" error={emps.error} reload={emps.reload} /> : <Waiting what="the people" shape="table" reload={emps.reload} />) : !emps.data.length ? <Empty title={find.trim() ? tx("a.RotationsPanel.noOneMatchesThatSearch") : tx("a.RotationsPanel.noPeopleInThisWfm")} /> : (
        <div className="max-h-[420px] overflow-y-auto divide-y divide-[#F0F0EC] border border-[#E5E5E0] rounded-lg">
          {emps.data.map((e) => {
            const a = assign[e.id] ?? blankAssign;
            return (
              <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-1.5">
                <span className="text-[13px] min-w-[160px]">{e.name} <span className="text-[11px] text-[#6B6B6B] font-mono">{e.employeeNumber}</span></span>
                <div className="flex flex-wrap items-center gap-2">
                  <Select disabled={!canWrite} value={a.crewName} onChange={(ev) => setAssign((s) => ({ ...s, [e.id]: { ...a, crewName: ev.target.value } }))} className="!w-auto min-w-[160px]">
                    <option value="">{tx("a.RotationsPanel.notInThisPattern")}</option>{pattern.crews.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </Select>
                  {a.crewName && canWrite && <>
                    <Select title={tx("a.RotationsPanel.startsAtOptionalThePoint")} value={a.startCycleDay} onChange={(ev) => setAssign((s) => ({ ...s, [e.id]: { ...a, startCycleDay: ev.target.value } }))} className="!w-auto min-w-[180px]">
                      <option value="">{tx("a.RotationsPanel.startsWithTheCrew")}</option>{starts.map((s) => <option key={s.value} value={s.value}>{tx("a.RotationsPanel.startsAt", { label: s.label })}</option>)}
                    </Select>
                    <Input type="date" title={tx("a.RotationsPanel.joinsOnOptional")} disabled={!canWrite} value={a.effectiveFrom} onChange={(ev) => setAssign((s) => ({ ...s, [e.id]: { ...a, effectiveFrom: ev.target.value } }))} className="!w-auto" />
                    <span className="text-[11px] text-[#6B6B6B]">to</span>
                    <Input type="date" title={tx("a.RotationsPanel.leavesAfterOptional")} disabled={!canWrite} value={a.effectiveTo} onChange={(ev) => setAssign((s) => ({ ...s, [e.id]: { ...a, effectiveTo: ev.target.value } }))} className="!w-auto" />
                  </>}
                </div>
              </div>
            );
          })}
          {emps.data.length >= shown && <div className="px-3 py-2"><button type="button" className="text-[12px] underline" onClick={() => setShown(shown + 200)}>{tx("a.RotationsPanel.showMorePeople")}</button></div>}
        </div>
      )}
      {canWrite && <Btn variant="primary" disabled={busy} onClick={save}>{tx("a.RotationsPanel.saveCrewMembers")}</Btn>}
    </Card>
  );
};

/** Cover what the rotation leaves short from the forecast, using the people who are not in its crews. Makes a separate draft: the rotation roster itself is not changed. */
const FillCard: React.FC<{ pattern: RotationPattern; canGenerate: boolean; go: (sub: string) => void }> = ({ pattern, canGenerate, go }) => {
  const { can } = useForecast();
  const pay = useApi<{ start: number }>(`/scheduling/rotations/pay-week?groupId=${pattern.wfmGroupId}`);
  const emps = useApi<{ people: number }>(`/workforce/employees/summary?groupId=${pattern.wfmGroupId}&status=ACTIVE`);
  const crew = useApi<RotationMember[]>(`/scheduling/rotations/${pattern.id}/members`, [pattern.id, pattern.memberCount]);
  const payStart = pay.data?.start ?? 0;
  const [from, setFrom] = useState(() => onOrAfter(pattern.anchorDate > todayIso() ? pattern.anchorDate : todayIso(), 0));
  useEffect(() => { if (pay.data) setFrom((f) => onOrAfter(f, payStart)); }, [pay.data?.start]);
  const [weeks, setWeeks] = useState(2);
  const [source, setSource] = useState('FORECAST');
  const [limit, setLimit] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<ScheduleVersion | null>(null);
  const free = { length: Math.max(0, (emps.data?.people ?? 0) - (crew.data?.length ?? 0)) };   // active people in the group who are not in a crew
  const go2 = async () => {
    setBusy(true); setError(''); setMade(null);
    try {
      setMade(await api<ScheduleVersion>('/scheduling/versions', { method: 'POST', body: { groupId: pattern.wfmGroupId, from, weeks, timeLimitSec: limit, coverageSource: source, fillFromVersionId: pattern.versionId, name: `Fill the gaps in ${pattern.name}` } }));
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Card title={tx("a.RotationsPanel.fillTheGapsFromThe")} sub={tx("a.RotationsPanel.theRotationCoversTheBase")}>
      <p className="text-[12px] text-[#525252]">{emps.data ? tx("a.RotationsPanel.ofActivePeopleAreNot", { length: free.length, people: emps.data.people }) : ''}{emps.data && free.length === 0 ? tx("a.RotationsPanel.addPeopleToTheWfm") : ''}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tx("a.RotationsPanel.from")} hint={`Starts on a ${DOW_LONG[payStart]}, the pay week`}><Input type="date" value={from} onChange={(e) => setFrom(onOrAfter(e.target.value, payStart))} /></Field>
        <Field label={tx("a.RotationsPanel.for")}><Select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} week{n > 1 ? 's' : ''}</option>)}</Select></Field>
        <Field label={tx("a.RotationsPanel.staffingTargetFrom")}><Select value={source} onChange={(e) => setSource(e.target.value)}><option value="FORECAST">{tx("a.RotationsPanel.thePublishedForecast")}</option><option value="MANUAL">{tx("a.RotationsPanel.coverageWindowsSetManually")}</option></Select></Field>
        <Field label={tx("a.RotationsPanel.solverTime")}><Select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[10, 30, 60, 120].map((n) => <option key={n} value={n}>{tx("a.RotationsPanel.upToSeconds", { n })}</option>)}</Select></Field>
        {(canGenerate && can('schedule:generate')) && <Btn variant="primary" disabled={busy || !free.length} onClick={go2}>{busy ? tx("a.RotationsPanel.solving") : tx("a.RotationsPanel.generateTheFill")}</Btn>}
      </div>
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {made && (
        <Banner kind="ok">{tx("a.RotationsPanel.createdShift", { name: made.name, shifts: made.stats.shifts })}{made.stats.shifts === 1 ? '' : 's'} for {made.stats.people} {made.stats.people === 1 ? 'person' : 'people'}{tx("a.RotationsPanel.andTogetherWithTheRotation")}{' '}{made.stats.coverage.percent >= 99.95 ? 'fully' : `${made.stats.coverage.percent.toFixed(1)}%`} covered.
          {' '}<button className="underline" onClick={() => go('schedule-timeline')}>{tx("a.RotationsPanel.openItInScheduleTimeline")}</button>{' '}{tx("a.RotationsPanel.toSeeTheCombinedCoverage")}</Banner>
      )}
    </Card>
  );
};
