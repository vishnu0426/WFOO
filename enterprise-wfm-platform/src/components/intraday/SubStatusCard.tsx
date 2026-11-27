/**
 * Adherence by sub-status: where scheduled time goes by the phone system's own state and reason ("Not Ready / Lunch"), for the people the filters above leave.
 * Opened on request (each person is judged minute by minute, so it is not worked out until someone asks), worst first.
 */
import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { api } from '../../services/api';
import { Banner, Btn, Card, Empty } from '../forecasting/ui';

import { t as tx } from '../../i18n';
type Row = { subStatus: string; people: number; minutes: number; adherentMin: number; outMin: number; percent: number | null };
type Resp = { day: string; people: number; of: number; capped: boolean; rows: Row[] };

export const SubStatusCard: React.FC<{ qs: string }> = ({ qs }) => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Resp | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    setBusy(true); setError('');
    try { setData(await api<Resp>(`/intraday/adherence/substatus?${qs}`)); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const toggle = () => { const next = !open; setOpen(next); if (next && !data) void load(); };
  const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  return (
    <Card title={tx("a.SubStatusCard.adherenceBySubStatus")} sub={tx("a.SubStatusCard.whereScheduledTimeGoesBy")}>
      <button type="button" onClick={toggle} aria-expanded={open} className="flex items-center gap-1 text-[13px] font-medium">
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}{open ? tx("a.SubStatusCard.hide") : tx("a.SubStatusCard.show")}{' '}{tx("a.SubStatusCard.theBreakdown")}</button>
      {open && (
        <div className="mt-3 space-y-2" data-testid="substatus">
          {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
          {busy && <p className="text-[12px] text-[#6B6B6B]">{tx("a.SubStatusCard.workingItOut")}</p>}
          {data && !busy && (data.rows.length === 0 ? <Empty title={tx("a.SubStatusCard.nothingToShow")}>{tx("a.SubStatusCard.noScheduledTimeWithA")}</Empty> : (
            <>
              <p className="text-[12px] text-[#6B6B6B]">{data.people} {data.people === 1 ? 'person' : 'people'}{data.capped ? tx("a.SubStatusCard.theFirstOfNarrowThe", { people: data.people, of: data.of }) : ''}. Time with no schedule, excused time and unmapped states are left out.</p>
              <div className="overflow-x-auto border border-[#E5E5E0] rounded">
                <table className="w-full text-[13px]">
                  <thead className="bg-[#FAFAF8] text-[12px] text-[#6B6B6B]"><tr><th className="p-2 text-start font-semibold">{tx("a.SubStatusCard.subStatus")}</th><th className="p-2 text-end font-semibold">{tx("a.SubStatusCard.people")}</th><th className="p-2 text-end font-semibold">{tx("a.SubStatusCard.time")}</th><th className="p-2 text-end font-semibold">{tx("a.SubStatusCard.inAdherence")}</th><th className="p-2 text-end font-semibold">{tx("a.SubStatusCard.outOfAdherence")}</th><th className="p-2 text-end font-semibold">{tx("a.SubStatusCard.adherence")}</th></tr></thead>
                  <tbody>{data.rows.map((r) => (
                    <tr key={r.subStatus} className="border-t border-[#F0F0EB]">
                      <td className="p-2 font-medium">{r.subStatus}</td><td className="p-2 text-end">{r.people}</td><td className="p-2 text-end">{hm(r.minutes)}</td>
                      <td className="p-2 text-end">{hm(r.adherentMin)}</td><td className={`p-2 text-end ${r.outMin ? 'text-[#BC3F3F] font-semibold' : ''}`}>{hm(r.outMin)}</td>
                      <td className="p-2 text-end">{r.percent === null ? '–' : `${r.percent}%`}</td>
                    </tr>))}</tbody>
                </table>
              </div>
              <Btn onClick={() => void load()}>{tx("a.SubStatusCard.refresh")}</Btn>
            </>
          ))}
        </div>
      )}
    </Card>
  );
};
