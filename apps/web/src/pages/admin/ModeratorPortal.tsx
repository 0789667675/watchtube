import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import { CheckCircle2, Home, Lock, LogOut, RefreshCw, Shield, X } from 'lucide-react';
import { apiClient } from '../../api/apiClient';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { ThemeToggle } from '../../components/theme/ThemeToggle';

interface AssignedReport {
  id: string;
  targetType: 'VIDEO' | 'COMMENT' | 'CHANNEL';
  targetId: string;
  reason: string;
  details: string | null;
  status: 'OPEN' | 'UNDER_REVIEW';
  createdAt: string;
}

export const ModeratorPortal: React.FC = () => {
  const { state, logout } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const [reports, setReports] = useState<AssignedReport[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const canViewReports = user?.permissions?.includes('moderation.reports.view') ?? false;
  const canResolveReports = user?.permissions?.includes('moderation.reports.resolve') ?? false;

  const loadReports = useCallback(async () => {
    if (!canViewReports) return;
    setIsLoading(true);
    setError('');
    try {
      const response = await apiClient.get<AssignedReport[]>('/api/v1/admin/moderation/reports');
      setReports(response.data);
    } catch (requestError: any) {
      setError(requestError.response?.data?.error || 'Unable to load reports assigned to your queue.');
    } finally {
      setIsLoading(false);
    }
  }, [canViewReports]);

  useEffect(() => {
    void loadReports();
  }, [loadReports, refreshKey]);

  if (state.status === 'authenticated' && user?.role !== 'MODERATOR') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas-light p-6 text-text-primary dark:bg-canvas-obsidian">
        <section role="alert" className="max-w-md rounded-card border border-border bg-surface-light p-6 text-center dark:bg-surface-dark">
          <h1 className="text-lg font-bold">Moderator Access Restricted</h1>
          <p className="mt-2 text-sm text-text-muted">This portal is available only to active MODERATOR accounts.</p>
        </section>
      </main>
    );
  }

  const resolveReport = async (reportId: string, status: 'ACTION_TAKEN' | 'DISMISSED') => {
    const confirmation = status === 'ACTION_TAKEN'
      ? 'Mark this report as action taken?'
      : 'Dismiss this report without further action?';
    if (!window.confirm(confirmation)) return;

    setError('');
    setNotice('');
    setPendingAction(reportId);
    try {
      await apiClient.patch(`/api/v1/admin/moderation/reports/${reportId}`, { status });
      setNotice(status === 'ACTION_TAKEN' ? 'Report marked as action taken.' : 'Report dismissed.');
      setRefreshKey((key) => key + 1);
    } catch (requestError: any) {
      setError(requestError.response?.data?.error || 'Unable to update this assigned report.');
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-canvas-light text-text-primary dark:bg-canvas-obsidian">
      <header className="sticky top-0 z-30 border-b border-border-light bg-surface-raised px-6 py-4 dark:border-border-dark">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/" aria-label="WatchTube home" className="shrink-0">
              <ApertureLogo className="h-7 w-7 text-brand-primary" />
            </Link>
            <div>
              <h1 className="text-base font-bold">WatchTube Moderator Portal</h1>
              <p className="text-xs text-text-muted">Only assigned moderation responsibilities and reports are available here.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-control border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-subtle"
            >
              <Home className="h-3.5 w-3.5" /> Home
            </Link>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 rounded-control border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 p-6">
        <section className="rounded-card border border-border-light bg-surface-raised p-5 dark:border-border-dark">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-brand-primary" />
            <h2 className="font-semibold">Your moderation assignment</h2>
          </div>
          <p className="mt-2 text-sm">{user?.assignment || 'No assignment description is available.'}</p>
          <p className="mt-1 text-xs text-text-muted">
            Responsibilities: {user?.responsibilities?.join(', ') || 'None specified'}
          </p>
          <p className="mt-1 text-xs text-text-muted">
            Permissions: {user?.permissions?.join(', ') || 'No moderation permissions are assigned.'}
          </p>
        </section>

        {error && <div role="alert" className="flex items-center justify-between rounded border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
          {error}
          <button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X className="h-4 w-4" /></button>
        </div>}

        {notice && (
          <div role="status" className="flex items-center justify-between rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
            <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> {notice}</span>
            <button type="button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X className="h-4 w-4" /></button>
          </div>
        )}

        {canViewReports ? (
          <section className="space-y-4 rounded-card border border-border-light bg-surface-raised p-5 dark:border-border-dark">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Reports assigned to you</h2>
              <button
                type="button"
                onClick={() => setRefreshKey((key) => key + 1)}
                disabled={isLoading}
                className="inline-flex items-center gap-1 rounded border border-border px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
            {isLoading ? <p className="py-8 text-center text-sm text-text-muted">Loading assigned reports…</p>
              : reports.length === 0 ? <p className="py-8 text-center text-sm text-text-muted">There are no open reports assigned to your queue.</p>
                : reports.map((report) => (
                  <article key={report.id} className="space-y-2 border-t border-border-light py-4 dark:border-border-dark">
                    <div className="flex flex-wrap justify-between gap-2">
                      <strong>{report.targetType} report · {report.reason}</strong>
                      <span className="text-xs text-text-muted">{new Date(report.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="break-all font-mono text-xs text-text-muted">Target: {report.targetId}</p>
                    {report.details && <p className="whitespace-pre-wrap text-sm">{report.details}</p>}
                    {canResolveReports && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void resolveReport(report.id, 'ACTION_TAKEN')}
                          disabled={pendingAction !== null}
                          className="rounded bg-brand-action px-3 py-1.5 text-xs font-semibold text-brand-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {pendingAction === report.id ? 'Updating…' : 'Take action'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void resolveReport(report.id, 'DISMISSED')}
                          disabled={pendingAction !== null}
                          className="rounded border border-border px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Dismiss report
                        </button>
                      </div>
                    )}
                  </article>
                ))}
          </section>
        ) : (
          <section className="rounded-card border border-border-light bg-surface-raised p-6 text-center dark:border-border-dark">
            <Lock className="mx-auto h-6 w-6 text-text-muted" />
            <h2 className="mt-2 font-semibold">No report queue permission</h2>
            <p className="mt-1 text-sm text-text-muted">The Founder must assign report-view responsibility before reports appear here.</p>
          </section>
        )}
      </main>
    </div>
  );
};
