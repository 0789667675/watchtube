import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { formatMinorUnits } from '../../../utils/currency';
import {
  Shield,
  RefreshCw,
  CheckCircle2,
  Clock,
  Layers,
  AlertTriangle,
  ArrowRightLeft,
  Eye,
  Database,
} from 'lucide-react';

export interface ActualConversionView {
  conversionId?: string;
  sourceCurrency: string;
  destinationCurrency: string;
  sourceAmountUnits: string;
  destinationAmountUnits: string;
  actualExchangeRate: string;
  rateNumerator: string;
  rateDenominator: string;
  rateDirection?: string;
  conversionSource: string;
  conversionFeeUnits: string;
  conversionFeeCurrency: string;
  externalTransactionRef?: string;
  supportingEvidenceRef?: string;
  verificationStatus?: string;
}

export interface PersistentProviderSettlementItem {
  id: string;
  settlementId?: string;
  provider: string;
  providerAccountRef: string;
  providerSettlementRef: string;
  periodMonth: string;
  settlementCurrency: string;
  reportedGrossRevenueUnits: string;
  providerFeeUnits: string;
  providerFeeCurrency: string;
  invalidTrafficDeductionUnits: string;
  otherDeductionUnits: string;
  netSettlementAmountUnits: string;
  settlementStatus: string;
  reconciliationStatus: string;
  conversionStatus: string;
  actualReceivedAmountUnits: string | null;
  actualReceivedCurrency: string | null;
  discrepancyAmountUnits: string;
  discrepancyNotes: string | null;
  bankReference: string | null;
  supportingEvidenceRef: string | null;
  expectedPaymentDate: string | null;
  actualReceivedAt: string | null;
  settlementDate: string | null;
  actualConversion: ActualConversionView | null;
  createdAt: string;
}

export interface ReconciliationEventView {
  id: string;
  version: number;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  currency: string;
  actorRole: string | null;
  reason: string | null;
  createdAt: string;
}

export interface SettlementItem {
  id: string;
  monthYear: string;
  grossProviderRevenueCents: string;
  platformShareCents: string;
  creatorPoolCents: string;
  status: string;
  currency: string;
  providerSettlementId?: string | null;
  revisionNumber?: number;
  supersedesReconciliationId?: string | null;
  events?: ReconciliationEventView[];
  finalizedAt: string | null;
  createdAt: string;
}

export interface SettlementsResponse {
  migrationApplied?: boolean;
  providerSettlements?: PersistentProviderSettlementItem[];
  settlements: SettlementItem[];
  totalReconciled: number;
  totalProviderSettlements?: number;
  timestamp: string;
  notice?: string;
}

interface SettlementDetailState {
  settlementId: string;
  events: Array<{
    id: string;
    eventType: string;
    previousStatus: string | null;
    newStatus: string | null;
    actorRole: string | null;
    reason: string | null;
    createdAt: string;
  }>;
  lifecycle?: {
    status: string;
    reconciliationStatus: string;
    conversionStatus: string;
    isAllocatable: boolean;
    allocationPolicyApproved: boolean;
    pendingFounderDecision?: string;
  };
  auditSummary?: {
    isBalanced: boolean;
    discrepancyCount: number;
    allocationAuthorized: boolean;
    pendingFounderDecision?: string;
  } | null;
}

interface ProviderSettlementsViewerProps {
  initialData?: SettlementsResponse | null;
  initialError?: string;
  initialPermissionDenied?: boolean;
}

function getLifecycleBadgeClass(status: string): string {
  switch (status) {
    case 'FUNDS_RECEIVED':
    case 'CONVERTED':
    case 'ALLOCATION_READY':
    case 'ALLOCATED':
      return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20';
    case 'PARTIAL_RECEIVED':
    case 'DISPUTED':
      return 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20';
    default:
      return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20';
  }
}

