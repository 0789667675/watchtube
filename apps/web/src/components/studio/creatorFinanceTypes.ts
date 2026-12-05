import { formatMinorUnits } from '../../utils/currency';

export type FinancialSection =
  | 'overview'
  | 'wallets'
  | 'transactions'
  | 'statements'
  | 'earnings'
  | 'escrow'
  | 'withdrawals';

export interface CurrencyMetadataDto {
  code: string;
  name: string;
  decimals: number;
  minorUnitName: string;
  symbol: string;
  isZeroDecimal: boolean;
}

export interface CreatorCurrencyWalletSummary {
  currency: string;
  currencyMetadata?: CurrencyMetadataDto;
  currentBalanceCents: string;
  availableBalanceCents: string;
  restrictedEscrowCents?: string;
  pendingPayoutReservedCents?: string;
  pendingEarningsCents: string | null;
  pendingEarningsSupported: boolean;
  pendingPayoutCents: string;
  heldEscrowCents: string;
  withdrawnTotalCents: string;
  totalEarnedCents: string;
  totalPaidOutCents: string;
  totalReversedPayoutCents: string;
  transactionCount: number;
  balanceReviewNeeded?: boolean;
}

export interface CreatorActivitySummary {
  currency: string;
  transactionCount: number;
  creditsCount: number;
  payoutsCount: number;
  holdsCount: number;
  adjustmentsCount: number;
  activeEscrowHoldCount: number;
  lastActivityAt: string | null;
}

export interface CreatorFinancialOverviewResponse {
  channel: {
    id: string;
    name: string;
    handle: string;
    isMonetized: boolean;
  };
  designatedWalletCurrency: string;
  hasExplicitCurrencyPreference: boolean;
  availableCurrencies: string[];
  balancesByCurrency: Record<string, CreatorCurrencyWalletSummary>;
  activitySummaryByCurrency: Record<string, CreatorActivitySummary>;
}

export interface CreatorStatementLineItem {
  id: string;
  transactionType: string;
  category: string;
  categoryLabel: string;
  amountCents: string;
  balanceAfterCents: string;
  balanceBeforeCents: string;
  currency: string;
  status: string;
  referenceId: string;
  source: string;
  explanation: string;
  createdAt: string;
}

