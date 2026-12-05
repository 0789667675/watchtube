import React from 'react';
import { ShieldAlert, Lock, ArrowRight } from 'lucide-react';
import {
  type CreatorEscrowsResponse,
  formatMinorUnits,
  formatUtcDateTime,
} from './creatorFinanceTypes';

interface CreatorEscrowPanelProps {
  data: CreatorEscrowsResponse | null;
  isLoading: boolean;
  error: string;
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
}

export const CreatorEscrowPanel: React.FC<CreatorEscrowPanelProps> = ({
  data,
  isLoading,
  error,
  statusFilter,
  onStatusFilterChange,
}) => {
  if (isLoading) {
    return (
      <p role="status" className="p-6 text-center text-xs text-text-muted">
        Loading channel escrow holds and resolution history...
      </p>
    );
  }

  if (error) {
    return (
      <div role="alert" className="p-4 rounded-card border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const summaryEntries = Object.values(data.summaryByCurrency || {});

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-orange-500" />
            <h3 className="text-sm font-bold text-text-primary">Escrow Holds &amp; Dispute Transparency</h3>
          </div>
          <select
            aria-label="Filter escrow status"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
          >
            <option value="">All Hold Statuses</option>
            <option value="HELD">HELD (Restricted)</option>
            <option value="RELEASED_TO_CREATOR">RELEASED_TO_CREATOR</option>
            <option value="TRANSFERRED_TO_CLAIMANT">TRANSFERRED_TO_CLAIMANT</option>
            <option value="REFUNDED">REFUNDED</option>
          </select>
        </div>

        <div className="flex items-start gap-2 rounded-control bg-surface-subtle p-3 text-xs text-text-secondary border border-border">
          <Lock className="w-4 h-4 shrink-0 text-text-muted mt-0.5" />
          <p>{data.governanceNotice}</p>
        </div>
      </div>

      {/* Per-Currency Escrow Summaries */}
      {summaryEntries.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {summaryEntries.map((sum) => (
            <div key={sum.currency} className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-2 text-xs">
              <div className="font-bold text-text-primary">Escrow Summary ({sum.currency})</div>
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Active Restricted ({sum.activeCount})</div>
                  <div className="font-mono font-bold text-orange-600 dark:text-orange-400">
                    {formatMinorUnits(sum.activeHeldCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Released ({sum.releasedCount})</div>
                  <div className="font-mono font-semibold text-green-600 dark:text-green-400">
                    {formatMinorUnits(sum.releasedTotalCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Forfeited ({sum.forfeitedCount})</div>
                  <div className="font-mono font-semibold text-text-primary">
                    {formatMinorUnits(sum.forfeitedTotalCents, sum.currency)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Hold Items + Append-Only Event Timelines */}
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
        {data.items.length === 0 ? (
          <div className="p-8 text-center text-xs text-text-muted">
            No copyright escrow holds exist on your channel.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {data.items.map((hold) => {
              const isHeld = hold.status === 'HELD';
              return (
                <div key={hold.id} className="p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-text-primary">{hold.videoTitle || hold.videoId}</div>
                      <div className="text-[11px] text-text-muted mt-0.5">
                        Hold ID: <span className="font-mono">{hold.id}</span> · Claim Ref: <span className="font-mono">{hold.claimId}</span>
                      </div>
                      <div className="text-[11px] text-text-muted mt-0.5">
                        Created: {formatUtcDateTime(hold.createdAt)}
                        {hold.resolvedAt ? ` · Resolved: ${formatUtcDateTime(hold.resolvedAt)}` : ''}
                      </div>
                    </div>
                    <div className="text-right space-y-1">
                      <div className="font-mono font-bold text-sm text-text-primary">
                        {formatMinorUnits(hold.heldAmountCents, hold.currency)}
                      </div>
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        isHeld
                          ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/30'
                          : hold.status === 'RELEASED_TO_CREATOR'
                            ? 'bg-green-500/10 text-green-600 dark:text-green-400 border border-green-500/30'
                            : 'bg-surface-subtle text-text-secondary border border-border'
                      }`}>
                        {hold.status} · {isHeld ? 'RESTRICTED' : hold.availabilityState || 'RESOLVED'}
                      </span>
                    </div>
                  </div>

                  {hold.availabilityExplanation && (
                    <p className="rounded bg-surface-subtle p-2.5 text-[11px] text-text-secondary">
                      {hold.availabilityExplanation}
                    </p>
                  )}

                  {hold.events.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-text-secondary">Escrow Lifecycle History</div>
                      <ul className="space-y-1">
                        {hold.events.map((ev) => (
                          <li key={ev.id} className="p-2 rounded bg-surface-subtle/70 border border-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div>
                              <span className="font-semibold text-text-primary">{ev.eventType}</span>
                              {' '}({ev.previousStatus || 'NEW'} <ArrowRight className="inline w-3 h-3" /> {ev.newStatus})
                              {ev.reason ? <div className="text-text-muted mt-0.5">{ev.reason}</div> : null}
                            </div>
                            <span className="text-text-muted">{formatUtcDateTime(ev.createdAt)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