function getAllocationReadinessLabel(item: PersistentProviderSettlementItem): {
  label: string;
  tone: 'ready' | 'blocked' | 'done';
} {
  if (item.settlementStatus === 'ALLOCATED') {
    return { label: 'Allocated', tone: 'done' };
  }
  if (item.settlementStatus === 'ESTIMATED') {
    return { label: 'Not Ready — Provider Estimate', tone: 'blocked' };
  }
  if (item.settlementStatus === 'CONFIRMED') {
    return { label: 'Not Ready — Provider Confirmed (Awaiting Receipt)', tone: 'blocked' };
  }
  if (item.settlementStatus === 'PAYMENT_INITIATED') {
    return { label: 'Not Ready — Payment Initiated', tone: 'blocked' };
  }
  if (item.settlementStatus === 'PARTIAL_RECEIVED') {
    return { label: 'Not Ready — Partial Receipt Shortfall', tone: 'blocked' };
  }
  if (item.settlementStatus === 'DISPUTED') {
    return { label: 'Not Ready — Disputed', tone: 'blocked' };
  }
  if (item.conversionStatus === 'PENDING_EVIDENCE') {
    return { label: 'Not Ready — Missing FX Conversion Evidence', tone: 'blocked' };
  }
  if (BigInt(item.discrepancyAmountUnits || '0') > 0n || item.reconciliationStatus !== 'RECONCILED') {
    return { label: 'Not Ready — Unresolved Discrepancy', tone: 'blocked' };
  }
  if (item.settlementStatus === 'ALLOCATION_READY') {
    return { label: 'Allocation Ready (Blocked by Missing Founder Policy)', tone: 'ready' };
  }
  return { label: 'Verified Receipt — Eligible for Allocation Ready', tone: 'ready' };
}

