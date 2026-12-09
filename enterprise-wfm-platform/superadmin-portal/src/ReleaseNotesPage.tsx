/**
 * Release notes: write a release, publish it into the apps' "What's new", email it to organisation administrators, and set the company name and logo used on the
 * email and the PDF.
 */
import React, { useEffect, useState } from 'react';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Kind = 'NEW' | 'IMPROVED' | 'FIXED';
type Area = 'PAY' | 'SCHEDULING' | 'REPORTS' | 'FORECASTING' | 'ACCOUNT' | 'OTHER';
interface Item { kind: Kind; title: string; body: string; screen: string; area?: Area; highlight?: boolean }
interface Check { text: string; screen: string }
const AREAS: [Area, string][] = [['PAY', 'Pay and leave'], ['SCHEDULING', 'Scheduling'], ['REPORTS', 'Reports'], ['FORECASTING', 'Forecasting'], ['ACCOUNT', 'Sign-in and account'], ['OTHER', 'Other']];
const firstSentence = (t: string) => t.split(/(?<=[.!?])\s/)[0] ?? '';
interface Release {
  id: string; version: string; title: string; summary: string; checks: Check[]; items: Item[]; serviceNotice: boolean; status: 'DRAFT' | 'PUBLISHED'; publishedAt: string | null;
  emailed: number; failed: number; waiting: number; lastError: string | null;
  /** prepared from the release file that came with the installed version */
  automatic: boolean;
}
type Draft = Pick<Release, 'version' | 'title' | 'summary' | 'checks' | 'items' | 'serviceNotice'> & { id: string | null; status: 'DRAFT' | 'PUBLISHED' };

/** The admin app's screens, so a change can point at one: it gets the "Open this screen" link and, when it is new, a "New" tag. Keep in step with the app's menu. */
const SCREENS: [string, [string, string][]][] = [
  ['Workforce', [['workforce/employees', 'Employees'], ['workforce/teams', 'Teams'], ['workforce/org-chart', 'Org chart'], ['workforce/skills', 'Skills'], ['workforce/availability', 'Availability'], ['workforce/time-off', 'Time Off'], ['workforce/attendance', 'Time & Attendance'], ['workforce/payroll', 'Payroll']]],
  ['Forecasting', [['forecasting/forecast-dashboard', 'Forecast Dashboard'], ['forecasting/all-forecasts', 'Forecasts'], ['forecasting/forecast-builder', 'Forecast Builder'], ['forecasting/adjustments', 'Adjustments'], ['forecasting/scenarios', 'Scenarios'], ['forecasting/capacity-plan', 'Staffing'], ['forecasting/accuracy-heatmap', 'Forecast quality']]],
  ['Scheduling', [['scheduling/schedule-timeline', 'Schedule Timeline'], ['scheduling/generate-schedule', 'Generate Schedule'], ['scheduling/year-plan', 'Year Plan'], ['scheduling/schedule-quality', 'Schedule Quality'], ['scheduling/shift-templates', 'Shift Templates'], ['scheduling/all-schedules', 'All Schedules'], ['scheduling/shift-swaps', 'Shift Swaps'], ['scheduling/vto-overtime', 'VTO & Overtime'], ['scheduling/shift-bidding', 'Shift Bidding']]],
  ['Intraday & RTA', [['intraday/live-coverage', 'Live Coverage'], ['intraday/adherence', 'Real-Time Adherence'], ['intraday/break-optimizer', 'Break Optimizer'], ['intraday/ai-recommendations', 'Recommended Actions']]],
  ['Reports', [['reports/report-library', 'Report Library'], ['reports/report-builder', 'Report Builder'], ['reports/report-data', 'Connect Tools']]],
  ['Configuration', [['configuration/organisation', 'Organisation'], ['configuration/wfm-groups', 'WFM Groups'], ['configuration/activities', 'Activity Definitions'], ['configuration/scheduling-rules', 'Scheduling Rules'], ['configuration/work-calendar', 'Work Calendar'], ['configuration/integration-station', 'Integration Station'], ['configuration/hr-system', 'HR System'], ['configuration/compliance-packs', 'Compliance Packs'], ['configuration/self-service-rules', 'Self-Service Rules']]],
  ['Data Management', [['data-management/staged-imports', 'Staged Ingestion'], ['data-management/data-quality', 'Data Quality'], ['data-management/scheduled-syncs', 'Data Feeds']]],
  ['Security & Access', [['administration/workspaces', 'Workspaces & Organisation'], ['administration/users', 'Users Directory'], ['administration/roles', 'RBAC Matrix'], ['administration/api-access', 'API & Single Sign-On'], ['administration/alerts-reports', 'Alerts & Messaging'], ['administration/license', 'License & Subscription']]],
  ['Other', [['overview', 'Overview'], ['audit', 'Audit & Governance']]],
];

