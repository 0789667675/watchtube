import React from 'react';
import { Calculator, Info } from 'lucide-react';
import {
  type CreatorEarningsBreakdownResponse,
  formatBpsAsPercent,
  formatMinorUnits,
} from './creatorFinanceTypes';

interface CreatorEarningsBreakdownPanelProps {
  data: CreatorEarningsBreakdownResponse | null;
  isLoading: boolean;
  error: string;
  selectedCurrency: string;
}

export const CreatorEarningsBreakdownPanel: React.FC<CreatorEarningsBreakdownPanelProps> = ({
  data,
  isLoading,
  error,
  selectedCurrency,
}) => {
  if (isLoading) {
    return (
      <p role="status" className="p-6 text-center text-xs text-text-muted">
        Loading verified revenue attribution breakdowns...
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

  const verifiedItems = data.items.filter((line) =>
    line.status === 'VERIFIED_CREDITED' || line.status === 'VERIFIED_ESCROW_HELD');
  const summaryEntries = Object.values(data.summaryByCurrency || {}).filter((sum) =>
    sum.creditedLineCount > 0 || sum.escrowedLineCount > 0);

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-2">
        <div className="flex items-center gap-2">
          <Calculator className="w-4 h-4 text-brand-primary" />
          <h3 className="text-sm font-bold text-text-primary">
            Earnings Calculation &amp; Revenue Transparency ({selectedCurrency})
          </h3>
        </div>
        <div className="flex items-start gap-2 rounded-control bg-surface-subtle p-3 text-xs text-text-secondary border border-border">
          <Info className="w-4 h-4 shrink-0 text-brand-primary mt-0.5" />
          <p>
            {verifiedItems.length === 0
              ? `No verified earnings have been recorded for this period in ${selectedCurrency}.`
              : 'Amounts shown here come from verified earnings records for the selected period.'}
          </p>
        </div>
      </div>

      {/* Per-currency rollups — never combined across currencies */}
      {summaryEntries.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {summaryEntries.map((sum) => (
            <div key={sum.currency} className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wide text-text-primary">
                Verified earnings — {sum.currency}
                </h4>
                <span className="text-[11px] text-text-muted">
                  {sum.creditedLineCount} credited · {sum.escrowedLineCount} escrowed
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">                  Reported Revenue</div>
                  <div className="font-mono font-semibold text-text-primary">
                    {formatMinorUnits(sum.reportedGrossRevenueCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Provider Deductions</div>
                  <div className="font-mono font-semibold text-text-primary">
                    {formatMinorUnits(sum.providerFeeCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Traffic Deductions</div>
                  <div className="font-mono font-semibold text-text-primary">
                    {formatMinorUnits(sum.invalidTrafficDeductionCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Eligible Net Revenue</div>
                  <div className="font-mono font-semibold text-text-primary">
                    {formatMinorUnits(sum.verifiedNetRevenueCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Escrow Restricted</div>
                  <div className="font-mono font-semibold text-orange-600 dark:text-orange-400">
                    {formatMinorUnits(sum.escrowWithheldCents, sum.currency)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-surface-subtle">
                  <div className="text-[10px] text-text-muted">Final Creator Credit</div>
                  <div className="font-mono font-bold text-green-600 dark:text-green-400">
                    {formatMinorUnits(sum.creatorAttributableCents, sum.currency)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Detailed Calculation Lines */}
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h4 className="text-xs font-bold text-text-primary">Verified Video Attribution Records</h4>
          <span className="text-[11px] text-text-muted">{verifiedItems.length} record(s)</span>
        </div>

        {verifiedItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-text-muted">
            No verified earnings calculation breakdowns are available yet for your channel in {selectedCurrency}.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {verifiedItems.map((line) => (
              <div key={line.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-text-primary">{line.videoTitle || line.videoId}</span>
                    {line.isShort && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-brand-primary/10 text-brand-primary text-[10px] font-semibold">
                        SHORT
                      </span>
                    )}
                    <div className="text-[11px] text-text-muted mt-0.5">
                      Revenue source: {line.provider} · Period: {line.periodMonth}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold text-green-600 dark:text-green-400">
                      +{formatMinorUnits(line.creatorAttributableCents, line.currency)}
                    </div>
                    <div className="text-[10px] font-semibold text-text-muted">
                      {line.status === 'VERIFIED_CREDITED' ? 'Credited' : 'Held in escrow'}
                    </div>
                  </div>
                </div>

                <div className="rounded bg-surface-subtle p-2.5 font-mono text-[11px] text-text-secondary">
                  {line.formulaSummary}
                </div>

                <div className="flex flex-wrap gap-4 text-[11px] text-text-muted">
                  <span>Recorded Share: <strong className="text-text-primary">{formatBpsAsPercent(line.appliedCreatorShareBps)}</strong></span>
                  {line.isShort && line.appliedShortsRateBps !== null && (
                    <span>Shorts Share: <strong className="text-text-primary">{formatBpsAsPercent(line.appliedShortsRateBps)}</strong></span>
                  )}
                  {BigInt(line.escrowWithheldCents) > 0n && (
                    <span className="text-orange-600 dark:text-orange-400">
                      Escrow withheld: <strong className="font-mono">{formatMinorUnits(line.escrowWithheldCents, line.currency)}</strong>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