export const ProviderSettlementsViewer: React.FC<ProviderSettlementsViewerProps> = ({
  initialData = null,
  initialError = '',
  initialPermissionDenied = false,
}) => {
  const [data, setData] = useState<SettlementsResponse | null>(initialData);
  const [isLoading, setIsLoading] = useState(!initialData && !initialError && !initialPermissionDenied);
  const [error, setError] = useState(initialError);
  const [permissionDenied, setPermissionDenied] = useState(initialPermissionDenied);
  const [refreshKey, setRefreshKey] = useState(0);
  const [detail, setDetail] = useState<SettlementDetailState | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [reconHistory, setReconHistory] = useState<{
    reconciliationId: string;
    events: ReconciliationEventView[];
  } | null>(null);
  const [reconHistoryError, setReconHistoryError] = useState('');

  useEffect(() => {
    if ((initialData || initialError || initialPermissionDenied) && refreshKey === 0) {
      return;
    }

    let isCurrent = true;
    const fetchSettlements = async () => {
      setIsLoading(true);
      setError('');
      setPermissionDenied(false);
      try {
        const res = await apiClient.get<SettlementsResponse>(
          '/api/v1/admin/monetization/provider-settlements',
        );
        if (isCurrent) setData(res.data);
      } catch (err: any) {
        const status = err?.response?.status;
        if (!isCurrent) return;
        if (status === 401 || status === 403) {
          setPermissionDenied(true);
        } else {
          setError('Unable to load advertising provider settlements.');
        }
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchSettlements();
    return () => {
      isCurrent = false;
    };
  }, [refreshKey, initialData, initialError, initialPermissionDenied]);

  const formatAmount = (unitsStr: string, currency: string) => formatMinorUnits(unitsStr, currency);

  const inspectSettlement = async (settlementId: string, runReconcile = false) => {
    setDetailLoadingId(settlementId);
    setDetailError('');
    setActionMessage('');
    try {
      if (runReconcile) {
        const res = await apiClient.post(
          `/api/v1/admin/monetization/provider-settlements/${settlementId}/reconcile`,
          {},
        );
        setDetail({
          settlementId,
          events: res.data?.settlementReport?.events ?? [],
          lifecycle: res.data?.settlementReport?.lifecycle,
          auditSummary: {
            isBalanced: Boolean(res.data?.auditReport?.isBalanced),
            discrepancyCount: Number(res.data?.auditReport?.metrics?.discrepancyCount ?? 0),
            allocationAuthorized: Boolean(res.data?.allocationAuthorized),
            pendingFounderDecision: res.data?.pendingFounderDecision,
          },
        });
      } else {
        const res = await apiClient.get(
          `/api/v1/admin/monetization/provider-settlements/${settlementId}`,
        );
        setDetail({
          settlementId,
          events: res.data?.events ?? [],
          lifecycle: res.data?.lifecycle,
          auditSummary: null,
        });
      }
    } catch {
      setDetailError('Unable to load settlement lifecycle details.');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const triggerAllocationAction = async (settlementId: string, endpoint: 'allocation-ready' | 'allocate') => {
    setDetailLoadingId(settlementId);
    setDetailError('');
    setActionMessage('');
    try {
      const res = await apiClient.post(
        `/api/v1/admin/monetization/provider-settlements/${settlementId}/${endpoint}`,
        {},
      );
      if (res.data?.pendingFounderDecision) {
        setActionMessage(res.data.pendingFounderDecision);
      }
      setRefreshKey((k) => k + 1);
    } catch (err: any) {
      const msg = err?.response?.data?.error;
      setDetailError(typeof msg === 'string' ? msg : 'Settlement allocation action blocked or failed.');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const inspectReconciliationHistory = async (item: SettlementItem) => {
    setReconHistoryError('');
    if (Array.isArray(item.events) && item.events.length > 0) {
      setReconHistory({ reconciliationId: item.id, events: item.events });
      return;
    }
    try {
      const res = await apiClient.get<{ reconciliationId: string; events: ReconciliationEventView[] }>(
        `/api/v1/admin/monetization/reconciliations/${item.id}/history`,
      );
      setReconHistory({ reconciliationId: item.id, events: res.data?.events ?? [] });
    } catch {
      setReconHistoryError('Unable to load reconciliation batch revision history.');
    }
  };

  const persistentSettlements = data?.providerSettlements ?? [];
  const legacySettlements = data?.settlements ?? [];
  const migrationPending = data?.migrationApplied === false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Advertising Provider Settlements Oversight</h2>
            <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
              <Shield className="w-3 h-3 text-brand-primary" /> Founder Exclusive
            </span>
          </div>
          <p className="text-sm text-text-muted mt-1">
            Preserves provider original settlement currency and amounts. Actual conversion evidence and verified receipts are strictly recorded before allocating funds.
          </p>
        </div>
        <button
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Settlements
        </button>
      </div>

      {permissionDenied && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-sm">
          <div className="font-semibold">Permission Denied — Founder Access Required</div>
          <p className="text-xs mt-1">
            Provider settlement financial records and bank FX evidence are restricted strictly to authenticated `SUPER_ADMIN` accounts.
          </p>
        </div>
      )}

      {!permissionDenied && error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {actionMessage && (
        <div className="p-3 rounded-card border border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs">
          {actionMessage}
        </div>
      )}

      {migrationPending && (
        <div className="p-4 rounded-card border border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
          <Database className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">PostgreSQL Multi-Currency Migration Pending</div>
            <p className="mt-0.5 text-text-muted">
              {data?.notice ||
                'Persistent ProviderSettlement tables are defined in proposed_multi_currency_migration.sql and awaiting reviewed execution.'}
            </p>
          </div>
        </div>
      )}

      {/* Settlement Invariant & Allocation Policy Callout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-card border border-blue-500/20 bg-blue-500/5 text-blue-900 dark:text-blue-200 text-xs space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-blue-500" /> Multi-Currency Settlement Principles (Phase 6C.2)
          </div>
          <p className="text-text-muted">
            1. Provider settlements can occur in multiple currencies (including USD) without premature conversion.<br />
            2. Estimated provider impressions are NEVER treated as cash received.<br />
            3. Cross-currency receipts require explicit external conversion evidence (`ActualCurrencyConversion`).<br />
            4. Treasury FX conversions (such as USD to RWF bank receipts) are tracked separately and never automatically convert USD creator earnings into RWF.
          </p>
        </div>

        <div className="p-4 rounded-card border border-amber-500/20 bg-amber-500/5 text-amber-900 dark:text-amber-200 text-xs space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Allocation Policy Gate
          </div>
          <p className="text-text-muted">
            Creator revenue allocation remains blocked until explicit Founder approval of standard commercial creator share basis points. Settled funds are tracked separately per currency and never summed across different currencies.
          </p>
        </div>
      </div>

      {/* Persistent Provider Settlements Table */}
      <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
        <div className="px-4 py-3 border-b border-border-light dark:border-border-dark bg-surface-subtle flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            Persistent Provider Settlements &amp; FX Verification
          </h3>
          <span className="text-xs text-text-muted">
            {data?.totalProviderSettlements ?? persistentSettlements.length} record(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Provider / Period</th>
                <th className="px-4 py-3">Provider Settlement Currency</th>
                <th className="px-4 py-3">Treasury Receipt &amp; FX Conversion</th>
                <th className="px-4 py-3">Lifecycle &amp; Creator Isolation</th>
                <th className="px-4 py-3">Discrepancy</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    Loading provider settlements…
                  </td>
                </tr>
              )}

              {!isLoading && persistentSettlements.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    {migrationPending
                      ? 'No persistent provider settlements available until the multi-currency migration is applied.'
                      : 'No persistent provider settlements have been imported yet.'}
                  </td>
                </tr>
              )}

              {persistentSettlements.map((item) => {
                const shortfall = BigInt(item.discrepancyAmountUnits || '0');
                return (
                  <tr key={item.id} className="hover:bg-surface-subtle/50 transition-colors align-top">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-text-primary">{item.provider}</div>
                      <div className="text-xs text-text-muted font-mono">
                        {item.periodMonth} · {item.providerSettlementRef}
                      </div>
                      {item.providerAccountRef && (
                        <div className="text-xs text-text-muted">Acct: {item.providerAccountRef}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-text-primary">
                        {formatAmount(item.netSettlementAmountUnits, item.settlementCurrency)}
                      </div>
                      <div className="text-xs text-text-muted font-mono">
                        Gross: {formatAmount(item.reportedGrossRevenueUnits, item.settlementCurrency)} · Fees:{' '}
                        {formatAmount(item.providerFeeUnits, item.providerFeeCurrency)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {item.actualReceivedAmountUnits && item.actualReceivedCurrency ? (
                        <>
                          <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            {formatAmount(item.actualReceivedAmountUnits, item.actualReceivedCurrency)}
                          </div>
                          {item.actualConversion ? (
                            <div className="text-xs text-text-muted flex items-center gap-1 mt-0.5">
                              <ArrowRightLeft className="w-3 h-3 shrink-0" />
                              <span>
                                Treasury FX {item.actualConversion.sourceCurrency} -&gt; {item.actualConversion.destinationCurrency} @ {item.actualConversion.actualExchangeRate} ({item.actualConversion.conversionSource})
                              </span>
                            </div>
                          ) : (
                            item.bankReference && (
                              <div className="text-xs text-text-muted font-mono">Ref: {item.bankReference}</div>
                            )
                          )}
                          {item.actualReceivedCurrency !== item.settlementCurrency && (
                            <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300 mt-0.5">
                              Treasury receipt only — creator earnings retain {item.settlementCurrency} / designated wallet currency
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-text-muted">Awaiting verified bank receipt</span>
                      )}
                    </td>
                    <td className="px-4 py-3 space-y-1">
                      <div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${getLifecycleBadgeClass(
                            item.settlementStatus,
                          )}`}
                        >
                          {item.settlementStatus}
                        </span>
                      </div>
                      <div className="text-xs text-text-muted">
                        Recon: <span className="font-medium text-text-primary">{item.reconciliationStatus}</span> · FX:{' '}
                        <span className="font-medium text-text-primary">{item.conversionStatus}</span>
                      </div>
                      {(() => {
                        const readiness = getAllocationReadinessLabel(item);
                        return (
                          <div
                            className={`text-xs font-medium ${
                              readiness.tone === 'ready'
                                ? 'text-blue-700 dark:text-blue-300'
                                : readiness.tone === 'done'
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {readiness.label}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {shortfall > 0n ? (
                        <span className="text-red-600 dark:text-red-400 font-semibold">
                          Shortfall: {formatAmount(item.discrepancyAmountUnits, item.settlementCurrency)}
                        </span>
                      ) : (
                        <span className="text-text-muted">None recorded</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => inspectSettlement(item.id, false)}
                          disabled={detailLoadingId === item.id}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-control border border-border-light dark:border-border-dark bg-surface-subtle hover:bg-surface-raised text-text-primary"
                        >
                          <Eye className="w-3 h-3" /> History
                        </button>
                        <button
                          onClick={() => inspectSettlement(item.id, true)}
                          disabled={detailLoadingId === item.id}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-control border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300"
                        >
                          Audit
                        </button>
                        {(item.settlementStatus === 'FUNDS_RECEIVED' || item.settlementStatus === 'CONVERTED') &&
                          item.reconciliationStatus === 'RECONCILED' &&
                          shortfall === 0n && (
                            <button
                              onClick={() => triggerAllocationAction(item.id, 'allocation-ready')}
                              disabled={detailLoadingId === item.id}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-control border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            >
                              Mark Ready
                            </button>
                          )}
                        {item.settlementStatus === 'ALLOCATION_READY' && (
                          <button
                            onClick={() => triggerAllocationAction(item.id, 'allocate')}
                            disabled={detailLoadingId === item.id}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-control border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                          >
                            Allocate (Policy Gate)
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {detailError && (
        <div className="p-3 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs">
          {detailError}
        </div>
      )}

      {detail && (
        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-text-primary">
              Settlement Audit Timeline ({detail.settlementId})
            </h3>
            <button
              onClick={() => setDetail(null)}
              className="text-xs text-text-muted hover:text-text-primary"
            >
              Close
            </button>
          </div>
          {detail.auditSummary && (
            <div className="p-3 rounded-control bg-surface-subtle text-xs space-y-1">
              <div>
                Audit Balanced:{' '}
                <span className="font-semibold">
                  {detail.auditSummary.isBalanced ? 'Yes (No Critical Discrepancies)' : 'No (Discrepancies Found)'}
                </span>{' '}
                · Discrepancies: {detail.auditSummary.discrepancyCount}
              </div>
              {detail.auditSummary.pendingFounderDecision && (
                <div className="text-amber-700 dark:text-amber-300">
                  Allocation Blocked: {detail.auditSummary.pendingFounderDecision}
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5 text-xs">
            {detail.events.length === 0 ? (
              <div className="text-text-muted">No lifecycle audit events recorded yet.</div>
            ) : (
              detail.events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-border-light/60 dark:border-border-dark/60"
                >
                  <div>
                    <span className="font-semibold text-text-primary">{ev.eventType}</span>
                    {ev.newStatus && (
                      <span className="ml-2 text-text-muted font-mono">
                        {ev.previousStatus ? `${ev.previousStatus} -> ${ev.newStatus}` : ev.newStatus}
                      </span>
                    )}
                    {ev.reason && <div className="text-text-muted">{ev.reason}</div>}
                  </div>
                  <div className="text-text-muted font-mono">
                    {new Date(ev.createdAt).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Period Reconciliation Batches Table */}
      <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
        <div className="px-4 py-3 border-b border-border-light dark:border-border-dark bg-surface-subtle flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            Monthly Reconciliation Batches ({data?.totalReconciled ?? legacySettlements.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Period / Revision</th>
                <th className="px-4 py-3">Gross Provider Revenue</th>
                <th className="px-4 py-3">Platform Attributable</th>
                <th className="px-4 py-3">Creator Pool</th>
                <th className="px-4 py-3">Reconciliation Status</th>
                <th className="px-4 py-3">Finalized &amp; History</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    Loading settlements…
                  </td>
                </tr>
              )}

              {!isLoading && legacySettlements.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    No provider settlement reports have been finalized yet.
                  </td>
                </tr>
              )}

              {legacySettlements.map((item) => (
                <tr key={item.id} className="hover:bg-surface-subtle/50 transition-colors">
                  <td className="px-4 py-3 font-semibold text-text-primary">
                    <div>{item.monthYear} ({item.currency})</div>
                    <div className="text-[11px] font-normal text-text-muted font-mono">
                      Rev v{item.revisionNumber ?? 1}
                      {item.supersedesReconciliationId ? ` · Supersedes ${item.supersedesReconciliationId.slice(0, 8)}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-text-primary font-mono">
                    {formatAmount(item.grossProviderRevenueCents, item.currency)}
                  </td>
                  <td className="px-4 py-3 text-blue-600 dark:text-blue-400 font-mono">
                    {formatAmount(item.platformShareCents, item.currency)}
                  </td>
                  <td className="px-4 py-3 text-emerald-600 dark:text-emerald-400 font-mono">
                    {formatAmount(item.creatorPoolCents, item.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        item.status === 'FINALIZED' || item.status === 'DISTRIBUTED'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                      }`}
                    >
                      {item.status === 'FINALIZED' || item.status === 'DISTRIBUTED' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      {item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    <div className="flex items-center justify-between gap-2">
                      <span>{item.finalizedAt ? new Date(item.finalizedAt).toLocaleDateString() : 'Pending verification'}</span>
                      <button
                        type="button"
                        onClick={() => inspectReconciliationHistory(item)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control border border-border-light dark:border-border-dark bg-surface-subtle hover:bg-surface-raised text-text-primary"
                      >
                        <Eye className="w-3 h-3" /> Events
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {reconHistoryError && (
        <div className="p-3 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs">
          {reconHistoryError}
        </div>
      )}

      {reconHistory && (
        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-text-primary">
              Reconciliation Batch Event Log ({reconHistory.reconciliationId})
            </h3>
            <button
              type="button"
              onClick={() => setReconHistory(null)}
              className="text-xs text-text-muted hover:text-text-primary"
            >
              Close
            </button>
          </div>
          {reconHistory.events.length === 0 ? (
            <div className="text-xs text-text-muted">No append-only reconciliation events recorded for this batch.</div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {reconHistory.events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-border-light/60 dark:border-border-dark/60"
                >
                  <div>
                    <span className="font-semibold text-text-primary">v{ev.version} · {ev.eventType}</span>
                    <span className="ml-2 font-mono text-text-muted">
                      {ev.previousStatus ? `${ev.previousStatus} -> ${ev.newStatus}` : ev.newStatus} ({ev.currency})
                    </span>
                    {ev.reason && <div className="text-text-muted">{ev.reason}</div>}
                  </div>
                  <div className="text-text-muted font-mono">
                    {new Date(ev.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