const inputCls = 'w-full h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]';
const areaCls = inputCls.replace('h-9', 'py-2 leading-relaxed');
const card = 'bg-white border border-[#E5E5E0] rounded-lg shadow-xs';
const btn = 'px-4 py-2 rounded bg-[#171717] hover:bg-[#333] disabled:opacity-50 text-white text-[13px] font-semibold';
const btn2 = 'px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] disabled:opacity-50 text-[13px] font-semibold text-[#171717]';
const label = 'block text-[12px] font-semibold text-[#171717] space-y-1';
type Msg = { ok: boolean; text: string } | null;
const Note: React.FC<{ m: Msg }> = ({ m }) => (m ? <p role="status" className={`text-[12px] ${m.ok ? 'text-[#2A7553]' : 'text-[#BC3F3F]'}`}>{m.text}</p> : null);

const blank = (): Draft => ({ id: null, status: 'DRAFT', version: '', title: '', summary: '', checks: [], serviceNotice: false, items: [{ kind: 'NEW', title: '', body: '', screen: '', area: 'OTHER' }] });
const post = (body?: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body ?? {}) });

/** What gets saved, and what the preview and a test email are built from. */
const content = (d: Draft) => ({ version: d.version, title: d.title, summary: d.summary, checks: d.checks.filter((c) => c.text.trim()), serviceNotice: d.serviceNotice, items: d.items.filter((i) => i.title.trim()) });

const CHIP: Record<Kind, [string, string]> = { NEW: ['New', 'bg-[#EAF5EF] text-[#2A7553]'], IMPROVED: ['Improved', 'bg-[#EAF0F7] text-[#33597F]'], FIXED: ['Fixed', 'bg-[#F5F5F2] text-[#525252]'] };
const ORDER: Kind[] = ['NEW', 'IMPROVED', 'FIXED'];
interface Built { subject: string; html: string; pdf: string; fileName: string }

