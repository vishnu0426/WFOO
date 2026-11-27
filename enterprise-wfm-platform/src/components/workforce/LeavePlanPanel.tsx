/**
 * Time Off › Plan. The year's weeks with how many people can be off in each (what is spare after the forecast's need and a safety margin, capped at a share of the team), what is booked, and what
 * is left; and vacation bidding rounds: open one, people rank the weeks they want, close it, award it (longest service first, or a lottery) and everyone is told what they got and why not.
 */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Empty, Field, Input, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Week = { week: string; needFte: number | null; peopleOnTeam: number; allowedOff: number; booked: number; remaining: number; state: 'OPEN' | 'LIMITED' | 'FULL' | 'OVER' };
type Plan = { rules: { marginPct: number; maxOffPct: number }; people: number; peopleFte: number; weeks: Week[]; note: string; today: string };
type Round = { id: string; year: number; name: string; status: 'DRAFT' | 'OPEN' | 'CLOSED' | 'AWARDED'; orderBy: string; maxWeeks: number; closesOn: string | null; people?: number };
type Detail = { round: Round; picks: { employeeId: string; name: string; rank: number; weeks: string[]; result: 'AWARDED' | 'DENIED' | null; why: string | null }[] };
const TONE: Record<Week['state'], string> = { OPEN: 'bg-[#EAF5EF] text-[#1F5C41]', LIMITED: 'bg-[#FFF8EB] text-[#7A5210]', FULL: 'bg-[#FDF2F2] text-[#9B2C2C]', OVER: 'bg-[#9B2C2C] text-white' };
const WORD: Record<Week['state'], string> = { OPEN: 'Room', LIMITED: 'Nearly full', FULL: 'Full', OVER: 'Over' };

