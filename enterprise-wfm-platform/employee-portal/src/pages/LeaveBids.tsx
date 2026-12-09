/**
 * Vacation bidding: while a round is open, choose the weeks you want and put them in order. When the round is awarded you see what you got and, for each choice you did not get, why.
 * A choice is one or more whole weeks (they start on a Monday). Only weeks that have not passed can be chosen.
 */
import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Banner, Btn, Busy, Card, Empty, useLoad } from '../ui';

import { t as tr } from '../i18n';
import { loc } from '../i18n/locale';
type Pick = { rank: number; weeks: string[]; result: 'AWARDED' | 'DENIED' | null; why: string | null };
type Round = { id: string; year: number; name: string; status: 'OPEN' | 'CLOSED' | 'AWARDED'; maxWeeks: number; closesOn: string | null; picks: Pick[]; weeks: string[] };
const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(loc('en-GB'), { day: 'numeric', month: 'short' });
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

const RoundCard: React.FC<{ r: Round; onSaved: () => void }> = ({ r, onSaved }) => {
  const [picks, setPicks] = useState<string[][]>(r.picks.map((p) => p.weeks));
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  useEffect(() => setPicks(r.picks.map((p) => p.weeks)), [r.id, r.picks.length]);          // eslint-disable-line react-hooks/exhaustive-deps
  const used = picks.flat().length;
  const save = async (next: string[][]) => {
    setBusy(true); setMsg(null);
    try { await api(`/me/leave-bids/${r.id}/picks`, { method: 'PUT', body: { picks: next.map((weeks, i) => ({ rank: i + 1, weeks })) } }); setPicks(next); setMsg({ kind: 'ok', text: tr("p.LeaveBids.saved") }); onSaved(); }
    catch (e: any) { setMsg({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  const move = (i: number, d: number) => { const n = [...picks]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; void save(n); };
  return (
    <Card title={r.name} sub={`${r.year} · up to ${r.maxWeeks} weeks · ${r.status === 'OPEN' ? `open${r.closesOn ? `, closes ${r.closesOn}` : ''}` : r.status === 'CLOSED' ? 'closed, waiting for the result' : 'awarded'}`}>
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      {r.status === 'OPEN' ? (
        <>
          <p className="text-[13px] text-[#525252] mb-2">{tr("p.LeaveBids.putYourChoicesInOrder")}</p>
          <ol className="space-y-1.5 mb-3">
            {picks.map((weeks, i) => (
              <li key={i} className="flex items-center gap-2 rounded border border-[#E5E5E0] px-3 py-2 text-[13px]">
                <b>{i + 1}.</b><span>{tr("p.LeaveBids.weekOf")}{' '}{weeks.map(fmt).join(' + ')} <span className="text-[#6B6B6B]">{tr("p.LeaveBids.to")}{' '}{fmt(addDays(weeks[weeks.length - 1], 6))})</span></span>
                <span className="ms-auto flex gap-1"><button className="px-1" aria-label={tr("p.LeaveBids.moveUp")} disabled={busy || i === 0} onClick={() => move(i, -1)}>↑</button><button className="px-1" aria-label={tr("p.LeaveBids.moveDown")} disabled={busy || i === picks.length - 1} onClick={() => move(i, 1)}>↓</button><button className="px-1 text-[#BC3F3F]" aria-label={tr("p.LeaveBids.remove")} disabled={busy} onClick={() => void save(picks.filter((_, k) => k !== i))}>{tr("p.LeaveBids.remove")}</button></span>
              </li>))}
            {!picks.length && <li className="text-[13px] text-[#6B6B6B]">{tr("p.LeaveBids.noChoicesYet")}</li>}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={tr("p.LeaveBids.addAWeek")} className="rounded border border-[#E5E5E0] px-2 py-1.5 text-[13px]" value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">{tr("p.LeaveBids.addAWeek2")}</option>{r.weeks.filter((w) => !picks.flat().includes(w)).map((w) => <option key={w} value={w}>{tr("p.LeaveBids.weekOf")}{' '}{fmt(w)}</option>)}
            </select>
            <Btn variant="primary" disabled={busy || !add || used >= r.maxWeeks * 3} onClick={() => { void save([...picks, [add]]); setAdd(''); }}>{tr("p.LeaveBids.addChoice")}</Btn>
            <span className="text-[12px] text-[#6B6B6B]">{tr("p.LeaveBids.youWillGetAtMost", { maxWeeks: r.maxWeeks })}</span>
          </div>
        </>
      ) : (
        <ul className="space-y-1.5 text-[13px]">
          {r.picks.map((p) => (
            <li key={p.rank} className="rounded border border-[#E5E5E0] px-3 py-2">
              <b>{p.rank}.</b>{' '}{tr("p.LeaveBids.weekOf")}{' '}{p.weeks.map(fmt).join(' + ')} · {r.status === 'AWARDED' ? (p.result === 'AWARDED' ? <span className="text-[#2A7553] font-semibold">{tr("p.LeaveBids.grantedItIsInYour")}</span> : <span className="text-[#BC3F3F]">{tr("p.LeaveBids.notGiven", { why: p.why })}</span>) : 'waiting'}
            </li>))}
          {!r.picks.length && <li className="text-[#6B6B6B]">{tr("p.LeaveBids.youDidNotMakeAny")}</li>}
        </ul>)}
    </Card>
  );
};

export const LeaveBids: React.FC = () => {
  const q = useLoad<{ rounds: Round[] }>('/me/leave-bids');
  if (q.loading && !q.data) return <Busy />;
  if (q.error) return <Banner kind="err">{q.error}</Banner>;
  const rounds = q.data?.rounds ?? [];
  if (!rounds.length) return <Empty title={tr("p.LeaveBids.noVacationBiddingRightNow")}>{tr("p.LeaveBids.whenYourTeamOpensA")}</Empty>;
  return <div className="space-y-4">{rounds.map((r) => <RoundCard key={r.id} r={r} onSaved={q.reload} />)}</div>;
};
