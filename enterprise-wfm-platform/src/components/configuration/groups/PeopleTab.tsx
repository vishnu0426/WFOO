/** A group's people as a table with search, a team filter and paging, so a group of hundreds stays usable. */
import { LoadState, TableSkeleton } from '../../common/loading';
import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Search, Trash2 } from 'lucide-react';
import { api, Employee, GroupDto, Team } from '../../../services/api';
import { Banner, Btn, Empty, Field, Input, Pill, Select, Table } from '../../forecasting/ui';
import { useApi } from '../../forecasting/hooks';
import { Confirm, MemberPage, useDebounced } from './shared';

import { t as tx } from '../../../i18n';
import { loc } from '../../../i18n/locale';
const TYPE_LABEL: Record<string, string> = { FULL_TIME: 'Full time', PART_TIME: 'Part time', CONTRACTOR: 'Contractor', TEMPORARY: 'Temporary' };

export const PeopleTab: React.FC<{ group: GroupDto; teams: Team[]; canWrite: boolean; onChange: () => void }> = ({ group, teams, canWrite, onChange }) => {
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [teamId, setTeamId] = useState('');
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const search = useDebounced(q.trim());
  useEffect(() => { setOffset(0); }, [search, teamId, limit]);
  const page = useApi<MemberPage>(`/config/groups/${group.id}/members?q=${encodeURIComponent(search)}&teamId=${teamId}&limit=${limit}&offset=${offset}`, [tick]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [removing, setRemoving] = useState<MemberPage['items'][number] | null>(null);
  const [query, setQuery] = useState('');
  const found = useApi<Employee[]>(adding && query.trim().length >= 2 ? `/workforce/employees?q=${encodeURIComponent(query.trim())}&status=ACTIVE` : null, [query]);
  const memberIds = new Set((page.data?.items ?? []).map((m) => m.id));
  const refresh = () => { setTick((t) => t + 1); onChange(); };
  const data = page.data;
  const total = data?.total ?? 0;
  const from = total === 0 ? 0 : offset + 1, to = Math.min(offset + limit, total);

  const run = async (label: string, fn: () => Promise<void>) => { setError(''); setBusy(label); try { await fn(); refresh(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  const addEmployee = (e: Employee) => run('add', async () => { await api(`/config/groups/${group.id}/members`, { method: 'POST', body: { employeeIds: [e.id] } }); setQuery(''); });
  const moveTeam = (id: string, team: string) => run('move', async () => { await api(`/workforce/employees/${id}`, { method: 'PUT', body: { teamId: team || null, reason: 'Moved to another team from the group People tab' } }); });
  const removeMember = async (reason: string) => {
    if (!removing) return;
    setBusy('remove'); setError('');
    try {
      const e = await api<Employee>(`/workforce/employees/${removing.id}`);
      await api(`/workforce/employees/${removing.id}`, { method: 'PUT', body: { eligibleGroupIds: e.eligibleGroupIds.filter((id) => id !== group.id), reason } });
      setRemoving(null); refresh();
    } catch (err: any) { setError(err.message); setRemoving(null); } finally { setBusy(''); }
  };
  const linkTeam = async (id: string) => {
    if (!id) return;
    setError(''); setBusy('link');
    try {
      const r = await api<{ added: number; alreadyIn: number }>(`/config/groups/${group.id}/members`, { method: 'POST', body: { teamIds: [id] } });
      setNote(`${r.added} ${r.added === 1 ? 'person' : 'people'} added${r.alreadyIn ? `, ${r.alreadyIn} already in this group` : ''}.`);
      setLinking(false); refresh();
    } catch (err: any) { setError(err.message); } finally { setBusy(''); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-[#6B6B6B]" />
          <Input aria-label={tx("a.PeopleTab.searchPeople")} className="!ps-8" placeholder={tx("a.PeopleTab.searchByNameOrNumber")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label={tx("a.PeopleTab.team")} className="!w-auto" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
          <option value="">{tx("a.PeopleTab.allTeams")}{data ? ` (${data.teams.reduce((n, t) => n + t.count, 0)})` : ''}</option>
          {(data?.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.count})</option>)}
        </Select>
        {canWrite && !adding && !linking && <div className="flex gap-2 ms-auto">
          <Btn onClick={() => setAdding(true)}><Plus className="w-3.5 h-3.5" />{tx("a.PeopleTab.addEmployee")}</Btn>
          <Btn onClick={() => setLinking(true)}><Plus className="w-3.5 h-3.5" />{tx("a.PeopleTab.linkATeam")}</Btn>
        </div>}
      </div>

      {canWrite && adding && (
        <div className="border border-[#E5E5E0] rounded-lg p-3 bg-[#FAFAF8] space-y-2">
          <Field label={tx("a.PeopleTab.addAnEmployee")}><Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("a.PeopleTab.searchByNameOrNumber2")} /></Field>
          {query.trim().length >= 2 && (
            <div className="border border-[#E5E5E0] rounded-md bg-white divide-y divide-[#E5E5E0] max-h-48 overflow-auto">
              {(found.data ?? []).filter((e) => !e.eligibleGroupIds.includes(group.id)).length === 0
                ? <div className="p-2 text-[12px] text-[#6B6B6B]">{found.loading ? tx("a.PeopleTab.searching") : (found.data ?? []).length > 0 ? tx("a.PeopleTab.everyoneMatchingThatIsAlready") : tx("a.PeopleTab.noMatch")}</div>
                : (found.data ?? []).filter((e) => !e.eligibleGroupIds.includes(group.id)).map((e) => (
                  <button key={e.id} disabled={!!busy} className="w-full text-start p-2 text-[12px] hover:bg-[#F5F5F0] disabled:opacity-50" onClick={() => addEmployee(e)}>{e.name} <span className="text-[#6B6B6B]">{e.employeeNumber} · {e.teamName ?? tx("a.PeopleTab.noTeam")}</span></button>
                ))}
            </div>
          )}
          <Btn onClick={() => { setAdding(false); setQuery(''); }}>{tx("a.PeopleTab.done")}</Btn>
        </div>
      )}
      {canWrite && linking && (
        <div className="border border-[#E5E5E0] rounded-lg p-3 bg-[#FAFAF8] flex flex-wrap gap-2 items-start">
          <div className="flex-1 min-w-[220px] max-w-sm"><Field label={tx("a.PeopleTab.linkEveryActiveMemberOf")} hint={tx("a.PeopleTab.theyKeepTheirOwnPrimary")}><Select defaultValue="" disabled={!!busy} onChange={(e) => linkTeam(e.target.value)}><option value="" disabled>{tx("a.PeopleTab.chooseATeam")}</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field></div>
          <div className="pt-[22px]"><Btn disabled={busy === 'link'} onClick={() => setLinking(false)}>{tx("a.PeopleTab.cancel")}</Btn></div>
        </div>
      )}
      {note && <Banner kind="ok" onClose={() => setNote('')}>{note}</Banner>}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}

      <LoadState state={page} what="the people in this group" skeleton={<TableSkeleton rows={8} cols={5} />} isEmpty={(d) => d.total === 0} empty={(
        <Empty title={search || teamId ? tx("a.PeopleTab.nobodyMatches") : tx("a.PeopleTab.noOneIsLinkedTo")}>{search || teamId ? tx("a.PeopleTab.clearTheSearchOrThe") : canWrite ? tx("a.PeopleTab.useAddEmployeeOrLink") : ''}</Empty>
      )}>
        {(d) => (
        <Table head={['Name', 'Number', 'Team', 'Type', '']} right={[4]}>
          {d.items.map((m) => (
            <tr key={m.id}>
              <td className="p-2.5 font-medium">{m.name}{m.primary && <span className="ms-2"><Pill tone="info" title={tx("a.PeopleTab.thisIsTheirMainGroup")}>{tx("a.PeopleTab.primary")}</Pill></span>}</td>
              <td className="p-2.5 font-mono text-[12px] text-[#525252]">{m.employeeNumber}</td>
              <td className="p-2.5">{canWrite
                ? <Select aria-label={tx("a.PeopleTab.teamFor", { name: m.name })} className="!w-auto" value={m.teamId ?? ''} disabled={!!busy} onChange={(e) => moveTeam(m.id, e.target.value)}><option value="">{tx("a.PeopleTab.noTeam2")}</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                : <span className="text-[#525252]">{m.teamName ?? tx("a.PeopleTab.noTeam2")}</span>}</td>
              <td className="p-2.5 text-[#525252]">{TYPE_LABEL[m.employmentType] ?? m.employmentType}</td>
              <td className="p-2.5 text-end">{canWrite && <button aria-label={tx("a.PeopleTab.remove", { name: m.name })} title={m.primary ? tx("a.PeopleTab.theirPrimaryGroupChangeIt") : tx("a.PeopleTab.removeFromThisGroup")} disabled={m.primary} className="text-[#6B6B6B] hover:text-[#BC3F3F] disabled:opacity-30 disabled:hover:text-[#6B6B6B]" onClick={() => setRemoving(m)}><Trash2 className="w-4 h-4" /></button>}</td>
            </tr>
          ))}
        </Table>
        )}
      </LoadState>

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#6B6B6B]">
          <span>{tx("a.PeopleTab.showingOf", { from, to })}{' '}{total.toLocaleString(loc())}</span>
          <div className="flex items-center gap-2">
            <Select aria-label={tx("a.PeopleTab.rowsPerPage")} className="!w-auto" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[25, 50, 100].map((n) => <option key={n} value={n}>{tx("a.PeopleTab.perPage", { n })}</option>)}</Select>
            <Btn aria-label={tx("a.PeopleTab.previousPage")} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}><ChevronLeft className="w-3.5 h-3.5" /></Btn>
            <Btn aria-label={tx("a.PeopleTab.nextPage")} disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}><ChevronRight className="w-3.5 h-3.5" /></Btn>
          </div>
        </div>
      )}

      {removing && (
        <Confirm title={tx("a.PeopleTab.remove2", { name: removing.name })} confirmLabel={tx("a.PeopleTab.removeFromGroup")} danger reason busy={busy === 'remove'} onConfirm={removeMember} onCancel={() => setRemoving(null)}>
          <p>{tx("a.PeopleTab.staysAnEmployeeAndKeeps", { name: removing.name, name2: group.name })}</p>
        </Confirm>
      )}
    </div>
  );
};
