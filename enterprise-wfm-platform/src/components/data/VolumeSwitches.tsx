/**
 * The two switches every call-volume source has. Past history is reviewed before forecasts use it; today's figures go straight in.
 * What a switch does depends on how the rows reach us: we fetch them, we pick up files, or the source sends them.
 */
import React, { useState } from 'react';
import { api, Connector, IntegrationPreset } from '../../services/api';
import { orgToday } from '../../services/orgDay';
import { Btn } from '../forecasting/ui';
import { describeSchedule, NO_SCHEDULE, ScheduleEditor, type ScheduleDraft } from './ScheduleEditor';

import { tx } from '../../i18n';

const Switch: React.FC<{ label: string; help: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; children?: React.ReactNode }> = ({ label, help, checked, disabled, onChange, children }) => (
  <div className="p-3 space-y-2">
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-[13px] font-semibold">{tx(label)}</span>
        <span className="block text-[12px] text-[#6B6B6B]">{tx(help)}</span>
      </span>
    </label>
    {children && <div className="ps-6 space-y-2">{children}</div>}
  </div>
);

const Box: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="border border-[#E5E5E0] rounded bg-[#FAFAF8] divide-y divide-[#E5E5E0]">{children}</div>
);

// ---------------------------------------------------------------- the same two questions when a source is set up

export type NewChoice = { historyOn: boolean; todayOn: boolean; fromDay: string; schedule: ScheduleDraft };
export type SwitchKind = 'pull' | 'files' | 'push';

/** How a provider's rows reach us, or null when it does not bring call numbers (agent status, HR, live streams). */
export const switchKind = (preset?: IntegrationPreset): SwitchKind | null => {
  if (!preset || preset.writesTo !== 'interval_history' || preset.method === 'STREAM_SUBSCRIBE' || preset.method === 'WEBHOOK') return null;
  return preset.method === 'FILE_SFTP' ? 'files' : preset.canPull ? 'pull' : 'push';
};

export const newChoice = (kind: SwitchKind | null): NewChoice => ({
  historyOn: true, todayOn: kind !== 'files', fromDay: new Date(Date.now() - 56 * 86_400_000).toISOString().slice(0, 10), schedule: { scheduleMin: 15, scheduleAt: null, scheduleDays: null },
});

/** What goes into the create request. */
export const choiceBody = (kind: SwitchKind | null, c: NewChoice) => {
  const scheduled = c.schedule.scheduleMin || c.schedule.scheduleAt ? c.schedule : {};
  if (kind === 'pull') return { ...(c.historyOn ? { historyFrom: c.fromDay } : {}), ...(c.todayOn ? scheduled : {}) };
  if (kind === 'files') return { historyOn: c.historyOn, todayOn: c.todayOn, ...scheduled };
  if (kind === 'push') return { historyOn: c.historyOn, todayOn: c.todayOn };
  return {};
};

const HELP: Record<SwitchKind, [string, string]> = {
  pull: ['Loads from this day once the source is set to Active, and waits for your review.', 'Actual calls, straight to Today and Live coverage.'],
  files: ['Files of older days wait for your review.', 'A clean file with only yesterday and today goes straight in.'],
  push: ['Waits for your review before forecasts use it.', 'Actual calls, straight to Today and Live coverage.'],
};

export const NewSwitches: React.FC<{ kind: SwitchKind; value: NewChoice; onChange: (v: NewChoice) => void; timezone: string }> = ({ kind, value, onChange, timezone }) => {
  const today = orgToday();
  const earliest = new Date(Date.now() - 730 * 86_400_000).toISOString().slice(0, 10);
  return (
    <div className="space-y-3">
      <Box>
        <Switch label="Load past history" help={HELP[kind][0]} checked={value.historyOn} onChange={(historyOn) => onChange({ ...value, historyOn })}>
          {kind === 'pull' && value.historyOn && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span>{tx('From')}</span>
              <input type="date" aria-label={tx('Start day')} className="p-2 border border-[#E5E5E0] rounded text-[13px] bg-white" value={value.fromDay} min={earliest} max={today} onChange={(e) => onChange({ ...value, fromDay: e.target.value })} />
            </div>
          )}
        </Switch>
        <Switch label="Keep today up to date" help={HELP[kind][1]} checked={value.todayOn} onChange={(todayOn) => onChange({ ...value, todayOn })}>
          {kind === 'pull' && value.todayOn && <ScheduleEditor value={value.schedule} onChange={(schedule) => onChange({ ...value, schedule })} timezone={timezone} />}
        </Switch>
      </Box>
      {kind === 'files' && (
        <div className="space-y-1">
          <div className="text-[12px] font-semibold">{tx('When should we look for files?')}</div>
          <ScheduleEditor value={value.schedule} onChange={(schedule) => onChange({ ...value, schedule })} timezone={timezone} />
        </div>
      )}
    </div>
  );
};

