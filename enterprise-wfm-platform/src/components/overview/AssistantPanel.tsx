/**
 * Quick answers. A planner types a question in plain words ("Who is off tomorrow?", "Which days are we short in the next 14 days?") and gets a sentence, the rows behind it, and where to go to act.
 * Shown as a conversation: questions on the right, answers on the left, newest at the bottom, with follow-ups ("and next week?"). It works from the group's own data and says how it read each
 * question. It is a set of known questions, not a general chat: anything else gets the list of what it can answer, and the example questions stay above the box.
 * The conversation lasts for the browser session, until Clear or sign-out (assistantChat.ts).
 */
import React, { useEffect, useRef, useState } from 'react';
import { MessageCircleQuestion, Trash2, X } from 'lucide-react';
import { api, getStoredSession } from '../../services/api';
import { Banner, Btn, Input } from '../forecasting/ui';
import { historyKey, loadTurns, MAX_TURNS, previousOf, saveTurns, type Answer, type Turn } from './assistantChat';

import { t as tr } from '../../i18n';
const START = ['Who is off tomorrow?', 'Which days are we short in the next 14 days?', 'How many people do we need next month?', 'How accurate is the forecast?'];
const CHIP = 'rounded-full border border-[#E5E5E0] bg-white px-3 py-1 text-[12px] whitespace-nowrap hover:bg-[#FAFAF8] disabled:opacity-50';
const store = () => (typeof window === 'undefined' ? undefined : window.sessionStorage);

/** A side panel, opened from the page header. It stays mounted while closed, and the conversation also survives a page reload. */
export const AssistantPanel: React.FC<{ open: boolean; onClose: () => void; groupId: string; onNavigate: (module: any, sub?: string) => void }> = ({ open, onClose, groupId, onNavigate }) => {
  const key = historyKey(getStoredSession()?.user?.id ?? 'anon', groupId);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(store(), key));
  const [busy, setBusy] = useState(false);
  const cleared = useRef(0);                      // goes up on Clear, so an answer still on its way is not brought back
  const latest = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const ask = async (text: string) => {
    const question = text.trim(); if (!question || busy) return;
    const id = Date.now(), era = cleared.current, previous = previousOf(turns);
    setBusy(true); setQ('');
    setTurns((l) => [...l, { id, question }].slice(-MAX_TURNS));
    let done: Partial<Turn>;
    try { done = { a: await api<Answer>('/assistant/ask', { method: 'POST', body: { groupId, question, previous } }) }; }
    catch (e: any) { done = { error: e.message }; }
    if (era !== cleared.current) return;
    setTurns((l) => l.map((t) => (t.id === id ? { ...t, ...done } : t)));
    setBusy(false);
  };
  const clear = () => { cleared.current++; setTurns([]); setBusy(false); form.current?.querySelector('input')?.focus(); };

  useEffect(() => { saveTurns(store(), key, turns); }, [key, turns]);
  useEffect(() => { if (open) latest.current?.scrollIntoView({ block: 'start' }); }, [open, turns]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 !m-0 flex justify-end bg-black/20" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label="Quick answers" onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-md flex flex-col bg-white border-s border-[#E5E5E0] shadow-xl">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#E5E5E0]">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717] inline-flex items-center gap-2"><MessageCircleQuestion className="w-4 h-4" aria-hidden="true" />Quick answers</h2>
          <p className="text-[12px] text-[#6B6B6B] mt-0.5">{tr("a.AssistantPanel.plainQuestionsAnsweredFromYour")}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {turns.length > 0 && <button type="button" onClick={clear} className="inline-flex items-center gap-1 px-2 py-1 rounded text-[12px] text-[#525252] hover:bg-[#F3F3EF]"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" />{tr("a.AssistantPanel.clear")}</button>}
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-[#FAFAF8]"><X className="w-4 h-4" /></button>
        </div>
      </div>

      <div role="log" aria-live="polite" aria-label={tr("a.AssistantPanel.conversation")} data-testid="assistant-log" className="flex-1 min-h-0 overflow-y-auto bg-[#FAFAF8] px-4 py-3 flex flex-col">
        <div className="mt-auto space-y-4">
          {turns.length === 0 && <p className="text-center text-[12px] text-[#6B6B6B] px-6">{tr("a.AssistantPanel.startHint")}</p>}
          {turns.map((x, i) => (
            <div key={x.id} ref={i === turns.length - 1 ? latest : undefined} className="space-y-2">
              <div className="flex justify-end">
                <div aria-label={tr("a.AssistantPanel.youAsked", { question: x.question })} className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#171717] text-white px-3 py-2 text-[13px] break-words">{x.question}</div>
              </div>
              <div className="flex justify-start">
                <div className="max-w-[94%] rounded-2xl rounded-bl-sm border border-[#E5E5E0] bg-white px-3 py-2">
                  {!x.a && !x.error && <p className="text-[13px] text-[#6B6B6B] animate-pulse">{tr("a.AssistantPanel.looking")}</p>}
                  {x.error && <Banner kind="err">{x.error}</Banner>}
                  {x.a && (
                    <>
                      <p className="text-[14px] text-[#171717]">{x.a.answer}</p>
                      <div className="mt-1 text-[11px] text-[#6B6B6B]">{tr("a.AssistantPanel.iReadThisAs", { understood: x.a.understood })}</div>
                      {x.a.rows && x.a.rows.length > 0 && <ul className="mt-2 max-h-48 overflow-auto text-[12px] divide-y divide-[#F0F0EB] border border-[#F0F0EB] rounded">{x.a.rows.map((r, k) => <li key={k} className="flex gap-3 px-2 py-1"><span className="font-medium min-w-[9rem]">{r.label}</span><span className="text-[#525252]">{r.value}</span></li>)}</ul>}
                      {x.a.links.length > 0 && <div className="mt-2 flex flex-wrap gap-3">{x.a.links.map((l) => <button key={l.label} type="button" className="text-[12px] underline text-start" onClick={() => { onClose(); onNavigate(l.module, l.sub); }}>{l.label}</button>)}</div>}
                      {x.a.suggestions && <div className="mt-2 flex flex-wrap gap-2">{x.a.suggestions.map((s) => <button key={s} type="button" disabled={busy} className={`${CHIP} !whitespace-normal text-start`} onClick={() => void ask(s)}>{s}</button>)}</div>}
                    </>)}
                </div>
              </div>
            </div>))}
        </div>
      </div>

      <div className="border-t border-[#E5E5E0] px-4 py-3 space-y-2">
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={tr("a.AssistantPanel.exampleQuestions")}>
          {START.map((s) => <button key={s} type="button" disabled={busy} className={CHIP} onClick={() => void ask(s)}>{s}</button>)}
        </div>
        <form ref={form} className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
          <Input autoFocus className="min-w-0 flex-1" maxLength={300} aria-label={tr("a.AssistantPanel.yourQuestion")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("a.AssistantPanel.forExampleWhoIsOff")} />
          <Btn variant="primary" disabled={busy || !q.trim()} type="submit">{tr("a.AssistantPanel.ask")}</Btn>
        </form>
      </div>
    </div>
    </div>
  );
};
