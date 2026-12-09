/**
 * Platform Super Administrator Portal.
 * Accessible exclusively at /platform.
 * Uses dedicated platform token authentication (PLATFORM_JWT_SECRET, audience 'platform').
 * Isolated from tenant sessions and tenant RLS.
 * Visual theme matches the Enterprise WFM white theme (#FAFAF8, #FFFFFF, #E5E5E0, #171717, #2F7D5A).
 * Features Interactive Hierarchical Tree View (Platform to Organisations to Workspaces & Admins).
 */
import { ZoneSelect } from './ZoneSelect';
import { PasswordInput } from './PasswordInput';
import React, { useEffect, useState } from 'react';
import { NewOrganisationForm } from './NewOrganisationForm';
import { InviteDialog, type Invite, type InviteTarget } from './InviteDialog';
import { AccountPage } from './AccountPage';
import { SettingsPage } from './SettingsPage';
import { ReleaseNotesPage } from './ReleaseNotesPage';
import { EmailLogPage } from './EmailLogPage';
import { MODULE_LABELS, type CountryTemplate, type Plan } from './PlansSettings';
import { RefreshCw, ChevronDown, ChevronRight, X, Eye, EyeOff } from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend
} from 'recharts';

import { t as tx, tx as txOr } from './i18n';
import { loc } from './i18n/locale';
import { BrandLogo } from './BrandLogo';
interface PlatformAdmin {
  id: string;
  email: string;
  status: string;
  displayName?: string;
  mfaEnabled?: boolean;
  mfaSetupRequired?: boolean;
}

interface TenantTelemetry {
  id: string;
  name: string;
  code: string;
  displayName: string;
  legalName: string;
  timezone: string;
  currency: string;
  createdAt: string;
  workspaceCount: number;
  userCount: number;
  activeUserCount: number;
  employeeCount: number;
  scheduleCount: number;
  publishedScheduleCount: number;
  forecastCount: number;
  intervalCount: number;
  shiftTemplateCount: number;
  connectorCount: number;
  auditCount: number;
  lastActiveAt: string;
  activityScore: number;
  statusTier: 'HIGH_ACTIVITY' | 'MODERATE' | 'IDLE';
}

interface StorageDistributionItem {
  name: string;
  records: number;
  category: string;
}

interface RecentAuditItem {
  id: string;
  at: string;
  tenantId: string;
  tenantName: string;
  tenantCode: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityName?: string;
  diffSummary?: string;
  source: string;
}

interface PlatformAnalyticsData {
  platform: {
    totalOrgs: number;
    totalWorkspaces: number;
    totalUsers: number;
    totalActiveUsers: number;
    totalEmployees: number;
    totalSchedules: number;
    totalPublishedSchedules: number;
    totalShifts: number;
    totalForecasts: number;
    totalIntervals: number;
    totalConnectors: number;
    totalAuditLogs: number;
  };
  tenants: TenantTelemetry[];
  storageDistribution: StorageDistributionItem[];
  recentAudit: RecentAuditItem[];
}

interface PlatformAuditItem {
  id: string;
  at: string;
  adminId?: string;
  adminEmail: string;
  action: string;
  targetTenantId?: string;
  targetTenantName?: string;
  targetTenantCode?: string;
  targetEntityType: string;
  targetEntityId?: string;
  targetEntityName?: string;
  ipAddress?: string;
  userAgent?: string;
  details?: Record<string, any>;
  status: 'SUCCESS' | 'FAILURE' | 'WARNING';
}

interface PlatformAuditStats {
  totalEvents: number;
  sessionEvents: number;
  provisioningEvents: number;
  credentialResets: number;
  securityAlerts: number;
}

interface PlatformAuditResponse {
  total: number;
  limit: number;
  offset: number;
  items: PlatformAuditItem[];
  stats: PlatformAuditStats;
}

interface EmergencyResetLedgerItem {
  id: string;
  tenantId?: string;
  tenant_id?: string;
  userId?: string;
  user_id?: string;
  createdByAdminEmail?: string;
  created_by_admin_email?: string;
  tempPasswordHint?: string;
  temp_password_hint?: string;
  expiresAt?: string;
  expires_at?: string;
  usedAt?: string;
  used_at?: string;
  createdAt?: string;
  created_at?: string;
  username?: string;
  target_username?: string;
  targetUsername?: string;
  displayName?: string;
  display_name?: string;
  email?: string;
  role?: string;
  tenantName?: string;
  tenant_name?: string;
  tenantCode?: string;
  tenant_code?: string;
  tokenStatus?: 'ACTIVE' | 'USED' | 'EXPIRED';
  token_status?: 'ACTIVE' | 'USED' | 'EXPIRED';
}

interface EmergencyResetResult {
  email: { sent: boolean; error?: string } | null;
  success: boolean;
  user: {
    id: string;
    username: string;
    displayName: string;
    email?: string;
    role: string;
    tenantName: string;
    tenantCode: string;
  };
  method: 'TEMPORARY_PASSWORD' | 'RESET_LINK' | 'BOTH';
  temporaryPassword?: string | null;
  resetToken: string;
  resetUrl: string;
  expiresAt: string;
  mustChangePassword: boolean;
}

interface PlatformOrg {
  id: string;
  name: string;
  code: string;
  legal_name?: string;
  legalName?: string;
  display_name?: string;
  displayName?: string;
  contact_name?: string;
  contactName?: string;
  contact_email?: string;
  contactEmail?: string;
  timezone: string;
  currency: string;
  locale?: string;
  workspace_count?: number;
  workspaceCount?: number;
  user_count?: number;
  userCount?: number;
  created_at?: string;
  createdAt?: string;
}

interface OrgWorkspace {
  id: string;
  name: string;
  code: string;
  slug: string;
  description?: string;
  timezone: string;
  currency: string;
  status: string;
  is_default?: boolean;
  isDefault?: boolean;
  member_count?: number;
  memberCount?: number;
  created_at?: string;
  createdAt?: string;
}

interface TreeWorkspace {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  slug: string;
  description?: string;
  timezone: string;
  currency: string;
  status: string;
  isDefault: boolean;
  memberCount: number;
  createdAt?: string;
}

interface TreeAdmin {
  id: string;
  tenantId: string;
  username: string;
  displayName?: string;
  email?: string;
  role: string;
  status: string;
  createdAt?: string;
}

interface TreeOrg {
  id: string;
  name: string;
  code: string;
  displayName: string;
  display_name?: string;
  legalName: string;
  legal_name?: string;
  contactName?: string;
  contact_name?: string;
  contactEmail?: string;
  contact_email?: string;
  timezone: string;
  currency: string;
  locale?: string;
  createdAt?: string;
  created_at?: string;
  workspaceCount: number;
  adminCount: number;
  workspaces: TreeWorkspace[];
  admins: TreeAdmin[];
}

interface TreeData {
  platform: {
    name: string;
    version: string;
    totalOrgs: number;
    totalWorkspaces: number;
    totalAdmins: number;
  };
  tree: TreeOrg[];
}

const PLATFORM_TOKEN_KEY = 'wfm_platform_token';
const BASE = '/api/v1/platform';


const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'SGD', 'JPY', 'AED', 'SAR', 'PHP'];

async function platformApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(PLATFORM_TOKEN_KEY);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || (typeof data.error === 'string' ? data.error : null) || data.message || `Request failed with status ${res.status}`;
    const e: any = new Error(txOr(msg));
    e.code = data.error?.code;
    throw e;
  }
  return data as T;
}