/** The release as people will get it: the app's panel, the email and the PDF, made from what is typed. Nothing is saved. */
const Preview: React.FC<{ api: Api; draft: Draft; publishedAt: string | null; onClose: () => void }> = ({ api, draft, publishedAt, onClose }) => {
  const [view, setView] = useState<'app' | 'email' | 'pdf'>('app');
  const [built, setBuilt] = useState<Built | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let url = '', live = true;
    api<Built>('/releases/preview', post({ id: draft.id, release: content(draft) })).then((r) => {
      if (!live) return;
      url = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' }));
      setBuilt(r); setPdfUrl(url);
    }).catch((e) => live && setError(e.message));
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => { live = false; window.removeEventListener('keydown', esc); if (url) URL.revokeObjectURL(url); };
  }, []);

  const shown = content(draft);
  const items = shown.items.slice().sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const marked = shown.items.filter((i) => i.highlight);
  const top = (marked.length ? marked : items).slice(0, 3);
  const areas = AREAS.map(([id, name]) => ({ id, name, items: items.filter((i) => (i.area ?? 'OTHER') === id) })).filter((g) => g.items.length);
  const heading = 'text-[11px] font-semibold uppercase tracking-wider news-accent';
  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Preview" className="w-full max-w-3xl h-[90vh] bg-white rounded-lg border border-[#E5E5E0] shadow-lg flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E5E0]">
          <div className="flex items-center gap-1" role="tablist">
            {([['app', 'What’s new'], ['email', 'Email'], ['pdf', 'PDF']] as const).map(([id, name]) => (
              <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)} className={`px-3 py-1.5 rounded text-[13px] border ${view === id ? 'border-[#171717] font-semibold text-[#171717]' : 'border-transparent text-[#525252] hover:bg-[#F5F5F2]'}`}>{name}</button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[12px] text-[#6B6B6B]">Preview only. Nothing is saved.</span>
            <button className={btn2} onClick={onClose}>Close</button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-[#F5F5F2]">
          {error && <p className="p-4 text-[13px] text-[#BC3F3F]">{error}</p>}
          {view === 'app' && (
            <div className="max-w-md mx-auto min-h-full bg-white border-x border-[#E5E5E0] px-5 py-4 space-y-3">
              <div className="text-[15px] font-semibold text-[#171717] pb-3 border-b border-[#E5E5E0]">What’s new</div>
              <div>
                <div className="text-[11px] text-[#6B6B6B]">{draft.version || 'No version yet'} · {new Date(publishedAt ?? Date.now()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</div>
                <h3 className="text-[15px] font-semibold text-[#171717] mt-0.5">{draft.title || 'Untitled release'}</h3>
              </div>
              {shown.checks.length > 0 && (
                <div className="rounded border border-[#E9D9B4] bg-[#FFF8E6] p-3 text-[#8F6200]">
                  <div className="text-[11px] font-semibold uppercase tracking-wider">Check these ({shown.checks.length})</div>
                  <ul className="mt-1.5 space-y-1.5">{shown.checks.map((c, n) => <li key={n} className="flex items-start justify-between gap-3 text-[12px] leading-relaxed"><span>• {c.text}</span>{c.screen && <span className="shrink-0 font-semibold underline">View</span>}</li>)}</ul>
                </div>
              )}
              {items.length === 0 && <p className="text-[12px] text-[#8F6200]">No changes with a title yet.</p>}
              {top.length > 0 && (
                <div className="space-y-2">
                  <div className={heading}>Highlights</div>
                  {top.map((i, n) => (
                    <div key={n} className="news-card rounded border border-[#E5E5E0] p-2.5 flex items-start justify-between gap-3">
                      <div><div className="text-[13px] font-semibold text-[#171717]">{i.title}</div>{i.body && <p className="text-[12px] text-[#525252] leading-relaxed">{firstSentence(i.body)}</p>}</div>
                      {i.screen && <span className="shrink-0 text-[12px] font-semibold news-accent underline">View</span>}
                    </div>
                  ))}
                </div>
              )}
              {areas.length > 0 && (
                <div>
                  <div className={heading}>All changes</div>
                  <div className="mt-1 divide-y divide-[#E5E5E0] border-y border-[#E5E5E0]">
                    {areas.map((g) => (
                      <details key={g.id}>
                        <summary className="flex items-center justify-between py-2 cursor-pointer text-[13px] font-semibold text-[#171717]"><span>{g.name}</span><span className="text-[12px] font-normal text-[#6B6B6B]">{g.items.length}</span></summary>
                        <ul className="space-y-2.5 pb-3">
                          {g.items.map((i, n) => (
                            <li key={n}>
                              <div className="flex items-start gap-2"><span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${CHIP[i.kind][1]}`}>{CHIP[i.kind][0]}</span><span className="text-[13px] font-semibold text-[#171717]">{i.title}</span></div>
                              {i.body && <p className="text-[12px] text-[#525252] mt-1 leading-relaxed">{i.body}</p>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  </div>
                </div>
              )}
              <span className="inline-block text-[12px] font-semibold news-accent underline">Download as PDF</span>
              <p className="text-[11px] text-[#6B6B6B] border-t border-[#E5E5E0] pt-3">Each person sees only the changes for screens in their own menu.</p>
            </div>
          )}
          {view !== 'app' && !built && !error && <p className="p-4 text-[13px] text-[#6B6B6B]">Building…</p>}
          {view === 'email' && built && (
            <div className="h-full flex flex-col">
              <div className="px-4 py-2 bg-white border-b border-[#E5E5E0] text-[12px] text-[#525252]">Subject: <b className="text-[#171717]">{built.subject}</b></div>
              {/* sandboxed: the email is shown, and nothing in it can run or leave the frame */}
              <iframe title="Email preview" sandbox="" srcDoc={built.html} className="flex-1 w-full border-0" />
            </div>
          )}
          {view === 'pdf' && built && (
            <div className="h-full flex flex-col">
              <div className="px-4 py-2 bg-white border-b border-[#E5E5E0] text-[12px]"><a href={pdfUrl} download={built.fileName} className="font-semibold text-[#171717] underline">Download this PDF</a></div>
              <iframe title="PDF preview" src={pdfUrl} className="flex-1 w-full border-0" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface Person { organisation: string; name: string; email: string | null }
interface Audience { send: (Person & { state: 'NEW' | 'SENT' | 'FAILED' | 'PENDING' })[]; leftOut: (Person & { reason: 'NO_EMAIL' | 'SWITCHED_OFF' | 'SAME_ADDRESS' })[] }
const STATE: Record<Audience['send'][number]['state'], [string, string]> = { NEW: ['Will get it', 'text-[#171717]'], SENT: ['Already sent, skipped', 'text-[#6B6B6B]'], FAILED: ['Failed before, will try again', 'text-[#A33535]'], PENDING: ['Waiting to go', 'text-[#8F6200]'] };
const WHY: Record<Audience['leftOut'][number]['reason'], string> = { NO_EMAIL: 'No email address', SWITCHED_OFF: 'Switched release emails off', SAME_ADDRESS: 'Same address as someone above' };

/** Everyone the email would go to, and the administrators it would miss, so there is no guessing before pressing Send. */
const Recipients: React.FC<{ audience: Audience }> = ({ audience }) => {
  const cell = 'px-3 py-1.5 text-start';
  const table = (rows: (Person & { note: string; tone: string })[]) => (
    <table className="w-full text-[12px] text-[#171717]">
      <thead className="bg-[#FAFAF8] text-[#737373] sticky top-0"><tr>{['Organisation', 'Name', 'Email', ''].map((h, n) => <th key={n} scope="col" className={`${cell} font-semibold`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((p, n) => <tr key={n} className="border-t border-[#E5E5E0]"><td className={cell}>{p.organisation}</td><td className={cell}>{p.name}</td><td className={`${cell} break-all`}>{p.email || '–'}</td><td className={`${cell} ${p.tone}`}>{p.note}</td></tr>)}</tbody>
    </table>
  );
  return (
    <div className="space-y-2" data-recipients>
      <div className="max-h-64 overflow-auto border border-[#E5E5E0] rounded">
        {audience.send.length ? table(audience.send.map((p) => ({ ...p, note: STATE[p.state][0], tone: STATE[p.state][1] }))) : <p className="p-3 text-[12px] text-[#8F6200]">Nobody would get it. Administrators need an email address.</p>}
      </div>
      {audience.leftOut.length > 0 && (
        <>
          <p className="text-[12px] font-semibold text-[#171717]">Will not get it ({audience.leftOut.length})</p>
          <div className="max-h-40 overflow-auto border border-[#E5E5E0] rounded">{table(audience.leftOut.map((p) => ({ ...p, note: WHY[p.reason], tone: 'text-[#8F6200]' })))}</div>
        </>
      )}
    </div>
  );
};

const Branding: React.FC<{ api: Api }> = ({ api }) => {
  const [companyName, setName] = useState('');
  const [logo, setLogo] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => { api<{ companyName: string; logo: string | null }>('/releases/branding').then((b) => { setName(b.companyName); setLogo(b.logo); }).catch((e) => setMsg({ ok: false, text: e.message })); }, []);
  const pick = (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type) || file.size > 280_000) return setMsg({ ok: false, text: 'Choose a PNG or JPEG picture under 280 KB.' });
    const reader = new FileReader();
    reader.onload = () => { setLogo(String(reader.result)); setMsg(null); };
    reader.readAsDataURL(file);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('/releases/branding', { method: 'PUT', body: JSON.stringify({ companyName, logo }) }); setMsg({ ok: true, text: 'Saved.' }); } catch (x: any) { setMsg({ ok: false, text: x.message }); }
  };
  return (
    <form onSubmit={save} className={`${card} p-4 space-y-3`}>
      <h3 className="text-[14px] font-bold text-[#171717]">Name and logo on the email and PDF</h3>
      <div className="flex flex-wrap items-end gap-4">
        <label className={`${label} w-64`}>Company name<input className={inputCls} value={companyName} onChange={(e) => setName(e.target.value)} /></label>
        <label className={label}>Logo (PNG or JPEG)<input type="file" accept="image/png,image/jpeg" className="block text-[12px] font-normal" onChange={(e) => pick(e.target.files?.[0])} /></label>
        {logo && <div className="flex items-center gap-2"><img src={logo} alt="Logo preview" className="max-h-10 max-w-[160px] border border-[#E5E5E0] rounded p-1" /><button type="button" className="text-[12px] underline text-[#525252]" onClick={() => setLogo(null)}>Remove</button></div>}
        <button className={btn2} disabled={companyName.trim().length < 2}>Save</button>
      </div>
      <Note m={msg} />
    </form>
  );
};

export const ReleaseNotesPage: React.FC<{ api: Api }> = ({ api }) => {
  const [list, setList] = useState<{ releases: Release[]; emailReady: boolean; administrators: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [testTo, setTestTo] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [showList, setShowList] = useState(false);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [audienceError, setAudienceError] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');                     // the stored wording of the release being edited
  const [previewing, setPreviewing] = useState(false);
  const load = () => api<{ releases: Release[]; emailReady: boolean; administrators: number }>('/releases').then(setList).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { load(); }, []);
  // while emails are going out, keep the counts current
  const waiting = list?.releases.some((r) => r.waiting > 0);
  useEffect(() => { if (!waiting) return; const t = setInterval(load, 3000); return () => clearInterval(t); }, [waiting]);

  // who the email would reach: read again when the release, its service-notice tick or the sending counts change
  const counts = list?.releases.find((r) => r.id === draft?.id);
  const editing = !!draft, releaseId = draft?.id, serviceNotice = !!draft?.serviceNotice;
  useEffect(() => {
    if (!editing) return;
    let live = true;
    setAudienceError('');
    api<Audience>(`/releases/recipients?serviceNotice=${serviceNotice}${releaseId ? `&releaseId=${releaseId}` : ''}`)
      .then((a) => live && setAudience(a)).catch((e) => live && setAudienceError(e.message));
    return () => { live = false; };
  }, [editing, releaseId, serviceNotice, counts?.emailed, counts?.failed, counts?.waiting]);
  const toSend = audience?.send.filter((p) => p.state !== 'SENT').length ?? 0;

  const open = (r: Release) => {
    const d: Draft = { id: r.id, status: r.status, version: r.version, title: r.title, summary: r.summary, checks: r.checks, serviceNotice: r.serviceNotice, items: r.items };
    setDraft(d); setSaved(JSON.stringify(content(d))); setMsg(null); setConfirmSend(false); setShowList(false); setAudience(null);
  };
  const run = async (work: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const done = await work(); await load(); if (done) setMsg({ ok: true, text: done }); } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  /** Only "Save" and "Publish" store anything; preview, test and email never do. */
  const save = async (d: Draft): Promise<string> => {
    const body = JSON.stringify(content(d));
    if (d.id) { await api(`/releases/${d.id}`, { method: 'PUT', body }); setSaved(body); return d.id; }
    const { id } = await api<{ id: string }>('/releases', { method: 'POST', body });
    setDraft({ ...d, id }); setSaved(body);
    return id;
  };
  const setItem = (n: number, change: Partial<Item>) => setDraft((d) => d && { ...d, items: d.items.map((i, k) => (k === n ? { ...i, ...change } : i)) });
  const current = list?.releases.find((r) => r.id === draft?.id);

  if (!list) return <div className="space-y-3"><p className="text-[13px] text-[#6B6B6B]">Loading…</p><Note m={msg} /></div>;

  if (!draft) return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-[#6B6B6B]">Publishing shows a release under “What’s new” in every organisation. Emailing it is a separate step. Announce only what is already live.</p>
        <button className={btn} onClick={() => { setDraft(blank()); setSaved(''); setMsg(null); setShowList(false); setAudience(null); }}>New release</button>
      </div>
      <Note m={msg} />
      <div className={`${card} divide-y divide-[#E5E5E0]`}>
        {list.releases.length === 0 && <p className="p-4 text-[13px] text-[#6B6B6B]">No releases yet.</p>}
        {list.releases.map((r) => (
          <div key={r.id} className="flex items-center gap-3 pe-4 hover:bg-[#FAFAF8]">
            <button onClick={() => open(r)} className="flex-1 min-w-0 text-start p-4">
              <span className="block text-[13px] font-semibold text-[#171717]">{r.title}</span>
              <span className="block text-[12px] text-[#6B6B6B]">{r.version} · {r.items.length} change{r.items.length === 1 ? '' : 's'}{r.automatic && r.status === 'DRAFT' ? ' · prepared automatically' : ''}{r.publishedAt && r.status === 'PUBLISHED' ? ` · published ${new Date(r.publishedAt).toLocaleDateString()}` : ''}{r.emailed ? ` · emailed to ${r.emailed}` : ''}{r.failed ? ` · ${r.failed} failed` : ''}</span>
            </button>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${r.status === 'PUBLISHED' ? 'bg-[#EAF5EF] text-[#2A7553]' : 'bg-[#F5F5F2] text-[#525252]'}`}>{r.status === 'PUBLISHED' ? 'Published' : 'Draft'}</span>
            {r.status === 'DRAFT' && <button className={btn} disabled={busy || !r.items.length} onClick={() => run(async () => { await api(`/releases/${r.id}/publish`, post()); return `Published “${r.title}”. It now shows under “What’s new”.`; })}>Publish</button>}
          </div>
        ))}
      </div>
      <Branding api={api} />
    </div>
  );

  const published = draft.status === 'PUBLISHED';
  const unsavedChanges = JSON.stringify(content(draft)) !== saved;
  return (
    <div className="space-y-4 max-w-3xl">
      <button className="text-[12px] text-[#525252] underline" onClick={() => { setDraft(null); setMsg(null); setConfirmSend(false); }}>Back to all releases</button>
      <div className={`${card} p-4 space-y-3`}>
        <div className="grid grid-cols-[140px_1fr] gap-3">
          <label className={label}>Version<input className={inputCls} value={draft.version} placeholder="2026.12" onChange={(e) => setDraft({ ...draft, version: e.target.value })} /></label>
          <label className={label}>Title<input className={inputCls} value={draft.title} placeholder="Faster schedules and safer sign-in" onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
        </div>
        <label className={label}>Summary (shown in the PDF)<textarea className={areaCls} rows={2} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} /></label>
        <fieldset className="space-y-2">
          <legend className="text-[12px] font-semibold text-[#171717]">Check these: anything that now behaves differently (leave empty if nothing does)</legend>
          {draft.checks.map((c, n) => {
            const set = (change: Partial<Check>) => setDraft({ ...draft, checks: draft.checks.map((x, k) => (k === n ? { ...x, ...change } : x)) });
            return (
              <div key={n} className="flex items-center gap-2" data-check={n}>
                <input className={inputCls} aria-label={`Thing to check ${n + 1}`} value={c.text} maxLength={300} onChange={(e) => set({ text: e.target.value })} />
                <select className={`${inputCls} max-w-[180px]`} aria-label={`Screen for thing to check ${n + 1}`} value={c.screen} onChange={(e) => set({ screen: e.target.value })}>
                  <option value="">No screen</option>
                  {SCREENS.map(([group, screens]) => <optgroup key={group} label={group}>{screens.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>)}
                </select>
                <button type="button" className="text-[12px] text-[#BC3F3F] underline" onClick={() => setDraft({ ...draft, checks: draft.checks.filter((_, k) => k !== n) })}>Remove</button>
              </div>
            );
          })}
          {draft.checks.length < 10 && <button type="button" className={btn2} onClick={() => setDraft({ ...draft, checks: [...draft.checks, { text: '', screen: '' }] })}>Add a thing to check</button>}
        </fieldset>
        <label className="flex items-start gap-2 text-[12px] text-[#171717]"><input type="checkbox" className="mt-0.5" checked={draft.serviceNotice} onChange={(e) => setDraft({ ...draft, serviceNotice: e.target.checked })} /><span><b>Service notice</b> (security or downtime): the email also goes to administrators who switched release emails off.</span></label>
      </div>

      {draft.items.map((i, n) => (
        <div key={n} className={`${card} p-4 space-y-2`} data-item={n}>
          <div className="grid grid-cols-[130px_1fr] gap-3">
            <label className={label}>Type<select className={inputCls} value={i.kind} onChange={(e) => setItem(n, { kind: e.target.value as Kind })}><option value="NEW">New</option><option value="IMPROVED">Improved</option><option value="FIXED">Fixed</option></select></label>
            <label className={label}>What changed<input className={inputCls} value={i.title} onChange={(e) => setItem(n, { title: e.target.value })} /></label>
          </div>
          <label className={label}>Details, in plain words<textarea className={areaCls} rows={2} value={i.body} onChange={(e) => setItem(n, { body: e.target.value })} /></label>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className={`${label} w-48`}>Area<select className={inputCls} value={i.area ?? 'OTHER'} onChange={(e) => setItem(n, { area: e.target.value as Area })}>{AREAS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="flex items-center gap-1.5 h-9 text-[12px] text-[#171717]"><input type="checkbox" checked={!!i.highlight} disabled={!i.highlight && draft.items.filter((x) => x.highlight).length >= 3} onChange={(e) => setItem(n, { highlight: e.target.checked })} />Highlight (up to 3)</label>
            <label className={`${label} w-64`}>Screen (optional)<select className={inputCls} value={i.screen} onChange={(e) => setItem(n, { screen: e.target.value })}>
              <option value="">No particular screen</option>
              {SCREENS.map(([group, screens]) => <optgroup key={group} label={group}>{screens.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>)}
            </select></label>
            <button className="text-[12px] text-[#BC3F3F] underline" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, k) => k !== n) })}>Remove</button>
          </div>
        </div>
      ))}
      <button className={btn2} onClick={() => setDraft({ ...draft, items: [...draft.items, { kind: 'NEW', title: '', body: '', screen: '', area: 'OTHER' }] })}>Add a change</button>

      <div className={`${card} p-4 space-y-3`}>
        <div className="flex flex-wrap gap-2">
          <button className={btn2} disabled={busy} onClick={() => run(async () => { await save(draft); return 'Saved.'; })}>{published ? 'Save changes' : 'Save draft'}</button>
          <button className={btn2} onClick={() => setPreviewing(true)}>Preview</button>
          {published
            ? <button className={btn2} disabled={busy} onClick={() => run(async () => { await api(`/releases/${draft.id}/unpublish`, post()); setDraft({ ...draft, status: 'DRAFT' }); setConfirmSend(false); return 'Taken back to a draft. It is no longer shown in the apps.'; })}>Unpublish</button>
            : <button className={btn} disabled={busy} onClick={() => run(async () => { const id = await save(draft); await api(`/releases/${id}/publish`, post()); setDraft((d) => d && { ...d, id, status: 'PUBLISHED' }); return 'Published. It now shows under “What’s new”.'; })}>Publish</button>}
          {!published && draft.id && <button className="text-[12px] text-[#BC3F3F] underline ms-auto" disabled={busy} onClick={() => run(async () => { await api(`/releases/${draft.id}`, { method: 'DELETE' }); setDraft(null); return 'Draft deleted.'; })}>Delete draft</button>}
        </div>
        <div className="border-t border-[#E5E5E0] pt-3 space-y-2">
          <h4 className="text-[13px] font-bold text-[#171717]">Email</h4>
          {audienceError ? <p className="text-[12px] text-[#BC3F3F]">{audienceError}</p> : audience && <>
            <p className="text-[12px] text-[#171717]">
              <b>{audience.send.length}</b> administrator{audience.send.length === 1 ? '' : 's'} on the list{audience.leftOut.length ? `, ${audience.leftOut.length} left out` : ''}.{' '}
              {!confirmSend && <button type="button" className="underline font-semibold" aria-expanded={showList} onClick={() => setShowList(!showList)}>{showList ? 'Hide the list' : 'See who gets it'}</button>}
            </p>
            {(showList || confirmSend) && <Recipients audience={audience} />}
          </>}
          {!list.emailReady ? <p className="text-[12px] text-[#8F6200]">Set up the mail server first, under Settings, then Email.</p> : <>
            <div className="flex flex-wrap gap-2 items-center">
              <input className={`${inputCls} max-w-xs`} type="email" placeholder="you@company.com" aria-label="Test address" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
              <button className={btn2} disabled={busy || !testTo.includes('@')} onClick={() => run(async () => { const r = await api<{ ok: boolean; error?: string }>('/releases/preview/test', post({ id: draft.id, release: content(draft), to: testTo })); if (!r.ok) throw new Error(r.error); return `Test sent to ${testTo}.`; })}>Send a test</button>
            </div>
            <p className="text-[12px] text-[#6B6B6B]">A test is the same email administrators get. They download the PDF in the app.</p>
            {!published ? <p className="text-[12px] text-[#6B6B6B]">Publish before emailing administrators.</p> : unsavedChanges ? <p className="text-[12px] text-[#8F6200]">Save your changes before emailing administrators.</p> : confirmSend ? (
              <div className="flex flex-wrap gap-2 items-center">
                <span className="text-[12px] text-[#171717]">{toSend ? `Send this release to ${toSend} administrator${toSend === 1 ? '' : 's'} on the list above?` : 'There is nobody left to send this release to.'}</span>
                <button className={btn} disabled={busy || !toSend} onClick={() => run(async () => { const r = await api<{ queued: number }>(`/releases/${draft.id}/send`, post()); setConfirmSend(false); return r.queued ? `Sending to ${r.queued}.` : 'Everyone has already been sent this release.'; })}>Yes, send</button>
                <button className={btn2} onClick={() => setConfirmSend(false)}>Cancel</button>
              </div>
            ) : <button className={btn} disabled={busy} onClick={() => setConfirmSend(true)}>Email administrators</button>}
            {current && (current.emailed > 0 || current.failed > 0 || current.waiting > 0) && <p className="text-[12px] text-[#6B6B6B]">Sent {current.emailed}{current.waiting ? ` · ${current.waiting} waiting` : ''}{current.failed ? ` · ${current.failed} failed: ${current.lastError}` : ''}</p>}
          </>}
        </div>
        <Note m={msg} />
      </div>
      {previewing && <Preview api={api} draft={draft} publishedAt={published ? current?.publishedAt ?? null : null} onClose={() => setPreviewing(false)} />}
    </div>
  );
};
