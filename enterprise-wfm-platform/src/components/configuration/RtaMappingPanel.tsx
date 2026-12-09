/**
 * Configuration › RTA State Mapping. Tells the platform what each state from the phone / ACD system means as a WFM activity,
 * so a person's actual state can be compared with their scheduled activity (the same idea as "Map ACD events to activities"
 * in NICE, Verint/Calabrio and Genesys). A state can be matched with a reason code, or on its own for any reason.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Activity, api, ACTIVITY_CATEGORY_LABEL, StateMapping } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Empty, Field, Input, Pill, Select, Table } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Form = { id: string | null; state: string; reason: string; activityId: string };   // activityId '' = not working
const blank = (): Form => ({ id: null, state: '', reason: '', activityId: '' });
const COMMON = ['Available', 'On call', 'After-call work', 'Not Ready', 'On hold', 'Logged Out'];

type Unmapped = { state: string; reason: string; count: number; people: number; lastAt: string; suggestion: { kind: 'ACTIVITY' | 'NOT_WORKING' | 'NONE'; activityId: string | null; activityName: string | null; why: string } };
const SKIP = '__skip';          // the row's choice before anyone has picked an activity
const rowKey = (u: Unmapped) => `${u.state}\u0000${u.reason}`;
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/**
 * States the phone system has sent that no mapping covers. They are stored as they arrive, so a mapping added here also judges them. The
 * system proposes an activity where there is real evidence; a person reviews the proposals and confirms. Nothing is added until then, and
 * the last add can be undone.
 */