export interface CreatorStatementResponse {
  channel: {
    id: string;
    name: string;
    handle: string;
  };
  currency: string;
  currencyMetadata?: CurrencyMetadataDto;
  period: {
    mode: 'MONTH' | 'CUSTOM_RANGE' | 'ALL_TIME';
    label: string;
    from: string | null;
    to: string | null;
  };
  filtersApplied: {
    transactionType: string | null;
    category: string | null;
    status: string | null;
    search: string | null;
  };
  reconciled: boolean;
  hasWarnings?: boolean;
  openingBalanceDeterminable: boolean;
  closingBalanceDeterminable: boolean;
  discrepancyCount: number;
  summary: {
    currency: string;
    openingBalanceCents: string;
    openingAvailableBalanceCents?: string;
    openingRestrictedEscrowCents?: string;
    openingPendingPayoutReservedCents?: string;
    creditsCents: string;
    payoutDebitsCents: string;
    payoutReversalsCents: string;
    escrowHeldCents: string;
    escrowReleasedCents: string;
    escrowForfeitedCents: string;
    reversalsAndClawbacksCents: string;
    otherAdjustmentsCents: string;
    debitsTotalCents: string;
    creditsTotalCents: string;
    netChangeCents: string;
    closingBalanceCents: string;
    closingAvailableBalanceCents?: string;
    closingRestrictedEscrowCents?: string;
    closingPendingPayoutReservedCents?: string;
    periodTransactionCount: number;
    filteredTransactionCount: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  items: CreatorStatementLineItem[];
}

export interface CreatorTransactionDetailResponse {
  transaction: CreatorStatementLineItem & {
    channelId: string;
    balanceImpactCents: string;
    currencyMetadata?: CurrencyMetadataDto;
  };
  relatedEntries: Array<{
    id: string;
    transactionType: string;
    category: string;
    categoryLabel: string;
    amountCents: string;
    balanceAfterCents: string;
    status: string;
    referenceId: string;
    createdAt: string;
  }>;
  attributionExplanation: null | {
    provider: string;
    periodMonth: string;
    video: { id: string; title: string | null };
    isShort: boolean;
    reportedGrossRevenueCents: string;
    providerFeeCents: string;
    invalidTrafficDeductionCents: string;
    verifiedNetRevenueCents: string;
    appliedCreatorShareBps: number;
    appliedShortsRateBps: number | null;
    standardCreatorShareCents: string;
    creatorAttributableCents: string;
    platformAttributableCents: string;
    escrowWithheldCents: string;
    status: string;
  };
  escrowDetail: null | CreatorEscrowHoldItem;
  payoutDetail: null | {
    transactionId: string;
    kind: string;
    provider: string;
    amountCents: string;
    currency: string;
    maskedPhone: string;
    providerReference: string | null;
    status: string;
    createdAt: string;
    finalizedAt: string | null;
  };
}

export interface CreatorEarningsBreakdownResponse {
  channel: {
    id: string;
    name: string;
    handle: string;
  };
  period: {
    mode: string;
    label: string;
    from: string | null;
    to: string | null;
  };
  requestedCurrency: string | null;
  summaryByCurrency: Record<string, {
    currency: string;
    currencyMetadata?: CurrencyMetadataDto;
    reportedGrossRevenueCents: string;
    providerFeeCents: string;
    invalidTrafficDeductionCents: string;
    verifiedNetRevenueCents: string;
    creatorAttributableCents: string;
    escrowWithheldCents: string;
    platformAttributableCents: string;
    creditedLineCount: number;
    escrowedLineCount: number;
  }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  items: Array<{
    id: string;
    provider: string;
    periodMonth: string;
    videoId: string;
    videoTitle: string | null;
    isShort: boolean;
    currency: string;
    currencyMetadata?: CurrencyMetadataDto;
    reportedGrossRevenueCents: string;
    providerFeeCents: string;
    invalidTrafficDeductionCents: string;
    verifiedNetRevenueCents: string;
    appliedCreatorShareBps: number;
    appliedShortsRateBps: number | null;
    standardCreatorShareCents: string;
    creatorAttributableCents: string;
    platformAttributableCents: string;
    escrowWithheldCents: string;
    status: string;
    createdAt: string;
    formulaSummary: string;
  }>;
}

export interface CreatorEscrowEventItem {
  id: string;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  amountDeltaCents: string;
  heldAfterCents: string;
  currency: string;
  reason: string | null;
  createdAt: string;
}

export interface CreatorEscrowHoldItem {
  id: string;
  videoId: string;
  videoTitle: string | null;
  claimId: string;
  claimStatus?: string | null;
  heldAmountCents: string;
  currency: string;
  status: string;
  availabilityState?: 'RESTRICTED' | 'RELEASED_TO_AVAILABLE' | 'FORFEITED';
  availabilityExplanation?: string;
  createdAt: string;
  resolvedAt: string | null;
  events: CreatorEscrowEventItem[];
}

export interface CreatorEscrowsResponse {
  channel: {
    id: string;
    name: string;
    handle: string;
  };
  canCreatorModifyOrResolve: boolean;
  governanceNotice: string;
  summaryByCurrency: Record<string, {
    currency: string;
    activeCount: number;
    releasedCount: number;
    forfeitedCount: number;
    activeHeldCents: string;
    releasedTotalCents: string;
    forfeitedTotalCents: string;
  }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  items: CreatorEscrowHoldItem[];
}

export interface CreatorWithdrawalReadinessResponse {
  channel: {
    id: string;
    name: string;
    handle: string;
    isMonetized: boolean;
  };
  selectedCurrency: string;
  designatedWalletCurrency: string;
  readiness: {
    currency: string;
    availabilityMessage: string;
    canRequestWithdrawal: boolean;
    availableBalanceCents: string;
    restrictedEscrowCents?: string;
    pendingPayoutReservedCents?: string;
    pendingPayoutCents: string;
    heldEscrowCents: string;
    payoutMethodAvailable?: boolean;
  };
  accountChecks: {
    wtppApplicationStatus: string;
    wtppReviewedAt: string | null;
    userStanding: string;
    activeBlockingStrikesCount: number;
    payoutMethodAvailable?: boolean;
  };
  policies: {
    minimumThresholdConfigured: boolean;
    minimumThresholdCents: string | null;
  };
  paymentHistory: Array<{
    transactionId: string;
    kind: string;
    provider: string;
    amountCents: string;
    currency: string;
    maskedPhone: string;
    providerReference: string | null;
    status: string;
    createdAt: string;
    finalizedAt: string | null;
  }>;
  paymentSummaryByStatus: {
    pendingOrProcessing: number;
    paid: number;
    failed: number;
    reversedOrRefunded: number;
  };
}

export function formatBpsAsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isInteger(bps)) return 'Not recorded';
  const whole = Math.floor(bps / 100);
  const rem = Math.abs(bps % 100);
  return `${whole}.${String(rem).padStart(2, '0')}%`;
}

export function formatUtcDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export { formatMinorUnits };
