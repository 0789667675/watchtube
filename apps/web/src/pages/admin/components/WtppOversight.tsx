import React, { useCallback, useEffect, useState } from 'react';
import { apiClient, getApiErrorMessage } from '../../../api/apiClient';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  History,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

type WtppStatus = 'NOT_APPLIED' | 'PENDING' | 'APPROVED' | 'REJECTED';

interface WtppHistoryEntry {
  id: string;
  action: string;
  actorRole: string;
  actorEmail: string | null;
  outcome: string;
  metadata: unknown;
  createdAt: string;
}

interface WtppApplication {
  id: string;
  status: WtppStatus;
  channelWatchHours: number;
  subscriberCount: number;
  submittedAt: string;
  reviewedAt: string | null;
  reviewerNotes: string | null;
  hasTaxId: boolean;
  hasNationalId: boolean;
  channel: {
    id: string;
    name: string;
    handle: string;
    userId: string;
    isMonetized: boolean;
  };
  history: WtppHistoryEntry[];
}

interface WtppOversightResult {
  applications: WtppApplication[];
  counts: Record<WtppStatus, number>;
}

const STATUS_OPTIONS: Array<{ value: '' | WtppStatus; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'NOT_APPLIED', label: 'Not applied' },
];

function statusBadge(status: WtppStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';
    case 'REJECTED':
      return 'border-red-500/30 bg-red-500/10 text-red-400';
    case 'PENDING':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    default:
      return 'border-border-dark bg-surface-subtle text-text-muted';
  }
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString();
}

