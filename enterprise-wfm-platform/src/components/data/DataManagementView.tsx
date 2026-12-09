/**
 * Staged Data Ingestion & Quality Hub (Rule 7: a file never changes live data directly).
 *   1 Upload · 2 Validate + quality audit · 3 Diff against live data · 4 Atomic commit (and later, exact rollback).
 * Interval history (volume, handle time, actuals) is live; people and schedule files arrive with the workforce module.
 */
import { ContactResults } from './ContactResults';
import { Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Download, FileText, Radio, RotateCcw, UploadCloud } from 'lucide-react';
import { api, ApiError, download, dayYear, int, Queue, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Field, Pill, Select, Table } from '../forecasting/ui';
import { ZoneSelect } from '../common/ZoneSelect';
import { HelpTip } from '../common/HelpTip';
import { orgToday } from '../../services/orgDay';
import { canonicalZone, offsetLabel, offsetMinutes } from '../../services/timeZones';
import { ago, FEED_LABEL, FEED_TONE, SourceCard, SourcesManager, type FeedConnector, type FeedState } from './HistorySources';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type Job = {
  id: string; dataType: string; fileName: string; fileSizeKb: number; status: string; totalRecords: number; validRecords: number; warningRecords: number; errorRecords: number;
  createdRecords: number; updatedRecords: number; skippedRecords: number; createdAt: string; createdBy: string; completedAt: string | null; canRollback: boolean; isRolledBack: boolean;
  options?: { overwrite?: boolean; timeZone?: string | null; orgZone?: string; keptExisting?: number };
  summary?: { columns?: string[]; diff: { new: number; updated: number; unchanged: number }; perQueue: { queue: string; firstDay: string; lastDay: string; days: number; intervals: number; contacts: number }[]; quality: { score: number; issues: { severity: string; entity: string; issue: string; impact: string; fix: string }[] } };
};
type JobDetail = Job & { errors: { line: number; message: string }[]; warnings: { line: number; message: string; queue: string; day: string; slot: number; volume: number }[]; sample: { line: number; queue: string; day: string; slot: number; volume: number; ahtSec: number; action: string; status: string; prevVolume: number | null }[] };
type Issue = { id: string; severity: 'ERROR' | 'WARNING' | 'INFO'; entityName: string; issue: string; impactDescription: string; suggestedRemediation: string; createdAt: string };

type Detected<T> = { value: T | null; confidence: 'high' | 'medium' | 'ask'; reason: string };
type Detection = {
  sampleRows: number; dataType: Detected<string>; intervalMinutes: Detected<number>; dateFormat: Detected<string>; queueId: Detected<string>;
  problems: string[]; preview: { queue: string; day: string; time: string; volume: number; aht: number | null }[];
  timeZone?: { offsetInFile: boolean; offsetRows: number; sample: string | null };
  endColumn?: string | null; channel?: { column: string | null; values: { value: string; mapsTo: string | null }[] };
};

const STEPS =['Upload CSV', 'Validate & audit', 'Diff inspection', 'Atomic commit'];
const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'neutral'> = { COMPLETED: 'good', COMPLETED_WITH_WARNINGS: 'warn', READY: 'info', FAILED: 'bad', ROLLED_BACK: 'neutral', IMPORTING: 'info' };
const slot = (s: number) => `${String(Math.floor(s / 4)).padStart(2, '0')}:${String((s % 4) * 15).padStart(2, '0')}`;

export const DataManagementView: React.FC<{ activeSubSection?: string }> = ({ activeSubSection = 'staged-imports' }) => {
  const staged = activeSubSection !== 'data-quality' && activeSubSection !== 'scheduled-syncs';
  const [title, sub] = activeSubSection === 'data-quality'
    ? ['Data Quality', 'Gaps, stale days and unusual numbers in the history your forecasts are built from, with what each one affects and how to fix it.']
    : activeSubSection === 'scheduled-syncs'
      ? ['Data Feeds', 'Where your call numbers come from, and whether each source is still sending.']
      : ['Staged Data Ingestion', 'Every file is checked and compared with what you already have before anything is saved, and a committed import can be rolled back exactly.'];
  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto bg-[#FFFFFF] p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E5E0] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[22px] font-semibold text-[#171717]">{title}</h1>
            {staged && <Pill tone="good">{tx("a.DataManagementView.filesNeverChangeLiveData")}</Pill>}
          </div>
          <p className="text-[13px] text-[#6B6B6B] mt-0.5 max-w-3xl">{sub}</p>
        </div>
        {staged && <Btn onClick={() => download('/data/import-template', 'interval-history-template.csv').catch(() => {})}><Download className="w-3.5 h-3.5" />{tx("a.DataManagementView.downloadCsvTemplate")}</Btn>}
      </div>
      {activeSubSection === 'data-quality' ? <QualityPanel /> : activeSubSection === 'scheduled-syncs' ? <LiveFeedPanel /> : <StagedPanel />}
    </div>
  );
};

// ---------------------------------------------------------------- staged imports

