import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../api/apiClient';
import { formatMinorUnits, SUPPORTED_CURRENCIES } from '../../utils/currency';
import {
  Wallet,
  Clock,
  ShieldAlert,
  TrendingUp,
  RefreshCw,
  Coins,
  ArrowUpRight,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  type CreatorCurrencyWalletSummary,
  type CreatorEarningsBreakdownResponse,
  type CreatorEscrowsResponse,
  type CreatorFinancialOverviewResponse,
  type CreatorStatementLineItem,
  type CreatorStatementResponse,
  type CreatorTransactionDetailResponse,
  type CreatorWithdrawalReadinessResponse,
  type FinancialSection,
  formatUtcDateTime,
} from './creatorFinanceTypes';
import { CreatorTransactionDetailDrawer } from './CreatorTransactionDetailDrawer';
import { CreatorStatementsPanel } from './CreatorStatementsPanel';
import { CreatorEarningsBreakdownPanel } from './CreatorEarningsBreakdownPanel';
import { CreatorEscrowPanel } from './CreatorEscrowPanel';
import { CreatorWithdrawalReadinessPanel } from './CreatorWithdrawalReadinessPanel';

export interface CreatorStudioWalletInitialData {
  overview?: CreatorFinancialOverviewResponse | null;
  statement?: CreatorStatementResponse | null;
  transactions?: { items: CreatorStatementLineItem[]; total: number; totalPages: number } | null;
  earnings?: CreatorEarningsBreakdownResponse | null;
  escrows?: CreatorEscrowsResponse | null;
  readiness?: CreatorWithdrawalReadinessResponse | null;
  transactionDetail?: CreatorTransactionDetailResponse | null;
}

export interface CreatorStudioWalletProps {
  channelId?: string;
  initialSection?: FinancialSection;
  initialCurrency?: string;
  initialData?: CreatorStudioWalletInitialData;
}

function emptyWalletSummary(currency: string): CreatorCurrencyWalletSummary {
  return {
    currency,
    currentBalanceCents: '0',
    availableBalanceCents: '0',
    restrictedEscrowCents: '0',
    pendingPayoutReservedCents: '0',
    pendingEarningsCents: null,
    pendingEarningsSupported: false,
    pendingPayoutCents: '0',
    heldEscrowCents: '0',
    withdrawnTotalCents: '0',
    totalEarnedCents: '0',
    totalPaidOutCents: '0',
    totalReversedPayoutCents: '0',
    transactionCount: 0,
  };
}

