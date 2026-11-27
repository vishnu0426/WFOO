/**
 * Ask about your plan. A planner types a question in plain words ("Who is off tomorrow?", "Which days are we short in the next 14 days?") and gets a sentence, the rows behind it, and where to go to act.
 * It works from the group's own data and says how it read the question. It is a set of known questions, not a general chat: anything else gets the list of what it can answer.
 */
import React, { useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { api } from '../../services/api';
import { Banner, Btn, Card, Input } from '../forecasting/ui';

import { t as tr } from '../../i18n';
type Answer = { intent: string; understood: string; answer: string; rows?: { label: string; value: string }[]; links: { label: string; module: string; sub: string }[]; suggestions?: string[] };
const START = ['Who is off tomorrow?', 'Which days are we short in the next 14 days?', 'How many people do we need next month?', 'How accurate is the forecast?'];

export const AssistantPanel: React.FC<{ groupId: string; onNavigate: (module: any, sub?: string) => void }> = ({ groupId, onNavigate }) => {
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ question: string; a?: Answer; error?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const ask = async (text: string) => {
    const question = text.trim(); if (!question) return;
    setBusy(true); setQ('');
    try { const a = await api<Answer>('/assistant/ask', { method: 'POST', body: { groupId, question } }); setLog((l) => [{ question, a }, ...l].slice(0, 6)); }
    catch (e: any) { setLog((l) => [{ question, error: e.message }, ...l].slice(0, 6)); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="inline-flex items-center gap-2"><MessageCircleQuestion className="w-4 h-4" />{tr("a.AssistantPanel.askAboutYourPlan")}</span>} sub={tr("a.AssistantPanel.plainQuestionsAnsweredFromYour")}>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <Input className="min-w-[18rem] flex-1" aria-label={tr("a.AssistantPanel.yourQuestion")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("a.AssistantPanel.forExampleWhoIsOff")} />
        <Btn variant="primary" disabled={busy || !q.trim()} type="submit">{busy ? tr("a.AssistantPanel.looking") : tr("a.AssistantPanel.ask")}</Btn>
      </form>
      {!log.length && <div className="mt-2 flex flex-wrap gap-2">{START.map((s) => <button key={s} type="button" className="rounded-full border border-[#E5E5E0] px-3 py-1 text-[12px] hover:bg-[#FAFAF8]" onClick={() => void ask(s)}>{s}</button>)}</div>}
      <div className="mt-3 space-y-3" data-testid="assistant-log">
        {log.map((x, i) => (
          <div key={i} className="rounded-lg border border-[#E5E5E0] p-3">
            <div className="text-[12px] text-[#6B6B6B]">{tr("a.AssistantPanel.youAsked", { question: x.question })}</div>
            {x.error && <Banner kind="err">{x.error}</Banner>}
            {x.a && (
              <>
                <p className="mt-1 text-[14px]">{x.a.answer}</p>
                <div className="mt-0.5 text-[11px] text-[#6B6B6B]">{tr("a.AssistantPanel.iReadThisAs", { understood: x.a.understood })}</div>
                {x.a.rows && x.a.rows.length > 0 && <ul className="mt-2 max-h-48 overflow-auto text-[12px] divide-y divide-[#F0F0EB] border border-[#F0F0EB] rounded">{x.a.rows.map((r, k) => <li key={k} className="flex gap-3 px-2 py-1"><span className="font-medium min-w-[9rem]">{r.label}</span><span className="text-[#525252]">{r.value}</span></li>)}</ul>}
                {x.a.links.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{x.a.links.map((l) => <button key={l.label} className="text-[12px] underline" onClick={() => onNavigate(l.module, l.sub)}>{l.label}</button>)}</div>}
                {x.a.suggestions && <div className="mt-2 flex flex-wrap gap-2">{x.a.suggestions.map((s) => <button key={s} type="button" className="rounded-full border border-[#E5E5E0] px-3 py-1 text-[12px] hover:bg-[#FAFAF8]" onClick={() => void ask(s)}>{s}</button>)}</div>}
              </>)}
          </div>))}
      </div>
    </Card>
  );
};
