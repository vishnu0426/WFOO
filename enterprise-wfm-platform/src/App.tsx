/**
 * Enterprise Workforce Management (WFM) Platform: application shell.
 * Sign-in gate -> header + sidebar (Section 7 hierarchy) + the active module, all reading from the WFM gateway.
 * Forecasting, Workforce, Scheduling, Configuration › WFM Groups and Data Management are live; Overview, Intraday, Audit and Users are still the reference prototype.
 */

import { MfaSetupView } from './components/auth/MfaPanels';
import { reloadOrgTheme } from './services/themeLoad';
import { installModalDismiss } from './services/modalDismiss';
import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { PageSkeleton } from './components/common/loading';
import { ShieldAlert } from 'lucide-react';
import { AppHeader } from './components/layout/AppHeader';
import { NavigationSidebar, NavigationModule, NAV_ITEMS } from './components/layout/NavigationSidebar';
import { CommandPalette } from './components/common/CommandPalette';
import { LoginView } from './components/auth/LoginView';
import { ChangePasswordView } from './components/auth/ChangePasswordView';
import { SetPasswordView } from './components/auth/SetPasswordView';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { NotFoundPage, StatePage } from './components/common/StatePage';
import { ForecastProvider, useForecast } from './services/forecastStore';
import { api, getStoredSession, Session, storeSession } from './services/api';
import { useLiveEvents } from './services/live';
import { fromPath, HOME, toPath } from './services/routes';
import { canSee } from './services/screens';

import { t as tr } from './i18n';
// each module loads when first opened, so the first screen does not wait for all of them
const OverviewDashboard = lazy(() => import('./components/overview/OverviewDashboard').then((m) => ({ default: m.OverviewDashboard })));
const SchedulingHub = lazy(() => import('./components/scheduling/SchedulingHub').then((m) => ({ default: m.SchedulingHub })));
const ForecastingView = lazy(() => import('./components/forecasting/ForecastingView').then((m) => ({ default: m.ForecastingView })));
const WorkforceHub = lazy(() => import('./components/workforce/WorkforceHub').then((m) => ({ default: m.WorkforceHub })));
const IntradayView = lazy(() => import('./components/intraday/IntradayView').then((m) => ({ default: m.IntradayView })));
const ConfigurationView = lazy(() => import('./components/configuration/ConfigurationView').then((m) => ({ default: m.ConfigurationView })));
const DataManagementView = lazy(() => import('./components/data/DataManagementView').then((m) => ({ default: m.DataManagementView })));
const ProfileView = lazy(() => import('./components/auth/ProfileView').then((m) => ({ default: m.ProfileView })));
const AuditView = lazy(() => import('./components/audit/AuditView').then((m) => ({ default: m.AuditView })));
const UsersAndRolesView = lazy(() => import('./components/admin/UsersAndRolesView').then((m) => ({ default: m.UsersAndRolesView })));
const WorkspacesView = lazy(() => import('./components/admin/WorkspacesView').then((m) => ({ default: m.WorkspacesView })));
const LicenseSubscriptionView = lazy(() => import('./components/admin/LicenseSubscriptionView').then((m) => ({ default: m.LicenseSubscriptionView })));
const ApiAccessView = lazy(() => import('./components/admin/ApiAccessView').then((m) => ({ default: m.ApiAccessView })));
const AlertsReportsView = lazy(() => import('./components/admin/AlertsReportsView').then((m) => ({ default: m.AlertsReportsView })));
const ReportsView = lazy(() => import('./components/reports/ReportsView').then((m) => ({ default: m.ReportsView })));
const StaffingTraceabilityModal = lazy(() => import('./components/staffing/StaffingTraceabilityModal').then((m) => ({ default: m.StaffingTraceabilityModal })));

/** An address typed or bookmarked that matches no screen (aliases of moved screens count as known). Screens opened from inside the app never go through this. */
const OLD_SUBS = new Set(['site-loans', 'sites-skills', 'holiday-calendar']);
function unknownAddress(pathname: string): boolean {
  const [m, s, ...rest] = pathname.split('/').filter(Boolean);
  if (!m) return false;
  if (m === 'login' || m === 'org' || m === 'platform' || m === 'reset-password') return false;
  const item = NAV_ITEMS.find((n) => n.id === m);
  if (!item) return m !== 'profile';
  if (rest.length) return true;
  if (!s) return false;
  return !(item.subItems?.some((x) => x.id === s) || OLD_SUBS.has(s));
}

