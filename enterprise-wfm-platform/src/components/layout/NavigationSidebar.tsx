/**
 * Global Navigation Sidebar
 * Implements Section 7 hierarchy with role awareness, active indicators,
 * collapsibility, and locked enterprise design aesthetics.
 */

import { tOr, useT, tx } from '../../i18n';
import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CalendarDays,
  Activity,
  Settings2,
  FileSpreadsheet,
  ChevronDown,
  ChevronRight,
  TrendingUp,
  Clock,
  Briefcase,
  Shield,
  Layers,
  Sparkles,
  Database,
  BarChart3,
  CalendarCheck,
  History,
  CheckCircle,
} from 'lucide-react';
import { useForecast } from '../../services/forecastStore';
import { canSee } from '../../services/screens';
import { markSeen, newScreens, setVisibleScreens, useReleases } from '../../services/releases';
import { Session } from '../../services/api';

import { t as tr } from '../../i18n';
export type NavigationModule =
  | 'profile'
  | 'overview'
  | 'workforce'
  | 'forecasting'
  | 'scheduling'
  | 'intraday'
  | 'reports'
  | 'configuration'
  | 'data-management'
  | 'audit'
  | 'administration';

interface NavigationSidebarProps {
  session?: Session | null;
  activeModule: NavigationModule;
  activeSubSection?: string;
  onNavigate: (module: NavigationModule, subSection?: string) => void;
  activeRole?: unknown;
}

export const NAV_ITEMS = [
  {
    id: 'overview' as NavigationModule,
    label: 'Overview',
    icon: LayoutDashboard,
  },
  {
    id: 'workforce' as NavigationModule,
    label: 'Workforce',
    icon: Users,
    subItems: [
      { id: 'employees', label: 'Employees' },
      { id: 'teams', label: 'Teams' },
      { id: 'cross-site-cover', label: 'Cross-Site Cover' },
      { id: 'org-chart', label: 'Org chart' },
      { id: 'skills', label: 'Skills' },
      { id: 'availability', label: 'Availability' },
      { id: 'time-off', label: 'Time Off' },
      { id: 'attendance', label: 'Time & Attendance' },
      { id: 'payroll', label: 'Payroll' },
    ],
  },
  {
    id: 'forecasting' as NavigationModule,
    label: 'Forecasting',
    icon: TrendingUp,
    subItems: [
      { id: 'forecast-dashboard', label: 'Forecast Dashboard' },
      { id: 'all-forecasts', label: 'Forecasts' },
      { id: 'forecast-builder', label: 'Forecast Builder' },
      { id: 'adjustments', label: 'Adjustments' },
      { id: 'scenarios', label: 'Scenarios' },
      { id: 'capacity-plan', label: 'Staffing' },
      { id: 'accuracy-heatmap', label: 'Forecast quality' },
    ],
  },
  {
    id: 'scheduling' as NavigationModule,
    label: 'Scheduling',
    icon: CalendarDays,
    subItems: [
      { id: 'schedule-timeline', label: 'Schedule Timeline' },
      { id: 'generate-schedule', label: 'Generate Schedule' },
      { id: 'year-plan', label: 'Year Plan' },
      { id: 'schedule-quality', label: 'Schedule Quality' },
      { id: 'shift-templates', label: 'Shift Templates' },
      { id: 'all-schedules', label: 'All Schedules' },
      { id: 'multi-site', label: 'Multi-Site Coverage' },
      { id: 'rotations', label: 'Rotation Patterns' },
      { id: 'shift-swaps', label: 'Shift Swaps' },
      { id: 'vto-overtime', label: 'VTO & Overtime' },
      { id: 'shift-bidding', label: 'Shift Bidding' },
      { id: 'schedule-compare', label: 'Compare Versions' },
      { id: 'schedule-replay', label: 'Schedule Replay' },
    ],
  },
  {
    id: 'intraday' as NavigationModule,
    label: 'Intraday & RTA',
    icon: Activity,
    badge: 'Live',
    subItems: [
      { id: 'live-coverage', label: 'Live Coverage' },
      { id: 'adherence', label: 'Real-Time Adherence' },
      { id: 'break-optimizer', label: 'Break Optimizer' },
      { id: 'ai-recommendations', label: 'Recommended Actions' },
    ],
  },
  {
    id: 'reports' as NavigationModule,
    label: 'Reports',
    icon: BarChart3,
    subItems: [
      { id: 'report-library', label: 'Report Library' },
      { id: 'report-builder', label: 'Report Builder' },
      { id: 'report-data', label: 'Connect Tools' },
    ],
  },
  {
    id: 'configuration' as NavigationModule,
    label: 'Configuration',
    icon: Settings2,
    subItems: [
      { id: 'organisation', label: 'Organisation' },
      { id: 'wfm-groups', label: 'WFM Groups' },
      { id: 'activities', label: 'Activity Definitions' },
      { id: 'scheduling-rules', label: 'Scheduling Rules' },
      { id: 'work-calendar', label: 'Work Calendar' },
      { id: 'integration-station', label: 'Integration Station' },
      { id: 'hr-system', label: 'HR System' },
      { id: 'compliance-packs', label: 'Compliance Packs' },
      { id: 'self-service-rules', label: 'Self-Service Rules' },
      { id: 'rta-mapping', label: 'RTA State Mapping' },
      { id: 'optimization-objectives', label: 'Optimization Weights' },
    ],
  },
  {
    id: 'data-management' as NavigationModule,
    label: 'Data Management',
    icon: Database,
    subItems: [
      { id: 'staged-imports', label: 'Staged Ingestion' },
      { id: 'data-quality', label: 'Data Quality' },
      { id: 'scheduled-syncs', label: 'Data Feeds' },
    ],
  },
  {
    id: 'audit' as NavigationModule,
    label: 'Audit & Governance',
    icon: Shield,
  },
  {
    id: 'administration' as NavigationModule,
    label: 'Security & Access',
    icon: Layers,
    subItems: [
      { id: 'workspaces', label: 'Workspaces & Organisation' },
      { id: 'users', label: 'Users Directory' },
      { id: 'roles', label: 'RBAC Matrix' },
      { id: 'api-access', label: 'API & Single Sign-On' },
      { id: 'alerts-reports', label: 'Alerts & Messaging' },
      { id: 'license', label: 'License & Subscription' },
    ],
  },
];

