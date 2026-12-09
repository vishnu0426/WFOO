/** A group's queues: channel, the skill each needs, handle time, and the other names the phone system or a file uses for it (aliases). */
import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, CHANNEL_LABEL, Channel, GroupDto, hasCapacity, LIVE_TEXT, Queue, Skill } from '../../../services/api';
import { Banner, Btn, Empty, Field, Input, Pill, Select, Table } from '../../forecasting/ui';
import { useApi } from '../../forecasting/hooks';
import { Confirm } from './shared';

import { t as tx } from '../../../i18n';
type Form = { id: string | null; name: string; channel: Channel; ahtDefault: number; concurrency: number; turnaroundHours: number; skills: { skillId: string; minProficiency: number }[]; skillMatch: 'ALL' | 'ANY'; aliases: string };
/** What a new queue of this channel starts with: the group's own setting for it. */
const groupCapacity = (g: GroupDto, c: Channel): number =>
  c === 'CHAT' ? g.chatConcurrency ?? 2 : c === 'MESSAGING' ? g.messagingConcurrency ?? 3 : c === 'SMS' ? g.smsConcurrency ?? 4 : c === 'EMAIL' || c === 'BACKOFFICE' ? g.deferrableConcurrency ?? 1 : 1;
const blank = (): Form => ({ id: null, name: '', channel: 'VOICE', ahtDefault: 300, concurrency: 2, turnaroundHours: 24, skills: [], skillMatch: 'ALL', aliases: '' });
const fromQueue = (q: Queue): Form => ({ skillMatch: q.skillMatch ?? 'ALL', id: q.id, name: q.name, channel: q.channel, ahtDefault: q.ahtDefault, concurrency: q.concurrency, turnaroundHours: q.turnaroundHours ?? 24, skills: (q.skills?.length ? q.skills : q.skillId ? [{ skillId: q.skillId, minProficiency: 1 }] : []).map((x) => ({ skillId: x.skillId, minProficiency: x.minProficiency })), aliases: (q.aliases ?? []).join(', ') });
const turnaroundLabel = (h: number | null, email = false) => (!h || h === 24 ? 'same day' : h < 24 ? `reply within ${h}h` : h % 24 === 0 ? `${h / 24}d turnaround` : `${h}h turnaround`);

