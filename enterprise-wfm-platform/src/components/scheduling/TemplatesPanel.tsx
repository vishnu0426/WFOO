/**
 * Scheduling › Shift Templates. A template is a pattern of shift, not one shift: a start window (for example 06:00 to 10:00
 * every 30 minutes), a length, a meal and breaks. The generator chooses the best start for each person.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, DOW, EmploymentType, ShiftTemplate, TYPE_LABEL } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Empty, Field, Input, Pill, Select, Table } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Rule = { fromHours: number; mealMinutes: number; breakCount: number; breakMinutes: number };
type Win = { earliest: string; latest: string };
type Form = { color: string | null; minDurationHours: number | null; lengthStepMinutes: number; mealPaid: boolean; splitShift: boolean; lengthRules: Rule[]; dayWindows: Record<string, Win>; groupIds: string[]; employmentTypes: string[]; skillIds: string[]; effectiveFrom: string; effectiveTo: string; id: string | null; name: string; description: string; workDays: number[]; mode: 'FIXED' | 'FLEXIBLE'; earliestStart: string; latestStart: string; endTime: string; startStepMinutes: number; durationHours: number; mealMinutes: number; breakCount: number; breakMinutes: number; flexMinutes: number; status: 'ACTIVE' | 'INACTIVE'; mealAnchorMinutes: number | null; breakAnchorMinutes: (number | null)[] };
const blank = (): Form => ({ color: null, minDurationHours: null, lengthStepMinutes: 60, mealPaid: false, splitShift: false, lengthRules: [], dayWindows: {}, groupIds: [], employmentTypes: [], skillIds: [], effectiveFrom: '', effectiveTo: '', id: null, name: '', description: '', workDays: [0, 1, 2, 3, 4, 5, 6], mode: 'FLEXIBLE', earliestStart: '08:00', latestStart: '10:00', endTime: '16:30', startStepMinutes: 30, durationHours: 8.5, mealMinutes: 30, breakCount: 2, breakMinutes: 15, flexMinutes: 30, status: 'ACTIVE', mealAnchorMinutes: null, breakAnchorMinutes: [null, null] });
const resizeBreaks = (arr: (number | null)[], n: number): (number | null)[] => (arr.length === n ? arr : arr.length < n ? [...arr, ...new Array(n - arr.length).fill(null)] : arr.slice(0, n));

const timeToMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const minToTime = (m: number) => { m = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const durationFromTimes = (start: string, end: string) => { let diff = timeToMin(end) - timeToMin(start); if (diff <= 0) diff += 1440; return Math.round((diff / 60) * 4) / 4; };

export const TemplatesPanel: React.FC = () => {
  const { can, setNotice, groups } = useForecast();
  const skills = useApi<{ id: string; name: string; status: string }[]>('/workforce/skills', []);
  const [tick, setTick] = useState(0);
  const list = useApi<ShiftTemplate[]>('/scheduling/templates', [tick]);
  const [f, setF] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const w = can('workforce:write');

  const save = async () => {
    if (!f) return; setError('');
    const { id, mode, endTime, ...rest } = f;
    const body = { ...rest, effectiveFrom: rest.effectiveFrom || null, effectiveTo: rest.effectiveTo || null, dayWindows: Object.keys(rest.dayWindows).length ? rest.dayWindows : null, lengthRules: rest.lengthRules.length ? rest.lengthRules : null,
      groupIds: rest.groupIds.length ? rest.groupIds : null, employmentTypes: rest.employmentTypes.length ? rest.employmentTypes : null, skillIds: rest.skillIds.length ? rest.skillIds : null };
    try { if (id) await api(`/scheduling/templates/${id}`, { method: 'PUT', body }); else await api('/scheduling/templates', { method: 'POST', body }); setF(null); setTick((t) => t + 1); }
    catch (e: any) { setError(e.message); }
  };
  const del = async (t: ShiftTemplate) => { if (!confirm(`Delete “${t.name}”?`)) return; try { await api(`/scheduling/templates/${t.id}`, { method: 'DELETE' }); setTick((x) => x + 1); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } };
  const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => s && { ...s, [k]: Number(e.target.value) });

  return (
    <Card title={tx("a.TemplatesPanel.shiftTemplates")} sub={tx("a.TemplatesPanel.theGeneratorPicksTheBest")}
      actions={w && <Btn variant="primary" onClick={() => { setError(''); setF(blank()); }}><Plus className="w-3.5 h-3.5" />{tx("a.TemplatesPanel.addTemplate")}</Btn>}>
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-4 space-y-4">
          <div>
            <div className="text-[12px] font-semibold mb-1.5">{tx("a.TemplatesPanel.shiftStart")}</div>
            <div className="flex gap-1.5 text-[13px]">
              <button type="button" className={`px-3 py-1 rounded-md border ${f.mode === 'FIXED' ? 'bg-[#1A1A1A] text-white border-[#1A1A1A]' : 'border-[#E5E5E0]'}`}
                onClick={() => setF({ ...f, mode: 'FIXED', latestStart: f.earliestStart, endTime: minToTime(timeToMin(f.earliestStart) + f.durationHours * 60) })}>{tx("a.TemplatesPanel.fixed")}</button>
              <button type="button" className={`px-3 py-1 rounded-md border ${f.mode === 'FLEXIBLE' ? 'bg-[#1A1A1A] text-white border-[#1A1A1A]' : 'border-[#E5E5E0]'}`}
                onClick={() => setF({ ...f, mode: 'FLEXIBLE' })}>{tx("a.TemplatesPanel.flexibleAStartWindow")}</button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="md:col-span-2"><Field label={tx("a.TemplatesPanel.name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tx("a.TemplatesPanel.eGDayShift")} /></Field></div>
            {f.mode === 'FIXED' ? (
              <>
                <Field label={tx("a.TemplatesPanel.startTime")}><Input type="time" step={900} value={f.earliestStart} onChange={(e) => { const v = e.target.value; setF({ ...f, earliestStart: v, latestStart: v, durationHours: durationFromTimes(v, f.endTime) }); }} /></Field>
                <Field label={tx("a.TemplatesPanel.endTime")}><Input type="time" step={900} value={f.endTime} onChange={(e) => { const v = e.target.value; setF({ ...f, endTime: v, durationHours: durationFromTimes(f.earliestStart, v) }); }} /></Field>
                <Field label={tx("a.TemplatesPanel.lengthInclMealHours")}><Input type="number" value={f.durationHours} disabled /></Field>
              </>
            ) : (
              <>
                <Field label={tx("a.TemplatesPanel.earliestStart")}><Input type="time" step={900} value={f.earliestStart} onChange={(e) => setF({ ...f, earliestStart: e.target.value })} /></Field>
                <Field label={tx("a.TemplatesPanel.latestStart")}><Input type="time" step={900} value={f.latestStart} onChange={(e) => setF({ ...f, latestStart: e.target.value })} /></Field>
                <Field label={tx("a.TemplatesPanel.startEvery")} hint={tx("a.TemplatesPanel.spacingOfPossibleStartTimes")}><Select value={f.startStepMinutes} onChange={(e) => setF({ ...f, startStepMinutes: Number(e.target.value) })}>{[15, 30, 60, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select></Field>
                <Field label={tx("a.TemplatesPanel.lengthInclMealHours")}><Input type="number" min={1} max={14} step={0.25} value={f.durationHours} onChange={num('durationHours')} /></Field>
              </>
            )}
            <Field label={f.splitShift ? tx("a.TemplatesPanel.unpaidGapBetweenTheTwo") : tx("a.TemplatesPanel.unpaidMealMinutes")}><Input type="number" min={0} max={f.splitShift ? 360 : 120} step={15} value={f.mealMinutes} onChange={(e) => setF({ ...f, mealMinutes: Number(e.target.value), mealAnchorMinutes: null })} /></Field>
            <Field label={tx("a.TemplatesPanel.paidBreaks")}><Input type="number" min={0} max={4} value={f.breakCount} onChange={(e) => { const n = Number(e.target.value); setF({ ...f, breakCount: n, breakAnchorMinutes: resizeBreaks(f.breakAnchorMinutes, n) }); }} /></Field>
            <Field label={tx("a.TemplatesPanel.breakLengthMinutes")}><Input type="number" min={15} max={60} step={15} value={f.breakMinutes} onChange={(e) => setF({ ...f, breakMinutes: Number(e.target.value), breakAnchorMinutes: f.breakAnchorMinutes.map(() => null) })} /></Field>
            <Field label={tx("a.TemplatesPanel.breakMealPlacementWindowMin")} hint={tx("a.TemplatesPanel.howFarTheGeneratorCan")}><Input type="number" min={0} max={120} step={15} value={f.flexMinutes} onChange={num('flexMinutes')} /></Field>
            <div className="md:col-span-2"><Field label={tx("a.TemplatesPanel.colourOnTheTimeline")} hint={tx("a.TemplatesPanel.onlyChangesHowItsShifts")}><ColourPick value={f.color} onChange={(c) => setF({ ...f, color: c })} /></Field></div>
            <Field label={tx("a.TemplatesPanel.status")}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Form['status'] })}><option value="ACTIVE">{tx("a.TemplatesPanel.active")}</option><option value="INACTIVE">{tx("a.TemplatesPanel.inactive")}</option></Select></Field>
          </div>
          <ActivityTimeline durationHours={f.durationHours} mealMinutes={f.mealMinutes} breakCount={f.breakCount} breakMinutes={f.breakMinutes}
            mealAnchor={f.mealAnchorMinutes} breakAnchors={f.breakAnchorMinutes}
            onMealAnchor={(m) => setF((s) => s && { ...s, mealAnchorMinutes: m })}
            onBreakAnchor={(i, m) => setF((s) => s && { ...s, breakAnchorMinutes: s.breakAnchorMinutes.map((x, j) => (j === i ? m : x)) })} />
          <Flexible f={f} setF={setF as React.Dispatch<React.SetStateAction<Form>>} groups={groups} skills={(skills.data ?? []).filter((s) => s.status === 'ACTIVE')} />
          <div>
            <div className="text-[12px] font-semibold mb-1.5">{tx("a.TemplatesPanel.daysItCanBeUsed")}</div>
            <div className="flex flex-wrap gap-3 text-[13px]">{DOW.map((d, n) => <label key={d} className="flex items-center gap-1.5"><input type="checkbox" checked={f.workDays.includes(n)} onChange={(e) => setF({ ...f, workDays: e.target.checked ? [...f.workDays, n].sort() : f.workDays.filter((x) => x !== n) })} />{d}</label>)}</div>
          </div>
          {error && <Banner kind="err">{error}</Banner>}
          <div className="flex gap-2"><Btn variant="primary" disabled={!f.name.trim() || f.workDays.length === 0} onClick={save}>{tx("a.TemplatesPanel.saveTemplate")}</Btn><Btn onClick={() => setF(null)}>{tx("a.TemplatesPanel.cancel")}</Btn></div>
        </div>
      )}
      {list.data === null ? (list.error ? <LoadFailed what="shift templates" error={list.error} reload={list.reload} /> : <Waiting what="shift templates" shape="table" reload={list.reload} />) : list.data.length === 0 && !f ? <Empty title={tx("a.TemplatesPanel.noShiftTemplatesYet")}>{tx("a.TemplatesPanel.addAFewForExample")}</Empty> : (
        <Table head={['Template', 'Start window', 'Length', 'Paid', 'Meal / breaks', 'Days', 'Status', '']}>
          {list.data?.map((t) => (
            <tr key={t.id}>
              <td className="p-3 font-semibold"><span className="inline-block w-3 h-3 rounded-sm me-2 align-middle border border-[#D6D6D0]" style={{ backgroundColor: t.color ?? 'transparent' }} title={t.color ? tx("a.TemplatesPanel.timelineColour", { color: t.color }) : tx("a.TemplatesPanel.noColourSetShownIn")} />{t.name}</td>
              <td className="p-3 font-mono text-[12px]"><span className="text-[#6B6B6B]">starts </span>{t.earliestStart === t.latestStart ? t.earliestStart : `${t.earliestStart}–${t.latestStart}`} <span className="text-[#6B6B6B]">{t.earliestStart === t.latestStart ? '' : tx("a.TemplatesPanel.everyM", { startStepMinutes: t.startStepMinutes })}</span></td>
              <td className="p-3">{t.minDurationHours ? tx("a.TemplatesPanel.h", { minDurationHours: t.minDurationHours, durationHours: t.durationHours }) : `${t.durationHours}h`}</td><td className="p-3">{t.minDurationHours && t.paidHoursMin != null ? tx("a.TemplatesPanel.h2", { paidHoursMin: t.paidHoursMin, paidHours: t.paidHours }) : `${t.paidHours}h`}</td>
              <td className="p-3 text-[12px]">{t.lengthRules?.length ? tx("a.TemplatesPanel.rulesByLength", { length: t.lengthRules.length }) : `${t.mealMinutes ? `${t.mealMinutes}m meal` : 'no meal'} · ${t.breakCount}×${t.breakMinutes}m`}{t.mealPaid ? tx("a.TemplatesPanel.paidMeal") : ''}</td>
              <td className="p-3 text-[12px]">{t.workDays.length === 7 ? tx("a.TemplatesPanel.everyDay") : t.workDays.map((d) => DOW[d]).join(' ')}{t.dayWindows && Object.keys(t.dayWindows).length ? <span className="text-[#6B6B6B]">{' '}{tx("a.TemplatesPanel.ownTimesOn")}{' '}{Object.keys(t.dayWindows).length}</span> : null}{t.groupIds || t.employmentTypes || t.skillIds ? <span className="text-[#6B6B6B]">{' '}{tx("a.TemplatesPanel.limited")}</span> : null}{t.effectiveFrom || t.effectiveTo ? <span className="text-[#6B6B6B]"> · {t.effectiveFrom ?? '…'} to {t.effectiveTo ?? '…'}</span> : null}</td>
              <td className="p-3"><Pill tone={t.status === 'ACTIVE' ? 'good' : 'neutral'}>{t.status === 'ACTIVE' ? tx("a.TemplatesPanel.active") : tx("a.TemplatesPanel.inactive")}</Pill></td>
              <td className="p-3 text-end whitespace-nowrap">{w && <><button className="text-[12px] underline me-3" onClick={() => { setError(''); setF({ ...formExtras(t), id: t.id, name: t.name, description: t.description, workDays: t.workDays, mode: t.earliestStart === t.latestStart ? 'FIXED' : 'FLEXIBLE', earliestStart: t.earliestStart, latestStart: t.latestStart, endTime: minToTime(timeToMin(t.earliestStart) + t.durationHours * 60), startStepMinutes: t.startStepMinutes, durationHours: t.durationHours, mealMinutes: t.mealMinutes, breakCount: t.breakCount, breakMinutes: t.breakMinutes, flexMinutes: t.flexMinutes, status: t.status, mealAnchorMinutes: t.mealAnchorMinutes, breakAnchorMinutes: resizeBreaks(t.breakAnchorMinutes ?? [], t.breakCount) }); }}>{tx("a.TemplatesPanel.edit")}</button><button className="text-[12px] underline me-3" onClick={() => { setError(''); setF({ ...formOf(t), id: null, name: `${t.name} copy`, color: null }); }}>{tx("a.TemplatesPanel.copy")}</button><button aria-label={tx("a.TemplatesPanel.deleteTemplate")} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => del(t)}><Trash2 className="w-4 h-4 inline" /></button></>}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
};

/** Colours picked to be told apart from each other and from the timeline's own "by hand" and "breaks a rule" colours; dark enough for a white label. */
export const TEMPLATE_PALETTE = ['#7B6CA6', '#3F7CAC', '#2F8F83', '#5B9A4B', '#7A8B3A', '#B8860B', '#D2793C', '#A64D9A', '#8C6D4F', '#5C6BC0'];
const ColourPick: React.FC<{ value: string | null; onChange: (c: string | null) => void }> = ({ value, onChange }) => (
  <div className="flex flex-wrap items-center gap-1.5 min-h-9">
    <button type="button" onClick={() => onChange(null)} aria-pressed={value === null} className={`h-7 px-2 rounded-md border text-[12px] ${value === null ? 'border-brand font-semibold' : 'border-[#E5E5E0] text-[#6B6B6B]'}`}>{tx("a.TemplatesPanel.standard")}</button>
    {TEMPLATE_PALETTE.map((c) => <button key={c} type="button" aria-label={tx("a.TemplatesPanel.colour", { c })} aria-pressed={value?.toUpperCase() === c} onClick={() => onChange(c)} className={`w-7 h-7 rounded-md border-2 ${value?.toUpperCase() === c ? 'border-brand' : 'border-transparent'}`} style={{ backgroundColor: c }} />)}
    <input type="color" aria-label={tx("a.TemplatesPanel.pickAnotherColour")} value={value ?? '#7B6CA6'} onChange={(e) => onChange(e.target.value.toUpperCase())} className="w-7 h-7 p-0 border border-[#E5E5E0] rounded-md bg-white cursor-pointer" />
  </div>
);

const minToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Drag Meal or a Break onto the bar to anchor its start time; the generator (placeActivities in scheduleRoutes.ts)
 * still nudges it within the flex window above to smooth coverage, it just starts from here instead of the middle
 * of the shift. Unplaced stays fully automatic -- same native-DnD pattern as the shift timeline's drag-to-retime. */
const ActivityTimeline: React.FC<{
  durationHours: number; mealMinutes: number; breakCount: number; breakMinutes: number;
  mealAnchor: number | null; breakAnchors: (number | null)[];
  onMealAnchor: (m: number | null) => void; onBreakAnchor: (i: number, m: number | null) => void;
}> = ({ durationHours, mealMinutes, breakCount, breakMinutes, mealAnchor, breakAnchors, onMealAnchor, onBreakAnchor }) => {
  const total = Math.round(durationHours * 60);
  const [dragId, setDragId] = useState<string | null>(null);
  const pct = (m: number) => `${Math.min(100, Math.max(0, (m / total) * 100))}%`;

  const items = [
    ...(mealMinutes > 0 ? [{ id: 'meal', label: tx("a.TemplatesPanel.meal"), start: mealAnchor, dur: mealMinutes, color: '#F2C46D' }] : []),
    ...Array.from({ length: breakCount }, (_, i) => ({ id: `break:${i}`, label: `Break ${i + 1}`, start: breakAnchors[i] ?? null, dur: breakMinutes, color: '#BBD0E6' })),
  ];
  if (!items.length) return null;
  const clear = (id: string) => (id === 'meal' ? onMealAnchor(null) : onBreakAnchor(Number(id.split(':')[1]), null));
  const place = (id: string, m: number) => (id === 'meal' ? onMealAnchor(m) : onBreakAnchor(Number(id.split(':')[1]), m));

  const drop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const id = dragId; setDragId(null);
    const item = items.find((x) => x.id === id);
    if (!item) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    const raw = (relX / rect.width) * total - item.dur / 2;
    const snapped = Math.round(raw / 15) * 15;
    place(id, Math.min(Math.max(snapped, 0), Math.max(0, total - item.dur)));
  };

  return (
    <div className="space-y-2">
      <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.whereMealsAndBreaksSit")}</div>
      <p className="text-[11px] text-[#6B6B6B]">{tx("a.TemplatesPanel.dragOntoTheBarTo")}</p>
      {items.some((x) => x.start == null) && (
        <div className="flex flex-wrap gap-1.5">
          {items.filter((x) => x.start == null).map((x) => (
            <span key={x.id} draggable onDragStart={() => setDragId(x.id)}
              className="text-[11px] font-medium px-2 py-1 rounded border border-dashed border-[#D6D6D0] bg-white cursor-grab active:cursor-grabbing">
              {x.label} <span className="text-[#6B6B6B]">{tx("a.TemplatesPanel.autoM", { dur: x.dur })}</span>
            </span>
          ))}
        </div>
      )}
      <div onDragOver={(e) => e.preventDefault()} onDrop={drop} className="relative h-11 border border-[#E5E5E0] rounded-lg bg-[#FAFAF8]">
        {Array.from({ length: Math.floor(total / 60) + 1 }, (_, h) => (
          <span key={h} className="absolute top-0.5 text-[9px] text-[#6B6B6B] font-mono -translate-x-1/2" style={{ left: pct(h * 60) }}>{h}h</span>
        ))}
        {items.filter((x) => x.start != null).map((x) => (
          <div key={x.id} draggable onDragStart={() => setDragId(x.id)} title={`${x.label}: ${minToHHMM(x.start!)}, drag to move`}
            className="absolute top-4 h-6 rounded-sm flex items-center justify-center text-[11px] font-semibold text-[#171717] cursor-grab active:cursor-grabbing group"
            style={{ left: pct(x.start!), width: pct(x.dur), backgroundColor: x.color }}>
            <span className="truncate px-1 pointer-events-none">{x.label}</span>
            <button type="button" aria-label={tx("a.TemplatesPanel.clearPlacement", { label: x.label })} onClick={(e) => { e.stopPropagation(); clear(x.id); }}
              className="absolute -top-1.5 -end-1.5 hidden group-hover:flex items-center justify-center w-3.5 h-3.5 rounded-full bg-brand text-white text-[9px] leading-none">×</button>
          </div>
        ))}
      </div>
    </div>
  );
};

