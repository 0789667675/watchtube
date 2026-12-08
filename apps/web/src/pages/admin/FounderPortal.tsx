import React, { useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Server,
  LifeBuoy,
  UserCheck,
  TrendingUp,
  DollarSign,
  Layers,
  Wallet,
  CreditCard,
  ShieldCheck,
  Activity,
  FileCheck2,
  ScrollText,
  Lock,
  Shield,
  ArrowRight,
  ExternalLink,
  KeyRound,
  LogOut,
} from 'lucide-react';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { ThemeToggle } from '../../components/theme/ThemeToggle';
import { ADMIN_ROUTES } from '../../config/adminRoutes';

// Founder and operational administration sections.
import { CeoCompanyDashboard } from './components/CeoCompanyDashboard';
import { SupportCaseManager } from './components/SupportCaseManager';
import { AdminPositionsManager } from './components/AdminPositionsManager';
import { StaffWorkloadViewer } from './components/StaffWorkloadViewer';
import { ProviderSettlementsViewer } from './components/ProviderSettlementsViewer';
import { CreatorFinancialLookup } from './components/CreatorFinancialLookup';
import { PaymentsWithdrawalsViewer } from './components/PaymentsWithdrawalsViewer';
import { SecurityAccessViewer } from './components/SecurityAccessViewer';
import { PlatformHealthCenter } from './components/PlatformHealthCenter';
import { ApprovalRequestsManager } from './components/ApprovalRequestsManager';
import { AuditLogsViewer } from './components/AuditLogsViewer';
import { UserManagementViewer } from './components/UserManagementViewer';
import { ModeratorManagement } from './components/ModeratorManagement';
import { WtppOversight } from './components/WtppOversight';
import { FounderAccountSecurity } from './components/FounderAccountSecurity';

type FounderTab =
  | 'EXECUTIVE_OVERVIEW' // Section 1
  | 'PLATFORM_OPERATIONS' // Section 2
  | 'CREATOR_SUPPORT_OVERSIGHT' // Section 3
  | 'STAFF_MANAGEMENT' // Section 4
  | 'MODERATOR_MANAGEMENT' // Section 14
  | 'STAFF_WORKLOAD' // Section 5
  | 'FINANCIAL_OVERVIEW' // Section 6 (Founder Only)
  | 'PROVIDER_SETTLEMENTS' // Section 7 (Founder Only)
  | 'CREATOR_FINANCES' // Section 8 (Founder Only)
  | 'PAYMENTS_WITHDRAWALS' // Section 9 (Founder Only)
  | 'SECURITY_MONITORING' // Section 10
  | 'SYSTEM_HEALTH' // Section 11
  | 'ESCALATIONS_APPROVALS' // Section 12
  | 'AUDIT_HISTORY' // Section 13
  | 'WTP_OVERSIGHT' // Section 15
  | 'ACCOUNT_SECURITY'; // Section 16

interface FounderPortalProps {
  onLogout?: () => void | Promise<void>;
}

