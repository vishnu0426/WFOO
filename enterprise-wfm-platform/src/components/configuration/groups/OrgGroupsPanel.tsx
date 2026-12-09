/**
 * Organizational groups: a named bundle of scheduling (WFM) groups and people that cuts across the scheduling groups, for organising people and for
 * reporting. Its queues are the queues of its scheduling groups; its agents and supervisors are the people added by name plus everyone eligible for
 * one of its groups. A list with search and sort, a detail view, and one form to create or change a bundle.
 */
import { LoadState, TableSkeleton } from '../../common/loading';
import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpDown, ChevronLeft, ChevronRight, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { api, CHANNEL_LABEL as CHANNEL, Employee, GroupDto, when } from '../../../services/api';
import { Banner, Btn, Card, Empty, Field, Input, Pill, Select, Table } from '../../forecasting/ui';
import { useApi } from '../../forecasting/hooks';
import { useForecast } from '../../../services/forecastStore';
import { Confirm, useDebounced } from './shared';

import { t as tx } from '../../../i18n';
import { loc } from '../../../i18n/locale';
type Row = { id: string; name: string; description: string; updatedAt: string; schedulingGroups: number; queues: number; agents: number; supervisors: number };
type ListPage = { total: number; limit: number; offset: number; items: Row[] };
type Detail = Row & {
  createdBy: string | null; createdAt: string;
  schedulingGroups: { id: string; name: string; status: string; queues: number; people: number }[];
  queueList: { id: string; name: string; channel: string; groupName: string }[];
  namedPeople: { id: string; employeeNumber: string; name: string; lead: boolean }[];
};
type PeoplePage = { total: number; limit: number; offset: number; items: { id: string; employeeNumber: string; name: string; role: string; named: boolean; teamName: string | null }[] };


export const OrgGroupsPanel: React.FC = () => {
  const { can, setNotice } = useForecast();
  const canWrite = can('config:write');
  const [tick, setTick] = useState(0);
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'form'; id: string | null } | { kind: 'detail'; id: string }>({ kind: 'list' });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'name' | 'modified'>('modified');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [offset, setOffset] = useState(0);
  const limit = 15;
  const search = useDebounced(q.trim());
  useEffect(() => { setOffset(0); }, [search, sort, dir]);
  const list = useApi<ListPage>(`/config/org-groups?q=${encodeURIComponent(search)}&sort=${sort}&dir=${dir}&limit=${limit}&offset=${offset}`, [tick]);
  const refresh = () => setTick((t) => t + 1);
  const flip = (s: 'name' | 'modified') => { if (sort === s) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(s); setDir(s === 'name' ? 'asc' : 'desc'); } };

  if (view.kind === 'form') return <OrgGroupForm id={view.id} onCancel={() => setView(view.id ? { kind: 'detail', id: view.id } : { kind: 'list' })} onSaved={(id, text) => { setNotice({ kind: 'ok', text }); refresh(); setView({ kind: 'detail', id }); }} />;
  if (view.kind === 'detail') return <OrgGroupDetail id={view.id} canWrite={canWrite} tick={tick} onBack={() => setView({ kind: 'list' })} onEdit={() => setView({ kind: 'form', id: view.id })} onDeleted={(name) => { setNotice({ kind: 'ok', text: tx("a.OrgGroupsPanel.wasDeleted", { name }) }); refresh(); setView({ kind: 'list' }); }} />;

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-[#525252] max-w-3xl">{tx("a.OrgGroupsPanel.organizationalGroupsBundleSchedulingGrou")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="relative"><Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-[#6B6B6B]" /><Input className="!ps-8 w-72" placeholder={tx("a.OrgGroupsPanel.searchByName")} aria-label={tx("a.OrgGroupsPanel.searchOrganizationalGroups")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {q && <button className="text-[13px] text-[#1D4ED8] hover:underline" onClick={() => setQ('')}>{tx("a.OrgGroupsPanel.clear")}</button>}
        </div>
        {canWrite && <Btn variant="primary" onClick={() => setView({ kind: 'form', id: null })}><Plus className="w-3.5 h-3.5" />{tx("a.OrgGroupsPanel.createOrganizationalGroup")}</Btn>}
      </div>
      <LoadState state={list} what="organizational groups" skeleton={<TableSkeleton rows={5} cols={6} />}>
        {(d) => d.items.length === 0 ? (
          <Empty title={search ? tx("a.OrgGroupsPanel.noResults") : tx("a.OrgGroupsPanel.noOrganizationalGroupsYet")}>{search ? tx("a.OrgGroupsPanel.nothingMatchesThatName") : tx("a.OrgGroupsPanel.createOneToBundleScheduling")}</Empty>
        ) : (
          <>
            <Table head={[
              <button key="n" className="inline-flex items-center gap-1 font-semibold" onClick={() => flip('name')}>{tx("a.OrgGroupsPanel.name")}<ArrowUpDown className="w-3 h-3" /></button>,
              'Scheduling groups', 'Queues', 'Agents', 'Supervisors',
              <button key="m" className="inline-flex items-center gap-1 font-semibold" onClick={() => flip('modified')}>{tx("a.OrgGroupsPanel.lastModified")}<ArrowUpDown className="w-3 h-3" /></button>,
            ]} right={[1, 2, 3, 4]}>
              {d.items.map((r) => (
                <tr key={r.id} className="hover:bg-[#FAFAF8] cursor-pointer" onClick={() => setView({ kind: 'detail', id: r.id })}>
                  <td className="p-3"><button className="font-semibold text-[#171717] hover:underline text-start" onClick={(e) => { e.stopPropagation(); setView({ kind: 'detail', id: r.id }); }}>{r.name}</button>{r.description && <div className="text-[12px] text-[#6B6B6B] truncate max-w-md">{r.description}</div>}</td>
                  <td className="p-3 text-end font-mono">{r.schedulingGroups}</td><td className="p-3 text-end font-mono">{r.queues}</td>
                  <td className="p-3 text-end font-mono">{r.agents.toLocaleString(loc())}</td><td className="p-3 text-end font-mono">{r.supervisors.toLocaleString(loc())}</td>
                  <td className="p-3 text-[12px] text-[#525252] whitespace-nowrap">{when(r.updatedAt)}</td>
                </tr>
              ))}
            </Table>
            <div className="flex items-center justify-between text-[12px] text-[#6B6B6B]">
              <span>{offset + 1}–{Math.min(offset + limit, d.total)} of {d.total}</span>
              <div className="flex gap-1">
                <Btn disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label={tx("a.OrgGroupsPanel.previousPage")}><ChevronLeft className="w-3.5 h-3.5" /></Btn>
                <Btn disabled={offset + limit >= d.total} onClick={() => setOffset(offset + limit)} aria-label={tx("a.OrgGroupsPanel.nextPage")}><ChevronRight className="w-3.5 h-3.5" /></Btn>
              </div>
            </div>
          </>
        )}
      </LoadState>
    </div>
  );
};