export const NavigationSidebar: React.FC<NavigationSidebarProps> = ({
  session,
  activeModule,
  activeSubSection,
  onNavigate,
  activeRole,
}) => {
  useT();                                  // draw again when the language changes
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    workforce: true,
    forecasting: true,
    scheduling: true,
    intraday: true,
    configuration: false,
    administration: false,
  });

  // opening a screen by its address (or with back / forward) expands the section it belongs to
  useEffect(() => { setExpandedSections((prev) => (prev[activeModule] ? prev : { ...prev, [activeModule]: true })); }, [activeModule]);

  const { versions, groups, can } = useForecast();
  const [engineUp, setEngineUp] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const ping = () => fetch('/health').then((r) => r.json()).then((h) => live && setEngineUp(!!h.engine)).catch(() => live && setEngineUp(false));
    ping();
    const t = setInterval(ping, 30000);
    return () => { live = false; clearInterval(t); };
  }, []);
  const published = versions.find((v) => v.status === 'PUBLISHED' && v.kind === 'SHORT') ?? versions.find((v) => v.status === 'PUBLISHED');

  const toggleSection = (section: string) => {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const enabledModules = session?.enabledModules;
  const isModuleLicensed = (modCode: string) => {
    if (!enabledModules || !Array.isArray(enabledModules)) return true;
    const valid = enabledModules.filter((m): m is string => typeof m === 'string' && m.length > 0);
    if (valid.length === 0) return true;
    return valid.includes(modCode);
  };

  const isItemVisible = (item: any) => {
    if (item.id === 'forecasting') return isModuleLicensed('FORECASTING');
    if (item.id === 'scheduling') return isModuleLicensed('SCHEDULING');
    if (item.id === 'intraday') return isModuleLicensed('INTRADAY');
    return true;
  };

  const isSubItemVisible = (parentId: string, subId: string) => {
    if (parentId === 'workforce' && subId === 'time-off') return isModuleLicensed('TIME_OFF');
    if (parentId === 'workforce' && subId === 'cross-site-cover') return groups.length >= 2;   // cover needs a second group to cover for
    if (parentId === 'scheduling' && subId === 'multi-site') return groups.length >= 2;   // it compares groups, so one group has nothing to compare
    if (parentId === 'scheduling' && (subId === 'shift-bidding' || subId === 'shift-swaps')) return isModuleLicensed('SHIFT_BIDDING');
    if (parentId === 'intraday' && subId === 'adherence') return isModuleLicensed('ADHERENCE');
    return true;
  };

  const visibleNavItems = NAV_ITEMS
    .filter(isItemVisible)
    .map((item) => ({
      ...item,
      subItems: item.subItems ? item.subItems.filter((sub) => isSubItemVisible(item.id, sub.id) && canSee(item.id, sub.id, can)
        && (item.id !== 'reports' || !['report-builder', 'report-data'].includes(sub.id) || isModuleLicensed('REPORTING'))) : undefined,
    }))
    // a section with nothing left in it, or a single screen the role may not see, is not offered
    .filter((item) => (item.subItems ? item.subItems.length > 0 : canSee(item.id, undefined, can)));

  // release notes: "New" tags on screens this person has not opened since they arrived
  const releases = useReleases();
  const tagged = newScreens(releases);
  const screenKeys = visibleNavItems.flatMap((item) => (item.subItems ? [item.id, ...item.subItems.map((s) => `${item.id}/${s.id}`)] : [item.id]));
  useEffect(() => { setVisibleScreens(screenKeys); }, [screenKeys.join('|')]);
  useEffect(() => {
    const here = activeSubSection ? `${activeModule}/${activeSubSection}` : activeModule;
    const keys = [...(tagged.get(here) ?? []), ...(tagged.get(activeModule) ?? [])];
    if (keys.length) markSeen(keys);
  }, [activeModule, activeSubSection, releases.releases]);
  const NewTag = () => <span className="ms-1.5 align-middle text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#EAF5EF] text-[#2A7553] border border-[#2F7D5A]/20">{tr('news.tag')}</span>;

  return (
    <aside className="w-60 border-e border-[#E5E5E0] bg-[#FAFAF8] flex flex-col justify-between select-none h-[calc(100vh-3.5rem)] sticky top-14">
      {/* Navigation Links */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
        <div className="px-2 py-1 text-[11px] font-semibold text-[#6B6B6B] uppercase tracking-wider">{tr("a.NavigationSidebar.wfmCoreModules")}</div>

        {visibleNavItems.map((item) => {
          const isActive = activeModule === item.id;
          const isExpanded = !!expandedSections[item.id];
          const hasSubItems = item.subItems && item.subItems.length > 0;
          const Icon = item.icon;

          return (
            <div key={item.id} className="space-y-0.5">
              <div
                className={`flex items-center justify-between rounded text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#FFFFFF] text-[#171717] shadow-xs border border-[#E5E5E0]'
                    : 'text-[#525252] hover:bg-[#F5F5F2] hover:text-[#171717]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onNavigate(item.id, hasSubItems ? item.subItems![0].id : undefined);
                    if (hasSubItems) toggleSection(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className="flex-1 flex items-center gap-2.5 px-2.5 py-1.5 text-start cursor-pointer"
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-[#171717]' : 'text-[#6B6B6B]'}`} aria-hidden="true" />
                  <span>{tOr(`nav.${item.id}`, item.label)}</span>
                </button>

                <div className="flex items-center gap-1.5 pe-2.5">
                  {(tagged.has(item.id) || (!isExpanded && item.subItems?.some((s) => tagged.has(`${item.id}/${s.id}`)))) && <NewTag />}
                  {item.badge && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-[#EAF5EF] text-[#2A7553] border border-[#2F7D5A]/20">
                      {tx(item.badge)}
                    </span>
                  )}
                  {hasSubItems && (
                    <button
                      type="button"
                      onClick={() => toggleSection(item.id)}
                      aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${tOr(`nav.${item.id}`, item.label)}`}
                      aria-expanded={isExpanded}
                      className="p-0.5 hover:bg-[#E5E5E0] rounded"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#6B6B6B]" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#6B6B6B]" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Sub items */}
              {hasSubItems && isExpanded && (
                <div className="ps-7 pe-1 py-0.5 space-y-0.5 border-s-2 border-[#E5E5E0] ms-3.5 mt-0.5">
                  {item.subItems!.map((sub) => {
                    const isSubActive = isActive && (activeSubSection === sub.id || (sub.id === 'multi-site' && activeSubSection === 'follow-the-sun') || (sub.id === 'accuracy-heatmap' && activeSubSection === 'model-leaderboard'));
                    return (
                      <button
                        type="button"
                        key={sub.id}
                        onClick={() => onNavigate(item.id, sub.id)}
                        aria-current={isSubActive ? 'page' : undefined}
                        className={`block w-full text-start px-2 py-1 rounded cursor-pointer text-[12px] transition-colors ${
                          isSubActive
                            ? 'bg-[#FFFFFF] text-[#171717] font-semibold border border-[#E5E5E0]'
                            : 'text-[#525252] hover:text-[#171717] hover:bg-[#F5F5F2]'
                        }`}
                      >
                        {tOr(`nav.${sub.id}`, sub.label)}{tagged.has(`${item.id}/${sub.id}`) && <NewTag />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* System Status Footer */}
      <div className="p-3 border-t border-[#E5E5E0] bg-[#FFFFFF] space-y-2 text-[11px] text-[#6B6B6B]">
        <div className="flex items-center justify-between font-medium text-[#171717]">
          <span>{tr("a.NavigationSidebar.forecastEngine")}</span>
          <span className={`flex items-center gap-1 ${engineUp === false ? 'text-[#BC3F3F]' : 'text-[#2A7553]'}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${engineUp === false ? 'bg-[#C84A4A]' : engineUp ? 'bg-[#2F7D5A]' : 'bg-[#A3A3A3]'}`}></span>
            {engineUp === null ? tr("a.NavigationSidebar.checking") : engineUp ? tr("a.NavigationSidebar.online") : tr("a.NavigationSidebar.offline")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>{tr("a.NavigationSidebar.publishedForecast")}</span>
          <span className="font-semibold text-[#171717] bg-[#F5F5F2] px-1.5 py-0.5 rounded border border-[#E5E5E0] truncate max-w-[110px]" title={tx(published?.name)}>{published ? `v${published.seq} ${published.kind === 'SHORT' ? 'short' : 'long'}` : tr("a.NavigationSidebar.noneYet")}</span>
        </div>
      </div>
    </aside>
  );
};