export const FounderPortal: React.FC<FounderPortalProps> = ({ onLogout }) => {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [activeTab, setActiveTab] = useState<FounderTab>('EXECUTIVE_OVERVIEW');

  // Strict Access Guard: Only SUPER_ADMIN (Founder & CEO) may enter
  if (state.status === 'authenticated' && !isSuperAdmin) {
    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-obsidian flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-surface-raised border border-border-light dark:border-border-dark rounded-card p-6 shadow-sm text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center text-red-600 dark:text-red-400">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-text-primary">Executive Access Restricted</h1>
          <p className="text-sm text-text-muted">
            The Founder Portal is exclusively reserved for the platform CEO and SUPER_ADMIN.
            Partner Administrators should access the dedicated Partner Operations Portal.
          </p>
          <div className="pt-2">
            <Link
              to={ADMIN_ROUTES.PARTNER_ADMIN_PORTAL}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-control bg-brand-primary text-white hover:opacity-90 transition-opacity"
            >
              Go to Partner Admin Portal <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const tabClass = (tab: FounderTab) =>
    `flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-control transition-all whitespace-nowrap ${
      activeTab === tab
        ? 'bg-brand-primary text-white shadow-sm'
        : 'text-text-muted hover:text-text-primary hover:bg-surface-subtle'
    }`;

  return (
    <div className="min-h-screen bg-canvas-light dark:bg-canvas-obsidian text-text-primary">
      {/* Top Header Bar */}
      <header className="border-b border-border-light dark:border-border-dark bg-surface-raised px-6 py-4 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link to="/" aria-label="WatchTube home" className="shrink-0">
              <ApertureLogo className="w-7 h-7 text-brand-primary" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-text-primary">
                  WatchTube Founder &amp; Executive Portal
                </h1>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  SUPER_ADMIN (Founder &amp; CEO)
                </span>
              </div>
              <p className="text-xs text-text-muted">
                Platform ownership, executive oversight, financial control, and partner management.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold text-text-primary">{user?.email}</div>
              <div className="text-[10px] text-text-muted">Founder session</div>
            </div>
            <Link
              to={ADMIN_ROUTES.PARTNER_ADMIN_PORTAL}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-subtle hover:bg-surface-raised text-text-secondary transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Partner Operations View
            </Link>
            <ThemeToggle />
            {onLogout && (
              <button
                type="button"
                onClick={() => void onLogout()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-control border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300 hover:bg-red-500/20 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <div className="max-w-7xl mx-auto p-6 space-y-6">
        {/* Founder-only sections and separate moderator lifecycle management. */}
        <div className="rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-2 shadow-sm overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {/* Core Operations */}
            <button type="button" aria-pressed={activeTab === 'EXECUTIVE_OVERVIEW'} onClick={() => setActiveTab('EXECUTIVE_OVERVIEW')} className={tabClass('EXECUTIVE_OVERVIEW')}>
              <LayoutDashboard className="w-3.5 h-3.5" /> Executive Overview
            </button>
            <button type="button" aria-pressed={activeTab === 'PLATFORM_OPERATIONS'} onClick={() => setActiveTab('PLATFORM_OPERATIONS')} className={tabClass('PLATFORM_OPERATIONS')}>
              <Server className="w-3.5 h-3.5" /> Platform Operations
            </button>
            <button type="button" aria-pressed={activeTab === 'CREATOR_SUPPORT_OVERSIGHT'} onClick={() => setActiveTab('CREATOR_SUPPORT_OVERSIGHT')} className={tabClass('CREATOR_SUPPORT_OVERSIGHT')}>
              <LifeBuoy className="w-3.5 h-3.5" /> Support Oversight
            </button>
            <button type="button" aria-pressed={activeTab === 'STAFF_MANAGEMENT'} onClick={() => setActiveTab('STAFF_MANAGEMENT')} className={tabClass('STAFF_MANAGEMENT')}>
              <UserCheck className="w-3.5 h-3.5" /> Staff Management
            </button>
            <button type="button" aria-pressed={activeTab === 'STAFF_WORKLOAD'} onClick={() => setActiveTab('STAFF_WORKLOAD')} className={tabClass('STAFF_WORKLOAD')}>
              <TrendingUp className="w-3.5 h-3.5" /> Staff Workload
            </button>

            {/* Financial Sections (Founder Exclusive) */}
            <button type="button" aria-pressed={activeTab === 'FINANCIAL_OVERVIEW'} onClick={() => setActiveTab('FINANCIAL_OVERVIEW')} className={tabClass('FINANCIAL_OVERVIEW')}>
              <DollarSign className="w-3.5 h-3.5 text-amber-400" /> Financial Overview
            </button>
            <button type="button" aria-pressed={activeTab === 'PROVIDER_SETTLEMENTS'} onClick={() => setActiveTab('PROVIDER_SETTLEMENTS')} className={tabClass('PROVIDER_SETTLEMENTS')}>
              <Layers className="w-3.5 h-3.5 text-amber-400" /> Provider Settlements
            </button>
            <button type="button" aria-pressed={activeTab === 'CREATOR_FINANCES'} onClick={() => setActiveTab('CREATOR_FINANCES')} className={tabClass('CREATOR_FINANCES')}>
              <Wallet className="w-3.5 h-3.5 text-amber-400" /> Creator Finances
            </button>
            <button type="button" aria-pressed={activeTab === 'PAYMENTS_WITHDRAWALS'} onClick={() => setActiveTab('PAYMENTS_WITHDRAWALS')} className={tabClass('PAYMENTS_WITHDRAWALS')}>
              <CreditCard className="w-3.5 h-3.5 text-amber-400" /> Payments &amp; Withdrawals
            </button>

            {/* Governance & Health */}
            <button type="button" aria-pressed={activeTab === 'SECURITY_MONITORING'} onClick={() => setActiveTab('SECURITY_MONITORING')} className={tabClass('SECURITY_MONITORING')}>
              <ShieldCheck className="w-3.5 h-3.5" /> Security Monitoring
            </button>
            <button type="button" aria-pressed={activeTab === 'SYSTEM_HEALTH'} onClick={() => setActiveTab('SYSTEM_HEALTH')} className={tabClass('SYSTEM_HEALTH')}>
              <Activity className="w-3.5 h-3.5" /> System Health
            </button>
            <button type="button" aria-pressed={activeTab === 'ESCALATIONS_APPROVALS'} onClick={() => setActiveTab('ESCALATIONS_APPROVALS')} className={tabClass('ESCALATIONS_APPROVALS')}>
              <FileCheck2 className="w-3.5 h-3.5" /> Escalations &amp; Approvals
            </button>
            <button type="button" aria-pressed={activeTab === 'AUDIT_HISTORY'} onClick={() => setActiveTab('AUDIT_HISTORY')} className={tabClass('AUDIT_HISTORY')}>
              <ScrollText className="w-3.5 h-3.5" /> Audit History
            </button>
            <button type="button" aria-pressed={activeTab === 'MODERATOR_MANAGEMENT'} onClick={() => setActiveTab('MODERATOR_MANAGEMENT')} className={tabClass('MODERATOR_MANAGEMENT')}>
              <Shield className="w-3.5 h-3.5" /> Moderator Management
            </button>
            <button type="button" aria-pressed={activeTab === 'WTP_OVERSIGHT'} onClick={() => setActiveTab('WTP_OVERSIGHT')} className={tabClass('WTP_OVERSIGHT')}>
              <FileCheck2 className="w-3.5 h-3.5" /> WTP Oversight
            </button>
            <button type="button" aria-pressed={activeTab === 'ACCOUNT_SECURITY'} onClick={() => setActiveTab('ACCOUNT_SECURITY')} className={tabClass('ACCOUNT_SECURITY')}>
              <KeyRound className="w-3.5 h-3.5" /> Account Security
            </button>
          </div>
        </div>

        {/* Tab Panel Viewports */}
        <div className="rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-6 shadow-sm">
          {activeTab === 'EXECUTIVE_OVERVIEW' && <CeoCompanyDashboard />}
          {activeTab === 'PLATFORM_OPERATIONS' && <UserManagementViewer />}
          {activeTab === 'CREATOR_SUPPORT_OVERSIGHT' && <SupportCaseManager />}
          {activeTab === 'STAFF_MANAGEMENT' && <AdminPositionsManager />}
          {activeTab === 'MODERATOR_MANAGEMENT' && <ModeratorManagement />}
          {activeTab === 'STAFF_WORKLOAD' && <StaffWorkloadViewer />}
          {activeTab === 'FINANCIAL_OVERVIEW' && <CeoCompanyDashboard />}
          {activeTab === 'PROVIDER_SETTLEMENTS' && <ProviderSettlementsViewer />}
          {activeTab === 'CREATOR_FINANCES' && <CreatorFinancialLookup />}
          {activeTab === 'PAYMENTS_WITHDRAWALS' && <PaymentsWithdrawalsViewer />}
          {activeTab === 'SECURITY_MONITORING' && <SecurityAccessViewer />}
          {activeTab === 'SYSTEM_HEALTH' && <PlatformHealthCenter />}
          {activeTab === 'ESCALATIONS_APPROVALS' && <ApprovalRequestsManager />}
          {activeTab === 'AUDIT_HISTORY' && <AuditLogsViewer />}
          {activeTab === 'WTP_OVERSIGHT' && <WtppOversight />}
          {activeTab === 'ACCOUNT_SECURITY' && (
            <FounderAccountSecurity onLogout={onLogout ?? (() => undefined)} />
          )}
        </div>
      </div>
    </div>
  );
};
