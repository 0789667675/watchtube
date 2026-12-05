import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { formatMinorUnits } from '../../../utils/currency';
import {
  Shield,
  RefreshCw,
  Smartphone,
} from 'lucide-react';

interface PaymentData {
  providers: {
    mtnMoMo: {
      configured: boolean;
      environment: string;
      webhookConfigured: boolean;
    };
    airtelMoney: {
      configured: boolean;
      environment: string;
      webhookConfigured: boolean;
    };
  };
  pendingPayouts: {
    count: number;
    totalAmountCents: string;
    currency: string;
  };
  pendingPayoutsByCurrency?: Record<string, { count: number; totalAmountCents: string; currency: string }>;
  recentPayouts: Array<{
    id: string;
    channelId: string;
    channelName: string;
    channelHandle: string;
    amountCents: string;
    currency?: string;
    status: string;
    referenceId: string;
    createdAt: string;
  }>;
  recentPaymentTransactions?: Array<{
    transactionId: string;
    kind: string;
    provider: string;
    channelId: string | null;
    amountCents: string;
    currency: string;
    maskedPhone: string;
    providerReference: string | null;
    status: string;
    reconciliationRequired: boolean;
    failureReason: string | null;
    parentTransactionId: string | null;
    createdAt: string;
    finalizedAt: string | null;
  }>;
  recentWebhookEvents?: Array<{
    id: string;
    provider: string;
    webhookEventId: string;
    providerReference: string | null;
    reportedStatus: string | null;
    signatureVerified: boolean;
    processedAt: string;
  }>;
  timestamp: string;
}

interface PaymentsWithdrawalsViewerProps {
  initialData?: PaymentData | null;
  initialError?: string;
  initialPermissionDenied?: boolean;
}

