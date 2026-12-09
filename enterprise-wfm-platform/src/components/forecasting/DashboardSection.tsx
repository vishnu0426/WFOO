/**
 * Forecast Dashboard: the reference screen (header, toolbar, six-figure strip, two recharts charts, interval table) wired to the
 * gateway. Rows come from /forecast/versions/:id/data (forecast, likely range, required staff) with actuals, last week's volume
 * and scheduled staff added by the gateway. Click a point on the volume chart to see how that number is worked out.
 */
import { Waiting } from '../common/loading';
import React, { useEffect, useMemo, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Calculator, Download, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { addDays, api, isNew, STATUS_LABEL, type Bucket, type DataResp, dayName, dec, fmtDate, int, lean, MODEL_LABEL, pct, slotLabel } from "../../services/api";
import { useForecast } from "../../services/forecastStore";
import { fitsBuckets, hhmm, shiftWall } from "../../services/zoneShift";
import { myZone, useViewZone } from "../../services/viewZone";
import { useApi, useVersionFull } from "./hooks";
import { TracePanel, useTrace } from "./Trace";
import { useVersionActions } from "./useVersionActions";
import { Confirm } from "../configuration/groups/shared";
import { UsageNote, type Usage } from "./UsageNote";
import { ChartTooltip } from "./ChartTooltip";
import { Banner, Busy, Empty } from "./ui";
import { ContextBar } from "./ContextBar";
import { useAccuracyHeadline } from "./AccuracyHeadline";
import { ACCURACY_LABEL, OTHER_MEASURES, accuracySub, accuracyTone, accuracyValue } from "../../services/accuracyTerms";
import { ChartSection } from "./ChartSection";
import { PER_BUCKET, isFlat, resolveWindow, spanDays as span, type Grain } from "../../services/forecastView";
import { DateField, Metric, OutlineButton, PageHeader, PrimaryButton, Section, Select, StatusPill, Toolbar } from "../wfm/app-shell";

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
export function DashboardSection() {
  const { groups, group, setGroupId, versions, version, setVersionId, kind, setKind, can, go, reload, setNotice, view } = useForecast();
  const act = useVersionActions();
  const [withdrawing, setWithdrawing] = useState(false);
  const usage = useApi<Usage>(withdrawing && version ? `/forecast/versions/${version.id}/usage` : null, [withdrawing, version?.id]);
  const { full } = useVersionFull(version);
  const [pin, setPin] = useState<number | null>(null); // the chart point being explained
  const [busy, setBusy] = useState(false);
  // date range, interval and queue are the shared selection (kept between visits and across the Forecasting pages); a new forecast opens on today when it covers today, else its first day
  const range = view?.range ?? "Day", queueId = view?.queueId ?? "";
  const win = useMemo(() => (version && view ? resolveWindow(view, version, kind) : null), [version, view, kind]);

  const res = useApi<DataResp>(
    version && win ? `/forecast/versions/${version.id}/data?grain=${win.grain}&from=${win.from}&to=${win.to}${queueId ? `&queueId=${queueId}` : ""}` : null,
    [version?.rev, version?.status],
  );
  const buckets: Bucket[] = res.data?.buckets ?? [];
  useEffect(() => { setPin(null); }, [win?.from, win?.to, win?.grain, queueId, version?.id]);

  const single = !!win && win.from === win.to;
  // reading interval times on the viewer's own clock: only for 15, 30 and 60 minute intervals, and only when each bucket still starts on a bucket boundary there
  const wantMine = useViewZone() === "mine";
  const mine = myZone(), gz = group?.timezone ?? mine;
  const bucketMin = (PER_BUCKET[win?.grain ?? ""] ?? 0) * 15;
  const windowDays = useMemo(() => [...new Set(buckets.map((b) => b.day).filter(Boolean))], [buckets]);
  const zoneShift = wantMine && bucketMin > 0 && mine !== gz && fitsBuckets(windowDays, gz, mine, bucketMin);
  const zoneBlocked = wantMine && bucketMin > 0 && mine !== gz && !zoneShift;
  const clock = (b: Bucket) => { const w = shiftWall(b.day, b.slot * 15, gz, mine); return { day: w.day, text: hhmm(w.minutes) }; };
  const shortDay = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(loc('en'), { month: "short", day: "numeric" });
  // chart labels: "Sep 24" for days, "Week of Sep 21", "Sep 2026", a time of day for one day, "Sep 25 14:00" across several days
  const label = (b: Bucket) => (b.period
    ? (win?.grain === "month" ? new Date(b.period + "-01T00:00:00").toLocaleDateString(loc('en'), { month: "short", year: "numeric" }) : `Week of ${shortDay(b.period)}`)
    : win?.grain === "day" ? shortDay(b.day) : zoneShift ? (single && clock(b).day === win?.from ? clock(b).text : `${shortDay(clock(b).day)} ${clock(b).text}`) : single ? slotLabel(b.slot) : `${shortDay(b.day)} ${slotLabel(b.slot)}`);
  // table labels: the full weekday and date for a day ("Thu, Sep 24"), otherwise the same as the chart
  const rowLabel = (b: Bucket) => (!b.period && win?.grain === "day" ? dayName(b.day) : label(b));
  const firstCol = win?.grain === "day" ? "Day" : win?.grain === "week" ? "Week" : win?.grain === "month" ? "Month" : "Interval";
  const intraday = !!PER_BUCKET[win?.grain ?? ""];
  // required and scheduled people exist per time of day (any forecast) and per day of a short-term forecast; not for the days of a long-term one
  const staffCols = kind === "SHORT" || intraday;
  // one row per interval, in the shape the reference charts and table expect
  const all = useMemo(() => buckets.map((b) => ({
    time: label(b), rowLabel: rowLabel(b), historical: b.lastWeek ?? null, forecast: b.volume, actual: b.actual ?? null, upper: b.p90, lower: b.p10, aht: Math.round(b.aht),
    days: b.days ?? null, requiredStaff: b.required ?? null, scheduledStaff: b.scheduled ?? null, sla: b.sl, occupancy: b.occ, edited: b.edited, b,
  })), [buckets, win?.grain, single, zoneShift, mine, gz]);
  // a single day shows the busy hours (like the reference), not the quiet overnight intervals; the six figures still count every interval
  const data = useMemo(() => {
    if (!single || !PER_BUCKET[win?.grain ?? ""]) return all;
    const peak = Math.max(0, ...all.map((d) => d.forecast));
    const t = Math.max(1, peak * 0.06);                                // the window follows the forecast, not stray overnight actuals
    const active = (d: (typeof all)[number]) => d.forecast >= t;
    const first = all.findIndex(active);
    const last = all.length - 1 - [...all].reverse().findIndex(active);
    return first < 0 ? all : all.slice(first, last + 1);
  }, [all, single, win?.grain]);

  // x-axis labels: on the hour for a single day (every 2 hours when the day is long), automatic for several days
  const xTicks = useMemo(() => {
    if (!single || !PER_BUCKET[win?.grain ?? ""]) return undefined;
    const perHour = 4 / PER_BUCKET[win!.grain];
    const step = data.length / perHour > 14 ? 2 : 1;
    const t = data.filter((d) => d.b.slot % (4 * step) === 0).map((d) => d.time);
    return t.length ? t : undefined;
  }, [data, single, win?.grain]);

  const seriesFor = full?.summary?.series?.find((s) => s.queueId === (queueId || null)) ?? full?.summary?.series?.[0];
  const sel = seriesFor?.scores.find((s) => s.selected);
  const hl = useAccuracyHeadline(group?.id).data;

  // ---- the six figures
  const totals = useMemo(() => {
    const forecast = all.reduce((a, d) => a + d.forecast, 0);
    const withActual = all.filter((d) => d.actual !== null);
    const actual = withActual.reduce((a, d) => a + (d.actual ?? 0), 0);
    const wape = actual > 0 ? withActual.reduce((a, d) => a + Math.abs(d.forecast - d.actual!), 0) / actual : null;
    const need = all.filter((d) => (d.requiredStaff ?? 0) > 0);
    const checked = need.filter((d) => d.scheduledStaff !== null);
    return {
      forecast, actual, actualCount: withActual.length, wape,
      aht: forecast > 0 ? Math.round(all.reduce((a, d) => a + d.aht * d.forecast, 0) / forecast) : 0,
      peakRequired: Math.max(0, ...all.map((d) => d.requiredStaff ?? 0)),
      coverage: checked.length ? (checked.filter((d) => d.scheduledStaff! >= d.requiredStaff!).length / checked.length) * 100 : null,
      sla: need.length ? (need.reduce((a, d) => a + d.sla, 0) / need.length) * 100 : null,
      occupancy: need.length ? (need.reduce((a, d) => a + d.occupancy, 0) / need.length) * 100 : null,
    };
  }, [all]);
  const showStaff = staffCols && all.some((d) => (d.requiredStaff ?? 0) > 0);

  // ---- explain one point
  const pinned = pin !== null ? data[pin] ?? null : null;
  const canTrace = !!pinned && intraday;
  const chan = (group?.queues.find((q) => q.id === queueId) ?? group?.queues.find((q) => q.channel === "VOICE") ?? group?.queues[0])?.channel === "CHAT" || (group?.queues.find((q) => q.id === queueId) ?? group?.queues.find((q) => q.channel === "VOICE") ?? group?.queues[0])?.channel === "MESSAGING" || (group?.queues.find((q) => q.id === queueId) ?? group?.queues.find((q) => q.channel === "VOICE") ?? group?.queues[0])?.channel === "SMS" ? "chat" : "voice";
  const trace = useTrace(group?.id, canTrace && pinned && can("forecast:read") ? { volume: Math.round((pinned.forecast / (PER_BUCKET[win?.grain ?? "15"] ?? 1)) * 100) / 100, ahtSec: Math.max(1, pinned.aht), channel: chan as "voice" | "chat" } : null);
  const onChartClick = (e: any) => { const i = Number(e?.activeTooltipIndex ?? e?.activeIndex); if (Number.isFinite(i) && data[i]) setPin(i); };

  const exportCsv = () => {
    const lines = [["Interval", "Historical", "Forecast", "Actual", "AHT (s)", "Required", "Scheduled", "Time zone"].join(","), ...data.map((d) => [d.b.period ?? (PER_BUCKET[win?.grain ?? ""] ? (zoneShift ? `${clock(d.b).day} ${clock(d.b).text}` : `${d.b.day} ${slotLabel(d.b.slot)}`) : d.b.day), d.historical ?? "", d.forecast, d.actual ?? "", d.aht, d.requiredStaff ?? "", d.scheduledStaff ?? "", zoneShift ? mine : gz].join(","))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `forecast-${win?.from}-${win?.to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  // a new version with the same horizon length, starting today, from the latest history
  const reforecast = async () => {
    if (!version || !group || !confirm("Create a new forecast version from the latest history? The current one is kept.")) return;
    setBusy(true); setNotice(null);
    try {
      const days = span(version.fromDay, version.toDay);
      const body: any = { groupId: group.id, kind };
      if (kind === "SHORT") body.weeks = Math.min(18, Math.max(1, Math.ceil(days / 7))); else body.days = Math.min(730, Math.max(30, days));
      const v = await api("/forecast/versions", { method: "POST", body });
      await reload(v.id);
      setNotice({ kind: "ok", text: tx("a.DashboardSection.createdItIsADraft", { name: v.name }) });
    } catch (e: any) { setNotice({ kind: "err", text: e.message }); } finally { setBusy(false); }
  };

  if (!group) return null;
  const header = (
    <PageHeader
      breadcrumb={["Forecasting", "Forecast Dashboard"]}
      title={tx("a.DashboardSection.forecastDashboard")}
      description={version ? tx("a.DashboardSection.version", { name: group.name, name2: version.name, seq: version.seq }) : group.name}
      actions={
        <>
          {version && <StatusPill status={version.status} />}
          {act.submit && <PrimaryButton onClick={act.submit} disabled={act.busy}>{tx("a.DashboardSection.submitForApproval")}</PrimaryButton>}
          {act.approve && <PrimaryButton onClick={act.approve} disabled={act.busy}>{tx("a.DashboardSection.approve")}</PrimaryButton>}
          {act.publish && <PrimaryButton onClick={act.publish} disabled={act.busy}>{tx("a.DashboardSection.publish")}</PrimaryButton>}
          {act.returnToDraft && <OutlineButton onClick={act.returnToDraft} disabled={act.busy}>{tx("a.DashboardSection.returnToDraft")}</OutlineButton>}
          {act.clone && <OutlineButton onClick={act.clone} disabled={act.busy}>{tx("a.DashboardSection.cloneToEdit")}</OutlineButton>}
          {act.withdraw && <button onClick={() => setWithdrawing(true)} disabled={act.busy} className="h-9 rounded-md px-3 text-critical transition-colors hover:bg-background disabled:opacity-50">{tx("a.DashboardSection.withdraw")}</button>}
          {act.remove && <button onClick={act.remove} disabled={act.busy} className="h-9 rounded-md px-3 text-critical transition-colors hover:bg-background disabled:opacity-50">{tx("a.DashboardSection.delete")}</button>}
          {version && can("forecast:create") && (
            <OutlineButton onClick={reforecast} disabled={busy}><RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />{' '}{tx("a.DashboardSection.reforecast")}</OutlineButton>
          )}
          {version && can("schedule:generate") && version.status === "PUBLISHED" && (
            <button data-testid="generate-ai-schedule" onClick={() => { try { sessionStorage.setItem("wfm_generate_prefill", JSON.stringify({ groupId: group.id, forecastVersionId: version.id })); } catch { /* the page still opens, just not prefilled */ } go("generate-schedule", "scheduling"); }}
              className="h-9 rounded-md px-3 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#1D6FE0] hover:bg-[#1859B8] transition-colors">
              <Sparkles className="size-3.5" />{' '}{tx("a.DashboardSection.generateAiSchedule")}</button>
          )}
          {can("forecast:create") && <PrimaryButton onClick={() => go("forecast-builder")}><Plus className="size-3.5" />{' '}{tx("a.DashboardSection.newForecast")}</PrimaryButton>}
        </>
      }
    />
  );
  if (!version) {
    return (
      <div>
        {header}
        <Toolbar>
          <Select label={tx("a.DashboardSection.group")} value={group.id} options={groups.map((g) => ({ id: g.id, label: g.name }))} onChange={(id) => setGroupId(id)} />
          <Select label={tx("a.DashboardSection.type")} value={kind} options={[{ id: "SHORT", label: tx("a.DashboardSection.shortTerm") }, { id: "LONG", label: tx("a.DashboardSection.longTerm") }]} onChange={(k) => setKind(k as "SHORT" | "LONG")} />
        </Toolbar>
        <div className="p-6">
          <Empty title={`No ${kind === "SHORT" ? "short-term" : "long-term"} forecast for ${group.name} yet`}>
            {can("forecast:create") ? <>{tx("a.DashboardSection.open")}{' '}<button className="underline" onClick={() => go("forecast-builder")}>{tx("a.DashboardSection.forecastBuilder")}</button>{' '}{tx("a.DashboardSection.toCreateOneFromYour")}</> : tx("a.DashboardSection.someoneWithForecastPermissionNeeds")}
          </Empty>
        </div>
      </div>
    );
  }

  const tone = (v: number | null, good: number, ok: number) => (v === null ? undefined : v < good ? "success" as const : v < ok ? "warning" as const : "critical" as const);
  return (
    <div>
      {header}
      <ContextBar shownGrain={win?.grain ?? "30"} />
      {withdrawing && version && act.withdraw && (
        <Confirm title={tx("a.DashboardSection.withdrawV", { seq: version.seq })} confirmLabel={tx("a.DashboardSection.withdraw")} reason danger busy={act.busy} onCancel={() => setWithdrawing(false)} onConfirm={async (r) => { await act.withdraw!(r); setWithdrawing(false); }}>
          <p>{tx("a.DashboardSection.itStopsBeingTheLive", { fromDay: version.fromDay, toDay: version.toDay })}</p>
          <UsageNote usage={usage.data} verb="withdraw" />
        </Confirm>
      )}

      {res.error && <div className="px-6 pt-3"><Banner kind="err">{res.error}</Banner></div>}
      {zoneShift && <div className="px-6 pt-3" data-testid="zone-shifted"><Banner kind="info">{tx("a.DashboardSection.intervalTimesAreShownOn", { mine, gz })}</Banner></div>}
      {zoneBlocked && <div className="px-6 pt-3" data-testid="zone-blocked"><Banner kind="warn">{tx("a.DashboardSection.yourTimeZoneIsNot", { mine, bucketMin, gz })}</Banner></div>}
      {(res.data?.allocationFactor ?? 1) > 1 && <div className="px-6 pt-3" data-testid="allocation-adjusted"><Banner kind="info">{tx("a.DashboardSection.peopleNeededHereAreRaised")}{' '}{Math.round(((res.data!.allocationFactor ?? 1) - 1) * 100)}{tx("a.DashboardSection.becauseThisGroupPlansFor")}</Banner></div>}

      <div className="grid grid-cols-2 divide-x divide-y border-b md:grid-cols-3 xl:grid-cols-6 xl:divide-y-0">
        <Metric label={tx("a.DashboardSection.forecastVolume")} value={int(totals.forecast)} hint={win ? (single ? dayName(win.from) : `${range === "Custom Range" ? "Range" : range} total`) : ""} />
        <Metric label={tx("a.DashboardSection.actualVolume")} value={totals.actualCount ? int(totals.actual) : "–"} delta={totals.actualCount ? `${totals.actualCount} of ${all.length} intervals` : undefined} hint={totals.actualCount ? undefined : tx("a.DashboardSection.noneYetInThisRange")} />
        <Metric label={ACCURACY_LABEL} title={hl?.definition ?? tx("a.DashboardSection.forecastAccuracy100WapeDaily")}
          value={accuracyValue(hl)}
          hint={[hl ? accuracySub(hl) : "", totals.wape !== null ? `${OTHER_MEASURES.view.label}: ${(totals.wape * 100).toFixed(1)}%` : sel ? `${OTHER_MEASURES.backtest.label}: ${(sel.wape * 100).toFixed(1)}% · ${lean(sel.bias)}` : ""].filter(Boolean).join(" · ") || undefined}
          tone={accuracyTone(hl?.accuracyPct ?? null, hl?.targetPct) === "good" ? "success" : accuracyTone(hl?.accuracyPct ?? null, hl?.targetPct) === "warn" ? "warning" : accuracyTone(hl?.accuracyPct ?? null, hl?.targetPct) === "bad" ? "critical" : undefined} />
        <Metric label={tx("a.DashboardSection.averageAht")} value={totals.aht ? `${totals.aht} sec` : "–"} hint={tx("a.DashboardSection.weighted")} />
        <Metric label={tx("a.DashboardSection.peakRequiredStaff")} value={showStaff ? String(totals.peakRequired) : "–"} delta={totals.coverage !== null ? `Coverage ${totals.coverage.toFixed(0)}%` : undefined} hint={totals.coverage === null && showStaff ? tx("a.DashboardSection.noPublishedScheduleYet") : !staffCols ? tx("a.DashboardSection.pickATimeOfDay") : undefined} tone={totals.coverage !== null ? (totals.coverage > 80 ? "success" : "warning") : undefined} />
        <Metric label={tx("a.DashboardSection.serviceLevel")} value={totals.sla !== null ? `${totals.sla.toFixed(0)}%` : "–"} hint={!staffCols ? tx("a.DashboardSection.pickATimeOfDay") : undefined} delta={totals.occupancy !== null ? `Occupancy ${totals.occupancy.toFixed(0)}%` : undefined} tone={totals.sla !== null ? (totals.sla >= 80 ? "success" : "warning") : undefined} />
      </div>

      <Section
        title={tx("a.DashboardSection.volumeHistoricalForecastAndActual")}
        action={
          <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
            <Legend color="var(--color-border-strong)" label={tx("a.DashboardSection.historical")} />
            <Legend color="var(--color-chart-2)" label={tx("a.DashboardSection.forecast")} />
            <Legend color="var(--color-foreground)" label={tx("a.DashboardSection.actual")} />
            <Legend color="var(--color-info-bg)" label={tx("a.DashboardSection.confidenceBand")} />
          </div>
        }
      >
        <div className="h-80 px-4 pb-6">
          {res.loading && data.length === 0 ? <Waiting what="the forecast" shape="table" reload={res.reload} /> : data.length === 0 ? <Empty title={tx("a.DashboardSection.noDataInThisRange")} /> : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} onClick={onChartClick} style={{ cursor: "pointer" }}>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="time" tickLine={false} axisLine={false} fontSize={12} minTickGap={16} ticks={xTicks} interval={xTicks ? 0 : "preserveEnd"} />
                <YAxis tickLine={false} axisLine={false} fontSize={12} width={44} />
                <Tooltip content={<ChartTooltip extra={(p: any) => [p.days ? `${p.days} day${p.days === 1 ? "" : "s"} in this ${win?.grain}` : null, p.edited ? "Adjusted by a planner" : null].filter(Boolean).join(" · ") || null} />} />
                <Area dataKey="upper" stroke="none" fill="var(--color-info-bg)" fillOpacity={1} activeDot={false} isAnimationActive={false} />
                <Area dataKey="lower" stroke="none" fill="var(--color-background)" fillOpacity={1} activeDot={false} isAnimationActive={false} />
                <Bar dataKey="historical" fill="var(--color-surface-subtle)" radius={2} isAnimationActive={false} />
                <Line dataKey="forecast" stroke="var(--color-chart-2)" strokeWidth={2} dot={data.length <= 3 ? { r: 3 } : false} type="monotone" isAnimationActive={false} />
                <Line dataKey="actual" stroke="var(--color-foreground)" strokeWidth={2} dot={data.length <= 3 ? { r: 3 } : false} type="monotone" connectNulls={false} isAnimationActive={false} />
                {pinned && <ReferenceLine x={pinned.time} stroke="var(--color-foreground)" strokeDasharray="4 3" />}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
        {data.length > 0 && <p className="-mt-3 px-6 pb-3 text-[12px] text-subtle-foreground">{tx("a.DashboardSection.hoverForTheNumbersClick")}{(win?.grain === "week" || win?.grain === "month") ? tx("a.DashboardSection.theFirstAndLastWeek") : ""}{kind === "LONG" && intraday ? tx("a.DashboardSection.aLongTermForecastIs") : ""}</p>}
      </Section>

      {pinned && (
        <Section
          title={<span className="flex items-center gap-2"><Calculator className="size-4 text-info" />{tx("a.DashboardSection.howThisNumberIsWorked", { time: pinned.time })}</span>}
          action={<button onClick={() => setPin(null)} className="rounded p-1 text-subtle-foreground hover:bg-surface hover:text-foreground" aria-label={tx("a.DashboardSection.closeExplanation")}><X className="size-4" /></button>}
        >
          <div className="space-y-4 px-6 pb-5">
            <div className="grid grid-cols-1 gap-4 text-[13px] lg:grid-cols-3">
              <div className="space-y-1.5 rounded-lg border p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">{tx("a.DashboardSection.1ExpectedContacts")}</div>
                <p><b className="num">{dec(pinned.forecast, 1)}</b> contacts{win?.grain === "60" ? tx("a.DashboardSection.inTheHour") : win?.grain === "30" ? tx("a.DashboardSection.in30Minutes") : win?.grain === "15" ? tx("a.DashboardSection.in15Minutes") : ""}{tx("a.DashboardSection.fromThe")}{' '}<b>{seriesFor ? MODEL_LABEL[seriesFor.model] ?? seriesFor.model : "selected"}</b> model.</p>
                <p className="text-muted-foreground">{sel ? `On your last 4 weeks this model missed by about ${pct(sel.wape, 1)} a day (${lean(sel.bias)}), the best of those tested.` : tx("a.DashboardSection.theMostAccurateMethodOn")}</p>
              </div>
              <div className="space-y-1.5 rounded-lg border p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">{tx("a.DashboardSection.2HowSureWeAre")}</div>
                <p>{tx("a.DashboardSection.about8In10Comparable")}{' '}<b className="num">{dec(pinned.lower, 0)}</b> and <b className="num">{dec(pinned.upper, 0)}</b> contacts.</p>
                <p className="text-muted-foreground">{tx("a.DashboardSection.handleTime")}{' '}<b className="num">{pinned.aht}s</b>{' '}{tx("a.DashboardSection.perContactFromRecentHistory")}{pinned.edited ? <span className="text-warning">{' '}{tx("a.DashboardSection.aPlannerAdjustedThisValue")}</span> : ""}</p>
              </div>
              <div className="space-y-1.5 rounded-lg border p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">{tx("a.DashboardSection.3AgentsNeeded")}</div>
                {canTrace
                  ? <p>{(pinned.requiredStaff ?? 0) > 0 ? <><b className="num">{pinned.requiredStaff}</b>{' '}{tx("a.DashboardSection.agentsOnTheScheduleAt")}{' '}{pct(pinned.sla)}{' '}{tx("a.DashboardSection.serviceLevelTheStepsAre")}</> : tx("a.DashboardSection.noAgentsNeededTheQueue")}</p>
                  : <p className="text-muted-foreground">{tx("a.DashboardSection.setIntervalTo1530")}</p>}
              </div>
            </div>
            {canTrace && can("forecast:read") && <TracePanel data={trace.data} error={trace.error} />}
            {canTrace && win?.grain !== "15" && <p className="text-[11px] text-subtle-foreground">{win?.grain === "60" ? tx("a.DashboardSection.hourly") : tx("a.DashboardSection.halfHour")}{' '}{tx("a.DashboardSection.pointsAreExplainedAsAn")}{' '}{win?.grain === "60" ? "hour" : tx("a.DashboardSection.halfHour2")}.</p>}
          </div>
        </Section>
      )}

      {staffCols && data.length > 0 && (() => {
        const peak = Math.max(0, ...data.map((d) => d.requiredStaff ?? 0)), at = data.find((d) => (d.requiredStaff ?? 0) === peak);
        const hasSchedule = data.some((d) => d.scheduledStaff !== null);
        return (
          <ChartSection title={tx("a.DashboardSection.requiredVersusScheduledStaff")} quiet={!hasSchedule}
            summary={peak === 0 ? "No agents are needed in this range: the queue is closed or has no contacts." : `No published schedule covers this range, so there is nothing to set the requirement against. It peaks at ${peak} agent${peak === 1 ? "" : "s"}${at && intraday ? ` around ${at.time}` : ""}. Publish a schedule under Scheduling.`}>
            <div className="h-64 px-4 pb-6">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-border)" />
                  <XAxis dataKey="time" tickLine={false} axisLine={false} fontSize={12} minTickGap={16} ticks={xTicks} interval={xTicks ? 0 : "preserveEnd"} />
                  <YAxis tickLine={false} axisLine={false} fontSize={12} width={44} />
                  <Tooltip content={<ChartTooltip />} />
                  <Bar dataKey="scheduledStaff" fill="var(--color-surface-subtle)" radius={2} isAnimationActive={false} />
                  <Line dataKey="requiredStaff" stroke="var(--color-critical)" strokeWidth={2} dot={false} type="stepAfter" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </ChartSection>);
      })()}

      {data.length > 0 && (() => {
        const flat = isFlat(data.map((d) => d.aht));
        return (
          <ChartSection title={tx("a.DashboardSection.averageHandleTimeByTime")} quiet={flat}
            summary={`Handle time is a steady ${data[0].aht} sec across this range: the forecast uses one average, so there is no pattern to chart.`}
            action={<span className="text-[12px] text-muted-foreground">{tx("a.DashboardSection.sameRangeAsAboveSwitch")}</span>}>
            <div className="h-56 px-4 pb-6">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-border)" />
                  <XAxis dataKey="time" tickLine={false} axisLine={false} fontSize={12} minTickGap={16} ticks={xTicks} interval={xTicks ? 0 : "preserveEnd"} />
                  <YAxis tickLine={false} axisLine={false} fontSize={12} width={44} unit="s" />
                  <Tooltip content={<ChartTooltip />} />
                  <Line dataKey="aht" name="Handle time" stroke="var(--color-chart-2)" strokeWidth={2} dot={data.length <= 3 ? { r: 3 } : false} type="monotone" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="-mt-3 px-6 pb-3 text-[12px] text-subtle-foreground">{tx("a.DashboardSection.theForecastSOwnHandle")}</p>
          </ChartSection>);
      })()}

      <Section title={win?.grain === "day" ? tx("a.DashboardSection.dailyDetail") : win?.grain === "week" ? tx("a.DashboardSection.weeklyDetail") : win?.grain === "month" ? tx("a.DashboardSection.monthlyDetail") : tx("a.DashboardSection.intervalDetail")}
        action={
          <div className="flex items-center gap-2">
            <button onClick={exportCsv} disabled={data.length === 0} title={tx("a.DashboardSection.downloadWhatIsOnScreen")} className="flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 transition-colors hover:bg-surface disabled:opacity-50"><Download className="size-3.5" />{' '}{tx("a.DashboardSection.exportThisView")}</button>
            {act.exportAll && <button onClick={act.exportAll} disabled={act.busy} title={tx("a.DashboardSection.downloadEveryIntervalOfThis")} className="flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 transition-colors hover:bg-surface disabled:opacity-50"><Download className="size-3.5" />{' '}{tx("a.DashboardSection.exportAllIntervalsCsv")}</button>}
          </div>
        }>
        <div className="max-h-[520px] overflow-auto">
          <table className="num w-full text-[13px]">
            <thead className="sticky top-0 border-y bg-surface text-start text-[12px] text-subtle-foreground">
              <tr>
                {[firstCol, "Historical", "Forecast", "Actual", "Variance", "AHT", ...(staffCols ? ["Required", "Scheduled", "Coverage"] : [])].map((h) => (
                  <th key={h} className="px-6 py-2 font-medium first:w-32">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d, i) => {
                const fc = Math.round(d.forecast);                       // whole contacts, as in the reference
                const variance = d.actual === null ? null : d.actual - fc;
                const varText = variance === null ? "—" : `${variance > 0 ? "+" : ""}${variance}`;
                const gap = d.scheduledStaff === null || d.requiredStaff === null ? null : d.scheduledStaff - d.requiredStaff;
                return (
                  <tr key={`${d.b.day}-${d.time}-${i}`} className="border-b transition-colors last:border-0 hover:bg-surface">
                    <td className="px-6 py-2 font-medium">{d.rowLabel}</td>
                    <td className="px-6 py-2 text-muted-foreground">{d.historical ?? "—"}</td>
                    <td className="px-6 py-2">{fc}{d.edited && <span title={tx("a.DashboardSection.adjustedByAPlanner")} className="text-warning"> ●</span>}</td>
                    <td className="px-6 py-2">{d.actual ?? "—"}</td>
                    <td className={`px-6 py-2 ${variance === null ? "text-subtle-foreground" : Math.abs(variance) > Math.max(1, fc * 0.1) ? "text-critical" : "text-success"}`}>
                      {varText}
                    </td>
                    <td className="px-6 py-2 text-muted-foreground">{d.aht}s</td>
                    {staffCols && <td className={`px-6 py-2 font-medium ${d.b.fixed ? "bg-info-bg/60" : ""}`} title={d.b.fixed === "DEFAULT" ? tx("a.DashboardSection.hoursThatAreNotForecast") : d.b.fixed === "FLOOR" ? tx("a.DashboardSection.raisedToTheMinimumStaffing") : undefined}>{d.requiredStaff ?? "—"}{d.b.fixed && <span className="ms-1 text-[10px] font-normal text-info">{d.b.fixed === "DEFAULT" ? "default" : "min"}</span>}</td>}
                    {staffCols && <td className="px-6 py-2 text-muted-foreground">{d.scheduledStaff ?? "—"}</td>}
                    {staffCols && (
                      <td className={`px-6 py-2 ${gap === null ? "text-subtle-foreground" : gap >= 0 ? "text-success" : "text-critical"}`}>
                        {gap === null ? "—" : gap > 0 ? `+${gap}` : gap}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      {!staffCols && <p className="px-6 pb-4 text-[12px] text-subtle-foreground">{tx("a.DashboardSection.requiredAndScheduledPeopleAre")}</p>}
      </Section>

      {seriesFor && seriesFor.notes?.length > 0 && (
        <Section title={tx("a.DashboardSection.howThisForecastWasPrepared")}>
          <ul className="list-disc space-y-1 pb-5 ps-11 pe-6 text-[13px] text-muted-foreground">{seriesFor.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </Section>
      )}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-xs" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}
