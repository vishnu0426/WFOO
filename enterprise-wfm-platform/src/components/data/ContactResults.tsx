/** Data › Imports: the phone system's own results (how many were answered, how many in target), which service level and speed of answer are worked out from. */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { Banner, Card } from '../forecasting/ui';
import { parseCsv } from '../reports/csv';

export const ContactResults: React.FC = () => {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    setBusy(true); setMsg(null);
    try {
      const [head, ...lines] = parseCsv(await file.text());
      const at = (n: string) => head?.findIndex((h) => h.trim().toLowerCase().replace(/[^a-z]/g, '') === n) ?? -1;
      const q = at('queue'), d = at('date'), t = at('time'), a = at('answered'), w = at('answeredintarget'), s = at('asaseconds');
      if ([q, d, t, a, w].some((i) => i < 0)) throw new Error('The file needs the columns queue, date, time, answered, answered_in_target (and optionally asa_seconds).');
      if (lines.length > 20_000) throw new Error('At most 20,000 lines a file. Split it.');
      const rows = lines.map((l) => ({ queue: l[q], date: l[d], time: l[t], answered: Number(l[a]), answeredInTarget: Number(l[w]), asaSec: s >= 0 && l[s]?.trim() ? Number(l[s]) : null }));
      if (!rows.length) throw new Error('The file has no lines.');
      const r = await api<{ updated: number; rejected: number; errors: { index: number; message: string }[] }>('/reports/contact-results', { method: 'POST', body: { rows } });
      setMsg({ kind: r.rejected ? 'warn' : 'ok', text: `${r.updated} intervals updated, ${r.rejected} lines not used.${r.errors.length ? ` First problem: line ${r.errors[0].index + 2}: ${r.errors[0].message}` : ''}` });
    } catch (e: any) { setMsg({ kind: 'err', text: e.message }); } finally { setBusy(false); }
  };
  return (
    <Card title="Phone system results" sub="Service level and speed of answer can only be shown when your phone system says how many were answered, and how fast. Upload that here; import the contact history first.">
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      <p className="text-[12px] text-[#6B6B6B] mb-2">CSV columns: queue, date (2026-11-30), time (09:15), answered, answered_in_target, asa_seconds</p>
      <input type="file" accept=".csv,text/csv" disabled={busy} aria-label="Results file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
    </Card>
  );
};