/** For a source we fetch from: history is loaded on demand, and "today" is the schedule it runs on. */
export const FetchSwitches: React.FC<{
  connector: Connector; canWrite: boolean; busy: boolean; timezone: string; draft: ScheduleDraft; setDraft: (d: ScheduleDraft) => void; dirty: boolean; saveSchedule: () => void; load: (fromDay: string) => void;
}> = ({ connector, canWrite, busy, timezone, draft, setDraft, dirty, saveSchedule, load }) => {
  const today = orgToday();
  const earliest = new Date(Date.now() - 730 * 86_400_000).toISOString().slice(0, 10);
  const [fromDay, setFromDay] = useState(new Date(Date.now() - 56 * 86_400_000).toISOString().slice(0, 10));   // eight weeks back
  const [history, setHistory] = useState(connector.backfillStatus === 'NOT_STARTED');
  const keepUp = !!(draft.scheduleMin || draft.scheduleAt);
  const active = connector.status === 'ACTIVE';
  return (
    <Box>
      <Switch label="Load past history" help="Waits for your review before forecasts use it." checked={history} onChange={setHistory}>
        {history && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span>{tx('From')}</span>
              <input type="date" aria-label={tx('Start day')} className="p-2 border border-[#E5E5E0] rounded text-[13px] bg-white" value={fromDay} min={earliest} max={today} onChange={(e) => setFromDay(e.target.value)} />
              <Btn variant="primary" disabled={!canWrite || busy || !active || !fromDay || fromDay < earliest || fromDay > today} onClick={() => load(fromDay)}>{busy ? tx('Working…') : tx('Load')}</Btn>
            </div>
            {connector.backfillThrough && <p className="text-[12px] text-[#6B6B6B]">{tx('Last loaded up to')} {connector.backfillThrough}.</p>}
          </>
        )}
      </Switch>
      <Switch label="Keep today up to date" help="Goes straight to Today and Live coverage." checked={keepUp} disabled={!canWrite}
        onChange={(on) => setDraft(on ? { scheduleMin: 15, scheduleAt: null, scheduleDays: null } : NO_SCHEDULE)}>
        {keepUp && <ScheduleEditor value={draft} onChange={setDraft} disabled={!canWrite} timezone={timezone} />}
        {(keepUp || dirty) && (
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <Btn variant="primary" disabled={!canWrite || !dirty} onClick={saveSchedule}>{tx('Save')}</Btn>
            <span className="text-[#6B6B6B]">{dirty ? tx('Not saved yet') : describeSchedule(draft, timezone)}</span>
          </div>
        )}
      </Switch>
    </Box>
  );
};

/** For a source that sends rows or drops files: the switches say what we take, and are saved as soon as they are changed. */
export const AcceptSwitches: React.FC<{ connector: Connector; canWrite: boolean; onChanged: () => void; onError: (m: string) => void }> = ({ connector, canWrite, onChanged, onError }) => {
  const sw = connector.switches!;
  const files = sw.kind === 'files';
  const [saving, setSaving] = useState(false);
  const set = async (body: { historyOn?: boolean; todayOn?: boolean }) => {
    setSaving(true); onError('');
    try { await api(`/integrations/${connector.id}`, { method: 'PUT', body }); onChanged(); }
    catch (e: any) { onError(e.message); } finally { setSaving(false); }
  };
  return (
    <Box>
      <Switch label="Load past history" checked={sw.historyOn} disabled={!canWrite || saving} onChange={(historyOn) => set({ historyOn })}
        help={files ? 'Files of older days wait for your review before forecasts use them. When off, they are left unread.'
          : 'Rows sent to /backfill wait for your review before forecasts use them. When off, they are refused.'} />
      <Switch label="Keep today up to date" checked={sw.todayOn} disabled={!canWrite || saving} onChange={(todayOn) => set({ todayOn })}
        help={files ? 'A file with only yesterday and today, and no bad rows, goes straight in. When off, it waits for your review too.'
          : 'Rows sent to /live go straight to Today and Live coverage. When off, they are refused.'} />
    </Box>
  );
};