export const WtppOversight: React.FC = () => {
  const [result, setResult] = useState<WtppOversightResult | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | WtppStatus>('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    const load = async () => {
      setIsLoading(true);
      setLoadError('');
      try {
        const response = await apiClient.get<WtppOversightResult>('/api/v1/admin/wtpp/oversight', {
          params: statusFilter ? { status: statusFilter } : undefined,
        });
        if (isCurrent) setResult(response.data);
      } catch (error) {
        if (isCurrent) {
          setLoadError(getApiErrorMessage(error, 'WTP oversight could not be loaded.'));
        }
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };
    void load();
    return () => {
      isCurrent = false;
    };
  }, [statusFilter, refreshKey]);

  const decide = useCallback(async (application: WtppApplication, status: 'APPROVED' | 'REJECTED') => {
    const reviewerNotes = (notes[application.id] ?? '').trim();
    if (status === 'REJECTED' && !reviewerNotes) {
      setActionError('A reviewer note is required to reject a WTP application.');
      return;
    }
    setPendingId(application.id);
    setActionError('');
    try {
      await apiClient.patch(`/api/v1/admin/wtpp/oversight/${application.id}/decision`, {
        status,
        ...(reviewerNotes ? { reviewerNotes } : {}),
      });
      setNotes((current) => {
        const next = { ...current };
        delete next[application.id];
        return next;
      });
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setActionError(getApiErrorMessage(error, 'The WTP decision could not be recorded.'));
    } finally {
      setPendingId(null);
    }
  }, [notes]);

  const counts = result?.counts;
  const applications = result?.applications ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-border-dark pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-brand-cyan" />
            <h2 className="text-xl font-bold text-text-primary">WTP Oversight &amp; Decisions</h2>
          </div>
          <p className="mt-1 text-xs text-text-muted">
            Founder-only visibility across all applications, eligibility context, and audited decisions.
            Review remains manual; existing approved earnings are never recalculated retroactively.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as '' | WtppStatus)}
            className="rounded-control border border-border-dark bg-surface-dark px-3 py-2 text-xs text-text-primary outline-none focus:ring-2 focus:ring-focus"
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value || 'ALL'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-control border border-border-dark bg-surface-subtle px-3 py-2 text-xs font-medium text-text-secondary transition hover:bg-surface-raised disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(['PENDING', 'APPROVED', 'REJECTED', 'NOT_APPLIED'] as WtppStatus[]).map((status) => (
          <div key={status} className="rounded-card border border-border-dark bg-surface-subtle p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
              {status.replace(/_/g, ' ')}
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-text-primary">
              {counts ? counts[status] : '—'}
            </div>
          </div>
        ))}
      </div>

      {loadError && (
        <div role="alert" className="rounded-control border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {loadError}
        </div>
      )}
      {actionError && (
        <div role="alert" className="rounded-control border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {actionError}
        </div>
      )}

      {isLoading && applications.length === 0 ? (
        <div className="py-16 text-center text-sm text-text-muted">
          <RefreshCw className="mx-auto mb-3 h-5 w-5 animate-spin text-brand-cyan" />
          Loading WTP applications…
        </div>
      ) : applications.length === 0 ? (
        <div className="rounded-card border border-border-dark bg-surface-subtle py-16 text-center">
          <ShieldCheck className="mx-auto mb-3 h-7 w-7 text-brand-cyan" />
          <p className="text-sm font-semibold text-text-primary">No applications match this filter.</p>
          <p className="mt-1 text-xs text-text-muted">Founder review queues are currently clear for this status.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {applications.map((application) => (
            <article
              key={application.id}
              className="rounded-card border border-border-dark bg-surface-subtle p-4 shadow-sm"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-bold text-text-primary">
                      {application.channel.name}
                    </h3>
                    <span className="font-mono text-[11px] text-text-muted">@{application.channel.handle}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusBadge(application.status)}`}>
                      {application.status.replace(/_/g, ' ')}
                    </span>
                    {application.channel.isMonetized && (
                      <span className="rounded-full border border-brand-cyan/30 bg-brand-cyan/10 px-2 py-0.5 text-[10px] font-semibold text-brand-cyan">
                        Monetization active
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
                    <span>Applied {formatDate(application.submittedAt)}</span>
                    <span>{application.subscriberCount.toLocaleString()} subscribers</span>
                    <span>{Number(application.channelWatchHours).toLocaleString()} watch hours</span>
                    <span>Tax ID: {application.hasTaxId ? 'on file' : 'not provided'}</span>
                    <span>National ID: {application.hasNationalId ? 'on file' : 'not provided'}</span>
                  </div>
                  {application.reviewedAt && (
                    <div className="text-xs text-text-muted">
                      Decided {formatDate(application.reviewedAt)}
                      {application.reviewerNotes ? ` · ${application.reviewerNotes}` : ''}
                    </div>
                  )}
                </div>

                {application.status === 'PENDING' && (
                  <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto">
                    <input
                      type="text"
                      maxLength={1000}
                      placeholder="Reviewer note (required to reject)"
                      value={notes[application.id] ?? ''}
                      onChange={(event) => setNotes((current) => ({
                        ...current,
                        [application.id]: event.target.value,
                      }))}
                      className="w-full rounded-control border border-border-dark bg-surface-dark px-3 py-2 text-xs text-text-primary outline-none focus:ring-2 focus:ring-focus lg:w-64"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pendingId !== null}
                        onClick={() => void decide(application, 'APPROVED')}
                        className="inline-flex items-center gap-1 rounded-control bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={pendingId !== null}
                        onClick={() => void decide(application, 'REJECTED')}
                        className="inline-flex items-center gap-1 rounded-control bg-red-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <details className="mt-3 border-t border-border-dark pt-3">
                <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                  <History className="h-3.5 w-3.5" /> Audit history ({application.history.length})
                </summary>
                {application.history.length === 0 ? (
                  <p className="mt-2 text-xs italic text-text-muted">No decisions recorded for this application yet.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {application.history.map((entry) => (
                      <li key={entry.id} className="flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                        <Clock className="h-3 w-3 shrink-0" />
                        <span className="text-text-secondary">{formatDate(entry.createdAt)}</span>
                        <span className="font-semibold text-text-primary">{entry.action}</span>
                        <span>by {entry.actorEmail || entry.actorRole}</span>
                        <span className="rounded border border-border-dark px-1.5 py-0.5 text-[10px]">
                          {entry.outcome}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </article>
          ))}
        </div>
      )}

      <div className="flex items-start gap-2 rounded-control border border-brand-cyan/20 bg-brand-cyan/5 p-3 text-xs text-text-muted">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-brand-cyan" />
        <p>
          Approving WTP enables monetization going forward. It does not invent retroactive watch hours,
          balances, or payouts. Rejections require a recorded reviewer note for creator communication.
        </p>
      </div>
    </div>
  );
};
