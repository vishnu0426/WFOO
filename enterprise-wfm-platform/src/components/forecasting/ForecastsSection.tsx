/**
 * Forecasts: one row per forecast (a WFM group's short-term or long-term forecast) with its numbered versions underneath, the live one pinned to the top. History is never overwritten:
 * each change is a new version. Click a forecast or a version to open it on the dashboard; each row has a menu (open, compare, move it along, clone, export, archive, delete).
 */
import { Waiting } from '../common/loading';
import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Search, SlidersHorizontal } from "lucide-react";
import { api, CHANNEL_LABEL, download, isNew, MODEL_LABEL, STATUS_LABEL, type VersionMeta, type VersionStatus, when } from "../../services/api";
import { useForecast } from "../../services/forecastStore";
import { COLUMNS_KEY, OPTIONAL_COLUMNS, attentionOf, defaultBase, deletable, groupFamilies, horizonLabel, originOf, readColumns, rowActions, shortWhen, sortFamilies, type Attention, type Family, type FamilySort, type OptionalColumn, type RowAction } from "../../services/forecastLineage";
import { OTHER_MEASURES } from "../../services/accuracyTerms";
import { publishLines } from "../../services/liveForecasts";
import { UsageNote, type Usage } from "./UsageNote";
import { useApi } from "./hooks";
import { Empty } from "./ui";
import { Confirm } from "../configuration/groups/shared";
import { RowMenu } from "../workforce/TeamsExtras";
import { CompareDrawer } from "./CompareVersions";
import { RefreshPanel } from "./RefreshPanel";
import { PageHeader, PrimaryButton, Select, StatusPill, Toolbar } from "../wfm/app-shell";

import { t as tx } from '../../i18n';
const wapeTone = (w: number | null) => (w === null ? "text-subtle-foreground" : w < 7 ? "text-success" : w < 9 ? "text-warning" : "text-critical");
const modelName = (m?: string | null) => (m ? (m === "mixed" ? "Mixed by queue" : MODEL_LABEL[m] ?? m) : "–");
const customName = (n: string) => !/^(Short|Long)-term v\d+/.test(n);
const isAuto = (n: string) => / · auto refresh$/.test(n);

type Pending = { kind: "publish" | "archive" | "unarchive" | "return" | "delete" | "withdraw"; v: VersionMeta };
const PAGE = 25;
const TONE: Record<Attention["tone"], string> = { critical: "border-critical text-critical", warning: "border-warning text-warning", info: "text-info" };

