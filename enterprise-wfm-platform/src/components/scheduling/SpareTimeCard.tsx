/**
 * On a draft schedule: use the times when more people are scheduled than needed. Preview first, then add the training or coaching blocks; time off for the rest is offered
 * from VTO & Overtime once the schedule is published.
 */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { Banner, Btn, Field, Input, Select } from '../forecasting/ui';

type Result = { spareHours: number; usedHours: number; leftHours: number; blocks: number; people: number; byDay: { day: string; blocks: number }[]; applied: boolean };

export const SpareTimeCard: React.FC<{ versionId: string; onApplied: () => void; go: (sub: string) => void }> = ({ versionId, onApplied, go }) => {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('TRAINING');
  const [minutes, setMinutes] = useState(60);
  const [keep, setKeep] = useState(0);
  const [reason, setReason] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const run = async (apply: boolean) => {
    setBusy(true); setErr('');
    try {
      const r = await api<Result>(`/scheduling/versions/${versionId}/spare-time`, { method: 'POST', body: { type, minutes, keepSpare: keep, apply, ...(apply ? { reason: reason.trim() } : {}) } });
      setRes(r); if (apply) onApplied();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  if (!open) return <div><Btn onClick={() => setOpen(true)}>Use spare time…</Btn></div>;
  return (
    <div className="border border-[#E5E5E0] rounded-lg p-3 space-y-3 text-[12px] bg-white">
      <div className="flex justify-between"><span className="font-semibold text-[13px]">Use spare time</span><button type="button" className="underline" onClick={() => { setOpen(false); setRes(null); }}>Close</button></div>
      {err && <Banner kind="err" onClose={() => setErr('')}>{err}</Banner>}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Add"><Select className="!w-auto" value={type} onChange={(e) => { setType(e.target.value); setRes(null); }}><option value="TRAINING">Training</option><option value="COACHING">Coaching</option></Select></Field>
        <Field label="Length"><Select className="!w-auto" value={minutes} onChange={(e) => { setMinutes(Number(e.target.value)); setRes(null); }}>{[30, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select></Field>
        <Field label="Keep spare" hint="People above the need to leave free."><Input className="!w-20" type="number" min={0} max={100} value={keep} onChange={(e) => { setKeep(Number(e.target.value)); setRes(null); }} /></Field>
        <Btn disabled={busy} onClick={() => run(false)}>Preview</Btn>
      </div>
      {res && (
        <div className="space-y-2">
          <p>{res.applied ? 'Added' : 'Would add'} <b>{res.blocks}</b> block{res.blocks === 1 ? '' : 's'} for <b>{res.people}</b> {res.people === 1 ? 'person' : 'people'}, using {res.usedHours} of {res.spareHours} spare hours. {res.leftHours} spare hours remain.</p>
          {res.byDay.length > 0 && <p className="text-[#6B6B6B]">{res.byDay.map((d) => `${d.day}: ${d.blocks}`).join(' · ')}</p>}
          <p className="text-[#6B6B6B]">Coverage figures do not drop for training or coaching; only meals are taken out of them. To offer time off for the remaining hours, publish the schedule and use <button type="button" className="underline" onClick={() => go('vto-overtime')}>VTO &amp; Overtime</button>.</p>
          {!res.applied && res.blocks > 0 && (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Why"><Input className="!w-72" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example product training" /></Field>
              <Btn variant="primary" disabled={busy || reason.trim().length < 3} onClick={() => run(true)}>Add to the schedule</Btn>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