const UnmappedStates: React.FC<{ acts: Activity[]; onChanged: () => void; tick: number }> = ({ acts, onChanged, tick }) => {
  const { can, setNotice } = useForecast();
  const list = useApi<Unmapped[]>('/intraday/state-map/unmapped', [tick]);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Record<string, string>>({});          // row key -> activity id, '' = not working, SKIP = leave it
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ ids: string[]; added: number } | null>(null);
  const active = acts.filter((a) => a.status === 'ACTIVE');
  const rows = list.data ?? [];
  const start = () => {
    const p: Record<string, string> = {}, o: Record<string, boolean> = {};
    for (const u of rows) { const s = u.suggestion; p[rowKey(u)] = s.kind === 'ACTIVITY' ? (s.activityId ?? SKIP) : s.kind === 'NOT_WORKING' ? '' : SKIP; o[rowKey(u)] = s.kind !== 'NONE'; }
    setPick(p); setOn(o); setOpen(true);
  };
  const chosen = rows.filter((u) => on[rowKey(u)] && pick[rowKey(u)] !== SKIP);
  const apply = async () => {
    setBusy(true);
    try {
      const out = await api<{ added: number; skipped: number; ids: string[] }>('/intraday/state-map/bulk', { method: 'POST', body: { rows: chosen.map((u) => ({ state: u.state, reason: u.reason, activityId: pick[rowKey(u)] || null })) } });
      setUndo({ ids: out.ids, added: out.added }); setOpen(false); onChanged(); list.reload();
    } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  const doUndo = async () => {
    if (!undo) return;
    try { await api('/intraday/state-map/bulk-undo', { method: 'POST', body: { ids: undo.ids } }); setUndo(null); onChanged(); list.reload(); }
    catch (e: any) { setNotice({ kind: 'err', text: e.message }); }
  };
  const w = can('config:write');

  if (!undo && (list.data === null || rows.length === 0)) return null;
  return (
    <div className="border border-[#E9D9B4] bg-[#FFF9EC] rounded-lg p-4 space-y-3">
      {undo && (
        <Banner kind="info">{tx("a.RtaMappingPanel.addedMapping", { added: undo.added })}{undo.added === 1 ? '' : 's'}. People in those states are judged from now, and from the events already stored.{' '}
          <button className="underline font-semibold" onClick={doUndo}>{tx("a.RtaMappingPanel.undo")}</button>
        </Banner>
      )}
      {rows.length > 0 && (
        <>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[13px] font-semibold">{tx("a.RtaMappingPanel.unmappedStates", { length: rows.length })}</div>
              <p className="text-[12px] text-[#6B6B6B] max-w-3xl">{tx("a.RtaMappingPanel.yourPhoneSystemSentThese")}</p>
            </div>
            {w && !open && <Btn variant="primary" onClick={start}>{tx("a.RtaMappingPanel.reviewSuggestions")}</Btn>}
          </div>
          {open ? (
            <div className="space-y-3">
              <Table head={['', 'State', 'Reason code', 'Seen', 'Counts as', 'Why']}>
                {rows.map((u) => {
                  const k = rowKey(u), s = u.suggestion;
                  return (
                    <tr key={k} className={on[k] ? '' : 'opacity-60'}>
                      <td className="p-3"><input type="checkbox" aria-label={tx("a.RtaMappingPanel.add", { state: u.state, reason: u.reason })} checked={!!on[k] && pick[k] !== SKIP} disabled={pick[k] === SKIP} onChange={(e) => setOn((o) => ({ ...o, [k]: e.target.checked }))} /></td>
                      <td className="p-3 font-semibold font-mono text-[12px]">{u.state}</td>
                      <td className="p-3 font-mono text-[12px]">{u.reason || <span className="text-[#6B6B6B]">none</span>}</td>
                      <td className="p-3 text-[12px] text-[#6B6B6B]">{tx("a.RtaMappingPanel.x", { count: u.count, people: u.people })}{' '}{u.people === 1 ? 'person' : 'people'} · {ago(u.lastAt)}</td>
                      <td className="p-3">
                        <Select value={pick[k] ?? SKIP} onChange={(e) => { const v = e.target.value; setPick((p) => ({ ...p, [k]: v })); setOn((o) => ({ ...o, [k]: v !== SKIP })); }}>
                          <option value={SKIP}>{tx("a.RtaMappingPanel.choose")}</option>
                          <option value="">{tx("a.RtaMappingPanel.notWorkingLoggedOutUnavailable")}</option>
                          {active.map((a) => <option key={a.id} value={a.id}>{a.name} ({ACTIVITY_CATEGORY_LABEL[a.category]})</option>)}
                        </Select>
                      </td>
                      <td className="p-3 text-[12px] text-[#6B6B6B]">{s.kind === 'NONE' ? <Pill tone="warn">{tx("a.RtaMappingPanel.needsYou")}</Pill> : <Pill tone="info">{tx("a.RtaMappingPanel.suggested")}</Pill>} {s.why}</td>
                    </tr>
                  );
                })}
              </Table>
              <div className="flex items-center gap-2 flex-wrap">
                <Btn variant="primary" disabled={busy || chosen.length === 0} onClick={apply}>{tx("a.RtaMappingPanel.addMapping", { length: chosen.length })}{chosen.length === 1 ? '' : 's'}</Btn>
                <Btn onClick={() => setOpen(false)}>{tx("a.RtaMappingPanel.cancel")}</Btn>
                <span className="text-[11px] text-[#6B6B6B]">{tx("a.RtaMappingPanel.onlyTickedRowsWithAn")}</span>
              </div>
            </div>
          ) : (
            <div className="text-[12px] text-[#6B6B6B]">
              {rows.slice(0, 4).map((u) => <span key={rowKey(u)} className="inline-block me-3 font-mono">{u.state}{u.reason ? ` / ${u.reason}` : ''} <span className="font-sans">{tx("a.RtaMappingPanel.x2", { count: u.count })}</span></span>)}
              {rows.length > 4 && <span>and {rows.length - 4} more</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const RtaMappingPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const [tick, setTick] = useState(0);
  const map = useApi<StateMapping[]>('/intraday/state-map', [tick]);
  const acts = useApi<Activity[]>('/config/activities');
  const [f, setF] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const w = can('config:write');

  const save = async () => {
    if (!f) return; setError('');
    const body = { state: f.state, reason: f.reason, activityId: f.activityId || null };
    try { if (f.id) await api(`/intraday/state-map/${f.id}`, { method: 'PUT', body }); else await api('/intraday/state-map', { method: 'POST', body }); setF(null); setTick((t) => t + 1); }
    catch (e: any) { setError(e.message); }
  };
  const del = async (m: StateMapping) => {
    if (!confirm(`Remove the mapping for “${m.state}${m.reason ? ` / ${m.reason}` : ''}”?`)) return;
    try { await api(`/intraday/state-map/${m.id}`, { method: 'DELETE' }); setTick((t) => t + 1); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); }
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((s) => s && { ...s, [k]: v });
  const none = (acts.data?.length ?? 0) === 0;

  return (
    <Card title={tx("a.RtaMappingPanel.rtaStateMapping")} sub={tx("a.RtaMappingPanel.sayWhatEachStateYour")}
      actions={w && <Btn variant="primary" disabled={none} onClick={() => { setError(''); setF(blank()); }}><Plus className="w-3.5 h-3.5" />{tx("a.RtaMappingPanel.addMapping2")}</Btn>}>
      {none && <Banner kind="info">{tx("a.RtaMappingPanel.defineYourActivitiesFirstConfiguration")}</Banner>}
      {!none && <UnmappedStates acts={acts.data ?? []} tick={tick} onChanged={() => setTick((t) => t + 1)} />}
      {f && (
        <div className="border border-[#E5E5E0] rounded-lg p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label={tx("a.RtaMappingPanel.stateFromThePhoneSystem")} hint={tx("a.RtaMappingPanel.exactlyAsItSendsIt")}>
              <Input list="rta-common" value={f.state} onChange={(e) => set('state', e.target.value)} placeholder={tx("a.RtaMappingPanel.eGNotReady")} />
              <datalist id="rta-common">{COMMON.map((s) => <option key={s} value={s} />)}</datalist>
            </Field>
            <Field label={tx("a.RtaMappingPanel.reasonCodeOptional")} hint={tx("a.RtaMappingPanel.leaveEmptyToMatchAny")}><Input value={f.reason} onChange={(e) => set('reason', e.target.value)} placeholder={tx("a.RtaMappingPanel.eGLunch")} /></Field>
            <Field label={tx("a.RtaMappingPanel.countsAs")}>
              <Select value={f.activityId} onChange={(e) => set('activityId', e.target.value)}>
                <option value="">{tx("a.RtaMappingPanel.notWorkingLoggedOutUnavailable")}</option>
                {acts.data?.filter((a) => a.status === 'ACTIVE').map((a) => <option key={a.id} value={a.id}>{a.name} ({ACTIVITY_CATEGORY_LABEL[a.category]})</option>)}
              </Select>
            </Field>
          </div>
          {error && <Banner kind="err">{error}</Banner>}
          <div className="flex gap-2"><Btn variant="primary" disabled={!f.state.trim()} onClick={save}>{tx("a.RtaMappingPanel.saveMapping")}</Btn><Btn onClick={() => setF(null)}>{tx("a.RtaMappingPanel.cancel")}</Btn></div>
        </div>
      )}
      {map.error && <Banner kind="err">{map.error}</Banner>}
      {map.data === null ? (map.error ? <LoadFailed what="the state mappings" error={map.error} reload={map.reload} /> : <Waiting what="the state mappings" shape="table" reload={map.reload} />) : map.data.length === 0 && !f ? <Empty title={tx("a.RtaMappingPanel.noStateMappingsYet")}>{tx("a.RtaMappingPanel.addOneForEachState")}</Empty> : (
        <Table head={['State', 'Reason code', 'Counts as', ''].map((h) => <div key={h} className="text-start">{h}</div>)}>
          {map.data?.map((m) => (
            <tr key={m.id}>
              <td className="p-3 font-semibold">{m.state}</td>
              <td className="p-3">{m.reason || <span className="text-[#6B6B6B]">{tx("a.RtaMappingPanel.any")}</span>}</td>
              <td className="p-3">
                {/* the activity's own colour, as on the Timeline; a hollow ring for not working */}
                <span className="inline-flex items-center gap-2">
                  {m.activityId
                    ? <span aria-hidden="true" className="w-3 h-3 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: acts.data?.find((a) => a.id === m.activityId)?.color ?? '#C9C9C2' }} />
                    : <span aria-hidden="true" className="w-3 h-3 shrink-0 rounded-full border-2 border-[#9C9C94]" />}
                  {m.activityId ? m.activityName : <Pill>{tx("a.RtaMappingPanel.notWorking")}</Pill>}
                </span>
              </td>
              <td className="p-3 text-end whitespace-nowrap">{w && <><button className="text-[12px] underline me-3" onClick={() => { setError(''); setF({ id: m.id, state: m.state, reason: m.reason, activityId: m.activityId ?? '' }); }}>{tx("a.RtaMappingPanel.edit")}</button><button aria-label={tx("a.RtaMappingPanel.removeMapping")} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => del(m)}><Trash2 className="w-4 h-4 inline" /></button></>}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
};
