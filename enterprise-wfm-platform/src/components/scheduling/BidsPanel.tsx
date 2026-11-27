/**
 * Scheduling › Shift Bidding. Offer weekly patterns (a shift template starting at a set time on set days, with a capacity), let people rank
 * them in the app, close the round, then decide the result by seniority, lottery or the best overall outcome. Awarding builds a draft schedule
 * from the winning patterns; a pattern that would break a rule for someone is never given to them. Review the draft in Schedule Timeline and publish.
 */
import { Waiting } from '../common/loading';
import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { api, dowOfDay, nextWeekStart, ShiftTemplate, WEEKDAY_NAMES, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi, usePayWeek } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Field, Input, Pill, Select, Table } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Pattern = { id: string; name: string; days: string[]; startTime: string; endTime: string; paidHours: number; capacity: number; templateName: string; firstChoices: number; canHold: number; awarded: number };
type Round = {
  id: string; groupName: string; name: string; status: string; method: string; periodStart: string; weeks: number; fillUnranked: boolean; closesAt: string | null; awardedVersionId: string | null;
  eligible?: number; submitted: number; patternCount?: number; patterns?: Pattern[]; awards?: { employeeId: string; name: string; employeeNumber: string; patternName: string | null; rank: number | null }[];
};
type Preview = { method: string; summary: { people: number; assigned: number; unassigned: number; byRank: Record<string, number>; firstChoicePercent: number }; awards: { name: string; patternName: string | null; rank: number | null }[] };
const STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral' }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' }, OPEN: { label: 'Open for bids', tone: 'info' }, CLOSED: { label: 'Closed', tone: 'warn' }, AWARDED: { label: 'Awarded', tone: 'good' }, CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};
const METHOD: Record<string, string> = { SENIORITY: 'Seniority', LOTTERY: 'Lottery', BALANCED: 'Best overall outcome' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Offsets from the first day of a round that land on Monday to Friday, whatever weekday the round starts on. */
const weekdayOffsets = (startDow: number) => [0, 1, 2, 3, 4, 5, 6].filter((k) => (startDow + k) % 7 <= 4);

type Draft = { name: string; method: string; periodStart: string; weeks: number; closesAt: string; fillUnranked: boolean; patterns: { name: string; templateId: string; startTime: string; workDays: number[]; capacity: number }[] };

export const BidsPanel: React.FC = () => {
  const { group, can } = useForecast();
  const canEdit = can('schedule:generate');
  const weekStart = usePayWeek(group?.id);                 // a round runs in whole pay weeks, from the day the group's pay week starts
  const [tick, setTick] = useState(0);
  const rounds = useApi<Round[]>('/scheduling/bids', [tick]);
  const templates = useApi<ShiftTemplate[]>('/scheduling/templates');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const detail = useApi<Round>(open ? `/scheduling/bids/${open}` : null, [tick]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewMethod, setPreviewMethod] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<void>) => { setBusy(true); setError(''); setNotice(''); try { await fn(); setTick((t) => t + 1); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const blank = (): Draft => ({ name: '', method: 'SENIORITY', periodStart: nextWeekStart(weekStart, 14), weeks: 4, closesAt: '', fillUnranked: true, patterns: [{ name: '', templateId: templates.data?.[0]?.id ?? '', startTime: '08:00', workDays: weekdayOffsets(weekStart), capacity: 5 }] });
  const create = () => draft && group && act(async () => {
    const r = await api<Round>('/scheduling/bids', { method: 'POST', body: { groupId: group.id, name: draft.name, method: draft.method, periodStart: draft.periodStart, weeks: draft.weeks, fillUnranked: draft.fillUnranked, closesAt: draft.closesAt ? new Date(draft.closesAt).toISOString() : null, patterns: draft.patterns } });
    setDraft(null); setOpen(r.id); setNotice(tx("a.BidsPanel.roundCreatedAsADraft"));
  });
  const post = (id: string, what: string, msg: string) => act(async () => { await api(`/scheduling/bids/${id}/${what}`, { method: 'POST', body: {} }); setNotice(msg); setPreview(null); });
  const showPreview = (id: string, method: string) => act(async () => { setPreview(await api<Preview>(`/scheduling/bids/${id}/preview${method ? `?method=${method}` : ''}`)); });
  const award = (id: string) => act(async () => {
    const r = await api<{ versionId: string; summary: Preview['summary'] }>(`/scheduling/bids/${id}/award`, { method: 'POST', body: previewMethod ? { method: previewMethod } : {} });
    setNotice(tx("a.BidsPanel.awardedPeopleHaveAPattern", { assigned: r.summary.assigned, firstChoicePercent: r.summary.firstChoicePercent }));
  });
  const setP = (i: number, patch: Partial<Draft['patterns'][number]>) => setDraft((d) => d && { ...d, patterns: d.patterns.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const toggleDay = (i: number, day: number) => setDraft((d) => d && { ...d, patterns: d.patterns.map((p, j) => (j === i ? { ...p, workDays: p.workDays.includes(day) ? p.workDays.filter((x) => x !== day) : [...p.workDays, day].sort() } : p)) });
  const valid = !!draft && draft.name.trim().length >= 2 && draft.patterns.length > 0 && draft.patterns.every((p) => p.name.trim() && p.templateId && p.workDays.length > 0 && p.capacity >= 1);
  const mine = (rounds.data ?? []).filter((r) => !group || r.groupName === group.name);

  return (
    <div className="space-y-6">
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {notice && <Banner kind="ok" onClose={() => setNotice('')}>{notice}</Banner>}

      <Card title={tx("a.BidsPanel.shiftBidding")} sub={tx("a.BidsPanel.peopleRankTheWeeklyPatterns")}
        actions={canEdit && !draft && <Btn variant="primary" onClick={() => setDraft(blank())} disabled={!group || !(templates.data?.length)}><Plus className="w-3.5 h-3.5" />{tx("a.BidsPanel.newRound")}</Btn>}>
        {!(templates.data?.length) && templates.data && <Banner kind="info">{tx("a.BidsPanel.createShiftTemplatesFirstShift")}</Banner>}
        {draft && (
          <div className="border border-[#E5E5E0] rounded-lg p-4 space-y-4 bg-[#FAFAF8]">
            <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-4">
              <div className="xl:col-span-2"><Field label={tx("a.BidsPanel.name")}><Input value={tx(draft.name)} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={tx("a.BidsPanel.winterShiftBid")} /></Field></div>
              <Field label={tx("a.BidsPanel.decidedBy")}><Select value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value })}>{Object.entries(METHOD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
              <Field label={`First ${WEEKDAY_NAMES[weekStart]}`} hint={dowOfDay(draft.periodStart) === weekStart ? tx("a.BidsPanel.theScheduleStartsHere") : `Must be a ${WEEKDAY_NAMES[weekStart]}: the day this group's pay week starts`}><Input type="date" value={draft.periodStart} onChange={(e) => setDraft((d) => d && ({ ...d, periodStart: e.target.value, patterns: e.target.value ? d.patterns.map((p) => ({ ...p, workDays: p.workDays.map((k) => (((dowOfDay(d.periodStart) + k - dowOfDay(e.target.value)) % 7) + 7) % 7).sort() })) : d.patterns }))} /></Field>
              <Field label={tx("a.BidsPanel.weeks")}><Input type="number" min={1} max={26} value={draft.weeks} onChange={(e) => setDraft({ ...draft, weeks: Math.max(1, Number(e.target.value)) })} /></Field>
              <Field label={tx("a.BidsPanel.biddingCloses")} hint={tx("a.BidsPanel.emptyYouCloseItYourself")}><Input type="datetime-local" value={draft.closesAt} onChange={(e) => setDraft({ ...draft, closesAt: e.target.value })} /></Field>
            </div>
            <div className="space-y-2">
              <div className="text-[12px] font-semibold">{tx("a.BidsPanel.patternsOnOffer")}</div>
              {draft.patterns.map((p, i) => (
                <div key={i} className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end p-3 bg-white border border-[#E5E5E0] rounded-lg">
                  <div className="col-span-2 md:col-span-3"><Field label={tx("a.BidsPanel.name")}><Input value={tx(p.name)} onChange={(e) => setP(i, { name: e.target.value })} placeholder={tx("a.BidsPanel.earlyMondayToFriday")} /></Field></div>
                  <div className="col-span-2 md:col-span-3"><Field label={tx("a.BidsPanel.shift")}><Select value={p.templateId} onChange={(e) => setP(i, { templateId: e.target.value })}>{(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{tx("a.BidsPanel.h", { name: t.name, durationHours: t.durationHours })}</option>)}</Select></Field></div>
                  <div className="md:col-span-2"><Field label={tx("a.BidsPanel.starts")}><Input type="time" step={900} value={p.startTime} onChange={(e) => setP(i, { startTime: e.target.value })} /></Field></div>
                  <div className="md:col-span-1"><Field label={tx("a.BidsPanel.places")}><Input type="number" min={1} value={p.capacity} onChange={(e) => setP(i, { capacity: Math.max(1, Number(e.target.value)) })} /></Field></div>
                  <div className="col-span-2 md:col-span-3 flex items-center gap-2">
                    <div className="flex gap-1">{DAYS.map((_, k) => DAYS[(dowOfDay(draft.periodStart) + k) % 7]).map((d, k) => <button key={d} type="button" onClick={() => toggleDay(i, k)} className={`w-8 h-8 rounded text-[11px] font-semibold border ${p.workDays.includes(k) ? 'bg-brand text-white border-brand' : 'bg-white text-[#6B6B6B] border-[#E5E5E0]'}`}>{d[0]}</button>)}</div>
                    <button aria-label={tx("a.BidsPanel.removePattern")} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setDraft({ ...draft, patterns: draft.patterns.filter((_, j) => j !== i) })}><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
              ))}
              <Btn onClick={() => setDraft({ ...draft, patterns: [...draft.patterns, { name: '', templateId: templates.data?.[0]?.id ?? '', startTime: '08:00', workDays: weekdayOffsets(weekStart), capacity: 5 }] })}><Plus className="w-3.5 h-3.5" />{tx("a.BidsPanel.addPattern")}</Btn>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-[#525252]"><input type="checkbox" checked={draft.fillUnranked} onChange={(e) => setDraft({ ...draft, fillUnranked: e.target.checked })} />{tx("a.BidsPanel.peopleWhoRankTooFew")}</label>
            <div className="flex gap-2"><Btn variant="primary" onClick={create} disabled={busy || !valid}>{tx("a.BidsPanel.createRound")}</Btn><Btn onClick={() => setDraft(null)}>{tx("a.BidsPanel.cancel")}</Btn></div>
          </div>
        )}
        {rounds.loading && !rounds.data && <Waiting what="bidding rounds" shape="table" reload={rounds.reload} />}
        {rounds.data && mine.length === 0 && !draft && <Empty title={tx("a.BidsPanel.noBidRoundsYet")}>{tx("a.BidsPanel.createARoundToLet")}</Empty>}
        <div className="space-y-2">
          {mine.map((r) => {
            const st = STATUS[r.status] ?? { label: r.status, tone: 'neutral' as const };
            const d = open === r.id && detail.data?.id === r.id ? detail.data : null;
            return (
              <div key={r.id} className="border border-[#E5E5E0] rounded-lg">
                <button className="w-full p-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-start" onClick={() => { setOpen(open === r.id ? null : r.id); setPreview(null); }}>
                  {open === r.id ? <ChevronDown className="w-4 h-4 text-[#6B6B6B]" /> : <ChevronRight className="w-4 h-4 text-[#6B6B6B]" />}
                  <Pill tone={st.tone}>{tx(st.label)}</Pill>
                  <span className="font-semibold text-[13px]">{tx(r.name)}</span>
                  <span className="text-[12px] text-[#525252]">{tx("a.BidsPanel.wkFrom", { weeks: r.weeks, periodStart: r.periodStart })}{' '}{METHOD[r.method]}</span>
                  <span className="text-[12px] text-[#6B6B6B]">{r.submitted} ranked{r.closesAt ? ` · closes ${when(r.closesAt)}` : ''}</span>
                </button>
                {open === r.id && (
                  <div className="p-3 border-t border-[#E5E5E0] space-y-4">
                    {!d ? <Waiting what="this round" shape="lines" /> : (
                      <>
                        <div className="text-[12px] text-[#525252]">{tx("a.BidsPanel.ofEligiblePeopleHaveRanked", { submitted: d.submitted, eligible: d.eligible })}</div>
                        <Table head={['Pattern', 'Days', 'Time', 'Paid', 'Places', 'First choice of', 'Can hold it', 'Awarded']} right={[3, 4, 5, 6, 7]}>
                          {(d.patterns ?? []).map((p) => <tr key={p.id}><td className="p-2.5 font-medium">{tx(p.name)}<div className="text-[11px] text-[#6B6B6B]">{p.templateName}</div></td><td className="p-2.5">{p.days.join(' ')}</td><td className="p-2.5 font-mono">{p.startTime}–{p.endTime}</td><td className="p-2.5 text-end font-mono">{p.paidHours}h</td><td className="p-2.5 text-end font-mono">{p.capacity}</td><td className="p-2.5 text-end font-mono">{p.firstChoices}</td><td className="p-2.5 text-end font-mono">{p.canHold}</td><td className="p-2.5 text-end font-mono">{d.status === 'AWARDED' ? p.awarded : '–'}</td></tr>)}
                        </Table>
                        {canEdit && (
                          <div className="flex flex-wrap items-center gap-2">
                            {d.status === 'DRAFT' && <Btn variant="primary" onClick={() => post(d.id, 'open', 'Bidding is open. Everyone eligible has been notified.')} disabled={busy}>{tx("a.BidsPanel.openForBids")}</Btn>}
                            {d.status === 'OPEN' && <Btn variant="primary" onClick={() => confirm('Close the round? Nobody can change their ranking afterwards.') && post(d.id, 'close', 'Closed. Preview the result, then award it.')} disabled={busy}>{tx("a.BidsPanel.closeBidding")}</Btn>}
                            {d.status === 'CLOSED' && (
                              <>
                                <Select className="!w-auto" value={previewMethod} onChange={(e) => { setPreviewMethod(e.target.value); setPreview(null); }} aria-label={tx("a.BidsPanel.method")}><option value="">{tx("a.BidsPanel.useTheRoundSMethod")}{METHOD[d.method]})</option>{Object.entries(METHOD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                                <Btn onClick={() => showPreview(d.id, previewMethod)} disabled={busy}>{tx("a.BidsPanel.previewTheResult")}</Btn>
                                <Btn variant="primary" onClick={() => confirm('Award the round? This builds a draft schedule from the winning patterns.') && award(d.id)} disabled={busy}>{tx("a.BidsPanel.awardAndBuildADraft")}</Btn>
                              </>
                            )}
                            {['DRAFT', 'OPEN', 'CLOSED'].includes(d.status) && <Btn onClick={() => confirm('Cancel this round?') && post(d.id, 'cancel', 'Round cancelled.')} disabled={busy}>{tx("a.BidsPanel.cancelRound")}</Btn>}
                          </div>
                        )}
                        {preview && (
                          <div className="border border-[#E5E5E0] rounded-lg p-3 bg-[#FAFAF8] space-y-2">
                            <div className="text-[13px] font-semibold">{tx("a.BidsPanel.ifAwardedNow")}{METHOD[preview.method]})</div>
                            <div className="text-[12px] text-[#525252]">{tx("a.BidsPanel.ofPeopleGetAPattern", { assigned: preview.summary.assigned, people: preview.summary.people, firstChoicePercent: preview.summary.firstChoicePercent, unassigned: preview.summary.unassigned })}{' '}{Object.entries(preview.summary.byRank).map(([k, v]) => `${k === 'unranked' ? 'left over' : `choice ${k}`}: ${v}`).join(', ')}</div>
                          </div>
                        )}
                        {d.status === 'AWARDED' && (d.awards?.length ?? 0) > 0 && (
                          <>
                            <Banner kind="ok">{tx("a.BidsPanel.awardedTheDraftScheduleIs")}</Banner>
                            <Table head={['Person', 'Pattern', 'Choice']} right={[2]}>
                              {d.awards!.map((a) => <tr key={a.employeeId}><td className="p-2.5">{tx(a.name)} <span className="text-[11px] text-[#6B6B6B]">#{a.employeeNumber}</span></td><td className="p-2.5">{a.patternName ?? <span className="text-[#BC3F3F]">{tx("a.BidsPanel.noneCouldBeGiven")}</span>}</td><td className="p-2.5 text-end font-mono">{a.rank ?? (a.patternName ? tx("a.BidsPanel.leftOver") : '–')}</td></tr>)}
                            </Table>
                          </>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
};