const timeAgo = (iso?: string | null) => {
  if (!iso) return 'Never';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white border border-[#E5E5E0] shadow-md rounded p-2.5 text-xs">
        <div className="font-semibold text-[#171717] mb-1">{label}</div>
        <div className="space-y-0.5">
          {payload.map((entry: any, index: number) => (
            <div key={`item-${index}`} className="flex items-center gap-3 justify-between">
              <span className="flex items-center gap-1.5 text-[#737373]">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
                <span>{entry.name}:</span>
              </span>
              <span className="font-mono font-semibold text-[#171717]">{entry.value}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
};

const TONE: Record<string, string> = {
  good: 'bg-[#EAF5EF] text-[#2A7553] border-[#2F7D5A]/20',
  warn: 'bg-[#FFF5DD] text-[#8F6200] border-[#B7791F]/20',
  bad: 'bg-[#FCEBEC] text-[#BC3F3F] border-[#C84A4A]/20',
  neutral: 'bg-[#FAFAF8] text-[#525252] border-[#E5E5E0]',
};
const StatusPill: React.FC<{ tone: keyof typeof TONE; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${TONE[tone]}`}>{children}</span>
);

const MODULE_CODES = ['FORECASTING', 'SCHEDULING', 'INTRADAY', 'ADHERENCE', 'TIME_OFF', 'SHIFT_BIDDING', 'EMPLOYEE_SELF_SERVICE', 'REPORTING', 'AI_COPILOT'];

const TENANT_APP_URL = (import.meta as any).env?.VITE_TENANT_APP_URL || `${window.location.protocol}//${window.location.hostname}:3000`;

type PortalTab = 'DASHBOARD' | 'SETTINGS' | 'ACCOUNT' | 'NEW_ORG' | 'TREE' | 'DIRECTORY' | 'ANALYTICS' | 'SECURITY' | 'LICENSING' | 'RELEASES' | 'EMAIL_LOG';

// One address per section, so refresh, back/forward and bookmarks all work
const TAB_PATHS: Record<PortalTab, string> = {
  DASHBOARD: '/dashboard',
  DIRECTORY: '/organisations',
  NEW_ORG: '/organisations/new',
  ACCOUNT: '/account',
  SETTINGS: '/settings',
  RELEASES: '/release-notes',
  EMAIL_LOG: '/email-log',
  TREE: '/hierarchy',
  LICENSING: '/licensing',
  ANALYTICS: '/usage-analytics',
  SECURITY: '/audit-security',
};
const TAB_TITLES: Record<PortalTab, string> = {
  DASHBOARD: 'Dashboard',
  DIRECTORY: 'Organisations',
  NEW_ORG: 'New organisation',
  ACCOUNT: 'Account',
  SETTINGS: 'Settings',
  RELEASES: 'Release notes',
  EMAIL_LOG: 'Email log',
  TREE: 'Hierarchy',
  LICENSING: 'Licensing',
  ANALYTICS: 'Usage analytics',
  SECURITY: 'Audit and security',
};
const tabFromPath = (path: string): PortalTab =>
  ((Object.keys(TAB_PATHS) as PortalTab[]).find((t) => TAB_PATHS[t] === path.replace(/\/+$/, '')) || 'DASHBOARD');

export const PlatformAdminPortal: React.FC = () => {
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // View tab: Tree vs Directory vs Analytics vs Security vs Licensing
  const [tab, setTab] = useState<PortalTab>(() => tabFromPath(window.location.pathname));
  const [analyticsData, setAnalyticsData] = useState<PlatformAnalyticsData | null>(null);
  const [analyticsFilter, setAnalyticsFilter] = useState<'ALL' | 'HIGH_ACTIVITY' | 'MODERATE' | 'IDLE'>('ALL');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [health, setHealth] = useState<Record<string, any> | null>(null);

  // Licensing Subsystem & Quota Governance
  const [licenses, setLicenses] = useState<any[]>([]);
  const [capacityRequests, setCapacityRequests] = useState<any[]>([]);
  const [releaseDrafts, setReleaseDrafts] = useState<string[]>([]);
  const [selectedLicenseForEdit, setSelectedLicenseForEdit] = useState<any | null>(null);
  const [editLicenseForm, setEditLicenseForm] = useState<any>({
    planTier: 'ENTERPRISE',
    status: 'ACTIVE',
    maxEmployees: 500,
    maxUsers: 100,
    maxSites: 10,
    maxWorkspaces: 5,
    endDate: '',
    gracePeriodDays: 14,
    customReason: '',
    modules: {},
  });
  const [showEditLicenseModal, setShowEditLicenseModal] = useState(false);

  // Global Platform Audit Trail & Emergency Resets
  const [auditData, setAuditData] = useState<PlatformAuditResponse | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditTenantFilter, setAuditTenantFilter] = useState('');
  const [emergencyResetsLedger, setEmergencyResetsLedger] = useState<EmergencyResetLedgerItem[]>([]);

  // Emergency Reset Modal
  const [showEmergencyResetModal, setShowEmergencyResetModal] = useState(false);
  const [targetAdminForReset, setTargetAdminForReset] = useState<{ id: string; username: string; displayName?: string; email?: string; orgName?: string; orgCode?: string } | null>(null);
  const [resetMethod, setResetMethod] = useState<'TEMPORARY_PASSWORD' | 'RESET_LINK' | 'BOTH'>('BOTH');
  const [resetResult, setResetResult] = useState<EmergencyResetResult | null>(null);
  const [inviteTarget, setInviteTarget] = useState<InviteTarget | null>(null);
  const [resetCopied, setResetCopied] = useState<'PWD' | 'LINK' | null>(null);

  // Login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [mfaToken, setMfaToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [tenantUrl, setTenantUrl] = useState(TENANT_APP_URL);
  const [catalogue, setCatalogue] = useState<Plan[]>([]);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [grants, setGrants] = useState<Record<string, string>>({});
  const [countryTemplates, setCountryTemplates] = useState<CountryTemplate[]>([]);
  const [packList, setPackList] = useState<{ code: string; name: string; region: string }[]>([]);

  // Organisations list & Hierarchy Tree data
  const [organizations, setOrganizations] = useState<PlatformOrg[]>([]);
  const [treeData, setTreeData] = useState<TreeData | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');

  const [copied, setCopied] = useState(false);

  // Modal: Commercial License Provisioning
  const [showIssueLicenseModal, setShowIssueLicenseModal] = useState(false);
  const [issueLicenseForm, setIssueLicenseForm] = useState({
    tenantId: '',
    planTier: 'ENTERPRISE',
    maxEmployees: 355,
    maxUsers: 75,
    maxSites: 10,
    maxWorkspaces: 5,
    gracePeriodDays: 14,
    endDate: '',
    customReason: '',
    modules: {
      FORECASTING: true,
      SCHEDULING: true,
      INTRADAY: true,
      ADHERENCE: true,
      TIME_OFF: true,
      SHIFT_BIDDING: true,
      EMPLOYEE_SELF_SERVICE: true,
      REPORTING: true,
      AI_COPILOT: false,
    } as Record<string, boolean>,
  });
  const [createdLicenseSummary, setCreatedLicenseSummary] = useState<any | null>(null);
  const [licenseCopied, setLicenseCopied] = useState(false);

  // Manage Workspaces Modal
  const [selectedOrgForWs, setSelectedOrgForWs] = useState<PlatformOrg | null>(null);
  const [orgWorkspaces, setOrgWorkspaces] = useState<OrgWorkspace[]>([]);
  const [showAddWsForm, setShowAddWsForm] = useState(false);
  const [newWsForm, setNewWsForm] = useState({
    name: '',
    code: '',
    slug: '',
    description: '',
    timezone: 'UTC',
    currency: 'USD',
  });

  // Add Admin Modal
  const [selectedOrgForAdmin, setSelectedOrgForAdmin] = useState<PlatformOrg | null>(null);
  const [newAdminForm, setNewAdminForm] = useState({
    username: '',
    password: '',
    displayName: '',
    email: '',
  });

  // Edit Org Modal
  const [selectedOrgForEdit, setSelectedOrgForEdit] = useState<PlatformOrg | null>(null);
  const [editOrgForm, setEditOrgForm] = useState({
    displayName: '',
    legalName: '',
    contactName: '',
    contactEmail: '',
    timezone: 'UTC',
    currency: 'USD',
    country: '', industry: '', companySize: '', registrationId: '', website: '', contactPhone: '',
    billingContactName: '', billingContactEmail: '', securityContactName: '', securityContactEmail: '',
    addr1: '', addr2: '', city: '', state: '', postalCode: '', billingSame: true, bAddr1: '', bAddr2: '', bCity: '', bState: '', bPostalCode: '',
    contractRef: '', accountOwner: '', internalNotes: '',
  });

  // Initial authentication check
  useEffect(() => {
    const token = localStorage.getItem(PLATFORM_TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return;
    }
    platformApi<{ admin: PlatformAdmin }>('/auth/me')
      .then((data) => {
        setAdmin(data.admin);
        return data.admin.mfaSetupRequired ? undefined : loadData();
      })
      .catch(() => {
        localStorage.removeItem(PLATFORM_TOKEN_KEY);
        setAdmin(null);
      })
      .finally(() => setLoading(false));
  }, []);

  // Keep the address bar in step with the section, and the section in step with back/forward
  useEffect(() => {
    const onPop = () => setTab(tabFromPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    if (loading) return;
    const want = admin ? TAB_PATHS[tab] : '/sign-in';
    document.title = `${admin ? TAB_TITLES[tab] : 'Sign in'} | Enterprise WFM Platform`;
    const here = window.location.pathname.replace(/\/+$/, '');
    if (here === want) return;
    const known = Object.values(TAB_PATHS).includes(here);
    window.history[known && admin ? 'pushState' : 'replaceState'](null, '', want);
  }, [tab, admin, loading]);

  // read again each time the dashboard is opened, so a release published a moment ago is no longer listed as waiting
  useEffect(() => {
    if (!admin || tab !== 'DASHBOARD') return;
    platformApi<{ releases: { title: string; status: string }[] }>('/releases').then((r) => setReleaseDrafts(r.releases.filter((x) => x.status === 'DRAFT').map((x) => x.title))).catch(() => {});
  }, [admin, tab]);

  const loadData = async () => {
    try {
      const [orgs, treeRes, analyticsRes, auditRes, resetsRes, licRes, reqsRes] = await Promise.all([
        platformApi<PlatformOrg[]>('/organizations'),
        platformApi<TreeData>('/tree').catch(() => null),
        platformApi<PlatformAnalyticsData>('/analytics').catch(() => null),
        platformApi<PlatformAuditResponse>('/audit?limit=50').catch(() => null),
        platformApi<EmergencyResetLedgerItem[]>('/emergency-resets').catch(() => []),
        platformApi<any[]>('/licenses').catch(() => []),
        platformApi<any[]>('/capacity-requests').catch(() => []),
      ]);
      setOrganizations(orgs);
      if (licRes) setLicenses(licRes);
      if (reqsRes) setCapacityRequests(reqsRes);
      if (treeRes) {
        setTreeData(treeRes);
        // Expand all nodes by default for instant visibility
        setExpandedNodes((prev) => {
          const next = { ...prev };
          treeRes.tree.forEach((o) => {
            if (next[o.id] === undefined) next[o.id] = true;
            if (next[`${o.id}_ws`] === undefined) next[`${o.id}_ws`] = true;
            if (next[`${o.id}_admins`] === undefined) next[`${o.id}_admins`] = true;
          });
          return next;
        });
      }
      if (analyticsRes) setAnalyticsData(analyticsRes);
      fetch('/health').then((r) => r.json()).then(setHealth).catch(() => setHealth(null));
      platformApi<{ effective: { tenantApp: string } }>('/settings/urls').then((u) => setTenantUrl(u.effective.tenantApp)).catch(() => {});
      if (auditRes) setAuditData(auditRes);
      if (resetsRes) setEmergencyResetsLedger(resetsRes);
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToLoadOrganisations"));
    }
  };

  const fetchAuditLogs = async (query = search, action = auditActionFilter, tenant = auditTenantFilter) => {
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.append('search', query.trim());
      if (action) params.append('action', action);
      if (tenant) params.append('tenantId', tenant);
      params.append('limit', '50');
      const res = await platformApi<PlatformAuditResponse>(`/audit?${params.toString()}`);
      setAuditData(res);
      const resets = await platformApi<EmergencyResetLedgerItem[]>('/emergency-resets').catch(() => []);
      setEmergencyResetsLedger(resets);
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToRefreshAuditLog"));
    }
  };

  const handlePerformEmergencyReset = async () => {
    if (!targetAdminForReset) return;
    setBusy(true);
    setError('');
    try {
      const res = await platformApi<EmergencyResetResult>('/emergency-reset', {
        method: 'POST',
        body: JSON.stringify({
          userId: targetAdminForReset.id,
          method: resetMethod,
        }),
      });
      setResetResult(res);
      setNotice(tx("s.PlatformAdminPortal.emergencyCredentialResetGeneratedFor", { username: targetAdminForReset.username }));
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.emergencyResetFailed"));
    } finally {
      setBusy(false);
    }
  };

  // Auto-refresh telemetry & audit every 30 seconds when on the analytics or security tab
  useEffect(() => {
    if (!admin || !autoRefresh || (tab !== 'ANALYTICS' && tab !== 'SECURITY')) return;
    const interval = setInterval(() => {
      if (tab === 'ANALYTICS') {
        platformApi<PlatformAnalyticsData>('/analytics')
          .then((data) => setAnalyticsData(data))
          .catch(() => {});
      } else if (tab === 'SECURITY') {
        fetchAuditLogs();
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [admin, autoRefresh, tab, auditActionFilter, auditTenantFilter, search]);

  // After the token is stored: read the account (it says whether two-factor setup is still owed) and load the data unless that blocks everything.
  const afterSignIn = async (token: string) => {
    localStorage.setItem(PLATFORM_TOKEN_KEY, token);
    const me = await platformApi<{ admin: PlatformAdmin }>('/auth/me');
    setAdmin(me.admin);
    setLoginPassword('');
    setMfaToken('');
    setMfaCode('');
    if (me.admin.mfaSetupRequired) setTab('ACCOUNT');
    else await loadData();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await platformApi<{ token?: string; mfaRequired?: boolean; mfaToken?: string; admin?: PlatformAdmin }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      if (res.mfaRequired && res.mfaToken) {
        setMfaToken(res.mfaToken);
        setLoginPassword('');
        return;
      }
      await afterSignIn(res.token!);
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.signInFailedCheckYour"));
    } finally {
      setBusy(false);
    }
  };

  const handleMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await platformApi<{ token: string }>('/auth/login/mfa', { method: 'POST', body: JSON.stringify({ mfaToken, code: mfaCode }) });
      await afterSignIn(res.token);
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.thatCodeDidNotWork"));
      if (/expired|start again/i.test(err.message || '')) { setMfaToken(''); setMfaCode(''); }
    } finally {
      setBusy(false);
    }
  };

  const mfaForced = !!admin?.mfaSetupRequired;
  useEffect(() => { if (mfaForced && tab !== 'ACCOUNT') setTab('ACCOUNT'); }, [mfaForced, tab]);

  // the plan catalogue and country templates feed the New organisation form (and are refreshed whenever it opens)
  useEffect(() => {
    if (!admin || (tab !== 'NEW_ORG' && tab !== 'LICENSING')) return;
    platformApi<Plan[]>('/plans').then(setCatalogue).catch(() => {});
    platformApi<CountryTemplate[]>('/country-templates').then(setCountryTemplates).catch(() => {});
    platformApi<{ code: string; name: string; region: string }[]>('/builtin-packs').then(setPackList).catch(() => {});
  }, [admin, tab]);

  // the plan a licence form currently points at, and whether the numbers typed differ from it (an exception needs a reason)
  const planFor = (code: string) => catalogue.find((x) => x.code === code);
  const planDiffers = (form: any) => {
    const pl = planFor(form.planTier);
    if (!pl || pl.isCustom) return false;
    const on = Object.keys(form.modules || {}).filter((k) => form.modules[k]).sort().join();
    return Number(form.maxEmployees) !== pl.seatsMax || Number(form.maxUsers) !== pl.maxUsers || Number(form.maxSites) !== pl.maxSites || Number(form.maxWorkspaces) !== pl.maxWorkspaces || on !== [...pl.modules].sort().join();
  };
  const REQUEST_UNITS: Record<string, string> = { EMPLOYEES: 'employee seats', USERS: 'user accounts', SITES: 'sites', WORKSPACES: 'workspaces' };
  const moduleName = (code: string) => MODULE_LABELS.find(([k]) => k === code)?.[1] ?? code;
  const describeRequest = (r: any) =>
    r.resourceType === 'PLAN' ? `to move to the ${planFor(r.requestedPlan)?.name || r.requestedPlan} plan`
    : r.resourceType === 'MODULES' ? `for ${(r.requestedModules || []).map(moduleName).join(', ')}`
    : `for ${r.additionalNeeded} more ${REQUEST_UNITS[r.resourceType] ?? r.resourceType}`;
  const modulesOf = (codes: string[]) => Object.fromEntries(MODULE_CODES.map((m) => [m, codes.includes(m)])) as Record<string, boolean>;

  const handleSignOut = () => {
    localStorage.removeItem(PLATFORM_TOKEN_KEY);
    setAdmin(null);
    setOrganizations([]);
    setTreeData(null);
    setAnalyticsData(null);
    setAuditData(null);
    setEmergencyResetsLedger([]);
  };

  const openProvisionModal = () => setTab('NEW_ORG');

  const unlicensedOrgs = organizations.filter(
    (org) => !licenses.some((lic) => lic.tenantId === org.id && lic.status !== 'CANCELLED')
  );

  const openIssueLicenseModal = (preselectedTenantId?: string) => {
    setCreatedLicenseSummary(null);
    const unlicensed = organizations.filter(
      (org) => !licenses.some((lic) => lic.tenantId === org.id && lic.status !== 'CANCELLED')
    );
    const targetId = preselectedTenantId || (unlicensed[0]?.id ?? '');
    const oneYearAhead = new Date();
    oneYearAhead.setFullYear(oneYearAhead.getFullYear() + 1);

    const modMap: Record<string, boolean> = {
      FORECASTING: true,
      SCHEDULING: true,
      INTRADAY: true,
      ADHERENCE: true,
      TIME_OFF: true,
      SHIFT_BIDDING: true,
      EMPLOYEE_SELF_SERVICE: true,
      REPORTING: true,
      AI_COPILOT: false,
    };

    // start from a plan in the catalogue, so the numbers match it and no exception has to be explained
    const pl = planFor('ENTERPRISE') ?? catalogue.find((x) => x.status === 'ACTIVE');
    setIssueLicenseForm({
      tenantId: targetId,
      planTier: pl?.code ?? 'ENTERPRISE',
      maxEmployees: pl ? pl.seatsMax : 355,
      maxUsers: pl?.maxUsers ?? 75,
      maxSites: pl?.maxSites ?? 10,
      maxWorkspaces: pl?.maxWorkspaces ?? 5,
      gracePeriodDays: pl?.gracePeriodDays ?? 14,
      endDate: oneYearAhead.toISOString().slice(0, 10),
      customReason: '',
      modules: pl ? modulesOf(pl.modules) : modMap,
    });
    setShowIssueLicenseModal(true);
  };

  const handleIssueLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueLicenseForm.tenantId) {
      setError(tx("s.PlatformAdminPortal.pleaseSelectAnOrganisationTo"));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const enabledModules = Object.keys(issueLicenseForm.modules).filter((k) => issueLicenseForm.modules[k]);
      const res = await platformApi<any>('/licenses', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: issueLicenseForm.tenantId,
          planTier: issueLicenseForm.planTier,
          maxEmployees: Number(issueLicenseForm.maxEmployees),
          maxUsers: Number(issueLicenseForm.maxUsers),
          maxSites: Number(issueLicenseForm.maxSites),
          maxWorkspaces: Number(issueLicenseForm.maxWorkspaces),
          gracePeriodDays: Number(issueLicenseForm.gracePeriodDays),
          endDate: issueLicenseForm.endDate ? new Date(issueLicenseForm.endDate).toISOString() : undefined,
          modules: enabledModules,
          customReason: issueLicenseForm.customReason || undefined,
        }),
      });

      const org = organizations.find((o) => o.id === issueLicenseForm.tenantId) || res.organization;
      setCreatedLicenseSummary({
        org: org || { name: 'Organisation', code: '' },
        license: res.license,
      });

      setNotice(`Commercial license (${res.license?.license_key || 'issued'}) provisioned for "${org?.name || 'Organisation'}".`);
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToIssueLicense"));
    } finally {
      setBusy(false);
    }
  };

  const openWorkspacesModal = async (org: PlatformOrg | TreeOrg) => {
    setSelectedOrgForWs(org as PlatformOrg);
    setShowAddWsForm(false);
    setNewWsForm({
      name: '',
      code: '',
      slug: '',
      description: '',
      timezone: org.timezone || 'UTC',
      currency: org.currency || 'USD',
    });
    try {
      const ws = await platformApi<OrgWorkspace[]>(`/organizations/${org.id}/workspaces`);
      setOrgWorkspaces(ws);
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToLoadWorkspaces"));
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgForWs || !newWsForm.name || !newWsForm.code) return;
    setBusy(true);
    setError('');
    try {
      await platformApi(`/organizations/${selectedOrgForWs.id}/workspaces`, {
        method: 'POST',
        body: JSON.stringify({
          name: newWsForm.name.trim(),
          code: newWsForm.code.trim().toUpperCase(),
          slug: newWsForm.slug.trim().toLowerCase() || undefined,
          description: newWsForm.description.trim() || undefined,
          timezone: newWsForm.timezone,
          currency: newWsForm.currency,
        }),
      });
      setShowAddWsForm(false);
      setNewWsForm({
        name: '',
        code: '',
        slug: '',
        description: '',
        timezone: selectedOrgForWs.timezone || 'UTC',
        currency: selectedOrgForWs.currency || 'USD',
      });
      const updated = await platformApi<OrgWorkspace[]>(`/organizations/${selectedOrgForWs.id}/workspaces`);
      setOrgWorkspaces(updated);
      setNotice(tx("s.PlatformAdminPortal.workspaceCreatedSuccessfully"));
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToCreateWorkspace"));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgForAdmin || !newAdminForm.username || !newAdminForm.password) return;
    setBusy(true);
    setError('');
    try {
      await platformApi(`/organizations/${selectedOrgForAdmin.id}/admin`, {
        method: 'POST',
        body: JSON.stringify({
          username: newAdminForm.username.trim(),
          password: newAdminForm.password,
          displayName: newAdminForm.displayName.trim() || undefined,
          email: newAdminForm.email.trim() || undefined,
        }),
      });
      setSelectedOrgForAdmin(null);
      setNewAdminForm({ username: '', password: '', displayName: '', email: '' });
      setNotice(tx("s.PlatformAdminPortal.administratorProvisionedFor", { username: newAdminForm.username, name: selectedOrgForAdmin.name }));
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToProvisionAdministrator"));
    } finally {
      setBusy(false);
    }
  };

  const openEditOrgModal = async (org: PlatformOrg | TreeOrg) => {
    setSelectedOrgForEdit(org as PlatformOrg);
    const base = {
      displayName: org.displayName || org.display_name || org.name,
      legalName: org.legalName || org.legal_name || org.name,
      contactName: org.contactName || org.contact_name || '',
      contactEmail: org.contactEmail || org.contact_email || '',
      timezone: org.timezone || 'UTC',
      currency: org.currency || 'USD',
    };
    setEditOrgForm((f) => ({ ...f, ...base }));
    try {
      const d = await platformApi<{ organization: any }>(`/organizations/${org.id}`);
      const o = d.organization;
      const ra = o.registeredAddress || {};
      const ba = o.billingAddress || {};
      setEditOrgForm((f) => ({
        ...f,
        country: o.country || '', industry: o.industry || '', companySize: o.companySize || '', registrationId: o.registrationId || '', website: o.website || '',
        contactPhone: o.contactPhone || '', billingContactName: o.billingContactName || '', billingContactEmail: o.billingContactEmail || '',
        securityContactName: o.securityContactName || '', securityContactEmail: o.securityContactEmail || '',
        addr1: ra.line1 || '', addr2: ra.line2 || '', city: ra.city || '', state: ra.state || '', postalCode: ra.postalCode || '',
        billingSame: o.billingSameAsRegistered !== false, bAddr1: ba.line1 || '', bAddr2: ba.line2 || '', bCity: ba.city || '', bState: ba.state || '', bPostalCode: ba.postalCode || '',
        contractRef: o.contractRef || '', accountOwner: o.accountOwner || '', internalNotes: o.internalNotes || '',
      }));
    } catch {
      /* the basic fields are already filled in; the extra ones stay blank */
    }
  };

  const editOrgPayload = () => {
    const f = editOrgForm;
    const registered = { line1: f.addr1, line2: f.addr2, city: f.city, state: f.state, postalCode: f.postalCode, country: f.country };
    const billing = f.billingSame ? registered : { line1: f.bAddr1, line2: f.bAddr2, city: f.bCity, state: f.bState, postalCode: f.bPostalCode, country: f.country };
    return {
      displayName: f.displayName, legalName: f.legalName, contactName: f.contactName, contactEmail: f.contactEmail || null, timezone: f.timezone, currency: f.currency,
      country: f.country, industry: f.industry, companySize: f.companySize, registrationId: f.registrationId, website: f.website, contactPhone: f.contactPhone,
      billingContactName: f.billingContactName, billingContactEmail: f.billingContactEmail, securityContactName: f.securityContactName, securityContactEmail: f.securityContactEmail,
      registeredAddress: registered, billingAddress: billing, billingSameAsRegistered: f.billingSame,
      contractRef: f.contractRef, accountOwner: f.accountOwner, internalNotes: f.internalNotes,
    };
  };

  const handleSaveOrgEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgForEdit) return;
    setBusy(true);
    setError('');
    try {
      await platformApi(`/organizations/${selectedOrgForEdit.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editOrgPayload()),
      });
      setSelectedOrgForEdit(null);
      setNotice(tx("s.PlatformAdminPortal.organisationUpdatedSuccessfully", { name: selectedOrgForEdit.name }));
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToUpdateOrganisation"));
    } finally {
      setBusy(false);
    }
  };

  const openEditLicenseModal = (lic: any) => {
    setSelectedLicenseForEdit(lic);
    const ALL_MODULE_CODES = [
      'FORECASTING',
      'SCHEDULING',
      'INTRADAY',
      'ADHERENCE',
      'TIME_OFF',
      'SHIFT_BIDDING',
      'EMPLOYEE_SELF_SERVICE',
      'REPORTING',
      'AI_COPILOT',
    ];
    const modMap: Record<string, boolean> = {};
    const enabledList = Array.isArray(lic.enabledModules) ? lic.enabledModules : (Array.isArray(lic.enabled_modules) ? lic.enabled_modules : []);
    ALL_MODULE_CODES.forEach((m) => {
      modMap[m] = enabledList.includes(m);
    });
    setEditLicenseForm({
      planTier: lic.planTier || 'ENTERPRISE',
      status: lic.status || 'ACTIVE',
      maxEmployees: lic.maxEmployees || 500,
      maxUsers: lic.maxUsers || 100,
      maxSites: lic.maxSites || 10,
      maxWorkspaces: lic.maxWorkspaces || 5,
      endDate: lic.endDate ? lic.endDate.slice(0, 10) : '',
      gracePeriodDays: lic.gracePeriodDays ?? 14,
      customReason: lic.customReason || '',
      modules: modMap,
    });
    setShowEditLicenseModal(true);
  };

  const handleSaveLicenseEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLicenseForEdit) return;
    setBusy(true);
    setError('');
    try {
      await platformApi(`/licenses/${selectedLicenseForEdit.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          planTier: editLicenseForm.planTier,
          status: editLicenseForm.status,
          maxEmployees: Number(editLicenseForm.maxEmployees),
          maxUsers: Number(editLicenseForm.maxUsers),
          maxSites: Number(editLicenseForm.maxSites),
          maxWorkspaces: Number(editLicenseForm.maxWorkspaces),
          gracePeriodDays: Number(editLicenseForm.gracePeriodDays),
          endDate: editLicenseForm.endDate ? new Date(editLicenseForm.endDate).toISOString() : undefined,
          modules: editLicenseForm.modules,
          customReason: editLicenseForm.customReason || undefined,
        }),
      });
      setShowEditLicenseModal(false);
      setSelectedLicenseForEdit(null);
      setNotice(tx("s.PlatformAdminPortal.licenseForUpdatedSuccessfully", { tenantName: selectedLicenseForEdit.tenantName }));
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToUpdateLicense"));
    } finally {
      setBusy(false);
    }
  };

  const handleDecideRequest = async (requestId: string, action: 'APPROVE' | 'REJECT') => {
    setBusy(true);
    setError('');
    try {
      const decided = await platformApi<{ scheduledFor?: string | null }>(`/capacity-requests/${requestId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ action, notes: decisionNotes[requestId] || undefined, grant: grants[requestId] ? Number(grants[requestId]) : undefined }),
      });
      setNotice(`Request ${action !== 'APPROVE' ? 'rejected' : decided?.scheduledFor ? `approved. The change starts on ${new Date(decided.scheduledFor).toLocaleDateString(loc())}` : 'approved and the licence updated'}. The customer can see your note.`);
      await loadData();
    } catch (err: any) {
      setError(err.message || tx("s.PlatformAdminPortal.failedToDecideRequest"));
    } finally {
      setBusy(false);
    }
  };

  const toggleNode = (nodeKey: string) => {
    setExpandedNodes((prev) => ({
      ...prev,
      [nodeKey]: !prev[nodeKey],
    }));
  };

  const expandAll = () => {
    if (!treeData) return;
    const all: Record<string, boolean> = {};
    treeData.tree.forEach((o) => {
      all[o.id] = true;
      all[`${o.id}_ws`] = true;
      all[`${o.id}_admins`] = true;
    });
    setExpandedNodes(all);
  };

  const collapseAll = () => {
    setExpandedNodes({});
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center text-[#171717]">
        <div className="flex items-center gap-3">
          <RefreshCw className="w-5 h-5 animate-spin text-[#171717]" />
          <span className="text-sm font-medium text-[#737373]">{tx("s.PlatformAdminPortal.checkingPlatformAuthentication")}</span>
        </div>
      </div>
    );
  }

  // Sign-in screen
  if (!admin) {
    const inputCls = 'w-full h-10 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]';
    return (
      <div className="min-h-screen bg-[#FAFAF8] text-[#171717] flex flex-col font-sans antialiased">
        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-[400px]">
            <div className="mb-6 space-y-2">
              <div className="text-[#171717]"><BrandLogo className="h-10" /></div>
              <div className="text-[12px] text-[#737373]">{tx("s.PlatformAdminPortal.platformAdministrationConsole")}</div>
            </div>

            <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6">
              <h1 className="text-[18px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.signIn")}</h1>
              <p className="text-[13px] text-[#737373] mt-1 mb-5">{tx("s.PlatformAdminPortal.restrictedToAuthorisedPlatformOperators")}</p>

              {error && (
                <div role="alert" className="mb-4 text-[12px] text-[#C84A4A] bg-[#FCEBEC] border border-[#C84A4A]/20 rounded px-3 py-2 flex items-start gap-2">
                  
                  <span>{error}</span>
                </div>
              )}

              {mfaToken && (
                <form onSubmit={handleMfa} className="space-y-4" autoComplete="off">
                  <p className="text-[13px] text-[#525252]">{tx("s.PlatformAdminPortal.enterThe6DigitCode")}</p>
                  <div>
                    <label htmlFor="pa-code" className="block text-[12px] font-semibold text-[#171717] mb-1.5">{tx("s.PlatformAdminPortal.code")}</label>
                    <input id="pa-code" inputMode="text" autoComplete="one-time-code" autoFocus value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="123456" required className={inputCls} />
                  </div>
                  <button type="submit" disabled={busy || mfaCode.trim().length < 6} className="w-full h-10 rounded bg-[#171717] hover:bg-[#333333] text-white text-[13px] font-semibold disabled:opacity-60 transition-colors">{busy ? tx("s.PlatformAdminPortal.checking") : tx("s.PlatformAdminPortal.verify")}</button>
                  <button type="button" onClick={() => { setMfaToken(''); setMfaCode(''); setError(''); }} className="w-full text-[12px] text-[#525252] hover:underline">{tx("s.PlatformAdminPortal.backToSignIn")}</button>
                </form>
              )}
              <form onSubmit={handleLogin} className={`space-y-4 ${mfaToken ? 'hidden' : ''}`} autoComplete="on">
                <div>
                  <label htmlFor="pa-email" className="block text-[12px] font-semibold text-[#171717] mb-1.5">{tx("s.PlatformAdminPortal.workEmail")}</label>
                  <input
                    id="pa-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder={tx("s.PlatformAdminPortal.nameCompanyCom")}
                    required
                    autoFocus
                    className={inputCls}
                  />
                </div>

                <div>
                  <label htmlFor="pa-password" className="block text-[12px] font-semibold text-[#171717] mb-1.5">{tx("s.PlatformAdminPortal.password")}</label>
                  <div className="relative">
                    <input
                      id="pa-password"
                      name="password"
                      type={showLoginPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder={tx("s.PlatformAdminPortal.enterYourPassword")}
                      required
                      className={`${inputCls} pe-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((v) => !v)}
                      aria-label={showLoginPassword ? tx("s.PlatformAdminPortal.hidePassword") : tx("s.PlatformAdminPortal.showPassword")}
                      className="absolute end-0 top-0 h-10 w-10 flex items-center justify-center text-[#737373] hover:text-[#171717]"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 rounded bg-[#171717] hover:bg-[#333333] text-white text-[13px] font-semibold disabled:opacity-60 transition-colors"
                >
                  {busy ? tx("s.PlatformAdminPortal.signingIn") : tx("s.PlatformAdminPortal.signIn")}
                </button>
              </form>
            </div>

            <p className="text-[11px] text-[#737373] mt-4 leading-relaxed">{tx("s.PlatformAdminPortal.thisSystemIsForAuthorised")}</p>
          </div>
        </main>
        <footer className="px-4 py-4 text-center text-[11px] text-[#A3A3A3]">{tx("s.PlatformAdminPortal.enterpriseWfmPlatform")}</footer>
      </div>
    );
  }

  // Filter Directory Table
  const filteredOrgs = organizations.filter(
    (o) =>
      o.name.toLowerCase().includes(search.toLowerCase()) ||
      o.code.toLowerCase().includes(search.toLowerCase()) ||
      ((o.displayName || o.display_name) && (o.displayName || o.display_name)!.toLowerCase().includes(search.toLowerCase()))
  );

  // Filter Tree Structure
  const treeList = treeData?.tree || [];
  const filteredTreeOrgs = treeList.filter((o) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const matchOrg = o.name.toLowerCase().includes(q) ||
      o.code.toLowerCase().includes(q) ||
      o.displayName.toLowerCase().includes(q) ||
      o.legalName.toLowerCase().includes(q);
    const matchWs = o.workspaces.some((w) => w.name.toLowerCase().includes(q) || w.code.toLowerCase().includes(q) || w.slug.toLowerCase().includes(q));
    const matchAdmin = o.admins.some((a) => a.username.toLowerCase().includes(q) || (a.email && a.email.toLowerCase().includes(q)) || (a.displayName && a.displayName.toLowerCase().includes(q)));
    return matchOrg || matchWs || matchAdmin;
  });

  // Filter Telemetry Tenants
  const telemetryList = analyticsData?.tenants || [];
  const filteredTelemetryTenants = telemetryList.filter((t) => {
    if (analyticsFilter !== 'ALL' && t.statusTier !== analyticsFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      t.name.toLowerCase().includes(q) ||
      t.code.toLowerCase().includes(q) ||
      t.displayName.toLowerCase().includes(q) ||
      t.legalName.toLowerCase().includes(q)
    );
  });

  const totalWorkspaces = organizations.reduce((acc, o) => acc + (o.workspaceCount ?? o.workspace_count ?? 0), 0);
  const totalUsers = organizations.reduce((acc, o) => acc + (o.userCount ?? o.user_count ?? 0), 0);
  const treeTotalWorkspaces = treeData?.platform.totalWorkspaces ?? totalWorkspaces;
  const treeTotalAdmins = treeData?.platform.totalAdmins ?? 0;

  // Dashboard figures, all derived from data already loaded
  const daysLeft = (iso?: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null);
  const seatPct = (l: any) => (l.maxEmployees ? Math.round(((l.activeEmployees || 0) / l.maxEmployees) * 100) : 0);
  const liveLicences = licenses.filter((l) => l.status !== 'CANCELLED');
  const seatsUsed = liveLicences.reduce((n, l) => n + (l.activeEmployees || 0), 0);
  const seatsMax = liveLicences.reduce((n, l) => n + (l.maxEmployees || 0), 0);
  const expiringSoon = liveLicences.filter((l) => { const d = daysLeft(l.endDate); return d !== null && d >= 0 && d <= 30; });
  const expiredLicences = liveLicences.filter((l) => { const d = daysLeft(l.endDate); return d !== null && d < 0; });
  const nearLimit = liveLicences.filter((l) => seatPct(l) >= 90);
  const pendingRequests = capacityRequests.filter((r: any) => r.status === 'PENDING');
  const recentAudit = (auditData?.items || []).slice(0, 8);
  const failedSignIns = (auditData?.items || []).filter((i) => i.action === 'SIGN_IN_FAILED').length;
  const attention: { level: 'bad' | 'warn'; text: string; to: PortalTab }[] = [
    ...releaseDrafts.map((title) => ({ level: 'warn' as const, text: `Release notes ready to publish: ${title}`, to: 'RELEASES' as PortalTab })),
    ...expiredLicences.map((l) => ({ level: 'bad' as const, text: `${l.tenantName}: licence expired ${Math.abs(daysLeft(l.endDate) || 0)} day(s) ago`, to: 'LICENSING' as PortalTab })),
    ...expiringSoon.map((l) => ({ level: 'warn' as const, text: `${l.tenantName}: licence expires in ${daysLeft(l.endDate)} day(s)`, to: 'LICENSING' as PortalTab })),
    ...nearLimit.map((l) => ({ level: 'warn' as const, text: `${l.tenantName}: ${seatPct(l)}% of employee seats in use`, to: 'LICENSING' as PortalTab })),
    ...pendingRequests.map((r: any) => ({ level: 'warn' as const, text: `${r.tenantName}: asks ${describeRequest(r)}`, to: 'LICENSING' as PortalTab })),
    ...unlicensedOrgs.map((o) => ({ level: 'warn' as const, text: tx("s.PlatformAdminPortal.noActiveLicence", { name: o.name }), to: 'LICENSING' as PortalTab })),
    ...(failedSignIns >= 3 ? [{ level: 'warn' as const, text: tx("s.PlatformAdminPortal.failedPlatformSignInsIn", { failedSignIns }), to: 'SECURITY' as PortalTab }] : []),
  ];
  const healthRows: [string, string][] = [
    ['Database', 'db'], ['Cache', 'redis'], ['Messaging', 'nats'], ['Job streams', 'jetstream'], ['Forecast engine', 'engine'], ['Tenant data isolation', 'rowLevelSecurity'],
  ];

  return (
    <div className="h-screen bg-[#FAFAF8] text-[#171717] flex flex-col font-sans antialiased overflow-hidden">
      {/* Platform header */}
      <header className="h-14 border-b border-[#E5E5E0] bg-[#FFFFFF] px-6 flex items-center justify-between shrink-0 select-none z-30">
        <div className="flex items-center gap-3">
          <BrandLogo className="h-8 text-[#171717]" />
          <div className="text-[12px] text-[#737373] border-s border-[#E5E5E0] ps-3">{tx("s.PlatformAdminPortal.platformAdministration")}</div>
        </div>

        <div className="flex items-center gap-4">
          <a
            href={tenantUrl}
            target="_blank"
            rel="noreferrer"
            className="text-[13px] font-medium text-[#525252] hover:text-[#171717] hover:underline"
          >{tx("s.PlatformAdminPortal.openTenantApp")}</a>
          <div className="h-5 w-px bg-[#E5E5E0]" />
          <button onClick={() => setTab('ACCOUNT')} title={tx("s.PlatformAdminPortal.accountSettings")} className="text-[13px] text-[#171717] hover:underline">{admin.displayName || admin.email}</button>
          <button
            onClick={handleSignOut}
            className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] text-[12px] font-semibold transition-colors"
          >{tx("s.PlatformAdminPortal.signOut")}</button>
        </div>
      </header>

      {/* 2-Column Shell: Left Side Menu Bar + Main Content Area */}
      <div className="flex-1 flex overflow-hidden">
        <aside className="w-56 border-e border-[#E5E5E0] bg-[#FAFAF8] select-none shrink-0 h-full overflow-y-auto">
          <nav className="p-3 space-y-0.5" aria-label={tx("s.PlatformAdminPortal.platformSections")}>
            {([
              ['DASHBOARD', tx("s.PlatformAdminPortal.dashboard")],
              ['DIRECTORY', tx("s.PlatformAdminPortal.organisations")],
              ['TREE', tx("s.PlatformAdminPortal.hierarchy")],
              ['LICENSING', tx("s.PlatformAdminPortal.licensing")],
              ['ANALYTICS', tx("s.PlatformAdminPortal.usageAnalytics")],
              ['SECURITY', tx("s.PlatformAdminPortal.auditAndSecurity")],
              ['RELEASES', 'Release notes'],
              ['EMAIL_LOG', 'Email log'],
              ['SETTINGS', tx("s.PlatformAdminPortal.settings")],
            ] as [PortalTab, string][]).map(([id, label]) => (
              <button
                key={id}
                onClick={() => {
                  if (mfaForced) return;
                  setTab(id);
                  if (id === 'SECURITY') fetchAuditLogs();
                  if (id === 'LICENSING' || id === 'DASHBOARD') loadData();
                }}
                aria-current={tab === id || (id === 'DIRECTORY' && tab === 'NEW_ORG') ? 'page' : undefined}
                disabled={mfaForced}
                className={`w-full text-start px-3 py-2 rounded text-[13px] transition-colors ${
                  tab === id || (id === 'DIRECTORY' && tab === 'NEW_ORG')
                    ? 'bg-white text-[#171717] shadow-xs border border-[#E5E5E0] font-semibold'
                    : 'border border-transparent text-[#525252] font-medium hover:bg-[#F5F5F2] hover:text-[#171717]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#FAFAF8]">
          {notice && (
            <div className="flex items-center justify-between gap-3 text-[13px] rounded px-3.5 py-2.5 border bg-[#EAF5EF] text-[#2F7D5A] border-[#2F7D5A]/20">
              <div className="flex items-center gap-2">
                
                <span>{notice}</span>
              </div>
              <button onClick={() => setNotice('')} className="text-[#2F7D5A] hover:underline text-[12px]"><X className="w-4 h-4" /></button>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-3 text-[13px] rounded px-3.5 py-2.5 border bg-[#FCEBEC] text-[#C84A4A] border-[#C84A4A]/20">
              <div className="flex items-center gap-2">
                
                <span>{error}</span>
              </div>
              <button onClick={() => setError('')} className="text-[#C84A4A] hover:underline text-[12px]"><X className="w-4 h-4" /></button>
            </div>
          )}

          {/* Overview Stats */}
          {tab === 'DASHBOARD' || tab === 'NEW_ORG' || tab === 'ACCOUNT' || tab === 'SETTINGS' || tab === 'RELEASES' || tab === 'EMAIL_LOG' ? null : tab === 'ANALYTICS' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.organisations")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {analyticsData?.platform.totalOrgs ?? organizations.length}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">
                  {analyticsData?.platform.totalWorkspaces ?? totalWorkspaces}{' '}{tx("s.PlatformAdminPortal.activeWorkspaces")}</div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.seatCapacity")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {analyticsData?.platform.totalActiveUsers ?? totalUsers} <span className="text-[14px] font-normal text-[#737373]">/ {analyticsData?.platform.totalUsers ?? totalUsers}</span>
                </div>
                <div className="text-[11px] text-[#2F7D5A] mt-0.5 font-medium">{tx("s.PlatformAdminPortal.activeUserSeats")}{' '}{analyticsData?.platform.totalEmployees ?? 0} employees
                </div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.schedulesShifts")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {analyticsData?.platform.totalShifts?.toLocaleString(loc()) ?? 0}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">
                  {analyticsData?.platform.totalSchedules ?? 0}{' '}{tx("s.PlatformAdminPortal.versions")}{analyticsData?.platform.totalPublishedSchedules ?? 0}{' '}{tx("s.PlatformAdminPortal.published")}</div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.timeseriesIntervals")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {analyticsData?.platform.totalIntervals?.toLocaleString(loc()) ?? 0}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.15MinIntervals")}{' '}{analyticsData?.platform.totalForecasts ?? 0} models
                </div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.auditEvents")}</span>
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">{analyticsData?.platform.totalAuditLogs ?? 0}</div>
                <div className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.recordedAcrossAllOrganisations")}</div>
              </div>
            </div>
          ) : tab === 'SECURITY' ? (
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.totalAuditEvents")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {auditData?.stats?.totalEvents ?? 0}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.allRecordedEvents")}</div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.adminSessions")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {auditData?.stats?.sessionEvents ?? 0}
                </div>
                <div className="text-[11px] text-[#4F6F8F] mt-0.5 font-medium">{tx("s.PlatformAdminPortal.superAdminSignInsLogged")}</div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.provisioningEvents")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">
                  {auditData?.stats?.provisioningEvents ?? 0}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.organisationsAndWorkspacesCreated")}</div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.emergencyResets")}</span>
                  
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#B35900] mt-1">
                  {auditData?.stats?.credentialResets ?? 0}
                </div>
                <div className="text-[11px] text-[#737373] mt-0.5">
                  {emergencyResetsLedger.filter((r) => (r.token_status || (r as any).tokenStatus) === 'ACTIVE').length}{' '}{tx("s.PlatformAdminPortal.activeRecoveryToken")}{emergencyResetsLedger.filter((r) => (r.token_status || (r as any).tokenStatus) === 'ACTIVE').length !== 1 ? 's' : ''}
                </div>
              </div>

              <div className="bg-white border border-[#E5E5E0] rounded-lg p-3.5 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider flex items-center justify-between">
                  <span>{tx("s.PlatformAdminPortal.securityAlerts")}</span>
                </div>
                <div className="text-[22px] font-bold tabular-nums text-[#171717] mt-1">{auditData?.stats?.securityAlerts ?? 0}</div>
                <div className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.flaggedInTheAuditLog")}</div>
              </div>
            </div>
          ) : tab === 'LICENSING' ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.activeLicenses")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{licenses.length}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.notCancelled")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.totalLicensedEmployees")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">
                  {licenses.reduce((acc, l) => acc + (l.maxEmployees || 0), 0)}
                </div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.totalEmployeeSeatLimit")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.activeEmployeesManaged")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">
                  {licenses.reduce((acc, l) => acc + (l.activeEmployees || 0), 0)}
                </div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.employeesInUse")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.customerRequests")}</div>
                <div className={`text-[24px] font-bold tabular-nums mt-1 ${capacityRequests.filter((r: any) => r.status === 'PENDING').length > 0 ? 'text-[#DC2626]' : 'text-[#171717]'}`}>
                  {capacityRequests.filter((r: any) => r.status === 'PENDING').length}{' '}{tx("s.PlatformAdminPortal.pending")}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.seatsPlanAndModuleRequests")}</div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.totalOrganisations")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{organizations.length}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.registeredTenants")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.totalWorkspaces")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{totalWorkspaces}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.acrossAllOrganisations")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.totalTenantUsers")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{totalUsers}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.userAccountsAcrossTenants")}</div>
              </div>
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{tx("s.PlatformAdminPortal.unlicensedOrganisations")}</div>
                <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{unlicensedOrgs.length}</div>
                <div className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.withoutAnActiveLicence")}</div>
              </div>
            </div>
          )}

          {/* Module Action & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E5E0] pb-3">
            <div>
              <h2 className="text-[18px] font-bold text-[#171717] flex items-center gap-2">
                {tab === 'RELEASES' ? (
                  <>Release notes</>
                ) : tab === 'EMAIL_LOG' ? (
                  <>Email log</>
                ) : tab === 'SETTINGS' ? (
                  <>{tx("s.PlatformAdminPortal.settings")}</>
                ) : tab === 'ACCOUNT' ? (
                  <>{tx("s.PlatformAdminPortal.account")}</>
                ) : tab === 'NEW_ORG' ? (
                  <>{tx("s.PlatformAdminPortal.newOrganisation")}</>
                ) : tab === 'DASHBOARD' ? (
                  <>{tx("s.PlatformAdminPortal.dashboard")}</>
                ) : tab === 'TREE' ? (
                  <>{tx("s.PlatformAdminPortal.organisationHierarchy")}</>
                ) : tab === 'ANALYTICS' ? (
                  <>{tx("s.PlatformAdminPortal.usageAnalytics")}</>
                ) : tab === 'SECURITY' ? (
                  <>{tx("s.PlatformAdminPortal.auditAndSecurity")}</>
                ) : tab === 'LICENSING' ? (
                  <>{tx("s.PlatformAdminPortal.licensing")}</>
                ) : (
                  <>{tx("s.PlatformAdminPortal.organisations")}</>
                )}
              </h2>
              <p className="text-[12px] text-[#737373] mt-0.5">
                {tab === 'RELEASES'
                  ? "Tell organisations what changed"
                  : tab === 'EMAIL_LOG'
                  ? "Who the platform's mail server sent to, and whether it went"
                  : tab === 'SETTINGS'
                  ? tx("s.PlatformAdminPortal.mailServerAndSignIn")
                  : tab === 'ACCOUNT'
                  ? tx("s.PlatformAdminPortal.yourProfilePasswordTwoFactor")
                  : tab === 'NEW_ORG'
                  ? tx("s.PlatformAdminPortal.everythingWeNeedToSet")
                  : tab === 'DASHBOARD'
                  ? tx("s.PlatformAdminPortal.platformStatusAndTheItems")
                  : tab === 'TREE'
                  ? tx("s.PlatformAdminPortal.organisationsWithTheirWorkspacesAnd")
                  : tab === 'ANALYTICS'
                  ? tx("s.PlatformAdminPortal.seatsWorkloadAndDataVolume")
                  : tab === 'SECURITY'
                  ? tx("s.PlatformAdminPortal.platformSignInsProvisioningAnd")
                  : tab === 'LICENSING'
                  ? tx("s.PlatformAdminPortal.licencesSeatLimitsEnabledModules")
                  : tx("s.PlatformAdminPortal.allOrganisationsOnThePlatform")}
              </p>
            </div>

            <div className={`flex items-center gap-2.5 flex-wrap ${tab === 'NEW_ORG' || tab === 'ACCOUNT' || tab === 'SETTINGS' || tab === 'RELEASES' || tab === 'EMAIL_LOG' ? 'hidden' : ''}`}>
              <input
                type="text"
                placeholder={
                  tab === 'TREE'
                    ? tx("s.PlatformAdminPortal.searchTreeNodes")
                    : tab === 'ANALYTICS'
                    ? tx("s.PlatformAdminPortal.searchTelemetry")
                    : tab === 'SECURITY'
                    ? tx("s.PlatformAdminPortal.searchAuditTrailAdminIp")
                    : tx("s.PlatformAdminPortal.searchOrganisations")
                }
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (tab === 'SECURITY') {
                    fetchAuditLogs(e.target.value, auditActionFilter, auditTenantFilter);
                  }
                }}
                className={`px-3 py-1.5 bg-white border border-[#E5E5E0] rounded text-[13px] text-[#171717] placeholder-[#737373] w-64 focus:outline-none focus:border-[#171717] ${tab === 'DASHBOARD' || tab === 'ACCOUNT' ? 'hidden' : ''}`}
              />

              {tab === 'SECURITY' && (
                <>
                  <select
                    value={auditActionFilter}
                    onChange={(e) => {
                      setAuditActionFilter(e.target.value);
                      fetchAuditLogs(search, e.target.value, auditTenantFilter);
                    }}
                    className="px-2.5 py-1.5 bg-white border border-[#E5E5E0] rounded text-[12px] text-[#171717] focus:outline-none focus:border-[#171717]"
                  >
                    <option value="">{tx("s.PlatformAdminPortal.allActions")}</option>
                    <option value="SIGN_IN">{tx("s.PlatformAdminPortal.signIn2")}</option>
                    <option value="SIGN_OUT">{tx("s.PlatformAdminPortal.signOut2")}</option>
                    <option value="SIGN_IN_FAILED">{tx("s.PlatformAdminPortal.failedSignIn")}</option>
                    <option value="PROVISION_ORGANISATION">{tx("s.PlatformAdminPortal.newOrganisation")}</option>
                    <option value="UPDATE_ORGANISATION">{tx("s.PlatformAdminPortal.updateOrganisation")}</option>
                    <option value="CREATE_WORKSPACE">{tx("s.PlatformAdminPortal.createWorkspace")}</option>
                    <option value="PROVISION_ADMIN">{tx("s.PlatformAdminPortal.provisionAdmin")}</option>
                    <option value="EMERGENCY_CREDENTIAL_RESET">{tx("s.PlatformAdminPortal.emergencyResetIssued")}</option>
                    <option value="EMERGENCY_RESET_COMPLETED">{tx("s.PlatformAdminPortal.emergencyResetCompleted")}</option>
                  </select>

                  <select
                    value={auditTenantFilter}
                    onChange={(e) => {
                      setAuditTenantFilter(e.target.value);
                      fetchAuditLogs(search, auditActionFilter, e.target.value);
                    }}
                    className="px-2.5 py-1.5 bg-white border border-[#E5E5E0] rounded text-[12px] text-[#171717] focus:outline-none focus:border-[#171717]"
                  >
                    <option value="">{tx("s.PlatformAdminPortal.allOrganisations")}</option>
                    {organizations.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name} ({org.code})
                      </option>
                    ))}
                  </select>
                </>
              )}

              {tab === 'ANALYTICS' && (
                <button
                  onClick={() => setAutoRefresh(!autoRefresh)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-[12px] font-semibold transition-colors ${
                    autoRefresh
                      ? 'bg-[#EAF5EF] border-[#2F7D5A]/30 text-[#2F7D5A]'
                      : 'bg-white border-[#E5E5E0] text-[#737373] hover:text-[#171717]'
                  }`}
                  title={tx("s.PlatformAdminPortal.toggle30SecondLiveTelemetry")}
                >
                  
                  <span>{tx("s.PlatformAdminPortal.auto")}{' '}{autoRefresh ? tx("s.PlatformAdminPortal.on30s") : tx("s.PlatformAdminPortal.off")}</span>
                </button>
              )}

              <button
                onClick={() => {
                  if (tab === 'SECURITY') {
                    fetchAuditLogs();
                  } else {
                    loadData();
                  }
                }}
                className="px-3 py-1.5 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] text-[12px] font-semibold transition-colors"
                title={tx("s.PlatformAdminPortal.refreshList")}
              >{tx("s.PlatformAdminPortal.refresh")}</button>
              <button
                onClick={openProvisionModal}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#171717] hover:bg-[#333333] text-white text-[12px] font-semibold transition-colors shadow-xs"
              >{tx("s.PlatformAdminPortal.newOrganisation")}</button>
            </div>
          </div>

        {/* RELEASE NOTES */}
        {tab === 'RELEASES' && <ReleaseNotesPage api={platformApi} />}
        {tab === 'EMAIL_LOG' && <EmailLogPage api={platformApi} />}

        {/* SETTINGS */}
        {tab === 'SETTINGS' && (
          <SettingsPage api={platformApi} mfaEnabled={!!admin?.mfaEnabled} goAccount={() => setTab('ACCOUNT')} />
        )}

        {/* ACCOUNT */}
        {tab === 'ACCOUNT' && (
          <AccountPage
            api={platformApi}
            setupRequired={mfaForced}
            onProfileSaved={(displayName) => setAdmin((a) => (a ? { ...a, displayName } : a))}
            onMfaChanged={() => { platformApi<{ admin: PlatformAdmin }>('/auth/me').then((m) => { setAdmin(m.admin); if (!m.admin.mfaSetupRequired) loadData(); }).catch(() => {}); }}
          />
        )}

        {/* NEW ORGANISATION (single page) */}
        {tab === 'NEW_ORG' && (
          <NewOrganisationForm
            existingCodes={organizations.map((o) => o.code)}
            currencies={CURRENCIES}
            plans={catalogue.filter((x) => x.status === 'ACTIVE')}
            templates={countryTemplates}
            packs={packList}
            onSubmit={async (payload) => {
              const res = await platformApi<any>('/organizations', { method: 'POST', body: JSON.stringify(payload) });
              await loadData();
              return res;
            }}
            onCancel={() => setTab('DIRECTORY')}
            onDone={() => setTab('DIRECTORY')}
          />
        )}

        {/* DASHBOARD */}
        {tab === 'DASHBOARD' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
              {([
                ['Organisations', String(organizations.length), `${totalWorkspaces} workspace${totalWorkspaces !== 1 ? 's' : ''}`],
                ['Employee seats in use', `${seatsUsed.toLocaleString(loc())} / ${seatsMax.toLocaleString(loc())}`, `${seatsMax ? Math.round((seatsUsed / seatsMax) * 100) : 0}% of licensed seats`],
                ['Licences expiring', String(expiringSoon.length), tx("s.PlatformAdminPortal.within30DaysAlreadyExpired", { length: expiredLicences.length })],
                ['Customer requests', String(pendingRequests.length), tx("s.PlatformAdminPortal.seatsOrPlanChangesWaiting")],
                ['Unlicensed organisations', String(unlicensedOrgs.length), tx("s.PlatformAdminPortal.noActiveLicence2")],
                ['Failed sign-ins', String(failedSignIns), tx("s.PlatformAdminPortal.inTheLatestAuditEvents")],
              ] as [string, string, string][]).map(([label, value, sub]) => (
                <div key={label} className="bg-white border border-[#E5E5E0] rounded-lg p-4 shadow-xs">
                  <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider">{label}</div>
                  <div className="text-[24px] font-bold tabular-nums text-[#171717] mt-1">{value}</div>
                  <div className="text-[12px] text-[#737373] mt-0.5">{sub}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
              <section className="xl:col-span-2 bg-white border border-[#E5E5E0] rounded-lg shadow-xs">
                <div className="px-4 py-3 border-b border-[#E5E5E0] flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.needsAttention")}</h3>
                  <span className="text-[12px] text-[#737373]">{attention.length} item{attention.length !== 1 ? 's' : ''}</span>
                </div>
                {attention.length === 0 ? (
                  <div className="p-6 text-[13px] text-[#737373]">{tx("s.PlatformAdminPortal.nothingNeedsAttentionRightNow")}</div>
                ) : (
                  <ul className="divide-y divide-[#E5E5E0] max-h-72 overflow-y-auto">
                    {attention.map((a, i) => (
                      <li key={i} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                        <div className="flex items-center gap-3 min-w-0">
                          <StatusPill tone={a.level}>{a.level === 'bad' ? tx("s.PlatformAdminPortal.action") : tx("s.PlatformAdminPortal.review")}</StatusPill>
                          <span className="truncate text-[#171717]">{a.text}</span>
                        </div>
                        <button onClick={() => { setTab(a.to); if (a.to === 'SECURITY') fetchAuditLogs(); }} className="text-[12px] font-semibold text-[#2A7553] hover:underline shrink-0">{tx("s.PlatformAdminPortal.open")}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs">
                <div className="px-4 py-3 border-b border-[#E5E5E0]">
                  <h3 className="text-[14px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.platformStatus")}</h3>
                </div>
                <ul className="divide-y divide-[#E5E5E0]">
                  {healthRows.map(([label, key]) => (
                    <li key={key} className="px-4 py-2.5 flex items-center justify-between text-[13px]">
                      <span className="text-[#171717]">{label}</span>
                      {health ? (
                        <StatusPill tone={health[key] ? 'good' : 'bad'}>{health[key] ? tx("s.PlatformAdminPortal.operational") : tx("s.PlatformAdminPortal.unavailable")}</StatusPill>
                      ) : (
                        <StatusPill tone="neutral">{tx("s.PlatformAdminPortal.unknown")}</StatusPill>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <section className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs">
                <div className="px-4 py-3 border-b border-[#E5E5E0] flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.seatUsageByOrganisation")}</h3>
                  <button onClick={() => setTab('LICENSING')} className="text-[12px] font-semibold text-[#2A7553] hover:underline">{tx("s.PlatformAdminPortal.manageLicences")}</button>
                </div>
                {liveLicences.length === 0 ? (
                  <div className="p-6 text-[13px] text-[#737373]">{tx("s.PlatformAdminPortal.noLicencesHaveBeenIssued")}</div>
                ) : (
                  <table className="w-full text-start text-[13px]">
                    <thead className="bg-[#FAFAF8] text-[#737373] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
                      <tr><th className="px-4 py-2">{tx("s.PlatformAdminPortal.organisation")}</th><th className="px-4 py-2">{tx("s.PlatformAdminPortal.plan")}</th><th className="px-4 py-2 w-48">{tx("s.PlatformAdminPortal.seats")}</th><th className="px-4 py-2">{tx("s.PlatformAdminPortal.expires")}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0]">
                      {[...liveLicences].sort((x, y) => seatPct(y) - seatPct(x)).slice(0, 8).map((l) => {
                        const pct = seatPct(l);
                        const d = daysLeft(l.endDate);
                        return (
                          <tr key={l.id}>
                            <td className="px-4 py-2.5 font-medium text-[#171717]">{l.tenantName}</td>
                            <td className="px-4 py-2.5 text-[#525252]">{l.planTier}</td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <div className="h-1.5 flex-1 rounded bg-[#EDEDE8] overflow-hidden"><div className={`h-full ${pct >= 90 ? 'bg-[#BC3F3F]' : pct >= 75 ? 'bg-[#B7791F]' : 'bg-[#2F7D5A]'}`} style={{ width: `${Math.min(pct, 100)}%` }} /></div>
                                <span className="tabular-nums text-[12px] text-[#525252] w-24 text-end">{(l.activeEmployees || 0).toLocaleString(loc())} / {(l.maxEmployees || 0).toLocaleString(loc())}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-[#525252] whitespace-nowrap">{l.endDate ? new Date(l.endDate).toLocaleDateString(loc()) : tx("s.PlatformAdminPortal.noEndDate")}{d !== null && d >= 0 && d <= 30 ? tx("s.PlatformAdminPortal.d", { d }) : ''}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </section>

              <section className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs">
                <div className="px-4 py-3 border-b border-[#E5E5E0] flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.recentPlatformActivity")}</h3>
                  <button onClick={() => { setTab('SECURITY'); fetchAuditLogs(); }} className="text-[12px] font-semibold text-[#2A7553] hover:underline">{tx("s.PlatformAdminPortal.viewAuditLog")}</button>
                </div>
                {recentAudit.length === 0 ? (
                  <div className="p-6 text-[13px] text-[#737373]">{tx("s.PlatformAdminPortal.noActivityRecordedYet")}</div>
                ) : (
                  <table className="w-full text-start text-[13px]">
                    <thead className="bg-[#FAFAF8] text-[#737373] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
                      <tr><th className="px-4 py-2">{tx("s.PlatformAdminPortal.when")}</th><th className="px-4 py-2">{tx("s.PlatformAdminPortal.who")}</th><th className="px-4 py-2">{tx("s.PlatformAdminPortal.action")}</th><th className="px-4 py-2">{tx("s.PlatformAdminPortal.result")}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0]">
                      {recentAudit.map((a) => (
                        <tr key={a.id}>
                          <td className="px-4 py-2.5 text-[#525252] whitespace-nowrap">{timeAgo(a.at)}</td>
                          <td className="px-4 py-2.5 text-[#171717] truncate max-w-[160px]">{a.adminEmail}</td>
                          <td className="px-4 py-2.5 text-[#171717]">{a.action.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}{a.targetTenantName ? ` (${a.targetTenantName})` : ''}</td>
                          <td className="px-4 py-2.5"><StatusPill tone={a.status === 'SUCCESS' ? 'good' : a.status === 'WARNING' ? 'warn' : 'bad'}>{a.status === 'SUCCESS' ? tx("s.PlatformAdminPortal.success") : a.status === 'WARNING' ? tx("s.PlatformAdminPortal.warning") : tx("s.PlatformAdminPortal.failed")}</StatusPill></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
          </div>
        )}

        {/* TAB 1: Interactive Hierarchical Tree View */}
        {tab === 'TREE' && (
          <div className="border border-[#E5E5E0] rounded-lg bg-white shadow-xs p-5 space-y-4">
            {/* Tree controls bar: Expand all, collapse all, stats */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E5E0] text-[12px]">
              <div className="flex items-center gap-2">
                <span className="text-[#737373] font-medium">{tx("s.PlatformAdminPortal.treeViewControls")}</span>
                <button
                  onClick={expandAll}
                  className="px-2.5 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] font-medium transition-colors"
                >{tx("s.PlatformAdminPortal.expandAll")}</button>
                <button
                  onClick={collapseAll}
                  className="px-2.5 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] font-medium transition-colors"
                >{tx("s.PlatformAdminPortal.collapseAll")}</button>
              </div>

              <div className="text-[12px] text-[#737373] flex items-center gap-3">
                <span><strong>{filteredTreeOrgs.length}</strong>{' '}{tx("s.PlatformAdminPortal.organisation")}{filteredTreeOrgs.length !== 1 ? 's' : ''}</span>
                <span className="text-[#D4D4CF]">|</span>
                <span><strong>{treeTotalWorkspaces}</strong>{' '}{tx("s.PlatformAdminPortal.workspaces")}</span>
                <span className="text-[#D4D4CF]">|</span>
                <span><strong>{treeTotalAdmins}</strong>{' '}{tx("s.PlatformAdminPortal.administrators")}</span>
              </div>
            </div>

            {/* Root Platform Node */}
            <div className="border border-[#E5E5E0] rounded-lg p-3.5 bg-[#FAFAF8] flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-3">
                <div>
                  <div className="font-bold text-[14px] text-[#171717] flex items-center gap-2">
                    <span>{tx("s.PlatformAdminPortal.platformRootEnterpriseWfm")}</span>
                    <span className="text-[10px] bg-[#EAF5EF] text-[#2F7D5A] border border-[#2F7D5A]/20 px-1.5 py-0.2 rounded font-mono font-semibold">{tx("s.PlatformAdminPortal.platformCore")}</span>
                  </div>
                  <div className="text-[12px] text-[#737373]">{tx("s.PlatformAdminPortal.centralInfrastructureHostIsolatedMulti")}</div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#737373] font-medium hidden sm:inline">{tx("s.PlatformAdminPortal.clickArrowToExpandAn")}</span>
              </div>
            </div>

            {/* Tree Branches */}
            <div className="space-y-3 ps-3 sm:ps-4 border-s-2 border-[#E5E5E0] ms-3.5 sm:ms-4">
              {filteredTreeOrgs.length === 0 ? (
                <div className="py-8 text-center text-[#737373] text-[13px] border border-dashed border-[#E5E5E0] rounded-lg bg-[#FAFAF8]">{tx("s.PlatformAdminPortal.noOrganisationsMatchYourSearch")}</div>
              ) : (
                filteredTreeOrgs.map((org) => {
                  const isExpanded = !!expandedNodes[org.id];
                  const isWsExpanded = !!expandedNodes[`${org.id}_ws`];
                  const isAdminsExpanded = !!expandedNodes[`${org.id}_admins`];

                  return (
                    <div key={org.id} className="space-y-2">
                      {/* Organization Node Card */}
                      <div className="border border-[#E5E5E0] rounded-lg bg-white p-3 hover:border-[#171717]/40 transition-colors shadow-xs">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          {/* Left: Expand toggle & Org info */}
                          <div className="flex items-center gap-2.5">
                            <button
                              onClick={() => toggleNode(org.id)}
                              className="p-1 rounded hover:bg-[#FAFAF8] text-[#737373] hover:text-[#171717] transition-colors"
                              title={isExpanded ? tx("s.PlatformAdminPortal.collapse") : tx("s.PlatformAdminPortal.expand")}
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-[#171717]" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-[#737373]" />
                              )}
                            </button>

                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-[13px] text-[#171717]">{org.name}</span>
                                <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#171717]">
                                  {org.code}
                                </span>
                                <span className="text-[11px] text-[#737373]">
                                  {org.timezone} | {org.currency}
                                </span>
                              </div>
                              {org.legalName && org.legalName !== org.name && (
                                <div className="text-[11px] text-[#737373]">{tx("s.PlatformAdminPortal.legalEntity", { legalName: org.legalName })}</div>
                              )}
                            </div>
                          </div>

                          {/* Right: Meta pills & Quick Action buttons */}
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#737373]">
                              {org.workspaces.length} workspace{org.workspaces.length !== 1 ? 's' : ''}
                            </span>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#737373]">
                              {org.admins.length} admin{org.admins.length !== 1 ? 's' : ''}
                            </span>

                            <div className="h-4 w-[1px] bg-[#E5E5E0] hidden sm:block" />

                            <button
                              onClick={() => openWorkspacesModal(org)}
                              className="px-2 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[11px] font-medium flex items-center gap-1 transition-colors"
                              title={tx("s.PlatformAdminPortal.addOrViewWorkspacesIn")}
                            >{tx("s.PlatformAdminPortal.workspace")}</button>
                            <button
                              onClick={() => {
                                setSelectedOrgForAdmin(org);
                                setNewAdminForm({ username: 'admin', password: '', displayName: 'Administrator', email: '' });
                              }}
                              className="px-2 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[11px] font-medium flex items-center gap-1 transition-colors"
                              title={tx("s.PlatformAdminPortal.provisionANewAdministratorFor")}
                            >{tx("s.PlatformAdminPortal.admin")}</button>
                            {(() => {
                              const existingLic = licenses.find((l) => l.tenantId === org.id && l.status !== 'CANCELLED');
                              return (
                                <button
                                  onClick={() => existingLic ? openEditLicenseModal(existingLic) : openIssueLicenseModal(org.id)}
                                  className="px-2 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[11px] font-medium flex items-center gap-1 transition-colors"
                                  title={existingLic ? tx("s.PlatformAdminPortal.configureActiveLicenseForThis") : tx("s.PlatformAdminPortal.issueNewCommercialLicenseFor")}
                                >{tx("s.PlatformAdminPortal.license")}</button>
                              );
                            })()}
                            <button
                              onClick={() => openEditOrgModal(org)}
                              className="p-1 bg-white hover:bg-[#FAFAF8] text-[#737373] hover:text-[#171717] rounded border border-[#E5E5E0] text-[11px] transition-colors"
                              title={tx("s.PlatformAdminPortal.editOrganisationSettings")}
                            >{tx("s.PlatformAdminPortal.edit")}</button>
                          </div>
                        </div>
                      </div>

                      {/* Sub-tree branches when Org is expanded */}
                      {isExpanded && (
                        <div className="space-y-3 ps-5 border-s-2 border-[#E5E5E0] ms-4 pt-1">
                          {/* Workspaces Sub-folder */}
                          <div className="space-y-1.5">
                            <div
                              onClick={() => toggleNode(`${org.id}_ws`)}
                              className="flex items-center gap-1.5 text-[12px] font-semibold text-[#171717] cursor-pointer select-none py-0.5 hover:text-[#2F7D5A] transition-colors"
                            >
                              {isWsExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-[#737373]" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-[#737373]" />
                              )}
                              
                              <span>{tx("s.PlatformAdminPortal.operationalWorkspaces")}</span>
                              <span className="text-[10px] font-mono text-[#737373]">({org.workspaces.length})</span>
                            </div>

                            {isWsExpanded && (
                              <div className="space-y-1.5 ps-4 border-s border-[#E5E5E0] ms-2">
                                {org.workspaces.length === 0 ? (
                                  <div className="text-[11px] text-[#737373] italic py-1">{tx("s.PlatformAdminPortal.noWorkspacesConfiguredYet")}</div>
                                ) : (
                                  org.workspaces.map((w) => (
                                    <div
                                      key={w.id}
                                      className="flex flex-wrap items-center justify-between gap-2 p-2 bg-[#FAFAF8] border border-[#E5E5E0] rounded text-[12px] hover:bg-white hover:border-[#171717]/30 transition-colors"
                                    >
                                      <div className="flex items-center gap-2">
                                        <div className="w-1.5 h-1.5 rounded-full bg-[#2F7D5A]" />
                                        <span className="font-semibold text-[#171717]">{w.name}</span>
                                        {w.isDefault && (
                                          <span className="text-[10px] bg-[#EDF3F8] text-[#4F6F8F] border border-[#4F6F8F]/20 px-1.5 py-0.2 rounded font-mono font-semibold">
                                            DEFAULT
                                          </span>
                                        )}
                                        <span className="font-mono text-[10px] text-[#737373]">
                                          [{w.code}] | {w.slug}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2">
                                        <span className="text-[10px] bg-[#EAF5EF] text-[#2F7D5A] border border-[#2F7D5A]/20 px-1.5 py-0.2 rounded font-semibold">
                                          {w.status}
                                        </span>
                                        <span className="text-[11px] text-[#737373]">
                                          {w.timezone}
                                        </span>
                                        <span className="text-[11px] font-mono text-[#171717] bg-white border border-[#E5E5E0] px-1.5 py-0.5 rounded">
                                          {w.memberCount} member{w.memberCount !== 1 ? 's' : ''}
                                        </span>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>

                          {/* Admins Sub-folder */}
                          <div className="space-y-1.5">
                            <div
                              onClick={() => toggleNode(`${org.id}_admins`)}
                              className="flex items-center gap-1.5 text-[12px] font-semibold text-[#171717] cursor-pointer select-none py-0.5 hover:text-[#171717] transition-colors"
                            >
                              {isAdminsExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-[#737373]" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-[#737373]" />
                              )}
                              
                              <span>{tx("s.PlatformAdminPortal.organisationAdministrators")}</span>
                              <span className="text-[10px] font-mono text-[#737373]">({org.admins.length})</span>
                            </div>

                            {isAdminsExpanded && (
                              <div className="space-y-1.5 ps-4 border-s border-[#E5E5E0] ms-2">
                                {org.admins.length === 0 ? (
                                  <div className="text-[11px] text-[#737373] italic py-1 flex items-center justify-between">
                                    <span>{tx("s.PlatformAdminPortal.noAdministratorAssignedYet")}</span>
                                    <button
                                      onClick={() => {
                                        setSelectedOrgForAdmin(org);
                                        setNewAdminForm({ username: 'admin', password: '', displayName: 'Administrator', email: '' });
                                      }}
                                      className="text-[11px] text-[#171717] underline hover:no-underline font-medium"
                                    >{tx("s.PlatformAdminPortal.provisionFirstAdmin")}</button>
                                  </div>
                                ) : (
                                  org.admins.map((u) => (
                                    <div
                                      key={u.id}
                                      className="flex flex-wrap items-center justify-between gap-2 p-2 bg-[#FAFAF8] border border-[#E5E5E0] rounded text-[12px] hover:bg-white hover:border-[#171717]/30 transition-colors"
                                    >
                                      <div className="flex items-center gap-2">
                                        <div className="w-1.5 h-1.5 rounded-full bg-[#171717]" />
                                        <span className="font-semibold text-[#171717]">{u.username}</span>
                                        {u.displayName && u.displayName !== u.username && (
                                          <span className="text-[11px] text-[#737373]">({u.displayName})</span>
                                        )}
                                        {u.email && (
                                          <span className="text-[11px] text-[#737373]">| {u.email}</span>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-2">
                                        <span className="text-[10px] bg-[#EAF5EF] text-[#2F7D5A] border border-[#2F7D5A]/20 px-1.5 py-0.2 rounded font-semibold">
                                          {u.status}
                                        </span>
                                        <span className="text-[10px] font-mono text-[#737373] bg-white border border-[#E5E5E0] px-1.5 py-0.5 rounded font-semibold">
                                          {u.role}
                                        </span>
                                        {u.status === 'ACTIVE' && (
                                          <button
                                            onClick={() => setInviteTarget({ orgId: org.id, orgName: org.name, userId: u.id, username: u.username, email: u.email })}
                                            className="px-2 py-0.5 rounded bg-white hover:bg-[#FAFAF8] text-[#171717] border border-[#E5E5E0] text-[11px] font-semibold transition-colors shadow-2xs"
                                            aria-label={tx("s.PlatformAdminPortal.resendInvitationTo", { username: u.username })}
                                          >{tx("s.PlatformAdminPortal.resendInvitation")}</button>
                                        )}
                                        <button
                                          onClick={() => {
                                            setTargetAdminForReset({
                                              id: u.id,
                                              username: u.username,
                                              displayName: u.displayName,
                                              email: u.email,
                                              orgName: org.name,
                                              orgCode: org.code,
                                            });
                                            setResetResult(null);
                                            setShowEmergencyResetModal(true);
                                          }}
                                          className="flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-[#FAFAF8] text-[#B35900] hover:text-[#904700] border border-[#E5E5E0] text-[11px] font-semibold transition-colors shadow-2xs"
                                          title={tx("s.PlatformAdminPortal.triggerEmergencyCredentialResetFor", { username: u.username })}
                                        >
                                          
                                          <span>{tx("s.PlatformAdminPortal.emergencyReset")}</span>
                                        </button>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Directory Table View */}
        {tab === 'DIRECTORY' && (
          <div className="border border-[#E5E5E0] rounded-lg bg-white shadow-xs overflow-hidden">
            <div className="p-4 border-b border-[#E5E5E0] bg-white">
              <h2 className="text-[16px] font-semibold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.organisations")}</h2>
              <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.everyOrganisationHasStrictData")}</p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-start text-[13px]">
                <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#737373] text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.organisation")}</th>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.code")}</th>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.timezoneCurrency")}</th>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.workspaces")}</th>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.users")}</th>
                    <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.created")}</th>
                    <th className="p-3 font-semibold text-end">{tx("s.PlatformAdminPortal.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E0] text-[#171717]">
                  {filteredOrgs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-[#737373]">{tx("s.PlatformAdminPortal.noOrganisationsMatchYourSearch")}</td>
                    </tr>
                  ) : (
                    filteredOrgs.map((org) => {
                      const wsCount = org.workspaceCount ?? org.workspace_count ?? 0;
                      const uCount = org.userCount ?? org.user_count ?? 0;
                      const legal = org.legalName || org.legal_name;
                      return (
                        <tr key={org.id} className="hover:bg-[#FAFAF8] transition-colors">
                          <td className="p-3">
                            <div className="font-semibold text-[#171717]">{org.name}</div>
                            {legal && legal !== org.name && (
                              <div className="text-[11px] text-[#737373]">{legal}</div>
                            )}
                          </td>
                          <td className="p-3 font-mono font-bold text-[#171717]">{org.code}</td>
                          <td className="p-3 text-[#737373]">
                            {org.timezone} | {org.currency}
                          </td>
                          <td className="p-3">
                            <button
                              onClick={() => openWorkspacesModal(org)}
                              className="font-medium text-[#2F7D5A] hover:underline flex items-center gap-1"
                            >
                              
                              <span>{wsCount} workspace{wsCount !== 1 ? 's' : ''}</span>
                            </button>
                          </td>
                          <td className="p-3 text-[#171717] font-mono">{uCount}</td>
                          <td className="p-3 text-[#737373]">
                            {org.createdAt || org.created_at ? new Date(org.createdAt || org.created_at!).toLocaleDateString(loc()) : '-'}
                          </td>
                          <td className="p-3 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => openWorkspacesModal(org)}
                                className="px-2.5 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[12px] font-medium transition-colors"
                              >{tx("s.PlatformAdminPortal.workspaces")}</button>
                              <button
                                onClick={() => {
                                  setSelectedOrgForAdmin(org);
                                  setNewAdminForm({ username: 'admin', password: '', displayName: 'Administrator', email: '' });
                                }}
                                className="px-2.5 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[12px] font-medium transition-colors"
                              >{tx("s.PlatformAdminPortal.admin2")}</button>
                              {(() => {
                                const existingLic = licenses.find((l) => l.tenantId === org.id && l.status !== 'CANCELLED');
                                return (
                                  <button
                                    onClick={() => existingLic ? openEditLicenseModal(existingLic) : openIssueLicenseModal(org.id)}
                                    className="px-2.5 py-1 bg-white hover:bg-[#FAFAF8] text-[#171717] rounded border border-[#E5E5E0] text-[12px] font-medium transition-colors"
                                    title={existingLic ? tx("s.PlatformAdminPortal.configureActiveLicenseForThis") : tx("s.PlatformAdminPortal.issueNewCommercialLicenseFor")}
                                  >{tx("s.PlatformAdminPortal.license")}</button>
                                );
                              })()}
                              <button
                                onClick={() => openEditOrgModal(org)}
                                className="p-1.5 bg-white hover:bg-[#FAFAF8] text-[#737373] hover:text-[#171717] rounded border border-[#E5E5E0] text-[12px] transition-colors"
                                title={tx("s.PlatformAdminPortal.editSettings")}
                              >{tx("s.PlatformAdminPortal.edit")}</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: Usage analytics */}
        {tab === 'ANALYTICS' && (
          <div className="space-y-6">
            {/* Telemetry Charts: Seat Allocation & Operational Footprint */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Chart 1: Seat Capacity & Personnel Allocation */}
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[14px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.crossTenantSeatRosterAllocation")}</h3>
                    <p className="text-[12px] text-[#737373]">{tx("s.PlatformAdminPortal.activeUserSeatsVsTotal")}</p>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#E5E5E0] bg-[#FAFAF8] text-[#737373]">{tx("s.PlatformAdminPortal.perOrganisation")}</span>
                </div>

                <div className="h-64 w-full pt-2">
                  {analyticsData && analyticsData.tenants.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analyticsData.tenants.map((t) => ({
                          name: t.code,
                          fullName: t.displayName || t.name,
                          'Active Users': t.activeUserCount,
                          'Total Users': t.userCount,
                          'Employees': t.employeeCount,
                          'Workspaces': t.workspaceCount,
                        }))}
                        margin={{ top: 10, right: 10, left: -20, bottom: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#F0F0ED" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#737373' }} axisLine={{ stroke: '#E5E5E0' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#737373' }} axisLine={{ stroke: '#E5E5E0' }} allowDecimals={false} />
                        <Tooltip content={<CustomTooltip />} />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
                        <Bar dataKey="Active Users" fill="#2F7D5A" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Total Users" fill="#171717" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Employees" fill="#4F6F8F" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Workspaces" fill="#D4D4D0" radius={[3, 3, 0, 0]} maxBarSize={32} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-[#737373]">{tx("s.PlatformAdminPortal.noTenantTelemetryDataAvailable")}</div>
                  )}
                </div>
              </div>

              {/* Chart 2: Operational Workload & Ingestion Volume */}
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[14px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.operationalWorkloadRosteringLoad")}</h3>
                    <p className="text-[12px] text-[#737373]">{tx("s.PlatformAdminPortal.generatedSchedulesForecastVersionsAnd")}</p>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#E5E5E0] bg-[#FAFAF8] text-[#737373]">{tx("s.PlatformAdminPortal.workloadVolume")}</span>
                </div>

                <div className="h-64 w-full pt-2">
                  {analyticsData && analyticsData.tenants.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analyticsData.tenants.map((t) => ({
                          name: t.code,
                          fullName: t.displayName || t.name,
                          'Schedules': t.scheduleCount,
                          'Published': t.publishedScheduleCount,
                          'Forecasts': t.forecastCount,
                          'Audit Events': t.auditCount,
                        }))}
                        margin={{ top: 10, right: 10, left: -20, bottom: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#F0F0ED" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#737373' }} axisLine={{ stroke: '#E5E5E0' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#737373' }} axisLine={{ stroke: '#E5E5E0' }} allowDecimals={false} />
                        <Tooltip content={<CustomTooltip />} />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
                        <Bar dataKey="Schedules" fill="#171717" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Published" fill="#2F7D5A" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Forecasts" fill="#7A62A8" radius={[3, 3, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Audit Events" fill="#4F6F8F" radius={[3, 3, 0, 0]} maxBarSize={32} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-[#737373]">{tx("s.PlatformAdminPortal.noTenantWorkloadDataAvailable")}</div>
                  )}
                </div>
              </div>
            </div>

            {/* Storage & Record Distribution Telemetry */}
            <div className="bg-white border border-[#E5E5E0] rounded-lg p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E5E0] pb-3">
                <div>
                  <h3 className="text-[14px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.platformDatabaseStorageRecordVolume")}</h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.activeRecordCountsAcrossCore")}</p>
                </div>
                <div className="text-[12px] font-mono text-[#737373]">{tx("s.PlatformAdminPortal.postgresql")}{' '}<span className="font-semibold text-[#171717]">wfm</span> schema
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 pt-1">
                {(analyticsData?.storageDistribution || []).map((item, idx) => {
                  const totalRecords = (analyticsData?.storageDistribution || []).reduce((acc, i) => acc + i.records, 0) || 1;
                  const pct = Math.round((item.records / totalRecords) * 100);
                  return (
                    <div key={idx} className="p-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#737373] truncate">{item.name}</div>
                      <div className="text-[18px] font-bold tabular-nums text-[#171717]">
                        {item.records.toLocaleString(loc())}
                      </div>
                      <div className="w-full bg-[#E5E5E0] h-1.5 rounded-full overflow-hidden">
                        <div className="bg-[#171717] h-full rounded-full" style={{ width: `${Math.max(pct, 2)}%` }} />
                      </div>
                      <div className="text-[10px] text-[#737373] flex justify-between">
                        <span>{item.category}</span>
                        <span className="font-mono">{pct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Capacity Telemetry Matrix Table */}
            <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs overflow-hidden">
              <div className="p-4 border-b border-[#E5E5E0] bg-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.crossTenantCapacityMatrix")}</h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.realTimeCapacityUtilizationOperational")}</p>
                </div>

                {/* Tier filter buttons */}
                <div className="flex items-center gap-1.5 bg-[#FAFAF8] p-1 rounded border border-[#E5E5E0] text-[11px]">
                  <span className="text-[#737373] px-2 font-medium">{tx("s.PlatformAdminPortal.activity")}</span>
                  {(['ALL', 'HIGH_ACTIVITY', 'MODERATE', 'IDLE'] as const).map((tier) => (
                    <button
                      key={tier}
                      onClick={() => setAnalyticsFilter(tier)}
                      className={`px-2.5 py-1 rounded font-medium transition-colors ${
                        analyticsFilter === tier
                          ? 'bg-white text-[#171717] shadow-xs border border-[#E5E5E0] font-semibold'
                          : 'text-[#737373] hover:text-[#171717]'
                      }`}
                    >
                      {tier === 'ALL' ? tx("s.PlatformAdminPortal.all") : tier === 'HIGH_ACTIVITY' ? tx("s.PlatformAdminPortal.highActivity") : tier === 'MODERATE' ? tx("s.PlatformAdminPortal.moderate") : tx("s.PlatformAdminPortal.idle")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAF8] text-[#737373] font-semibold text-[11px] uppercase tracking-wider">
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.organisation")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.workspaces")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.seatUtilization")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.employees")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.schedules")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.forecasts")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.ingestedRows")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.lastActive")}</th>
                      <th className="py-3 px-3">{tx("s.PlatformAdminPortal.adoptionTier")}</th>
                      <th className="py-3 px-4 text-end">{tx("s.PlatformAdminPortal.actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0]">
                    {filteredTelemetryTenants.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-[#737373] text-[13px]">{tx("s.PlatformAdminPortal.noTenantsMatchTheCurrent")}</td>
                      </tr>
                    ) : (
                      filteredTelemetryTenants.map((t) => {
                        const userPct = t.userCount > 0 ? Math.round((t.activeUserCount / t.userCount) * 100) : 0;
                        return (
                          <tr key={t.id} className="hover:bg-[#FAFAF8] transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#171717]">{t.displayName || t.name}</div>
                              <div className="text-[11px] text-[#737373] flex items-center gap-1.5 mt-0.5">
                                <span className="font-mono bg-[#F0F0ED] px-1 rounded text-[#525252] font-semibold">{t.code}</span>
                                <span className="text-[#D4D4CF]">|</span>
                                <span>{t.timezone}</span>
                                <span className="text-[#D4D4CF]">|</span>
                                <span>{t.currency}</span>
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <span className="font-mono font-semibold text-[#171717]">{t.workspaceCount}</span>
                              <span className="text-[11px] text-[#737373] ms-1">ws</span>
                            </td>

                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-[#171717]">{t.activeUserCount}</span>
                                <span className="text-[11px] text-[#737373]">/ {t.userCount}</span>
                              </div>
                              <div className="w-20 bg-[#E5E5E0] h-1.5 rounded-full overflow-hidden mt-1">
                                <div className="bg-[#2F7D5A] h-full rounded-full" style={{ width: `${userPct}%` }} />
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <span className="font-mono text-[#171717] font-semibold">{t.employeeCount}</span>
                            </td>

                            <td className="py-3 px-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-semibold text-[#171717]">{t.scheduleCount}</span>
                                {t.publishedScheduleCount > 0 && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-[#EAF5EF] text-[#2F7D5A] border border-[#2F7D5A]/20">
                            {t.publishedScheduleCount} pub
                          </span>
                                )}
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <span className="font-mono text-[#171717]">{t.forecastCount}</span>
                            </td>

                            <td className="py-3 px-3 font-mono text-[12px] text-[#171717]">
                              {t.intervalCount.toLocaleString(loc())}
                            </td>

                            <td className="py-3 px-3 text-[12px] text-[#737373]">
                              <span title={t.lastActiveAt}>{timeAgo(t.lastActiveAt)}</span>
                            </td>

                            <td className="py-3 px-3">
                              {t.statusTier === 'HIGH_ACTIVITY' ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-[#EAF5EF] text-[#2F7D5A] border-[#2F7D5A]/20">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#2F7D5A]" />{tx("s.PlatformAdminPortal.activeScaling")}</span>
                              ) : t.statusTier === 'MODERATE' ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-[#EDF3F8] text-[#4F6F8F] border-[#4F6F8F]/20">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#4F6F8F]" />{tx("s.PlatformAdminPortal.steadyLoad")}</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border bg-[#F5F5F2] text-[#737373] border-[#E5E5E0]">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#A3A39E]" />{tx("s.PlatformAdminPortal.provisionedIdle")}</span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-end">
                              <button
                                onClick={() => {
                                  setSearch(t.code);
                                  setTab('TREE');
                                }}
                                className="text-[12px] text-[#171717] hover:underline font-semibold flex items-center gap-1 ms-auto"
                              >
                                <span>{tx("s.PlatformAdminPortal.viewTree")}</span>
                                
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live Cross-Tenant Audit Ledger Stream */}
            <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs overflow-hidden">
              <div className="p-4 border-b border-[#E5E5E0] bg-white flex items-center justify-between">
                <div>
                  <h3 className="text-[15px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.liveCrossTenantAuditEvent")}</h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.realTimeFeedOfThe")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      platformApi<PlatformAnalyticsData>('/analytics')
                        .then((data) => setAnalyticsData(data))
                        .catch(() => {});
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] text-[11px] font-semibold transition-colors"
                  >{tx("s.PlatformAdminPortal.refreshFeed")}</button>
                </div>
              </div>

              <div className="divide-y divide-[#E5E5E0] max-h-80 overflow-y-auto">
                {(analyticsData?.recentAudit || []).length === 0 ? (
                  <div className="p-6 text-center text-[#737373] text-[13px]">{tx("s.PlatformAdminPortal.noRecentAuditEventsRecorded")}</div>
                ) : (
                  (analyticsData?.recentAudit || []).map((audit) => (
                    <div key={audit.id} className="p-3.5 hover:bg-[#FAFAF8] transition-colors flex items-center justify-between gap-4 text-[12px]">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono text-[10px] text-[#737373] shrink-0 w-16">
                          {timeAgo(audit.at)}
                        </span>
                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-[#F0F0ED] text-[#171717] shrink-0">
                          {audit.tenantCode || audit.tenantName}
                        </span>
                        <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded border border-[#E5E5E0] bg-white shrink-0 text-[#171717]">
                          {audit.action}
                        </span>
                        <div className="truncate text-[#171717]">
                          <span className="font-medium text-[#737373]">{audit.entityType}:</span>{' '}
                          <span className="font-semibold">{audit.entityName || tx("s.PlatformAdminPortal.system")}</span>
                          {audit.diffSummary && (
                            <span className="text-[#737373] text-[11px] ms-2">({audit.diffSummary})</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-[11px] text-[#737373]">
                        <span className="hidden sm:inline">{tx("s.PlatformAdminPortal.by")}{' '}<strong className="text-[#171717]">{audit.actorName}</strong> ({audit.actorRole})</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#FAFAF8] border border-[#E5E5E0]">
                          {audit.source}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Audit and security */}
        {tab === 'SECURITY' && (
          <div className="space-y-6">
            {/* Active & Recent Emergency Resets Ledger */}
            <div className="border border-[#E5E5E0] rounded-lg bg-white shadow-xs overflow-hidden">
              <div className="p-4 border-b border-[#E5E5E0] bg-[#FAFAF8] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-bold text-[#171717] flex items-center gap-2">
                    
                    <span>{tx("s.PlatformAdminPortal.emergencyCredentialResetsAccessRecovery")}</span>
                  </h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.recentHighEntropyRecoveryCredentials")}</p>
                </div>
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-mono text-[#737373] text-[11px]">
                    {emergencyResetsLedger.filter((r) => (r.token_status || (r as any).tokenStatus) === 'ACTIVE').length}{' '}{tx("s.PlatformAdminPortal.activeToken")}{emergencyResetsLedger.filter((r) => (r.token_status || (r as any).tokenStatus) === 'ACTIVE').length !== 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              {emergencyResetsLedger.length === 0 ? (
                <div className="p-8 text-center text-[#737373] text-[13px] bg-white">
                  
                  <div className="font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.noEmergencyResetsOnRecord")}</div>
                  <div className="text-[12px] text-[#737373] mt-1">{tx("s.PlatformAdminPortal.superAdminsCanTriggerInstant")}</div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-[12px]">
                    <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#737373] text-[11px] uppercase tracking-wider">
                      <tr>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.targetAdministrator")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.organisation")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.issuedBy")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.credentialHint")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.issuedAt")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.statusExpiry")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0]">
                      {emergencyResetsLedger.map((r) => {
                        const status = r.token_status || (r as any).tokenStatus;
                        const targetUser = (r as any).username || r.target_username || (r as any).targetUsername || r.user_id || (r as any).userId;
                        const tenantName = r.tenant_name || (r as any).tenantName || 'Unknown Org';
                        const tenantCode = r.tenant_code || (r as any).tenantCode;
                        const createdBy = r.created_by_admin_email || (r as any).createdByAdminEmail || 'Super Admin';
                        const hint = r.temp_password_hint || (r as any).tempPasswordHint || 'One-Time Token';
                        const createdAt = r.created_at || (r as any).createdAt;
                        const expiresAt = r.expires_at || (r as any).expiresAt;

                        return (
                          <tr key={r.id} className="hover:bg-[#FAFAF8] transition-colors">
                            <td className="p-3 font-semibold text-[#171717]">
                              <div className="flex items-center gap-1.5">
                                
                                <span>{targetUser}</span>
                              </div>
                            </td>
                            <td className="p-3">
                              <span className="font-semibold text-[#171717]">{tenantName}</span>
                              {tenantCode && (
                                <span className="ms-1.5 font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#737373]">
                                  {tenantCode}
                                </span>
                              )}
                            </td>
                            <td className="p-3 font-mono text-[#737373] text-[11px]">
                              {createdBy}
                            </td>
                            <td className="p-3 font-mono text-[11px] text-[#171717]">
                              <span className="px-1.5 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0]">
                                {hint}
                              </span>
                            </td>
                            <td className="p-3 text-[#737373] text-[11px] whitespace-nowrap">
                              {createdAt ? new Date(createdAt).toLocaleString(loc()) : tx("s.PlatformAdminPortal.nA")}
                            </td>
                            <td className="p-3">
                              {status === 'ACTIVE' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FFF8EB] border border-[#B35900]/30 text-[#B35900] font-bold text-[10px]">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#B35900] animate-pulse" />{tx("s.PlatformAdminPortal.activePendingUse")}</span>
                              ) : status === 'USED' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EAF5EF] border border-[#2F7D5A]/30 text-[#2F7D5A] font-semibold text-[10px]">{tx("s.PlatformAdminPortal.completedUsed")}</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#737373] font-medium text-[10px]">
                                  EXPIRED
                                </span>
                              )}
                              <div className="text-[10px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.expires")}{' '}{expiresAt ? new Date(expiresAt).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : tx("s.PlatformAdminPortal.nA")}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Root Platform Audit Trail */}
            <div className="border border-[#E5E5E0] rounded-lg bg-white shadow-xs overflow-hidden">
              <div className="p-4 border-b border-[#E5E5E0] bg-[#FAFAF8] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-bold text-[#171717] flex items-center gap-2">
                    
                    <span>{tx("s.PlatformAdminPortal.immutablePlatformRootAuditTrail")}</span>
                  </h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.crossOrganizationEventLogTracking")}</p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#737373] bg-white border border-[#E5E5E0] px-2 py-1 rounded font-mono">{tx("s.PlatformAdminPortal.showing")}{' '}<strong>{(auditData?.items || (auditData as any)?.logs || []).length}</strong> of <strong>{auditData?.stats?.totalEvents ?? 0}</strong> events
                  </span>
                </div>
              </div>

              {/* Action Filter Pills */}
              <div className="p-3 bg-white border-b border-[#E5E5E0] flex items-center gap-2 overflow-x-auto text-[11px]">
                <span className="text-[#737373] font-semibold uppercase text-[10px] tracking-wider shrink-0 me-1">{tx("s.PlatformAdminPortal.quickFilter")}</span>
                {[
                  { label: tx("s.PlatformAdminPortal.allEvents"), value: '' },
                  { label: tx("s.PlatformAdminPortal.signIns"), value: 'SIGN_IN' },
                  { label: tx("s.PlatformAdminPortal.failedLogins"), value: 'SIGN_IN_FAILED' },
                  { label: tx("s.PlatformAdminPortal.newOrganisation"), value: 'PROVISION_ORGANISATION' },
                  { label: tx("s.PlatformAdminPortal.workspaces"), value: 'CREATE_WORKSPACE' },
                  { label: tx("s.PlatformAdminPortal.admins"), value: 'PROVISION_ADMIN' },
                  { label: tx("s.PlatformAdminPortal.emergencyResets"), value: 'EMERGENCY_CREDENTIAL_RESET' },
                ].map((f) => (
                  <button
                    key={f.value}
                    onClick={() => {
                      setAuditActionFilter(f.value);
                      fetchAuditLogs(search, f.value, auditTenantFilter);
                    }}
                    className={`px-2.5 py-1 rounded border text-[11px] font-medium transition-colors shrink-0 ${
                      auditActionFilter === f.value
                        ? 'bg-[#171717] text-white border-[#171717]'
                        : 'bg-white text-[#737373] hover:text-[#171717] border-[#E5E5E0] hover:bg-[#FAFAF8]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {!(auditData?.items || (auditData as any)?.logs)?.length ? (
                <div className="p-12 text-center text-[#737373] text-[13px] bg-white">
                  
                  <div className="font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.noAuditRecordsFound")}</div>
                  <div className="text-[12px] text-[#737373] mt-1">{tx("s.PlatformAdminPortal.noPlatformOperationsMatchYour")}</div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-[12px]">
                    <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#737373] text-[11px] uppercase tracking-wider">
                      <tr>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.timestamp")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.action")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.actorIpAddress")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.targetTenant")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.targetEntity")}</th>
                        <th className="p-3 font-semibold">{tx("s.PlatformAdminPortal.details")}</th>
                        <th className="p-3 font-semibold text-end">{tx("s.PlatformAdminPortal.status")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0]">
                      {(auditData?.items || (auditData as any)?.logs || []).map((log: PlatformAuditItem) => {
                        const adminEmail = log.adminEmail || (log as any).admin_email || 'System';
                        const ipAddr = log.ipAddress || (log as any).ip_address || 'N/A';
                        const tenantName = log.targetTenantName || (log as any).target_tenant_name;
                        const tenantCode = log.targetTenantCode || (log as any).target_tenant_code;
                        const entityType = log.targetEntityType || (log as any).target_entity_type;
                        const entityName = log.targetEntityName || (log as any).target_entity_name;
                        const action = log.action;
                        const status = log.status || 'SUCCESS';
                        const details = log.details || {};

                        // Badge styling by action category
                        let actionBadgeClass = 'bg-[#FAFAF8] text-[#171717] border-[#E5E5E0]';
                        if (action === 'SIGN_IN' || action === 'SIGN_OUT') {
                          actionBadgeClass = 'bg-[#EDF3F8] text-[#4F6F8F] border-[#4F6F8F]/30';
                        } else if (action === 'SIGN_IN_FAILED') {
                          actionBadgeClass = 'bg-[#FDF0EE] text-[#C93B2B] border-[#C93B2B]/30';
                        } else if (action === 'PROVISION_ORGANIZATION' || action === 'CREATE_WORKSPACE') {
                          actionBadgeClass = 'bg-[#EAF5EF] text-[#2F7D5A] border-[#2F7D5A]/30';
                        } else if (action === 'PROVISION_ADMIN') {
                          actionBadgeClass = 'bg-[#F4EFFB] text-[#7A62A8] border-[#7A62A8]/30';
                        } else if (action === 'EMERGENCY_CREDENTIAL_RESET') {
                          actionBadgeClass = 'bg-[#FFF8EB] text-[#B35900] border-[#B35900]/30';
                        } else if (action === 'EMERGENCY_RESET_COMPLETED') {
                          actionBadgeClass = 'bg-[#EAF5EF] text-[#2F7D5A] border-[#2F7D5A]/30';
                        }

                        // Format details summary string
                        let detailSummary = details.description || '';
                        if (!detailSummary) {
                          if (action === 'SIGN_IN') detailSummary = 'Super Admin authenticated via platform portal';
                          else if (action === 'SIGN_IN_FAILED') detailSummary = `Failed credentials attempt: ${details.email || ''}`;
                          else if (action === 'SIGN_OUT') detailSummary = 'Admin signed out of platform session';
                          else if (action === 'EMERGENCY_CREDENTIAL_RESET') detailSummary = `Generated ${details.method || 'credentials'} for admin: ${details.targetUsername || ''}`;
                          else if (action === 'EMERGENCY_RESET_COMPLETED') detailSummary = 'User redeemed reset token and updated permanent password';
                          else if (action === 'CREATE_WORKSPACE') detailSummary = `Created workspace '${details.name || ''}' [${details.code || ''}]`;
                          else if (action === 'PROVISION_ORGANIZATION') detailSummary = `Created organization '${details.name || ''}' [${details.code || ''}]`;
                          else if (action === 'PROVISION_ADMIN') detailSummary = `Created administrator '${details.username || ''}'`;
                          else detailSummary = Object.keys(details).length ? JSON.stringify(details) : 'N/A';
                        }

                        return (
                          <tr key={log.id} className="hover:bg-[#FAFAF8] transition-colors">
                            <td className="p-3 text-[#737373] font-mono text-[11px] whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                
                                <span>{new Date(log.at).toLocaleString(loc())}</span>
                              </div>
                            </td>

                            <td className="p-3">
                              <span className={`inline-block px-2 py-0.5 rounded font-mono font-bold text-[10px] border ${actionBadgeClass}`}>
                                {action}
                              </span>
                            </td>

                            <td className="p-3">
                              <div className="font-semibold text-[#171717]">{adminEmail}</div>
                              <div className="font-mono text-[10px] text-[#737373] mt-0.5 flex items-center gap-1">
                                <span>{tx("s.PlatformAdminPortal.ip")}</span>
                                <span className="bg-[#FAFAF8] px-1 py-0.2 rounded border border-[#E5E5E0]">{ipAddr}</span>
                              </div>
                            </td>

                            <td className="p-3">
                              {tenantName ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-[#171717]">{tenantName}</span>
                                  {tenantCode && (
                                    <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#FAFAF8] border border-[#E5E5E0] text-[#737373]">
                                      {tenantCode}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[#737373] text-[11px] italic">{tx("s.PlatformAdminPortal.globalPlatform")}</span>
                              )}
                            </td>

                            <td className="p-3 text-[11px]">
                              {entityType ? (
                                <div>
                                  <span className="font-medium text-[#737373]">{entityType}:</span>{' '}
                                  <span className="font-semibold text-[#171717]">{entityName || tx("s.PlatformAdminPortal.nA")}</span>
                                </div>
                              ) : (
                                <span className="text-[#737373]">{tx("s.PlatformAdminPortal.nA")}</span>
                              )}
                            </td>

                            <td className="p-3 text-[11px] text-[#171717] max-w-xs truncate" title={detailSummary}>
                              {detailSummary}
                            </td>

                            <td className="p-3 text-end whitespace-nowrap">
                              {status === 'SUCCESS' ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2F7D5A] bg-[#EAF5EF] border border-[#2F7D5A]/30 px-2 py-0.5 rounded">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#2F7D5A]" />
                                  SUCCESS
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#C93B2B] bg-[#FDF0EE] border border-[#C93B2B]/30 px-2 py-0.5 rounded">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#C93B2B]" />
                                  FAILURE
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            LICENSING & ENTITLEMENTS VIEW
        ========================================================================= */}
        {tab === 'LICENSING' && (
          <div className="space-y-6 animate-in fade-in">
            {/* Pending Capacity Requests */}
            {capacityRequests.filter((r: any) => r.status === 'PENDING').length > 0 && (
              <div className="bg-white border border-[#E5E5E0] rounded-lg p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-2.5 w-2.5 rounded-full bg-[#DC2626] animate-pulse" />
                    <h3 className="font-bold text-[15px] text-[#171717]">{tx("s.PlatformAdminPortal.pendingCustomerRequests")}</h3>
                  </div>
                  <span className="text-[11px] font-semibold text-[#DC2626] bg-[#FEF2F2] border border-[#FCA5A5] px-2 py-0.5 rounded-full">
                    {capacityRequests.filter((r: any) => r.status === 'PENDING').length}{' '}{tx("s.PlatformAdminPortal.actionRequired")}</span>
                </div>

                <div className="divide-y divide-[#E5E5E0]">
                  {capacityRequests
                    .filter((r: any) => r.status === 'PENDING')
                    .map((r: any) => (
                      <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[14px] text-[#171717]">{r.tenantName}</span>
                            <span className="font-mono text-[11px] text-[#737373]">({r.tenantCode})</span>
                            <span className="text-[11px] px-2 py-0.5 rounded bg-[#FAFAF8] border border-[#E5E5E0] font-semibold">
                              {r.resourceType === 'PLAN' ? tx("s.PlatformAdminPortal.planChange") : r.resourceType === 'MODULES' ? tx("s.PlatformAdminPortal.modules") : REQUEST_UNITS[r.resourceType] ?? r.resourceType}
                            </span>
                          </div>
                          {r.resourceType === 'PLAN' ? (
                            <div className="text-[12px] text-[#525252] space-y-0.5">
                              <div>{tx("s.PlatformAdminPortal.wantsToMoveFrom")}{' '}<b>{planFor(licenses.find((l: any) => l.tenantId === r.tenantId)?.planTier)?.name || licenses.find((l: any) => l.tenantId === r.tenantId)?.planTier}</b> to <b>{planFor(r.requestedPlan)?.name || r.requestedPlan}</b>{tx("s.PlatformAdminPortal.requestedBy")}{' '}<b>{r.requesterName}</b> ({r.requesterEmail}).
                              </div>
                              {planFor(r.requestedPlan) && (
                                <div className="text-[11px] text-[#737373]">
                                  {planFor(r.requestedPlan)!.name}: {planFor(r.requestedPlan)!.maxUsers.toLocaleString(loc())}{' '}{tx("s.PlatformAdminPortal.users2")}{' '}{planFor(r.requestedPlan)!.maxSites}{' '}{tx("s.PlatformAdminPortal.sites")}{' '}{planFor(r.requestedPlan)!.maxWorkspaces}{' '}{tx("s.PlatformAdminPortal.workspaces2")}{' '}{planFor(r.requestedPlan)!.modules.length} modules, {planFor(r.requestedPlan)!.seatsMax.toLocaleString(loc())} employee seats. The licence key and dates stay.</div>
                              )}
                              {r.preview?.keeps && <div className="text-[11px] text-[#2A7553]">Their extras stay on top of the plan: {r.preview.keeps}.</div>}
                              {r.preview?.startsOn && <div className="text-[11px] text-[#8F6200]">This takes something away, so it starts on {new Date(r.preview.startsOn).toLocaleDateString(loc())}, when their current term ends.</div>}
                            </div>
                          ) : r.resourceType === 'MODULES' ? (
                            <div className="text-[12px] text-[#525252]">{tx("s.PlatformAdminPortal.wants")}{' '}<b>{(r.requestedModules || []).map(moduleName).join(', ')}</b>{tx("s.PlatformAdminPortal.requestedBy")}{' '}<b>{r.requesterName}</b>{' '}{tx("s.PlatformAdminPortal.approvingTurnsThemOnFor", { requesterEmail: r.requesterEmail })}</div>
                          ) : (
                            <div className="text-[12px] text-[#525252]">{tx("s.PlatformAdminPortal.wants")}{' '}<b>+{r.additionalNeeded} {REQUEST_UNITS[r.resourceType]}</b>{' '}{tx("s.PlatformAdminPortal.limitNowWouldBecome", { currentCapacity: r.currentCapacity })}{' '}{r.currentCapacity + (Number(grants[r.id]) || r.additionalNeeded)}{tx("s.PlatformAdminPortal.requestedBy2")}{' '}<b>{r.requesterName}</b>{' '}{tx("s.PlatformAdminPortal.approvingRecordsItAsCustom", { requesterEmail: r.requesterEmail })}</div>
                          )}
                          {r.justification && (
                            <div className="text-[11px] text-[#737373] italic">
                              "{r.justification}"
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            aria-label={tx("s.PlatformAdminPortal.noteTo", { tenantName: r.tenantName })}
                            placeholder={tx("s.PlatformAdminPortal.noteToTheCustomerOptional")}
                            value={decisionNotes[r.id] || ''}
                            onChange={(e) => setDecisionNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                            className="w-56 h-8 px-2 border border-[#E5E5E0] rounded text-[12px] bg-white text-[#171717] placeholder-[#A3A3A3] focus:outline-none focus:border-[#171717]"
                          />
                          {REQUEST_UNITS[r.resourceType] && (
                            <input
                              type="number"
                              min={1}
                              aria-label={tx("s.PlatformAdminPortal.amountToGrantTo", { tenantName: r.tenantName })}
                              title={tx("s.PlatformAdminPortal.howManyToGrantChange")}
                              value={grants[r.id] ?? String(r.additionalNeeded)}
                              onChange={(e) => setGrants((g) => ({ ...g, [r.id]: e.target.value }))}
                              className="w-20 h-8 px-2 border border-[#E5E5E0] rounded text-[12px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                            />
                          )}
                          <button
                            onClick={() => handleDecideRequest(r.id, 'APPROVE')}
                            disabled={busy}
                            className="px-3 py-1.5 bg-[#171717] hover:bg-[#333333] text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors"
                          >
                            {r.resourceType === 'PLAN' ? `Approve and move to ${planFor(r.requestedPlan)?.name || 'the plan'}` : r.resourceType === 'MODULES' ? tx("s.PlatformAdminPortal.approveAndEnable") : tx("s.PlatformAdminPortal.approve")}
                          </button>
                          <button
                            onClick={() => handleDecideRequest(r.id, 'REJECT')}
                            disabled={busy}
                            className="px-3 py-1.5 bg-white hover:bg-[#FAFAF8] text-[#DC2626] border border-[#E5E5E0] rounded text-xs font-semibold transition-colors"
                          >{tx("s.PlatformAdminPortal.reject")}</button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* All Issued Tenant Licenses Table */}
            <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs overflow-hidden">
              <div className="p-4 border-b border-[#E5E5E0] flex items-center justify-between bg-[#FAFAF8]">
                <div>
                  <h3 className="font-bold text-[15px] text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.commercialTenantLicenses", { length: licenses.length })}</h3>
                  <p className="text-[12px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.firstClassEnforceableLicenseObjects")}</p>
                </div>

                <button
                  onClick={() => openIssueLicenseModal()}
                  className="px-3 py-1.5 bg-[#171717] hover:bg-[#333333] text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
                >{tx("s.PlatformAdminPortal.issueLicenseToOrganisation")}</button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[11px] font-semibold text-[#737373] uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.customerTenant")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.licenseKey")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.planEdition")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.employeeCapacity")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.namedUsers")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.status")}</th>
                      <th className="py-3 px-4">{tx("s.PlatformAdminPortal.validUntil")}</th>
                      <th className="py-3 px-4 text-end">{tx("s.PlatformAdminPortal.actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0]">
                    {licenses.map((lic: any) => {
                      const empPercent = lic.maxEmployees > 0
                        ? Math.round(((lic.activeEmployees || 0) / lic.maxEmployees) * 100)
                        : 0;
                      const userPercent = lic.maxUsers > 0
                        ? Math.round(((lic.activeUsers || 0) / lic.maxUsers) * 100)
                        : 0;

                      return (
                        <tr key={lic.id} className="hover:bg-[#FAFAF8] transition-colors">
                          <td className="py-3 px-4">
                            <div className="font-bold text-[13px] text-[#171717]">{lic.tenantName}</div>
                            <div className="font-mono text-[11px] text-[#737373]">{lic.tenantCode}</div>
                          </td>

                          <td className="py-3 px-4 font-mono text-[12px] text-[#525252]">
                            {lic.licenseKey}
                          </td>

                          <td className="py-3 px-4">
                            <span className="font-semibold text-[12px] text-[#171717]">{planFor(lic.planTier)?.name || lic.planTier}</span>
                            <div className="flex flex-wrap gap-1 mt-0.5">
                              {lic.isTrial && <StatusPill tone="warn">{tx("s.PlatformAdminPortal.trial")}</StatusPill>}
                              {(lic.customTerms || planFor(lic.planTier)?.isCustom) && <span title={lic.customReason || tx("s.PlatformAdminPortal.negotiatedTerms")}><StatusPill tone="neutral">{tx("s.PlatformAdminPortal.customTerms")}</StatusPill></span>}
                            </div>
                          </td>

                          <td className="py-3 px-4 min-w-44">
                            <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                              <span>{lic.activeEmployees || 0} / {lic.maxEmployees}</span>
                              <span className={empPercent >= 100 ? 'text-[#DC2626] font-bold' : 'text-[#737373]'}>
                                {empPercent}%
                              </span>
                            </div>
                            <div className="w-full bg-[#E5E5E0] h-1.5 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${empPercent >= 100 ? 'bg-[#DC2626]' : empPercent >= 85 ? 'bg-[#F59E0B]' : 'bg-[#171717]'}`}
                                style={{ width: `${Math.min(100, empPercent)}%` }}
                              />
                            </div>
                          </td>

                          <td className="py-3 px-4 min-w-36">
                            <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                              <span>{lic.activeUsers || 0} / {lic.maxUsers}</span>
                              <span className="text-[#737373]">{userPercent}%</span>
                            </div>
                            <div className="w-full bg-[#E5E5E0] h-1.5 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#525252]"
                                style={{ width: `${Math.min(100, userPercent)}%` }}
                              />
                            </div>
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                lic.status === 'ACTIVE'
                                  ? 'bg-[#DCFCE7] text-[#15803D]'
                                  : lic.status === 'GRACE_PERIOD'
                                  ? 'bg-[#FEF3C7] text-[#B45309]'
                                  : lic.status === 'SUSPENDED'
                                  ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                  : 'bg-[#F5F5F5] text-[#737373]'
                              }`}
                            >
                              {lic.status}
                            </span>
                          </td>

                          <td className="py-3 px-4 text-[#737373] whitespace-nowrap">
                            <div>{lic.endDate ? new Date(lic.endDate).toLocaleDateString(loc()) : tx("s.PlatformAdminPortal.nA")}</div>
                            <div className="text-[10px]">{tx("s.PlatformAdminPortal.dGracePeriod", { gracePeriodDays: lic.gracePeriodDays })}</div>
                          </td>

                          <td className="py-3 px-4 text-end">
                            <button
                              onClick={() => openEditLicenseModal(lic)}
                              className="px-2.5 py-1 text-[11px] font-semibold rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] transition-colors shadow-xs"
                            >{tx("s.PlatformAdminPortal.configureLicense")}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
        </main>
      </div>

      {/* Modal: Issue Commercial License & Plan (Clean White Theme) */}
      {showIssueLicenseModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.issueCommercialLicensePlan")}</h3>
                <p className="text-[11px] text-[#737373] mt-0.5">{tx("s.PlatformAdminPortal.selectACreatedOrganisationAnd")}</p>
              </div>
              <button
                onClick={() => {
                  setShowIssueLicenseModal(false);
                  setCreatedLicenseSummary(null);
                }}
                className="text-[#737373] hover:text-[#171717] text-sm"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdLicenseSummary ? (
              <div className="space-y-4">
                <div className="p-4 bg-[#EAF5EF] border border-[#2F7D5A]/20 rounded-lg space-y-2">
                  <div className="flex items-center gap-2 text-[#2F7D5A] font-bold text-sm">{tx("s.PlatformAdminPortal.commercialLicenseIssuedSuccessfully")}</div>
                  <p className="text-[12px] text-[#171717]">{tx("s.PlatformAdminPortal.theCommercialLicenseAndEnforceable")}</p>
                  <div className="bg-white p-3 rounded border border-[#E5E5E0] font-mono text-xs space-y-1 text-[#171717]">
                    <div><strong>{tx("s.PlatformAdminPortal.organisation2")}</strong> {createdLicenseSummary.org.name} ({createdLicenseSummary.org.code})</div>
                    <div><strong>{tx("s.PlatformAdminPortal.licenseKey2")}</strong> {createdLicenseSummary.license.license_key}</div>
                    <div><strong>{tx("s.PlatformAdminPortal.planTier")}</strong> {createdLicenseSummary.license.plan_tier}</div>
                    <div><strong>{tx("s.PlatformAdminPortal.capacityQuota")}</strong>{' '}{tx("s.PlatformAdminPortal.employeesUsersSites", { max_employees: createdLicenseSummary.license.max_employees, max_users: createdLicenseSummary.license.max_users, max_sites: createdLicenseSummary.license.max_sites })}</div>
                    <div><strong>{tx("s.PlatformAdminPortal.validUntil2")}</strong> {new Date(createdLicenseSummary.license.end_date).toLocaleDateString(loc())}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(createdLicenseSummary.license.license_key);
                      setLicenseCopied(true);
                      setTimeout(() => setLicenseCopied(false), 2000);
                    }}
                    className="px-3 py-1.5 bg-white hover:bg-[#FAFAF8] text-xs font-semibold text-[#171717] rounded border border-[#E5E5E0] flex items-center gap-1.5 shadow-xs"
                  >
                     {licenseCopied ? tx("s.PlatformAdminPortal.copiedLicenseKey") : tx("s.PlatformAdminPortal.copyLicenseKey")}
                  </button>
                </div>
                <div className="flex justify-end">
                  <button
                    onClick={() => {
                      setCreatedLicenseSummary(null);
                      setShowIssueLicenseModal(false);
                    }}
                    className="px-4 py-2 bg-[#171717] hover:bg-[#333333] text-white font-semibold text-xs rounded transition-colors"
                  >{tx("s.PlatformAdminPortal.done")}</button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleIssueLicense} className="space-y-3.5 text-xs">
                {/* 1. Organisation Selection - Selected from Dropdown only (Only Unlicensed) */}
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.organisationName")}{' '}<span className="text-[#DC2626]">*</span>
                  </label>
                  {unlicensedOrgs.length > 0 ? (
                    <>
                      <select
                        required
                        value={issueLicenseForm.tenantId}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, tenantId: e.target.value })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-semibold focus:outline-none focus:border-[#171717]"
                      >
                        <option value="" disabled>{tx("s.PlatformAdminPortal.selectCreatedOrganisation")}</option>
                        {unlicensedOrgs.map((org) => (
                          <option key={org.id} value={org.id}>
                            {org.name} ({org.code})
                          </option>
                        ))}
                      </select>
                      <span className="text-[11px] text-[#737373] mt-1 block">{tx("s.PlatformAdminPortal.showingUnlicensedOrganisation", { length: unlicensedOrgs.length })}{unlicensedOrgs.length !== 1 ? 's' : ''}. Once a license is created, the organisation is enrolled in the active license directory and excluded from this creation list.
                      </span>
                    </>
                  ) : (
                    <div className="p-3 bg-[#FAFAF8] rounded border border-[#E5E5E0] space-y-1">
                      <div className="flex items-center gap-2 text-[#2F7D5A] font-bold text-xs">{tx("s.PlatformAdminPortal.allOrganisationsCurrentlyHaveActive")}</div>
                      <p className="text-[11px] text-[#737373]">{tx("s.PlatformAdminPortal.everyCreatedOrganisationHasAlready")}{' '}<strong>{tx("s.PlatformAdminPortal.configureLicense2")}</strong>{' '}{tx("s.PlatformAdminPortal.inTheTableBelow")}</p>
                    </div>
                  )}
                </div>

                {/* Selected Org Context Info */}
                {(() => {
                  const selectedOrg = organizations.find((o) => o.id === issueLicenseForm.tenantId);
                  const existingLic = licenses.find((l) => l.tenantId === issueLicenseForm.tenantId);
                  if (!selectedOrg) return null;
                  return (
                    <div className="p-2.5 bg-[#FAFAF8] rounded border border-[#E5E5E0] flex items-center justify-between text-[11px]">
                      <div>
                        <span className="font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.selected")}{' '}</span>
                        <span className="text-[#525252]">{selectedOrg.name}</span>
                        <span className="ms-1.5 font-mono px-1.5 py-0.5 rounded bg-white border border-[#E5E5E0] text-[10px]">{selectedOrg.code}</span>
                      </div>
                      <div className="text-[#737373]">
                        {existingLic ? (
                          <span className="text-[#2F7D5A] font-semibold">{tx("s.PlatformAdminPortal.activeLicense", { licenseKey: existingLic.licenseKey })}</span>
                        ) : (
                          <span>{tx("s.PlatformAdminPortal.noActiveLicense")}</span>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* 2. Plan Tier Selection */}
                <div className="p-3.5 bg-[#FAFAF8] rounded-lg border border-[#E5E5E0] space-y-3">
                  <span className="block text-[11px] font-bold uppercase text-[#171717] tracking-wider">{tx("s.PlatformAdminPortal.commercialPlanQuotas")}</span>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.commercialPlan")}</label>
                      <select
                        value={issueLicenseForm.planTier}
                        onChange={(e) => {
                          const pl = planFor(e.target.value);
                          setIssueLicenseForm((prev) => ({
                            ...prev,
                            planTier: e.target.value,
                            customReason: '',
                            ...(pl ? { maxEmployees: pl.seatsMax, maxUsers: pl.maxUsers, maxSites: pl.maxSites, maxWorkspaces: pl.maxWorkspaces, gracePeriodDays: pl.gracePeriodDays, modules: modulesOf(pl.modules) } : {}),
                          }));
                        }}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                      >
                        {catalogue.filter((x) => x.status === 'ACTIVE' || x.code === issueLicenseForm.planTier).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.employeeCapacityLimit")}</label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={issueLicenseForm.maxEmployees}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, maxEmployees: Number(e.target.value) })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                  </div>

                  {planDiffers(issueLicenseForm) && (
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.theseLimitsDifferFromThe")}{' '}{planFor(issueLicenseForm.planTier)?.name}{' '}{tx("s.PlatformAdminPortal.planWhy")}</label>
                      <input
                        type="text"
                        required
                        value={issueLicenseForm.customReason}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, customReason: e.target.value })}
                        placeholder={tx("s.PlatformAdminPortal.recordedOnTheLicenceAs")}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.namedUsers")}</label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={issueLicenseForm.maxUsers}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, maxUsers: Number(e.target.value) })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.maxSites")}</label>
                      <input
                        type="number"
                        min="1"
                        value={issueLicenseForm.maxSites}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, maxSites: Number(e.target.value) })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.maxWorkspaces")}</label>
                      <input
                        type="number"
                        min="1"
                        value={issueLicenseForm.maxWorkspaces}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, maxWorkspaces: Number(e.target.value) })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.validUntil")}</label>
                      <input
                        type="date"
                        value={issueLicenseForm.endDate}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, endDate: e.target.value })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#737373] text-[11px] font-semibold mb-1">{tx("s.PlatformAdminPortal.gracePeriodDays")}</label>
                      <input
                        type="number"
                        min="0"
                        value={issueLicenseForm.gracePeriodDays}
                        onChange={(e) => setIssueLicenseForm({ ...issueLicenseForm, gracePeriodDays: Number(e.target.value) })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Module Entitlements */}
                <div className="p-3.5 bg-[#FAFAF8] rounded-lg border border-[#E5E5E0] space-y-2">
                  <span className="block text-[11px] font-bold uppercase text-[#171717] tracking-wider">{tx("s.PlatformAdminPortal.featureModuleEntitlements")}</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                    {[
                      { key: 'FORECASTING', label: tx("s.PlatformAdminPortal.forecasting") },
                      { key: 'SCHEDULING', label: tx("s.PlatformAdminPortal.scheduling") },
                      { key: 'INTRADAY', label: tx("s.PlatformAdminPortal.intradayManagement") },
                      { key: 'ADHERENCE', label: tx("s.PlatformAdminPortal.realTimeAdherence") },
                      { key: 'TIME_OFF', label: tx("s.PlatformAdminPortal.timeOffLeave") },
                      { key: 'SHIFT_BIDDING', label: tx("s.PlatformAdminPortal.shiftBidding") },
                      { key: 'EMPLOYEE_SELF_SERVICE', label: tx("s.PlatformAdminPortal.selfService") },
                      { key: 'REPORTING', label: tx("s.PlatformAdminPortal.reportingAnalytics") },
                      { key: 'AI_COPILOT', label: tx("s.PlatformAdminPortal.aiWfmCopilot") },
                    ].map((m) => (
                      <label key={m.key} className="flex items-center gap-2 p-1.5 rounded hover:bg-white cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={!!issueLicenseForm.modules[m.key]}
                          onChange={(e) => {
                            const isChecked = e.target.checked;
                            setIssueLicenseForm({
                              ...issueLicenseForm,
                              modules: {
                                ...issueLicenseForm.modules,
                                [m.key]: isChecked,
                              },
                            });
                          }}
                          className="rounded border-[#E5E5E0] text-[#171717] focus:ring-0"
                        />
                        <span className="text-[11px] font-medium text-[#171717]">{m.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                  <button
                    type="button"
                    onClick={() => setShowIssueLicenseModal(false)}
                    className="px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold transition-colors"
                  >{tx("s.PlatformAdminPortal.cancel")}</button>
                  <button
                    type="submit"
                    disabled={busy || !issueLicenseForm.tenantId || unlicensedOrgs.length === 0}
                    className="px-4 py-1.5 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded text-[12px] disabled:opacity-50 transition-colors shadow-xs"
                  >
                    {busy ? tx("s.PlatformAdminPortal.issuing") : tx("s.PlatformAdminPortal.issueCommercialLicense")}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal: Edit License & Entitlements */}
      {showEditLicenseModal && selectedLicenseForEdit && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.configureLicense3", { tenantName: selectedLicenseForEdit.tenantName })}</h3>
                <p className="text-[11px] text-[#737373] font-mono">{selectedLicenseForEdit.licenseKey}</p>
              </div>
              <button onClick={() => setShowEditLicenseModal(false)} className="text-[#737373] hover:text-[#171717] text-sm"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleSaveLicenseEdit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.plan")}</label>
                  <select
                    value={editLicenseForm.planTier}
                    onChange={(e) => {
                      const pl = planFor(e.target.value);
                      setEditLicenseForm({ ...editLicenseForm, planTier: e.target.value, customReason: '', ...(pl ? { maxEmployees: pl.seatsMax, maxUsers: pl.maxUsers, maxSites: pl.maxSites, maxWorkspaces: pl.maxWorkspaces, gracePeriodDays: pl.gracePeriodDays, modules: modulesOf(pl.modules) } : {}) });
                    }}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  >
                    {catalogue.filter((x) => x.status === 'ACTIVE' || x.code === editLicenseForm.planTier).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.licenseStatus")}</label>
                  <select
                    value={editLicenseForm.status}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, status: e.target.value })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="GRACE_PERIOD">GRACE_PERIOD</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="EXPIRED">EXPIRED</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.employeeCapacityActiveAgents")}</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={editLicenseForm.maxEmployees}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, maxEmployees: Number(e.target.value) })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                  />
                  <span className="text-[10px] text-[#737373]">{tx("s.PlatformAdminPortal.currentActive")}{' '}{selectedLicenseForEdit.activeEmployees || 0}</span>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.namedUsersLimit")}</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={editLicenseForm.maxUsers}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, maxUsers: Number(e.target.value) })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                  />
                  <span className="text-[10px] text-[#737373]">{tx("s.PlatformAdminPortal.currentActive")}{' '}{selectedLicenseForEdit.activeUsers || 0}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.expirationDate")}</label>
                  <input
                    type="date"
                    value={editLicenseForm.endDate}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, endDate: e.target.value })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.gracePeriodDays")}</label>
                  <input
                    type="number"
                    min="0"
                    value={editLicenseForm.gracePeriodDays}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, gracePeriodDays: Number(e.target.value) })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-2">{tx("s.PlatformAdminPortal.enabledModules")}</label>
                <div className="grid grid-cols-2 gap-2 border border-[#E5E5E0] p-3 rounded bg-[#FAFAF8]">
                  {[
                    ['FORECASTING', tx("s.PlatformAdminPortal.forecastingEngine")],
                    ['SCHEDULING', tx("s.PlatformAdminPortal.automatedScheduling")],
                    ['INTRADAY', tx("s.PlatformAdminPortal.intradayRta")],
                    ['ADHERENCE', tx("s.PlatformAdminPortal.realTimeAdherence")],
                    ['TIME_OFF', tx("s.PlatformAdminPortal.timeOffManagement")],
                    ['SHIFT_BIDDING', tx("s.PlatformAdminPortal.shiftBiddingSwaps")],
                    ['EMPLOYEE_SELF_SERVICE', tx("s.PlatformAdminPortal.employeeSelfService")],
                    ['REPORTING', tx("s.PlatformAdminPortal.reportingAnalytics")],
                    ['AI_COPILOT', tx("s.PlatformAdminPortal.aiWfmCopilot")],
                  ].map(([code, label]) => (
                    <label key={code} className="flex items-center gap-2 cursor-pointer text-[12px] text-[#171717]">
                      <input
                        type="checkbox"
                        checked={!!editLicenseForm.modules?.[code]}
                        onChange={(e) =>
                          setEditLicenseForm({
                            ...editLicenseForm,
                            modules: {
                              ...editLicenseForm.modules,
                              [code]: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-[#E5E5E0] text-[#171717] focus:ring-0"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {planDiffers(editLicenseForm) && (
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.theseLimitsDifferFromThe")}{' '}{planFor(editLicenseForm.planTier)?.name}{' '}{tx("s.PlatformAdminPortal.planWhy")}</label>
                  <input
                    type="text"
                    required
                    value={editLicenseForm.customReason}
                    onChange={(e) => setEditLicenseForm({ ...editLicenseForm, customReason: e.target.value })}
                    placeholder={tx("s.PlatformAdminPortal.recordedOnTheLicenceAs")}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setShowEditLicenseModal(false)}
                  className="px-3 py-1.5 border border-[#E5E5E0] text-[#737373] hover:text-[#171717] rounded text-xs"
                >{tx("s.PlatformAdminPortal.cancel")}</button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 bg-[#171717] hover:bg-[#333333] text-white font-semibold text-xs rounded transition-colors"
                >
                  {busy ? tx("s.PlatformAdminPortal.saving") : tx("s.PlatformAdminPortal.saveLicenseChanges")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Organisation Workspaces (Clean White Theme) */}
      {selectedOrgForWs && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.workspacesIn", { name: selectedOrgForWs.name })}</h3>
                <p className="text-[#737373] text-[12px] mt-0.5">{tx("s.PlatformAdminPortal.allWorkspacesWithinThisOrganisation")}</p>
              </div>
              <button onClick={() => setSelectedOrgForWs(null)} className="text-[#737373] hover:text-[#171717] text-sm"><X className="w-4 h-4" /></button>
            </div>

            {/* Workspaces list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#171717] text-[13px]">{tx("s.PlatformAdminPortal.existingWorkspaces", { length: orgWorkspaces.length })}</span>
                {!showAddWsForm && (
                  <button
                    onClick={() => setShowAddWsForm(true)}
                    className="flex items-center gap-1 px-2.5 py-1 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded text-[12px] transition-colors shadow-xs"
                  >{tx("s.PlatformAdminPortal.addWorkspace")}</button>
                )}
              </div>

              {showAddWsForm && (
                <form onSubmit={handleCreateWorkspace} className="p-3.5 bg-[#FAFAF8] rounded-lg border border-[#E5E5E0] space-y-3">
                  <div className="font-semibold text-[#171717] text-[13px]">{tx("s.PlatformAdminPortal.createNewWorkspaceIn", { code: selectedOrgForWs.code })}</div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#737373] mb-1">{tx("s.PlatformAdminPortal.name")}</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Backoffice & Support"
                        value={newWsForm.name}
                        onChange={(e) => {
                          const name = e.target.value;
                          const code = name.replace(/[^A-Za-z0-9]/g, '_').slice(0, 16).toUpperCase();
                          setNewWsForm((prev) => ({
                            ...prev,
                            name,
                            code: prev.code ? prev.code : code,
                            slug: name.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 30),
                          }));
                        }}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#737373] mb-1">{tx("s.PlatformAdminPortal.code")}</label>
                      <input
                        type="text"
                        required
                        value={newWsForm.code}
                        onChange={(e) => setNewWsForm({ ...newWsForm, code: e.target.value.toUpperCase() })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] font-mono focus:outline-none focus:border-[#171717]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#737373] mb-1">{tx("s.PlatformAdminPortal.timezone")}</label>
                      <ZoneSelect value={newWsForm.timezone} onChange={(z) => setNewWsForm({ ...newWsForm, timezone: z })} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#737373] mb-1">{tx("s.PlatformAdminPortal.currency")}</label>
                      <select
                        value={newWsForm.currency}
                        onChange={(e) => setNewWsForm({ ...newWsForm, currency: e.target.value })}
                        className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                      >
                        {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddWsForm(false)}
                      className="px-2.5 py-1 bg-white border border-[#E5E5E0] text-[#171717] rounded text-[12px] font-semibold transition-colors"
                    >{tx("s.PlatformAdminPortal.cancel")}</button>
                    <button
                      type="submit"
                      disabled={busy || !newWsForm.name || !newWsForm.code}
                      className="px-3 py-1 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded text-[12px] disabled:opacity-50 transition-colors shadow-xs"
                    >
                      {busy ? tx("s.PlatformAdminPortal.saving") : tx("s.PlatformAdminPortal.createWorkspace")}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
                <table className="w-full text-start text-[13px]">
                  <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#737373] text-[11px] uppercase tracking-wider">
                    <tr>
                      <th className="p-2.5 font-semibold">{tx("s.PlatformAdminPortal.workspace")}</th>
                      <th className="p-2.5 font-semibold">{tx("s.PlatformAdminPortal.codeSlug")}</th>
                      <th className="p-2.5 font-semibold">{tx("s.PlatformAdminPortal.status")}</th>
                      <th className="p-2.5 font-semibold">{tx("s.PlatformAdminPortal.members")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-[#171717]">
                    {orgWorkspaces.map((w) => (
                      <tr key={w.id} className="hover:bg-[#FAFAF8] transition-colors">
                        <td className="p-2.5 font-semibold text-[#171717]">
                          <div className="flex items-center gap-1.5">
                            {w.name}
                            {(w.isDefault ?? w.is_default) && (
                              <span className="text-[10px] bg-[#EDF3F8] text-[#4F6F8F] border border-[#4F6F8F]/20 px-1.5 py-0.5 rounded font-mono font-semibold">
                                DEFAULT
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 font-mono text-[#171717]">
                          {w.code} <span className="text-[#737373] text-[11px]">({w.slug})</span>
                        </td>
                        <td className="p-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            w.status === 'ACTIVE'
                              ? 'bg-[#EAF5EF] text-[#2F7D5A] border-[#2F7D5A]/20'
                              : 'bg-[#FAFAF8] text-[#737373] border-[#E5E5E0]'
                          }`}>
                            {w.status}
                          </span>
                        </td>
                        <td className="p-2.5 text-[#171717] font-mono">{w.memberCount ?? w.member_count ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[#E5E5E0]">
              <button
                onClick={() => setSelectedOrgForWs(null)}
                className="px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold transition-colors"
              >{tx("s.PlatformAdminPortal.close")}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Organisation Administrator (Clean White Theme) */}
      {selectedOrgForAdmin && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-md w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.provisionAdminFor", { name: selectedOrgForAdmin.name })}</h3>
                <p className="text-[#737373] text-[12px] mt-0.5">{tx("s.PlatformAdminPortal.grantsFullWfmAdminRole", { code: selectedOrgForAdmin.code })}</p>
              </div>
              <button onClick={() => setSelectedOrgForAdmin(null)} className="text-[#737373] hover:text-[#171717] text-sm"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleCreateAdmin} className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.username")}</label>
                <input
                  type="text"
                  required
                  value={newAdminForm.username}
                  onChange={(e) => setNewAdminForm({ ...newAdminForm, username: e.target.value })}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.passwordMin8Characters")}</label>
                <PasswordInput
                  
                  required
                  minLength={8}
                  value={newAdminForm.password}
                  onChange={(e) => setNewAdminForm({ ...newAdminForm, password: e.target.value })}
                  placeholder={tx("s.PlatformAdminPortal.enterPassword")}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.displayName")}</label>
                <input
                  type="text"
                  value={newAdminForm.displayName}
                  onChange={(e) => setNewAdminForm({ ...newAdminForm, displayName: e.target.value })}
                  placeholder={tx("s.PlatformAdminPortal.eGJohnDoe")}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.emailOptional")}</label>
                <input
                  type="email"
                  value={newAdminForm.email}
                  onChange={(e) => setNewAdminForm({ ...newAdminForm, email: e.target.value })}
                  placeholder={tx("s.PlatformAdminPortal.adminOrganisationCom")}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setSelectedOrgForAdmin(null)}
                  className="px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold transition-colors"
                >{tx("s.PlatformAdminPortal.cancel")}</button>
                <button
                  type="submit"
                  disabled={busy || !newAdminForm.username || !newAdminForm.password}
                  className="px-4 py-1.5 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded text-[12px] disabled:opacity-50 transition-colors shadow-xs"
                >
                  {busy ? tx("s.PlatformAdminPortal.creating") : tx("s.PlatformAdminPortal.provisionAdmin")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Organisation Settings (Clean White Theme) */}
      {selectedOrgForEdit && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-2xl w-full p-6 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <h3 className="text-[16px] font-bold text-[#171717] flex items-center gap-2">{tx("s.PlatformAdminPortal.editOrganisation", { code: selectedOrgForEdit.code })}</h3>
              <button onClick={() => setSelectedOrgForEdit(null)} className="text-[#737373] hover:text-[#171717] text-sm"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleSaveOrgEdit} className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.displayName")}</label>
                <input
                  type="text"
                  required
                  value={editOrgForm.displayName}
                  onChange={(e) => setEditOrgForm({ ...editOrgForm, displayName: e.target.value })}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.legalName")}</label>
                <input
                  type="text"
                  value={editOrgForm.legalName}
                  onChange={(e) => setEditOrgForm({ ...editOrgForm, legalName: e.target.value })}
                  className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.timezone")}</label>
                  <ZoneSelect value={editOrgForm.timezone} onChange={(z) => setEditOrgForm({ ...editOrgForm, timezone: z })} />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.currency")}</label>
                  <select
                    value={editOrgForm.currency}
                    onChange={(e) => setEditOrgForm({ ...editOrgForm, currency: e.target.value })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  >
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.contactName")}</label>
                  <input
                    type="text"
                    value={editOrgForm.contactName}
                    onChange={(e) => setEditOrgForm({ ...editOrgForm, contactName: e.target.value })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.contactEmail")}</label>
                  <input
                    type="email"
                    value={editOrgForm.contactEmail}
                    onChange={(e) => setEditOrgForm({ ...editOrgForm, contactEmail: e.target.value })}
                    className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
                  />
                </div>
              </div>

              <div className="text-[12px] font-semibold text-[#737373] uppercase tracking-wider pt-2">{tx("s.PlatformAdminPortal.company")}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.country")}</label>
                  <input type="text" placeholder="" value={editOrgForm.country} onChange={(e) => setEditOrgForm({ ...editOrgForm, country: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.industry")}</label>
                  <input type="text" placeholder="" value={editOrgForm.industry} onChange={(e) => setEditOrgForm({ ...editOrgForm, industry: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.companySize")}</label>
                  <input type="text" placeholder="" value={editOrgForm.companySize} onChange={(e) => setEditOrgForm({ ...editOrgForm, companySize: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.registrationOrTaxNumber")}</label>
                  <input type="text" placeholder="" value={editOrgForm.registrationId} onChange={(e) => setEditOrgForm({ ...editOrgForm, registrationId: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.website")}</label>
                  <input type="text" placeholder="https://" value={editOrgForm.website} onChange={(e) => setEditOrgForm({ ...editOrgForm, website: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
              </div>

              <div className="text-[12px] font-semibold text-[#737373] uppercase tracking-wider pt-2">{tx("s.PlatformAdminPortal.moreContacts")}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.contactPhone")}</label>
                  <input type="text" placeholder="" value={editOrgForm.contactPhone} onChange={(e) => setEditOrgForm({ ...editOrgForm, contactPhone: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div />
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.billingContactName")}</label>
                  <input type="text" placeholder="" value={editOrgForm.billingContactName} onChange={(e) => setEditOrgForm({ ...editOrgForm, billingContactName: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.billingContactEmail")}</label>
                  <input type="email" placeholder="" value={editOrgForm.billingContactEmail} onChange={(e) => setEditOrgForm({ ...editOrgForm, billingContactEmail: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.securityContactName")}</label>
                  <input type="text" placeholder="" value={editOrgForm.securityContactName} onChange={(e) => setEditOrgForm({ ...editOrgForm, securityContactName: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.securityContactEmail")}</label>
                  <input type="email" placeholder="" value={editOrgForm.securityContactEmail} onChange={(e) => setEditOrgForm({ ...editOrgForm, securityContactEmail: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
              </div>

              <div className="text-[12px] font-semibold text-[#737373] uppercase tracking-wider pt-2">{tx("s.PlatformAdminPortal.registeredAddress")}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.line1")}</label>
                  <input type="text" placeholder="" value={editOrgForm.addr1} onChange={(e) => setEditOrgForm({ ...editOrgForm, addr1: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.line2")}</label>
                  <input type="text" placeholder="" value={editOrgForm.addr2} onChange={(e) => setEditOrgForm({ ...editOrgForm, addr2: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.city")}</label>
                  <input type="text" placeholder="" value={editOrgForm.city} onChange={(e) => setEditOrgForm({ ...editOrgForm, city: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.stateOrRegion")}</label>
                  <input type="text" placeholder="" value={editOrgForm.state} onChange={(e) => setEditOrgForm({ ...editOrgForm, state: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.postalCode")}</label>
                  <input type="text" placeholder="" value={editOrgForm.postalCode} onChange={(e) => setEditOrgForm({ ...editOrgForm, postalCode: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
              </div>
              <label className="flex items-center gap-2 text-[13px] text-[#171717]">
                <input type="checkbox" checked={editOrgForm.billingSame} onChange={(e) => setEditOrgForm({ ...editOrgForm, billingSame: e.target.checked })} />{tx("s.PlatformAdminPortal.billingAddressIsTheSame")}</label>
              {!editOrgForm.billingSame && (
                <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.billingLine1")}</label>
                  <input type="text" placeholder="" value={editOrgForm.bAddr1} onChange={(e) => setEditOrgForm({ ...editOrgForm, bAddr1: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.billingLine2")}</label>
                  <input type="text" placeholder="" value={editOrgForm.bAddr2} onChange={(e) => setEditOrgForm({ ...editOrgForm, bAddr2: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.city")}</label>
                  <input type="text" placeholder="" value={editOrgForm.bCity} onChange={(e) => setEditOrgForm({ ...editOrgForm, bCity: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.stateOrRegion")}</label>
                  <input type="text" placeholder="" value={editOrgForm.bState} onChange={(e) => setEditOrgForm({ ...editOrgForm, bState: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.postalCode")}</label>
                  <input type="text" placeholder="" value={editOrgForm.bPostalCode} onChange={(e) => setEditOrgForm({ ...editOrgForm, bPostalCode: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                </div>
              )}

              <div className="text-[12px] font-semibold text-[#737373] uppercase tracking-wider pt-2">{tx("s.PlatformAdminPortal.internal")}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.accountOwner")}</label>
                  <input type="text" placeholder="" value={editOrgForm.accountOwner} onChange={(e) => setEditOrgForm({ ...editOrgForm, accountOwner: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.contractOrPoReference")}</label>
                  <input type="text" placeholder="" value={editOrgForm.contractRef} onChange={(e) => setEditOrgForm({ ...editOrgForm, contractRef: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#171717] mb-1">{tx("s.PlatformAdminPortal.notes")}</label>
                <textarea rows={3} value={editOrgForm.internalNotes} onChange={(e) => setEditOrgForm({ ...editOrgForm, internalNotes: e.target.value })} className="w-full p-2 border border-[#E5E5E0] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717]" />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setSelectedOrgForEdit(null)}
                  className="px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold transition-colors"
                >{tx("s.PlatformAdminPortal.cancel")}</button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded text-[12px] disabled:opacity-50 transition-colors shadow-xs"
                >
                  {busy ? tx("s.PlatformAdminPortal.saving") : tx("s.PlatformAdminPortal.saveSettings")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Emergency Credential Reset */}
      {inviteTarget && (
        <InviteDialog target={inviteTarget} onClose={() => setInviteTarget(null)}
          send={() => platformApi<Invite>(`/organizations/${inviteTarget.orgId}/admin/${inviteTarget.userId}/invite`, { method: 'POST', body: '{}' })} />
      )}

      {showEmergencyResetModal && targetAdminForReset && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E5E5E0] pb-3">
              <div className="flex items-center gap-2">
                <div>
                  <h3 className="text-[16px] font-bold text-[#171717]">{tx("s.PlatformAdminPortal.emergencyCredentialReset")}</h3>
                  <p className="text-[12px] text-[#737373]">{tx("s.PlatformAdminPortal.accessRecoveryForOrganisationAdministrat")}</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowEmergencyResetModal(false);
                  setTargetAdminForReset(null);
                  setResetResult(null);
                }}
                className="text-[#737373] hover:text-[#171717] text-sm"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetResult ? (
              <div className="space-y-4">
                <div className="p-4 bg-[#EAF5EF] border border-[#2F7D5A]/20 rounded-lg space-y-3">
                  <div className="flex items-center gap-2 text-[#2F7D5A] font-bold text-sm">
                    
                    <span>{tx("s.PlatformAdminPortal.emergencyRecoveryCredentialsGenerated")}</span>
                  </div>
                  <p className="text-[12px] text-[#171717]">{tx("s.PlatformAdminPortal.theAdministratorAccountStatusHas")}{' '}<strong>ACTIVE</strong>. When they sign in, they will be required to choose a new permanent password.
                  </p>

                  <div className="bg-white p-3 rounded border border-[#E5E5E0] text-[12px] space-y-1.5 text-[#171717]">
                    <div>
                      <span className="text-[#737373]">{tx("s.PlatformAdminPortal.targetUser")}</span>{' '}
                      <strong>{resetResult.user.username}</strong>
                      {resetResult.user.email && ` (${resetResult.user.email})`}
                    </div>
                    <div>
                      <span className="text-[#737373]">{tx("s.PlatformAdminPortal.organisation2")}</span>{' '}
                      <strong>{resetResult.user.tenantName}</strong> [{resetResult.user.tenantCode}]
                    </div>
                    <div>
                      <span className="text-[#737373]">{tx("s.PlatformAdminPortal.validity")}</span>{' '}
                      <span className="font-mono text-[#B35900] font-semibold">{tx("s.PlatformAdminPortal.validFor24Hours")}</span>
                    </div>
                  </div>

                  {resetResult.method !== 'TEMPORARY_PASSWORD' && (
                    <p role="status" className={`text-[12px] font-semibold ${resetResult.email?.sent ? 'text-[#2F7D5A]' : 'text-[#8F6200]'}`}>
                      {resetResult.email?.sent ? tx("s.PlatformAdminPortal.resetLinkEmailedTo", { email: resetResult.user.email ?? '' })
                        : resetResult.email ? tx("s.PlatformAdminPortal.resetLinkNotEmailed", { error: resetResult.email.error ?? '' })
                          : tx("s.PlatformAdminPortal.resetLinkNoAddress")}
                    </p>
                  )}

                  {resetResult.temporaryPassword && (
                    <div className="bg-white p-3 rounded border border-[#E5E5E0] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#737373] uppercase tracking-wider">
                        <span>{tx("s.PlatformAdminPortal.temporaryOneTimePassword")}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(resetResult.temporaryPassword!);
                            setResetCopied('PWD');
                            setTimeout(() => setResetCopied(null), 2000);
                          }}
                          className="text-[#171717] hover:underline flex items-center gap-1 font-sans capitalize font-semibold"
                        >
                          
                          {resetCopied === 'PWD' ? tx("s.PlatformAdminPortal.copied") : tx("s.PlatformAdminPortal.copyPassword")}
                        </button>
                      </div>
                      <div className="font-mono text-[14px] font-bold text-[#171717] bg-[#FAFAF8] p-2 rounded border border-[#E5E5E0] select-all">
                        {resetResult.temporaryPassword}
                      </div>
                      <p className="text-[11px] text-[#737373]">{tx("s.PlatformAdminPortal.instructTheAdminToSign")}</p>
                    </div>
                  )}

                  {resetResult.resetUrl && (
                    <div className="bg-white p-3 rounded border border-[#E5E5E0] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#737373] uppercase tracking-wider">
                        <span>{tx("s.PlatformAdminPortal.directPasswordResetLink")}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(resetResult.resetUrl!);
                            setResetCopied('LINK');
                            setTimeout(() => setResetCopied(null), 2000);
                          }}
                          className="text-[#171717] hover:underline flex items-center gap-1 font-sans capitalize font-semibold"
                        >
                          
                          {resetCopied === 'LINK' ? tx("s.PlatformAdminPortal.copied") : tx("s.PlatformAdminPortal.copyLink")}
                        </button>
                      </div>
                      <div className="font-mono text-[11px] text-[#171717] bg-[#FAFAF8] p-2 rounded border border-[#E5E5E0] break-all select-all">
                        {resetResult.resetUrl}
                      </div>
                      <p className="text-[11px] text-[#737373]">{tx("s.PlatformAdminPortal.oneClickRedemptionUrlAdmin")}</p>
                    </div>
                  )}

                  <div className="pt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const text = [
                          `[WFM PLATFORM EMERGENCY ACCESS RECOVERY]`,
                          `Organisation: ${resetResult.user.tenantName} (${resetResult.user.tenantCode})`,
                          `Username: ${resetResult.user.username}`,
                          resetResult.temporaryPassword ? `Temporary Password: ${resetResult.temporaryPassword}` : null,
                          resetResult.resetUrl ? `Direct Reset URL: ${resetResult.resetUrl}` : null,
                          `Expires: Valid for 24 hours`,
                          `Note: You will be required to change your password immediately upon signing in.`,
                        ].filter(Boolean).join('\n');
                        navigator.clipboard.writeText(text);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="px-3 py-1.5 bg-white hover:bg-[#FAFAF8] text-xs font-semibold text-[#171717] rounded border border-[#E5E5E0] flex items-center gap-1.5 shadow-xs"
                    >
                      
                      <span>{copied ? tx("s.PlatformAdminPortal.allDetailsCopied") : tx("s.PlatformAdminPortal.copyAllRecoveryDetails")}</span>
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    onClick={() => {
                      setShowEmergencyResetModal(false);
                      setTargetAdminForReset(null);
                      setResetResult(null);
                    }}
                    className="px-4 py-2 bg-[#171717] hover:bg-[#333333] text-white font-semibold text-xs rounded transition-colors"
                  >{tx("s.PlatformAdminPortal.done")}</button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* Admin info card */}
                <div className="p-3 bg-[#FAFAF8] rounded border border-[#E5E5E0] space-y-1 text-[#171717]">
                  <div className="text-[11px] font-semibold text-[#737373] uppercase tracking-wider mb-1">{tx("s.PlatformAdminPortal.targetAdministrator")}</div>
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-bold text-[#171717]">{targetAdminForReset.username}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-[#E5E5E0]">
                      {targetAdminForReset.orgCode}
                    </span>
                  </div>
                  {targetAdminForReset.email && (
                    <div className="text-[#737373] text-[12px]">{targetAdminForReset.email}</div>
                  )}
                  <div className="text-[#737373] text-[12px]">{tx("s.PlatformAdminPortal.organisation2")}{' '}<strong>{targetAdminForReset.orgName}</strong>
                  </div>
                </div>

                <div className="p-3 bg-[#FFF8EB] border border-[#B35900]/20 rounded text-[#171717] text-[12px] space-y-1">
                  <div className="font-bold text-[#B35900] flex items-center gap-1.5">
                    
                    <span>{tx("s.PlatformAdminPortal.emergencyCredentialRecoveryAction")}</span>
                  </div>
                  <p className="text-[#737373]">{tx("s.PlatformAdminPortal.thisActionWillBeLogged")}</p>
                </div>

                {/* Reset Method Selection */}
                <div className="space-y-2">
                  <label className="block text-[12px] font-semibold text-[#171717]">{tx("s.PlatformAdminPortal.recoveryMethod")}</label>
                  <div className="space-y-2">
                    <label className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition-colors ${
                      resetMethod === 'BOTH'
                        ? 'bg-[#FAFAF8] border-[#171717]'
                        : 'bg-white border-[#E5E5E0] hover:bg-[#FAFAF8]'
                    }`}>
                      <input
                        type="radio"
                        name="resetMethod"
                        value="BOTH"
                        checked={resetMethod === 'BOTH'}
                        onChange={() => setResetMethod('BOTH')}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-[#171717] text-[12px]">{tx("s.PlatformAdminPortal.temporaryPasswordDirectResetLink")}{' '}<span className="text-[#2F7D5A] font-bold">{tx("s.PlatformAdminPortal.recommended")}</span>
                        </div>
                        <div className="text-[#737373] text-[11px] mt-0.5">{tx("s.PlatformAdminPortal.generatesAHighEntropyTemporary")}</div>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition-colors ${
                      resetMethod === 'TEMPORARY_PASSWORD'
                        ? 'bg-[#FAFAF8] border-[#171717]'
                        : 'bg-white border-[#E5E5E0] hover:bg-[#FAFAF8]'
                    }`}>
                      <input
                        type="radio"
                        name="resetMethod"
                        value="TEMPORARY_PASSWORD"
                        checked={resetMethod === 'TEMPORARY_PASSWORD'}
                        onChange={() => setResetMethod('TEMPORARY_PASSWORD')}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-[#171717] text-[12px]">{tx("s.PlatformAdminPortal.temporaryPasswordOnly")}</div>
                        <div className="text-[#737373] text-[11px] mt-0.5">{tx("s.PlatformAdminPortal.adminEntersTheirUsernameAnd")}</div>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition-colors ${
                      resetMethod === 'RESET_LINK'
                        ? 'bg-[#FAFAF8] border-[#171717]'
                        : 'bg-white border-[#E5E5E0] hover:bg-[#FAFAF8]'
                    }`}>
                      <input
                        type="radio"
                        name="resetMethod"
                        value="RESET_LINK"
                        checked={resetMethod === 'RESET_LINK'}
                        onChange={() => setResetMethod('RESET_LINK')}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-[#171717] text-[12px]">{tx("s.PlatformAdminPortal.directResetLinkOnly")}</div>
                        <div className="text-[#737373] text-[11px] mt-0.5">{tx("s.PlatformAdminPortal.generatesACryptographic24Hour")}</div>
                      </div>
                    </label>
                  </div>
                </div>

                {resetMethod !== 'TEMPORARY_PASSWORD' && (
                  <p className="text-[12px] text-[#737373]">{targetAdminForReset.email ? tx("s.PlatformAdminPortal.theResetLinkWillBeEmailed", { email: targetAdminForReset.email }) : tx("s.PlatformAdminPortal.noEmailSoCopyTheLink")}</p>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEmergencyResetModal(false);
                      setTargetAdminForReset(null);
                    }}
                    className="px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold transition-colors"
                  >{tx("s.PlatformAdminPortal.cancel")}</button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handlePerformEmergencyReset}
                    className="px-4 py-1.5 bg-[#B35900] hover:bg-[#904700] text-white font-semibold rounded text-[12px] disabled:opacity-50 transition-colors shadow-xs flex items-center gap-1.5"
                  >
                    
                    <span>{busy ? tx("s.PlatformAdminPortal.generating") : tx("s.PlatformAdminPortal.generateEmergencyCredentials")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