// ---------------------------------------------------------------- one group

const Tile: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="p-3 bg-[#FAFAF8] rounded-lg border border-[#E5E5E0]"><div className="text-[11px] font-semibold text-[#6B6B6B] uppercase tracking-wider">{label}</div><div className="text-[22px] font-bold font-mono tabular-nums text-[#171717] mt-0.5">{value.toLocaleString(loc())}</div></div>
);

const OrgGroupDetail: React.FC<{ id: string; canWrite: boolean; tick: number; onBack: () => void; onEdit: () => void; onDeleted: (name: string) => void }> = ({ id, canWrite, tick, onBack, onEdit, onDeleted }) => {
  const d = useApi<Detail>(`/config/org-groups/${id}`, [tick]);
  const [tab, setTab] = useState<'groups' | 'queues' | 'people'>('groups');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const remove = async (reason: string) => {
    setBusy(true); setError('');
    try { await api(`/config/org-groups/${id}?reason=${encodeURIComponent(reason)}`, { method: 'DELETE' }); onDeleted(d.data?.name ?? 'The group'); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <button className="inline-flex items-center gap-1 text-[12px] text-[#6B6B6B] hover:text-[#171717]" onClick={onBack}><ArrowLeft className="w-3.5 h-3.5" />{tx("a.OrgGroupsPanel.allOrganizationalGroups")}</button>
      <LoadState state={d} what="this group" skeleton={<TableSkeleton rows={4} cols={4} />}>
        {(g) => (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="text-[20px] font-semibold text-[#171717]">{g.name}</h2>{g.description && <p className="text-[13px] text-[#525252] max-w-3xl">{g.description}</p>}
                <div className="text-[12px] text-[#6B6B6B] mt-0.5">{tx("a.OrgGroupsPanel.lastChanged")}{' '}{when(g.updatedAt)}{g.createdBy ? tx("a.OrgGroupsPanel.createdBy", { createdBy: g.createdBy }) : ''}</div></div>
              {canWrite && <div className="flex gap-2"><Btn onClick={onEdit}><Pencil className="w-3.5 h-3.5" />{tx("a.OrgGroupsPanel.edit")}</Btn><Btn className="!text-[#BC3F3F]" onClick={() => setDeleting(true)}><Trash2 className="w-3.5 h-3.5" />{tx("a.OrgGroupsPanel.delete")}</Btn></div>}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Tile label={tx("a.OrgGroupsPanel.schedulingGroups")} value={g.schedulingGroups.length} /><Tile label={tx("a.OrgGroupsPanel.queues")} value={g.queues} /><Tile label={tx("a.OrgGroupsPanel.agents")} value={g.agents} /><Tile label={tx("a.OrgGroupsPanel.supervisors")} value={g.supervisors} /></div>
            <div className="flex gap-1 border-b border-[#E5E5E0]" role="tablist">
              {([['groups', tx("a.OrgGroupsPanel.schedulingGroups")], ['queues', tx("a.OrgGroupsPanel.queues")], ['people', tx("a.OrgGroupsPanel.people")]] as const).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-2 text-[13px] font-semibold border-b-2 -mb-px ${tab === k ? 'border-brand text-[#171717]' : 'border-transparent text-[#6B6B6B] hover:text-[#171717]'}`}>{label}</button>
              ))}
            </div>
            {tab === 'groups' && (g.schedulingGroups.length === 0 ? <Empty title={tx("a.OrgGroupsPanel.noSchedulingGroups")}>{tx("a.OrgGroupsPanel.thisGroupOnlyHasThe")}</Empty> : (
              <Table head={['Scheduling group', 'Queues', 'People']} right={[1, 2]}>{g.schedulingGroups.map((w) => <tr key={w.id}><td className="p-3 font-medium">{w.name}{w.status === 'INACTIVE' && <span className="ms-2"><Pill>{tx("a.OrgGroupsPanel.switchedOff")}</Pill></span>}</td><td className="p-3 text-end font-mono">{w.queues}</td><td className="p-3 text-end font-mono">{w.people.toLocaleString(loc())}</td></tr>)}</Table>
            ))}
            {tab === 'queues' && (g.queueList.length === 0 ? <Empty title={tx("a.OrgGroupsPanel.noQueues")}>{tx("a.OrgGroupsPanel.queuesComeFromTheScheduling")}</Empty> : (
              <Table head={['Queue', 'Channel', 'Scheduling group']}>{g.queueList.map((x) => <tr key={x.id}><td className="p-3 font-medium">{x.name}</td><td className="p-3">{CHANNEL[x.channel] ?? x.channel}</td><td className="p-3 text-[#525252]">{x.groupName}</td></tr>)}</Table>
            ))}
            {tab === 'people' && <OrgGroupPeople id={id} />}
          </>
        )}
      </LoadState>
      {deleting && <Confirm title={`Delete ${d.data?.name ?? 'this group'}?`} confirmLabel={tx("a.OrgGroupsPanel.delete")} danger reason busy={busy} error={error} onCancel={() => { setDeleting(false); setError(''); }} onConfirm={remove}>
        <p className="text-[13px] text-[#525252]">{tx("a.OrgGroupsPanel.theSchedulingGroupsAndPeople")}</p></Confirm>}
    </div>
  );
};

const OrgGroupPeople: React.FC<{ id: string }> = ({ id }) => {
  const [q, setQ] = useState('');
  const [role, setRole] = useState<'all' | 'agents' | 'supervisors'>('all');
  const [offset, setOffset] = useState(0);
  const limit = 50;
  const search = useDebounced(q.trim());
  useEffect(() => { setOffset(0); }, [search, role]);
  const page = useApi<PeoplePage>(`/config/org-groups/${id}/people?q=${encodeURIComponent(search)}&role=${role}&limit=${limit}&offset=${offset}`);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-[#6B6B6B]" /><Input className="!ps-8 w-64" placeholder={tx("a.OrgGroupsPanel.searchPeople")} aria-label={tx("a.OrgGroupsPanel.searchPeople")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select className="!w-auto" aria-label={tx("a.OrgGroupsPanel.role")} value={role} onChange={(e) => setRole(e.target.value as typeof role)}><option value="all">{tx("a.OrgGroupsPanel.agentsAndSupervisors")}</option><option value="agents">{tx("a.OrgGroupsPanel.agents")}</option><option value="supervisors">{tx("a.OrgGroupsPanel.supervisors")}</option></Select>
      </div>
      <LoadState state={page} what="the people" skeleton={<TableSkeleton rows={6} cols={4} />}>
        {(d) => d.items.length === 0 ? <Empty title={tx("a.OrgGroupsPanel.nobodyHere")}>{tx("a.OrgGroupsPanel.addSchedulingGroupsOrPeople")}</Empty> : (
          <>
            <Table head={['Person', 'Role', 'Team', 'How they are in it']}>{d.items.map((p) => <tr key={p.id}><td className="p-3"><div className="font-medium">{p.name}</div><div className="text-[11px] font-mono text-[#6B6B6B]">{p.employeeNumber}</div></td><td className="p-3">{p.role}</td><td className="p-3 text-[#525252]">{p.teamName ?? tx("a.OrgGroupsPanel.noTeam")}</td><td className="p-3 text-[12px] text-[#6B6B6B]">{p.named ? tx("a.OrgGroupsPanel.addedByName") : tx("a.OrgGroupsPanel.throughASchedulingGroup")}</td></tr>)}</Table>
            <div className="flex items-center justify-between text-[12px] text-[#6B6B6B]"><span>{offset + 1}–{Math.min(offset + limit, d.total)} of {d.total.toLocaleString(loc())}</span>
              <div className="flex gap-1"><Btn disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label={tx("a.OrgGroupsPanel.previousPage")}><ChevronLeft className="w-3.5 h-3.5" /></Btn><Btn disabled={offset + limit >= d.total} onClick={() => setOffset(offset + limit)} aria-label={tx("a.OrgGroupsPanel.nextPage")}><ChevronRight className="w-3.5 h-3.5" /></Btn></div></div>
          </>
        )}
      </LoadState>
    </div>
  );
};

// ---------------------------------------------------------------- create or change

const OrgGroupForm: React.FC<{ id: string | null; onCancel: () => void; onSaved: (id: string, text: string) => void }> = ({ id, onCancel, onSaved }) => {
  const existing = useApi<Detail>(id ? `/config/org-groups/${id}` : null);
  const groups = useApi<GroupDto[]>('/config/groups');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [chosenGroups, setChosenGroups] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [filter, setFilter] = useState('');
  const [loaded, setLoaded] = useState(!id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const g = existing.data;
    if (!id || !g || loaded) return;
    setName(g.name); setDescription(g.description); setChosenGroups(new Set(g.schedulingGroups.map((x) => x.id))); setPeople(g.namedPeople.map((p) => ({ id: p.id, name: p.name }))); setLoaded(true);
  }, [existing.data, id, loaded]);

  const [text, setText] = useState('');
  const term = useDebounced(text.trim());
  const found = useApi<Employee[]>(term.length >= 2 ? `/workforce/employees?q=${encodeURIComponent(term)}&statuses=ONBOARDING,ACTIVE,LEAVE&limit=20` : null, [term]);
  const shown = (groups.data ?? []).filter((g) => !filter.trim() || g.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (gid: string) => setChosenGroups((s) => { const n = new Set(s); n.has(gid) ? n.delete(gid) : n.add(gid); return n; });

  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = { name: name.trim(), description: description.trim(), wfmGroupIds: [...chosenGroups], employeeIds: people.map((p) => p.id) };
      if (id) { await api(`/config/org-groups/${id}`, { method: 'PUT', body }); onSaved(id, `${body.name} saved.`); }
      else { const r = await api<{ id: string }>('/config/org-groups', { method: 'POST', body }); onSaved(r.id, `${body.name} created.`); }
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <button className="inline-flex items-center gap-1 text-[12px] text-[#6B6B6B] hover:text-[#171717]" onClick={onCancel}><ArrowLeft className="w-3.5 h-3.5" />{tx("a.OrgGroupsPanel.back")}</button>
      <Card title={id ? tx("a.OrgGroupsPanel.changeOrganizationalGroup") : tx("a.OrgGroupsPanel.createOrganizationalGroup")}>
        {!loaded ? <TableSkeleton rows={3} cols={2} /> : (
          <div className="space-y-5">
            {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label={tx("a.OrgGroupsPanel.name2")}><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={tx("a.OrgGroupsPanel.eGNairobiSite")} /></Field>
              <Field label={tx("a.OrgGroupsPanel.description")}><Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder={tx("a.OrgGroupsPanel.whatThisGroupIsFor")} /></Field>
            </div>
            <Field label={tx("a.OrgGroupsPanel.schedulingGroups")} tip={tx("a.OrgGroupsPanel.everyoneEligibleForOneOf")}>
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tx("a.OrgGroupsPanel.searchSchedulingGroups")} aria-label={tx("a.OrgGroupsPanel.searchSchedulingGroups")} />
              <div className="mt-2 max-h-52 overflow-y-auto border border-[#E5E5E0] rounded divide-y divide-[#F0F0EB]">
                {groups.data === null ? <div className="p-3 text-[13px] text-[#6B6B6B]">{tx("a.OrgGroupsPanel.loading")}</div> : shown.length === 0 ? <div className="p-3 text-[13px] text-[#6B6B6B]">{tx("a.OrgGroupsPanel.noSchedulingGroupsMatch")}</div> : shown.map((g) => (
                  <label key={g.id} className="flex items-center gap-3 px-3 py-2 text-[13px] cursor-pointer hover:bg-[#FAFAF8]"><input type="checkbox" checked={chosenGroups.has(g.id)} onChange={() => toggle(g.id)} /><span className="font-medium">{g.name}</span><span className="text-[12px] text-[#6B6B6B]">{g.queueNames.length} {g.queueNames.length === 1 ? 'queue' : 'queues'}</span></label>
                ))}
              </div>
              <div className="text-[12px] text-[#6B6B6B] mt-1">{chosenGroups.size} chosen</div>
            </Field>
            <Field label={tx("a.OrgGroupsPanel.peopleAddedByName")} tip={tx("a.OrgGroupsPanel.forPeopleWhoBelongTo")}>
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tx("a.OrgGroupsPanel.searchByNameOrEmployee")} aria-label={tx("a.OrgGroupsPanel.searchPeopleToAdd")} />
              {term.length >= 2 && (
                <div className="mt-2 max-h-44 overflow-y-auto border border-[#E5E5E0] rounded divide-y divide-[#F0F0EB]">
                  {found.data === null ? <div className="p-3 text-[13px] text-[#6B6B6B]">{tx("a.OrgGroupsPanel.searching")}</div> : found.data.filter((e) => !people.some((p) => p.id === e.id)).length === 0 ? <div className="p-3 text-[13px] text-[#6B6B6B]">{tx("a.OrgGroupsPanel.nobodyNewMatches")}</div> : found.data.filter((e) => !people.some((p) => p.id === e.id)).map((e) => (
                    <button key={e.id} type="button" className="w-full flex items-center justify-between px-3 py-2 text-start text-[13px] hover:bg-[#FAFAF8]" onClick={() => { setPeople((l) => [...l, { id: e.id, name: `${e.firstName} ${e.lastName}` }]); setText(''); }}>
                      <span><span className="font-medium">{e.firstName} {e.lastName}</span> <span className="text-[12px] font-mono text-[#6B6B6B]">{e.employeeNumber}</span></span><span className="text-[12px] text-[#6B6B6B]">{e.teamName ?? tx("a.OrgGroupsPanel.noTeam")}</span></button>
                  ))}
                </div>
              )}
              {people.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{people.map((p) => <span key={p.id} className="inline-flex items-center gap-1 rounded-full border border-[#E5E5E0] bg-[#FAFAF8] ps-2.5 pe-1 py-0.5 text-[12px]">{p.name}<button type="button" aria-label={tx("a.OrgGroupsPanel.remove", { name: p.name })} className="rounded-full p-0.5 hover:bg-[#E5E5E0]" onClick={() => setPeople((l) => l.filter((x) => x.id !== p.id))}><X className="w-3 h-3" /></button></span>)}</div>}
            </Field>
            <div className="flex gap-2 pt-1"><Btn variant="primary" disabled={busy || name.trim() === ''} onClick={save}>{busy ? tx("a.OrgGroupsPanel.saving") : id ? tx("a.OrgGroupsPanel.saveChanges") : tx("a.OrgGroupsPanel.createGroup")}</Btn><Btn onClick={onCancel} disabled={busy}>{tx("a.OrgGroupsPanel.cancel")}</Btn></div>
          </div>
        )}
      </Card>
    </div>
  );
};
