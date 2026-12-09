/**
 * Administration > Users and Roles. Real accounts from the `users` table and the role -> permission matrix from
 * `role_permissions` (seeded from DEFAULT_PERMISSIONS, editable per tenant). WFM_ADMIN always keeps users:read and
 * users:write, and nobody can change their own role or disable their own account — the gateway enforces both.
 */
import { Waiting, LoadFailed } from '../common/loading';
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { api, LicenseUsageReport } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Busy, Card, Empty, Field, Input, Pill, Select } from '../forecasting/ui';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type WUser = { mfa?: boolean; id: string; username: string; userName: string; email: string | null; role: string; status: 'ACTIVE' | 'DISABLED'; employeeId: string | null; createdAt: string; lastLoginAt: string | null; access?: string };
type Access = { restricted: boolean; regions: { id: string; name: string }[]; sites: { id: string; name: string }[]; orgGroups?: { id: string; name: string }[] };
type CustomRole = { code: string; name: string; description: string; baseRole: string; users: number };
type Matrix = { roles: string[]; custom?: CustomRole[]; permissions: string[]; matrix: Record<string, string[]>; defaults: Record<string, string[]> };

const ROLE_LABEL: Record<string, string> = { WFM_ADMIN: 'Admin', WFM_MANAGER: 'Manager', FORECAST_PLANNER: 'Planner', SCHEDULER: 'Scheduler', SUPERVISOR_RTA: 'Supervisor', ANALYST: 'Analyst', AGENT: 'Agent' };
const PERM_LABEL: Record<string, string> = {
  'config:read': 'View configuration', 'config:write': 'Change configuration',
  'data:read': 'View imported data', 'data:import': 'Import interval history', 'data:rollback': 'Roll back an import',
  'forecast:read': 'View forecasts', 'forecast:create': 'Create forecasts', 'forecast:adjust': 'Adjust and apply scenarios',
  'forecast:submit': 'Submit for approval', 'forecast:approve': 'Approve forecasts', 'forecast:publish': 'Publish forecasts', 'forecast:delete': 'Delete forecasts',
  'workforce:read': 'View employees and teams', 'workforce:write': 'Edit employees and teams',
  'schedule:read': 'View schedules', 'schedule:generate': 'Generate a schedule', 'schedule:edit': 'Manually edit a schedule', 'schedule:approve': 'Approve a schedule', 'schedule:publish': 'Publish a schedule',
  'requests:approve': "Decide their own team's time off and swaps", 'intraday:read': 'View intraday and RTA', 'intraday:act': 'Act on intraday recommendations',
  'audit:read': 'View the audit log', 'users:read': 'View users and roles', 'users:write': 'Manage users and role permissions',
  'self:use': 'Use the self-service app',
  'report:read': 'Open ready reports and dashboards', 'report:build': 'Build own reports (Reporting licence)', 'report:share': 'Share saved reports with others',
  'report:schedule': 'Email reports on a timetable', 'report:manage': "Change or delete other people's saved reports", 'report:bi': 'Connect BI tools (Reporting licence)',
  'pay:read': 'See pay rates and money amounts',
  'organization:read': 'View the organisation', 'organization:write': 'Change the organisation', 'workspace:read': 'View workspaces', 'workspace:create': 'Create workspaces',
  'workspace:write': 'Change workspaces', 'workspace:members': 'Manage workspace members',
};
const CATEGORY_LABEL: Record<string, string> = { config: 'Configuration', data: 'Data imports', forecast: 'Forecasting', workforce: 'Workforce', schedule: 'Scheduling', intraday: 'Intraday & RTA', audit: 'Audit', report: 'Reports', pay: 'Pay', organization: 'Organisation', workspace: 'Workspaces', requests: 'Team requests', self: 'Self-service', users: 'Users & roles' };
const MENU_ORDER = ['workforce', 'requests', 'forecast', 'schedule', 'intraday', 'report', 'pay', 'config', 'data', 'audit', 'users', 'organization', 'workspace', 'self'];
const prettify = (perm: string) => PERM_LABEL[perm] ?? perm.replace(':', ': ');

