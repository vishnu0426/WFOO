/**
 * Schedule Timeline for one day. A staffing heatmap sits above the people rows on the same time axis, so every 15 minutes
 * lines up vertically. Shifts and their meal, break, training and coaching blocks carry visible labels; hover explains
 * anything. Activity blocks can be dragged to move and dragged at their right edge to resize, in 15-minute steps, and each
 * change asks for a reason before it is saved.
 */
import { barLabelAt } from './barLabel';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fitPx, gapWindows, labelEvery, layoutRows, naturalCompare, nowRowIndex, windowOf } from '../../services/scheduleIssues';
import { Activity, Employee, ScheduleShift, SchedulingPolicy, slotHHMM } from '../../services/api';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Input } from '../forecasting/ui';

import { t as tr, tx } from '../../i18n';
export type Act = { type: 'MEAL' | 'BREAK' | 'TRAINING' | 'COACHING'; startSlot: number; slots: number };
// used only until a real activity for that category exists (Configuration › Activity Definitions); once one does,
// its own colour and name take over, same as on the RTA Timelines card -- the two screens read the same source
const ACT_FALLBACK: Record<Act['type'], { label: string; bg: string }> = {
  MEAL: { label: 'Meal', bg: '#E7C27D' },
  BREAK: { label: 'Break', bg: '#A9C4DE' },
  TRAINING: { label: 'Training', bg: '#B8A9D6' },
  COACHING: { label: 'Coaching', bg: '#9ACFC4' },
};
/** Picks readable text colour for a background, since an activity only has the one colour to configure. */
const textFor = (bg: string) => {
  const h = bg.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 >= 150 ? '#171717' : '#FFFFFF';
};
/** Darkens a colour just enough that white text on it can be read (a contrast of 4.5 to 1), keeping its hue: the colours people pick for shifts are not always dark enough for the white label. */
const lum = (h: string) => { const c = [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const withWhiteText = (hex: string): string => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  let c = hex;
  for (let k = 0; k < 12 && 1.05 / (lum(c) + 0.05) < 4.5; k++) c = '#' + [0, 2, 4].map((i) => Math.max(0, Math.round(parseInt(c.slice(1 + i, 3 + i), 16) * 0.92)).toString(16).padStart(2, '0')).join('');
  return c;
};
/** pixels per 15 minutes at each zoom level */
const PX: Record<string, number> = { '15': 30, '30': 20, '60': 12, '120': 7 };
/** how often a time label is drawn, in 15-minute slots */
const LABEL_EVERY: Record<string, number> = { '15': 4, '30': 4, '60': 8, '120': 16 };
const ROW_COMFORTABLE = 52;
const ROW_COMPACT = 38;
const BAR_H = 28;
const LEFT = 224;

const hm = (slot: number) => slotHHMM(slot);
const hoursOf = (s: ScheduleShift) => (s.lengthSlots - s.activities.filter((a) => a.type === 'MEAL').reduce((n, a) => n + a.slots, 0)) / 4;

type Drag = { shiftId: string; idx: number; mode: 'move' | 'resize' | 'shift'; startX: number; origStart: number; origSlots: number; delta: number; overId?: string | null };
type Pending =
  | { kind: 'acts'; shift: ScheduleShift; acts: Act[]; what: string }
  | { kind: 'shift'; shift: ScheduleShift; newStart: number; what: string }
  | { kind: 'swap'; shift: ScheduleShift; other: ScheduleShift; what: string };
type Tip = { x: number; y: number; title: string; lines: string[] };

export const DayTimeline: React.FC<{
  shifts: ScheduleShift[];
  bad: Set<string>;
  coverage: { time: string; required: number; scheduled: number; delta: number }[];
  people: Map<string, Employee>;
  zoom: string;
  focus: boolean;
  problem: 'ALL' | 'UNDERSTAFFED' | 'VIOLATIONS';
  canEdit: boolean;
  density?: 'comfortable' | 'compact';
  groupBy?: boolean;
  day?: string;
  selected: string | null;
  onSelect: (s: ScheduleShift) => void;
  onOpen: (employeeId: string) => void;
  onSaveActivities: (shift: ScheduleShift, acts: Act[], reason: string) => Promise<void>;
  onMoveShift: (shift: ScheduleShift, newStartSlot: number, reason: string) => Promise<void>;
  onSwap?: (a: ScheduleShift, b: ScheduleShift, reason: string) => Promise<void>;
  checked?: Set<string>;
  onCheck?: (id: string, on: boolean) => void;
  onFillGap?: (startSlot: number, slots: number, need: number) => void;
  /** fill the height of the space it is in (one scroll area, the page does not scroll with it) instead of a fixed maximum */
  fill?: boolean;
  /** scroll to and flash a person's row (and the time on it), or a time on the staffing strip; a new `n` asks again */
  focusReq?: { shiftId?: string; slot?: number; now?: boolean; n: number } | null;
  /** the date and time of day right now on the group's clock: the line marking it, and where to scroll to on "now" */
  now?: { day: string; slot: number };
  /** whose clock the axis is on, for its heading ("UTC+5:30") */
  clockLabel?: string;
  /** the group's time zone, named over the time column ("Kolkata · UTC+5:30") */
  zoneName?: string;
}> = ({ shifts, bad, coverage, people, zoom, focus, problem, canEdit, density = 'comfortable', groupBy = false, day, selected, onSelect, onOpen, onSaveActivities, onMoveShift, onSwap, checked, onCheck, onFillGap, fill, focusReq, now, clockLabel, zoneName }) => {
  const ROW_H = density === 'compact' ? ROW_COMPACT : ROW_COMFORTABLE;
  const barTop = (ROW_H - BAR_H) / 2;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<{ shiftId: string; idx: number } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);             // set when the scrolling area appears, so it can be measured
  const box = { current: boxEl };
  const [scrollTop, setScrollTop] = useState(0);
  const [view, setView] = useState({ w: 1000, h: 700 });
  const [flashId, setFlashId] = useState<string | null>(null);
  const [flashGap, setFlashGap] = useState<number | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  // the size of the scrolling area: the day is fitted to its width and only the rows in its height are drawn
  useEffect(() => {
    const el = boxEl; if (!el) return undefined;
    const measure = () => setView({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [boxEl]);
  const activities = useApi<Activity[]>('/config/activities', []);
  const policy = useApi<SchedulingPolicy>('/config/scheduling-policy', []);
  const timelineColors = policy.data?.timelineColors ?? { shift: '#7B6CA6', manual: '#6B7F99', violation: '#C9605F' };
  const ACT = useMemo(() => {
    const byCat = new Map<string, Activity>();
    for (const a of activities.data ?? []) if (a.status === 'ACTIVE' && !byCat.has(a.category)) byCat.set(a.category, a);
    const build = (t: Act['type']) => { const a = byCat.get(t); const bg = a?.color ?? ACT_FALLBACK[t].bg; return { label: a?.name ?? ACT_FALLBACK[t].label, bg, text: a?.textColor ?? textFor(bg) }; };
    return { MEAL: build('MEAL'), BREAK: build('BREAK'), TRAINING: build('TRAINING'), COACHING: build('COACHING') } as Record<Act['type'], { label: string; bg: string; text: string }>;
  }, [activities.data]);

  // slots (15 minutes each, counted from midnight) where the schedule is short of what is needed
  const short = new Set<number>();
  coverage.forEach((c, i) => { if (c.delta < 0) short.add(i); });
  const hasGap = (s: ScheduleShift) => { for (let q = s.startSlot; q < s.startSlot + s.lengthSlots; q++) if (short.has(q)) return true; return false; };

  let rows = [...shifts].sort((a, b) => a.startSlot - b.startSlot || naturalCompare(a.employeeName, b.employeeName));
  if (problem === 'UNDERSTAFFED' || focus) rows = rows.filter(hasGap);
  if (problem === 'VIOLATIONS') rows = rows.filter((s) => bad.has(`${s.employeeId}|${s.day}`));

  const teamOf = (s: ScheduleShift) => s.teamName ?? people.get(s.employeeId)?.teamName ?? 'No team';
  if (groupBy) rows = [...rows].sort((a, b) => naturalCompare(teamOf(a), teamOf(b)) || a.startSlot - b.startSlot || naturalCompare(a.employeeName, b.employeeName));
  const sections: { key: string; team: string | null; items: ScheduleShift[] }[] = groupBy
    ? rows.reduce<{ key: string; team: string | null; items: ScheduleShift[] }[]>((o, s) => { const t = teamOf(s); const last = o[o.length - 1]; if (last && last.team === t) last.items.push(s); else o.push({ key: t, team: t, items: [s] }); return o; }, [])
    : [{ key: 'all', team: null, items: rows }];
  const toggleGroup = (k: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  // the axis covers the hours the day is staffed or needs staffing, whoever is shown: filtering or thinning the morning must not move the start of the day
  const open: number[] = [];
  coverage.forEach((c, i) => { if (c && (c.required > 0 || c.scheduled > 0)) open.push(i); });
  const first = Math.min(...rows.map((s) => s.startSlot), open.length ? open[0] : 96), last = Math.max(...rows.map((s) => s.startSlot + s.lengthSlots), open.length ? open[open.length - 1] + 1 : 0);
  const lo = rows.length || open.length ? Math.max(0, Math.floor(first / 4) * 4 - 4) : 24;
  const hi = rows.length || open.length ? Math.min(96, Math.ceil(last / 4) * 4 + 4) : 80;
  const px = zoom === 'fit' ? fitPx(view.w - 24, LEFT, hi - lo) : (PX[zoom] ?? 20);
  const every = zoom === 'fit' ? labelEvery(px) : (LABEL_EVERY[zoom] ?? 4);
  const x = (slot: number) => (slot - lo) * px;
  const track = (hi - lo) * px;
  const ticks: number[] = [];
  for (let q = Math.ceil(lo / every) * every; q <= hi; q += every) ticks.push(q);

  const show = (title: string, lines: string[]) => (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, title, lines: lines.filter(Boolean) });
  const hide = () => setTip(null);

  const withActs = (shift: ScheduleShift, next: Act[], what: string) => {
    const overlap = next.some((a, i) => next.some((b, j) => i !== j && a.startSlot < b.startSlot + b.slots && b.startSlot < a.startSlot + a.slots));
    const outside = next.some((a) => a.slots < 1 || a.startSlot < shift.startSlot || a.startSlot + a.slots > shift.startSlot + shift.lengthSlots);
    if (overlap) return setError(tr("a.DayTimeline.twoActivitiesCannotOverlap"));
    if (outside) return setError(tr("a.DayTimeline.anActivityMustStayInside"));
    setError(''); setEditing(null); setPending({ kind: 'acts', shift, acts: next, what }); setReason('');
  };

  /** Dragging the whole work bar retimes that person's shift; the new start is kept inside the day and on a 15-minute step. */
  const finishShiftDrag = (shift: ScheduleShift) => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    const other = d.overId && d.overId !== shift.id ? rows.find((r) => r.id === d.overId) : undefined;
    if (other && onSwap) {
      if (!shift.templateId || !other.templateId) return setError(tr("a.DayTimeline.oneOfTheseShiftsIs"));
      setError(''); setPending({ kind: 'swap', shift, other, what: `shift being swapped with ${other.employeeName}'s` }); setReason('');
      return;
    }
    if (d.delta === 0) return;
    const newStart = Math.min(Math.max(d.origStart + d.delta, 0), 96 - shift.lengthSlots);
    if (newStart === shift.startSlot) return;
    setError(''); setPending({ kind: 'shift', shift, newStart, what: `shift moving to ${hm(newStart)}` }); setReason('');
  };

  const finishDrag = (shift: ScheduleShift, acts: Act[]) => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (d.delta === 0) { setEditing({ shiftId: shift.id, idx: d.idx }); return; }
    const a = acts[d.idx];
    const start = d.mode === 'move' ? Math.min(Math.max(d.origStart + d.delta, shift.startSlot), shift.startSlot + shift.lengthSlots - a.slots) : d.origStart;
    const slots = d.mode === 'resize' ? Math.min(Math.max(d.origSlots + d.delta, 1), shift.startSlot + shift.lengthSlots - a.startSlot) : a.slots;
    withActs(shift, acts.map((x, i) => (i === d.idx ? { ...x, startSlot: start, slots } : x)),
      `${ACT[a.type].label.toLowerCase()} ${d.mode === 'move' ? `moving to ${hm(start)}` : `now ${slots * 15} minutes`}`);
  };

  const save = async () => {
    if (!pending || reason.trim().length < 3) return;
    setBusy(true); setError('');
    try {
      if (pending.kind === 'acts') await onSaveActivities(pending.shift, pending.acts, reason.trim());
      else if (pending.kind === 'swap') await onSwap!(pending.shift, pending.other, reason.trim());
      else await onMoveShift(pending.shift, pending.newStart, reason.trim());
      setPending(null); setReason('');
    }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  // stretches where fewer people are scheduled than needed, merged into windows: each one is a place a shift could be added
  const gaps = gapWindows(coverage, lo, hi);

  // only the rows in view are drawn: a day with hundreds of people stays quick to scroll
  type Flat = { kind: 'group'; key: string; team: string; count: number; top: number } | { kind: 'row'; s: ScheduleShift; top: number };
  const flatBase: ({ kind: 'group'; key: string; team: string; count: number } | { kind: 'row'; s: ScheduleShift })[] = [];
  for (const sec of sections) {
    if (sec.team !== null) flatBase.push({ kind: 'group', key: sec.key, team: sec.team, count: sec.items.length });
    if (!(sec.team !== null && collapsed.has(sec.key))) for (const s of sec.items) flatBase.push({ kind: 'row', s });
  }
  const heights = flatBase.map((it) => (it.kind === 'group' ? 28 : ROW_H));
  const layout = layoutRows(heights);
  const flat: Flat[] = flatBase.map((it, i) => ({ ...it, top: layout.tops[i] }) as Flat);
  const headerH = 28 + 26;
  const win = windowOf(layout, heights, scrollTop - headerH, scrollTop - headerH + view.h, 8);

  // a fixed scale is wider than the screen: begin at the first shift of the day (or the current time) instead of midnight, once for each day and scale
  const anchored = useRef('');
  useEffect(() => {
    const el = box.current;
    if (!el || zoom === 'fit' || !rows.length) return;
    const k = `${day ?? ''}|${zoom}`;
    if (anchored.current === k) return;
    anchored.current = k;
    const at = showNow ? nowSlot : Math.min(...rows.map((r) => r.startSlot));
    el.scrollLeft = Math.max(0, LEFT + x(at) - LEFT - 60);
  }, [boxEl, zoom, day, rows.length]);          // eslint-disable-line react-hooks/exhaustive-deps

  // asked to show something: a person's row (opening its team if closed) or a time on the strip
  useEffect(() => {
    if (!focusReq) return undefined;
    const el = box.current; if (!el) return undefined;
    if (focusReq.now) {
      // the actual time: the first person on shift now at the top, and the time itself in the middle when the day is wider than the screen
      const rowItems = flat.filter((f): f is Extract<Flat, { kind: 'row' }> => f.kind === 'row');
      const at = rowItems[nowRowIndex(rowItems.map((f) => f.s), nowSlot)];
      el.scrollTo({ top: at ? Math.max(0, at.top) : 0, left: Math.max(0, LEFT + x(nowSlot) - el.clientWidth / 2) });
      return undefined;
    }
    if (focusReq.shiftId) {
      const target = rows.find((r) => r.id === focusReq.shiftId);
      if (!target) return undefined;
      if (groupBy && collapsed.has(teamOf(target))) { setCollapsed((c) => { const n = new Set(c); n.delete(teamOf(target)); return n; }); return undefined; }
      const it = flat.find((f) => f.kind === 'row' && f.s.id === target.id);
      if (!it) return undefined;
      el.scrollTo({ top: Math.max(0, headerH + it.top - el.clientHeight / 2 + ROW_H / 2), left: Math.max(0, LEFT + x(focusReq.slot ?? target.startSlot) - el.clientWidth / 2), behavior: 'smooth' });
      setFlashId(target.id);
      const t = setTimeout(() => setFlashId(null), 3000);
      return () => clearTimeout(t);
    }
    if (focusReq.slot !== undefined) {
      el.scrollTo({ top: 0, left: Math.max(0, LEFT + x(focusReq.slot) - el.clientWidth / 2), behavior: 'smooth' });
      setFlashGap(focusReq.slot);
      const t = setTimeout(() => setFlashGap(null), 3000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [focusReq?.n, flat.length, boxEl]);                   // eslint-disable-line react-hooks/exhaustive-deps

  const nowSlot = now?.slot ?? 0;
  const showNow = !!now && day === now.day && nowSlot >= lo && nowSlot <= hi;

  const cellTone = (d: number) => (d <= -6 ? 'bg-[#EFA9A9]' : d < 0 ? 'bg-[#F8D4D4]' : d >= 3 ? 'bg-[#F6E3B4]' : 'bg-[#D7EEDF]');

  // the templates with a colour that appear in the shifts shown, once each, for the legend
  const tplLegend = [...new Map(shifts.filter((s) => s.templateColor && s.templateName).map((s) => [s.templateName!, s.templateColor!] as const)).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const legend = (
    <>
      {tplLegend.map(([name, c]) => <span key={name} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: withWhiteText(c) }} />{name}</span>)}
      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: timelineColors.shift }} />{tplLegend.length ? tr("a.DayTimeline.otherShifts") : tr("a.DayTimeline.shift")}</span>
      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: timelineColors.manual }} />{tplLegend.length ? tr("a.DayTimeline.byHandNoTemplateColour") : tr("a.DayTimeline.byHand")}</span>
      {(Object.keys(ACT) as Act['type'][]).map((t) => <span key={t} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ACT[t].bg }} />{ACT[t].label}</span>)}
      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: timelineColors.violation }} />{tr("a.DayTimeline.breaksARule")}</span>
      <span className="ms-auto flex items-center gap-3"><span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#D7EEDF]" />{tr("a.DayTimeline.onTarget")}</span><span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#F6E3B4]" />{tr("a.DayTimeline.over")}</span><span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#F8D4D4]" />{tr("a.DayTimeline.short")}</span></span>
    </>
  );

  const renderRow = (s: ScheduleShift, top: number) => {
              const flagged = bad.has(`${s.employeeId}|${s.day}`);
              const person = people.get(s.employeeId);
              const paid = hoursOf(s);
              const isSel = selected === s.id;
              const acts = s.activities.map((a) => ({ type: a.type, startSlot: a.startSlot, slots: a.slots }));
              return (
                <div key={s.id} data-shift-id={s.id} data-slots={`${s.startSlot}|${s.lengthSlots}`} className={`flex border-b border-[#F0F0EC] last:border-0 ${drag?.mode === 'shift' && drag.overId === s.id && drag.shiftId !== s.id ? 'bg-[#FFF5DD] ring-1 ring-inset ring-[#E9D9B4]' : isSel ? 'bg-[#EEF3FA]' : 'bg-white'} hover:bg-[#F3F6FB] ${flashId === s.id ? 'ring-2 ring-inset ring-[#C84A4A]' : ''}`} style={{ position: 'absolute', top, left: 0, width: LEFT + track, height: ROW_H }}>
                  <div className="sticky start-0 z-10 bg-inherit shrink-0 shadow-[4px_0_6px_-6px_rgba(23,23,23,0.25)] border-e-2 border-[#D6D6D0] ps-3 pe-8 flex flex-col justify-center cursor-pointer min-w-0" style={{ width: LEFT }}
                    onClick={() => onOpen(s.employeeId)}>
                    {canEdit && onCheck && <input type="checkbox" aria-label={tr("a.DayTimeline.select", { employeeName: s.employeeName })} className="absolute end-2.5 top-1/2 -translate-y-1/2" checked={!!checked?.has(s.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => onCheck(s.id, e.target.checked)} />}
                    <div className={`text-[13px] truncate hover:underline ${flagged ? 'text-[#BC3F3F] font-semibold' : 'font-semibold text-[#171717]'}`}>{s.employeeName}</div>
                    {density === 'comfortable' && <div className="text-[11px] text-[#6B6B6B] truncate">{s.employeeNumber} · {s.teamName ?? person?.teamName ?? tr("a.DayTimeline.noTeam")}{' '}{tr("a.DayTimeline.h", { paid })}</div>}
                  </div>

                  <div className="relative h-full" style={{ width: track }} onClick={() => onSelect(s)}>
                    {/* the work bar */}
                    <div className={`absolute h-7 rounded-md px-2 flex items-center text-[11px] font-semibold text-white whitespace-nowrap overflow-hidden ${isSel ? 'ring-2 ring-brand' : ''}`}
                      style={{ top: barTop, left: x(drag && drag.shiftId === s.id && drag.mode === 'shift' ? Math.min(Math.max(s.startSlot + drag.delta, 0), 96 - s.lengthSlots) : s.startSlot), width: s.lengthSlots * px, cursor: canEdit && s.templateId ? 'grab' : 'default', touchAction: 'none', backgroundColor: withWhiteText(flagged ? timelineColors.violation : s.templateColor ?? (s.source === 'MANUAL' ? timelineColors.manual : timelineColors.shift)), boxShadow: s.templateColor && s.source === 'MANUAL' && !flagged ? 'inset 0 0 0 2px rgba(255,255,255,0.6)' : undefined }}
                      onPointerDown={(e) => {
                        if (!canEdit || !s.templateId) return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDrag({ shiftId: s.id, idx: -1, mode: 'shift', startX: e.clientX, origStart: s.startSlot, origSlots: s.lengthSlots, delta: 0 });
                      }}
                      onPointerMove={(e) => {
                        if (!drag || drag.shiftId !== s.id || drag.mode !== 'shift') return;
                        const delta = Math.round((e.clientX - drag.startX) / px);
                        const over = onSwap ? (document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-shift-id]')?.getAttribute('data-shift-id') ?? null) : null;
                        if (delta !== drag.delta || over !== (drag.overId ?? null)) setDrag({ ...drag, delta, overId: over });
                      }}
                      onPointerUp={() => { if (drag && drag.shiftId === s.id && drag.mode === 'shift') finishShiftDrag(s); }}
                      onMouseEnter={show(`${s.employeeName} · ${s.startTime}–${s.endTime}`, [s.templateName ?? 'Shift', s.source === 'MANUAL' ? 'Added by hand' : 'From the solver', `${paid}h paid`, flagged ? 'Breaks a rule' : ''])}
                      onMouseLeave={hide}>
                      {(() => { const at = barLabelAt(s.startSlot, s.lengthSlots, acts, px); return at === null ? null : <span className="pointer-events-none" style={{ marginInlineStart: at }}>{s.startTime}–{s.endTime}</span>; })()}
                    </div>

                    {/* meal, breaks, training, coaching: drag to move, drag the right edge to resize, click to change */}
                    {acts.map((a, i) => {
                      const live = drag && drag.shiftId === s.id && drag.idx === i ? drag : null;
                      const start = live && live.mode === 'move' ? Math.min(Math.max(a.startSlot + live.delta, s.startSlot), s.startSlot + s.lengthSlots - a.slots) : a.startSlot;
                      const slots = live && live.mode === 'resize' ? Math.min(Math.max(a.slots + live.delta, 1), s.startSlot + s.lengthSlots - a.startSlot) : a.slots;
                      const st = ACT[a.type];
                      const w = slots * px;
                      return (
                        <div key={i} className={`absolute h-7 rounded-sm flex items-center px-1.5 text-[11px] font-semibold overflow-hidden whitespace-nowrap select-none ${canEdit ? 'cursor-grab' : ''} ${live ? 'ring-2 ring-brand opacity-90' : 'shadow-xs'}`}
                          style={{ top: barTop, left: x(start), width: w, backgroundColor: st.bg, color: st.text, zIndex: 3 }}
                          onClick={(e) => e.stopPropagation()}
                          onMouseEnter={show(st.label, [`${hm(start)}–${hm(start + slots)}`, `${slots * 15} minutes`, `in ${s.employeeName}'s shift`, canEdit ? 'Drag to move, right edge to resize, click to change' : ''])}
                          onMouseLeave={hide}
                          onPointerDown={(e) => {
                            if (!canEdit) return;
                            e.stopPropagation();
                            const onEdge = e.clientX > e.currentTarget.getBoundingClientRect().right - 6;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setDrag({ shiftId: s.id, idx: i, mode: onEdge ? 'resize' : 'move', startX: e.clientX, origStart: a.startSlot, origSlots: a.slots, delta: 0 });
                          }}
                          onPointerMove={(e) => {
                            if (!drag || drag.shiftId !== s.id || drag.idx !== i) return;
                            const delta = Math.round((e.clientX - drag.startX) / px);
                            if (delta !== drag.delta) setDrag({ ...drag, delta });
                          }}
                          onPointerUp={() => { if (drag && drag.shiftId === s.id && drag.idx === i) finishDrag(s, acts); }}>
                          {w >= 84 ? <span className="truncate">{tx(st.label)} {hm(start)}</span> : w >= 40 ? <span className="truncate">{tx(st.label)}</span> : null}
                          {canEdit && <span className="absolute end-0 top-0 h-full w-1.5 cursor-ew-resize" />}
                          {editing && editing.shiftId === s.id && editing.idx === i && (
                            <div className="absolute top-8 start-0 z-40 bg-white border border-[#E5E5E0] rounded-md shadow-lg p-2 flex flex-wrap gap-1 w-56 text-[#171717]" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                              {(Object.keys(ACT) as Act['type'][]).map((t) => (
                                <button key={t} className={`px-2 py-1 rounded text-[11px] border ${t === a.type ? 'bg-brand text-white border-brand' : 'border-[#E5E5E0]'}`}
                                  onClick={() => withActs(s, acts.map((x, j) => (j === i ? { ...x, type: t } : x)), `changing it to ${ACT[t].label.toLowerCase()}`)}>{ACT[t].label}</button>
                              ))}
                              <button className="px-2 py-1 rounded text-[11px] text-[#BC3F3F] border border-[#E5E5E0]" onClick={() => withActs(s, acts.filter((_, j) => j !== i), `removing the ${st.label.toLowerCase()}`)}>{tr("a.DayTimeline.remove")}</button>
                              <button className="px-2 py-1 rounded text-[11px] text-[#6B6B6B] ms-auto" onClick={() => setEditing(null)}>{tr("a.DayTimeline.close")}</button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
  };

  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col gap-2' : 'space-y-2'} onMouseMove={(e) => setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : t))}>
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {pending && (
        <div className="border border-[#E9D9B4] rounded-lg p-3 bg-[#FFF5DD] flex flex-wrap items-center gap-2">
          <div className="text-[13px] flex-1 min-w-[260px]">{tr("a.DayTimeline.whyIsS", { employeeName: pending.shift.employeeName, what: pending.what })}{pending.kind === 'swap' ? ' shift' : ''}?</div>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("a.DayTimeline.reasonRequired")} className="max-w-xs" />
          <Btn variant="primary" disabled={busy || reason.trim().length < 3} onClick={save}>{tr("a.DayTimeline.confirm")}</Btn>
          <Btn onClick={() => setPending(null)}>{tr("a.DayTimeline.cancel")}</Btn>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="border border-[#E5E5E0] rounded-lg p-6 text-[13px] text-[#6B6B6B]">
          {problem !== 'ALL' || focus ? tr("a.DayTimeline.nobodyMatchesThisFilterOn") : tr("a.DayTimeline.nobodyIsScheduledOnThis")}
        </div>
      ) : (
        <div ref={setBoxEl} data-testid="timeline-scroll" data-rows={rows.length} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} className={`border border-[#E5E5E0] rounded-lg bg-white overflow-auto ${fill ? 'flex-1 min-h-0' : 'max-h-[70vh]'}`}>
          <div className="relative" style={{ minWidth: LEFT + track }}>
            {showNow && <div aria-hidden="true" data-testid="now-line" data-now-slot={Math.floor(nowSlot)} title={tr("a.DayTimeline.now")} className="absolute top-0 bottom-0 w-px bg-[#C84A4A] z-[15] pointer-events-none" style={{ left: LEFT + x(nowSlot) }}><span className="absolute -top-0 -translate-x-1/2 rounded-b bg-[#C84A4A] text-white text-[9px] px-1">now</span></div>}
            <div className="flex sticky top-0 z-20 bg-[#FAFAF8] border-b border-[#E5E5E0] h-7">
              <div className="sticky start-0 z-30 bg-[#FAFAF8] shrink-0 shadow-[4px_0_6px_-6px_rgba(23,23,23,0.25)] border-e-2 border-[#D6D6D0] px-3 flex items-center text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]" style={{ width: LEFT }}>
                <span data-testid="time-column-zone" title={zoneName ? `All times are in ${zoneName} (${clockLabel})` : undefined}>{zoneName ? `${zoneName.split('/').pop()?.replace(/_/g, ' ')} · ${clockLabel}` : <>{tr("a.DayTimeline.time")}{clockLabel ?? 'local'})</>}</span>
                <button type="button" aria-expanded={keyOpen} onClick={() => setKeyOpen((o) => !o)} className="ms-auto rounded border border-[#E5E5E0] bg-white px-1.5 py-0.5 text-[11px] font-medium normal-case tracking-normal text-[#525252] hover:bg-[#F3F6FB]">{tr("a.DayTimeline.key")}</button>
                {keyOpen && <div role="dialog" aria-label={tr("a.DayTimeline.key")} className="absolute start-2 top-8 z-50 flex w-56 flex-col gap-1.5 rounded-lg border border-[#E5E5E0] bg-white p-3 text-[11px] font-normal normal-case tracking-normal text-[#525252] shadow-lg">{legend}</div>}
              </div>
              <div className="relative h-full" style={{ width: track }}>
                {ticks.map((q) => <span key={q} className={`absolute top-1.5 text-[11px] font-mono text-[#525252] ${x(q) < 18 ? 'translate-x-0.5' : track - x(q) < 18 ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: x(q) }}>{hm(q)}</span>)}
              </div>
            </div>

            <div className="flex sticky top-7 z-20 bg-white border-b border-[#E5E5E0]" style={{ height: 26 }} data-testid="staffing-strip">
              <div className="sticky start-0 z-30 bg-white shrink-0 shadow-[4px_0_6px_-6px_rgba(23,23,23,0.25)] border-e-2 border-[#D6D6D0] px-3 flex items-center gap-1.5 whitespace-nowrap" style={{ width: LEFT }}
                onMouseEnter={show('Staffing net', ['Scheduled against needed, per 15 minutes', 'Green: on target · amber: over · red: short', gaps.length ? `Dashed boxes are stretches that are short${canEdit && onFillGap ? ': click one to add a shift' : ''}` : ''])} onMouseLeave={hide}>
                <span className="text-[12px] font-semibold text-[#171717]">{tr("a.DayTimeline.staffingNet")}</span>
                <span className="text-[11px] text-[#6B6B6B]">{gaps.length ? `${gaps.length} gap${gaps.length === 1 ? '' : 's'}` : tr("a.DayTimeline.noGaps")}</span>
              </div>
              <div className="relative h-full" style={{ width: track }}>
                {Array.from({ length: hi - lo }, (_, i) => lo + i).map((q) => {
                  const c = coverage[q];
                  if (!c) return null;
                  const d = c.scheduled - c.required;
                  return (
                    <div key={q} className={`absolute top-[5px] h-4 rounded-[2px] ${cellTone(d)}`}
                      style={{ left: x(q), width: px - 1 }}
                      onMouseEnter={show(c.time, [`Needed ${c.required}`, `Scheduled ${c.scheduled}`, d < 0 ? `Short by ${-d}` : d > 0 ? `Over by ${d}` : 'On target'])}
                      onMouseLeave={hide} />
                  );
                })}
                {flashGap !== null && gaps.filter((g) => flashGap >= g.from && flashGap < g.to).map((g) => <div key={`f${g.from}`} aria-hidden className="absolute inset-y-0 z-[5] rounded-sm ring-2 ring-brand animate-pulse pointer-events-none" style={{ left: x(g.from), width: Math.max(14, (g.to - g.from) * px - 1) }} />)}
                {gaps.map((g) => (
                  <button key={g.from} type="button" disabled={!canEdit || !onFillGap} onClick={() => onFillGap?.(g.from, g.to - g.from, g.need)}
                    aria-label={`Short by ${g.need} from ${hm(g.from)} to ${hm(g.to)}`}
                    className="absolute top-0.5 z-[4] h-[22px] rounded-sm border border-dashed border-[#C9605F] bg-[#F8D4D4]/25 text-[10px] font-semibold text-[#8E2F2F] overflow-hidden whitespace-nowrap px-1 disabled:cursor-default enabled:hover:bg-[#F8D4D4]/80"
                    style={{ left: x(g.from), width: Math.max(14, (g.to - g.from) * px - 1) }}
                    onMouseEnter={show(`Short by up to ${g.need}`, [`${hm(g.from)}–${hm(g.to)}`, canEdit && onFillGap ? 'Click to add a shift here' : ''])} onMouseLeave={hide}>
                    {(g.to - g.from) * px >= 34 ? `+${g.need}` : ''}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative" style={{ height: layout.total }}>
              {flat.slice(win[0], win[1]).map((it) => it.kind === 'group' ? (
                <div key={`g-${it.key}`} className="flex border-b border-[#E5E5E0] bg-[#F5F5F1]" style={{ position: 'absolute', top: it.top, left: 0, width: LEFT + track, height: 28 }}>
                  <button type="button" aria-expanded={!collapsed.has(it.key)} onClick={() => toggleGroup(it.key)} className="sticky start-0 z-10 bg-[#F5F5F1] shrink-0 border-e-2 border-[#D6D6D0] px-3 text-start text-[12px] font-semibold text-[#171717] truncate" style={{ width: LEFT }}>
                    {collapsed.has(it.key) ? '▸' : '▾'} {it.team} <span className="font-normal text-[#6B6B6B]">({it.count})</span>
                  </button>
                  <div style={{ width: track }} />
                </div>
              ) : renderRow(it.s, it.top))}
            </div>
          </div>
        </div>
      )}


      {tip && (
        <div className="fixed z-50 pointer-events-none bg-brand text-white text-[12px] rounded-md shadow-lg px-3 py-2 max-w-xs" style={{ left: tip.x + 14, top: tip.y + 14 }}>
          <div className="font-semibold">{tx(tip.title)}</div>
          {tip.lines.map((l, i) => <div key={i} className="text-white/80">{l}</div>)}
        </div>
      )}
    </div>
  );
};
