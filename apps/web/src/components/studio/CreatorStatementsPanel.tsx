import React, { useState } from 'react';
import { apiClient } from '../../api/apiClient';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Printer,
  ChevronLeft,
  ChevronRight,
  Search,
} from 'lucide-react';
import {
  type CreatorStatementResponse,
  formatMinorUnits,
  formatUtcDateTime,
} from './creatorFinanceTypes';

interface CreatorStatementsPanelProps {
  channelId?: string;
  selectedCurrency: string;
  availableCurrencies: string[];
  onCurrencyChange: (currency: string) => void;
  statement: CreatorStatementResponse | null;
  isLoading: boolean;
  error: string;
  periodMode: 'ALL_TIME' | 'MONTH' | 'CUSTOM_RANGE';
  month: string;
  fromDate: string;
  toDate: string;
  typeFilter: string;
  statusFilter: string;
  searchFilter: string;
  page: number;
  onFilterChange: (next: Partial<{
    periodMode: 'ALL_TIME' | 'MONTH' | 'CUSTOM_RANGE';
    month: string;
    fromDate: string;
    toDate: string;
    typeFilter: string;
    statusFilter: string;
    searchFilter: string;
    page: number;
  }>) => void;
  onInspectTransaction: (txId: string) => void;
}

export const CreatorStatementsPanel: React.FC<CreatorStatementsPanelProps> = ({
  channelId,
  selectedCurrency,
  availableCurrencies,
  onCurrencyChange,
  statement,
  isLoading,
  error,
  periodMode,
  month,
  fromDate,
  toDate,
  typeFilter,
  statusFilter,
  searchFilter,
  page,
  onFilterChange,
  onInspectTransaction,
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const buildQueryParams = () => {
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
    return params;
  };

  const handleDownloadCsv = async (mode: 'statement' | 'transactions' = 'statement') => {
    setIsExporting(true);
    setExportError('');
    try {
      const params = buildQueryParams();
      if (mode === 'transactions') params.set('mode', 'transactions');
      const response = await apiClient.get<Blob>(
        `/api/v1/wallet/statements/export?${params.toString()}`,
        { responseType: 'blob' },
      );
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([String(response.data)], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const periodSlug = periodMode === 'MONTH' ? month : periodMode === 'CUSTOM_RANGE' ? `${fromDate}_${toDate}` : 'all-time';
      const prefix = mode === 'transactions' ? 'watchtube-transactions' : 'watchtube-statement';
      link.download = `${prefix}-${selectedCurrency}-${periodSlug}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      let msg = '';
      if (err?.response?.data instanceof Blob) {
        try {
          const txt = await err.response.data.text();
          const parsed = JSON.parse(txt);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // ignore malformed error blob
        }
      } else if (err?.response?.data?.error) {
        msg = String(err.response.data.error);
      }
      setExportError(
        msg || 'Unable to export the statement right now. Check your selected filters and try again.',
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const curr = statement?.currency || selectedCurrency;
  const sum = statement?.summary;
  const statementBlocked = Boolean(statement && !statement.reconciled);

  return (
    <div className="space-y-5">
      {/* Filter & Export Controls */}
      <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-text-primary">Financial statements</h3>
            <p className="text-xs text-text-muted mt-0.5">
              Your recorded transactions in {selectedCurrency}. Balances in other currencies are shown separately.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownloadCsv('statement')}
              disabled={isExporting || isLoading || statementBlocked}
              title={
                statementBlocked
                  ? 'Statement export is temporarily unavailable while the statement is being reviewed.'
                  : 'Download statement CSV'
              }
              className="inline-flex items-center gap-1.5 rounded-control bg-brand-action px-3 py-1.5 text-xs font-semibold text-brand-foreground hover:bg-brand-action-hover transition disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {isExporting ? 'Exporting CSV...' : statementBlocked ? 'Statement export unavailable' : 'Export CSV'}
            </button>
            {statementBlocked && (
              <button
                type="button"
                onClick={() => void handleDownloadCsv('transactions')}
                disabled={isExporting || isLoading}
                className="inline-flex items-center gap-1.5 rounded-control border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 transition disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export transaction history CSV
              </button>
            )}
            <button
              type="button"
              onClick={handlePrint}
              disabled={!statement}
              className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface-subtle hover:bg-surface-hover px-3 py-1.5 text-xs font-semibold text-text-primary transition disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Statement
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-medium text-text-muted mb-1">Currency</label>
            <select
              aria-label="Statement currency"
              value={selectedCurrency}
              onChange={(e) => onCurrencyChange(e.target.value)}
              className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
            >
              {availableCurrencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-text-muted mb-1">Period Mode</label>
            <select
              aria-label="Statement period mode"
              value={periodMode}
              onChange={(e) => onFilterChange({ periodMode: e.target.value as any, page: 1 })}
              className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
            >
              <option value="ALL_TIME">All Recorded History</option>
              <option value="MONTH">Monthly Statement</option>
              <option value="CUSTOM_RANGE">Custom Date Range</option>
            </select>
          </div>

          {periodMode === 'MONTH' && (
            <div>
              <label className="block text-[11px] font-medium text-text-muted mb-1">Month (YYYY-MM)</label>
              <input
                type="month"
                aria-label="Statement month"
                value={month}
                onChange={(e) => onFilterChange({ month: e.target.value, page: 1 })}
                className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
              />
            </div>
          )}

          {periodMode === 'CUSTOM_RANGE' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">From Date</label>
                <input
                  type="date"
                  aria-label="Statement from date"
                  value={fromDate}
                  onChange={(e) => onFilterChange({ fromDate: e.target.value, page: 1 })}
                  className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">To Date</label>
                <input
                  type="date"
                  aria-label="Statement to date"
                  value={toDate}
                  onChange={(e) => onFilterChange({ toDate: e.target.value, page: 1 })}
                  className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-medium text-text-muted mb-1">Transaction Type</label>
            <select
              aria-label="Transaction type filter"
              value={typeFilter}
              onChange={(e) => onFilterChange({ typeFilter: e.target.value, page: 1 })}
              className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
            >
              <option value="">All Types</option>
              <option value="REVENUE_CREDIT">REVENUE_CREDIT (Earnings)</option>
              <option value="PAYOUT">PAYOUT (Withdrawals)</option>
              <option value="HOLD">HOLD (Escrow Held)</option>
              <option value="ADJUSTMENT">ADJUSTMENT (Releases/Reversals)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-text-muted mb-1">Status</label>
            <select
              aria-label="Transaction status filter"
              value={statusFilter}
              onChange={(e) => onFilterChange({ statusFilter: e.target.value, page: 1 })}
              className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="AVAILABLE">AVAILABLE</option>
              <option value="PENDING">PENDING</option>
              <option value="PAID">PAID</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>

          <div className={periodMode === 'CUSTOM_RANGE' ? 'lg:col-span-6' : ''}>
            <label className="block text-[11px] font-medium text-text-muted mb-1">Search Reference / Detail</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-2" />
              <input
                type="search"
                value={searchFilter}
                onChange={(e) => onFilterChange({ searchFilter: e.target.value, page: 1 })}
                placeholder="Reference ID or description"
                className="w-full rounded-control border border-border bg-surface-light dark:bg-surface-dark pl-8 pr-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
        </div>

        {exportError && (
          <div role="alert" className="p-3 rounded-control border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
            {exportError}
          </div>
        )}
      </div>

      {isLoading && (
        <p role="status" className="p-6 text-center text-xs text-text-muted">
          Preparing statement for {selectedCurrency}...
        </p>
      )}

      {!isLoading && error && (
        <div role="alert" className="p-4 rounded-card border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {!isLoading && !error && statement && sum && (
        <div className="space-y-5 print:space-y-4">
          {/* Print Header & Statement Status */}
          <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-text-primary">
                  WatchTube Creator Statement — {statement.channel.name} (@{statement.channel.handle})
                </h4>
                <p className="text-xs text-text-muted mt-0.5">
                  Period: <span className="font-semibold text-text-primary">{statement.period.label}</span>
                  {' · '}Currency: <span className="font-semibold text-text-primary">{curr}</span>
                </p>
              </div>
              {statement.reconciled ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-green-500/10 text-green-700 dark:text-green-400 border border-green-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Statement verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/30">
                  <AlertTriangle className="w-3.5 h-3.5" /> Statement review needed ({statement.discrepancyCount})
                </span>
              )}
            </div>

            {!statement.reconciled && (
              <div role="alert" className="rounded-control border border-red-500/30 bg-red-500/10 p-3 text-xs space-y-1">
                <div className="font-bold text-red-700 dark:text-red-400">
                  Statement review needed
                </div>
                <p className="text-red-600 dark:text-red-300">
                  Some statement details are being reviewed. Your financial records are preserved, and statement export is unavailable until the review is complete.
                </p>
              </div>
            )}

            {/* Opening -> Movements -> Closing Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 pt-1 text-xs">
              <div className="p-3 rounded-control bg-surface-subtle border border-border">
                <div className="text-[11px] text-text-muted">Opening Balance</div>
                <div className="font-mono font-bold text-sm text-text-primary mt-0.5">
                  {statement.openingBalanceDeterminable
                    ? formatMinorUnits(sum.openingBalanceCents, curr)
                    : 'Unavailable'}
                </div>
              </div>
              <div className="p-3 rounded-control bg-surface-subtle border border-border">
                <div className="text-[11px] text-text-muted">Earnings Credited</div>
                <div className="font-mono font-bold text-sm text-green-600 dark:text-green-400 mt-0.5">
                  {formatMinorUnits(sum.creditsCents, curr)}
                </div>
              </div>
              <div className="p-3 rounded-control bg-surface-subtle border border-border">
                <div className="text-[11px] text-text-muted">Payout Debits</div>
                <div className="font-mono font-bold text-sm text-text-primary mt-0.5">
                  {formatMinorUnits(sum.payoutDebitsCents, curr)}
                </div>
              </div>
              <div className="p-3 rounded-control bg-surface-subtle border border-border">
                <div className="text-[11px] text-text-muted">Escrow Held / Released</div>
                <div className="font-mono font-semibold text-xs text-text-primary mt-0.5">
                  -{formatMinorUnits(sum.escrowHeldCents, curr)} / +{formatMinorUnits(sum.escrowReleasedCents, curr)}
                </div>
              </div>
              <div className="p-3 rounded-control bg-surface-subtle border border-border">
                <div className="text-[11px] text-text-muted">Closing Balance</div>
                <div className="font-mono font-bold text-sm text-text-primary mt-0.5">
                  {statement.closingBalanceDeterminable
                    ? formatMinorUnits(sum.closingBalanceCents, curr)
                    : 'Unreconciled'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-[11px] text-text-muted pt-1">
              <span>Payout Reversals: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.payoutReversalsCents, curr)}</strong></span>
              <span>Escrow Forfeited: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.escrowForfeitedCents, curr)}</strong></span>
              <span>Reversals &amp; Clawbacks: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.reversalsAndClawbacksCents, curr)}</strong></span>
              <span>Other Adjustments: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.otherAdjustmentsCents, curr)}</strong></span>
              {sum.closingRestrictedEscrowCents !== undefined && (
                <span>Closing Restricted Escrow: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.closingRestrictedEscrowCents, curr)}</strong></span>
              )}
              {sum.closingPendingPayoutReservedCents !== undefined && (
                <span>Closing Payout Reserved: <strong className="font-mono text-text-primary">{formatMinorUnits(sum.closingPendingPayoutReservedCents, curr)}</strong></span>
              )}
            </div>
          </div>

          {/* Statement Entries Table */}
          <div className="rounded-card border border-border bg-surface-light dark:bg-surface-dark overflow-hidden">
            {statement.items.length === 0 ? (
              <div className="p-8 text-center text-xs text-text-muted">
                No financial transactions recorded in {curr} matching your selected period and filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-subtle text-text-secondary border-b border-border font-medium">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Reference</th>
                      <th className="py-2.5 px-3">Explanation</th>
                      <th className="py-2.5 px-3 text-right">Amount ({curr})</th>
                      <th className="py-2.5 px-3 text-right">Balance After</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-right print:hidden">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-text-secondary">
                    {statement.items.map((item) => {
                      const isNeg = item.amountCents.startsWith('-');
                      return (
                        <tr key={item.id} className="hover:bg-surface-subtle/50 transition">
                          <td className="py-2.5 px-3 whitespace-nowrap text-text-muted">
                            {formatUtcDateTime(item.createdAt)}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-text-primary whitespace-nowrap">
                            {item.categoryLabel}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] max-w-[150px] truncate" title={item.referenceId}>
                            {item.referenceId}
                          </td>
                          <td className="py-2.5 px-3 max-w-[260px] text-text-muted">
                            {item.explanation}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap ${
                            isNeg ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'
                          }`}>
                            {formatMinorUnits(item.amountCents, item.currency)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-text-primary whitespace-nowrap">
                            {formatMinorUnits(item.balanceAfterCents, item.currency)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-subtle border border-border text-text-primary">
                              {item.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right print:hidden">
                            <button
                              type="button"
                              onClick={() => onInspectTransaction(item.id)}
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

            {statement.pagination.totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-surface-subtle text-xs print:hidden">
                <span className="text-text-muted">
                  Page {statement.pagination.page} of {statement.pagination.totalPages} ({statement.pagination.total} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => onFilterChange({ page: Math.max(1, page - 1) })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-surface-light dark:bg-surface-dark disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= statement.pagination.totalPages}
                    onClick={() => onFilterChange({ page: page + 1 })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border bg-surface-light dark:bg-surface-dark disabled:opacity-40"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