interface UsersAndRolesViewProps { activeSubSection?: string }

export const UsersAndRolesView: React.FC<UsersAndRolesViewProps> = ({ activeSubSection = 'users' }) => {
  const { can, session } = useForecast();
  const canWrite = can('users:write');
  const [tab, setTab] = useState<'USERS' | 'RBAC'>(activeSubSection === 'roles' ? 'RBAC' : 'USERS');
  useEffect(() => setTab(activeSubSection === 'roles' ? 'RBAC' : 'USERS'), [activeSubSection]);
  const [tick, setTick] = useState(0);
  const users = useApi<WUser[]>('/users', [tick]);
  const rbac = useApi<Matrix>('/rbac/matrix', [tick]);
  const licenseReq = useApi<LicenseUsageReport>('/license', [tick]);
  const userCap = licenseReq.data?.capacity?.users;
  const atUserCap = !!userCap && userCap.remaining <= 0;
  const mfaStatus = useApi<{ enabled: boolean; required: boolean; recoveryCodesLeft: number }>('/auth/mfa/status');
  const [mfaAsk, setMfaAsk] = useState<null | 'require' | 'lift'>(null); const [mfaReason, setMfaReason] = useState(''); const [resetReason, setResetReason] = useState('');
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); setNotice(''); try { await fn(); setTick((t) => t + 1); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };

  const orgSites = useApi<{ id: string; name: string; status: string; regionName: string | null }[]>('/config/sites');
  const orgRegions = useApi<{ id: string; name: string }[]>('/config/regions');
  const orgBundles = useApi<{ items: { id: string; name: string; schedulingGroups: number }[] }>('/config/org-groups?limit=200&sort=name&dir=asc');
  const roles = rbac.data?.roles ?? Object.keys(ROLE_LABEL);
  const custom = rbac.data?.custom ?? [];
  const label = (r: string) => custom.find((c) => c.code === r)?.name ?? ROLE_LABEL[r] ?? r;
  const [roleForm, setRoleForm] = useState<null | { code?: string; name: string; description: string; baseRole: string; copyFrom: string }>(null);
  const saveRoleForm = () => roleForm && run(async () => {
    if (roleForm.code) await api(`/rbac/roles/${roleForm.code}`, { method: 'PATCH', body: { name: roleForm.name, description: roleForm.description } });
    else await api('/rbac/roles', { method: 'POST', body: { name: roleForm.name, description: roleForm.description, baseRole: roleForm.baseRole, copyFrom: roleForm.copyFrom || undefined } });
    setNotice(roleForm.code ? `Role "${roleForm.name}" saved.` : `Role "${roleForm.name}" created. Tick what it may do below, then give it to people in the Users Directory.`);
    setRoleForm(null);
  });
  const deleteRole = (c: CustomRole) => { if (window.confirm(`Delete the role "${c.name}"?`)) void run(async () => { await api(`/rbac/roles/${c.code}`, { method: 'DELETE' }); setNotice(`Role "${c.name}" deleted.`); }); };
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ username: '', displayName: '', email: '', role: '', password: '' });
  useEffect(() => { if (roles.length && !form.role) setForm((f) => ({ ...f, role: roles[0] })); }, [roles.join(',')]);

  const createUser = () => run(async () => {
    await api('/users', { method: 'POST', body: { username: form.username, displayName: form.displayName, email: form.email || undefined, role: form.role, password: form.password } });
    setForm({ username: '', displayName: '', email: '', role: roles[0] ?? '', password: '' });
    setShowNew(false); setNotice(tx("a.UsersAndRolesView.userCreated"));
  });

  const [editId, setEditId] = useState<string | null>(null);
  const editing = users.data?.find((u) => u.id === editId) ?? null;
  const [edit, setEdit] = useState({ role: '', status: 'ACTIVE' as WUser['status'], password: '' });
  useEffect(() => { if (editing) setEdit({ role: editing.role, status: editing.status, password: '' }); }, [editing?.id]);
  const isSelf = editing?.id === session.user.id;
  // access: the whole organisation, or only some regions and sites
  const [only, setOnly] = useState(false);
  const [pickRegions, setPickRegions] = useState<string[]>([]);
  const [pickSites, setPickSites] = useState<string[]>([]);
  const [pickOrgs, setPickOrgs] = useState<string[]>([]);
  useEffect(() => {
    if (!editId) return;
    api<Access>(`/users/${editId}/access`).then((a) => { setOnly(a.restricted); setPickRegions(a.regions.map((x) => x.id)); setPickSites(a.sites.map((x) => x.id)); setPickOrgs((a.orgGroups ?? []).map((x) => x.id)); }).catch(() => {});
  }, [editId]);
  const saveAccess = () => editing && run(async () => {
    await api(`/users/${editing.id}/access`, { method: 'PUT', body: only ? { regionIds: pickRegions, siteIds: pickSites, orgGroupIds: pickOrgs } : { regionIds: [], siteIds: [], orgGroupIds: [] } });
    setNotice(only ? tx("a.UsersAndRolesView.accessSavedTheyNowSee") : tx("a.UsersAndRolesView.accessSavedTheySeeThe"));
  });
  const accessChanged = !!editing && (only !== !!editing.access || only);
  const noneChosen = only && pickRegions.length === 0 && pickSites.length === 0 && pickOrgs.length === 0;
  const saveEdit = () => editing && run(async () => {
    const body: any = {};
    if (!isSelf && edit.role !== editing.role) body.role = edit.role;
    if (!isSelf && edit.status !== editing.status) body.status = edit.status;
    if (edit.password) body.password = edit.password;
    if (Object.keys(body).length === 0) { setEditId(null); return; }
    await api(`/users/${editing.id}`, { method: 'PATCH', body });
    setEditId(null); setNotice(tx("a.UsersAndRolesView.userUpdated"));
  });

  // RBAC: work on a local copy, save one role at a time
  const [work, setWork] = useState<Record<string, Set<string>> | null>(null);
  useEffect(() => { if (rbac.data) setWork(Object.fromEntries(rbac.data.roles.map((r) => [r, new Set(rbac.data!.matrix[r] ?? [])]))); }, [rbac.data]);
  const grouped = useMemo(() => {
    const perms = rbac.data?.permissions ?? [];
    const byCat = new Map<string, string[]>();
    for (const p of perms) { const cat = p.split(':')[0]; byCat.set(cat, [...(byCat.get(cat) ?? []), p]); }
    const at = (cat: string) => { const i = MENU_ORDER.indexOf(cat); return i < 0 ? MENU_ORDER.length : i; };
    return [...byCat.entries()].sort(([x], [y]) => at(x) - at(y));        // the same order as the left menu, so a role reads like the screens it opens
  }, [rbac.data?.permissions]);
  const toggle = (role: string, perm: string) => {
    if (!work) return;
    if (role === 'WFM_ADMIN' && (perm === 'users:read' || perm === 'users:write')) return; // admin must keep both
    setWork((w) => { const s = new Set(w![role]); s.has(perm) ? s.delete(perm) : s.add(perm); return { ...w!, [role]: s }; });
  };
  const dirty = (role: string) => !!work && !!rbac.data && JSON.stringify([...work[role]].sort()) !== JSON.stringify([...(rbac.data.matrix[role] ?? [])].sort());
  const saveRole = (role: string) => work && run(async () => { await api(`/rbac/matrix/${role}`, { method: 'PUT', body: { permissions: [...work[role]] } }); setNotice(`${label(role)} permissions saved.`); });
  const resetRole = (role: string) => rbac.data && setWork((w) => ({ ...w!, [role]: new Set(rbac.data!.matrix[role] ?? []) }));

  if (users.loading && !users.data) return <Waiting what="users" shape="table" reload={users.reload} />;
  if (users.error && !users.data) return <LoadFailed what="users" error={users.error} reload={users.reload} />;

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-white p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E5E0] pb-4">
        <div>
          <h1 className="text-[20px] font-semibold text-[#171717]">{tx("a.UsersAndRolesView.usersRoles")}</h1>
          <p className="text-[13px] text-[#6B6B6B] mt-0.5">{tx("a.UsersAndRolesView.whoCanSignInAnd", { name: session.tenant.name })}</p>
        </div>
        <div className="flex rounded border border-[#E5E5E0] bg-white p-0.5 text-[12px]">
          <button onClick={() => setTab('USERS')} className={`px-3 py-1.5 rounded font-medium transition-colors ${tab === 'USERS' ? 'bg-brand text-white' : 'text-[#525252] hover:text-[#171717]'}`}>{tx("a.UsersAndRolesView.users")}{users.data?.length ?? 0})</button>
          <button onClick={() => setTab('RBAC')} className={`px-3 py-1.5 rounded font-medium transition-colors ${tab === 'RBAC' ? 'bg-brand text-white' : 'text-[#525252] hover:text-[#171717]'}`}>{tx("a.UsersAndRolesView.rolePermissions")}</button>
        </div>
      </div>

      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}
      {notice && <Banner kind="ok" onClose={() => setNotice('')}>{notice}</Banner>}

      {tab === 'USERS' ? (
        <div className="space-y-4">
          <Card title={tx("a.UsersAndRolesView.userDirectory")} sub={tx("a.UsersAndRolesView.peopleWhoCanSignIn")}
            actions={canWrite && <>
              {userCap && (
                <span
                  className={`px-2.5 py-1 rounded text-[12px] font-medium border flex items-center gap-1.5 ${
                    atUserCap
                      ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                      : userCap.percentage >= 85
                      ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
                      : 'bg-[#FAFAF8] border-[#E5E5E0] text-[#525252]'
                  }`}
                  title={tx("a.UsersAndRolesView.licenseAllowsActiveUsersSeats", { max: userCap.max, remaining: userCap.remaining })}
                >
                  <span className="font-semibold">{userCap.current} / {userCap.max}</span>{' '}{tx("a.UsersAndRolesView.userAccounts")}{atUserCap ? (
                    <span className="font-bold uppercase text-[10px] tracking-wide text-[#DC2626]">{tx("a.UsersAndRolesView.limitReached")}</span>
                  ) : (
                    <span className="text-[11px] text-[#737373]">{tx("a.UsersAndRolesView.left", { remaining: userCap.remaining })}</span>
                  )}
                </span>
              )}
              <Btn
                variant={atUserCap ? 'secondary' : 'primary'}
                onClick={() => {
                  if (atUserCap) {
                    setError(tx("a.UsersAndRolesView.userLoginCapacityReachedYour", { max: userCap.max, current: userCap.current }));
                    return;
                  }
                  setShowNew((s) => !s);
                }}
                disabled={busy}
              >
                <Plus className="w-3.5 h-3.5" />{tx("a.UsersAndRolesView.newUser")}</Btn>
            </>}>
            <div className="mb-4 p-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[#171717]">{tx("a.UsersAndRolesView.twoStepSignIn")}</div>
                  <div className="text-[12px] text-[#6B6B6B] max-w-2xl">{mfaStatus.data?.required ? tx("a.UsersAndRolesView.requiredEveryoneWhoSignsIn") : tx("a.UsersAndRolesView.optionalEachPersonCanTurn")}</div>
                </div>
                <Btn onClick={() => { setMfaAsk(mfaStatus.data?.required ? 'lift' : 'require'); setMfaReason(''); }} disabled={busy || !mfaStatus.data}>{mfaStatus.data?.required ? tx("a.UsersAndRolesView.stopRequiringIt") : tx("a.UsersAndRolesView.requireItForEveryone")}</Btn>
              </div>
              {mfaAsk && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-80"><Field label={tx("a.UsersAndRolesView.whyRecordedInTheAudit")}><Input value={mfaReason} onChange={(e) => setMfaReason(e.target.value)} maxLength={300} /></Field></div>
                  <Btn variant="primary" disabled={busy || mfaReason.trim().length < 3} onClick={() => run(async () => { await api('/auth/mfa/require', { method: 'PUT', body: { required: mfaAsk === 'require', reason: mfaReason.trim() } }); setNotice(mfaAsk === 'require' ? tx("a.UsersAndRolesView.twoStepSignInIs") : tx("a.UsersAndRolesView.twoStepSignInIs2")); setMfaAsk(null); mfaStatus.reload(); })}>{mfaAsk === 'require' ? tx("a.UsersAndRolesView.requireIt") : tx("a.UsersAndRolesView.stopRequiringIt")}</Btn>
                  <Btn onClick={() => setMfaAsk(null)}>{tx("a.UsersAndRolesView.cancel")}</Btn>
                </div>
              )}
            </div>
            {showNew && (
              <div className="mb-4 p-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
                <Field label={tx("a.UsersAndRolesView.username")}><Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="j.doe" /></Field>
                <Field label={tx("a.UsersAndRolesView.fullName")}><Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder={tx("a.UsersAndRolesView.janeDoe")} /></Field>
                <Field label={tx("a.UsersAndRolesView.email")}><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="optional" /></Field>
                <Field label={tx("a.UsersAndRolesView.role")}><Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{label(r)}</option>)}</Select></Field>
                <Field label={tx("a.UsersAndRolesView.temporaryPassword")} hint={tx("a.UsersAndRolesView.8CharactersTheyMustChoose")}><Input type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
                <div className="md:col-span-5 flex gap-2"><Btn variant="primary" onClick={createUser} disabled={busy || !form.username || !form.displayName || form.password.length < 8}>{tx("a.UsersAndRolesView.create")}</Btn><Btn onClick={() => setShowNew(false)}>{tx("a.UsersAndRolesView.cancel")}</Btn></div>
              </div>
            )}
            {!users.data?.length ? <Empty title={tx("a.UsersAndRolesView.noUsersYet")} /> : (
              <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
                <table className="w-full text-start text-[13px]">
                  <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
                    <tr><th className="p-3">{tx("a.UsersAndRolesView.user")}</th><th className="p-3">{tx("a.UsersAndRolesView.role")}</th><th className="p-3">{tx("a.UsersAndRolesView.access")}</th><th className="p-3">{tx("a.UsersAndRolesView.twoStep")}</th><th className="p-3">{tx("a.UsersAndRolesView.status")}</th><th className="p-3">{tx("a.UsersAndRolesView.lastActive")}</th><th className="p-3"></th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0]">
                    {users.data.map((u) => (
                      <React.Fragment key={u.id}>
                        <tr className="hover:bg-[#FAFAF8]">
                          <td className="p-3"><div className="font-semibold text-[#171717]">{u.userName}{u.id === session.user.id && <span className="text-[11px] text-[#6B6B6B] font-normal">{' '}{tx("a.UsersAndRolesView.you")}</span>}</div><div className="text-[11px] text-[#6B6B6B]">{u.username}{u.email ? ` · ${u.email}` : ''}</div></td>
                          <td className="p-3 text-[12px] font-medium">{label(u.role)}</td>
                          <td className="p-3 text-[12px]">{u.access ? <span title={tx("a.UsersAndRolesView.limitedToTheseSitesAnd")}>{u.access}</span> : <span className="text-[#6B6B6B]">{tx("a.UsersAndRolesView.wholeOrganisation")}</span>}</td>
                          <td className="p-3 text-[12px]">{u.mfa ? <span className="text-[#2A7553] font-semibold">{tx("a.UsersAndRolesView.on")}</span> : <span className="text-[#6B6B6B]">{tx("a.UsersAndRolesView.off")}</span>}</td>
                          <td className="p-3"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${u.status === 'ACTIVE' ? 'bg-[#EAF5EF] text-[#2A7553]' : 'bg-[#FCEBEC] text-[#BC3F3F]'}`}>{u.status}</span></td>
                          <td className="p-3 text-[12px] text-[#6B6B6B]">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString(loc()) : tx("a.UsersAndRolesView.neverSignedIn")}</td>
                          <td className="p-3 text-end">{canWrite && <Btn onClick={() => setEditId(editId === u.id ? null : u.id)}>{editId === u.id ? tx("a.UsersAndRolesView.close") : tx("a.UsersAndRolesView.edit")}</Btn>}</td>
                        </tr>
                        {editId === u.id && editing && (
                          <tr><td colSpan={6} className="p-3 bg-[#FAFAF8] space-y-4">
                            {isSelf && <div className="text-[12px] text-[#6B6B6B] mb-2">{tx("a.UsersAndRolesView.youCannotChangeYourOwn")}</div>}
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                              <Field label={tx("a.UsersAndRolesView.role")}><Select value={edit.role} disabled={isSelf} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{label(r)}</option>)}</Select></Field>
                              <Field label={tx("a.UsersAndRolesView.status")}><Select value={edit.status} disabled={isSelf} onChange={(e) => setEdit({ ...edit, status: e.target.value as WUser['status'] })}><option value="ACTIVE">{tx("a.UsersAndRolesView.active")}</option><option value="DISABLED">{tx("a.UsersAndRolesView.disabled")}</option></Select></Field>
                              <Field label={tx("a.UsersAndRolesView.resetPassword")} hint={tx("a.UsersAndRolesView.leaveBlankToKeepIt")}><Input type="text" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
                              <Btn variant="primary" onClick={saveEdit} disabled={busy || (!!edit.password && edit.password.length < 8)}>{tx("a.UsersAndRolesView.save")}</Btn>
                            </div>
                            {editing.mfa && !isSelf && (
                              <div className="border-t border-[#E5E5E0] pt-3 space-y-2" role="group" aria-label={tx("a.UsersAndRolesView.twoStepSignIn")}>
                                <div className="text-[13px] font-semibold text-[#171717]">{tx("a.UsersAndRolesView.twoStepSignIn")}</div>
                                <p className="text-[12px] text-[#6B6B6B] max-w-3xl">{tx("a.UsersAndRolesView.itIsOnForThis")}</p>
                                <div className="flex flex-wrap items-end gap-2">
                                  <div className="w-80"><Field label={tx("a.UsersAndRolesView.whyRecordedInTheAudit")}><Input value={resetReason} onChange={(e) => setResetReason(e.target.value)} maxLength={300} /></Field></div>
                                  <Btn disabled={busy || resetReason.trim().length < 3} onClick={() => run(async () => { await api(`/users/${editing.id}/mfa/reset`, { method: 'POST', body: { reason: resetReason.trim() } }); setNotice(tx("a.UsersAndRolesView.twoStepSignInWas")); setResetReason(''); })}>{tx("a.UsersAndRolesView.clearTheirTwoStepSign")}</Btn>
                                </div>
                              </div>
                            )}
                            <div className="border-t border-[#E5E5E0] pt-3 space-y-2" role="group" aria-label={tx("a.UsersAndRolesView.access")}>
                              <div className="text-[13px] font-semibold text-[#171717]">{tx("a.UsersAndRolesView.access")}</div>
                              <p className="text-[12px] text-[#6B6B6B] max-w-3xl">{tx("a.UsersAndRolesView.limitThisPersonToSome")}</p>
                              {isSelf ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.UsersAndRolesView.youCannotChangeYourOwn2")}</p> : (
                                <>
                                  <label className="flex items-center gap-2 text-[13px]"><input type="radio" name="acc" checked={!only} onChange={() => setOnly(false)} />{tx("a.UsersAndRolesView.theWholeOrganisation")}</label>
                                  <label className="flex items-center gap-2 text-[13px]"><input type="radio" name="acc" checked={only} onChange={() => setOnly(true)} />{tx("a.UsersAndRolesView.onlyTheseRegionsSitesAnd")}</label>
                                  {only && (
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-4xl ps-6">
                                      <div>
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B] mb-1">{tx("a.UsersAndRolesView.regionsEverySiteInThem")}</div>
                                        {(orgRegions.data ?? []).length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.UsersAndRolesView.noRegionsYet")}</p> : (orgRegions.data ?? []).map((r) => (
                                          <label key={r.id} className="flex items-center gap-2 text-[13px] py-0.5"><input type="checkbox" checked={pickRegions.includes(r.id)} onChange={(e) => setPickRegions(e.target.checked ? [...pickRegions, r.id] : pickRegions.filter((x) => x !== r.id))} />{r.name}</label>
                                        ))}
                                      </div>
                                      <div>
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B] mb-1">{tx("a.UsersAndRolesView.individualSites")}</div>
                                        {(orgSites.data ?? []).length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.UsersAndRolesView.noSitesYet")}</p> : (orgSites.data ?? []).map((st) => (
                                          <label key={st.id} className="flex items-center gap-2 text-[13px] py-0.5"><input type="checkbox" checked={pickSites.includes(st.id)} onChange={(e) => setPickSites(e.target.checked ? [...pickSites, st.id] : pickSites.filter((x) => x !== st.id))} />{st.name}{st.regionName ? <span className="text-[11px] text-[#6B6B6B]">{st.regionName}</span> : null}{st.status === 'CLOSED' ? <span className="text-[11px] text-[#6B6B6B]">closed</span> : null}</label>
                                        ))}
                                      </div>
                                      <div>
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B] mb-1">{tx("a.UsersAndRolesView.organizationalGroups")}</div>
                                        {(orgBundles.data?.items ?? []).length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.UsersAndRolesView.noOrganizationalGroupsYetCreate")}</p> : (orgBundles.data?.items ?? []).map((o) => (
                                          <label key={o.id} className="flex items-center gap-2 text-[13px] py-0.5"><input type="checkbox" checked={pickOrgs.includes(o.id)} onChange={(e) => setPickOrgs(e.target.checked ? [...pickOrgs, o.id] : pickOrgs.filter((x) => x !== o.id))} />{o.name}<span className="text-[11px] text-[#6B6B6B]">{o.schedulingGroups} {o.schedulingGroups === 1 ? 'group' : 'groups'}</span></label>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  {noneChosen && <p className="text-[12px] text-[#8F6200] ps-6">{tx("a.UsersAndRolesView.chooseAtLeastOneRegion")}</p>}
                                  <Btn variant="primary" onClick={saveAccess} disabled={busy || noneChosen || !accessChanged}>{tx("a.UsersAndRolesView.saveAccess")}</Btn>
                                </>
                              )}
                            </div>
                          </td></tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card title={tx("a.UsersAndRolesView.rolePermissions")} sub={tx("a.UsersAndRolesView.whatEachRoleCanDo")}>
          {canWrite && (
            <div className="mb-4 space-y-3" data-testid="custom-roles">
              <div className="flex flex-wrap items-center gap-2">
                <Btn variant="primary" onClick={() => setRoleForm({ name: '', description: '', baseRole: 'ANALYST', copyFrom: '' })}>New role</Btn>
                {custom.map((c) => (
                  <span key={c.code} className="inline-flex items-center gap-2 rounded border border-[#E5E5E0] px-2 py-1 text-[12px]" title={c.description || undefined}>
                    <b>{c.name}</b><span className="text-[#6B6B6B]">based on {ROLE_LABEL[c.baseRole] ?? c.baseRole} · {c.users} {c.users === 1 ? 'person' : 'people'}</span>
                    <button className="underline" onClick={() => setRoleForm({ code: c.code, name: c.name, description: c.description, baseRole: c.baseRole, copyFrom: '' })}>rename</button>
                    <button className="underline text-[#BC3F3F]" onClick={() => deleteRole(c)}>delete</button>
                  </span>
                ))}
              </div>
              {roleForm && (
                <div className="flex flex-wrap items-end gap-3 rounded border border-[#E5E5E0] bg-[#FAFAF8] p-3">
                  <div className="w-52"><Field label="Role name"><Input value={roleForm.name} maxLength={60} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} placeholder="Team Leader" /></Field></div>
                  <div className="w-72"><Field label="Description (optional)"><Input value={roleForm.description} maxLength={300} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} /></Field></div>
                  {!roleForm.code && <>
                    <div className="w-44"><Field label="Based on" hint="Decides built-in behaviour; the ticks decide access"><Select value={roleForm.baseRole} onChange={(e) => setRoleForm({ ...roleForm, baseRole: e.target.value })}>{Object.keys(ROLE_LABEL).filter((r) => r !== 'WFM_ADMIN').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field></div>
                    <div className="w-44"><Field label="Start with the ticks of"><Select value={roleForm.copyFrom} onChange={(e) => setRoleForm({ ...roleForm, copyFrom: e.target.value })}><option value="">The base role</option>{roles.map((r) => <option key={r} value={r}>{label(r)}</option>)}</Select></Field></div>
                  </>}
                  <Btn variant="primary" disabled={busy || roleForm.name.trim().length < 2} onClick={() => void saveRoleForm()}>{roleForm.code ? 'Save' : 'Create role'}</Btn>
                  <Btn onClick={() => setRoleForm(null)}>Cancel</Btn>
                </div>
              )}
            </div>
          )}
          {rbac.loading && !rbac.data ? <Waiting what="permissions" shape="table" reload={rbac.reload} /> : !work ? null : (
            <div className="overflow-x-auto border border-[#E5E5E0] rounded-lg">
              <table className="w-full text-start text-[12px]">
                <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
                  <tr><th className="p-3 w-64">{tx("a.UsersAndRolesView.permission")}</th>{roles.map((r) => <th key={r} className="p-3 text-center">{label(r)}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E0]">
                  {grouped.map(([cat, perms]) => (
                    <React.Fragment key={cat}>
                      <tr><td colSpan={roles.length + 1} className="px-3 pt-3 pb-1 text-[11px] font-semibold text-[#525252] bg-white">{CATEGORY_LABEL[cat] ?? cat}</td></tr>
                      {perms.map((perm) => (
                        <tr key={perm} className="hover:bg-[#FAFAF8]">
                          <td className="p-3">{prettify(perm)}</td>
                          {roles.map((r) => {
                            const locked = r === 'WFM_ADMIN' && (perm === 'users:read' || perm === 'users:write');
                            const on = work[r]?.has(perm) ?? false;
                            return (
                              <td key={r} className="p-2 text-center">
                                <button disabled={!canWrite || locked} onClick={() => toggle(r, perm)} title={locked ? tx("a.UsersAndRolesView.adminMustKeepThis") : undefined}
                                  className={`inline-flex items-center justify-center w-6 h-6 rounded border ${on ? 'bg-brand border-brand text-white' : 'bg-white border-[#E5E5E0] text-transparent'} ${!canWrite || locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                                  {on ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {canWrite && work && (
            <div className="flex flex-wrap gap-2 mt-4">
              {roles.filter((r) => dirty(r)).map((r) => (
                <Pill key={r} tone="warn">
                  {label(r)} changed{' '}
                  <button className="underline ms-1" onClick={() => saveRole(r)} disabled={busy}>save</button>{' · '}
                  <button className="underline" onClick={() => resetRole(r)} disabled={busy}>undo</button>
                </Pill>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
};
