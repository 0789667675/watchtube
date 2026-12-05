import React, { useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { formatMinorUnits } from '../../../utils/currency';
import { Search, ShieldCheck, AlertCircle, Shield } from 'lucide-react';

interface CreatorFinancialSummary {
  channelId: string;
  channelName: string;
  handle?: string;
  isMonetized: boolean;
  designatedWalletCurrency?: string;
  totalSubscribers: number;
  totalVideos: number;
  availableCurrencies?: string[];
  balancesByCurrency?: Record<string, {
    currency: string;
    availableBalanceCents: string;
    pendingPayoutCents: string;
    heldEscrowCents: string;
    totalEarnedCents: string;
    totalPaidOutCents: string;
  }>;
  earnings: {
    totalEarnedCents: number | string;
    pendingPayoutCents: number | string;
    paidOutCents: number | string;
    availableBalanceCents?: number | string;
    heldEscrowCents?: number | string;
    currency: string;
  };
  subscriptions: {
    activeSubscribers: number;
    monthlySubscriptionRevenueCents: number | string;
  };
  recentTransactions?: Array<{
    id: string;
    type: string;
    amountCents: number | string;
    currency?: string;
    status: string;
    referenceId?: string;
    createdAt: string;
  }>;
}

export const CreatorFinancialLookup: React.FC = () => {
  const [channelIdInput, setChannelIdInput] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState<string>('');
  const [summary, setSummary] = useState<CreatorFinancialSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchSummary = async (channelId: string, currency?: string) => {
    setIsLoading(true);
    setError('');
    try {
      const query = currency ? `?currency=${encodeURIComponent(currency)}` : '';
      const res = await apiClient.get<CreatorFinancialSummary>(
        `/api/v1/admin/creator-support/channels/${channelId}/financial-summary${query}`
      );
      setSummary(res.data);
      setSelectedCurrency(res.data.earnings?.currency || currency || 'USD');
    } catch (err: any) {
      setSummary(null);
      if (err?.response?.status === 403) {
        setError(
          'Access denied: Creator wallet balances and financial records are strictly founder-only (SUPER_ADMIN). For creator assistance, use the Creator Support Operational Lookup or escalate to the Founder.',
        );
      } else if (err?.response?.status === 404) {
        setError('Channel not found or has no financial records.');
      } else if (err?.response?.status === 400 && err?.response?.data?.error) {
        setError(err.response.data.error);
      } else {
        setError('Failed to retrieve creator financial summary.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = channelIdInput.trim();
    if (!id) return;
    setSelectedCurrency('');
    await fetchSummary(id);
  };

  const handleCurrencySelect = async (curr: string) => {
    const id = summary?.channelId || channelIdInput.trim();
    if (!id) return;
    await fetchSummary(id, curr);
  };

  const formatAmount = (amount: number | string | undefined, currencyCode?: string) =>
    formatMinorUnits(amount, currencyCode || summary?.earnings?.currency || 'USD');

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-text-primary">Creator Financial Records &amp; Ledger</h2>
          <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
            <Shield className="w-3 h-3 text-brand-primary" /> Founder Exclusive
          </span>
        </div>
        <p className="text-sm text-text-muted mt-1">
          Inspect channel-specific earnings, wallet balance, pending payouts, and detailed transaction ledger records.
        </p>
      </div>

      {/* Lookup Form */}
      <form onSubmit={handleLookup} className="flex gap-2 max-w-xl">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
          <input
            type="text"
            required
            value={channelIdInput}
            onChange={(e) => setChannelIdInput(e.target.value)}
            placeholder="Enter Channel UUID to inspect..."
            className="w-full rounded-control border border-border-light bg-canvas-light pl-9 pr-3 py-2 text-sm text-text-primary focus:border-brand-primary dark:border-border-dark dark:bg-canvas-obsidian"
          />
        </div>
        <button
          type="submit"
          disabled={isLoading}
          className="rounded-control bg-brand-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-primary/90 disabled:opacity-50"
        >
          {isLoading ? 'Looking up…' : 'Inspect Channel'}
        </button>
      </form>

      {error && (
        <div className="flex items-center gap-2 rounded-card border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Financial Details Card */}
      {summary && (
        <div className="space-y-6">
          <div className="rounded-card border border-border-light bg-surface-raised p-6 shadow-sm dark:border-border-dark space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-light pb-4 dark:border-border-dark">
              <div>
                <h3 className="text-xl font-bold text-text-primary">{summary.channelName}</h3>
                <div className="text-xs text-text-muted font-mono">
                  {summary.handle ? `@${summary.handle} • ` : ''}ID: {summary.channelId}
                </div>
                {summary.designatedWalletCurrency && (
                  <div className="text-xs font-semibold text-brand-primary mt-1">
                    Designated Creator Earnings Currency: {summary.designatedWalletCurrency}
                    <span className="font-normal text-text-muted ml-1">
                      (preserved independently of WatchTube treasury FX conversions)
                    </span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {summary.availableCurrencies && summary.availableCurrencies.length > 0 && (
                  <div className="flex items-center gap-1 rounded-control bg-surface-subtle p-1 border border-border-light dark:border-border-dark">
                    {summary.availableCurrencies.map((curr) => (
                      <button
                        key={curr}
                        type="button"
                        onClick={() => handleCurrencySelect(curr)}
                        className={`px-2 py-0.5 rounded text-xs font-semibold transition ${
                          (selectedCurrency || summary.earnings.currency) === curr
                            ? 'bg-brand-primary text-white'
                            : 'text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {curr}
                      </button>
                    ))}
                  </div>
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${
                    summary.isMonetized
                      ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                      : 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {summary.isMonetized ? 'WTPP Monetized' : 'Monetization Inactive'}
                </span>
              </div>
            </div>

            {/* Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
              <div className="rounded-control bg-surface-subtle p-4">
                <div className="text-xs font-medium text-text-muted">Available ({summary.earnings?.currency || 'USD'})</div>
                <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  {formatAmount(summary.earnings?.availableBalanceCents ?? summary.earnings?.totalEarnedCents ?? 0)}
                </div>
              </div>
              <div className="rounded-control bg-surface-subtle p-4">
                <div className="text-xs font-medium text-text-muted">Total Earned ({summary.earnings?.currency || 'USD'})</div>
                <div className="mt-1 text-lg font-bold text-text-primary">
                  {formatAmount(summary.earnings?.totalEarnedCents ?? 0)}
                </div>
              </div>
              <div className="rounded-control bg-surface-subtle p-4">
                <div className="text-xs font-medium text-text-muted">Pending Payouts ({summary.earnings?.currency || 'USD'})</div>
                <div className="mt-1 text-lg font-bold text-brand-primary">
                  {formatAmount(summary.earnings?.pendingPayoutCents ?? 0)}
                </div>
              </div>
              <div className="rounded-control bg-surface-subtle p-4">
                <div className="text-xs font-medium text-text-muted">Held Escrow ({summary.earnings?.currency || 'USD'})</div>
                <div className="mt-1 text-lg font-bold text-amber-600 dark:text-amber-400">
                  {formatAmount(summary.earnings?.heldEscrowCents ?? 0)}
                </div>
              </div>
              <div className="rounded-control bg-surface-subtle p-4">
                <div className="text-xs font-medium text-text-muted">Disbursed Payouts ({summary.earnings?.currency || 'USD'})</div>
                <div className="mt-1 text-lg font-bold text-text-primary">
                  {formatAmount(summary.earnings?.paidOutCents ?? 0)}
                </div>
              </div>
            </div>

            {/* Subscriptions breakdown */}
            <div className="rounded-control border border-border-light p-4 dark:border-border-dark space-y-2">
              <div className="text-sm font-semibold text-text-primary">Channel Memberships &amp; Subscriptions</div>
              <div className="flex flex-wrap gap-6 text-xs text-text-secondary">
                <div>
                  Active Channel Subscribers: <span className="font-bold text-text-primary">{summary.subscriptions?.activeSubscribers ?? 0}</span>
                </div>
                <div>
                  Estimated Monthly Subscription Run-rate: <span className="font-bold text-text-primary">{formatAmount(summary.subscriptions?.monthlySubscriptionRevenueCents ?? 0)}</span>
                </div>
              </div>
            </div>

            {/* Recent Transactions */}
            {summary.recentTransactions && summary.recentTransactions.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-sm font-bold text-text-primary">Recent Channel Payouts &amp; Settlements</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-light text-text-muted dark:border-border-dark">
                        <th className="pb-2 font-medium">Type</th>
                        <th className="pb-2 font-medium">Amount</th>
                        <th className="pb-2 font-medium">Status</th>
                        <th className="pb-2 font-medium">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-light dark:divide-border-dark">
                      {summary.recentTransactions.map((tx) => (
                        <tr key={tx.id}>
                          <td className="py-2 font-medium text-text-primary">{tx.type}</td>
                          <td className="py-2 font-mono">{formatAmount(tx.amountCents, tx.currency)}</td>
                          <td className="py-2">
                            <span className="rounded bg-surface-subtle px-2 py-0.5 text-[11px] font-medium">
                              {tx.status}
                            </span>
                          </td>
                          <td className="py-2 text-text-muted">{new Date(tx.createdAt).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