export function ForecastsSection() {
  const { groups, group, setGroupId, setVersionId, go, can, reload, setNotice } = useForecast();
  const all = useApi<VersionMeta[]>("/forecast/versions");
  const [status, setStatus] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [type, setType] = useState<"" | "SHORT" | "LONG">("");
  const [needsOnly, setNeedsOnly] = useState(false);
  const [sort, setSort] = useState<FamilySort>("default");
  const [page, setPage] = useState(0);
  const [cols, setCols] = useState(() => readColumns(localStorage.getItem(COLUMNS_KEY)));
  const [showCols, setShowCols] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const usage = useApi<Usage>(pending && (pending.kind === "withdraw" || pending.kind === "delete") ? `/forecast/versions/${pending.v.id}/usage` : null, [pending?.v.id, pending?.kind]);
  const [cleanup, setCleanup] = useState<{ members: VersionMeta[]; name: string } | null>(null);          // clearing out a forecast's versions that are not live
  const [cleanTicked, setCleanTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cmp, setCmp] = useState<{ v: VersionMeta; members: VersionMeta[]; base: string } | null>(null);
  const [refreshFor, setRefreshFor] = useState<{ groupId: string; kind: "SHORT" | "LONG" } | null>(null);
  const sched = useApi<{ schedules: { groupId: string; kind: string; enabled: boolean; description: string }[] }>("/forecast/refresh");
  const schedOf = (g: string, k: string) => sched.data?.schedules.find((s) => s.groupId === g && s.kind === k && s.enabled) ?? null;
  const gname = (id: string) => groups.find((g) => g.id === id)?.name ?? "–";
  const channels = (id: string) => [...new Set(groups.find((g) => g.id === id)?.queues.map((q) => CHANNEL_LABEL[q.channel] ?? q.channel) ?? [])].join(", ") || "–";
  const byId = useMemo(() => new Map((all.data ?? []).map((v) => [v.id, v])), [all.data]);

  const today = new Date().toLocaleDateString("en-CA");                          // YYYY-MM-DD on this computer
  const matched = useMemo(() => groupFamilies(all.data ?? [], { status: status as VersionStatus | "", groupId: groupFilter, query, groupName: gname }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all.data, status, groupFilter, query, groups]);
  const ofType = matched.filter((f) => !type || f.kind === type);
  const needing = ofType.filter((f) => attentionOf(f, today).length > 0).length;
  const families = sortFamilies(ofType.filter((f) => !needsOnly || attentionOf(f, today).length > 0), sort, { today, name: (f) => `${gname(f.groupId)} ${f.kind}` });
  const pages = Math.max(1, Math.ceil(families.length / PAGE)), at = Math.min(page, pages - 1);
  const shownFamilies = families.slice(at * PAGE, (at + 1) * PAGE);
  const filtering = !!(status || groupFilter || query.trim());
  const isOpen = (f: Family) => filtering || open.has(f.key);                 // with a filter on, the versions that matched are shown
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const setCol = (c: OptionalColumn, on: boolean) => setCols((cur) => { const n = { ...cur, [c]: on }; localStorage.setItem(COLUMNS_KEY, JSON.stringify(n)); return n; });
  const live = sort === "default" ? shownFamilies.filter((f) => f.live) : [], rest = sort === "default" ? shownFamilies.filter((f) => !f.live) : shownFamilies;
  const versionCount = families.reduce((n, f) => n + f.versions.length, 0);
  const extra = OPTIONAL_COLUMNS.filter((c) => cols[c.id]);

  const openVersion = (v: VersionMeta) => {
    if (group?.id === v.wfmGroupId) setVersionId(v.id); else setGroupId(v.wfmGroupId, v.id);
    go("forecast-dashboard");
  };
  const refresh = async () => { all.reload(); await reload().catch(() => undefined); };
  const post = async (v: VersionMeta, path: string, body: object, done: string) => {
    setBusy(true); setError("");
    try { await api(`/forecast/versions/${v.id}/${path}`, { method: "POST", body }); setPending(null); setNotice({ kind: "ok", text: done }); await refresh(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const run = async (v: VersionMeta, members: VersionMeta[], a: RowAction) => {
    try {
      if (a === "open") openVersion(v);
      else if (a === "compare") { const b = defaultBase(v, members); if (b) setCmp({ v, members, base: b.id }); }
      else if (a === "submit") await post(v, "submit", {}, `Submitted v${v.seq} for approval. It is now locked: approve it, or return it to draft.`);
      else if (a === "approve") await post(v, "approve", {}, `Approved v${v.seq}. Publish it to drive the schedule.`);
      else if (a === "clone") { setBusy(true); const c = await api<VersionMeta>(`/forecast/versions/${v.id}/clone`, { method: "POST" }); setNotice({ kind: "ok", text: tx("a.ForecastsSection.createdAdjustItThenSubmit", { name: c.name }) }); await refresh(); setOpen((o) => new Set(o).add(`${v.wfmGroupId}|${v.kind}`)); setBusy(false); }
      else if (a === "export") await download(`/forecast/versions/${v.id}/export.csv`, `forecast-v${v.seq}.csv`);
      else { setError(""); setPending({ kind: a === "publish" ? "publish" : a === "return" ? "return" : a === "archive" ? "archive" : a === "unarchive" ? "unarchive" : a === "withdraw" ? "withdraw" : "delete", v }); }
    } catch (e: any) { setBusy(false); setNotice({ kind: "err", text: e.message }); }
  };
  const confirm = async (reason: string) => {
    if (!pending) return; const { kind, v } = pending;
    if (kind === "publish") await post(v, "publish", {}, `Published v${v.seq}. Staffing coverage and the auto-scheduler now use it for ${horizonLabel(v.fromDay, v.toDay)}.${v.kind === "SHORT" && publishLines(v, all.data ?? []).replaces.length ? " The live version for the same period is archived." : ""}`);
    else if (kind === "return") await post(v, "reject", { reason }, `Returned v${v.seq} to draft.`);
    else if (kind === "archive") await post(v, "archive", { reason }, `Archived v${v.seq}. Clone it to work on it again.`);
    else if (kind === "unarchive") await post(v, "unarchive", { reason }, `Restored v${v.seq} as a draft.`);
    else if (kind === "withdraw") await post(v, "withdraw", { reason }, `Withdrew v${v.seq}. It is archived and kept: you can clone it, or delete it from its menu.`);
    else {
      setBusy(true); setError("");
      try { await api(`/forecast/versions/${v.id}`, { method: "DELETE" }); setPending(null); setNotice({ kind: "ok", text: tx("a.ForecastsSection.deletedV", { seq: v.seq }) }); await refresh(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
    }
  };

  const LABEL: Record<RowAction, (v: VersionMeta) => string> = {
    open: () => "Open", compare: () => "Compare…", submit: () => "Submit for approval", approve: () => "Approve", publish: () => "Publish…", return: () => "Return to draft…",
    clone: () => "Clone to edit", withdraw: () => "Withdraw…", export: () => "Export CSV", archive: () => "Archive…", unarchive: () => "Restore as draft…", delete: () => "Delete…",
  };
  const menu = (v: VersionMeta, members: VersionMeta[], who: string, family = false) => (
    <RowMenu label={tx("a.ForecastsSection.actionsFor", { who })} items={[...rowActions(v.status, can, { comparable: members.length > 1, everLive: !!v.publishedAt }).map((a) => ({ label: LABEL[a](v), onClick: () => void run(v, members, a), danger: a === "delete" })), ...(family && can("forecast:delete") && deletable(members).length > 0 ? [{ label: `Clear out ${deletable(members).length} not live…`, onClick: () => { setCleanTicked(new Set(deletable(members).map((x) => x.id))); setCleanup({ members: deletable(members), name: who }); }, danger: true }] : []), ...(family ? [{ label: tx("a.ForecastsSection.autoRefresh"), onClick: () => setRefreshFor({ groupId: v.wfmGroupId, kind: v.kind as "SHORT" | "LONG" }), danger: false }] : [])]} />
  );

  const cell = "px-3 py-2.5 align-middle whitespace-nowrap overflow-hidden text-ellipsis";
  const cellMenu = "px-3 py-2.5 align-middle text-end";          // no overflow clipping: the menu opens out of this cell
  const head = (
    <tr>
      <th className="w-10 px-3 py-2" aria-label={tx("a.ForecastsSection.expand")} />
      <th className="px-3 py-2 font-medium">{tx("a.ForecastsSection.forecast")}</th>
      <th className="w-[110px] px-3 py-2 font-medium">{tx("a.ForecastsSection.status")}</th>
      <th className="w-[205px] px-3 py-2 font-medium">{tx("a.ForecastsSection.horizon")}</th>
      <th className="w-[150px] px-3 py-2 font-medium">{tx("a.ForecastsSection.model")}</th>
      <th className="w-[80px] px-3 py-2 font-medium" title={OTHER_MEASURES.backtest.tip}>{tx("a.ForecastsSection.testMiss")}</th>
      <th className="w-[130px] px-3 py-2 font-medium">{tx("a.ForecastsSection.versions")}</th>
      {cols.channel && <th className="w-[110px] px-3 py-2 font-medium">{tx("a.ForecastsSection.channel")}</th>}
      {cols.interval && <th className="w-[80px] px-3 py-2 font-medium">{tx("a.ForecastsSection.interval")}</th>}
      {cols.owner && <th className="w-[120px] px-3 py-2 font-medium">{tx("a.ForecastsSection.owner")}</th>}
      <th className="w-[100px] px-3 py-2 font-medium">{tx("a.ForecastsSection.updated")}</th>
      <th className="w-12 px-3 py-2"><span className="sr-only">{tx("a.ForecastsSection.actions")}</span></th>
    </tr>
  );
  const colCount = 9 + extra.length;                                         // chevron, forecast, status, horizon, model, WAPE, versions, updated, menu, plus the optional ones

  const familyRows = (f: Family<VersionMeta>) => {
    const h = f.headline, wape = h.wape == null ? null : h.wape * 100, expanded = isOpen(f);
    const title = `${gname(f.groupId)} · ${f.kind === "SHORT" ? "Short-term" : "Long-term"}`;
    return (
      <React.Fragment key={f.key}>
        <tr className="border-b bg-background transition-colors hover:bg-surface" data-family={f.key}>
          <td className={cell}>
            <button type="button" aria-expanded={expanded} aria-label={`${expanded ? "Collapse" : "Expand"} ${title}`} onClick={() => toggle(f.key)} className="rounded p-1 hover:bg-surface">
              {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          </td>
          <td className={cell} title={title}>
            <button className="font-medium hover:underline" onClick={() => openVersion(h)}>{title}</button>
            <span className="ms-2 rounded-full border px-1.5 py-0.5 text-[11px] text-muted-foreground">{f.kind === "SHORT" ? "Short" : "Long"}</span>
            {attentionOf(f, today).map((a) => <span key={a.code} data-attention={a.code} className={`ms-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium ${TONE[a.tone]}`}>{a.label}</span>)}
            <div className="text-[12px] text-subtle-foreground">{f.live ? `Live: ${f.liveAll.map((x) => `v${x.seq}`).join(", ")}${f.liveAll.length > 1 ? ` (${f.liveAll.length} periods)` : ""}` : tx("a.ForecastsSection.nothingLive")}{schedOf(f.groupId, f.kind) && <button type="button" data-testid="refresh-chip" onClick={() => setRefreshFor({ groupId: f.groupId, kind: f.kind as "SHORT" | "LONG" })} className="ms-2 rounded-full border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-surface" title={tx("a.ForecastsSection.openTheAutoRefreshSchedule")}>{tx("a.ForecastsSection.autoRefresh2")}{' '}{schedOf(f.groupId, f.kind)!.description.replace(/^every /, "")}</button>}{isNew(h) && <>{" "}<span className="ms-1 rounded-full bg-info-bg px-1.5 py-0.5 text-[11px] font-medium text-info">NEW</span></>}</div>
          </td>
          <td className={cell}><StatusPill status={h.status} /></td>
          <td className={cell} title={`${h.fromDay} to ${h.toDay}`}>{horizonLabel(h.fromDay, h.toDay)}</td>
          <td className={cell} title={modelName(h.model)}>{modelName(h.model)}</td>
          <td className={`${cell} font-medium ${wapeTone(wape)}`}>{wape === null ? "–" : `${wape.toFixed(1)}%`}</td>
          <td className={cell} title={`${f.total} version${f.total === 1 ? "" : "s"}${f.inProgress ? `, ${f.inProgress} not yet live or archived` : ""}`}>{f.total} version{f.total === 1 ? "" : "s"}{f.inProgress > 0 && <span className="ms-1 text-warning">{tx("a.ForecastsSection.open", { inProgress: f.inProgress })}</span>}</td>
          {cols.channel && <td className={cell} title={channels(f.groupId)}>{channels(f.groupId)}</td>}
          {cols.interval && <td className={cell}>{f.kind === "SHORT" ? tx("a.ForecastsSection.15Min") : tx("a.ForecastsSection.daily")}</td>}
          {cols.owner && <td className={cell} title={h.createdBy ?? ""}>{h.createdBy ?? "–"}</td>}
          <td className={`${cell} text-subtle-foreground`} title={when(f.updatedAt)}>{shortWhen(f.updatedAt)}</td>
          <td className={cellMenu}>{menu(h, f.members, title, true)}</td>
        </tr>
        {expanded && f.versions.map((v) => {
          const w = v.wape == null ? null : v.wape * 100, from = originOf(v, byId), who = `${title} v${v.seq}`;
          return (
            <tr key={v.id} className={`border-b bg-surface/40 transition-colors hover:bg-surface ${v.status === "ARCHIVED" ? "text-muted-foreground" : ""}`} data-version={v.id} data-of={f.key}>
              <td className={cell} />
              <td className={`${cell} ps-8`} title={v.name}>
                <button className="font-medium hover:underline" onClick={() => openVersion(v)}>v{v.seq}</button>
                {from && <>{" "}<span className="ms-1 rounded-full border px-1.5 py-0.5 text-[11px] text-muted-foreground">{from}</span></>}
                {isNew(v) && <>{" "}<span className="ms-1 rounded-full bg-info-bg px-1.5 py-0.5 text-[11px] font-medium text-info">NEW</span></>}
                {isAuto(v.name) && <>{" "}<span className="ms-1 rounded-full border px-1.5 py-0.5 text-[11px] text-muted-foreground" title={tx("a.ForecastsSection.madeByTheScheduledAuto")}>{tx("a.ForecastsSection.autoRefresh3")}</span></>}
                {customName(v.name) &&<>{" "}<span className="ms-1 text-[12px] text-subtle-foreground">{v.name}</span></>}
              </td>
              <td className={cell}><StatusPill status={v.status} /></td>
              <td className={cell} title={`${v.fromDay} to ${v.toDay}`}>{horizonLabel(v.fromDay, v.toDay)}</td>
              <td className={cell} title={modelName(v.model)}>{modelName(v.model)}</td>
              <td className={`${cell} font-medium ${wapeTone(w)}`}>{w === null ? "–" : `${w.toFixed(1)}%`}</td>
              <td className={cell} />
              {cols.channel && <td className={cell} />}
              {cols.interval && <td className={cell} />}
              {cols.owner && <td className={cell} title={v.createdBy ?? ""}>{v.createdBy ?? "–"}</td>}
              <td className={`${cell} text-subtle-foreground`} title={when(v.publishedAt ?? v.approvedAt ?? v.submittedAt ?? v.createdAt)}>{shortWhen(v.publishedAt ?? v.approvedAt ?? v.submittedAt ?? v.createdAt)}</td>
              <td className={cellMenu}>{menu(v, f.members, who)}</td>
            </tr>
          );
        })}
      </React.Fragment>
    );
  };
  const section = (title: string, list: Family<VersionMeta>[]) => list.length > 0 && (
    <>
      {(live.length > 0 && rest.length > 0) && <tr className="border-b bg-surface"><th colSpan={colCount} scope="colgroup" className="px-3 py-1.5 text-start text-[12px] font-semibold uppercase tracking-wide text-subtle-foreground">{title} ({list.length})</th></tr>}
      {list.map(familyRows)}
    </>
  );

  return (
    <div>
      <PageHeader
        breadcrumb={["Forecasting", "Forecasts"]}
        title={tx("a.ForecastsSection.forecasts")}
        description={tx("a.ForecastsSection.oneRowPerForecastIts")}
        actions={can("forecast:create") && (
          <PrimaryButton onClick={() => go("forecast-builder")}><Plus className="size-3.5" />{' '}{tx("a.ForecastsSection.newForecast")}</PrimaryButton>
        )}
      />
      <Toolbar>
        <label className="flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3">
          <Search className="size-3.5 text-subtle-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("a.ForecastsSection.searchForecasts")} aria-label={tx("a.ForecastsSection.searchForecasts")} className="w-56 bg-transparent text-[13px] outline-none" />
        </label>
        <Select label={tx("a.ForecastsSection.status")} value={status} onChange={setStatus} options={[{ id: "", label: tx("a.ForecastsSection.allStatuses") }, ...(Object.keys(STATUS_LABEL) as VersionStatus[]).map((s) => ({ id: s, label: STATUS_LABEL[s] }))]} />
        <Select label={tx("a.ForecastsSection.group")} value={groupFilter} onChange={setGroupFilter} options={[{ id: "", label: tx("a.ForecastsSection.allGroups") }, ...groups.map((g) => ({ id: g.id, label: g.name }))]} />
        <Select label="Type" value={type} onChange={(v) => { setType(v as "" | "SHORT" | "LONG"); setPage(0); }} options={[{ id: "", label: "All types" }, { id: "SHORT", label: "Short-term" }, { id: "LONG", label: "Long-term" }]} />
        <Select label="Sort" value={sort} onChange={(v) => { setSort(v as FamilySort); setPage(0); }} options={[{ id: "default", label: "Live first" }, { id: "updated", label: "Recently changed" }, { id: "ending", label: "Ending soonest" }, { id: "name", label: "Name" }]} />
        <button type="button" aria-pressed={needsOnly} onClick={() => { setNeedsOnly((n) => !n); setPage(0); }} disabled={!needsOnly && needing === 0} className={`h-9 rounded-lg border px-3 disabled:opacity-50 ${needsOnly ? "bg-foreground text-background" : "bg-background hover:bg-surface"}`}>Needs attention ({needing})</button>
        <div className="relative">
          <button type="button" aria-haspopup="true" aria-expanded={showCols} onClick={() => setShowCols((s) => !s)} className="flex h-9 items-center gap-2 rounded-lg border bg-background px-3 hover:bg-surface"><SlidersHorizontal className="size-3.5 text-subtle-foreground" />{tx("a.ForecastsSection.columns")}{extra.length > 0 && <span className="rounded-full bg-foreground px-1.5 text-[11px] text-background">+{extra.length}</span>}</button>
          {showCols && (
            <div role="group" aria-label={tx("a.ForecastsSection.optionalColumns")} className="absolute start-0 z-40 mt-1.5 w-52 space-y-2 rounded-lg border bg-background p-3 shadow-lg">
              <p className="text-[12px] text-subtle-foreground">{tx("a.ForecastsSection.shownInAdditionToThe")}</p>
              {OPTIONAL_COLUMNS.map((c) => <label key={c.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={cols[c.id]} onChange={(e) => setCol(c.id, e.target.checked)} />{c.label}</label>)}
              <button type="button" className="text-[12px] underline text-muted-foreground" onClick={() => setShowCols(false)}>{tx("a.ForecastsSection.done")}</button>
            </div>)}
        </div>
        <button type="button" onClick={() => setOpen(open.size ? new Set() : new Set(shownFamilies.map((f) => f.key)))} disabled={filtering} className="h-9 rounded-lg border bg-background px-3 hover:bg-surface disabled:opacity-50">{open.size ? tx("a.ForecastsSection.collapseAll") : tx("a.ForecastsSection.expandAll")}</button>
        <span className="num ms-auto text-subtle-foreground" role="status">{families.length} forecast{families.length === 1 ? "" : "s"}{' '}{tx("a.ForecastsSection.version", { versionCount })}{versionCount === 1 ? "" : "s"}</span>
      </Toolbar>

      {all.error && <p className="px-6 py-3 text-[13px] text-critical">{all.error}</p>}
      {all.data === null && !all.error ? <div className="px-6 py-4"><Waiting what="forecasts" shape="table" reload={all.reload} /></div> : (all.data?.length ?? 0) === 0 && !all.loading ? (
        <div className="p-6"><Empty title={tx("a.ForecastsSection.noForecastsYet")}>{tx("a.ForecastsSection.createTheFirstOneIn")}</Empty></div>
      ) : families.length === 0 ? (
        <div className="p-6"><Empty title={tx("a.ForecastsSection.noForecastMatches")}>{tx("a.ForecastsSection.changeTheSearchOrThe")}</Empty></div>
      ) : (
        <div className={extra.length ? "overflow-x-auto" : ""}>
          <table className="num w-full table-fixed text-[13px]" style={{ minWidth: 860 + extra.length * 110 }}>
            <thead className="border-b bg-surface text-start text-[12px] text-subtle-foreground">{head}</thead>
            <tbody>
              {section("Live", live)}
              {section(live.length ? "Not live yet" : "Forecasts", rest)}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 px-6 py-2 text-[13px] text-subtle-foreground">
          <span>{at * PAGE + 1}–{Math.min(families.length, (at + 1) * PAGE)} of {families.length}</span>
          <button type="button" className="rounded-md border bg-background px-3 py-1 disabled:opacity-50" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button>
          <button type="button" className="rounded-md border bg-background px-3 py-1 disabled:opacity-50" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</button>
        </div>)}

      {refreshFor && (
        <RefreshPanel groupId={refreshFor.groupId} groupName={gname(refreshFor.groupId)} kind={refreshFor.kind} canEdit={can("forecast:create")} onClose={() => setRefreshFor(null)} onChanged={() => { sched.reload(); all.reload(); }}
          onOpenDraft={(id) => { const v = byId.get(id) ?? (all.data ?? []).find((x) => x.id === id); setRefreshFor(null); if (v) openVersion(v); }}
          onCompare={(id) => { const v = (all.data ?? []).find((x) => x.id === id); if (!v) return; const members = (all.data ?? []).filter((m) => m.wfmGroupId === v.wfmGroupId && m.kind === v.kind); const b = defaultBase(v, members); if (b) { setRefreshFor(null); setCmp({ v, members, base: b.id }); } }} />)}
      {cmp && <CompareDrawer version={cmp.v} members={cmp.members} baseId={cmp.base} onBase={(id) => setCmp({ ...cmp, base: id })} onClose={() => setCmp(null)} />}
      {pending?.kind === "publish" && (
        <Confirm title={tx("a.ForecastsSection.publishV", { seq: pending.v.seq })} confirmLabel={tx("a.ForecastsSection.publish")} busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={() => void confirm("")}>
          <p>{tx("a.ForecastsSection.staffingCoverageAndTheAuto", { seq: pending.v.seq })}{' '}{horizonLabel(pending.v.fromDay, pending.v.toDay)}.</p>
          {pending.v.kind === "SHORT"
            ? <ul className="mt-2 list-disc space-y-1 ps-5">{publishLines(pending.v, all.data ?? []).lines.map((l) => <li key={l}>{l}</li>)}</ul>
            : <p className="mt-2">{tx("a.ForecastsSection.theLongTermForecastThat")}</p>}
        </Confirm>)}
      {pending?.kind === "return" && (
        <Confirm title={tx("a.ForecastsSection.returnVToDraft", { seq: pending.v.seq })} confirmLabel={tx("a.ForecastsSection.returnToDraft")} reason busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={(r) => void confirm(r)}>
          <p>{tx("a.ForecastsSection.itCanBeChangedAgain")}</p>
        </Confirm>)}
      {pending?.kind === "archive" && (
        <Confirm title={tx("a.ForecastsSection.archiveV", { seq: pending.v.seq })} confirmLabel={tx("a.ForecastsSection.archive")} reason busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={(r) => void confirm(r)}>
          <p>{tx("a.ForecastsSection.itLeavesTheWorkingList")}</p>
        </Confirm>)}
      {pending?.kind === "unarchive" && (
        <Confirm title={`Restore v${pending.v.seq} as a draft`} confirmLabel="Restore" reason busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={(r) => void confirm(r)}>
          <p>It comes back to the working list as a draft. It needs to be submitted and approved again before it can be published.</p>
        </Confirm>)}
      {pending?.kind === "withdraw" && (
        <Confirm title={tx("a.ForecastsSection.withdrawV", { seq: pending.v.seq })} confirmLabel={tx("a.ForecastsSection.withdraw")} reason danger busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={(r) => void confirm(r)}>
          <p>{tx("a.ForecastsSection.itStopsBeingTheLive")}{' '}{horizonLabel(pending.v.fromDay, pending.v.toDay)}{' '}{tx("a.ForecastsSection.andIsArchivedNothingIs")}</p>
          <UsageNote usage={usage.data} verb="withdraw" />
        </Confirm>)}
      {cleanup && (
        <Confirm title={tx("a.ForecastsSection.clearOutVersionsOf", { name: cleanup.name })} confirmLabel={tx("a.ForecastsSection.delete", { size: cleanTicked.size })} reason danger busy={busy} error={error} disabled={cleanTicked.size === 0} onCancel={() => { setCleanup(null); setError(""); }}
          onConfirm={async (reason) => {
            setBusy(true); setError("");
            try {
              const r = await api<{ deleted: number; skipped: { name: string; reason: string }[] }>("/forecast/versions/delete", { method: "POST", body: { ids: [...cleanTicked], reason } });
              setCleanup(null); setNotice({ kind: "ok", text: `Deleted ${r.deleted} ${r.deleted === 1 ? "version" : "versions"}.${r.skipped.length ? ` ${r.skipped.length} left as they were: ${r.skipped.slice(0, 3).map((x) => `${x.name} (${x.reason})`).join("; ")}.` : ""}` }); await refresh();
            } catch (e: any) { setError(e.message); } finally { setBusy(false); }
          }}>
          <p>{tx("a.ForecastsSection.theVersionsThatAreNot")}</p>
          <div className="mt-2 max-h-56 space-y-1 overflow-auto rounded-md border border-[#E5E5E0] p-2">
            {cleanup.members.map((m) => (
              <label key={m.id} className="flex cursor-pointer items-center gap-2 text-[13px]">
                <input type="checkbox" checked={cleanTicked.has(m.id)} onChange={() => setCleanTicked((t) => { const n = new Set(t); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} />
                <span className="font-medium">v{m.seq}</span><span className="text-[#6B6B6B]">{STATUS_LABEL[m.status]} · {horizonLabel(m.fromDay, m.toDay)}</span>
              </label>
            ))}
          </div>
        </Confirm>)}
      {pending?.kind === "delete" && (
        <Confirm title={tx("a.ForecastsSection.deleteV", { seq: pending.v.seq })} confirmLabel={tx("a.ForecastsSection.delete2")} danger busy={busy} error={error} onCancel={() => setPending(null)} onConfirm={() => void confirm("")}>
          <p>{tx("a.ForecastsSection.andItsNumbersAreRemoved", { name: pending.v.name })}</p>
          <UsageNote usage={usage.data} verb="delete" />
        </Confirm>)}
    </div>
  );
}