export const PaymentsWithdrawalsViewer: React.FC<PaymentsWithdrawalsViewerProps> = ({
  initialData = null,
  initialError = '',
  initialPermissionDenied = false,
}) => {
  const [data, setData] = useState<PaymentData | null>(initialData);
  const [isLoading, setIsLoading] = useState(!initialData && !initialError && !initialPermissionDenied);
  const [error, setError] = useState(initialError);
  const [permissionDenied, setPermissionDenied] = useState(initialPermissionDenied);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if ((initialData || initialError || initialPermissionDenied) && refreshKey === 0) {
      return;
    }
    let isCurrent = true;
    const fetchPayments = async () => {
      setIsLoading(true);
      setError('');
      setPermissionDenied(false);
      try {
        const res = await apiClient.get<PaymentData>('/api/v1/admin/payments/summary');
        if (isCurrent) setData(res.data);
      } catch (err: any) {
        if (!isCurrent) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          setPermissionDenied(true);
        } else {
          setError('Unable to load payment and withdrawal records.');
        }
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchPayments();
    return () => {
      isCurrent = false;
    };
  }, [refreshKey, initialData, initialError, initialPermissionDenied]);

  const formatAmount = (centsStr: string, currency: string) => formatMinorUnits(centsStr, currency);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Payments, Gateways & Creator Withdrawals</h2>
            <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
              <Shield className="w-3 h-3 text-brand-primary" /> Founder Exclusive
            </span>
          </div>
          <p className="text-sm text-text-muted mt-1">
            Executive oversight of mobile money payment integrations, creator payout queue, and disbursement ledger history.
          </p>
        </div>
        <button
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Payments
        </button>
      </div>

      {permissionDenied && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-sm">
          Permission Denied — Mobile money gateway details and creator payout ledgers are restricted strictly to Founder (`SUPER_ADMIN`).
        </div>
      )}

      {!permissionDenied && error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* Provider Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* MTN MoMo */}
        <div className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-amber-500" />
              <span className="font-bold text-text-primary">MTN MoMo Gateway</span>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                data?.providers.mtnMoMo.configured
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
              }`}
            >
              {data?.providers.mtnMoMo.configured ? 'Configured' : 'Sandbox / Unconfigured'}
            </span>
          </div>
          <p className="text-xs text-text-muted">
            Used for mobile money disbursements in Rwanda and regional telecommunications corridors.
          </p>
          <div className="text-xs text-text-muted space-y-1 border-t border-border-light dark:border-border-dark pt-2">
            <div>Environment: <span className="font-mono text-text-primary">{data?.providers.mtnMoMo.environment}</span></div>
            <div>Webhook Callback: <span className="text-text-primary font-medium">{data?.providers.mtnMoMo.webhookConfigured ? 'Active' : 'Unset'}</span></div>
          </div>
        </div>

        {/* Airtel Money */}
        <div className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-red-500" />
              <span className="font-bold text-text-primary">Airtel Money Gateway</span>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                data?.providers.airtelMoney.configured
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
              }`}
            >
              {data?.providers.airtelMoney.configured ? 'Configured' : 'Sandbox / Unconfigured'}
            </span>
          </div>
          <p className="text-xs text-text-muted">
            Secondary mobile money rail for Airtel subscribers across East Africa.
          </p>
          <div className="text-xs text-text-muted space-y-1 border-t border-border-light dark:border-border-dark pt-2">
            <div>Environment: <span className="font-mono text-text-primary">{data?.providers.airtelMoney.environment}</span></div>
            <div>Webhook Callback: <span className="text-text-primary font-medium">{data?.providers.airtelMoney.webhookConfigured ? 'Active' : 'Unset'}</span></div>
          </div>
        </div>
      </div>

      {/* Pending Payout Queue Summary (Separated Per Currency) */}
      <div className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
            Pending Creator Payout Queue (Per-Currency Isolated)
          </div>
          {data?.pendingPayoutsByCurrency && Object.keys(data.pendingPayoutsByCurrency).length > 0 ? (
            <div className="flex flex-wrap gap-4">
              {Object.values(data.pendingPayoutsByCurrency).map((bucket) => (
                <div key={bucket.currency} className="pr-4 border-r last:border-r-0 border-border-light dark:border-border-dark">
                  <div className="text-xl font-bold text-text-primary">
                    {formatAmount(bucket.totalAmountCents, bucket.currency)}
                  </div>
                  <div className="text-xs text-text-muted">
                    {bucket.count} pending in {bucket.currency}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="text-2xl font-bold text-text-primary mt-1">
                {data ? formatAmount(data.pendingPayouts.totalAmountCents, data.pendingPayouts.currency) : '—'}
              </div>
              <div className="text-xs text-text-muted mt-0.5">
                {data?.pendingPayouts.count ?? 0} withdrawal request(s) awaiting verified disbursement
              </div>
            </>
          )}
        </div>
        <div className="text-xs text-text-muted max-w-sm">
          Withdrawals undergo strict double-entry balance verification and immutable webhook audit checks before external mobile money execution.
        </div>
      </div>

      {/* Recent Payouts Table */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider">
          Recent Payout Ledger Records
        </h3>

        <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Channel</th>
                <th className="px-4 py-3">Reference ID</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Requested At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    Loading payout ledger…
                  </td>
                </tr>
              )}

              {!isLoading && (!data || data.recentPayouts.length === 0) && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    No creator payout requests recorded.
                  </td>
                </tr>
              )}

              {data?.recentPayouts.map((p) => (
                <tr key={p.id} className="hover:bg-surface-subtle/50 transition-colors">
                  <td className="px-4 py-3 font-semibold text-text-primary">
                    {p.channelName} <span className="text-xs text-text-muted font-normal">({p.channelHandle})</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-muted">
                    {p.referenceId}
                  </td>
                  <td className="px-4 py-3 font-mono font-medium text-text-primary">
                    {formatAmount(p.amountCents, p.currency || data.pendingPayouts.currency || 'RWF')}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        p.status === 'PAID'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : p.status === 'PENDING'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                          : 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    {new Date(p.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Orchestrator Transactions & Webhook Evidence (Append-Only Audit) */}
      {(data?.recentPaymentTransactions?.length || data?.recentWebhookEvents?.length) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
            <div className="px-4 py-3 border-b border-border-light dark:border-border-dark bg-surface-subtle text-xs font-semibold uppercase text-text-secondary">
              Payment Gateway Transactions ({data?.recentPaymentTransactions?.length ?? 0})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-text-muted">
                  <tr>
                    <th className="px-3 py-2">Kind / Provider</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Status / Masked Ref</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light dark:divide-border-dark">
                  {(data?.recentPaymentTransactions ?? []).map((pt) => (
                    <tr key={pt.transactionId}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-text-primary">{pt.kind} · {pt.provider}</div>
                        <div className="font-mono text-[11px] text-text-muted">{pt.maskedPhone}</div>
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-text-primary">
                        {formatAmount(pt.amountCents, pt.currency)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-semibold">{pt.status}</span>
                        {pt.reconciliationRequired && (
                          <span className="ml-1.5 text-amber-600 dark:text-amber-400">(Recon Required)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
            <div className="px-4 py-3 border-b border-border-light dark:border-border-dark bg-surface-subtle text-xs font-semibold uppercase text-text-secondary">
              Immutable Webhook Events ({data?.recentWebhookEvents?.length ?? 0})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-text-muted">
                  <tr>
                    <th className="px-3 py-2">Provider / Event</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Sig Verified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light dark:divide-border-dark">
                  {(data?.recentWebhookEvents ?? []).map((wh) => (
                    <tr key={wh.id}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-text-primary">{wh.provider}</div>
                        <div className="font-mono text-[11px] text-text-muted">{wh.webhookEventId}</div>
                      </td>
                      <td className="px-3 py-2 font-mono">{wh.reportedStatus || '—'}</td>
                      <td className="px-3 py-2">{wh.signatureVerified ? 'Yes' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