export default function App() {
  const [session, setSession] = useState<Session | null>(() => getStoredSession());
  useEffect(() => installModalDismiss(), []);          // Escape closes whatever pop-up is open
  const [pathname, setPathname] = useState(() => location.pathname);
  // the address bar is the source of truth: /<module>/<section>, for example /workforce/employees
  const [route, setRoute] = useState(() => fromPath(location.pathname));
  const { module, sub } = route;
  const [lost, setLost] = useState(() => !!getStoredSession() && unknownAddress(location.pathname));   // the address matches no screen: say so instead of quietly showing the Overview

  // signing in always starts at the Overview, whatever address the sign-in screen was opened on
  const signedIn = useCallback((s: Session) => { setSession(s); setRoute(HOME); history.replaceState(null, '', toPath(HOME.module, HOME.sub)); }, []);

  // coming back from the company's sign-in page: the gateway sends the person here with a token (or the reason it could not sign them in) after the #
  useEffect(() => {
    const h = new URLSearchParams(location.hash.slice(1));
    const token = h.get('sso_token'), err = h.get('sso_error');
    if (!token && !err) return;
    history.replaceState(null, '', toPath(HOME.module, HOME.sub));
    if (err) { sessionStorage.setItem('wfm_sso_error', err); location.reload(); return; }
    localStorage.setItem('wfm_token', token!);
    api<Session>('/auth/me').then((s) => { storeSession(token, s); signedIn(s); }).catch(() => { localStorage.removeItem('wfm_token'); sessionStorage.setItem('wfm_sso_error', 'Signed in, but the session could not be started. Try again.'); location.reload(); });
  }, []);

  // browser back / forward
  useEffect(() => {
    const onPop = () => {
      setPathname(location.pathname);
      setRoute(fromPath(location.pathname));
      setLost(unknownAddress(location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // refresh permissions on load: a stored session may be stale, and an expired token signs the user out (see api.ts)
  useEffect(() => {
    if (!session || location.pathname.startsWith('/platform')) return;
    api<Session>('/auth/me').then((s) => { storeSession(localStorage.getItem('wfm_token'), s); setSession(s); }).catch(() => {});
  }, []);

  // a bare "/" or an unknown address becomes the real address of the screen shown; before signing in that is /login
  useEffect(() => {
    if (location.pathname.startsWith('/platform') || location.pathname.startsWith('/reset-password')) return;
    if (session && lost) return;
    // an organisation's own sign-in address (/org/CODE) is left as it is: it says which organisation is meant
    const want = session ? toPath(route.module, route.sub) : /^\/org\//i.test(location.pathname) ? location.pathname : '/login';
    // the query stays (a sign-in link names its organisation as ?org=CODE: dropping it made a refresh forget which organisation the link was for)
    if (location.pathname !== want) history.replaceState(null, '', want + location.search);
  }, [route, session, lost]);

  const navigate = useCallback((m: string, s?: string) => {
    const next = fromPath(toPath(m, s));
    setLost(false);
    setRoute(next);
    const path = toPath(next.module, next.sub);
    if (location.pathname !== path) history.pushState(null, '', path);
  }, []);
  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    storeSession(null, null); setSession(null); setRoute(HOME); history.replaceState(null, '', toPath(HOME.module, HOME.sub));
  };

  const switchWs = (newSession: Session) => {
    setSession(newSession);
  };

  // the one-time link from an invitation or password reset: no session needed
  if (location.pathname.startsWith('/reset-password')) return <SetPasswordView />;

  if (pathname.startsWith('/platform') || location.pathname.startsWith('/platform')) {
    if (typeof window !== 'undefined') {
      window.location.href = 'http://localhost:3002';
    }
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white border border-[#E5E5E0] rounded-lg shadow-xs p-6 space-y-4 text-center">
          <div className="w-10 h-10 rounded bg-brand mx-auto flex items-center justify-center text-white">
            <ShieldAlert className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-[16px] font-semibold text-[#171717]">{tr("a.App.redirectingToSuperAdminPortal")}</h1>
            <p className="text-[12px] text-[#737373] mt-1">{tr("a.App.platformSuperAdminIsNow")}</p>
          </div>
          <a
            href="http://localhost:3002"
            className="w-full px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2"
          >{tr("a.App.goToHttpLocalhost3002")}</a>
        </div>
      </div>
    );
  }

  if (!session) return <LoginView onLogin={signedIn} />;
  if (session.mustChangePassword) return <ChangePasswordView session={session} onChanged={setSession} onSignOut={signOut} />;
  if (session.mfa?.setupRequired) return <MfaSetupView session={session} onSignOut={signOut} onDone={() => { api<Session>('/auth/me').then((s) => { storeSession(localStorage.getItem('wfm_token'), s); setSession(s); }).catch(() => {}); }} />;
  return (
    <ForecastProvider key={session.workspace?.id || session.tenant.id} session={session} onNavigate={navigate}>
      <Shell session={session} module={module} sub={sub} lostPath={lost ? pathname : null} navigate={navigate} onSignOut={signOut} onSwitchWorkspace={switchWs} />
    </ForecastProvider>
  );
}

const Shell: React.FC<{
  session: Session;
  module: NavigationModule;
  sub: string;
  lostPath: string | null;
  navigate: (m: string, s?: string) => void;
  onSignOut: () => void;
  onSwitchWorkspace: (s: Session) => void;
}> = ({ session, module, sub, lostPath, navigate, onSignOut, onSwitchWorkspace }) => {
  const { group, can } = useForecast();
  const allowed = canSee(module, sub, can);
  useEffect(() => reloadOrgTheme(), [session.tenant.id]);
  useEffect(() => { const on = () => reloadOrgTheme(); window.addEventListener('wfm:theme-changed', on); return () => window.removeEventListener('wfm:theme-changed', on); }, []);
  const live = useLiveEvents(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [trace, setTrace] = useState({ isOpen: false, intervalStart: '14:00', volume: 580, ahtSeconds: 440 });

  const openTrace = (intervalStart: string, volume: number, ahtSeconds: number) => setTrace({ isOpen: true, intervalStart, volume, ahtSeconds });
  const paletteAction = (type: string, payload?: any) => {
    if (type === 'OPEN_PALETTE') setPaletteOpen(true);
    else if (type === 'NAVIGATE' && payload) navigate(payload.module, payload.subSection);
    else if (type === 'TRIGGER_AI_REPAIR') navigate('scheduling', 'schedule-timeline');
  };

  const isModuleActive = (mod: string) => {
    if (!session?.enabledModules || !Array.isArray(session.enabledModules)) return true;
    const valid = session.enabledModules.filter((m): m is string => typeof m === 'string' && m.length > 0);
    if (valid.length === 0) return true;
    return valid.includes(mod);
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#171717] flex flex-col font-sans antialiased">
      <AppHeader
        session={session} events={live.events} unread={live.unread} onMarkRead={live.markRead}
        onOpenCommandPalette={() => setPaletteOpen(true)} onNavigate={navigate} onSignOut={onSignOut}
        onSwitchWorkspace={onSwitchWorkspace}
      />
      <div className="flex-1 flex">
        <NavigationSidebar session={session} activeModule={module} activeSubSection={sub} onNavigate={navigate} />
        {/* small text is one step larger on every screen (.text-larger in index.css) */}
        <main className="text-larger flex-1 flex flex-col overflow-hidden bg-[#FFFFFF]">
          <ErrorBoundary resetKey={`${session.workspace?.id}/${module}/${sub}`}>
          <Suspense fallback={<PageSkeleton />}>
          {lostPath && <NotFoundPage path={lostPath} onHome={() => navigate('overview')} onSearch={() => setPaletteOpen(true)} onBack={() => history.back()} />}
          {!lostPath && !allowed && (
            <StatePage kind="forbidden" title="Your role cannot open this screen" actions={[{ label: 'Go to Overview', onClick: () => navigate('overview'), primary: true }]}>
              Ask an administrator to change your role under Security &amp; Access, RBAC Matrix.
            </StatePage>
          )}
          {!lostPath && allowed && <>
          {module === 'overview' && <OverviewDashboard onNavigate={navigate} />}
          {module === 'reports' && <ReportsView activeSubSection={sub} onNavigate={navigate} />}
          {module === 'scheduling' && (
            isModuleActive('SCHEDULING') ? (
              <SchedulingHub activeSubSection={sub} onNavigateSubSection={(s) => navigate('scheduling', s)} />
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 bg-[#FAFAF8]">
                <div className="max-w-md w-full bg-white border border-[#E5E5E0] rounded-xl p-8 text-center shadow-xs space-y-4">
                  <div className="w-12 h-12 rounded-full bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center mx-auto">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-[17px] font-bold text-[#171717]">{tr("a.App.automatedSchedulingNotLicensed")}</h3>
                    <p className="text-[12px] text-[#737373] mt-1.5 leading-relaxed">{tr("a.App.theAutomatedSchedulingModuleIs")}</p>
                  </div>
                  <button
                    onClick={() => navigate('overview')}
                    className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded transition-colors"
                  >{tr("a.App.returnToOverview")}</button>
                </div>
              </div>
            )
          )}
          {module === 'forecasting' && (
            isModuleActive('FORECASTING') ? (
              <ForecastingView activeSubSection={sub} />
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 bg-[#FAFAF8]">
                <div className="max-w-md w-full bg-white border border-[#E5E5E0] rounded-xl p-8 text-center shadow-xs space-y-4">
                  <div className="w-12 h-12 rounded-full bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center mx-auto">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-[17px] font-bold text-[#171717]">{tr("a.App.forecastingEngineNotLicensed")}</h3>
                    <p className="text-[12px] text-[#737373] mt-1.5 leading-relaxed">{tr("a.App.theForecastingEngineModuleIs")}</p>
                  </div>
                  <button
                    onClick={() => navigate('overview')}
                    className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded transition-colors"
                  >{tr("a.App.returnToOverview")}</button>
                </div>
              </div>
            )
          )}
          {module === 'workforce' && <WorkforceHub activeSubSection={sub} />}
          {module === 'intraday' && (
            isModuleActive('INTRADAY') ? (
              <IntradayView activeSubSection={sub} />
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 bg-[#FAFAF8]">
                <div className="max-w-md w-full bg-white border border-[#E5E5E0] rounded-xl p-8 text-center shadow-xs space-y-4">
                  <div className="w-12 h-12 rounded-full bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center mx-auto">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-[17px] font-bold text-[#171717]">{tr("a.App.intradayRtaNotLicensed")}</h3>
                    <p className="text-[12px] text-[#737373] mt-1.5 leading-relaxed">{tr("a.App.theIntradayManagementAndReal")}</p>
                  </div>
                  <button
                    onClick={() => navigate('overview')}
                    className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded transition-colors"
                  >{tr("a.App.returnToOverview")}</button>
                </div>
              </div>
            )
          )}
          {module === 'configuration' && <ConfigurationView activeSubSection={sub} />}
          {module === 'data-management' && <DataManagementView activeSubSection={sub} />}
          {module === 'audit' && <AuditView />}
          {module === 'profile' && <ProfileView session={session} />}
          {module === 'administration' && (
            sub === 'workspaces' ? (
              <WorkspacesView session={session} onSwitchWorkspace={onSwitchWorkspace} />
            ) : sub === 'license' ? (
              <LicenseSubscriptionView />
            ) : sub === 'api-access' ? <ApiAccessView /> : sub === 'alerts-reports' ? <AlertsReportsView /> : (
              <UsersAndRolesView activeSubSection={sub} />
            )
          )}
          </>}
          </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <Suspense fallback={null}><StaffingTraceabilityModal isOpen={trace.isOpen} onClose={() => setTrace((p) => ({ ...p, isOpen: false }))} intervalStart={trace.intervalStart} volume={trace.volume} ahtSeconds={trace.ahtSeconds} /></Suspense>
      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} onSelectAction={paletteAction} />
    </div>
  );
};
