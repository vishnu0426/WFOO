/**
 * The panel beside the schedule: the numbers for the whole schedule, the person selected (with what is wrong with their day), the rule violations and the stretches where cover is short.
 * Clicking an issue takes the planner to it: the day opens, the person's row scrolls into view and flashes, or the time on the staffing strip does.
 */
import React, { useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { dec, dayName, ScheduleShift, ScheduleVersion, Violation } from '../../services/api';
import { gapLabel, gapMinutes, issueLabel, orderIssues, peopleLine, violationsNote, type Gap } from '../../services/scheduleIssues';
import { Btn, Pill } from '../forecasting/ui';

import { t as tr } from '../../i18n';
type History = { canUndo: boolean; canRedo: boolean; undoLabel: string; redoLabel: string };
const tone = (p: number) => (p >= 95 ? 'text-[#2A7553]' : p >= 85 ? 'text-[#8F6200]' : 'text-[#BC3F3F]');
const SHOW = 8;

export const IssuesPanel: React.FC<{
  version: ScheduleVersion;
  stats: ScheduleVersion['stats'];
  onDay: number;
  day: string;
  violations: Violation[];
  warnings: Violation[];
  gaps: Gap[];
  selected: ScheduleShift | null;
  selectedIssues: Violation[];
  canEdit: boolean;
  busy: boolean;
  history: History;
  onUndo: () => void;
  onRedo: () => void;
  onFocusIssue: (v: Violation) => void;
  onFocusGap: (g: Gap) => void;
  onFillGap?: (g: Gap) => void;
  onRemove: (s: ScheduleShift) => void;
  onOpenWeek: (employeeId: string) => void;
  onClearSelection: () => void;
  onHide?: () => void;
}> = ({ version, stats, onDay, day, violations, warnings, gaps, selected, selectedIssues, canEdit, busy, history, onUndo, onRedo, onFocusIssue, onFocusGap, onFillGap, onRemove, onOpenWeek, onClearSelection, onHide }) => {
  const [allV, setAllV] = useState(false);
  const [allW, setAllW] = useState(false);
  const ordered = orderIssues(violations, day);
  const orderedW = orderIssues(warnings, day);
  const shownV = allV ? ordered : ordered.slice(0, SHOW);
  const shownW = allW ? orderedW : orderedW.slice(0, 4);
  const chip = 'rounded-md border border-[#E5E5E0] bg-white px-2 py-1.5';
  const item = 'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-start text-[12px] hover:bg-[#F3F6FB] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand';
  return (
    <aside aria-label={tr("a.IssuesPanel.issuesAndDetails")} data-testid="issues-panel" className="w-[300px] shrink-0 overflow-y-auto rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] p-3 space-y-4 text-[13px]">
      <section aria-label={tr("a.IssuesPanel.scheduleTotals")} className="space-y-1.5">
        <div className="flex items-center justify-between"><div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">{tr("a.IssuesPanel.thisSchedule")}</div>{onHide && <button type="button" onClick={onHide} className="rounded border border-[#E5E5E0] bg-white px-2 py-0.5 text-[11px] font-medium text-[#525252] hover:bg-[#F3F6FB]" title={tr("a.IssuesPanel.putThePanelAwayTo")}>{tr("a.IssuesPanel.hide")}</button>}</div>
        <div className="grid grid-cols-2 gap-1.5 text-[12px] text-[#525252]">
          <div className={chip}>{tr("a.IssuesPanel.coverage")}{' '}<b className={tone(stats.coverage.percent)}>{dec(stats.coverage.percent, 1)}%</b></div>
          <div className={chip}>{tr("a.IssuesPanel.violations")}{' '}<b className={stats.violations ? 'text-[#BC3F3F]' : 'text-[#171717]'}>{stats.violations}</b></div>
          <div className={chip}><b className="text-[#171717]">{dec(stats.hours.paid, 0)}h</b>{' '}{tr("a.IssuesPanel.paidOf")}{' '}{dec(stats.hours.required, 0)}h</div>
          <div className={chip}>{tr("a.IssuesPanel.overtime")}{' '}<b className="text-[#171717]">{dec(stats.hours.overtime, 0)}h</b></div>
        </div>
        <div className="text-[12px] text-[#525252]" data-testid="people-line">{peopleLine(stats.people, onDay)}</div>
        <div className="text-[12px] text-[#525252]" title={tr("a.IssuesPanel.quarterHoursWhereFewerPeople")}>{tr("a.IssuesPanel.short")}{' '}<b className="text-[#171717]">{stats.coverage.underIntervals}</b>{' '}{tr("a.IssuesPanel.15Min")}{' '}<b className="text-[#171717]">{stats.coverage.criticalIntervals}</b> critical</div>
      </section>

      {canEdit && (
        <section aria-label={tr("a.IssuesPanel.undoAndRedo")} className="flex items-center gap-1.5">
          <Btn disabled={!history.canUndo || busy} onClick={onUndo} title={history.canUndo ? tr("a.IssuesPanel.undoCtrlZ", { undoLabel: history.undoLabel }) : tr("a.IssuesPanel.nothingToUndo")}><Undo2 className="h-3.5 w-3.5" />{tr("a.IssuesPanel.undo")}</Btn>
          <Btn disabled={!history.canRedo || busy} onClick={onRedo} title={history.canRedo ? tr("a.IssuesPanel.redoCtrlShiftZ", { redoLabel: history.redoLabel }) : tr("a.IssuesPanel.nothingToRedo")}><Redo2 className="h-3.5 w-3.5" />{tr("a.IssuesPanel.redo")}</Btn>
          <span className="min-w-0 truncate text-[11px] text-[#6B6B6B]">{history.canUndo ? history.undoLabel : tr("a.IssuesPanel.noEditsYet")}</span>
        </section>
      )}

      {selected && (
        <section aria-label={tr("a.IssuesPanel.selectedShift")} data-testid="selected-card" className="space-y-2 rounded-lg border border-[#C9D6EA] bg-[#EEF3FA] p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><div className="truncate text-[14px] font-semibold">{selected.employeeName}</div><div className="text-[12px] text-[#525252]">{dayName(selected.day)}</div></div>
            <button type="button" aria-label={tr("a.IssuesPanel.clearSelection")} className="text-[12px] text-[#6B6B6B] underline" onClick={onClearSelection}>{tr("a.IssuesPanel.clear")}</button>
          </div>
          <div className="text-[12px]">{selected.startTime}–{selected.endTime}{selected.overnight ? tr("a.IssuesPanel.overnight") : ''} · {selected.templateName ?? 'shift'}</div>
          <div className="text-[12px] text-[#6B6B6B]">{selected.source === 'MANUAL' ? tr("a.IssuesPanel.addedByHand") : tr("a.IssuesPanel.fromTheSolver")} · {selected.employeeNumber}</div>
          {selectedIssues.length > 0 && <ul className="space-y-1">{selectedIssues.map((v, i) => <li key={i} className="rounded bg-[#FCEBEC] px-2 py-1 text-[12px] text-[#8E2F2F]">{v.message}</li>)}</ul>}
          <div className="flex flex-wrap gap-1.5">
            <Btn onClick={() => onOpenWeek(selected.employeeId)}>{tr("a.IssuesPanel.theirWeek")}</Btn>
            {canEdit && <Btn onClick={() => onRemove(selected)}>{tr("a.IssuesPanel.removeShift")}</Btn>}
          </div>
        </section>
      )}

      <section aria-label={tr("a.IssuesPanel.ruleViolations")} className="space-y-1">
        <div className="flex items-baseline justify-between"><h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">{tr("a.IssuesPanel.ruleViolations2", { length: violations.length })}</h3></div>
        {violations.length === 0 ? <p className="text-[12px] text-[#2A7553]">{tr("a.IssuesPanel.noRulesAreBroken")}</p> : (
          <>
            <p className="text-[12px] text-[#525252]" data-testid="violations-note">{violationsNote(version.status, violations.length)}</p>
            <ul className="space-y-0.5">
              {shownV.map((v, i) => (
                <li key={`${v.employeeId}|${v.day}|${v.type}|${i}`}>
                  <button type="button" data-testid="issue-item" className={`${item} ${v.day === day ? 'bg-[#FFF8EB]' : ''}`} onClick={() => onFocusIssue(v)} title={tr("a.IssuesPanel.showOnTheSchedule")}>
                    <Pill tone="bad">{issueLabel(v.type)}</Pill>
                    <span className="min-w-0"><span className="block truncate font-semibold">{v.employeeName}<span className="font-normal text-[#6B6B6B]"> · {v.day === day ? tr("a.IssuesPanel.thisDay") : dayName(v.day)}</span></span><span className="block text-[#525252]">{v.message}</span></span>
                  </button>
                </li>))}
            </ul>
            {ordered.length > SHOW && <button type="button" className="text-[12px] underline text-[#525252]" onClick={() => setAllV((x) => !x)}>{allV ? tr("a.IssuesPanel.showFewer") : tr("a.IssuesPanel.showAll", { length: ordered.length })}</button>}
          </>)}
      </section>

      <section aria-label={tr("a.IssuesPanel.shortIntervals")} className="space-y-1">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">{tr("a.IssuesPanel.shortOnThisDay", { length: gaps.length })}</h3>
        {gaps.length === 0 ? <p className="text-[12px] text-[#2A7553]">{tr("a.IssuesPanel.coverMeetsTheNeedAll")}</p> : (
          <ul className="space-y-0.5">
            {gaps.map((g) => (
              <li key={g.from} className="flex items-center gap-1">
                <button type="button" data-testid="gap-item" className={`${item} items-center flex-wrap whitespace-nowrap`} onClick={() => onFocusGap(g)} title={tr("a.IssuesPanel.showOnTheSchedule")}>
                  <span className="font-mono text-[12px] font-semibold">{gapLabel(g)}</span><span className="text-[#8E2F2F]">{tr("a.IssuesPanel.shortBy", { need: g.need })}</span><span className="ms-auto text-[11px] text-[#6B6B6B]">{gapMinutes(g)} min</span>
                </button>
                {canEdit && onFillGap && <button type="button" className="shrink-0 rounded border border-[#E5E5E0] bg-white px-2 py-1 text-[11px] hover:bg-[#F3F6FB]" onClick={() => onFillGap(g)}>{tr("a.IssuesPanel.addShift")}</button>}
              </li>))}
          </ul>)}
      </section>

      {warnings.length > 0 && (
        <section aria-label={tr("a.IssuesPanel.labourLawWarnings")} className="space-y-1">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">{tr("a.IssuesPanel.labourLawWarnings2", { length: warnings.length })}</h3>
          <p className="text-[12px] text-[#525252]">{tr("a.IssuesPanel.theseDoNotStopPublishing")}</p>
          <ul className="space-y-0.5">
            {shownW.map((v, i) => (
              <li key={`${v.employeeId}|${v.day}|${v.type}|${i}`}>
                <button type="button" className={item} onClick={() => onFocusIssue(v)}>
                  <Pill tone="warn">{issueLabel(v.type, false)}</Pill>
                  <span className="min-w-0"><span className="block truncate font-semibold">{v.employeeName}<span className="font-normal text-[#6B6B6B]"> · {v.day === day ? tr("a.IssuesPanel.thisDay") : dayName(v.day)}</span></span><span className="block text-[#525252]">{v.message}</span></span>
                </button>
              </li>))}
          </ul>
          {orderedW.length > 4 && <button type="button" className="text-[12px] underline text-[#525252]" onClick={() => setAllW((x) => !x)}>{allW ? tr("a.IssuesPanel.showFewer") : tr("a.IssuesPanel.showAll", { length: orderedW.length })}</button>}
        </section>)}
    </aside>
  );
};
