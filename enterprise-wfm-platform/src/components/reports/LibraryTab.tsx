/** Reports › Library: areas on the left and a table of reports (favourites first when there are any), and one report at a time with its filters, saved views and downloads. Timetables are set up under Administration › Alerts & Messaging. */
import React, { useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { api, download } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Input, Pill, Seg, Select } from '../forecasting/ui';
import { LoadFailed, Waiting } from '../common/loading';
import { FilterBar, ResultView, whenText, type Catalog, type Params, type ReportInfo, type Result, type Row } from './shared';
import { FiguresStrip } from './FiguresStrip';

export interface Opened { report: string; params: Params; /** a new object each time something asks to open a report */ at: number }
interface Job { id: string; title: string; format: string; status: string; rowCount: number | null; error: string | null; createdAt: string }

// when each report was last opened, remembered in this browser for the signed-in person only
const recentKey = () => { try { const u = JSON.parse(localStorage.getItem('wfm_session') ?? '{}'); return `wfm_reports_recent:${u?.user?.id ?? u?.id ?? u?.user?.username ?? u?.username ?? ''}`; } catch { return 'wfm_reports_recent:'; } };
const readRecent = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(recentKey()) ?? '{}') ?? {}; } catch { return {}; } };
const markOpened = (id: string) => { try { const all = Object.entries({ ...readRecent(), [id]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 12); localStorage.setItem(recentKey(), JSON.stringify(Object.fromEntries(all))); } catch { /* storage is full or off */ } };

const clean = (p: Params): Params => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Params;

const Viewer: React.FC<{ catalog: Catalog; id: string; initial: Params; onBack: () => void }> = ({ catalog, id, initial, onBack }) => {
  const { can } = useForecast();
  const saved = id.startsWith('ADHOC:') ? catalog.saved.find((s) => `ADHOC:${s.id}` === id) ?? null : null;
  const info: ReportInfo | null = catalog.reports.find((r) => r.id === id) ?? null;
  const label = info?.label ?? saved?.name ?? 'Report';
  const start: Params = { range: info?.future ? 'NEXT_7_DAYS' : 'LAST_7_DAYS', compare: !info?.future, ...initial };
  const [params, setParams] = useState<Params>(start);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [trail, setTrail] = useState<Params[]>([]);
  const [viewTick, setViewTick] = useState(0);
  const views = useApi<{ id: string; name: string; params: Params }[]>(`/reports/views/${encodeURIComponent(id)}`, [id, viewTick]);
  const [viewName, setViewName] = useState('');
  const latest = useRef(0);
  useEffect(() => { markOpened(id); }, [id]);

  const ready = !!saved || (!!info && (!info.groupRequired || !!params.groupId) && (!!params.range || (!!params.from && !!params.to)));
  const key = JSON.stringify(clean(params));
  const run = async () => {
    const mine = ++latest.current;
    setBusy(true); setError('');
    try {
      const r = await api<Result>('/reports/view', { method: 'POST', body: { report: id, ...clean(params) } });
      if (mine === latest.current) setResult(r);
    } catch (e: any) { if (mine === latest.current) { setError(e.message); setResult(null); } } finally { if (mine === latest.current) setBusy(false); }
  };
  useEffect(() => { if (ready) void run(); else setResult(null); }, [id, key]);

  const file = async (format: 'CSV' | 'XLSX' | 'PDF', background = false) => {
    setError(''); setNotice('');
    try {
      const body = { report: id, format, background, ...clean(params), compare: false };
      if (background) { await api('/reports/export', { method: 'POST', body }); setNotice('Being made. You will get a notification, and it appears under Downloads.'); }
      else await download('/reports/export', `${label.replace(/[^\w-]+/g, '-').toLowerCase()}.${format.toLowerCase()}`, { method: 'POST', body });
    } catch (e: any) { setError(e.message); }
  };

  /** Clicking the first column goes one level down: group to teams, team to people, person to their days. */
  const drill = (row: Row) => {
    if (!info) return null;
    const by = (want: string) => info.by.find((b) => b.id === want)?.id;
    let next: Params | null = null;
    if (row._groupId && by('team')) next = { ...params, groupId: row._groupId, by: 'team' };
    else if (row._teamId && by('person')) next = { ...params, teamId: row._teamId, by: 'person' };
    else if (row._employeeId && info.filters.includes('employee') && params.employeeId !== row._employeeId) next = { ...params, employeeId: row._employeeId, ...(by('period') ? { by: 'period' } : by('day') ? { by: 'day' } : {}) };
    else if (row._queueId && info.filters.includes('queue') && params.queueId !== row._queueId) next = { ...params, queueId: row._queueId, ...(by('period') ? { by: 'period' } : {}) };
    return next ? () => { setTrail([...trail, params]); setParams(next!); } : null;
  };

  return (
    <div className="space-y-4" data-testid="report-viewer">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button className="text-[12px] underline" onClick={onBack}>All reports</button>
          <h2 className="text-[18px] font-semibold text-[#171717]">{label}</h2>
          <p className="text-[12px] text-[#6B6B6B]">{info?.help ?? (saved ? `Made in the builder by ${saved.createdBy ?? 'someone'}.` : '')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn disabled={!ready} onClick={() => void file('XLSX')}>Excel</Btn>
          <Btn disabled={!ready} onClick={() => void file('CSV')}>CSV</Btn>
          {(info?.pdf ?? true) && <Btn disabled={!ready} onClick={() => void file('PDF')}>PDF</Btn>}
          <Btn disabled={!ready} onClick={() => void file('XLSX', true)} title="For large reports: carry on working and collect it later">Prepare in background</Btn>
        </div>
      </div>
      {info && (
        <div className="space-y-2">
          <FilterBar report={info} ranges={catalog.ranges} value={params} onChange={(p) => { setTrail([]); setParams(p); }} />
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            {!info.future && <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!params.compare} onChange={(e) => setParams({ ...params, compare: e.target.checked })} />Compare with the period before</label>}
            {(views.data?.length ?? 0) > 0 && <Select className="!w-auto" value="" aria-label="Saved views" onChange={(e) => { const v = views.data!.find((x) => x.id === e.target.value); if (v) { setParams({ ...v.params, compare: params.compare }); setViewName(v.name); } }}><option value="">Saved views…</option>{views.data!.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>}
            <Input className="!w-44" value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="Name these filters" aria-label="Name these filters" />
            <Btn disabled={!viewName.trim()} onClick={() => void (async () => { try { const { compare: _c, ...p } = clean(params); await api('/reports/views', { method: 'POST', body: { report: id, name: viewName.trim(), params: p } }); setViewTick((n) => n + 1); setNotice('View saved.'); } catch (e: any) { setError(e.message); } })()}>Save view</Btn>
            {views.data?.some((v) => v.name === viewName.trim()) && <button className="underline text-[#BC3F3F]" onClick={() => void (async () => { await api(`/reports/views/${views.data!.find((v) => v.name === viewName.trim())!.id}`, { method: 'DELETE' }); setViewName(''); setViewTick((n) => n + 1); })()}>Delete view</button>}
            {trail.length > 0 && <button className="underline" onClick={() => { setParams(trail[trail.length - 1]); setTrail(trail.slice(0, -1)); }}>← Back up one level</button>}
          </div>
        </div>)}
      {notice && <Banner kind="ok" onClose={() => setNotice('')}>{notice}</Banner>}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {!ready ? <Empty title={info?.groupRequired && !params.groupId ? 'Choose a WFM group to run this report' : 'Choose the dates'} /> : busy ? <Busy text="Working out the report…" /> : result && <ResultView result={result} onDrill={drill} />}
    </div>
  );
};

const Downloads: React.FC = () => {
  const [tick, setTick] = useState(0);
  const jobs = useApi<Job[]>('/reports/jobs', [tick]);
  const [error, setError] = useState('');
  const waiting = jobs.data?.some((j) => j.status === 'RUNNING');
  useEffect(() => { if (!waiting) return; const t = setTimeout(() => { jobs.reload(); }, 4000); return () => clearTimeout(t); }, [waiting, jobs.data]);
  return (
    <Card title="Downloads" sub="Reports prepared in the background are kept for 7 days.">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {!jobs.data ? (jobs.error ? <LoadFailed what="your downloads" error={jobs.error} reload={jobs.reload} /> : <Waiting what="your downloads" shape="table" reload={jobs.reload} />) : jobs.data.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">Nothing prepared yet.</p> : (
        <ul className="divide-y divide-[#E5E5E0]">{jobs.data.map((j) => <li key={j.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span>{j.title} · {j.format} · {whenText(j.createdAt)}</span>
          {j.status === 'DONE' ? <button className="underline" onClick={() => download(`/reports/jobs/${j.id}/download`, `${j.title.replace(/[^\w-]+/g, '-').toLowerCase()}.${j.format.toLowerCase()}`).catch((e) => setError(e.message))}>Download ({j.rowCount} rows)</button>
            : <Pill tone={j.status === 'FAILED' ? 'bad' : 'warn'}>{j.status === 'FAILED' ? j.error ?? 'Failed' : 'Being made'}</Pill>}
        </li>)}</ul>)}
      <button className="text-[12px] underline mt-2" onClick={() => setTick((n) => n + 1)}>Refresh</button>
    </Card>
  );
};

export const LibraryTab: React.FC<{ opened: Opened | null; onClose: () => void; onOpen: (report: string, params: Params) => void }> = ({ opened, onClose, onOpen }) => {
  const { can } = useForecast();
  const [tick, setTick] = useState(0);
  const catalog = useApi<Catalog>('/reports/catalog', [tick]);
  const [q, setQ] = useState('');
  const [section, setSection] = useState('reports');
  const [picked, setPicked] = useState<string | null>(null);
  if (!catalog.data) return catalog.error ? <LoadFailed what="the reports" error={catalog.error} reload={catalog.reload} /> : <Waiting what="the reports" shape="table" reload={catalog.reload} />;
  const c = catalog.data;
  if (opened) return <Viewer key={opened.at} catalog={c} id={opened.report} initial={opened.params} onBack={onClose} />;

  const star = async (id: string, on: boolean) => { await api(`/reports/favourites/${encodeURIComponent(id)}`, { method: 'PUT', body: { on } }); setTick((n) => n + 1); catalog.reload(); };
  const needle = q.trim().toLowerCase();
  const all = [
    ...c.reports.map((r) => ({ id: r.id, area: r.area as string, label: r.label, help: r.help })),
    ...c.saved.map((s) => ({ id: `ADHOC:${s.id}`, area: 'Saved reports', label: s.name, help: `Made in the builder by ${s.createdBy ?? 'someone'}.` })),
  ];
  const recent = readRecent();
  const favourites = all.filter((r) => c.favourites.includes(r.id));
  const recents = all.filter((r) => recent[r.id]).sort((a, b) => recent[b.id] - recent[a.id]);
  const groups = [
    { id: '@favourites', label: 'Favourites', rows: favourites },
    { id: '@recent', label: 'Recent', rows: recents },
    { id: '@all', label: 'All reports', rows: all },
    ...[...new Set(all.map((r) => r.area))].map((a) => ({ id: a, label: a, rows: all.filter((r) => r.area === a) })),
  ];
  const current = groups.find((g) => g.id === picked) ?? groups[favourites.length ? 0 : 2];
  // searching looks through every report, whichever list is picked
  const rows = needle ? all.filter((r) => `${r.label} ${r.help} ${r.area}`.toLowerCase().includes(needle)) : current.rows;
  const empty = needle ? 'No report matches that' : current.id === '@favourites' ? 'No favourites yet. Use the star beside a report.' : current.id === '@recent' ? 'Reports you open will be listed here.' : 'There are no reports your role can run';
  return (
    <div className="space-y-4" data-testid="report-library">
      <FiguresStrip onOpen={onOpen} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Seg value={section} onChange={setSection} options={[{ id: 'reports', label: 'Reports' }, { id: 'downloads', label: 'Downloads' }]} />
        {section === 'reports' && <Input className="!w-64" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reports" aria-label="Search reports" />}
      </div>
      {section === 'downloads' ? <Downloads /> : (
        <div className="flex flex-col md:flex-row gap-4 items-start">
          <nav aria-label="Report lists" className="w-full md:w-48 shrink-0 flex flex-row flex-wrap md:flex-col gap-0.5">
            {groups.map((g, i) => (
              <button key={g.id} onClick={() => { setPicked(g.id); setQ(''); }} aria-current={!needle && current.id === g.id ? 'true' : undefined}
                className={`flex items-center justify-between gap-3 rounded px-3 py-1.5 text-start text-[13px] ${i === 3 ? 'md:mt-3' : ''} ${!needle && current.id === g.id ? 'bg-[#F0F0EB] font-semibold text-[#171717]' : 'text-[#525252] hover:bg-[#FAFAF8]'}`}>
                <span>{g.label}</span><span className="text-[11px] text-[#6B6B6B] tabular-nums">{g.rows.length}</span>
              </button>))}
          </nav>
          <div className="flex-1 min-w-0 w-full">
            {!rows.length ? <Empty title={empty} /> : (
              <div className="overflow-x-auto rounded-lg border border-[#E5E5E0]">
                <table className="w-full text-[13px]">
                  <thead className="bg-[#FAFAF8] text-[11px] uppercase tracking-wider text-[#6B6B6B]">
                    <tr><th className="w-10 px-3 py-2"><span className="sr-only">Favourite</span></th><th className="px-3 py-2 text-start font-semibold">Name</th><th className="px-3 py-2 text-start font-semibold">What it answers</th><th className="px-3 py-2 text-start font-semibold">Area</th><th className="px-3 py-2 text-start font-semibold">Last opened</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0]">
                    {rows.map((r) => { const on = c.favourites.includes(r.id); return (
                      <tr key={r.id} className="hover:bg-[#FAFAF8] cursor-pointer" onClick={() => onOpen(r.id, {})}>
                        <td className="px-3 py-2"><button aria-label={on ? `Remove ${r.label} from favourites` : `Add ${r.label} to favourites`} aria-pressed={on} onClick={(e) => { e.stopPropagation(); void star(r.id, !on); }}>
                          <Star className={`w-4 h-4 ${on ? 'fill-[#B7791F] text-[#B7791F]' : 'text-[#9A9A94]'}`} /></button></td>
                        <td className="px-3 py-2 whitespace-nowrap"><button className="font-semibold text-[#171717] text-start" onClick={(e) => { e.stopPropagation(); onOpen(r.id, {}); }}>{r.label}</button></td>
                        <td className="px-3 py-2 text-[#525252]">{r.help}</td>
                        <td className="px-3 py-2 text-[#6B6B6B] whitespace-nowrap">{r.area}</td>
                        <td className="px-3 py-2 text-[#6B6B6B] whitespace-nowrap">{recent[r.id] ? whenText(new Date(recent[r.id]).toISOString()) : '–'}</td>
                      </tr>); })}
                  </tbody>
                </table>
              </div>)}
          </div>
        </div>)}
    </div>
  );
};