/** The new template fields, from a template the API returned. */
const formExtras = (t: ShiftTemplate) => ({
  color: t.color ?? null, minDurationHours: t.minDurationHours ?? null, lengthStepMinutes: t.lengthStepMinutes ?? 60, mealPaid: !!t.mealPaid, splitShift: !!t.splitShift, lengthRules: t.lengthRules ?? [], dayWindows: t.dayWindows ?? {},
  groupIds: t.groupIds ?? [], employmentTypes: t.employmentTypes ?? [], skillIds: t.skillIds ?? [], effectiveFrom: t.effectiveFrom ?? '', effectiveTo: t.effectiveTo ?? '',
});
const formOf = (t: ShiftTemplate): Form => ({ ...formExtras(t), id: t.id, name: t.name, description: t.description, workDays: t.workDays, mode: t.earliestStart === t.latestStart ? 'FIXED' : 'FLEXIBLE', earliestStart: t.earliestStart, latestStart: t.latestStart, endTime: minToTime(timeToMin(t.earliestStart) + t.durationHours * 60), startStepMinutes: t.startStepMinutes, durationHours: t.durationHours, mealMinutes: t.mealMinutes, breakCount: t.breakCount, breakMinutes: t.breakMinutes, flexMinutes: t.flexMinutes, status: t.status, mealAnchorMinutes: t.mealAnchorMinutes, breakAnchorMinutes: resizeBreaks(t.breakAnchorMinutes ?? [], t.breakCount) });

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Variable length, meal and breaks by length, a different start window on some days, who it is for and when. Left alone, a template is the fixed shape it always was. */
const Flexible: React.FC<{ f: Form; setF: React.Dispatch<React.SetStateAction<Form>>; groups: { id: string; name: string }[]; skills: { id: string; name: string }[] }> = ({ f, setF, groups, skills }) => {
  const [open, setOpen] = useState(false);
  const used = f.minDurationHours != null || f.lengthRules.length > 0 || Object.keys(f.dayWindows).length > 0 || f.groupIds.length > 0 || f.employmentTypes.length > 0 || f.skillIds.length > 0 || !!f.effectiveFrom || !!f.effectiveTo || f.mealPaid || f.splitShift;
  const setRule = (i: number, patch: Partial<Rule>) => setF((s) => ({ ...s, lengthRules: s.lengthRules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const setWin = (d: number, patch: Partial<Win> | null) => setF((s) => {
    const next = { ...s.dayWindows };
    if (patch === null) delete next[String(d)]; else next[String(d)] = { earliest: s.dayWindows[String(d)]?.earliest ?? s.earliestStart, latest: s.dayWindows[String(d)]?.latest ?? s.latestStart, ...patch };
    return { ...s, dayWindows: next };
  });
  return (
    <div className="border border-[#E5E5E0] rounded-lg">
      <button type="button" className="w-full flex items-center justify-between px-3 py-2 text-[12px] font-semibold" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{tx("a.TemplatesPanel.moreOptionsShiftLengthsMeals")}{used && <span className="ms-2 font-normal text-[#6B6B6B]">{tx("a.TemplatesPanel.inUse")}</span>}</span><span>{open ? '–' : '+'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-5">
          <div className="space-y-2">
            <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.shiftLength")}</div>
            <p className="text-[11px] text-[#6B6B6B]">{tx("a.TemplatesPanel.setAShortestLengthAnd")}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Field label={tx("a.TemplatesPanel.shortestShiftHours")} hint={tx("a.TemplatesPanel.emptyFixedLength")}><Input type="number" min={1} max={14} step={0.25} value={f.minDurationHours ?? ''} onChange={(e) => setF({ ...f, minDurationHours: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
              <Field label={tx("a.TemplatesPanel.lengthsInStepsOf")}><Select value={f.lengthStepMinutes} onChange={(e) => setF({ ...f, lengthStepMinutes: Number(e.target.value) })}>{[30, 60, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select></Field>
              <Field label={tx("a.TemplatesPanel.meal")}><label className="flex items-center gap-2 text-[13px] h-9"><input type="checkbox" checked={f.mealPaid} disabled={f.splitShift} onChange={(e) => setF({ ...f, mealPaid: e.target.checked })} />{tx("a.TemplatesPanel.theMealIsPaid")}</label></Field>
              <Field label={tx("a.TemplatesPanel.splitShift")} hint={tx("a.TemplatesPanel.twoPartsOfTheDay")}><label className="flex items-center gap-2 text-[13px] h-9"><input type="checkbox" checked={f.splitShift} onChange={(e) => setF({ ...f, splitShift: e.target.checked, mealPaid: e.target.checked ? false : f.mealPaid, minDurationHours: e.target.checked ? null : f.minDurationHours, lengthRules: e.target.checked ? [] : f.lengthRules })} />{tx("a.TemplatesPanel.thisIsASplitShift")}</label></Field>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.mealAndBreaksByShift")}</div>
            <p className="text-[11px] text-[#6B6B6B]">{tx("a.TemplatesPanel.forExampleNoMealUnder")}</p>
            {f.lengthRules.map((r, i) => (
              <div key={i} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
                <Field label={tx("a.TemplatesPanel.fromHours")}><Input type="number" min={0} max={14} step={0.25} value={r.fromHours} onChange={(e) => setRule(i, { fromHours: Number(e.target.value) })} /></Field>
                <Field label={tx("a.TemplatesPanel.mealMinutes")}><Input type="number" min={0} max={120} step={15} value={r.mealMinutes} onChange={(e) => setRule(i, { mealMinutes: Number(e.target.value) })} /></Field>
                <Field label={tx("a.TemplatesPanel.breaks")}><Input type="number" min={0} max={4} value={r.breakCount} onChange={(e) => setRule(i, { breakCount: Number(e.target.value) })} /></Field>
                <Field label={tx("a.TemplatesPanel.breakLengthMinutes")}><Input type="number" min={15} max={60} step={15} value={r.breakMinutes} onChange={(e) => setRule(i, { breakMinutes: Number(e.target.value) })} /></Field>
                <div><button type="button" className="text-[12px] underline text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setF({ ...f, lengthRules: f.lengthRules.filter((_, j) => j !== i) })}>{tx("a.TemplatesPanel.remove")}</button></div>
              </div>
            ))}
            <Btn onClick={() => setF({ ...f, lengthRules: [...f.lengthRules, { fromHours: f.lengthRules.length ? Math.min(14, f.lengthRules[f.lengthRules.length - 1].fromHours + 2) : 4, mealMinutes: 0, breakCount: 1, breakMinutes: 15 }] })}><Plus className="w-3.5 h-3.5" />{tx("a.TemplatesPanel.addARule")}</Btn>
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.differentStartTimesOnSome")}</div>
            <p className="text-[11px] text-[#6B6B6B]">{tx("a.TemplatesPanel.tickADayToGive")}</p>
            <div className="space-y-1.5">
              {DOW.map((d, n) => {
                const w = f.dayWindows[String(n)];
                return (
                  <div key={d} className="flex flex-wrap items-center gap-3 text-[13px]">
                    <label className="flex items-center gap-1.5 w-16"><input type="checkbox" checked={!!w} onChange={(e) => setWin(n, e.target.checked ? {} : null)} />{d}</label>
                    {w && <><Input type="time" step={900} value={w.earliest} onChange={(e) => setWin(n, { earliest: e.target.value })} aria-label={tx("a.TemplatesPanel.earliestStart2", { d })} /><span className="text-[#6B6B6B]">to</span><Input type="time" step={900} value={w.latest} onChange={(e) => setWin(n, { latest: e.target.value })} aria-label={tx("a.TemplatesPanel.latestStart2", { d })} /></>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.whoItIsOfferedTo")}</div>
            <p className="text-[11px] text-[#6B6B6B]">{tx("a.TemplatesPanel.leaveEverythingUntickedToOffer")}</p>
            <div>
              <div className="text-[11px] text-[#6B6B6B] mb-1">{tx("a.TemplatesPanel.contractTypes")}</div>
              <div className="flex flex-wrap gap-3 text-[13px]">{(Object.keys(TYPE_LABEL) as EmploymentType[]).map((t) => <label key={t} className="flex items-center gap-1.5"><input type="checkbox" checked={f.employmentTypes.includes(t)} onChange={() => setF({ ...f, employmentTypes: toggle(f.employmentTypes, t) })} />{TYPE_LABEL[t]}</label>)}</div>
            </div>
            {groups.length > 0 && <div>
              <div className="text-[11px] text-[#6B6B6B] mb-1">{tx("a.TemplatesPanel.wfmGroups")}</div>
              <div className="flex flex-wrap gap-3 text-[13px]">{groups.map((g) => <label key={g.id} className="flex items-center gap-1.5"><input type="checkbox" checked={f.groupIds.includes(g.id)} onChange={() => setF({ ...f, groupIds: toggle(f.groupIds, g.id) })} />{g.name}</label>)}</div>
            </div>}
            {skills.length > 0 && <div>
              <div className="text-[11px] text-[#6B6B6B] mb-1">{tx("a.TemplatesPanel.skills")}</div>
              <div className="flex flex-wrap gap-3 text-[13px]">{skills.map((k) => <label key={k.id} className="flex items-center gap-1.5"><input type="checkbox" checked={f.skillIds.includes(k.id)} onChange={() => setF({ ...f, skillIds: toggle(f.skillIds, k.id) })} />{k.name}</label>)}</div>
            </div>}
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-semibold">{tx("a.TemplatesPanel.datesItIsInForce")}</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Field label={tx("a.TemplatesPanel.from")} hint={tx("a.TemplatesPanel.emptyAlreadyInForce")}><Input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
              <Field label={tx("a.TemplatesPanel.until")} hint={tx("a.TemplatesPanel.emptyNoEndDate")}><Input type="date" value={f.effectiveTo} onChange={(e) => setF({ ...f, effectiveTo: e.target.value })} /></Field>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