export const LeavePlanPanel: React.FC<{ canWrite: boolean }> = ({ canWrite }) => {
  const { group } = useForecast();
  const [year, setYear] = useState(new Date().getFullYear());
  const [tick, setTick] = useState(0);
  const plan = useApi<Plan>(group ? `/leave-plan/weeks?groupId=${group.id}&year=${year}` : null, [group?.id, year, tick]);
  const rounds = useApi<Round[]>(group ? `/leave-plan/rounds?groupId=${group.id}` : null, [group?.id, tick]);
  const [rules, setRules] = useState<{ marginPct: number; maxOffPct: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const detail = useApi<Detail>(open ? `/leave-plan/rounds/${open}` : null, [open, tick]);
  const [f, setF] = useState({ name: '', orderBy: 'SENIORITY', maxWeeks: 4, closesOn: '' });
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => setTick((x) => x + 1);
  const act = async (fn: () => Promise<string | void>) => { setBusy(true); setNotice(null); try { const t = await fn(); if (t) setNotice({ kind: 'ok', text: t }); refresh(); } catch (e: any) { setNotice({ kind: 'err', text: e.message }); } finally { setBusy(false); } };
  if (!group) return <Empty title={tx("a.LeavePlanPanel.noWfmGroupYet")} />;
  const d = plan.data, r = rules ?? d?.rules;

  return (
    <div className="space-y-4" data-testid="leave-plan">
      {notice && <Banner kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Banner>}
      <Card title={tx("a.LeavePlanPanel.leavePlan", { year })} sub={tx("a.LeavePlanPanel.howManyPeopleCanBe", { name: group.name })}
        actions={<div className="flex items-center gap-2"><Btn onClick={() => setYear(year - 1)}>‹</Btn><span className="font-semibold">{year}</span><Btn onClick={() => setYear(year + 1)}>›</Btn></div>}>
        {!d ? <p className="text-[13px] text-[#6B6B6B]">{plan.error ?? tx("a.LeavePlanPanel.loading")}</p> : (
          <>
            <div className="mb-3 flex flex-wrap items-end gap-3">
              <Field label={tx("a.LeavePlanPanel.safetyMarginAboveTheForecast")}><Input type="number" min={0} max={100} className="w-28" value={r?.marginPct ?? 10} onChange={(e) => setRules({ marginPct: Number(e.target.value), maxOffPct: r?.maxOffPct ?? 12 })} disabled={!canWrite} /></Field>
              <Field label={tx("a.LeavePlanPanel.mostPeopleOffInA")}><Input type="number" min={0} max={100} className="w-28" value={r?.maxOffPct ?? 12} onChange={(e) => setRules({ marginPct: r?.marginPct ?? 10, maxOffPct: Number(e.target.value) })} disabled={!canWrite} /></Field>
              {canWrite && rules && <Btn variant="primary" disabled={busy} onClick={() => void act(async () => { await api('/leave-plan/rules', { method: 'PUT', body: { groupId: group.id, ...rules } }); setRules(null); return 'Saved.'; })}>{tx("a.LeavePlanPanel.save")}</Btn>}
              <span className="text-[12px] text-[#6B6B6B]">{tx("a.LeavePlanPanel.peopleFullTime", { people: d.people, peopleFte: d.peopleFte })}</span>
            </div>
            <div className="overflow-x-auto border border-[#E5E5E0] rounded">
              <table className="w-full text-[12px]">
                <thead className="bg-[#FAFAF8] text-[#6B6B6B]"><tr><th className="p-2 text-start font-semibold">{tx("a.LeavePlanPanel.weekOf")}</th><th className="p-2 text-end font-semibold">{tx("a.LeavePlanPanel.neededFte")}</th><th className="p-2 text-end font-semibold">{tx("a.LeavePlanPanel.canBeOff")}</th><th className="p-2 text-end font-semibold">{tx("a.LeavePlanPanel.booked")}</th><th className="p-2 text-end font-semibold">{tx("a.LeavePlanPanel.left")}</th><th className="p-2 text-start font-semibold" /></tr></thead>
                <tbody>{d.weeks.map((w) => (
                  <tr key={w.week} className={`border-t border-[#F0F0EB] ${w.week < d.today ? 'opacity-50' : ''}`}>
                    <td className="p-2 font-medium">{w.week}</td><td className="p-2 text-end">{w.needFte === null ? tx("a.LeavePlanPanel.noForecast") : w.needFte.toFixed(1)}</td><td className="p-2 text-end">{w.allowedOff}</td><td className="p-2 text-end">{w.booked}</td><td className="p-2 text-end">{w.remaining}</td>
                    <td className="p-2"><span className={`rounded px-2 py-0.5 ${TONE[w.state]}`}>{WORD[w.state]}</span></td>
                  </tr>))}</tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] text-[#6B6B6B]">{d.note}</p>
          </>)}
      </Card>

      <Card title={tx("a.LeavePlanPanel.vacationBidding")} sub={tx("a.LeavePlanPanel.peopleRankTheWeeksThey")}>
        {canWrite && (
          <div className="mb-3 grid gap-3 rounded-lg border border-[#E5E5E0] p-3 md:grid-cols-5">
            <Field label={tx("a.LeavePlanPanel.roundName")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tx("a.LeavePlanPanel.summer", { year })} /></Field>
            <Field label={tx("a.LeavePlanPanel.turnsBy")}><Select value={f.orderBy} onChange={(e) => setF({ ...f, orderBy: e.target.value })}><option value="SENIORITY">{tx("a.LeavePlanPanel.lengthOfService")}</option><option value="LOTTERY">{tx("a.LeavePlanPanel.lottery")}</option></Select></Field>
            <Field label={tx("a.LeavePlanPanel.mostWeeksEach")}><Input type="number" min={1} max={20} value={f.maxWeeks} onChange={(e) => setF({ ...f, maxWeeks: Number(e.target.value) })} /></Field>
            <Field label={tx("a.LeavePlanPanel.closesOnOptional")}><Input type="date" value={f.closesOn} onChange={(e) => setF({ ...f, closesOn: e.target.value })} /></Field>
            <div className="flex items-end"><Btn variant="primary" disabled={busy || !f.name.trim()} onClick={() => void act(async () => { await api('/leave-plan/rounds', { method: 'POST', body: { groupId: group.id, year, name: f.name, orderBy: f.orderBy, maxWeeks: f.maxWeeks, closesOn: f.closesOn || null } }); setF({ ...f, name: '' }); return 'Round created. Open it when you are ready for people to bid.'; })}>{tx("a.LeavePlanPanel.createRound")}</Btn></div>
          </div>)}
        {!rounds.data?.length ? <p className="text-[13px] text-[#6B6B6B]">{tx("a.LeavePlanPanel.noRoundsYet")}</p> : (
          <ul className="space-y-2">
            {rounds.data.map((x) => (
              <li key={x.id} className="rounded border border-[#E5E5E0] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{x.name}</b><span className="text-[12px] text-[#6B6B6B]">{x.year} · {x.orderBy === 'SENIORITY' ? tx("a.LeavePlanPanel.byLengthOfService") : 'lottery'}{' '}{tx("a.LeavePlanPanel.upToWeeks", { maxWeeks: x.maxWeeks })}{' '}{x.people ?? 0}{' '}{tx("a.LeavePlanPanel.peopleHaveBid")}{' '}{x.status.toLowerCase()}{x.closesOn ? tx("a.LeavePlanPanel.closes", { closesOn: x.closesOn }) : ''}</span>
                  <span className="ms-auto flex gap-2">
                    {canWrite && (x.status === 'DRAFT' || x.status === 'CLOSED') && <Btn disabled={busy} onClick={() => void act(async () => { await api(`/leave-plan/rounds/${x.id}/open`, { method: 'POST' }); return 'Open: everyone in the group has been told.'; })}>{x.status === 'CLOSED' ? tx("a.LeavePlanPanel.reopen") : tx("a.LeavePlanPanel.open")}</Btn>}
                    {canWrite && x.status === 'OPEN' && <Btn disabled={busy} onClick={() => void act(async () => { await api(`/leave-plan/rounds/${x.id}/close`, { method: 'POST' }); return 'Closed.'; })}>{tx("a.LeavePlanPanel.close")}</Btn>}
                    {canWrite && x.status === 'CLOSED' && <Btn variant="primary" disabled={busy} onClick={() => { if (window.confirm('Award this round? Granted weeks become approved vacation and everyone is told. This cannot be undone.')) void act(async () => { const a = await api<{ awarded: number; people: number; denied: number }>(`/leave-plan/rounds/${x.id}/award`, { method: 'POST' }); return `Awarded ${a.awarded} choices to ${a.people} people; ${a.denied} could not be given.`; }); }}>{tx("a.LeavePlanPanel.award")}</Btn>}
                    <Btn onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? tx("a.LeavePlanPanel.hide") : tx("a.LeavePlanPanel.choices")}</Btn>
                  </span>
                </div>
                {open === x.id && detail.data && (
                  <div className="mt-2 overflow-x-auto"><table className="w-full text-[12px]"><thead className="text-[#6B6B6B]"><tr><th className="p-1.5 text-start font-semibold">{tx("a.LeavePlanPanel.person")}</th><th className="p-1.5 text-start font-semibold">{tx("a.LeavePlanPanel.choice")}</th><th className="p-1.5 text-start font-semibold">{tx("a.LeavePlanPanel.weeks")}</th><th className="p-1.5 text-start font-semibold">{tx("a.LeavePlanPanel.result")}</th></tr></thead>
                    <tbody>{detail.data.picks.map((k, i) => <tr key={i} className="border-t border-[#F0F0EB]"><td className="p-1.5">{k.name}</td><td className="p-1.5">{k.rank}</td><td className="p-1.5">{k.weeks.join(', ')}</td><td className={`p-1.5 ${k.result === 'AWARDED' ? 'text-[#2A7553]' : k.result === 'DENIED' ? 'text-[#BC3F3F]' : ''}`}>{k.result === 'AWARDED' ? tx("a.LeavePlanPanel.granted") : k.result === 'DENIED' ? tx("a.LeavePlanPanel.notGiven", { why: k.why }) : tx("a.LeavePlanPanel.waiting")}</td></tr>)}</tbody></table>
                    {!detail.data.picks.length && <p className="text-[12px] text-[#6B6B6B]">{tx("a.LeavePlanPanel.nobodyHasBidYet")}</p>}</div>)}
              </li>))}
          </ul>)}
      </Card>
    </div>
  );
};
