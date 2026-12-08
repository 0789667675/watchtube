import React, { useEffect, useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import { apiClient } from '../../api/apiClient';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard,
  LifeBuoy,
  FileCheck2,
  AlertTriangle,
  Bell,
  ScrollText,
  UserCheck,
  Scale,
  Shield,
  ExternalLink,
  Home,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { ThemeToggle } from '../../components/theme/ThemeToggle';
import { ADMIN_ROUTES } from '../../config/adminRoutes';

// Subcomponents
import { CreatorOperationalLookup } from './components/CreatorOperationalLookup';
import { MyTasksViewer } from './components/MyTasksViewer';
import { EscalationsToFounderViewer } from './components/EscalationsToFounderViewer';
import { MyAccountSecurity } from './components/MyAccountSecurity';

type AdminTab =
  | 'OPERATIONAL_OVERVIEW' // Section 1
  | 'CREATOR_SUPPORT_OPS' // Section 2
  | 'WTP_REVIEWS' // Section 3
  | 'COMMUNITY_OPS' // Section 4
  | 'MY_TASKS' // Section 5
  | 'ESCALATIONS_TO_FOUNDER' // Section 6
  | 'NOTIFICATIONS' // Section 7
  | 'MY_ACTIVITY' // Section 8
  | 'MY_ACCOUNT'; // Section 9

export const PartnerAdminPortal: React.FC = () => {
  const { state, logout } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [activeTab, setActiveTab] = useState<AdminTab>('OPERATIONAL_OVERVIEW');
  const [reports, setReports] = useState<any[]>([]);
  const [wtpp, setWtpp] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [myActivityLogs, setMyActivityLogs] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [overviewState, setOverviewState] = useState<'loading' | 'ready' | 'error'>('loading');

  // Overview metrics
  const [overviewStats, setOverviewStats] = useState<{
    openCases: number;
    pendingWtpp: number;
    openReports: number;
  }>({ openCases: 0, pendingWtpp: 0, openReports: 0 });

  useEffect(() => {
    let isCurrent = true;
    const fetchQueues = async () => {
      setIsLoading(true);
      setLoadError('');
      if (activeTab === 'OPERATIONAL_OVERVIEW') setOverviewState('loading');
      try {
        if (activeTab === 'OPERATIONAL_OVERVIEW') {
          const [casesRes, wtppRes, reportsRes] = await Promise.all([
            apiClient.get('/api/v1/admin/cases?status=OPEN'),
            apiClient.get('/api/v1/admin/wtpp/applications'),
            apiClient.get('/api/v1/admin/reports'),
          ]);
          if (isCurrent) {
            setOverviewStats({
              openCases: casesRes.data?.total ?? 0,
              pendingWtpp: wtppRes.data?.length ?? 0,
              openReports: reportsRes.data?.length ?? 0,
            });
            setOverviewState('ready');
          }
        } else if (activeTab === 'WTP_REVIEWS') {
          const res = await apiClient.get('/api/v1/admin/wtpp/applications');
          if (isCurrent) setWtpp(res.data);
        } else if (activeTab === 'COMMUNITY_OPS') {
          const repRes = await apiClient.get('/api/v1/admin/reports');
          if (isCurrent) {
            setReports(repRes.data);
          }
        } else if (activeTab === 'NOTIFICATIONS') {
          const res = await apiClient.get('/api/v1/notifications');
          if (isCurrent) setNotifications(res.data.notifications || []);
        } else if (activeTab === 'MY_ACTIVITY') {
          const res = await apiClient.get('/api/v1/admin/staff/my-activity');
          if (isCurrent) setMyActivityLogs(res.data.logs || []);
        }
      } catch {
        if (isCurrent) {
          setLoadError('Unable to load queue data. Please try again.');
          if (activeTab === 'OPERATIONAL_OVERVIEW') setOverviewState('error');
        }
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchQueues();
    return () => {
      isCurrent = false;
    };
  }, [activeTab, refreshKey]);

  const handleReviewWtpp = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    const notes = (reviewNotes[id] ?? '').trim();
    if (decision === 'REJECTED' && !notes) {
      setActionError('A reviewer note is required to reject a partner program application.');
      return;
    }

    setPendingAction(id);
    setActionError('');
    setActionNotice('');
    try {
      await apiClient.patch(`/api/v1/admin/wtpp/applications/${id}`, {
        status: decision,
        ...(notes ? { reviewerNotes: notes } : {}),
      });
      setReviewNotes((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      setActionNotice(
        decision === 'APPROVED'
          ? 'Application approved. The creator will see the updated status.'
          : 'Application rejected. The reviewer note was saved for the creator.',
      );
      setRefreshKey((key) => key + 1);
    } catch (error: any) {
      setActionError(error?.response?.data?.error || 'Failed to review application. Please try again.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleDismissReport = async (reportId: string) => {
    if (!window.confirm('Dismiss this community report without further action?')) return;
    setPendingAction(reportId);
    setActionError('');
    setActionNotice('');
    try {
      await apiClient.patch(`/api/v1/admin/reports/${reportId}`, { status: 'DISMISSED' });
      setActionNotice('Report dismissed.');
      setRefreshKey((k) => k + 1);
    } catch (error: any) {
      setActionError(error?.response?.data?.error || 'Failed to dismiss report.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleActionReport = async (reportId: string) => {
    if (!window.confirm('Mark this report as action taken? This records a moderation outcome.')) return;
    setPendingAction(reportId);
    setActionError('');
    setActionNotice('');
    try {
      await apiClient.patch(`/api/v1/admin/reports/${reportId}`, { status: 'ACTION_TAKEN' });
      setActionNotice('Report marked as action taken.');
      setRefreshKey((k) => k + 1);
    } catch (error: any) {
      setActionError(error?.response?.data?.error || 'Failed to mark report actioned.');
    } finally {
      setPendingAction(null);
    }
  };

  const tabClass = (tab: AdminTab) =>
    `flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-control transition-all whitespace-nowrap ${
      activeTab === tab
        ? 'bg-brand-primary text-white shadow-sm'
        : 'text-text-muted hover:text-text-primary hover:bg-surface-subtle'
    }`;

  if (
    state.status === 'authenticated'
    && user?.role !== 'ADMIN'
    && user?.role !== 'SUPER_ADMIN'
  ) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas-light p-6 text-text-primary dark:bg-canvas-obsidian">
        <section role="alert" className="max-w-md rounded-card border border-border bg-surface-light p-6 text-center dark:bg-surface-dark">
          <h1 className="text-lg font-bold">Partner Operations Access Restricted</h1>
          <p className="mt-2 text-sm text-text-muted">This portal is available only to SUPER_ADMIN and ADMIN accounts.</p>
        </section>
      </main>
    );
  }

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
                  WatchTube Partner Operations Portal
                </h1>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                  {user?.role === 'SUPER_ADMIN'
                    ? 'SUPER_ADMIN (Executive View)'
                    : `ADMIN (Position #${user?.positionNumber ?? '—'})`}
                </span>
              </div>
              <p className="text-xs text-text-muted">
                Collaborative creator support, WTP reviews, community operations, and operational workflows.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {isSuperAdmin && (
              <Link
                to={ADMIN_ROUTES.FOUNDER_PORTAL}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Return to Founder Portal
              </Link>
            )}
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors"
            >
              <Home className="w-3.5 h-3.5" /> Home
            </Link>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-control border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300 hover:bg-red-500/20 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <div className="max-w-7xl mx-auto p-6 space-y-6">
        {/* 9-Section Navigation Bar */}
        <div className="rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-2 shadow-sm overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            <button type="button" aria-pressed={activeTab === 'OPERATIONAL_OVERVIEW'} onClick={() => setActiveTab('OPERATIONAL_OVERVIEW')} className={tabClass('OPERATIONAL_OVERVIEW')}>
              <LayoutDashboard className="w-3.5 h-3.5" /> Operational Overview
            </button>
            <button type="button" aria-pressed={activeTab === 'CREATOR_SUPPORT_OPS'} onClick={() => setActiveTab('CREATOR_SUPPORT_OPS')} className={tabClass('CREATOR_SUPPORT_OPS')}>
              <LifeBuoy className="w-3.5 h-3.5" /> Creator Support Operations
            </button>
            <button type="button" aria-pressed={activeTab === 'WTP_REVIEWS'} onClick={() => setActiveTab('WTP_REVIEWS')} className={tabClass('WTP_REVIEWS')}>
              <FileCheck2 className="w-3.5 h-3.5" /> WTP Application Reviews
            </button>
            <button type="button" aria-pressed={activeTab === 'COMMUNITY_OPS'} onClick={() => setActiveTab('COMMUNITY_OPS')} className={tabClass('COMMUNITY_OPS')}>
              <Scale className="w-3.5 h-3.5" /> Community &amp; Content Operations
            </button>
            <button type="button" aria-pressed={activeTab === 'MY_TASKS'} onClick={() => setActiveTab('MY_TASKS')} className={tabClass('MY_TASKS')}>
              <UserCheck className="w-3.5 h-3.5" /> My Assigned Tasks
            </button>
            <button type="button" aria-pressed={activeTab === 'ESCALATIONS_TO_FOUNDER'} onClick={() => setActiveTab('ESCALATIONS_TO_FOUNDER')} className={tabClass('ESCALATIONS_TO_FOUNDER')}>
              <AlertTriangle className="w-3.5 h-3.5 text-purple-400" /> Escalations to Founder
            </button>
            <button type="button" aria-pressed={activeTab === 'NOTIFICATIONS'} onClick={() => setActiveTab('NOTIFICATIONS')} className={tabClass('NOTIFICATIONS')}>
              <Bell className="w-3.5 h-3.5" /> Operational Notifications
            </button>
            <button type="button" aria-pressed={activeTab === 'MY_ACTIVITY'} onClick={() => setActiveTab('MY_ACTIVITY')} className={tabClass('MY_ACTIVITY')}>
              <ScrollText className="w-3.5 h-3.5" /> My Activity History
            </button>
            <button type="button" aria-pressed={activeTab === 'MY_ACCOUNT'} onClick={() => setActiveTab('MY_ACCOUNT')} className={tabClass('MY_ACCOUNT')}>
              <Shield className="w-3.5 h-3.5" /> My Account &amp; Security
            </button>
          </div>
        </div>

        {/* Tab Panel Viewports */}
        <div className="rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-6 shadow-sm">
          {loadError && (
            <div role="alert" className="mb-4 p-3 rounded bg-red-500/10 border border-red-500/20 text-red-600 text-xs">
              {loadError}
            </div>
          )}

          {actionNotice && (
            <div role="status" className="mb-4 p-3 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs">
              {actionNotice}
            </div>
          )}

          {/* Section 1: Operational Overview */}
          {activeTab === 'OPERATIONAL_OVERVIEW' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-text-primary">Admin Operational Dashboard</h2>
                  <p className="text-sm text-text-muted mt-1">
                    Welcome, {user?.email || 'Partner Administrator'}. All three partner administrator positions collaborate on creator support and platform health.
                  </p>
                </div>
                <button
                  onClick={() => setRefreshKey((k) => k + 1)}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Queues
                </button>
              </div>

              {/* Active Shift Card */}
              <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-brand-primary/10 flex items-center justify-center text-brand-primary font-bold">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-text-primary text-sm">
                      Active Shift: Admin Position #{user?.positionNumber ?? '—'}
                    </div>
                    <div className="text-xs text-text-muted">
                      Assignment: {user?.assignment || 'No assignment recorded'}
                    </div>
                  </div>
                </div>
                <div className="text-xs text-text-secondary bg-surface-raised px-3 py-1.5 rounded-control border border-border-light dark:border-border-dark">
                  Shared creator support across all three partner administrator positions.
                </div>
              </div>

              {/* Triage Overview Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('MY_TASKS')}
                  className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised hover:border-brand-primary text-left transition-colors space-y-2"
                >
                  <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center justify-between">
                    <span>Open Support Cases</span>
                    <LifeBuoy className="w-4 h-4 text-brand-primary" />
                  </span>
                  <span className="block text-3xl font-bold text-text-primary tabular-nums">
                    {overviewState === 'loading' ? '…' : overviewState === 'error' ? '—' : overviewStats.openCases}
                  </span>
                  <span className="block text-xs text-text-muted">
                    Creators awaiting operational response or technical guidance
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('WTP_REVIEWS')}
                  className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised hover:border-brand-primary text-left transition-colors space-y-2"
                >
                  <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center justify-between">
                    <span>Pending WTP Applications</span>
                    <FileCheck2 className="w-4 h-4 text-purple-500" />
                  </span>
                  <span className="block text-3xl font-bold text-text-primary tabular-nums">
                    {overviewState === 'loading' ? '…' : overviewState === 'error' ? '—' : overviewStats.pendingWtpp}
                  </span>
                  <span className="block text-xs text-text-muted">
                    Monetization program applications awaiting review
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('COMMUNITY_OPS')}
                  className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised hover:border-brand-primary text-left transition-colors space-y-2"
                >
                  <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center justify-between">
                    <span>Community Reports</span>
                    <Scale className="w-4 h-4 text-amber-500" />
                  </span>
                  <span className="block text-3xl font-bold text-text-primary tabular-nums">
                    {overviewState === 'loading' ? '…' : overviewState === 'error' ? '—' : overviewStats.openReports}
                  </span>
                  <span className="block text-xs text-text-muted">
                    Flagged videos, comments, and community guideline reports
                  </span>
                </button>
              </div>
              {overviewState === 'loading' && (
                <p role="status" className="text-xs text-text-muted">Loading current queue totals…</p>
              )}
              {overviewState === 'error' && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  Queue totals could not be loaded. Use Refresh Queues to retry.
                </p>
              )}
            </div>
          )}

          {/* Section 2: Creator Support Operations */}
          {activeTab === 'CREATOR_SUPPORT_OPS' && (
            <CreatorOperationalLookup
              onEscalatePayment={() => {
                setActiveTab('ESCALATIONS_TO_FOUNDER');
              }}
            />
          )}

          {/* Section 3: WTP Application Reviews */}
          {activeTab === 'WTP_REVIEWS' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-text-primary">Pending WTP Program Reviews</h2>
                  <p className="text-sm text-text-muted">
                    Review monetization applications. In accordance with platform policy, watch hours and subscriber metrics provide operational context, not rigid automated barriers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRefreshKey((k) => k + 1)}
                  disabled={isLoading}
                  className="text-xs px-3 py-1.5 rounded border border-border-light dark:border-border-dark bg-surface-raised disabled:opacity-50"
                >
                  Refresh Queue
                </button>
              </div>

              {actionError && (
                <div className="p-3 rounded bg-red-500/10 border border-red-500/20 text-red-600 text-xs">
                  {actionError}
                </div>
              )}

              {isLoading ? (
                <p role="status" className="py-8 text-center text-xs text-text-muted">Loading review queue…</p>
              ) : wtpp.map((app) => (
                <div
                  key={app.id}
                  className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div>
                    <div className="font-bold text-text-primary">
                      {app.channel?.name || 'Unknown Channel'} ({app.channel?.handle || 'No handle'})
                    </div>
                    <div className="text-xs text-text-muted mt-1">
                      Submitted on {new Date(app.submittedAt).toLocaleDateString()} • {app.subscriberCount} subscribers • {Number(app.channelWatchHours || 0).toFixed(1)} watch hours
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-2">
                    <input
                      type="text"
                      placeholder="Reviewer notes (required if rejecting)..."
                      value={reviewNotes[app.id] ?? ''}
                      onChange={(e) => setReviewNotes({ ...reviewNotes, [app.id]: e.target.value })}
                      className="text-xs px-2.5 py-1.5 rounded border border-border-light dark:border-border-dark bg-surface-subtle w-full sm:w-64"
                    />
                    <div className="flex gap-2">
                      <button
                        disabled={pendingAction !== null}
                        onClick={() => handleReviewWtpp(app.id, 'APPROVED')}
                        className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        disabled={pendingAction !== null}
                        onClick={() => handleReviewWtpp(app.id, 'REJECTED')}
                        className="px-3 py-1.5 text-xs font-semibold rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              ))}

              {!isLoading && wtpp.length === 0 && (
                <div className="text-xs text-text-muted italic py-8 text-center">
                  WTP application queue is clear. No pending creator applications.
                </div>
              )}
            </div>
          )}

          {/* Section 4: Community & Content Operations */}
          {activeTab === 'COMMUNITY_OPS' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-text-primary">Open Community Reports</h2>
              {actionError && (
                <div className="p-3 rounded bg-red-500/10 border border-red-500/20 text-red-600 text-xs">
                  {actionError}
                </div>
              )}

              {isLoading ? (
                <p role="status" className="py-8 text-center text-xs text-text-muted">Loading community reports…</p>
              ) : reports.map((r) => (
                <div
                  key={r.id}
                  className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="font-bold text-text-primary text-sm">
                      {r.reason} on {r.targetType}
                    </div>
                    <div className="text-xs text-text-muted mt-1">{r.details || 'No additional details provided.'}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleDismissReport(r.id)}
                      disabled={pendingAction !== null}
                      className="px-3 py-1.5 text-xs font-medium rounded border border-border-light dark:border-border-dark bg-surface-subtle text-text-secondary"
                    >
                      Dismiss
                    </button>
                    <button
                      onClick={() => handleActionReport(r.id)}
                      disabled={pendingAction !== null}
                      className="px-3 py-1.5 text-xs font-medium rounded bg-red-600 text-white"
                    >
                      Mark Action Taken
                    </button>
                  </div>
                </div>
              ))}

              {!isLoading && reports.length === 0 && (
                <div className="text-xs text-text-muted italic py-8 text-center">
                  Community reports queue is clear.
                </div>
              )}
            </div>
          )}

          {/* Section 5: My Assigned Tasks */}
          {activeTab === 'MY_TASKS' && <MyTasksViewer />}

          {/* Section 6: Escalations to Founder */}
          {activeTab === 'ESCALATIONS_TO_FOUNDER' && <EscalationsToFounderViewer />}

          {/* Section 7: Operational Notifications */}
          {activeTab === 'NOTIFICATIONS' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-text-primary">Operational Notifications</h2>
              <div className="space-y-2">
                {isLoading ? (
                  <p role="status" className="py-8 text-center text-xs text-text-muted">Loading notifications…</p>
                ) : notifications.map((n) => (
                  <div
                    key={n.id}
                    className="p-3 rounded-card border border-border-light dark:border-border-dark bg-surface-raised text-xs space-y-1"
                  >
                    <div className="font-semibold text-text-primary">{n.title}</div>
                    <div className="text-text-muted">{n.message}</div>
                    <div className="text-[10px] text-text-muted">{new Date(n.createdAt).toLocaleString()}</div>
                  </div>
                ))}
                {!isLoading && notifications.length === 0 && (
                  <div className="text-xs text-text-muted italic py-8 text-center">
                    No operational notifications at this time.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Section 8: My Activity History */}
          {activeTab === 'MY_ACTIVITY' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-text-primary">My Operational Activity History</h2>
              <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
                    <tr>
                      <th className="px-4 py-3">Timestamp</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3">Target Resource</th>
                      <th className="px-4 py-3">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-light dark:divide-border-dark text-xs">
                    {isLoading ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-text-muted">
                          Loading activity history…
                        </td>
                      </tr>
                    ) : myActivityLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-3 text-text-muted">{new Date(log.createdAt).toLocaleString()}</td>
                        <td className="px-4 py-3 font-semibold text-text-primary">{log.action}</td>
                        <td className="px-4 py-3 text-text-muted font-mono">{log.targetResource}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            {log.outcome}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {!isLoading && myActivityLogs.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-text-muted italic">
                          No operational actions recorded yet for this session.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Section 9: My Account & Security */}
          {activeTab === 'MY_ACCOUNT' && <MyAccountSecurity />}
        </div>
      </div>
    </div>
  );
};
