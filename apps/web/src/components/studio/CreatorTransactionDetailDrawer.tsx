import React, { useEffect } from 'react';
import { X, ArrowRight, FileCheck2, ShieldAlert, Smartphone, GitCompareArrows } from 'lucide-react';
import {
  type CreatorTransactionDetailResponse,
  formatBpsAsPercent,
  formatMinorUnits,
  formatUtcDateTime,
} from './creatorFinanceTypes';

interface CreatorTransactionDetailDrawerProps {
  isOpen: boolean;
  isLoading: boolean;
  error: string;
  detail: CreatorTransactionDetailResponse | null;
  onClose: () => void;
  onSelectTransactionId?: (txId: string) => void;
}

export const CreatorTransactionDetailDrawer: React.FC<CreatorTransactionDetailDrawerProps> = ({
  isOpen,
  isLoading,
  error,
  detail,
  onClose,
  onSelectTransactionId,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const tx = detail?.transaction;
  const curr = tx?.currency || 'USD';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-detail-title"
    >
      <div className="h-full w-full max-w-2xl overflow-y-auto rounded-none sm:rounded-card border border-border bg-surface-light dark:bg-surface-dark p-5 sm:p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h3 id="tx-detail-title" className="text-base font-bold text-text-primary">
              Transaction Activity Detail
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              Transaction record and details
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction detail"
            className="p-1.5 rounded-control border border-border bg-surface-subtle hover:bg-surface-hover text-text-secondary transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isLoading && (
          <p role="status" className="py-8 text-center text-xs text-text-muted">
            Loading transaction details...
          </p>
        )}

        {!isLoading && error && (
          <div role="alert" className="p-4 rounded-card border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        {!isLoading && !error && tx && (
          <div className="space-y-5 text-xs">
            {/* Core Summary Card */}
            <div className="rounded-card border border-border bg-surface-subtle p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-primary/10 text-brand-primary border border-brand-primary/20">
                    {tx.categoryLabel}
                  </span>
                  <span className="ml-2 font-mono text-[11px] text-text-muted">{tx.transactionType}</span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-surface-light dark:bg-surface-dark text-text-primary">
                  {tx.status}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <div className="text-[11px] text-text-muted">Balance Before</div>
                  <div className="font-mono font-semibold text-sm text-text-primary mt-0.5">
                    {formatMinorUnits(tx.balanceBeforeCents, curr)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-text-muted">Balance Impact ({curr})</div>
                  <div className={`font-mono font-bold text-sm mt-0.5 ${
                    tx.amountCents.startsWith('-')
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-green-600 dark:text-green-400'
                  }`}>
                    {tx.amountCents.startsWith('-') ? '' : '+'}{formatMinorUnits(tx.amountCents, curr)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-text-muted">Balance After</div>
                  <div className="font-mono font-semibold text-sm text-text-primary mt-0.5">
                    {formatMinorUnits(tx.balanceAfterCents, curr)}
                  </div>
                </div>
              </div>

              <div className="border-t border-border pt-3 space-y-1.5 text-text-secondary">
                <div>
                  <span className="font-semibold text-text-primary">Source:</span> {tx.source}
                </div>
                <div>
                  <span className="font-semibold text-text-primary">Explanation:</span> {tx.explanation}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-1 text-[11px] text-text-muted">
                  <div>
                    <span className="font-medium text-text-secondary">Date:</span> {formatUtcDateTime(tx.createdAt)}
                  </div>
                  <div className="font-mono truncate" title={tx.referenceId}>
                    <span className="font-sans font-medium text-text-secondary">Ref:</span> {tx.referenceId}
                  </div>
                  <div className="font-mono truncate" title={tx.id}>
                    <span className="font-sans font-medium text-text-secondary">TX ID:</span> {tx.id}
                  </div>
                  <div>
                    <span className="font-medium text-text-secondary">Currency:</span> {curr}
                  </div>
                </div>
              </div>
            </div>

            {/* Verified Attribution Explanation if Present */}
            {detail.attributionExplanation ? (
              <div className="rounded-card border border-border p-4 space-y-2.5 bg-surface-light dark:bg-surface-dark">
                <div className="flex items-center gap-2 font-bold text-text-primary">
                  <FileCheck2 className="w-4 h-4 text-brand-primary" />
                  <span>Earnings calculation details</span>
                </div>
                <div className="text-[11px] text-text-muted">
                  Provider: <span className="font-semibold text-text-primary">{detail.attributionExplanation.provider}</span>
                  {' · '}Period: <span className="font-semibold text-text-primary">{detail.attributionExplanation.periodMonth}</span>
                </div>
                {detail.attributionExplanation.video?.title && (
                  <div className="text-xs text-text-secondary">
                    Content: <span className="font-medium text-text-primary">{detail.attributionExplanation.video.title}</span>
                    {detail.attributionExplanation.isShort ? ' (Short)' : ''}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="p-2 rounded bg-surface-subtle">
                    <div className="text-[10px] text-text-muted">Reported Gross</div>
                    <div className="font-mono font-semibold text-text-primary">
                      {formatMinorUnits(detail.attributionExplanation.reportedGrossRevenueCents, curr)}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-surface-subtle">
                    <div className="text-[10px] text-text-muted">Deductions &amp; Adjustments</div>
                    <div className="font-mono font-semibold text-text-primary">
                      {formatMinorUnits(
                        (
                          BigInt(detail.attributionExplanation.providerFeeCents)
                          + BigInt(detail.attributionExplanation.invalidTrafficDeductionCents)
                        ).toString(),
                        curr,
                      )}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-surface-subtle">
                    <div className="text-[10px] text-text-muted">Eligible Net</div>
                    <div className="font-mono font-semibold text-text-primary">
                      {formatMinorUnits(detail.attributionExplanation.verifiedNetRevenueCents, curr)}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-surface-subtle">
                    <div className="text-[10px] text-text-muted">Creator Credit ({formatBpsAsPercent(detail.attributionExplanation.appliedCreatorShareBps)})</div>
                    <div className="font-mono font-bold text-green-600 dark:text-green-400">
                      {formatMinorUnits(detail.attributionExplanation.creatorAttributableCents, curr)}
                    </div>
                  </div>
                </div>
                {detail.attributionExplanation.isShort && detail.attributionExplanation.appliedShortsRateBps !== null && (
                  <div className="text-[11px] text-text-muted">
                    Applied Shorts rate snapshot: {formatBpsAsPercent(detail.attributionExplanation.appliedShortsRateBps)}
                  </div>
                )}
              </div>
            ) : null}

            {/* Escrow History if Present */}
            {detail.escrowDetail && (
              <div className="rounded-card border border-border p-4 space-y-2.5 bg-surface-light dark:bg-surface-dark">
                <div className="flex items-center gap-2 font-bold text-text-primary">
                  <ShieldAlert className="w-4 h-4 text-orange-500" />
                  <span>Escrow hold history</span>
                </div>
                <div className="text-xs text-text-secondary">
                  Status: <span className="font-semibold text-text-primary">{detail.escrowDetail.status}</span>
                  {' · '}Held: <span className="font-mono font-semibold">{formatMinorUnits(detail.escrowDetail.heldAmountCents, detail.escrowDetail.currency)}</span>
                  {detail.escrowDetail.videoTitle ? ` · Video: ${detail.escrowDetail.videoTitle}` : ''}
                </div>
                {detail.escrowDetail.events.length > 0 && (
                  <ul className="space-y-1.5 pt-1">
                    {detail.escrowDetail.events.map((ev) => (
                      <li key={ev.id} className="p-2 rounded bg-surface-subtle text-[11px] flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-text-primary">{ev.eventType}</span>
                          {' '}({ev.previousStatus || 'NEW'} <ArrowRight className="inline w-3 h-3" /> {ev.newStatus})
                          {ev.reason ? <div className="text-text-muted mt-0.5">{ev.reason}</div> : null}
                        </div>
                        <span className="text-text-muted whitespace-nowrap">{formatUtcDateTime(ev.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Payout History if Present */}
            {detail.payoutDetail && (
              <div className="rounded-card border border-border p-4 space-y-2 bg-surface-light dark:bg-surface-dark">
                <div className="flex items-center gap-2 font-bold text-text-primary">
                  <Smartphone className="w-4 h-4 text-brand-primary" />
                  <span>Withdrawal Request Details</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-text-secondary">
                  <div>Provider: <span className="font-semibold text-text-primary">{detail.payoutDetail.provider}</span></div>
                  <div>Destination: <span className="font-mono text-text-primary">{detail.payoutDetail.maskedPhone}</span></div>
                  <div>Status: <span className="font-semibold text-text-primary">{detail.payoutDetail.status}</span></div>
                  <div>Finalized: <span className="text-text-primary">{formatUtcDateTime(detail.payoutDetail.finalizedAt)}</span></div>
                  {detail.payoutDetail.providerReference && (
                    <div className="sm:col-span-2 font-mono text-[11px] text-text-muted">
                      Provider Reference: {detail.payoutDetail.providerReference}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Related Correction / Reversal / Lifecycle Links */}
            {detail.relatedEntries.length > 0 && (
              <div className="rounded-card border border-border p-4 space-y-2 bg-surface-light dark:bg-surface-dark">
                <div className="flex items-center gap-2 font-bold text-text-primary">
                  <GitCompareArrows className="w-4 h-4 text-brand-primary" />
                  <span>Related transactions</span>
                </div>
                <div className="space-y-1.5">
                  {detail.relatedEntries.map((rel) => (
                    <div
                      key={rel.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-surface-subtle text-[11px]"
                    >
                      <div>
                        <span className="font-semibold text-text-primary">{rel.categoryLabel}</span>
                        <span className="ml-2 font-mono text-text-muted">{rel.referenceId}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold text-text-primary">
                          {formatMinorUnits(rel.amountCents, curr)}
                        </span>
                        {onSelectTransactionId && (
                          <button
                            type="button"
                            onClick={() => onSelectTransactionId(rel.id)}
                            className="text-brand-primary hover:underline font-medium"
                          >
                            Inspect
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
