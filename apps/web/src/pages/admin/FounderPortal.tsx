import React, { useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import { Link, useNavigate } from 'react-router-dom';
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
} from 'lucide-react';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { ThemeToggle } from '../../components/theme/ThemeToggle';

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
  | 'AUDIT_HISTORY'; // Section 13

export const FounderPortal: React.FC = () => {
  const { state } = useAuth();
  const navigate = useNavigate();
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
            <button
              onClick={() => navigate('/b4D8nK1vF7jQ2xM6cR9tW3pL', { replace: true })}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-control bg-brand-primary text-white hover:opacity-90 transition-opacity"
            >
              Go to Partner Admin Portal <ArrowRight className="w-4 h-4" />
            </button>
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
            <ApertureLogo className="w-7 h-7 text-brand-primary" />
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

          <div className="flex items-center gap-3">
            <Link
              to="/b4D8nK1vF7jQ2xM6cR9tW3pL"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-subtle hover:bg-surface-raised text-text-secondary transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Partner Operations View
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main Container */}
      <div className="max-w-7xl mx-auto p-6 space-y-6">
        {/* Founder-only sections and separate moderator lifecycle management. */}
        <div className="rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-2 shadow-sm overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {/* Core Operations */}
            <button onClick={() => setActiveTab('EXECUTIVE_OVERVIEW')} className={tabClass('EXECUTIVE_OVERVIEW')}>
              <LayoutDashboard className="w-3.5 h-3.5" /> 1. Executive Overview
            </button>
            <button onClick={() => setActiveTab('PLATFORM_OPERATIONS')} className={tabClass('PLATFORM_OPERATIONS')}>
              <Server className="w-3.5 h-3.5" /> 2. Platform Operations
            </button>
            <button onClick={() => setActiveTab('CREATOR_SUPPORT_OVERSIGHT')} className={tabClass('CREATOR_SUPPORT_OVERSIGHT')}>
              <LifeBuoy className="w-3.5 h-3.5" /> 3. Support Oversight
            </button>
            <button onClick={() => setActiveTab('STAFF_MANAGEMENT')} className={tabClass('STAFF_MANAGEMENT')}>
              <UserCheck className="w-3.5 h-3.5" /> 4. Staff Management
            </button>
            <button onClick={() => setActiveTab('STAFF_WORKLOAD')} className={tabClass('STAFF_WORKLOAD')}>
              <TrendingUp className="w-3.5 h-3.5" /> 5. Staff Workload
            </button>

            {/* Financial Sections (Founder Exclusive) */}
            <button onClick={() => setActiveTab('FINANCIAL_OVERVIEW')} className={tabClass('FINANCIAL_OVERVIEW')}>
              <DollarSign className="w-3.5 h-3.5 text-amber-400" /> 6. Financial Overview
            </button>
            <button onClick={() => setActiveTab('PROVIDER_SETTLEMENTS')} className={tabClass('PROVIDER_SETTLEMENTS')}>
              <Layers className="w-3.5 h-3.5 text-amber-400" /> 7. Provider Settlements
            </button>
            <button onClick={() => setActiveTab('CREATOR_FINANCES')} className={tabClass('CREATOR_FINANCES')}>
              <Wallet className="w-3.5 h-3.5 text-amber-400" /> 8. Creator Finances
            </button>
            <button onClick={() => setActiveTab('PAYMENTS_WITHDRAWALS')} className={tabClass('PAYMENTS_WITHDRAWALS')}>
              <CreditCard className="w-3.5 h-3.5 text-amber-400" /> 9. Payments &amp; Withdrawals
            </button>

            {/* Governance & Health */}
            <button onClick={() => setActiveTab('SECURITY_MONITORING')} className={tabClass('SECURITY_MONITORING')}>
              <ShieldCheck className="w-3.5 h-3.5" /> 10. Security Monitoring
            </button>
            <button onClick={() => setActiveTab('SYSTEM_HEALTH')} className={tabClass('SYSTEM_HEALTH')}>
              <Activity className="w-3.5 h-3.5" /> 11. System Health
            </button>
            <button onClick={() => setActiveTab('ESCALATIONS_APPROVALS')} className={tabClass('ESCALATIONS_APPROVALS')}>
              <FileCheck2 className="w-3.5 h-3.5" /> 12. Escalations &amp; Approvals
            </button>
            <button onClick={() => setActiveTab('AUDIT_HISTORY')} className={tabClass('AUDIT_HISTORY')}>
              <ScrollText className="w-3.5 h-3.5" /> 13. Audit History
            </button>
            <button onClick={() => setActiveTab('MODERATOR_MANAGEMENT')} className={tabClass('MODERATOR_MANAGEMENT')}>
              <Shield className="w-3.5 h-3.5" /> 14. Moderator Management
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
        </div>
      </div>
    </div>
  );
};