export const QueuesTab: React.FC<{ group: GroupDto; queues: Queue[]; canWrite: boolean; onChange: () => Promise<void> }> = ({ group, queues, canWrite, onChange }) => {
  const [f, setF] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<{ q: Queue; history?: string; error?: string } | null>(null);
  const skills = useApi<Skill[]>('/workforce/skills');
  const skillName = (id?: string | null) => (skills.data ?? []).find((s) => s.id === id)?.name ?? 'Any skill';
  /** "Swahili 3+ and Billing": what a queue needs, in words. Level 1 is not written: it means any level. */
  const needsText = (q: Queue) => {
    const list = q.skills?.length ? q.skills : q.skillId ? [{ skillId: q.skillId, name: skillName(q.skillId), minProficiency: 1 }] : [];
    return list.length ? list.map((x) => (x.minProficiency > 1 ? `${x.name} ${x.minProficiency}+` : x.name)).join(q.skillMatch === 'ANY' ? ' or ' : ' and ') : 'Any skill';
  };

  const save = async () => {
    if (!f) return;
    setBusy(true); setError('');
    const aliases = f.aliases.split(/[,\n]/).map((a) => a.trim()).filter(Boolean);
    try {
      if (f.id) await api(`/config/queues/${f.id}`, { method: 'PUT', body: { name: f.name, ahtDefault: f.ahtDefault, skills: f.skills.filter((x) => x.skillId), skillMatch: f.skillMatch, aliases, ...(hasCapacity(f.channel) ? { concurrency: f.concurrency } : {}), ...(f.channel === 'BACKOFFICE' || f.channel === 'EMAIL' ? { turnaroundHours: f.turnaroundHours } : {}) } });
      else await api('/config/queues', { method: 'POST', body: { name: f.name, channel: f.channel, skillMatch: f.skillMatch, ahtDefault: f.ahtDefault, wfmGroupId: group.id, aliases, ...(hasCapacity(f.channel) ? { concurrency: f.concurrency } : {}), ...(f.channel === 'BACKOFFICE' || f.channel === 'EMAIL' ? { turnaroundHours: f.turnaroundHours } : {}), ...(f.skills.some((x) => x.skillId) ? { skills: f.skills.filter((x) => x.skillId) } : {}) } });
      setF(null); await onChange();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async (force: boolean) => {
    if (!del) return;
    setBusy(true);
    try { await api(`/config/queues/${del.q.id}${force ? '?force=true' : ''}`, { method: 'DELETE' }); setDel(null); await onChange(); }
    catch (e: any) { if (e.status === 409 && !force) setDel({ q: del.q, history: e.message }); else setDel({ ...del, error: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      {queues.length === 0 && !f ? <Empty title={tx("a.QueuesTab.noQueuesYet")}>{tx("a.QueuesTab.aQueueIsOneStream")}{' '}{canWrite ? tx("a.QueuesTab.addTheFirstOneBelow") : ''}</Empty> : queues.length > 0 && (
        <Table head={['Queue', 'Channel', 'Skills needed', 'Other names (aliases)', 'Handle time', '']} right={[4, 5]}>
          {queues.map((q) => (
            <tr key={q.id}>
              <td className="p-2.5"><div className="font-medium">{q.name}</div><div className="text-[11px] font-mono text-[#6B6B6B]">{q.code}</div></td>
              <td className="p-2.5">{CHANNEL_LABEL[q.channel]}{(LIVE_TEXT as string[]).includes(q.channel) ? tx("a.QueuesTab.atOnce", { concurrency: q.concurrency }) : q.channel === 'BACKOFFICE' || q.channel === 'EMAIL' ? ` · ${turnaroundLabel(q.turnaroundHours, q.channel === 'EMAIL')}${q.concurrency > 1 ? `, ${q.concurrency} items at once` : ''}` : ''}</td>
              <td className="p-2.5 text-[#525252]">{needsText(q)}</td>
              <td className="p-2.5">{(q.aliases ?? []).length ? <div className="flex flex-wrap gap-1">{q.aliases!.map((a) => <Pill key={a}>{a}</Pill>)}</div> : <span className="text-[#6B6B6B]">{tx("a.QueuesTab.none")}</span>}</td>
              <td className="p-2.5 text-end font-mono">{q.ahtDefault}s</td>
              <td className="p-2.5 text-end whitespace-nowrap">{canWrite && <>
                <button aria-label={tx("a.QueuesTab.edit", { name: q.name })} className="text-[#6B6B6B] hover:text-[#171717] me-3" onClick={() => { setError(''); setF(fromQueue(q)); }}><Pencil className="w-4 h-4" /></button>
                <button aria-label={tx("a.QueuesTab.delete", { name: q.name })} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setDel({ q })}><Trash2 className="w-4 h-4" /></button>
              </>}</td>
            </tr>
          ))}
        </Table>
      )}
      {canWrite && (f ? (
        <div className="border border-[#E5E5E0] rounded-lg p-4 space-y-3 bg-[#FAFAF8]">
          <div className="text-[13px] font-semibold">{f.id ? `Edit ${f.name || 'queue'}` : tx("a.QueuesTab.newQueue")}</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-start">
            <div className="col-span-2"><Field label={tx("a.QueuesTab.queueName")}><Input value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
            <Field label={tx("a.QueuesTab.channel")} hint={f.id ? tx("a.QueuesTab.fixedOnceCreated") : undefined}><Select disabled={!!f.id} value={f.channel} onChange={(e) => { const c = e.target.value as Channel; setF({ ...f, channel: c, concurrency: groupCapacity(group, c) }); }}>{(['VOICE', 'VIDEO', 'CHAT', 'MESSAGING', 'SMS', 'EMAIL', 'BACKOFFICE'] as Channel[]).map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</Select></Field>
            <Field label={tx("a.QueuesTab.handleTimeS")}><Input type="number" min={1} max={7200} value={f.ahtDefault} onChange={(e) => setF({ ...f, ahtDefault: Number(e.target.value) })} /></Field>
            <div className="col-span-2 md:col-span-4">
              <Field label={tx("a.QueuesTab.skillsNeeded")} tip={tx("a.QueuesTab.everythingThePersonTakingThese")}>
                <div className="space-y-2">
                  {f.skills.length === 0 && <div className="text-[13px] text-[#6B6B6B]">{tx("a.QueuesTab.anySkillAnyoneInThe")}</div>}
                  {f.skills.length > 1 && (
                    <Select className="!w-72" aria-label="How the skills count" value={f.skillMatch} onChange={(e) => setF({ ...f, skillMatch: e.target.value as 'ALL' | 'ANY' })}>
                      <option value="ALL">The person needs all of these</option>
                      <option value="ANY">Any one of these is enough</option>
                    </Select>
                  )}
                  {f.skills.map((row, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <Select className="!w-56" aria-label={`Skill ${i + 1}`} value={row.skillId} onChange={(e) => setF({ ...f, skills: f.skills.map((x, j) => (j === i ? { ...x, skillId: e.target.value } : x)) })}>
                        <option value="">{tx("a.QueuesTab.chooseASkill")}</option>
                        {(skills.data ?? []).filter((k) => k.id === row.skillId || !f.skills.some((x) => x.skillId === k.id)).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                      </Select>
                      <Select className="!w-44" aria-label={`Minimum level for skill ${i + 1}`} value={row.minProficiency} onChange={(e) => setF({ ...f, skills: f.skills.map((x, j) => (j === i ? { ...x, minProficiency: Number(e.target.value) } : x)) })}>
                        {['Any level', '2 · Basic or better', '3 · Competent or better', '4 · Advanced or better', '5 · Expert only'].map((label, k) => <option key={k} value={k + 1}>{label}</option>)}
                      </Select>
                      <button type="button" aria-label={`Remove skill ${i + 1}`} className="text-[#6B6B6B] hover:text-[#BC3F3F]" onClick={() => setF({ ...f, skills: f.skills.filter((_, j) => j !== i) })}><Trash2 className="w-4 h-4" /></button>
                    </div>
                  ))}
                  {f.skills.length < 5 && (skills.data ?? []).length > f.skills.length && <Btn onClick={() => setF({ ...f, skills: [...f.skills, { skillId: '', minProficiency: 1 }] })}><Plus className="w-3.5 h-3.5" />{tx("a.QueuesTab.addASkill")}</Btn>}
                  {(skills.data ?? []).length === 0 && <div className="text-[12px] text-[#6B6B6B]">{tx("a.QueuesTab.thereAreNoSkillsYet")}</div>}
                </div>
              </Field>
            </div>
            {hasCapacity(f.channel) && <Field label={f.channel === 'CHAT' ? tx("a.QueuesTab.chatsAtOnce") : f.channel === 'EMAIL' || f.channel === 'BACKOFFICE' ? tx("a.QueuesTab.itemsWorkedAtOnce") : tx("a.QueuesTab.conversationsAtOnce")} hint={f.channel === 'EMAIL' || f.channel === 'BACKOFFICE' ? tx("a.QueuesTab.1OneAtATime") : tx("a.QueuesTab.startsFromTheGroupS")}><Input type="number" min={1} max={10} value={f.concurrency} onChange={(e) => setF({ ...f, concurrency: Number(e.target.value) })} /></Field>}
            {(f.channel === 'BACKOFFICE' || f.channel === 'EMAIL') && <Field label={f.channel === 'EMAIL' ? tx("a.QueuesTab.replyWithinHours") : tx("a.QueuesTab.turnaroundHours")} hint={f.channel === 'EMAIL' ? tx("a.QueuesTab.hoursTheTeamIsOpen") : tx("a.QueuesTab.0Or24SameDay")}><Input type="number" min={0} max={720} value={f.turnaroundHours} onChange={(e) => setF({ ...f, turnaroundHours: Number(e.target.value) })} /></Field>}
            <div className="col-span-2"><Field label={tx("a.QueuesTab.otherNamesAliases")} hint={tx("a.QueuesTab.howThePhoneSystemOr")}><Input value={f.aliases} onChange={(e) => setF({ ...f, aliases: e.target.value })} placeholder={tx("a.QueuesTab.tsVoiceTechSupportVoice")} /></Field></div>
          </div>
          {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
          <div className="flex gap-2"><Btn variant="primary" disabled={busy || !f.name.trim() || !(f.ahtDefault > 0)} onClick={save}>{busy ? tx("a.QueuesTab.saving") : f.id ? tx("a.QueuesTab.saveQueue") : tx("a.QueuesTab.addQueue")}</Btn><Btn onClick={() => setF(null)}>{tx("a.QueuesTab.cancel")}</Btn></div>
        </div>
      ) : <div><Btn onClick={() => { setError(''); setF(blank()); }}><Plus className="w-3.5 h-3.5" />{tx("a.QueuesTab.addQueue")}</Btn></div>)}

      {del && (
        <Confirm title={del.history ? tx("a.QueuesTab.deleteAndItsHistory", { name: del.q.name }) : tx("a.QueuesTab.delete2", { name: del.q.name })} confirmLabel={del.history ? tx("a.QueuesTab.deleteQueueAndHistory") : tx("a.QueuesTab.deleteQueue")} danger busy={busy} error={del.error}
          onConfirm={() => remove(!!del.history)} onCancel={() => setDel(null)}>
          {del.history ? <p>{del.history.replace(/;.*$/, '.')}</p> : <p>{tx("a.QueuesTab.theQueueIsRemovedFrom", { name: group.name })}</p>}
        </Confirm>
      )}
    </div>
  );
};