export const CreatorStudioWallet: React.FC<CreatorStudioWalletProps> = ({
  channelId,
  initialSection = 'overview',
  initialCurrency,
  initialData,
}) => {
  const [activeSection, setActiveSection] = useState<FinancialSection>(initialSection);
  const [overview, setOverview] = useState<CreatorFinancialOverviewResponse | null>(initialData?.overview ?? null);
  const [selectedCurrency, setSelectedCurrency] = useState<string>(
    initialCurrency || initialData?.overview?.designatedWalletCurrency || 'USD',
  );
  const [isLoadingOverview, setIsLoadingOverview] = useState(!initialData?.overview);
  const [overviewError, setOverviewError] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Statements & Transactions filters
  const [periodMode, setPeriodMode] = useState<'ALL_TIME' | 'MONTH' | 'CUSTOM_RANGE'>('ALL_TIME');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setUTCDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [statementPage, setStatementPage] = useState(1);

  const [statement, setStatement] = useState<CreatorStatementResponse | null>(initialData?.statement ?? null);
  const [isLoadingStatement, setIsLoadingStatement] = useState(false);
  const [statementError, setStatementError] = useState('');

  const [earnings, setEarnings] = useState<CreatorEarningsBreakdownResponse | null>(initialData?.earnings ?? null);
  const [isLoadingEarnings, setIsLoadingEarnings] = useState(false);
  const [earningsError, setEarningsError] = useState('');

  const [escrowStatusFilter, setEscrowStatusFilter] = useState('');
  const [escrows, setEscrows] = useState<CreatorEscrowsResponse | null>(initialData?.escrows ?? null);
  const [isLoadingEscrows, setIsLoadingEscrows] = useState(false);
  const [escrowsError, setEscrowsError] = useState('');

  const [readiness, setReadiness] = useState<CreatorWithdrawalReadinessResponse | null>(initialData?.readiness ?? null);
  const [isLoadingReadiness, setIsLoadingReadiness] = useState(false);
  const [readinessError, setReadinessError] = useState('');

  // Transaction detail drawer state
  const [detailOpen, setDetailOpen] = useState(Boolean(initialData?.transactionDetail));
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailData, setDetailData] = useState<CreatorTransactionDetailResponse | null>(
    initialData?.transactionDetail ?? null,
  );

  // Load Overview (or legacy /balance fallback if needed)
  useEffect(() => {
    if (initialData?.overview && refreshKey === 0) return;

    let isCurrent = true;
    const controller = new AbortController();
    const fetchOverview = async () => {
      setIsLoadingOverview(true);
      setOverviewError('');
      setPermissionDenied(false);
      try {
        const params = new URLSearchParams();
        if (channelId) params.set('channelId', channelId);
        const querySuffix = params.toString() ? `?${params.toString()}` : '';
        const res = await apiClient.get<CreatorFinancialOverviewResponse>(
          `/api/v1/wallet/overview${querySuffix}`,
          { signal: controller.signal },
        );
        if (!isCurrent) return;
        setOverview(res.data);
        const keys = res.data.availableCurrencies || Object.keys(res.data.balancesByCurrency || {});
        if (!res.data.balancesByCurrency?.[selectedCurrency] && keys.length > 0) {
          const fallback = res.data.balancesByCurrency?.[res.data.designatedWalletCurrency]
            ? res.data.designatedWalletCurrency
            : res.data.balancesByCurrency?.['USD']
              ? 'USD'
              : keys[0];
          setSelectedCurrency(fallback);
        }
      } catch (err: any) {
        if (!isCurrent || controller.signal.aborted) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          setPermissionDenied(true);
        } else {
          setOverviewError('Creator wallet information is temporarily unavailable.');
        }
      } finally {
        if (isCurrent) setIsLoadingOverview(false);
      }
    };

    void fetchOverview();
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [channelId, refreshKey, initialData?.overview, selectedCurrency]);

  const statementQueryString = useMemo(() => {
    const params = new URLSearchParams();
    if (channelId) params.set('channelId', channelId);
    params.set('currency', selectedCurrency);
    if (periodMode === 'MONTH' && month) params.set('month', month);
    if (periodMode === 'CUSTOM_RANGE' && fromDate && toDate) {
      params.set('from', fromDate);
      params.set('to', toDate);
    }
    if (typeFilter) params.set('type', typeFilter);
    if (statusFilter) params.set('status', statusFilter);
    if (searchFilter.trim()) params.set('search', searchFilter.trim());
    params.set('page', String(statementPage));
    params.set('limit', activeSection === 'overview' ? '10' : '20');
    return params.toString();
  }, [channelId, selectedCurrency, periodMode, month, fromDate, toDate, typeFilter, statusFilter, searchFilter, statementPage, activeSection]);

  // Load Statement / Transactions when viewing Overview, Wallets, Transactions, or Statements
  useEffect(() => {
    if (
      activeSection !== 'overview'
      && activeSection !== 'transactions'
      && activeSection !== 'statements'
    ) {
      return;
    }
    if (initialData?.statement && refreshKey === 0) return;

    let isCurrent = true;
    const controller = new AbortController();
    const fetchStatement = async () => {
      setIsLoadingStatement(true);
      setStatementError('');
      try {
        const res = await apiClient.get<CreatorStatementResponse>(
          `/api/v1/wallet/statements?${statementQueryString}`,
          { signal: controller.signal },
        );
        if (isCurrent) setStatement(res.data);
      } catch (err: any) {
        if (!isCurrent || controller.signal.aborted) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          setPermissionDenied(true);
        } else {
          setStatementError(err?.response?.data?.error || 'Unable to load statement records for the selected filters.');
        }
      } finally {
        if (isCurrent) setIsLoadingStatement(false);
      }
    };

    void fetchStatement();
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [activeSection, statementQueryString, refreshKey, initialData?.statement]);

  // Load Earnings Breakdown
  useEffect(() => {
    if (activeSection !== 'earnings') return;
    if (initialData?.earnings && refreshKey === 0) return;

    let isCurrent = true;
    const controller = new AbortController();
    const fetchEarnings = async () => {
      setIsLoadingEarnings(true);
      setEarningsError('');
      try {
        const params = new URLSearchParams();
        if (channelId) params.set('channelId', channelId);
        params.set('currency', selectedCurrency);
        if (periodMode === 'MONTH' && month) params.set('month', month);
        if (periodMode === 'CUSTOM_RANGE' && fromDate && toDate) {
          params.set('from', fromDate);
          params.set('to', toDate);
        }
        const res = await apiClient.get<CreatorEarningsBreakdownResponse>(
          `/api/v1/wallet/earnings-breakdown?${params.toString()}`,
          { signal: controller.signal },
        );
        if (isCurrent) setEarnings(res.data);
      } catch (err: any) {
        if (!isCurrent || controller.signal.aborted) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) setPermissionDenied(true);
        else setEarningsError('Unable to load earnings breakdown records.');
      } finally {
        if (isCurrent) setIsLoadingEarnings(false);
      }
    };

    void fetchEarnings();
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [activeSection, channelId, selectedCurrency, periodMode, month, fromDate, toDate, refreshKey, initialData?.earnings]);

  // Load Escrows
  useEffect(() => {
    if (activeSection !== 'escrow') return;
    if (initialData?.escrows && refreshKey === 0 && !escrowStatusFilter) return;

    let isCurrent = true;
    const controller = new AbortController();
    const fetchEscrows = async () => {
      setIsLoadingEscrows(true);
      setEscrowsError('');
      try {
        const params = new URLSearchParams();
        if (channelId) params.set('channelId', channelId);
        if (escrowStatusFilter) params.set('status', escrowStatusFilter);
        const res = await apiClient.get<CreatorEscrowsResponse>(
          `/api/v1/wallet/escrows?${params.toString()}`,
          { signal: controller.signal },
        );
        if (isCurrent) setEscrows(res.data);
      } catch (err: any) {
        if (!isCurrent || controller.signal.aborted) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) setPermissionDenied(true);
        else setEscrowsError('Unable to load escrow hold records.');
      } finally {
        if (isCurrent) setIsLoadingEscrows(false);
      }
    };

    void fetchEscrows();
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [activeSection, channelId, escrowStatusFilter, refreshKey, initialData?.escrows]);

  // Load Withdrawal Readiness
  useEffect(() => {
    if (activeSection !== 'withdrawals') return;
    if (initialData?.readiness && refreshKey === 0) return;

    let isCurrent = true;
    const controller = new AbortController();
    const fetchReadiness = async () => {
      setIsLoadingReadiness(true);
      setReadinessError('');
      try {
        const params = new URLSearchParams();
        if (channelId) params.set('channelId', channelId);
        params.set('currency', selectedCurrency);
        const res = await apiClient.get<CreatorWithdrawalReadinessResponse>(
          `/api/v1/wallet/withdrawal-readiness?${params.toString()}`,
          { signal: controller.signal },
        );
        if (isCurrent) setReadiness(res.data);
      } catch (err: any) {
        if (!isCurrent || controller.signal.aborted) return;
        const status = err?.response?.status;
        if (status === 401 || status === 403) setPermissionDenied(true);
        else setReadinessError('Unable to evaluate withdrawal readiness.');
      } finally {
        if (isCurrent) setIsLoadingReadiness(false);
      }
    };

    void fetchReadiness();
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [activeSection, channelId, selectedCurrency, refreshKey, initialData?.readiness]);

  const handleInspectTransaction = useCallback(async (txId: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError('');
    try {
      const suffix = channelId ? `?channelId=${encodeURIComponent(channelId)}` : '';
      const res = await apiClient.get<CreatorTransactionDetailResponse>(
        `/api/v1/wallet/transactions/${encodeURIComponent(txId)}${suffix}`,
      );
      setDetailData(res.data);
    } catch {
      setDetailError('Unable to load detailed explanation for this transaction.');
    } finally {
      setDetailLoading(false);
    }
  }, [channelId]);

  const handleStatementFilterChange = (next: Partial<{
    periodMode: 'ALL_TIME' | 'MONTH' | 'CUSTOM_RANGE';
    month: string;
    fromDate: string;
    toDate: string;
    typeFilter: string;
    statusFilter: string;
    searchFilter: string;
    page: number;
  }>) => {
    if (next.periodMode !== undefined) setPeriodMode(next.periodMode);
    if (next.month !== undefined) setMonth(next.month);
    if (next.fromDate !== undefined) setFromDate(next.fromDate);
    if (next.toDate !== undefined) setToDate(next.toDate);
    if (next.typeFilter !== undefined) setTypeFilter(next.typeFilter);
    if (next.statusFilter !== undefined) setStatusFilter(next.statusFilter);
    if (next.searchFilter !== undefined) setSearchFilter(next.searchFilter);
    if (next.page !== undefined) setStatementPage(next.page);
  };

  const designatedCurrency = overview?.designatedWalletCurrency || 'USD';
  const balancesMap = overview?.balancesByCurrency || {};
  const availableCurrencies = overview?.availableCurrencies ?? [];
  const hasActiveBalance = Boolean(balancesMap[selectedCurrency]);
  const activeBalance = balancesMap[selectedCurrency] || emptyWalletSummary(selectedCurrency);
  const formatActiveBalance = (amountCents: string) => hasActiveBalance
    ? formatMinorUnits(amountCents, selectedCurrency)
    : 'Unavailable';
  const recentItems = statement?.items || initialData?.transactions?.items || [];

  return (
    <div className="space-y-6">
      {/* Header with Designated Currency & Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-5 rounded-card border border-border bg-surface-light dark:bg-surface-dark print:hidden">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-full bg-brand-primary/10 text-brand-primary shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-text-primary">Creator Wallet &amp; Balances</h2>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-primary/10 text-brand-primary border border-brand-primary/20">
                Designated Earnings Currency: {designatedCurrency}
              </span>
              {activeBalance.balanceReviewNeeded && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-800 dark:text-amber-300">
                  Balance review needed
                </span>
              )}
            </div>
            <p className="text-xs text-text-muted mt-1">
              Balances are shown separately in each currency and are not automatically converted.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-control bg-surface-subtle p-1 border border-border">
            <Coins className="w-4 h-4 text-text-muted ml-2" />
            <span className="text-xs text-text-muted font-medium mr-1">Currency:</span>
            {availableCurrencies.map((curr) => (
              <button
                key={curr}
                type="button"
                onClick={() => {
                  setSelectedCurrency(curr);
                  setStatementPage(1);
                }}
                className={`px-3 py-1 rounded text-xs font-semibold transition ${
                  selectedCurrency === curr
                    ? 'bg-brand-primary text-white shadow-sm'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
              >
                {curr}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            disabled={isLoadingOverview}
            aria-label="Refresh financial data"
            className="p-2 rounded-control border border-border bg-surface-light dark:bg-surface-dark hover:bg-surface-subtle text-text-secondary transition disabled:opacity-50"
            title="Refresh Balances"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingOverview ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {permissionDenied && (
        <div role="alert" className="p-4 rounded-card bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs">
          Sign in with your channel owner account to inspect creator wallet balances, statements, escrow holds, and payout records.
        </div>
      )}

      {!permissionDenied && overviewError && (
        <div role="alert" className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs">
          {overviewError}
        </div>
      )}

      {/* SECTION 1: OVERVIEW */}
      {activeSection === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Available Balance</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-500/10 text-green-600 dark:text-green-400">
                  {selectedCurrency}
                </span>
              </div>
              <div className="text-lg font-bold font-mono text-text-primary">
                {formatActiveBalance(activeBalance.availableBalanceCents)}
              </div>
              <p className="text-[11px] text-text-muted">Available balance in this currency.</p>
            </div>

            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Pending Earnings</span>
                <Clock className="w-4 h-4 text-text-muted" />
              </div>
              {activeBalance.pendingEarningsSupported && activeBalance.pendingEarningsCents !== null ? (
                <div className="text-lg font-bold font-mono text-text-primary">
                  {formatMinorUnits(activeBalance.pendingEarningsCents, selectedCurrency)}
                </div>
              ) : (
                <div className="text-base font-bold text-text-secondary" data-testid="pending-earnings-unavailable">
                  Unavailable
                </div>
              )}
              <p className="text-[11px] text-text-muted">Unverified earnings are not shown as wallet funds.</p>
            </div>

            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Held in Escrow</span>
                <ShieldAlert className="w-4 h-4 text-orange-500" />
              </div>
              <div className="text-lg font-bold font-mono text-text-primary">
                {formatActiveBalance(activeBalance.heldEscrowCents)}
              </div>
              <p className="text-[11px] text-text-muted">Restricted during dispute review.</p>
            </div>

            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Pending Withdrawals</span>
                <Clock className="w-4 h-4 text-yellow-500" />
              </div>
              <div className="text-lg font-bold font-mono text-text-primary">
                {formatActiveBalance(activeBalance.pendingPayoutCents)}
              </div>
              <p className="text-[11px] text-text-muted">Withdrawal requests still being processed.</p>
            </div>

            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Withdrawn Totals</span>
                <ArrowUpRight className="w-4 h-4 text-brand-primary" />
              </div>
              <div className="text-lg font-bold font-mono text-text-primary">
                {formatActiveBalance(activeBalance.withdrawnTotalCents)}
              </div>
              <p className="text-[11px] text-text-muted">Cumulative settled payouts in {selectedCurrency}.</p>
            </div>

            <div className="p-4 rounded-card border border-border bg-surface-light dark:bg-surface-dark space-y-1">
              <div className="flex items-center justify-between text-text-muted text-xs font-medium">
                <span>Verified Earned</span>
                <TrendingUp className="w-4 h-4 text-brand-primary" />
              </div>
              <div className="text-lg font-bold font-mono text-text-primary">
                {formatActiveBalance(activeBalance.totalEarnedCents)}
              </div>
              <p className="text-[11px] text-text-muted">
                {!hasActiveBalance
                  ? 'Balance information is not available for this currency.'
                  : activeBalance.totalEarnedCents === '0'
                    ? 'No verified earnings have been recorded yet.'
                    : `Verified earnings recorded in ${selectedCurrency}.`}
              </p>
            </div>
          </div>

          {/* Currency Isolation Callout */}
          <div className="p-4 rounded-card border border-border bg-surface-subtle text-xs text-text-secondary space-y-1.5">
            <div className="font-semibold text-text-primary">Your currency balances:</div>
            <ul className="list-disc pl-4 space-y-1 text-text-muted">
              <li>Your designated earnings currency is {designatedCurrency}.</li>
              <li>Balances are shown separately in each currency. WatchTube does not automatically convert one currency into another.</li>
              <li>Only verified earnings are recorded as wallet funds. Estimates are not shown as earnings.</li>
            </ul>
          </div>

          {/* Recent Activity Snapshot */}
          <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-text-primary">Recent payment activity ({selectedCurrency})</h3>
                <p className="text-[11px] text-text-muted">Select a transaction to view its details.</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('transactions')}
                className="text-xs font-semibold text-brand-primary hover:underline"
              >
                View Full Transaction History
              </button>
            </div>

            {isLoadingStatement ? (
              <p role="status" className="p-6 text-center text-xs text-text-muted">Loading wallet activity...</p>
            ) : recentItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-text-muted">
                No wallet activity recorded in {selectedCurrency} yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-subtle text-text-secondary border-b border-border font-medium">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Reference</th>
                      <th className="py-2.5 px-4 text-right">Amount ({selectedCurrency})</th>
                      <th className="py-2.5 px-4 text-center">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-text-secondary">
                    {recentItems.slice(0, 10).map((item) => {
                      const isPositive = !item.amountCents.startsWith('-');
                      return (
                        <tr key={item.id} className="hover:bg-surface-subtle/50 transition">
                          <td className="py-2.5 px-4 whitespace-nowrap text-text-muted">{formatUtcDateTime(item.createdAt)}</td>
                          <td className="py-2.5 px-4 font-medium text-text-primary">{item.categoryLabel}</td>
                          <td className="py-2.5 px-4 font-mono text-[11px] truncate max-w-[160px]" title={item.referenceId}>
                            {item.referenceId}
                          </td>
                          <td className={`py-2.5 px-4 text-right font-mono font-semibold ${
                            isPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'
                          }`}>
                            {formatMinorUnits(item.amountCents, item.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-subtle border border-border text-text-primary">
                              {item.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => void handleInspectTransaction(item.id)}
                              className="text-brand-primary hover:underline font-medium"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: WALLETS (ISOLATED PER-CURRENCY MANAGEMENT) */}
      {activeSection === 'wallets' && (
        <div className="space-y-5">
          <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 text-xs space-y-2">
            <h3 className="text-sm font-bold text-text-primary">Currency balances</h3>
            <p className="text-text-muted">
              Your channel&apos;s designated earnings currency is <strong className="text-text-primary">{designatedCurrency}</strong>
              {overview?.hasExplicitCurrencyPreference ? '.' : ' (the current platform default).'}
              {' '}Balances in different currencies are shown separately and are not automatically converted.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {availableCurrencies.map((curr) => {
              const bal = balancesMap[curr] || emptyWalletSummary(curr);
              const meta = SUPPORTED_CURRENCIES[curr];
              const act = overview?.activitySummaryByCurrency?.[curr];
              const isSelected = curr === selectedCurrency;
              return (
                <div
                  key={curr}
                  className={`rounded-card border p-5 space-y-3 bg-surface-light dark:bg-surface-dark ${
                    isSelected ? 'border-brand-primary ring-1 ring-brand-primary/30' : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-base font-bold text-text-primary">{curr}</span>
                        {curr === designatedCurrency && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-primary/10 text-brand-primary border border-brand-primary/20">
                            Designated
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-text-muted">
                        {meta?.name ?? curr}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCurrency(curr);
                        setActiveSection('statements');
                      }}
                      className="text-xs font-semibold text-brand-primary hover:underline"
                    >
                      Open Statement
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                    <div className="p-2.5 rounded bg-surface-subtle">
                      <div className="text-[10px] text-text-muted">Available Balance</div>
                      <div className="font-mono font-bold text-sm text-text-primary">
                        {balancesMap[curr] ? formatMinorUnits(bal.availableBalanceCents, curr) : 'Unavailable'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-surface-subtle">
                      <div className="text-[10px] text-text-muted">Escrow Restricted</div>
                      <div className="font-mono font-semibold text-sm text-text-primary">
                        {balancesMap[curr] ? formatMinorUnits(bal.restrictedEscrowCents ?? bal.heldEscrowCents, curr) : 'Unavailable'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-surface-subtle">
                      <div className="text-[10px] text-text-muted">Pending Withdrawals Reserve</div>
                      <div className="font-mono font-semibold text-text-primary">
                        {balancesMap[curr] ? formatMinorUnits(bal.pendingPayoutReservedCents ?? bal.pendingPayoutCents, curr) : 'Unavailable'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-surface-subtle">
                      <div className="text-[10px] text-text-muted">Withdrawn Total</div>
                      <div className="font-mono font-semibold text-text-primary">
                        {balancesMap[curr] ? formatMinorUnits(bal.withdrawnTotalCents, curr) : 'Unavailable'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-text-muted pt-1 border-t border-border">
                    <span>{act?.transactionCount ?? bal.transactionCount} recorded transactions</span>
                    <span>{balancesMap[curr] ? 'Balance available' : 'No balance records available'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 3: TRANSACTIONS */}
      {activeSection === 'transactions' && (
        <div className="space-y-4">
          <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-text-primary">Transactions ({selectedCurrency})</h3>
              <button
                type="button"
                onClick={() => setActiveSection('statements')}
                className="text-xs font-semibold text-brand-primary hover:underline"
              >
                Switch to Statement Summary &amp; CSV Export
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select
                aria-label="Transactions currency"
                value={selectedCurrency}
                onChange={(e) => {
                  setSelectedCurrency(e.target.value);
                  setStatementPage(1);
                }}
                className="rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
              >
                {availableCurrencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select
                aria-label="Transactions type filter"
                value={typeFilter}
                onChange={(e) => handleStatementFilterChange({ typeFilter: e.target.value, page: 1 })}
                className="rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
              >
                <option value="">All Types</option>
                <option value="REVENUE_CREDIT">REVENUE_CREDIT</option>
                <option value="PAYOUT">PAYOUT</option>
                <option value="HOLD">HOLD</option>
                <option value="ADJUSTMENT">ADJUSTMENT</option>
              </select>
              <select
                aria-label="Transactions status filter"
                value={statusFilter}
                onChange={(e) => handleStatementFilterChange({ statusFilter: e.target.value, page: 1 })}
                className="rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="AVAILABLE">AVAILABLE</option>
                <option value="PENDING">PENDING</option>
                <option value="PAID">PAID</option>
                <option value="FAILED">FAILED</option>
              </select>
              <div className="relative sm:col-span-2">
                <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-2" />
                <input
                  type="search"
                  value={searchFilter}
                  onChange={(e) => handleStatementFilterChange({ searchFilter: e.target.value, page: 1 })}
                  placeholder="Filter by reference ID or description..."
                  className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark pl-8 pr-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          {isLoadingStatement ? (
            <p role="status" className="p-6 text-center text-xs text-text-muted">Loading transactions...</p>
          ) : statementError ? (
            <div role="alert" className="p-4 rounded-card border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
              {statementError}
            </div>
          ) : (
            <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
              {recentItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-text-muted">
                  No matching transactions found in {selectedCurrency}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-surface-subtle text-text-secondary border-b border-border font-medium">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3">Reference</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3 text-right">Balance After</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                        <th className="py-2.5 px-3 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-text-secondary">
                      {recentItems.map((item) => {
                        const isNeg = item.amountCents.startsWith('-');
                        return (
                          <tr key={item.id} className="hover:bg-surface-subtle/50 transition">
                            <td className="py-2.5 px-3 whitespace-nowrap text-text-muted">{formatUtcDateTime(item.createdAt)}</td>
                            <td className="py-2.5 px-3 font-medium text-text-primary">{item.categoryLabel}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px] max-w-[160px] truncate" title={item.referenceId}>
                              {item.referenceId}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-mono font-semibold ${
                              isNeg ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'
                            }`}>
                              {formatMinorUnits(item.amountCents, item.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-text-primary">
                              {formatMinorUnits(item.balanceAfterCents, item.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-subtle border border-border text-text-primary">
                                {item.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => void handleInspectTransaction(item.id)}
                                className="text-brand-primary hover:underline font-medium"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {statement && statement.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-surface-subtle text-xs">
                  <span className="text-text-muted">
                    Page {statement.pagination.page} of {statement.pagination.totalPages} ({statement.pagination.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={statementPage <= 1}
                      onClick={() => setStatementPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-surface-light dark:bg-surface-dark disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Previous
                    </button>
                    <button
                      type="button"
                      disabled={statementPage >= statement.pagination.totalPages}
                      onClick={() => setStatementPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-surface-light dark:bg-surface-dark disabled:opacity-40"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: STATEMENTS & EXPORTS */}
      {activeSection === 'statements' && (
        <CreatorStatementsPanel
          channelId={channelId}
          selectedCurrency={selectedCurrency}
          availableCurrencies={availableCurrencies}
          onCurrencyChange={(curr) => {
            setSelectedCurrency(curr);
            setStatementPage(1);
          }}
          statement={statement}
          isLoading={isLoadingStatement}
          error={statementError}
          periodMode={periodMode}
          month={month}
          fromDate={fromDate}
          toDate={toDate}
          typeFilter={typeFilter}
          statusFilter={statusFilter}
          searchFilter={searchFilter}
          page={statementPage}
          onFilterChange={handleStatementFilterChange}
          onInspectTransaction={(txId) => void handleInspectTransaction(txId)}
        />
      )}

      {/* SECTION 5: EARNINGS BREAKDOWN */}
      {activeSection === 'earnings' && (
        <CreatorEarningsBreakdownPanel
          data={earnings}
          isLoading={isLoadingEarnings}
          error={earningsError}
          selectedCurrency={selectedCurrency}
        />
      )}

      {/* SECTION 6: ESCROW */}
      {activeSection === 'escrow' && (
        <CreatorEscrowPanel
          data={escrows}
          isLoading={isLoadingEscrows}
          error={escrowsError}
          statusFilter={escrowStatusFilter}
          onStatusFilterChange={setEscrowStatusFilter}
        />
      )}

      {/* SECTION 7: WITHDRAWAL READINESS */}
      {activeSection === 'withdrawals' && (
        <CreatorWithdrawalReadinessPanel
          data={readiness}
          isLoading={isLoadingReadiness}
          error={readinessError}
          selectedCurrency={selectedCurrency}
          availableCurrencies={availableCurrencies}
          onCurrencyChange={(curr) => setSelectedCurrency(curr)}
        />
      )}

      <CreatorTransactionDetailDrawer
        isOpen={detailOpen}
        isLoading={detailLoading}
        error={detailError}
        detail={detailData}
        onClose={() => setDetailOpen(false)}
        onSelectTransactionId={(txId) => void handleInspectTransaction(txId)}
      />
    </div>
  );
};