const StagedPanel: React.FC = () => {
  const { can, reloadGroups, reload, setNotice } = useForecast();
  const [step, setStep] = useState(1);
  const [job, setJob] = useState<JobDetail | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const jobs = useApi<Job[]>('/data/imports', [tick]);
  const queues = useApi<Queue[]>('/config/queues');
  const file = useRef<HTMLInputElement>(null);
  const [opts, setOpts] = useState<{ dataType: string; queueId: string; intervalMinutes: number | ''; dateFormat: string }>({ dataType: 'HISTORICAL_VOLUME', queueId: '', intervalMinutes: 15, dateFormat: 'iso' });
  const [picked, setPicked] = useState<{ file: File; det: Detection | null } | null>(null);
  const canImport = can('data:import');
  const { session } = useForecast();
  const orgZone = canonicalZone(session?.tenant?.timezone ?? 'UTC');
  const [zoneChoice, setZoneChoice] = useState<string | null>(null);           // null = the organisation's zone
  const zone = zoneChoice ?? orgZone;
  const [overwrite, setOverwrite] = useState(false);                          // Zoom's default too: leave what is already there
  const [commitOverwrite, setCommitOverwrite] = useState(false);              // the same choice, shown again before saving
  const [background, setBackground] = useState(false);                        // check and save without waiting on this screen
  const working = (jobs.data ?? []).some((j) => j.status === 'VALIDATING' || j.status === 'IMPORTING');
  useEffect(() => { if (!working) return; const t = window.setInterval(() => setTick((n) => n + 1), 4000); return () => window.clearInterval(t); }, [working]);
  const zoneName = (z: string) => `${z.split('/').pop()!.replace(/_/g, ' ')} (${offsetLabel(offsetMinutes(z, new Date()))})`;

  const open = async (id: string, to = 2) => { const j = await api<JobDetail>(`/data/imports/${id}`); setJob(j); setCommitOverwrite(j.options?.overwrite ?? true); setStep(to); };
  /** Reads the start of the file, lets the server work out its settings, and pre-fills the dropdowns. Nothing is uploaded yet. */
  const pick = async (f: File) => {
    setBusy(tx("a.DataManagementView.lookingAt", { name: f.name })); setError('');
    try {
      let sample = await f.slice(0, 256 * 1024).text();
      if (f.size > 256 * 1024) sample = sample.slice(0, sample.lastIndexOf('\n') + 1) || sample;   // drop the cut-off last line
      const det = await api<Detection>('/data/imports/detect', { method: 'POST', body: { fileName: f.name, sample } });
      setOpts({ dataType: det.dataType.value ?? 'HISTORICAL_VOLUME', intervalMinutes: det.intervalMinutes.value ?? '', dateFormat: det.dateFormat.value ?? '', queueId: det.queueId.value ?? '' });
      setPicked({ file: f, det });
    } catch (e: any) { setError(e.message); setPicked({ file: f, det: null }); }   // detection is a convenience: fall back to choosing by hand
    finally { setBusy(''); if (file.current) file.current.value = ''; }
  };
  const upload = async (f: File) => {
    setBusy(`Reading and checking ${f.name} (${(f.size / 1e6).toFixed(1)} MB). A large file can take a minute…`); setError('');
    try {
      const csv = await f.text();
      const j = await api<Job>('/data/imports', { method: 'POST', body: { dataType: opts.dataType, fileName: f.name, csv, queueId: opts.queueId || undefined, intervalMinutes: opts.intervalMinutes || 15, dateFormat: opts.dateFormat || 'iso', timeZone: offsetInFile || zone === orgZone ? undefined : zone, overwrite, background: background || undefined }, timeoutMs: 5 * 60_000 });
      setPicked(null); setTick((t) => t + 1);
      if (background) setNotice({ kind: 'ok', text: `${f.name} is being checked in the background. You can leave this screen; you will get a notification, and it shows in the list below.` });
      else await open(j.id);
    } catch (e: any) { setError(e.message); } finally { setBusy(''); if (file.current) file.current.value = ''; }
  };
  const det = picked?.det ?? null;
  const offsetInFile = !!det?.timeZone?.offsetInFile;
  const needsQueue = !!det && det.queueId.value === null && !opts.queueId;
  const missing = !!picked && (opts.intervalMinutes === '' || opts.dateFormat === '' || needsQueue);
  /** Shows what we found in the file under a dropdown, and warns if the user's choice disagrees with a confident finding. */
  const note = <T,>(d: Detected<T> | undefined, current: T | '') => {
    if (!d || (d.confidence === 'ask' && current !== '')) return null;   // the user has now made the choice we asked for
    const clash = d.confidence === 'high' && d.value !== null && current !== '' && current !== d.value;
    const tone = clash ? 'text-[#8F6200]' : d.confidence === 'high' ? 'text-[#2A7553]' : d.confidence === 'medium' ? 'text-[#8F6200]' : 'text-[#B42318]';
    return <div className={`text-[12px] mt-1 ${tone}`}>{clash ? tx("a.DataManagementView.theFileLooksDifferent", { reason: d.reason }) : `${d.confidence === 'high' ? 'Detected' : d.confidence === 'medium' ? 'Best guess, please confirm' : 'Please choose'}: ${d.reason}`}</div>;
  };
  const commit = async () => {
    if (!job) return;
    setBusy(tx("a.DataManagementView.savingToLiveHistory")); setError('');
    try {
      await api(`/data/imports/${job.id}/commit`, { method: 'POST', body: { overwrite: commitOverwrite, background: background || undefined }, timeoutMs: 5 * 60_000 });
      if (background) { setNotice({ kind: 'ok', text: `${job.fileName} is being saved in the background. You will get a notification when it is done.` }); setJob(null); setStep(1); setTick((t) => t + 1); return; }
      await open(job.id, 4); setTick((t) => t + 1); await reloadGroups(); await reload();
    }
    catch (e: any) { setError(e.message); } finally { setBusy(''); }
  };
  const discard = async () => {
    if (!job) return;
    try { await api(`/data/imports/${job.id}`, { method: 'DELETE' }); setJob(null); setStep(1); setTick((t) => t + 1); } catch (e: any) { setError(e.message); }
  };
  const rollback = async (j: Job) => {
    const reason = prompt(`Why is “${j.fileName}” being rolled back?`);
    if (!reason || reason.trim().length < 3) return;
    try { await api(`/data/imports/${j.id}/rollback`, { method: 'POST', body: { reason: reason.trim() } }); setNotice({ kind: 'ok', text: tx("a.DataManagementView.rolledBackTheHistoryIs", { fileName: j.fileName }) }); setTick((t) => t + 1); }
    catch (e: any) { setError(e instanceof ApiError ? e.message : tx("a.DataManagementView.rollbackFailed")); }
  };

  const noQueues = queues.data?.length === 0;
  return (
    <div className="space-y-6">
      <Card>
        <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-4 overflow-x-auto gap-3">
          {STEPS.map((s, i) => (
            <React.Fragment key={s}>
              <div className="flex items-center gap-3 shrink-0">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-bold ${step > i + 1 || (step === 4 && i === 3) ? (i === 3 ? 'bg-[#2F7D5A] text-white' : 'bg-brand text-white') : step === i + 1 ? 'bg-brand text-white' : 'bg-[#F5F5F2] text-[#6B6B6B]'}`}>{i + 1}</div>
                <span className={`text-[13px] font-semibold ${step === i + 1 ? 'text-[#171717]' : 'text-[#6B6B6B]'}`}>{s}</span>
              </div>
              {i < STEPS.length - 1 && <ArrowRight className="w-4 h-4 text-[#6B6B6B] shrink-0" />}
            </React.Fragment>
          ))}
        </div>
        {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
        {busy && <Busy text={busy} />}

        {step === 1 && (
          <div className="space-y-4">
            {noQueues && <Banner kind="warn">{tx("a.DataManagementView.thereAreNoQueuesYet")}</Banner>}
            <div className="border-2 border-dashed border-[#D6D6D0] rounded-lg p-10 flex flex-col items-center justify-center bg-[#FAFAF8] text-center space-y-3"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && canImport && !busy) pick(f); }}>
              <div className="w-12 h-12 rounded-full bg-white border border-[#E5E5E0] flex items-center justify-center"><UploadCloud className="w-6 h-6 text-[#525252]" /></div>
              <div>
                <div className="text-[14px] font-semibold text-[#171717]">{tx("a.DataManagementView.dropACsvHere")}</div>
                <div className="text-[12px] text-[#6B6B6B] mt-0.5">{tx("a.DataManagementView.columnsQueueDateIntervalE")}</div>
              </div>
              <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); }} />
              {canImport ? <Btn variant="primary" disabled={!!busy} onClick={() => file.current?.click()}>{tx("a.DataManagementView.chooseFile")}</Btn> : <Pill>{tx("a.DataManagementView.youDoNotHavePermission")}</Pill>}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label={tx("a.DataManagementView.timeZoneOfTheFile")} tip={tx("a.DataManagementView.theTimeZoneTheTimes")}>
                <ZoneSelect value={zone} onChange={(z) => setZoneChoice(z === orgZone ? null : z)} disabled={offsetInFile} />
                <div className={`text-[12px] mt-1 ${zone !== orgZone && !offsetInFile ? 'text-[#8F6200]' : 'text-[#6B6B6B]'}`}>
                  {offsetInFile ? `The times in this file say their own offset (for example ${det?.timeZone?.sample ?? '09:15+03:00'}), so that is used.`
                    : zone === orgZone ? tx("a.DataManagementView.organisationDefault") : `Times will be converted from ${zoneName(zone)} to ${zoneName(orgZone)}.`}
                </div>
              </Field>
              <Field label={tx("a.DataManagementView.overwriteExistingData")} tip={tx("a.DataManagementView.noOnlyIntervalsThatHave")}>
                <div className="flex items-center gap-5 py-2 text-[13px] font-normal">
                  <label className="inline-flex items-center gap-2"><input type="radio" name="overwrite" checked={overwrite} onChange={() => setOverwrite(true)} />{tx("a.DataManagementView.yes")}</label>
                  <label className="inline-flex items-center gap-2"><input type="radio" name="overwrite" checked={!overwrite} onChange={() => setOverwrite(false)} />{tx("a.DataManagementView.no")}</label>
                </div>
                <div className="text-[12px] text-[#6B6B6B]">{overwrite ? tx("a.DataManagementView.intervalsThatAlreadyHaveData") : tx("a.DataManagementView.intervalsThatAlreadyHaveData2")}</div>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={background} onChange={(e) => setBackground(e.target.checked)} />Run in the background (for large files): check and save without waiting on this screen</label>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Field label={tx("a.DataManagementView.whatIsInTheFile")}>
                <Select value={opts.dataType} onChange={(e) => setOpts({ ...opts, dataType: e.target.value })}>
                  <option value="HISTORICAL_VOLUME">{tx("a.DataManagementView.intervalHistoryContactsHandleTime")}</option>
                  <option value="ACTUALS">{tx("a.DataManagementView.actualsForRecentDays")}</option>
                </Select>
              </Field>
              <Field label={tx("a.DataManagementView.intervalLength")}><Select value={opts.intervalMinutes} onChange={(e) => setOpts({ ...opts, intervalMinutes: Number(e.target.value) })}>{opts.intervalMinutes === '' && <option value="">{tx("a.DataManagementView.choose")}</option>}<option value={15}>{tx("a.DataManagementView.15Minutes")}</option><option value={30}>{tx("a.DataManagementView.30Minutes")}</option><option value={60}>{tx("a.DataManagementView.60Minutes")}</option></Select>{note(det?.intervalMinutes, opts.intervalMinutes)}</Field>
              <Field label={tx("a.DataManagementView.dateFormat")}><Select value={opts.dateFormat} onChange={(e) => setOpts({ ...opts, dateFormat: e.target.value })}>{opts.dateFormat === '' && <option value="">{tx("a.DataManagementView.choose")}</option>}<option value="iso">2026-03-31</option><option value="mdy">03/31/2026</option><option value="dmy">31/03/2026</option></Select>{note(det?.dateFormat, opts.dateFormat)}</Field>
              <Field label={tx("a.DataManagementView.queue")} hint={det ? undefined : tx("a.DataManagementView.onlyIfTheFileHas")}><Select value={opts.queueId} onChange={(e) => setOpts({ ...opts, queueId: e.target.value })}><option value="">{needsQueue ? tx("a.DataManagementView.chooseAQueue") : tx("a.DataManagementView.useTheQueueColumn")}</option>{queues.data?.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</Select>{note(det?.queueId, opts.queueId)}</Field>
            </div>
            {picked && (
              <div className="rounded border border-[#E5E5E0] bg-[#FAFAF8] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px]"><span className="font-semibold text-[#171717]">{picked.file.name}</span> <span className="text-[#6B6B6B]">· {(picked.file.size / 1e6).toFixed(2)} MB</span></div>
                  <div className="flex items-center gap-2">
                    <Btn onClick={() => setPicked(null)}>{tx("a.DataManagementView.chooseAnotherFile")}</Btn>
                    <Btn variant="primary" disabled={!!busy || missing} onClick={() => upload(picked.file)}>{tx("a.DataManagementView.checkThisFile")}</Btn>
                  </div>
                </div>
                {det?.problems.map((p) => <Banner key={p} kind="warn">{p}</Banner>)}
                {det && det.preview.length > 0 && (
                  <div>
                    <div className="text-[12px] text-[#6B6B6B] mb-1">{tx("a.DataManagementView.firstRowsAsWeWill")}</div>
                    <table className="w-full text-[12px] border border-[#E5E5E0] bg-white">
                      <thead><tr className="text-start text-[#6B6B6B]"><th className="p-1.5">{tx("a.DataManagementView.queue")}</th><th className="p-1.5">{tx("a.DataManagementView.date")}</th><th className="p-1.5">{tx("a.DataManagementView.interval")}</th><th className="p-1.5 text-end">{tx("a.DataManagementView.volume")}</th><th className="p-1.5 text-end">{tx("a.DataManagementView.handleTimeS")}</th></tr></thead>
                      <tbody>{det.preview.map((r, i) => <tr key={i} className="border-t border-[#E5E5E0]"><td className="p-1.5">{r.queue || '–'}</td><td className="p-1.5 font-mono">{r.day}</td><td className="p-1.5 font-mono">{r.time}</td><td className="p-1.5 text-end font-mono">{r.volume}</td><td className="p-1.5 text-end font-mono">{r.aht ?? '–'}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
                {det && det.preview.length > 0 && <div className="text-[12px] text-[#6B6B6B]">{offsetInFile ? tx("a.DataManagementView.timesAreReadWithThe") : zone === orgZone ? `Times are read as ${zoneName(orgZone)}, the organisation's zone.` : `Times are read as ${zoneName(zone)} and saved as ${zoneName(orgZone)}.`}{det.endColumn ? tx("a.DataManagementView.theEndTimeColumnIs", { endColumn: det.endColumn }) : ''}</div>}
                {det?.channel?.column && <div className="text-[12px] text-[#6B6B6B]">{tx("a.DataManagementView.channelColumn", { column: det.channel.column })}{det.channel.values.map((v) => v.mapsTo ? `${v.value} = ${v.mapsTo.toLowerCase()}` : `${v.value} not recognised`).join(', ')}{tx("a.DataManagementView.itIsCheckedAgainstEach")}</div>}
                {missing && <div className="text-[12px] text-[#B42318]">{tx("a.DataManagementView.chooseTheHighlightedSettingsBefore")}</div>}
              </div>
            )}
          </div>
        )}

        {job && (step === 2 || step === 3) && (
          <div className="space-y-4">
            <div className="p-3 bg-[#FAFAF8] rounded border border-[#E5E5E0] flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div><span className="text-[#6B6B6B]">{tx("a.DataManagementView.file")}{' '}</span><span className="font-semibold text-[#171717]">{job.fileName}</span> <span className="text-[#6B6B6B]">· {job.totalRecords.toLocaleString(loc())}{' '}{tx("a.DataManagementView.rowsRead")}</span></div>
              <div className="flex items-center gap-3">
                <span className="text-[#2A7553] font-semibold">{int(job.validRecords)} valid</span>
                <span className="text-[#8F6200] font-semibold">{int(job.warningRecords)}{' '}{tx("a.DataManagementView.toReview")}</span>
                <span className={`font-semibold ${job.errorRecords ? 'text-[#BC3F3F]' : 'text-[#6B6B6B]'}`}>{int(job.errorRecords)} rejected</span>
              </div>
            </div>

            {job.status === 'FAILED' && <Banner kind="err">{(job.summary as any)?.error ?? tx("a.DataManagementView.nothingInThisFileCould")}</Banner>}{(job.options as any)?.commitError && job.status === 'READY' && <Banner kind="err">The last save did not finish: {(job.options as any).commitError}</Banner>}
            {job.errors.length > 0 && (
              <Card title={`Rejected rows (${job.errorRecords.toLocaleString(loc())})`} sub={tx("a.DataManagementView.theseRowsAreSkippedThe")}>
                <Table head={['Line', 'Problem']}>{job.errors.slice(0, 25).map((e, i) => <tr key={i}><td className="p-3 font-mono text-[#6B6B6B]">{e.line}</td><td className="p-3">{e.message}</td></tr>)}</Table>
              </Card>
            )}

            {step === 2 && job.summary && (
              <Card title={tx("a.DataManagementView.qualityAudit")} sub={tx("a.DataManagementView.score100", { score: job.summary.quality.score })}>
                {job.summary.quality.issues.length === 0 ? <p className="text-[13px] text-[#2A7553] flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{tx("a.DataManagementView.noProblemsFound")}</p> : (
                  <div className="space-y-2">{job.summary.quality.issues.map((q, i) => (
                    <div key={i} className="border border-[#E5E5E0] rounded p-3 text-[12px]">
                      <div className="flex items-center gap-2"><Pill tone={q.severity === 'ERROR' ? 'bad' : q.severity === 'WARNING' ? 'warn' : 'info'}>{q.severity}</Pill><span className="font-semibold">{q.entity}</span></div>
                      <div className="mt-1 text-[#171717]">{q.issue}</div><div className="text-[#6B6B6B]">{q.impact} <span className="text-[#525252]">{tx("a.DataManagementView.fix", { fix: q.fix })}</span></div>
                    </div>
                  ))}</div>
                )}
              </Card>
            )}

            {step === 3 && job.summary && (
              <>
                <div className="grid grid-cols-3 gap-4">
                  <DiffBox label={tx("a.DataManagementView.new")} value={job.summary.diff.new} tone="good" sub={tx("a.DataManagementView.rowsAddedToHistory")} />
                  <DiffBox label={tx("a.DataManagementView.changed")} value={job.summary.diff.updated} tone="warn" sub={commitOverwrite ? tx("a.DataManagementView.existingRowsThatWillBe") : tx("a.DataManagementView.existingRowsLeftAsThey")} />
                  <DiffBox label={tx("a.DataManagementView.unchanged")} value={job.summary.diff.unchanged} sub={tx("a.DataManagementView.alreadyInHistorySkipped")} />
                </div>
                {job.status === 'READY' && (
                  <div className="rounded border border-[#E5E5E0] bg-[#FAFAF8] p-3 text-[13px]">
                    <div className="font-semibold text-[#171717]">{tx("a.DataManagementView.overwriteExistingData")}</div>
                    <div className="flex flex-wrap items-center gap-5 mt-1.5">
                      <label className="inline-flex items-center gap-2"><input type="radio" name="commit-overwrite" checked={!commitOverwrite} onChange={() => setCommitOverwrite(false)} />{tx("a.DataManagementView.noAddNewIntervalsOnly")}</label>
                      <label className="inline-flex items-center gap-2"><input type="radio" name="commit-overwrite" checked={commitOverwrite} onChange={() => setCommitOverwrite(true)} />{tx("a.DataManagementView.yesReplaceExistingIntervals")}</label>
                    </div>
                    <div className="text-[12px] text-[#6B6B6B] mt-1">{commitOverwrite
                      ? `${int(job.summary.diff.updated)} intervals that already have different data will be replaced. A roll-back puts the old values back.`
                      : `${int(job.summary.diff.updated)} intervals that already have different data will be left as they are.`}</div>
                    {job.options?.timeZone && job.options.orgZone && job.options.timeZone !== job.options.orgZone && <div className="text-[12px] text-[#8F6200] mt-1">{tx("a.DataManagementView.timesWereReadAs")}{' '}{zoneName(job.options.timeZone)}{' '}{tx("a.DataManagementView.andConvertedTo")}{' '}{zoneName(job.options.orgZone)}.</div>}
                  </div>
                )}
                <Table head={['Queue', 'From', 'To', 'Days', 'Intervals', 'Contacts']} right={[3, 4, 5]}>
                  {job.summary.perQueue.map((p) => <tr key={p.queue}><td className="p-3 font-medium">{p.queue}</td><td className="p-3">{dayYear(p.firstDay)}</td><td className="p-3">{dayYear(p.lastDay)}</td><td className="p-3 text-end font-mono">{p.days}</td><td className="p-3 text-end font-mono">{int(p.intervals)}</td><td className="p-3 text-end font-mono">{int(p.contacts)}</td></tr>)}
                </Table>
                <Card title={tx("a.DataManagementView.sampleOfWhatWillChange")} sub={tx("a.DataManagementView.changedRowsFirst")}>
                  <Table head={['Line', 'Queue', 'Day', 'Time', 'Contacts', 'Was', 'Handle time', 'Action']} right={[4, 5, 6]}>
                    {job.sample.map((r) => (
                      <tr key={r.line}><td className="p-3 font-mono text-[#6B6B6B]">{r.line}</td><td className="p-3">{r.queue}</td><td className="p-3">{r.day}</td><td className="p-3 font-mono">{slot(r.slot)}</td>
                        <td className="p-3 text-end font-mono">{r.volume}</td><td className="p-3 text-end font-mono text-[#6B6B6B]">{r.prevVolume ?? '–'}</td><td className="p-3 text-end font-mono">{r.ahtSec}s</td>
                        <td className="p-3"><Pill tone={r.action === 'NEW' ? 'good' : r.action === 'UPDATE' ? 'warn' : 'neutral'}>{r.action === 'UPDATE' ? 'CHANGE' : r.action}</Pill></td></tr>
                    ))}
                  </Table>
                </Card>
                {job.warnings.length > 0 && <Banner kind="warn">{job.warningRecords.toLocaleString(loc())}{' '}{tx("a.DataManagementView.rowsLookUnusualForExample")}{' '}{job.warnings[0].message.toLowerCase()} on {job.warnings[0].queue}, {job.warnings[0].day}{tx("a.DataManagementView.theyAreStillImported")}</Banner>}
              </>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[#E5E5E0]">
              <div className="flex gap-2">
                <Btn onClick={() => { setJob(null); setStep(1); }}>{tx("a.DataManagementView.backToUpload")}</Btn>
                {job.status === 'READY' && canImport && <Btn onClick={discard}>{tx("a.DataManagementView.discardThisFile")}</Btn>}
              </div>
              {job.status === 'READY' && (step === 2
                ? <Btn variant="primary" onClick={() => setStep(3)}>{tx("a.DataManagementView.continueToDiff")}{' '}<ArrowRight className="w-3.5 h-3.5" /></Btn>
                : canImport && <Btn variant="success" disabled={!!busy} onClick={commit}>{job.summary ? (commitOverwrite && job.summary.diff.updated > 0 ? `Add ${int(job.summary.diff.new)} and replace ${int(job.summary.diff.updated)}` : `Add ${int(job.summary.diff.new)} new intervals`) : tx("a.DataManagementView.authorizeCommitToHistory")}</Btn>)}
            </div>
          </div>
        )}

        {job && step === 4 && (
          <div className="p-8 text-center space-y-3 bg-[#EAF5EF] border border-[#2F7D5A]/20 rounded-lg">
            <div className="w-12 h-12 rounded-full bg-[#2F7D5A] text-white flex items-center justify-center mx-auto"><Check className="w-6 h-6" /></div>
            <h3 className="text-[16px] font-bold text-[#2A7553]">{tx("a.DataManagementView.committedToLiveHistory")}</h3>
            <p className="text-[12px] text-[#2A7553]/90 max-w-md mx-auto">{int(job.createdRecords)}{' '}{tx("a.DataManagementView.rowsAdded")}{' '}{int(job.updatedRecords)}{' '}{tx("a.DataManagementView.replaced")}{' '}{int(job.skippedRecords)} skipped{job.options?.keptExisting ? ` (${int(job.options.keptExisting)} existing intervals left as they were)` : ''}. It is recorded in the audit trail and can be rolled back below.</p>
            <Btn variant="primary" className="mx-auto" onClick={() => { setJob(null); setStep(1); }}>{tx("a.DataManagementView.importAnotherFile")}</Btn>
          </div>
        )}
      </Card>

      <Card title={tx("a.DataManagementView.recentImports")} sub={tx("a.DataManagementView.newestFirstRollBackOnly")}>
        {jobs.data === null ? (jobs.error ? <LoadFailed what="past imports" error={jobs.error} reload={jobs.reload} /> : <Waiting what="past imports" shape="table" reload={jobs.reload} />) : jobs.data.length === 0 ? <Empty title={tx("a.DataManagementView.noImportsYet")}>{tx("a.DataManagementView.uploadAFileAboveTo")}</Empty> : (
          <Table head={['File', 'Type', 'Rows', 'Result', 'When', 'By', 'Status', '']} right={[2]}>
            {jobs.data?.map((j) => (
              <tr key={j.id}>
                <td className="p-3 font-semibold"><span className="inline-flex items-center gap-2"><FileText className="w-3.5 h-3.5 text-[#6B6B6B]" />{j.fileName}</span></td>
                <td className="p-3 text-[12px]">{j.dataType === 'HISTORICAL_VOLUME' ? tx("a.DataManagementView.intervalHistory") : j.dataType.replace(/_/g, ' ').toLowerCase()}</td>
                <td className="p-3 text-end font-mono">{int(j.validRecords + j.warningRecords)}</td>
                <td className="p-3 text-[12px] text-[#525252]">{j.completedAt ? `${int(j.createdRecords)} new · ${int(j.updatedRecords)} changed` : j.errorRecords ? `${int(j.errorRecords)} rejected` : ''}</td>
                <td className="p-3 text-[12px] text-[#6B6B6B] whitespace-nowrap">{when(j.createdAt)}</td><td className="p-3 text-[12px]">{j.createdBy}</td>
                <td className="p-3"><Pill tone={STATUS_TONE[j.status] ?? 'neutral'}>{j.status.replace(/_/g, ' ').toLowerCase()}</Pill></td>
                <td className="p-3 text-end whitespace-nowrap">
                  {j.status === 'READY' && <button className="text-[12px] font-semibold underline" onClick={() => open(j.id)}>{tx("a.DataManagementView.review")}</button>}
                  {j.canRollback && !j.isRolledBack && can('data:rollback') && <button className="text-[12px] font-semibold text-[#BC3F3F] inline-flex items-center gap-1" onClick={() => rollback(j)}><RotateCcw className="w-3 h-3" />{tx("a.DataManagementView.rollBack")}</button>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {canImport && <ContactResults />}
    </div>
  );
};

const DiffBox: React.FC<{ label: string; value: number; sub: string; tone?: 'good' | 'warn' }> = ({ label, value, sub, tone }) => (
  <div className="p-4 bg-[#FAFAF8] rounded-lg border border-[#E5E5E0]">
    <div className="text-[11px] font-semibold text-[#6B6B6B] uppercase tracking-wider">{label}</div>
    <div className={`text-[24px] font-bold tabular-nums font-mono mt-1 ${tone === 'good' ? 'text-[#2A7553]' : tone === 'warn' ? 'text-[#8F6200]' : 'text-[#171717]'}`}>{int(value)}</div>
    <div className="text-[11px] text-[#6B6B6B]">{sub}</div>
  </div>
);

// ---------------------------------------------------------------- data quality

const QualityPanel: React.FC = () => {
  const q = useApi<Issue[]>('/data/quality');
  const cov = useApi<{ queueId: string; name: string; firstDay: string | null; lastDay: string | null; days: number; intervals: number; missingIntervals: number }[]>('/data/coverage');
  return (
    <div className="space-y-6">
      <Card title={tx("a.DataManagementView.historyCoverage")} sub={tx("a.DataManagementView.whatIsInLiveInterval")}>
        {cov.data === null ? (cov.error ? <LoadFailed what="history coverage" error={cov.error} reload={cov.reload} /> : <Waiting what="history coverage" shape="table" reload={cov.reload} />) : cov.data.length === 0 ? <Empty title={tx("a.DataManagementView.noQueuesYet")} /> : (
          <Table head={['Queue', 'From', 'To', 'Days', 'Intervals', 'Missing inside range']} right={[3, 4, 5]}>
            {cov.data?.map((c) => <tr key={c.queueId}><td className="p-3 font-medium">{c.name}</td><td className="p-3">{c.firstDay ? dayYear(c.firstDay) : '–'}</td><td className="p-3">{c.lastDay ? dayYear(c.lastDay) : '–'}</td><td className="p-3 text-end font-mono">{c.days}</td><td className="p-3 text-end font-mono">{int(c.intervals)}</td><td className="p-3 text-end font-mono">{c.missingIntervals ? int(c.missingIntervals) : '–'}</td></tr>)}
          </Table>
        )}
      </Card>
      <Card title={tx("a.DataManagementView.issuesFound")} sub={tx("a.DataManagementView.liveChecksOnHistoryPlus")}>
        {q.error && <Banner kind="err">{q.error}</Banner>}
        {q.data === null ? (q.error ? <LoadFailed what="the data-quality check" error={q.error} reload={q.reload} /> : <Waiting what="the data-quality check" shape="table" reload={q.reload} />) : q.data.length === 0 ? <p className="text-[13px] text-[#2A7553] flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{tx("a.DataManagementView.noDataQualityIssues")}</p> : (
          <div className="space-y-2">{q.data?.map((i) => (
            <div key={i.id} className="border border-[#E5E5E0] rounded p-3 text-[12px]">
              <div className="flex items-center gap-2"><Pill tone={i.severity === 'ERROR' ? 'bad' : i.severity === 'WARNING' ? 'warn' : 'info'}>{i.severity}</Pill><span className="font-semibold">{i.entityName}</span></div>
              <div className="mt-1">{i.issue}</div><div className="text-[#6B6B6B]">{i.impactDescription} <span className="text-[#525252]">{tx("a.DataManagementView.fix2", { suggestedRemediation: i.suggestedRemediation })}</span></div>
            </div>
          ))}</div>
        )}
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------- live feed

// ---------------------------------------------------------------- data feeds

type FeedStatus = {
  lateAfterMin: number; closedNow: boolean; timezone: string;
  direct: { state: FeedState; lastReceivedAt: string | null; lastAttemptAt: string | null; accepted24h: number; rejected24h: number };
  connectors: FeedConnector[];
  recent: { receivedAt: string; source: string; rowsReceived: number; rowsAccepted: number; rowsRejected: number }[];
  rejects: { receivedAt: string; source: string; queue: string; rowIndex: number; message: string }[];
};
const SOURCE_LABEL: Record<string, string> = { API: 'HTTPS', NATS: 'Message bus' };
const LATE_CHOICES = [15, 30, 60, 120, 240, 480];

const CopyBox: React.FC<{ label: string; text: string; block?: boolean }> = ({ label, text, block }) => {
  const [done, setDone] = useState(false);
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div className="text-[11px] font-semibold text-[#6B6B6B] uppercase tracking-wider">{label}</div>
        <button className="text-[12px] underline text-[#525252]" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? tx("a.DataManagementView.copied") : tx("a.DataManagementView.copy")}</button>
      </div>
      {block ? <pre className="bg-[#FAFAF8] border border-[#E5E5E0] rounded p-2 font-mono text-[12px] overflow-x-auto">{text}</pre>
        : <code className="block bg-[#FAFAF8] border border-[#E5E5E0] rounded p-2 font-mono text-[12px] break-all">{text}</code>}
    </div>
  );
};

type Coverage = { queueId: string; name: string; firstDay: string | null; lastDay: string | null; days: number; missingIntervals: number };

/** What the sources have added up to: how many queues can be forecast, and what in the history needs a look. */
const HistorySummary: React.FC<{ coverage: Coverage[]; go: (section: string, module?: any) => void }> = ({ coverage, go }) => {
  const today = orgToday();
  const withData = coverage.filter((c) => c.days > 0);
  const enough = coverage.filter((c) => c.days >= 28).length;
  const gaps = coverage.filter((c) => c.missingIntervals > 0).length;
  const ahead = withData.filter((c) => (c.lastDay as string) > today).length;
  const newest = withData.map((c) => ((c.lastDay as string) > today ? today : c.lastDay as string)).sort().pop() ?? null;
  const Fact: React.FC<{ label: string; value: React.ReactNode; warn?: boolean; action?: { label: string; onClick: () => void } }> = ({ label, value, warn, action }) => (
    <div className="px-4 py-3 space-y-0.5">
      <div className="text-[12px] text-[#6B6B6B]">{label}</div>
      <div className={`text-[15px] font-semibold ${warn ? 'text-[#8F6200]' : ''}`}>{value}</div>
      {action && <button type="button" className="text-[12px] underline text-[#525252]" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="text-[14px] font-semibold">{tx("a.DataManagementView.forecastHistory")}</div>
      <div className="rounded-lg border border-[#E5E5E0] bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E0] rtl:divide-x-reverse">
        <Fact label="Queues with 4 weeks or more" value={`${enough} of ${coverage.length}`} warn={enough < coverage.length} />
        <Fact label="Newest day" value={newest ? dayYear(newest) : 'No history yet'} />
        <Fact label="Queues with gaps" value={gaps} warn={gaps > 0} action={gaps > 0 ? { label: 'See the gaps', onClick: () => go('data-quality', 'data-management') } : undefined} />
        <Fact label="Queues with days after today" value={ahead} warn={ahead > 0} action={ahead > 0 ? { label: 'See the imports', onClick: () => go('staged-imports', 'data-management') } : undefined} />
      </div>
    </div>
  );
};

const LiveFeedPanel: React.FC = () => {
  const { session, can, go, setNotice } = useForecast();
  const [tick, setTick] = useState(0);
  const status = useApi<FeedStatus>('/data/ingest/status', [tick]);
  const queues = useApi<Queue[]>('/config/queues');
  const [itOpen, setItOpen] = useState(false);
  const cov = useApi<Coverage[]>('/data/coverage', [tick]);
  const showPush = () => { setItOpen(true); setTimeout(() => document.getElementById('it-details')?.scrollIntoView({ behavior: 'smooth' }), 0); };
  const [msg, setMsg] = useState('');
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const canEdit = can('data:import');

  React.useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);   // keep "last data" honest while the page stays open

  const example = JSON.stringify({ rows: [{ queue: queues.data?.[0]?.name ?? 'Support Voice', day: new Date().toISOString().slice(0, 10), time: '09:15', volume: 42, ahtSec: 310 }] }, null, 2);
  const body = msg || example;
  const runCheck = async () => {
    setChecking(true); setCheck(null);
    try {
      const r = await api<{ accepted: number; errors: { index: number; message: string }[] }>('/data/ingest/check', { method: 'POST', body: JSON.parse(body) });
      setCheck(r.errors.length
        ? { ok: false, text: `${r.accepted} row${r.accepted === 1 ? '' : 's'} would be saved. ${r.errors.length} would be rejected: ${r.errors.slice(0, 5).map((e) => `row ${e.index + 1}: ${e.message}`).join('; ')}` }
        : { ok: true, text: `This message is fine: ${r.accepted} row${r.accepted === 1 ? '' : 's'} would be saved. Nothing was saved just now.` });
    } catch (e: any) { setCheck({ ok: false, text: e instanceof SyntaxError ? 'That is not valid JSON. Check the brackets and quotes.' : e.message }); }
    finally { setChecking(false); }
  };
  const saveLate = async (n: number) => {
    try { await api('/data/ingest/settings', { method: 'PUT', body: { lateAfterMin: n } }); setNotice({ kind: 'ok', text: tx("a.DataManagementView.feedsAreNowMarkedLate", { n }) }); setTick((t) => t + 1); }
    catch (e: any) { setNotice({ kind: 'err', text: e.message }); }
  };

  const s = status.data;
  const choices = s && !LATE_CHOICES.includes(s.lateAfterMin) ? [...LATE_CHOICES, s.lateAfterMin].sort((a, b) => a - b) : LATE_CHOICES;
  return (
    <div className="space-y-6">
      {status.error && <Banner kind="err">{status.error}</Banner>}

      {!s ? (status.error ? <LoadFailed what="the feed status" error={status.error} reload={status.reload} /> : <Waiting what="the feed status" shape="cards" reload={status.reload} />) : (
        <SourcesManager connectors={s.connectors} timezone={s.timezone} onShowPush={showPush} onChanged={() => setTick((t) => t + 1)}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2 text-[12px] text-[#6B6B6B]">
              {s.closedNow && <span className="me-auto">{tx("a.DataManagementView.allQueuesAreClosedRight")}</span>}
              <span>{tx("a.DataManagementView.markASourceLateAfter")}</span>
              <Select className="!w-auto !py-1 !text-[12px]" aria-label={tx("a.DataManagementView.markASourceLateAfter")} value={s.lateAfterMin} disabled={!canEdit} onChange={(e) => saveLate(Number(e.target.value))}>{choices.map((n) => <option key={n} value={n}>{n < 60 ? `${n} minutes` : `${n / 60} hour${n === 60 ? '' : 's'}`}</option>)}</Select>
              <span>without data<HelpTip title="When a source is late" text="Only time when a queue is open counts (set opening hours per queue in WFM Groups). Scheduled sources are late after twice their schedule." /></span>
            </div>
          }
          phoneCard={
            <SourceCard icon={<Radio className="w-4 h-4" />} kindLabel="Pushed to us" name="Direct feed" state={s.direct.state} lastData={s.direct.lastReceivedAt}
              detail={s.direct.accepted24h || s.direct.rejected24h ? <div>{int(s.direct.accepted24h)} saved{s.direct.rejected24h > 0 && <span className="text-[#8F6200] font-semibold"> · {int(s.direct.rejected24h)} rejected</span>}{' '}{tx("a.DataManagementView.inTheLast24Hours")}</div> : <div className="text-[#6B6B6B]">{tx("a.DataManagementView.yourPhoneSystemSendsEach")}</div>}
              hint={s.direct.state === 'WAITING' ? tx("a.DataManagementView.giveYourItTeamThe") : null}
              action={{ label: tx("a.DataManagementView.addressAndTest"), onClick: showPush }} />
          } />
      )}
      {cov.data && <HistorySummary coverage={cov.data} go={go} />}

      {s && s.rejects.length > 0 && (
        <Card title={tx("a.DataManagementView.rowsTurnedAway")} sub={tx("a.DataManagementView.rowsTheFeedReceivedBut")}>
          <Table head={['When', 'Via', 'Queue', 'Row', 'Why']}>
            {s.rejects.map((r, i) => <tr key={i}><td className="p-3 whitespace-nowrap">{when(r.receivedAt)}</td><td className="p-3">{SOURCE_LABEL[r.source] ?? r.source}</td><td className="p-3">{r.queue || '–'}</td><td className="p-3 font-mono">{r.rowIndex + 1}</td><td className="p-3">{r.message}</td></tr>)}
          </Table>
        </Card>
      )}

      {s && s.recent.length > 0 && (
        <Card title={tx("a.DataManagementView.recentMessages")} sub={tx("a.DataManagementView.theLast10MessagesThe")}>
          <Table head={['When', 'Via', 'Rows sent', 'Saved', 'Rejected']} right={[2, 3, 4]}>
            {s.recent.map((r, i) => <tr key={i}><td className="p-3 whitespace-nowrap">{when(r.receivedAt)}</td><td className="p-3">{SOURCE_LABEL[r.source] ?? r.source}</td><td className="p-3 text-end font-mono">{int(r.rowsReceived)}</td><td className="p-3 text-end font-mono">{int(r.rowsAccepted)}</td><td className="p-3 text-end font-mono">{r.rowsRejected ? int(r.rowsRejected) : '–'}</td></tr>)}
          </Table>
        </Card>
      )}

      <div id="it-details"><Card title={tx("a.DataManagementView.forYourItTeam")} sub={tx("a.DataManagementView.howThePhoneSystemSends")}
        actions={<Btn onClick={() => setItOpen((o) => !o)}>{itOpen ? tx("a.DataManagementView.hideDetails") : tx("a.DataManagementView.showDetails")}</Btn>}>
        {itOpen && (
          <div className="space-y-4 text-[13px]">
            <CopyBox label={tx("a.DataManagementView.httpsPost")} text="/api/v1/data/ingest" />
            <p className="text-[12px] text-[#6B6B6B] -mt-2">{tx("a.DataManagementView.sendItWithAnApi")}{' '}<button className="underline" onClick={() => go('api-access', 'administration')}>{tx("a.DataManagementView.apiSingleSignOn")}</button>.</p>
            <CopyBox label={tx("a.DataManagementView.messageBusSubjectNats")} text={`wfm.${session.tenant.id}.ingest.interval`} />
            <div>
              <div className="text-[11px] font-semibold text-[#6B6B6B] uppercase tracking-wider mb-1">{tx("a.DataManagementView.messageBodyAndAWay")}</div>
              <textarea className="w-full h-44 bg-[#FAFAF8] border border-[#E5E5E0] rounded p-2 font-mono text-[12px]" value={body} onChange={(e) => { setMsg(e.target.value); setCheck(null); }} spellCheck={false} />
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <Btn variant="primary" disabled={checking || !canEdit} onClick={runCheck}>{tx("a.DataManagementView.checkThisMessage")}</Btn>
                <Btn onClick={() => { navigator.clipboard?.writeText(body); }}>{tx("a.DataManagementView.copy")}</Btn>
                {msg && <Btn onClick={() => { setMsg(''); setCheck(null); }}>{tx("a.DataManagementView.resetToTheExample")}</Btn>}
                {checking && <Busy text="Checking…" />}
              </div>
              {check && <div className="mt-2"><Banner kind={check.ok ? 'ok' : 'err'}>{check.text}</Banner></div>}
            </div>
            <p className="text-[12px] text-[#6B6B6B]">{tx("a.DataManagementView.upTo5000Rows")}</p>
            <p className="text-[12px] text-[#6B6B6B]">If your times are not in the organisation’s time zone, add <code>"timeZone": "UTC"</code> (or another zone name) beside <code>rows</code>. Leave <code>abandoned</code> out if you do not have it; send 0 only when nobody abandoned.</p>
          </div>
        )}
      </Card></div>
    </div>
  );
};
