import React from 'react';
import { CheckCircle2, AlertTriangle, ShieldCheck, Ban } from 'lucide-react';
import {
  type CreatorWithdrawalReadinessResponse,
  formatMinorUnits,
  formatUtcDateTime,
} from './creatorFinanceTypes';

interface CreatorWithdrawalReadinessPanelProps {
  data: CreatorWithdrawalReadinessResponse | null;
  isLoading: boolean;
  error: string;
  selectedCurrency: string;
  availableCurrencies: string[];
  onCurrencyChange: (currency: string) => void;
}

export const CreatorWithdrawalReadinessPanel: React.FC<CreatorWithdrawalReadinessPanelProps> = ({
  data,
  isLoading,
  error,
  selectedCurrency,
  availableCurrencies,
  onCurrencyChange,
}) => {
  if (isLoading) {
    return (
      <p role="status" className="p-6 text-center text-xs text-text-muted">
        Checking withdrawal availability...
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

  const readiness = data.readiness;
  const ready = Boolean(readiness?.canRequestWithdrawal);
  const applicationStatus = data.accountChecks.wtppApplicationStatus.replaceAll('_', ' ');
  const accountStanding = data.accountChecks.userStanding.replaceAll('_', ' ');

  return (
    <div className="space-y-5">
      {/* Status & Currency Selector Banner */}
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-text-primary">
              Withdrawal availability ({selectedCurrency})
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              Designated Wallet Currency: <strong className="text-text-primary">{data.designatedWalletCurrency}</strong>
            </p>
          </div>
          <select
            aria-label="Withdrawal readiness currency"
            value={selectedCurrency}
            onChange={(e) => onCurrencyChange(e.target.value)}
            className="rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
          >
            {availableCurrencies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        <div className={`rounded-control p-4 border text-xs space-y-2 ${
          ready
            ? 'border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-200'
            : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
        }`}>
          <div className="flex items-center gap-2 font-bold text-sm">
            {ready ? <CheckCircle2 className="w-4 h-4 text-green-600" /> : <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
            <span>{readiness.availabilityMessage}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <div>
              <span className="text-text-muted">Available ({selectedCurrency}): </span>
              <strong className="font-mono">{formatMinorUnits(readiness.availableBalanceCents, selectedCurrency)}</strong>
            </div>
            <div>
              <span className="text-text-muted">Pending Payouts: </span>
              <strong className="font-mono">{formatMinorUnits(readiness.pendingPayoutCents, selectedCurrency)}</strong>
            </div>
            <div>
              <span className="text-text-muted">Escrow Restricted: </span>
              <strong className="font-mono">{formatMinorUnits(readiness.heldEscrowCents, selectedCurrency)}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Account status and creator-facing payment availability */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-text-primary">
            <ShieldCheck className="w-4 h-4 text-brand-primary" />
            <span>Account Verification &amp; Standing</span>
          </div>
          <ul className="space-y-2 text-text-secondary">
            <li className="flex items-center justify-between">
              <span>WTPP Partner Program</span>
              <strong className="text-text-primary">{applicationStatus}</strong>
            </li>
            <li className="flex items-center justify-between">
              <span>Account Standing</span>
              <strong className="text-text-primary">{accountStanding}</strong>
            </li>
            <li className="flex items-center justify-between">
              <span>Active account restrictions</span>
              <strong className="text-text-primary">{data.accountChecks.activeBlockingStrikesCount}</strong>
            </li>
            <li className="pt-1 border-t border-border text-[11px] text-text-muted">
              <strong className="text-text-secondary">Payment method:</strong>{' '}
              {data.accountChecks.payoutMethodAvailable
                ? 'A supported payment method is available.'
                : 'Payment details are not saved on your channel. They are requested only when supported withdrawals are available.'}
            </li>
          </ul>
        </div>

        <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-text-primary">
            <Ban className="w-4 h-4 text-text-muted" />
            <span>Withdrawal information</span>
          </div>
          <ul className="space-y-2 text-text-secondary">
            <li className="flex items-center justify-between">
              <span>Minimum withdrawal amount</span>
              <strong className="text-text-primary">
                {data.policies.minimumThresholdConfigured && data.policies.minimumThresholdCents
                  ? formatMinorUnits(data.policies.minimumThresholdCents, selectedCurrency)
                  : 'Not available yet'}
              </strong>
            </li>
            <li className="flex items-center justify-between">
              <span>Currency conversion</span>
              <strong className="text-text-primary">Balances remain in their original currency</strong>
            </li>
            <li className="pt-1 border-t border-border text-[11px] text-text-muted">
              Withdrawal terms, including any applicable fees or schedule, will be shown when they are available.
            </li>
          </ul>
        </div>
      </div>

      {/* Creator Payment Request History */}
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
        <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-text-primary">Withdrawal &amp; Payment Request History</h4>
          <div className="flex flex-wrap gap-3 text-[11px] text-text-muted">
            <span>Pending: <strong className="text-text-primary">{data.paymentSummaryByStatus.pendingOrProcessing}</strong></span>
            <span>Paid: <strong className="text-text-primary">{data.paymentSummaryByStatus.paid}</strong></span>
            <span>Failed: <strong className="text-text-primary">{data.paymentSummaryByStatus.failed}</strong></span>
            <span>Reversed: <strong className="text-text-primary">{data.paymentSummaryByStatus.reversedOrRefunded}</strong></span>
          </div>
        </div>

        {data.paymentHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-text-muted">
            No payment transactions yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-subtle text-text-secondary border-b border-border font-medium">
                <tr>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Provider</th>
                  <th className="py-2.5 px-3">Destination</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                  <th className="py-2.5 px-3">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-text-secondary">
                {data.paymentHistory.map((pt) => (
                  <tr key={pt.transactionId} className="hover:bg-surface-subtle/50">
                    <td className="py-2.5 px-3 whitespace-nowrap text-text-muted">{formatUtcDateTime(pt.createdAt)}</td>
                    <td className="py-2.5 px-3 font-medium text-text-primary">
                      {pt.provider === 'MTN_MOMO' ? 'MTN Mobile Money' : pt.provider === 'AIRTEL_MONEY' ? 'Airtel Money' : pt.provider}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">{pt.maskedPhone}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-text-primary">
                      {formatMinorUnits(pt.amountCents, pt.currency)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-subtle border border-border text-text-primary">
                        {pt.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-text-muted">
                      {pt.providerReference || pt.transactionId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
