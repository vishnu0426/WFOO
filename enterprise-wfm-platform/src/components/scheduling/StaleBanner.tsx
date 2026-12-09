/**
 * The warning on a schedule whose forecast has moved on. It says how much the demand changed and how well the shifts as they stand would
 * cover it, and offers to build a new draft from the same settings on the forecast that is published now. The old schedule is kept.
 */
import React, { useState } from 'react';
import { api, ScheduleVersion } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn } from '../forecasting/ui';

import { t as tr } from '../../i18n';
import { loc } from '../../i18n/locale';
type Change = { available: boolean; forecastName?: string; builtHours?: number | null; nowHours?: number; changePercent?: number | null; coverageBefore?: number | null; coverageNow?: number; material?: boolean };
type Result = { kind: 'VERSION'; version: ScheduleVersion; note: string | null } | { kind: 'JOB'; job: { id: string }; note: string | null };

export const StaleBanner: React.FC<{ version: ScheduleVersion; reload: (selectId?: string) => Promise<void> | void; go: (sub: string) => void; showQualityLink?: boolean; /** one slim line with the detail behind "Why" */ compact?: boolean }> = ({ version, reload, go, showQualityLink, compact }) => {
  const { can, setNotice } = useForecast();
  const stale = !!version.stale && version.stale.length > 0;
  const change = useApi<Change>(stale ? `/scheduling/versions/${version.id}/forecast-change` : null, [version.id, version.rev]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!stale) return null;
  const c = change.data;
  const regenerate = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<Result>(`/scheduling/versions/${version.id}/regenerate`, { method: 'POST', body: {} });
      if (r.kind === 'VERSION') { setNotice({ kind: 'ok', text: `Built ${r.version.name} on ${c?.forecastName ?? 'the current forecast'}. ${r.note ?? ''} The earlier schedule is kept.`.replace('  ', ' ') }); await reload(r.version.id); }
      else { setNotice({ kind: 'info', text: `${r.note ?? ''} A long schedule is being built in the background: follow it in Generate Schedule.`.trim() }); go('generate-schedule'); }
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const up = (c?.changePercent ?? 0) > 0;
  if (compact) {
    const short = c?.available && c.changePercent != null ? (Math.abs(c.changePercent) < 0.1 ? 'Demand is about the same as when it was built.' : `Demand is ${Math.abs(c.changePercent)}% ${up ? 'higher' : 'lower'} than when it was built${c.coverageNow != null ? `; these shifts cover ${c.coverageNow}% of it` : ''}.`) : (version.stale![0] ?? '');
    return (
      <div role="status" data-testid="stale-banner" className="relative flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[#EBDDB6] bg-[#FBF3DF] px-3 py-1.5 text-[12px] text-[#6B4B00]">
        <span className="font-semibold">{tr("a.StaleBanner.mayBeOutOfDate")}</span>
        <span className="min-w-0 flex-1 truncate" title={short}>{short}</span>
        {can('schedule:generate') && <Btn variant="primary" disabled={busy} onClick={regenerate}>{busy ? tr("a.StaleBanner.building") : tr("a.StaleBanner.regenerate")}</Btn>}
        <details className="group">
          <summary className="cursor-pointer list-none underline">{tr("a.StaleBanner.why")}</summary>
          <div className="absolute end-2 top-full z-40 mt-1 w-[420px] rounded-lg border border-[#E5E5E0] bg-white p-3 text-[12px] text-[#171717] shadow-lg">
            <div>{version.stale!.join(' ')}</div>
            {c?.available && c.builtHours != null && <div className="mt-1 text-[#525252]">{Math.round(c.builtHours).toLocaleString(loc('en-US'))}{' '}{tr("a.StaleBanner.hThen")}{' '}{Math.round(c.nowHours ?? 0).toLocaleString(loc('en-US'))}{' '}{tr("a.StaleBanner.hNow")}{c.forecastName ? ` on ${c.forecastName}` : ''}.{!c.material && tr("a.StaleBanner.aSmallChangeYouMay")}</div>}
            <div className="mt-1 text-[#525252]">{tr("a.StaleBanner.regenerateBuildsANewDraft")}</div>
            {showQualityLink && <button className="mt-1 underline" onClick={() => go('schedule-quality')}>{tr("a.StaleBanner.seeScheduleQuality")}</button>}
            {err && <div className="mt-1 text-[#BC3F3F]">{err}</div>}
          </div>
        </details>
      </div>
    );
  }
  return (
    <Banner kind="warn">
      <div><span className="font-semibold">{tr("a.StaleBanner.thisScheduleMayBeOut")}</span> {version.stale!.join(' ')}</div>
      {c?.available && c.changePercent != null && c.builtHours != null && (
        <div className="mt-1 text-[13px]">
          {Math.abs(c.changePercent) < 0.1 ? tr("a.StaleBanner.theDemandIsAboutThe") : <>{tr("a.StaleBanner.demandIs")}{' '}<b>{Math.abs(c.changePercent)}% {up ? 'higher' : 'lower'}</b>{' '}{tr("a.StaleBanner.thanWhenItWasBuilt")}</>}
          {' '}({Math.round(c.builtHours).toLocaleString(loc('en-US'))}{' '}{tr("a.StaleBanner.hThen")}{' '}{Math.round(c.nowHours ?? 0).toLocaleString(loc('en-US'))}{' '}{tr("a.StaleBanner.hNow")}{c.forecastName ? ` on ${c.forecastName}` : ''}).
          {c.coverageBefore != null && c.coverageNow != null && <>{' '}{tr("a.StaleBanner.theseShiftsWouldCover")}{' '}<b>{c.coverageNow}%</b>{' '}{tr("a.StaleBanner.ofIt")}{c.coverageNow !== c.coverageBefore ? tr("a.StaleBanner.whenBuilt", { coverageBefore: c.coverageBefore }) : ''}.</>}
          {!c.material && tr("a.StaleBanner.thatIsASmallChange")}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {can('schedule:generate') && <Btn variant="primary" disabled={busy} onClick={regenerate}>{busy ? tr("a.StaleBanner.building") : tr("a.StaleBanner.regenerateOnTheNewForecast")}</Btn>}
        {showQualityLink && <button className="underline text-[13px]" onClick={() => go('schedule-quality')}>{tr("a.StaleBanner.seeScheduleQuality")}</button>}
        <span className="text-[12px] text-[#525252]">{tr("a.StaleBanner.buildsANewDraftWith")}</span>
      </div>
      {err && <div className="mt-1 text-[#BC3F3F] text-[13px]">{err}</div>}
    </Banner>
  );
};
