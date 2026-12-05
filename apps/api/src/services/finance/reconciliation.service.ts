import { db as defaultPrisma } from '@watchtube/database';
import {
  deriveChannelBalanceFromEntries,
  LedgerEntryRecord,
  LEDGER_CURRENCY,
} from './ledger.service';
import {
  DEFAULT_CREATOR_CURRENCY,
  DEFAULT_LEGACY_CURRENCY,
  normalizeAndValidateCurrency,
  ProviderSettlementMetadata,
} from './currencies';
import { PrismaProviderSettlementRepository } from '../advertising/prismaProviderSettlementStore';
import {
  getFinancialSchemaCapabilities,
  LEGACY_ATTRIBUTION_LINE_SELECT,
  LEGACY_ESCROW_HOLD_SELECT,
  LEGACY_RECONCILIATION_SELECT,
  LEGACY_WALLET_TX_SELECT,
} from './schemaCapabilities';

export type DiscrepancySeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export type DiscrepancyCode =
  | 'NET_REVENUE_CALCULATION_MISMATCH'
  | 'REVENUE_CONSERVATION_MISMATCH'
  | 'RECONCILIATION_HEADER_MISMATCH'
  | 'RECONCILIATION_EVENT_MISSING'
  | 'RECONCILIATION_EVENT_TAMPER_MISMATCH'
  | 'UNCREDITED_ATTRIBUTION_LINE'
  | 'ATTRIBUTION_AMOUNT_MISMATCH'
  | 'ATTRIBUTION_CHANNEL_MISMATCH'
  | 'ATTRIBUTION_TYPE_MISMATCH'
  | 'ORPHAN_WALLET_CREDIT'
  | 'BALANCE_CHAIN_VIOLATION'
  | 'NEGATIVE_WALLET_BALANCE'
  | 'UNMATCHED_PAYOUT_TRANSACTION'
  | 'PAYOUT_AMOUNT_MISMATCH'
  | 'PAYOUT_STATUS_MISMATCH'
  | 'STUCK_PENDING_PAYOUT'
  | 'CLAWBACK_EXCEEDS_EARNINGS'
  | 'CURRENCY_MISMATCH'
  | 'CREATOR_CURRENCY_MISMATCH'
  | 'TREASURY_TO_CREATOR_CURRENCY_SUBSTITUTION'
  | 'REVERSAL_CURRENCY_MISMATCH'
  | 'ESCROW_EVENT_HISTORY_MISSING'
  | 'PAYMENT_EVIDENCE_MISSING'
  | 'PAYMENT_WEBHOOK_CONFLICT'
  | 'SETTLEMENT_NET_MISMATCH'
  | 'SETTLEMENT_PARTIAL_RECEIPT_DISCREPANCY'
  | 'SETTLEMENT_RECEIPT_VARIANCE'
  | 'SETTLEMENT_MISSING_CONVERSION_EVIDENCE'
  | 'SETTLEMENT_UNVERIFIED_ALLOCATION'
  | 'SETTLEMENT_OVER_ALLOCATION'
  | 'DUPLICATE_ATTRIBUTION_REPORT'
  | 'DUPLICATE_LEDGER_REFERENCE';

export interface FinancialDiscrepancy {
  code: DiscrepancyCode;
  severity: DiscrepancySeverity;
  message: string;
  channelId?: string;
  referenceId?: string;
  periodMonth?: string;
  expectedCents?: string;
  actualCents?: string;
  metadata?: Record<string, unknown>;
}

export interface ReconciliationBatchHeaderRecord {
  id: string;
  monthYear: string;
  grossProviderRevenueCents: bigint;
  platformShareCents: bigint;
  creatorPoolCents: bigint;
  status: string;
  finalizedAt: Date;
  currency?: string;
  providerSettlementId?: string;
}

export interface ReconciliationAttributionLineRecord {
  id: string;
  reconciliationId: string;
  providerSettlementId?: string;
  provider: string;
  periodMonth: string;
  externalReportId: string;
  videoId: string;
  channelId: string;
  isShort: boolean;
  reportedGrossRevenueCents: bigint;
  providerFeeCents: bigint;
  invalidTrafficDeductionCents: bigint;
  verifiedNetRevenueCents: bigint;
  appliedCreatorShareBps: number;
  appliedShortsRateBps: number | null;
  standardCreatorShareCents: bigint;
  creatorAttributableCents: bigint;
  platformAttributableCents: bigint;
  escrowWithheldCents: bigint;
  ledgerReferenceId: string | null;
  status: string;
  currency?: string;
}

export interface ReconciliationPaymentTransactionRecord {
  id: string;
  transactionId: string;
  kind: 'PAYMENT' | 'PAYOUT' | 'REFUND';
  provider: string;
  channelId: string | null;
  userId: string | null;
  amountCents: bigint;
  currency: string;
  status: string;
  providerReference: string | null;
  parentTransactionId: string | null;
  createdAt: Date;
}

export interface ReconciliationEscrowRecord {
  id: string;
  videoId: string;
  claimId: string;
  heldAmountCents: bigint;
  status: string;
  createdAt: Date;
  currency?: string;
}

export interface CurrencyReconciliationSummary {
  totalReportedGrossRevenueCents: string;
  totalProviderFeeCents: string;
  totalInvalidTrafficDeductionCents: string;
  totalVerifiedNetRevenueCents: string;
  totalPlatformAttributableCents: string;
  totalCreatorAttributableCents: string;
  totalEscrowWithheldCents: string;
  totalWalletCreditedCents: string;
  totalSettledPayoutsCents: string;
  totalPendingPayoutsCents: string;
  totalReversedPayoutsCents: string;
  totalOutstandingLiabilityCents: string;
  activeEscrowHeldCents: string;
  currency: string;
}

export interface CurrencySettlementReconciliationSummary {
  currency: string;
  settlementCount: number;
  reportedNetByOriginalCurrency: string;
  actualReceivedByActualCurrency: string;
  pendingEvidenceCount: number;
  partialReceiptCount: number;
  outstandingShortfallUnits: string;
}

export interface FinancialReconciliationAuditReport {
  periodMonth: string;
  generatedAt: Date;
  isBalanced: boolean;
  summary: CurrencyReconciliationSummary;
  summaryByCurrency?: Record<string, CurrencyReconciliationSummary>;
  settlementsByCurrency?: Record<string, CurrencySettlementReconciliationSummary>;
  metrics: {
    reconciliationBatchCount: number;
    attributionLineCount: number;
    walletTransactionCount: number;
    paymentTransactionCount: number;
    providerSettlementCount?: number;
    channelCount: number;
    discrepancyCount: number;
    criticalDiscrepancyCount: number;
    warningDiscrepancyCount: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  discrepancies: FinancialDiscrepancy[];
}

export interface ReconciliationEventAuditRecord {
  id: string;
  reconciliationId: string;
  version: number;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  grossProviderRevenueCents: bigint;
  platformShareCents: bigint;
  creatorPoolCents: bigint;
  currency: string;
  createdAt: Date;
}

export interface ReconciliationEscrowEventAuditRecord {
  id: string;
  escrowHoldId: string;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  amountDeltaCents: bigint;
  heldAfterCents: bigint;
  currency: string;
  createdAt: Date;
}

export interface ReconciliationWebhookAuditRecord {
  id: string;
  provider: string;
  webhookEventId: string;
  providerReference: string | null;
  paymentTransactionId: string | null;
  reportedStatus: string | null;
  signatureVerified: boolean;
  processedAt: Date;
}

export interface IFinancialReconciliationRepository {
  listReconciliationBatches(periodMonth?: string): Promise<ReconciliationBatchHeaderRecord[]>;
  listAttributionLines(periodMonth?: string): Promise<ReconciliationAttributionLineRecord[]>;
  listWalletTransactions(channelId?: string): Promise<LedgerEntryRecord[]>;
  listPaymentTransactions(): Promise<ReconciliationPaymentTransactionRecord[]>;
  listEscrowHolds(): Promise<ReconciliationEscrowRecord[]>;
  listChannelIds(): Promise<string[]>;
  listProviderSettlements?(periodMonth?: string): Promise<ProviderSettlementMetadata[]>;
  listReconciliationEvents?(): Promise<ReconciliationEventAuditRecord[]>;
  listEscrowHoldEvents?(): Promise<ReconciliationEscrowEventAuditRecord[]>;
  listPaymentWebhookEvents?(): Promise<ReconciliationWebhookAuditRecord[]>;
  listChannelEarningsCurrencies?(): Promise<Map<string, string>>;
  getEventHistoryCapabilities?(): Promise<{
    hasReconciliationEvents: boolean;
    hasEscrowHoldEvents: boolean;
  }>;
}

export class PrismaFinancialReconciliationRepository implements IFinancialReconciliationRepository {
  constructor(private readonly prismaClient: any = defaultPrisma) {}

  async listReconciliationBatches(periodMonth?: string): Promise<ReconciliationBatchHeaderRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const where = periodMonth ? { monthYear: periodMonth } : {};
    const rows = await this.prismaClient.revenueReconciliation.findMany({
      where,
      orderBy: { monthYear: 'asc' },
      ...(caps.hasReconciliationCurrency ? {} : { select: LEGACY_RECONCILIATION_SELECT }),
    });
    return rows.map((r: any) => ({
      id: r.id,
      monthYear: r.monthYear,
      grossProviderRevenueCents: BigInt(r.grossProviderRevenueCents),
      platformShareCents: BigInt(r.platformShareCents),
      creatorPoolCents: BigInt(r.creatorPoolCents),
      status: r.status,
      finalizedAt: r.finalizedAt,
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
      ...(r.providerSettlementId ? { providerSettlementId: r.providerSettlementId } : {}),
    }));
  }

  async listAttributionLines(periodMonth?: string): Promise<ReconciliationAttributionLineRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const where = periodMonth ? { periodMonth } : {};
    const rows = await this.prismaClient.adRevenueAttributionLine.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      ...(caps.hasAttributionCurrency ? {} : { select: LEGACY_ATTRIBUTION_LINE_SELECT }),
    });
    return rows.map((r: any) => ({
      id: r.id,
      reconciliationId: r.reconciliationId,
      ...(r.providerSettlementId ? { providerSettlementId: r.providerSettlementId } : {}),
      provider: r.provider,
      periodMonth: r.periodMonth,
      externalReportId: r.externalReportId,
      videoId: r.videoId,
      channelId: r.channelId,
      isShort: r.isShort,
      reportedGrossRevenueCents: BigInt(r.reportedGrossRevenueCents),
      providerFeeCents: BigInt(r.providerFeeCents ?? 0),
      invalidTrafficDeductionCents: BigInt(r.invalidTrafficDeductionCents ?? 0),
      verifiedNetRevenueCents: BigInt(r.verifiedNetRevenueCents),
      appliedCreatorShareBps: r.appliedCreatorShareBps,
      appliedShortsRateBps: r.appliedShortsRateBps,
      standardCreatorShareCents: BigInt(r.standardCreatorShareCents),
      creatorAttributableCents: BigInt(r.creatorAttributableCents),
      platformAttributableCents: BigInt(r.platformAttributableCents),
      escrowWithheldCents: BigInt(r.escrowWithheldCents ?? 0),
      ledgerReferenceId: r.ledgerReferenceId,
      status: r.status,
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
    }));
  }

  async listWalletTransactions(channelId?: string): Promise<LedgerEntryRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const where = channelId ? { channelId } : {};
    const rows = await this.prismaClient.walletTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(caps.hasWalletCurrency ? {} : { select: LEGACY_WALLET_TX_SELECT }),
    });
    return rows.map((r: any) => ({
      id: r.id,
      channelId: r.channelId,
      transactionType: r.transactionType,
      amountCents: BigInt(r.amountCents),
      balanceAfterCents: BigInt(r.balanceAfterCents),
      referenceId: r.referenceId,
      createdAt: r.createdAt,
      status: r.status,
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
    }));
  }

  async listPaymentTransactions(): Promise<ReconciliationPaymentTransactionRecord[]> {
    const rows = await this.prismaClient.paymentTransaction.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r: any) => ({
      id: r.id,
      transactionId: r.transactionId,
      kind: r.kind,
      provider: r.provider,
      channelId: r.channelId,
      userId: r.userId,
      amountCents: BigInt(r.amountCents),
      currency: r.currency,
      status: r.status,
      providerReference: r.providerReference,
      parentTransactionId: r.parentTransactionId,
      createdAt: r.createdAt,
    }));
  }

  async listEscrowHolds(): Promise<ReconciliationEscrowRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const rows = await this.prismaClient.escrowHold.findMany({
      orderBy: { createdAt: 'asc' },
      ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
    });
    return rows.map((r: any) => ({
      id: r.id,
      videoId: r.videoId,
      claimId: r.claimId,
      heldAmountCents: BigInt(r.heldAmountCents),
      status: r.status,
      createdAt: r.createdAt,
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
    }));
  }

  async listChannelIds(): Promise<string[]> {
    const rows = await this.prismaClient.channel.findMany({
      select: { id: true },
    });
    return rows.map((r: any) => r.id);
  }

  async listProviderSettlements(periodMonth?: string): Promise<ProviderSettlementMetadata[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    if (!caps.hasProviderSettlementTable || !caps.hasActualCurrencyConversionTable) {
      return [];
    }
    const repo = new PrismaProviderSettlementRepository(this.prismaClient);
    const items: ProviderSettlementMetadata[] = [];
    let page = 1;
    while (true) {
      const res = await repo.listSettlementsPaginated({ periodMonth, page, limit: 100 });
      items.push(...res.items);
      if (page >= res.totalPages) break;
      page += 1;
    }
    return items;
  }

  async listReconciliationEvents(): Promise<ReconciliationEventAuditRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    if (!caps.hasRevenueReconciliationEventTable || !this.prismaClient.revenueReconciliationEvent) {
      return [];
    }
    const rows = await this.prismaClient.revenueReconciliationEvent.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r: any) => ({
      id: r.id,
      reconciliationId: r.reconciliationId,
      version: Number(r.version ?? 1),
      eventType: r.eventType,
      previousStatus: r.previousStatus ?? null,
      newStatus: r.newStatus,
      grossProviderRevenueCents: BigInt(r.grossProviderRevenueCents ?? 0),
      platformShareCents: BigInt(r.platformShareCents ?? 0),
      creatorPoolCents: BigInt(r.creatorPoolCents ?? 0),
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
      createdAt: r.createdAt,
    }));
  }

  async listEscrowHoldEvents(): Promise<ReconciliationEscrowEventAuditRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    if (!caps.hasEscrowHoldEventTable || !this.prismaClient.escrowHoldEvent) {
      return [];
    }
    const rows = await this.prismaClient.escrowHoldEvent.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r: any) => ({
      id: r.id,
      escrowHoldId: r.escrowHoldId,
      eventType: r.eventType,
      previousStatus: r.previousStatus ?? null,
      newStatus: r.newStatus,
      amountDeltaCents: BigInt(r.amountDeltaCents ?? 0),
      heldAfterCents: BigInt(r.heldAfterCents ?? 0),
      currency: r.currency || DEFAULT_LEGACY_CURRENCY,
      createdAt: r.createdAt,
    }));
  }

  async listPaymentWebhookEvents(): Promise<ReconciliationWebhookAuditRecord[]> {
    if (!this.prismaClient.paymentWebhookEvent) {
      return [];
    }
    const rows = await this.prismaClient.paymentWebhookEvent.findMany({
      orderBy: { processedAt: 'asc' },
    });
    return rows.map((r: any) => ({
      id: r.id,
      provider: r.provider,
      webhookEventId: r.webhookEventId,
      providerReference: r.providerReference ?? null,
      paymentTransactionId: r.paymentTransactionId ?? null,
      reportedStatus: r.reportedStatus ?? null,
      signatureVerified: Boolean(r.signatureVerified),
      processedAt: r.processedAt,
    }));
  }

  async listChannelEarningsCurrencies(): Promise<Map<string, string>> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const map = new Map<string, string>();
    if (!caps.hasChannelWalletPreferenceTable || !(this.prismaClient as any).channelWalletPreference) {
      return map;
    }
    const [channels, prefs] = await Promise.all([
      this.prismaClient.channel.findMany({ select: { id: true } }),
      (this.prismaClient as any).channelWalletPreference.findMany({
        select: { channelId: true, earningsCurrency: true },
      }),
    ]);
    for (const ch of channels) {
      map.set(ch.id, DEFAULT_CREATOR_CURRENCY);
    }
    for (const p of prefs) {
      if (p.earningsCurrency) {
        map.set(p.channelId, normalizeAndValidateCurrency(p.earningsCurrency));
      }
    }
    return map;
  }

  async getEventHistoryCapabilities(): Promise<{
    hasReconciliationEvents: boolean;
    hasEscrowHoldEvents: boolean;
  }> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    return {
      hasReconciliationEvents: caps.hasRevenueReconciliationEventTable,
      hasEscrowHoldEvents: caps.hasEscrowHoldEventTable,
    };
  }
}

export class InMemoryFinancialReconciliationRepository implements IFinancialReconciliationRepository {
  batches: ReconciliationBatchHeaderRecord[] = [];
  attributionLines: ReconciliationAttributionLineRecord[] = [];
  walletTransactions: LedgerEntryRecord[] = [];
  paymentTransactions: ReconciliationPaymentTransactionRecord[] = [];
  escrowHolds: ReconciliationEscrowRecord[] = [];
  channelIds: string[] = [];
  providerSettlements: ProviderSettlementMetadata[] = [];
  reconciliationEvents: ReconciliationEventAuditRecord[] = [];
  escrowHoldEvents: ReconciliationEscrowEventAuditRecord[] = [];
  paymentWebhookEvents: ReconciliationWebhookAuditRecord[] = [];
  channelEarningsCurrencies = new Map<string, string>();
  requireEventTrails = false;

  async listReconciliationEvents(): Promise<ReconciliationEventAuditRecord[]> {
    return [...this.reconciliationEvents];
  }

  async listEscrowHoldEvents(): Promise<ReconciliationEscrowEventAuditRecord[]> {
    return [...this.escrowHoldEvents];
  }

  async listPaymentWebhookEvents(): Promise<ReconciliationWebhookAuditRecord[]> {
    return [...this.paymentWebhookEvents];
  }

  async listChannelEarningsCurrencies(): Promise<Map<string, string>> {
    return new Map(this.channelEarningsCurrencies);
  }

  async getEventHistoryCapabilities(): Promise<{
    hasReconciliationEvents: boolean;
    hasEscrowHoldEvents: boolean;
  }> {
    return {
      hasReconciliationEvents: this.requireEventTrails || this.reconciliationEvents.length > 0,
      hasEscrowHoldEvents: this.requireEventTrails || this.escrowHoldEvents.length > 0,
    };
  }

  async listReconciliationBatches(periodMonth?: string): Promise<ReconciliationBatchHeaderRecord[]> {
    return periodMonth
      ? this.batches.filter((b) => b.monthYear === periodMonth)
      : [...this.batches];
  }

  async listAttributionLines(periodMonth?: string): Promise<ReconciliationAttributionLineRecord[]> {
    return periodMonth
      ? this.attributionLines.filter((l) => l.periodMonth === periodMonth)
      : [...this.attributionLines];
  }

  async listWalletTransactions(channelId?: string): Promise<LedgerEntryRecord[]> {
    return channelId
      ? this.walletTransactions.filter((w) => w.channelId === channelId)
      : [...this.walletTransactions];
  }

  async listPaymentTransactions(): Promise<ReconciliationPaymentTransactionRecord[]> {
    return [...this.paymentTransactions];
  }

  async listEscrowHolds(): Promise<ReconciliationEscrowRecord[]> {
    return [...this.escrowHolds];
  }

  async listChannelIds(): Promise<string[]> {
    const fromChannels = new Set(this.channelIds);
    for (const w of this.walletTransactions) fromChannels.add(w.channelId);
    for (const a of this.attributionLines) fromChannels.add(a.channelId);
    return Array.from(fromChannels);
  }

  async listProviderSettlements(periodMonth?: string): Promise<ProviderSettlementMetadata[]> {
    return periodMonth
      ? this.providerSettlements.filter((s) => s.periodMonth === periodMonth)
      : [...this.providerSettlements];
  }
}

export interface AuditReconciliationOptions {
  periodMonth?: string;
  channelId?: string;
  providerSettlementId?: string;
  stuckPendingHoursThreshold?: number;
  page?: number;
  limit?: number;
  targetCurrency?: string;
}

export class FinancialReconciliationService {
  constructor(
    private readonly repo: IFinancialReconciliationRepository = new PrismaFinancialReconciliationRepository()
  ) {}

  /**
   * Deterministic, read-only reconciliation audit.
   * Compares authoritative verified provider revenue, platform share, creator earnings,
   * wallet ledger credits/debits, withdrawal reservations, completed payouts, and escrow holds.
   * Supports multi-currency isolation: when targetCurrency is specified, audits strictly that currency.
   * Reports discrepancies rather than silently mutating data.
   */
  async auditReconciliation(options: AuditReconciliationOptions = {}): Promise<FinancialReconciliationAuditReport> {
    const {
      periodMonth,
      channelId,
      providerSettlementId,
      stuckPendingHoursThreshold = 72,
      targetCurrency,
    } = options;
    const normTargetCurrency = targetCurrency ? normalizeAndValidateCurrency(targetCurrency) : undefined;
    const resolveCurrency = (currency?: string): string =>
      normalizeAndValidateCurrency(currency || DEFAULT_LEGACY_CURRENCY);
    const discrepancies: FinancialDiscrepancy[] = [];

    const [
      batches,
      allAttributionLines,
      allWalletEntries,
      paymentTransactions,
      escrowHolds,
      channelIds,
      allProviderSettlements,
      reconciliationEvents,
      escrowHoldEvents,
      paymentWebhookEvents,
      channelEarningsCurrencies,
      eventCaps,
    ] = await Promise.all([
      this.repo.listReconciliationBatches(periodMonth),
      this.repo.listAttributionLines(periodMonth),
      this.repo.listWalletTransactions(channelId),
      this.repo.listPaymentTransactions(),
      this.repo.listEscrowHolds(),
      channelId ? Promise.resolve([channelId]) : this.repo.listChannelIds(),
      this.repo.listProviderSettlements ? this.repo.listProviderSettlements(periodMonth) : Promise.resolve([]),
      this.repo.listReconciliationEvents ? this.repo.listReconciliationEvents() : Promise.resolve([]),
      this.repo.listEscrowHoldEvents ? this.repo.listEscrowHoldEvents() : Promise.resolve([]),
      this.repo.listPaymentWebhookEvents ? this.repo.listPaymentWebhookEvents() : Promise.resolve([]),
      this.repo.listChannelEarningsCurrencies ? this.repo.listChannelEarningsCurrencies() : Promise.resolve(new Map<string, string>()),
      this.repo.getEventHistoryCapabilities
        ? this.repo.getEventHistoryCapabilities()
        : Promise.resolve({ hasReconciliationEvents: false, hasEscrowHoldEvents: false }),
    ]);

    let attributionLines = channelId
      ? allAttributionLines.filter((l) => l.channelId === channelId)
      : allAttributionLines;
    if (normTargetCurrency) {
      attributionLines = attributionLines.filter((l) => resolveCurrency(l.currency) === normTargetCurrency);
    }

    // Index all wallet entries by referenceId so cross-currency mismatches remain detectable even when filtering
    const walletByRef = new Map<string, LedgerEntryRecord>();
    const walletByChannel = new Map<string, LedgerEntryRecord[]>();
    for (const entry of allWalletEntries) {
      walletByRef.set(entry.referenceId, entry);
      const list = walletByChannel.get(entry.channelId) ?? [];
      list.push(entry);
      walletByChannel.set(entry.channelId, list);
    }

    // Index payment transactions by transactionId
    const paymentsByTxId = new Map<string, ReconciliationPaymentTransactionRecord>();
    for (const pt of paymentTransactions) {
      if (pt.kind === 'PAYOUT') {
        paymentsByTxId.set(pt.transactionId, pt);
      }
    }

    interface CurrencyBucket {
      totalReportedGrossRevenueCents: bigint;
      totalProviderFeeCents: bigint;
      totalInvalidTrafficDeductionCents: bigint;
      totalVerifiedNetRevenueCents: bigint;
      totalPlatformAttributableCents: bigint;
      totalCreatorAttributableCents: bigint;
      totalEscrowWithheldCents: bigint;
      totalWalletCreditedCents: bigint;
      totalSettledPayoutsCents: bigint;
      totalPendingPayoutsCents: bigint;
      totalReversedPayoutsCents: bigint;
      totalOutstandingLiabilityCents: bigint;
      activeEscrowHeldCents: bigint;
    }

    const buckets = new Map<string, CurrencyBucket>();
    const getBucket = (currency: string): CurrencyBucket => {
      const code = resolveCurrency(currency);
      let bucket = buckets.get(code);
      if (!bucket) {
        bucket = {
          totalReportedGrossRevenueCents: 0n,
          totalProviderFeeCents: 0n,
          totalInvalidTrafficDeductionCents: 0n,
          totalVerifiedNetRevenueCents: 0n,
          totalPlatformAttributableCents: 0n,
          totalCreatorAttributableCents: 0n,
          totalEscrowWithheldCents: 0n,
          totalWalletCreditedCents: 0n,
          totalSettledPayoutsCents: 0n,
          totalPendingPayoutsCents: 0n,
          totalReversedPayoutsCents: 0n,
          totalOutstandingLiabilityCents: 0n,
          activeEscrowHeldCents: 0n,
        };
        buckets.set(code, bucket);
      }
      return bucket;
    };

    const serializeBucket = (currency: string, b: CurrencyBucket): CurrencyReconciliationSummary => ({
      totalReportedGrossRevenueCents: b.totalReportedGrossRevenueCents.toString(),
      totalProviderFeeCents: b.totalProviderFeeCents.toString(),
      totalInvalidTrafficDeductionCents: b.totalInvalidTrafficDeductionCents.toString(),
      totalVerifiedNetRevenueCents: b.totalVerifiedNetRevenueCents.toString(),
      totalPlatformAttributableCents: b.totalPlatformAttributableCents.toString(),
      totalCreatorAttributableCents: b.totalCreatorAttributableCents.toString(),
      totalEscrowWithheldCents: b.totalEscrowWithheldCents.toString(),
      totalWalletCreditedCents: b.totalWalletCreditedCents.toString(),
      totalSettledPayoutsCents: b.totalSettledPayoutsCents.toString(),
      totalPendingPayoutsCents: b.totalPendingPayoutsCents.toString(),
      totalReversedPayoutsCents: b.totalReversedPayoutsCents.toString(),
      totalOutstandingLiabilityCents: b.totalOutstandingLiabilityCents.toString(),
      activeEscrowHeldCents: b.activeEscrowHeldCents.toString(),
      currency,
    });

    const currencyMismatchRefs = new Set<string>();
    const seenReportKeys = new Set<string>();
    const seenLedgerRefs = new Set<string>();

    // -------------------------------------------------------------------------
    // Pass 1 & 3: Revenue Conservation & Attribution-to-Wallet Linkage
    // -------------------------------------------------------------------------
    for (const line of attributionLines) {
      const reportKey = `${line.provider}::${line.periodMonth}::${line.externalReportId}`;
      if (seenReportKeys.has(reportKey)) {
        discrepancies.push({
          code: 'DUPLICATE_ATTRIBUTION_REPORT',
          severity: 'CRITICAL',
          message: `Duplicate attribution report detected for ${line.provider} (${line.periodMonth}) externalReportId "${line.externalReportId}".`,
          channelId: line.channelId,
          referenceId: line.externalReportId,
          periodMonth: line.periodMonth,
        });
      } else {
        seenReportKeys.add(reportKey);
      }

      if (line.ledgerReferenceId) {
        if (seenLedgerRefs.has(line.ledgerReferenceId)) {
          discrepancies.push({
            code: 'DUPLICATE_LEDGER_REFERENCE',
            severity: 'CRITICAL',
            message: `Duplicate ledgerReferenceId "${line.ledgerReferenceId}" referenced across multiple attribution lines.`,
            channelId: line.channelId,
            referenceId: line.ledgerReferenceId,
            periodMonth: line.periodMonth,
          });
        } else {
          seenLedgerRefs.add(line.ledgerReferenceId);
        }
      }

      const lineCurrency = resolveCurrency(line.currency);
      const bucket = getBucket(lineCurrency);
      bucket.totalReportedGrossRevenueCents += line.reportedGrossRevenueCents;
      bucket.totalProviderFeeCents += line.providerFeeCents;
      bucket.totalInvalidTrafficDeductionCents += line.invalidTrafficDeductionCents;
      bucket.totalVerifiedNetRevenueCents += line.verifiedNetRevenueCents;
      bucket.totalPlatformAttributableCents += line.platformAttributableCents;
      bucket.totalCreatorAttributableCents += line.creatorAttributableCents;
      bucket.totalEscrowWithheldCents += line.escrowWithheldCents;

      // Check 1: Gross - Fee - InvalidTraffic == Net
      const expectedNet =
        line.reportedGrossRevenueCents - line.providerFeeCents - line.invalidTrafficDeductionCents;
      if (expectedNet !== line.verifiedNetRevenueCents) {
        discrepancies.push({
          code: 'NET_REVENUE_CALCULATION_MISMATCH',
          severity: 'CRITICAL',
          message: `Attribution line ${line.id} net revenue mismatch: reported ${line.reportedGrossRevenueCents} - fees ${line.providerFeeCents} - invalid ${line.invalidTrafficDeductionCents} = ${expectedNet}, but recorded net is ${line.verifiedNetRevenueCents}.`,
          channelId: line.channelId,
          referenceId: line.externalReportId,
          periodMonth: line.periodMonth,
          expectedCents: expectedNet.toString(),
          actualCents: line.verifiedNetRevenueCents.toString(),
        });
      }

      // Check 2: Conservation Law: Net == CreatorAttributable + PlatformAttributable + EscrowWithheld
      const expectedSum =
        line.creatorAttributableCents + line.platformAttributableCents + line.escrowWithheldCents;
      if (expectedSum !== line.verifiedNetRevenueCents) {
        discrepancies.push({
          code: 'REVENUE_CONSERVATION_MISMATCH',
          severity: 'CRITICAL',
          message: `Attribution line ${line.id} conservation violation: creator ${line.creatorAttributableCents} + platform ${line.platformAttributableCents} + escrow ${line.escrowWithheldCents} = ${expectedSum}, but verified net is ${line.verifiedNetRevenueCents}.`,
          channelId: line.channelId,
          referenceId: line.externalReportId,
          periodMonth: line.periodMonth,
          expectedCents: line.verifiedNetRevenueCents.toString(),
          actualCents: expectedSum.toString(),
        });
      }

      if (line.status === 'VERIFIED_CREDITED' && line.creatorAttributableCents > 0n) {
        if (!line.ledgerReferenceId) {
          discrepancies.push({
            code: 'UNCREDITED_ATTRIBUTION_LINE',
            severity: 'CRITICAL',
            message: `Attribution line ${line.id} marked VERIFIED_CREDITED with ${line.creatorAttributableCents} ${lineCurrency}, but ledgerReferenceId is missing.`,
            channelId: line.channelId,
            referenceId: line.externalReportId,
            periodMonth: line.periodMonth,
          });
        } else {
          const walletEntry = walletByRef.get(line.ledgerReferenceId);
          if (!walletEntry) {
            discrepancies.push({
              code: 'UNCREDITED_ATTRIBUTION_LINE',
              severity: 'CRITICAL',
              message: `Attribution line ${line.id} references wallet entry "${line.ledgerReferenceId}", but no such transaction exists in the ledger.`,
              channelId: line.channelId,
              referenceId: line.ledgerReferenceId,
              periodMonth: line.periodMonth,
              expectedCents: line.creatorAttributableCents.toString(),
            });
          } else {
            const entryCurrency = resolveCurrency(walletEntry.currency);
            getBucket(entryCurrency).totalWalletCreditedCents += walletEntry.amountCents;

            if (entryCurrency !== lineCurrency) {
              currencyMismatchRefs.add(line.ledgerReferenceId);
              discrepancies.push({
                code: 'CURRENCY_MISMATCH',
                severity: 'CRITICAL',
                message: `Wallet entry "${walletEntry.referenceId}" currency (${entryCurrency}) differs from attribution line ${line.id} currency (${lineCurrency}).`,
                channelId: line.channelId,
                referenceId: line.ledgerReferenceId,
                periodMonth: line.periodMonth,
              });
            }

            if (walletEntry.amountCents !== line.creatorAttributableCents) {
              discrepancies.push({
                code: 'ATTRIBUTION_AMOUNT_MISMATCH',
                severity: 'CRITICAL',
                message: `Wallet entry "${walletEntry.referenceId}" amount (${walletEntry.amountCents}) does not match attribution line ${line.id} amount (${line.creatorAttributableCents}).`,
                channelId: line.channelId,
                referenceId: line.ledgerReferenceId,
                periodMonth: line.periodMonth,
                expectedCents: line.creatorAttributableCents.toString(),
                actualCents: walletEntry.amountCents.toString(),
              });
            }
            if (walletEntry.channelId !== line.channelId) {
              discrepancies.push({
                code: 'ATTRIBUTION_CHANNEL_MISMATCH',
                severity: 'CRITICAL',
                message: `Wallet entry "${walletEntry.referenceId}" channel (${walletEntry.channelId}) differs from attribution line channel (${line.channelId}).`,
                channelId: line.channelId,
                referenceId: line.ledgerReferenceId,
                periodMonth: line.periodMonth,
              });
            }
            if (walletEntry.transactionType !== 'REVENUE_CREDIT') {
              discrepancies.push({
                code: 'ATTRIBUTION_TYPE_MISMATCH',
                severity: 'CRITICAL',
                message: `Wallet entry "${walletEntry.referenceId}" transactionType is "${walletEntry.transactionType}", expected "REVENUE_CREDIT".`,
                channelId: line.channelId,
                referenceId: line.ledgerReferenceId,
                periodMonth: line.periodMonth,
              });
            }
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Pass 2: Batch Header Rollup Verification
    // -------------------------------------------------------------------------
    const filteredBatches = normTargetCurrency
      ? batches.filter((batch) => resolveCurrency(batch.currency) === normTargetCurrency)
      : batches;

    if (!channelId) {
      for (const batch of filteredBatches) {
        const batchCurrency = batch.currency ? normalizeAndValidateCurrency(batch.currency) : undefined;
        const batchLines = allAttributionLines.filter((l) => l.reconciliationId === batch.id);
        if (batchLines.length > 0) {
          if (batchCurrency) {
            for (const bl of batchLines) {
              const blCurr = resolveCurrency(bl.currency);
              if (blCurr !== batchCurrency) {
                discrepancies.push({
                  code: 'CURRENCY_MISMATCH',
                  severity: 'CRITICAL',
                  message: `Attribution line ${bl.id} currency (${blCurr}) differs from reconciliation batch ${batch.id} currency (${batchCurrency}).`,
                  channelId: bl.channelId,
                  referenceId: bl.externalReportId,
                  periodMonth: batch.monthYear,
                });
              }
            }
          }

          const batchGross = batchLines.reduce((s, l) => s + l.reportedGrossRevenueCents, 0n);
          const batchPlatform = batchLines.reduce((s, l) => s + l.platformAttributableCents, 0n);
          const batchCreator = batchLines.reduce((s, l) => s + l.creatorAttributableCents, 0n);

          if (
            batchGross !== batch.grossProviderRevenueCents ||
            batchPlatform !== batch.platformShareCents ||
            batchCreator !== batch.creatorPoolCents
          ) {
            discrepancies.push({
              code: 'RECONCILIATION_HEADER_MISMATCH',
              severity: 'CRITICAL',
              message: `Reconciliation batch ${batch.id} (${batch.monthYear}) header totals do not match sum of lines: header [gross=${batch.grossProviderRevenueCents}, platform=${batch.platformShareCents}, creator=${batch.creatorPoolCents}] vs lines [gross=${batchGross}, platform=${batchPlatform}, creator=${batchCreator}].`,
              periodMonth: batch.monthYear,
              referenceId: batch.id,
            });
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Pass 4: Reverse Audit: Wallet Credits to Attribution Lines
    // -------------------------------------------------------------------------
    const attributionLineByRef = new Map<string, ReconciliationAttributionLineRecord>();
    for (const line of allAttributionLines) {
      if (line.ledgerReferenceId) {
        attributionLineByRef.set(line.ledgerReferenceId, line);
      }
    }
    const filteredWalletEntries = normTargetCurrency
      ? allWalletEntries.filter((entry) => resolveCurrency(entry.currency) === normTargetCurrency)
      : allWalletEntries;

    for (const entry of filteredWalletEntries) {
      if (entry.transactionType === 'REVENUE_CREDIT' && entry.referenceId.startsWith('attr:')) {
        const linkedLine = attributionLineByRef.get(entry.referenceId);
        if (!linkedLine) {
          discrepancies.push({
            code: 'ORPHAN_WALLET_CREDIT',
            severity: 'CRITICAL',
            message: `Wallet transaction "${entry.referenceId}" credits ${entry.amountCents} ${resolveCurrency(entry.currency)} with attribution prefix "attr:", but no matching AdRevenueAttributionLine exists.`,
            channelId: entry.channelId,
            referenceId: entry.referenceId,
            actualCents: entry.amountCents.toString(),
          });
        } else if (!currencyMismatchRefs.has(entry.referenceId)) {
          const entryCurr = resolveCurrency(entry.currency);
          const lineCurr = resolveCurrency(linkedLine.currency);
          if (entryCurr !== lineCurr) {
            currencyMismatchRefs.add(entry.referenceId);
            discrepancies.push({
              code: 'CURRENCY_MISMATCH',
              severity: 'CRITICAL',
              message: `Wallet entry "${entry.referenceId}" currency (${entryCurr}) differs from attribution line ${linkedLine.id} currency (${lineCurr}).`,
              channelId: entry.channelId,
              referenceId: entry.referenceId,
              periodMonth: linkedLine.periodMonth,
            });
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Pass 5 & 6: Wallet Balance Integrity & Payout Reconciliation (Per Currency)
    // -------------------------------------------------------------------------
    const now = Date.now();
    const stuckPendingMs = stuckPendingHoursThreshold * 3600 * 1000;

    for (const chId of channelIds) {
      const channelEntries = (walletByChannel.get(chId) ?? []).filter(
        (entry) => !normTargetCurrency || resolveCurrency(entry.currency) === normTargetCurrency
      );
      if (channelEntries.length === 0) continue;

      const entriesByCurrency = new Map<string, LedgerEntryRecord[]>();
      for (const entry of channelEntries) {
        const curr = resolveCurrency(entry.currency);
        const list = entriesByCurrency.get(curr) ?? [];
        list.push(entry);
        entriesByCurrency.set(curr, list);
      }

      for (const [curr, currEntries] of entriesByCurrency.entries()) {
        const derived = deriveChannelBalanceFromEntries(chId, currEntries, curr);
        const bucket = getBucket(curr);

        if (!derived.integrityVerified) {
          discrepancies.push({
            code: 'BALANCE_CHAIN_VIOLATION',
            severity: 'CRITICAL',
            message: `Channel ${chId} (${curr}) wallet ledger balance chain violation: ${derived.integrityError}`,
            channelId: chId,
          });
        }

        if (derived.availableBalanceCents < 0n) {
          discrepancies.push({
            code: 'NEGATIVE_WALLET_BALANCE',
            severity: 'CRITICAL',
            message: `Channel ${chId} has negative available balance: ${derived.availableBalanceCents} ${curr}.`,
            channelId: chId,
            actualCents: derived.availableBalanceCents.toString(),
          });
        }

        bucket.totalSettledPayoutsCents += derived.totalPaidOutCents;
        bucket.totalPendingPayoutsCents += derived.pendingPayoutCents;
        bucket.totalReversedPayoutsCents += derived.totalReversedPayoutCents;
        bucket.totalOutstandingLiabilityCents += derived.availableBalanceCents;

        const reservedPayouts = new Map<string, bigint>();
        const settledPayoutIds = new Set<string>();
        const failedPayoutIds = new Set<string>();
        const reversedPayoutIds = new Set<string>();

        for (const entry of currEntries) {
          if (entry.transactionType === 'PAYOUT') {
            if (entry.referenceId.startsWith('payout:init:')) {
              const pId = entry.referenceId.slice('payout:init:'.length);
              reservedPayouts.set(pId, entry.amountCents < 0n ? -entry.amountCents : entry.amountCents);
            } else if (entry.referenceId.startsWith('payout:settled:')) {
              settledPayoutIds.add(entry.referenceId.slice('payout:settled:'.length));
            } else if (entry.referenceId.startsWith('payout:failed:')) {
              failedPayoutIds.add(entry.referenceId.slice('payout:failed:'.length));
            }
          } else if (entry.transactionType === 'ADJUSTMENT') {
            if (entry.referenceId.startsWith('payout:reversal:')) {
              reversedPayoutIds.add(entry.referenceId.slice('payout:reversal:'.length));
            }
          }
        }

        for (const [payoutId, reservedAmount] of reservedPayouts.entries()) {
          const paymentTx = paymentsByTxId.get(payoutId);

          if (!paymentTx) {
            discrepancies.push({
              code: 'UNMATCHED_PAYOUT_TRANSACTION',
              severity: 'WARNING',
              message: `Payout "${payoutId}" reserved in channel ${chId} (${curr}) ledger, but no matching PaymentTransaction record exists.`,
              channelId: chId,
              referenceId: `payout:init:${payoutId}`,
              expectedCents: reservedAmount.toString(),
            });
          } else {
            const paymentCurr = resolveCurrency(paymentTx.currency);
            if (paymentCurr !== curr) {
              discrepancies.push({
                code: 'CURRENCY_MISMATCH',
                severity: 'CRITICAL',
                message: `Payout "${payoutId}" ledger currency (${curr}) differs from payment transaction currency (${paymentCurr}).`,
                channelId: chId,
                referenceId: payoutId,
              });
            }

            if (paymentTx.amountCents !== reservedAmount) {
              discrepancies.push({
                code: 'PAYOUT_AMOUNT_MISMATCH',
                severity: 'CRITICAL',
                message: `Payout "${payoutId}" reserved amount (${reservedAmount}) differs from payment transaction amount (${paymentTx.amountCents}).`,
                channelId: chId,
                referenceId: payoutId,
                expectedCents: reservedAmount.toString(),
                actualCents: paymentTx.amountCents.toString(),
              });
            }

            if (paymentTx.status === 'PAID') {
              if (!settledPayoutIds.has(payoutId)) {
                discrepancies.push({
                  code: 'PAYOUT_STATUS_MISMATCH',
                  severity: 'CRITICAL',
                  message: `Payment transaction "${payoutId}" is PAID, but channel ledger has no settled entry "payout:settled:${payoutId}".`,
                  channelId: chId,
                  referenceId: payoutId,
                });
              }
            } else if (paymentTx.status === 'FAILED') {
              if (!failedPayoutIds.has(payoutId) || !reversedPayoutIds.has(payoutId)) {
                discrepancies.push({
                  code: 'PAYOUT_STATUS_MISMATCH',
                  severity: 'CRITICAL',
                  message: `Payment transaction "${payoutId}" is FAILED, but channel ledger is missing failed marker or reversal adjustment.`,
                  channelId: chId,
                  referenceId: payoutId,
                });
              }
            } else if (paymentTx.status === 'PENDING') {
              if (settledPayoutIds.has(payoutId)) {
                discrepancies.push({
                  code: 'PAYOUT_STATUS_MISMATCH',
                  severity: 'CRITICAL',
                  message: `Payment transaction "${payoutId}" is still PENDING, but channel ledger already contains a settled PAID entry.`,
                  channelId: chId,
                  referenceId: payoutId,
                });
              }
              const ageMs = now - paymentTx.createdAt.getTime();
              if (ageMs > stuckPendingMs) {
                discrepancies.push({
                  code: 'STUCK_PENDING_PAYOUT',
                  severity: 'WARNING',
                  message: `Payout "${payoutId}" has been in PENDING status for ${Math.round(ageMs / 3600000)} hours (threshold: ${stuckPendingHoursThreshold}h).`,
                  channelId: chId,
                  referenceId: payoutId,
                  actualCents: reservedAmount.toString(),
                });
              }
            }
          }
        }
      }
    }

    // Pass 7: Active escrow held per currency + EscrowHoldEvent integrity verification
    const escrowEventsByHold = new Map<string, ReconciliationEscrowEventAuditRecord[]>();
    for (const ev of escrowHoldEvents) {
      const list = escrowEventsByHold.get(ev.escrowHoldId) ?? [];
      list.push(ev);
      escrowEventsByHold.set(ev.escrowHoldId, list);
    }

    for (const escrow of escrowHolds) {
      const escrowCurr = resolveCurrency(escrow.currency);
      if (escrow.status === 'HELD') {
        if (!normTargetCurrency || escrowCurr === normTargetCurrency) {
          getBucket(escrowCurr).activeEscrowHeldCents += escrow.heldAmountCents;
        }
      }

      if (!normTargetCurrency || escrowCurr === normTargetCurrency) {
        const holdEvents = (escrowEventsByHold.get(escrow.id) ?? []).sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
        );
        if (eventCaps.hasEscrowHoldEvents && holdEvents.length === 0) {
          discrepancies.push({
            code: 'ESCROW_EVENT_HISTORY_MISSING',
            severity: 'CRITICAL',
            message: `Escrow hold ${escrow.id} (claim ${escrow.claimId}) lacks immutable EscrowHoldEvent audit history.`,
            referenceId: escrow.claimId,
          });
        } else if (holdEvents.length > 0) {
          const latestEvent = holdEvents[holdEvents.length - 1];
          if (latestEvent.newStatus !== escrow.status || latestEvent.currency !== escrowCurr) {
            discrepancies.push({
              code: 'ESCROW_EVENT_HISTORY_MISSING',
              severity: 'CRITICAL',
              message: `Escrow hold ${escrow.id} state (${escrow.status} ${escrowCurr}) conflicts with latest EscrowHoldEvent (${latestEvent.newStatus} ${latestEvent.currency}).`,
              referenceId: escrow.claimId,
            });
          } else if (escrow.status === 'HELD' && latestEvent.heldAfterCents !== escrow.heldAmountCents) {
            discrepancies.push({
              code: 'ESCROW_EVENT_HISTORY_MISSING',
              severity: 'CRITICAL',
              message: `Active escrow hold ${escrow.id} amount (${escrow.heldAmountCents} ${escrowCurr}) conflicts with latest EscrowHoldEvent (${latestEvent.heldAfterCents} ${latestEvent.currency}).`,
              referenceId: escrow.claimId,
              expectedCents: latestEvent.heldAfterCents.toString(),
              actualCents: escrow.heldAmountCents.toString(),
            });
          }
        }
      }
    }

    // Pass 7b: Reconciliation batch event history & PaymentWebhook / Reversal currency verification
    const reconEventsByReconId = new Map<string, ReconciliationEventAuditRecord[]>();
    for (const ev of reconciliationEvents) {
      const list = reconEventsByReconId.get(ev.reconciliationId) ?? [];
      list.push(ev);
      reconEventsByReconId.set(ev.reconciliationId, list);
    }

    const activeReconBatches = normTargetCurrency
      ? batches.filter((b) => resolveCurrency(b.currency) === normTargetCurrency)
      : batches;

    if (!channelId) {
      for (const batch of activeReconBatches) {
        const batchCurr = resolveCurrency(batch.currency);
        const batchEvents = (reconEventsByReconId.get(batch.id) ?? []).sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
        );
        if (eventCaps.hasReconciliationEvents && batchEvents.length === 0) {
          discrepancies.push({
            code: 'RECONCILIATION_EVENT_MISSING',
            severity: 'CRITICAL',
            message: `Reconciliation batch ${batch.id} (${batch.monthYear}, ${batchCurr}) lacks append-only RevenueReconciliationEvent audit records.`,
            referenceId: batch.id,
            periodMonth: batch.monthYear,
          });
        } else if (batchEvents.length > 0) {
          const latest = batchEvents[batchEvents.length - 1];
          if (
            latest.newStatus !== batch.status
            || resolveCurrency(latest.currency) !== batchCurr
            || latest.grossProviderRevenueCents !== batch.grossProviderRevenueCents
            || latest.platformShareCents !== batch.platformShareCents
            || latest.creatorPoolCents !== batch.creatorPoolCents
          ) {
            discrepancies.push({
              code: 'RECONCILIATION_EVENT_TAMPER_MISMATCH',
              severity: 'CRITICAL',
              message: `Reconciliation batch ${batch.id} header differs from its latest immutable RevenueReconciliationEvent snapshot.`,
              referenceId: batch.id,
              periodMonth: batch.monthYear,
            });
          }
        }
      }
    }

    // Payment transaction, webhook evidence & reversal currency verification
    const paymentById = new Map<string, ReconciliationPaymentTransactionRecord>();
    const paymentByTxId = new Map<string, ReconciliationPaymentTransactionRecord>();
    const paymentByProviderRef = new Map<string, ReconciliationPaymentTransactionRecord>();
    for (const pt of paymentTransactions) {
      paymentById.set(pt.id, pt);
      paymentByTxId.set(pt.transactionId, pt);
      if (pt.providerReference) {
        paymentByProviderRef.set(`${pt.provider}::${pt.providerReference}`, pt);
      }
    }

    const webhooksByTxId = new Map<string, ReconciliationWebhookAuditRecord[]>();
    const seenWebhookKeys = new Set<string>();
    for (const wh of paymentWebhookEvents) {
      const whKey = `${wh.provider}::${wh.webhookEventId}`;
      if (seenWebhookKeys.has(whKey)) {
        discrepancies.push({
          code: 'PAYMENT_WEBHOOK_CONFLICT',
          severity: 'CRITICAL',
          message: `Duplicate PaymentWebhookEvent detected for (${wh.provider}, ${wh.webhookEventId}).`,
          referenceId: wh.webhookEventId,
        });
      }
      seenWebhookKeys.add(whKey);

      if (!wh.signatureVerified) {
        discrepancies.push({
          code: 'PAYMENT_WEBHOOK_CONFLICT',
          severity: 'CRITICAL',
          message: `PaymentWebhookEvent ${wh.webhookEventId} (${wh.provider}) recorded without verified webhook signature.`,
          referenceId: wh.webhookEventId,
        });
      }

      const linkedPt =
        (wh.paymentTransactionId ? paymentById.get(wh.paymentTransactionId) : undefined)
        ?? (wh.providerReference ? paymentByProviderRef.get(`${wh.provider}::${wh.providerReference}`) : undefined);
      if (linkedPt) {
        const list = webhooksByTxId.get(linkedPt.transactionId) ?? [];
        list.push(wh);
        webhooksByTxId.set(linkedPt.transactionId, list);
      }
    }

    for (const pt of paymentTransactions) {
      const ptCurr = resolveCurrency(pt.currency);
      if (normTargetCurrency && ptCurr !== normTargetCurrency) continue;

      if (pt.kind === 'REFUND' && pt.parentTransactionId) {
        const parent = paymentByTxId.get(pt.parentTransactionId);
        if (!parent) {
          discrepancies.push({
            code: 'REVERSAL_CURRENCY_MISMATCH',
            severity: 'CRITICAL',
            message: `Refund transaction "${pt.transactionId}" references missing parent transaction "${pt.parentTransactionId}".`,
            referenceId: pt.transactionId,
          });
        } else if (resolveCurrency(parent.currency) !== ptCurr) {
          discrepancies.push({
            code: 'REVERSAL_CURRENCY_MISMATCH',
            severity: 'CRITICAL',
            message: `Refund transaction "${pt.transactionId}" currency (${ptCurr}) does not match parent transaction "${parent.transactionId}" currency (${resolveCurrency(parent.currency)}).`,
            referenceId: pt.transactionId,
          });
        }
      }

      if (
        (pt.status === 'PAID' || pt.status === 'REVERSED' || pt.status === 'REFUNDED')
        && pt.kind !== 'REFUND'
      ) {
        const linkedWebhooks = webhooksByTxId.get(pt.transactionId) ?? [];
        const hasVerifiedEvidence = linkedWebhooks.some((w) => w.signatureVerified) || Boolean(pt.providerReference);
        if (!hasVerifiedEvidence) {
          discrepancies.push({
            code: 'PAYMENT_EVIDENCE_MISSING',
            severity: 'WARNING',
            message: `Settled/terminal ${pt.kind} transaction "${pt.transactionId}" (${pt.status}) has neither providerReference nor verified PaymentWebhookEvent.`,
            channelId: pt.channelId ?? undefined,
            referenceId: pt.transactionId,
          });
        }
      }
    }

    // Reversal / clawback ledger currency check
    for (const entry of allWalletEntries) {
      const entryCurr = resolveCurrency(entry.currency);
      if (normTargetCurrency && entryCurr !== normTargetCurrency) continue;

      if (entry.transactionType === 'ADJUSTMENT' && entry.referenceId.startsWith('payout:reversal:')) {
        const pId = entry.referenceId.slice('payout:reversal:'.length);
        const origInit = walletByRef.get(`payout:init:${pId}`);
        if (origInit && resolveCurrency(origInit.currency) !== entryCurr) {
          discrepancies.push({
            code: 'REVERSAL_CURRENCY_MISMATCH',
            severity: 'CRITICAL',
            message: `Payout reversal "${entry.referenceId}" currency (${entryCurr}) differs from original payout currency (${resolveCurrency(origInit.currency)}).`,
            channelId: entry.channelId,
            referenceId: entry.referenceId,
          });
        }
      } else if (entry.transactionType === 'ADJUSTMENT' && entry.referenceId.startsWith('refund:')) {
        const txId = entry.referenceId.slice('refund:'.length);
        const origPt = paymentByTxId.get(txId);
        if (origPt && resolveCurrency(origPt.currency) !== entryCurr) {
          discrepancies.push({
            code: 'REVERSAL_CURRENCY_MISMATCH',
            severity: 'CRITICAL',
            message: `Payment refund ledger adjustment "${entry.referenceId}" currency (${entryCurr}) differs from original payment currency (${resolveCurrency(origPt.currency)}).`,
            channelId: entry.channelId,
            referenceId: entry.referenceId,
          });
        }
      }
    }

    // Creator earnings designated currency & treasury conversion isolation audit on attribution lines
    const settlementById = new Map<string, ProviderSettlementMetadata>();
    for (const s of allProviderSettlements) {
      settlementById.set(s.settlementId, s);
    }

    for (const line of attributionLines) {
      const lineCurr = resolveCurrency(line.currency);
      const designated = channelEarningsCurrencies.get(line.channelId);
      if (designated && designated !== lineCurr) {
        discrepancies.push({
          code: 'CREATOR_CURRENCY_MISMATCH',
          severity: 'CRITICAL',
          message: `Attribution line ${line.id} credits/records ${lineCurr} for channel ${line.channelId}, whose designated creator earnings currency is ${designated}.`,
          channelId: line.channelId,
          referenceId: line.externalReportId,
          periodMonth: line.periodMonth,
        });
      }

      if (line.providerSettlementId && settlementById.has(line.providerSettlementId)) {
        const stl = settlementById.get(line.providerSettlementId)!;
        const stlOrigCurr = resolveCurrency(stl.originalSettlementCurrency);
        const stlActualCurr = resolveCurrency(stl.actualReceivedCurrency || stlOrigCurr);
        if (
          stlOrigCurr === 'USD'
          && stlActualCurr === 'RWF'
          && lineCurr === 'RWF'
        ) {
          discrepancies.push({
            code: 'TREASURY_TO_CREATOR_CURRENCY_SUBSTITUTION',
            severity: 'CRITICAL',
            message: `Attribution line ${line.id} substituted treasury FX conversion currency (RWF) for original USD settlement ${stl.settlementId} on creator earnings.`,
            channelId: line.channelId,
            referenceId: line.externalReportId,
            periodMonth: line.periodMonth,
          });
        }
      }
    }

    // -------------------------------------------------------------------------
    // Pass 8: Persistent Provider Settlement Reconciliation & FX Evidence Audit
    // -------------------------------------------------------------------------
    interface SettlementCurrencyAccumulator {
      settlementCount: number;
      reportedNetByOriginalCurrency: bigint;
      actualReceivedByActualCurrency: bigint;
      pendingEvidenceCount: number;
      partialReceiptCount: number;
      outstandingShortfallUnits: bigint;
    }

    const settlementBuckets = new Map<string, SettlementCurrencyAccumulator>();
    const getSettlementBucket = (curr: string): SettlementCurrencyAccumulator => {
      const code = resolveCurrency(curr);
      let sb = settlementBuckets.get(code);
      if (!sb) {
        sb = {
          settlementCount: 0,
          reportedNetByOriginalCurrency: 0n,
          actualReceivedByActualCurrency: 0n,
          pendingEvidenceCount: 0,
          partialReceiptCount: 0,
          outstandingShortfallUnits: 0n,
        };
        settlementBuckets.set(code, sb);
      }
      return sb;
    };

    const relevantSettlements = allProviderSettlements.filter((settlement) => {
      if (providerSettlementId && settlement.settlementId !== providerSettlementId) {
        return false;
      }
      if (!normTargetCurrency) return true;
      const origCurr = resolveCurrency(settlement.originalSettlementCurrency);
      const actualCurr = resolveCurrency(settlement.actualReceivedCurrency || origCurr);
      return origCurr === normTargetCurrency || actualCurr === normTargetCurrency;
    });

    if (!channelId) {
      for (const settlement of relevantSettlements) {
        const origCurr = resolveCurrency(settlement.originalSettlementCurrency);
        const actualCurr = resolveCurrency(settlement.actualReceivedCurrency || origCurr);
        const origBucket = getSettlementBucket(origCurr);

        origBucket.settlementCount += 1;
        origBucket.reportedNetByOriginalCurrency += settlement.netSettlementAmountUnits;

        if (settlement.conversionStatus === 'PENDING_EVIDENCE') {
          origBucket.pendingEvidenceCount += 1;
        }
        if (settlement.settlementStatus === 'PARTIAL_RECEIVED') {
          origBucket.partialReceiptCount += 1;
        }
        if ((settlement.discrepancyAmountUnits ?? 0n) > 0n) {
          origBucket.outstandingShortfallUnits += settlement.discrepancyAmountUnits!;
        }

        if (settlement.actualReceivedAmountUnits !== undefined && settlement.actualReceivedAmountUnits > 0n) {
          getSettlementBucket(actualCurr).actualReceivedByActualCurrency += settlement.actualReceivedAmountUnits;
        }

        const expectedNet =
          settlement.reportedGrossRevenueUnits
          - settlement.providerFeeUnits
          - settlement.invalidTrafficDeductionUnits
          - (settlement.otherDeductionUnits ?? 0n);

        if (expectedNet !== settlement.netSettlementAmountUnits) {
          discrepancies.push({
            code: 'SETTLEMENT_NET_MISMATCH',
            severity: 'CRITICAL',
            message: `Provider settlement ${settlement.settlementId} net amount (${settlement.netSettlementAmountUnits} ${origCurr}) does not equal gross - fees - IVT - other deductions (${expectedNet} ${origCurr}).`,
            referenceId: settlement.providerSettlementRef,
            periodMonth: settlement.periodMonth,
            expectedCents: expectedNet.toString(),
            actualCents: settlement.netSettlementAmountUnits.toString(),
            metadata: { settlementId: settlement.settlementId, currency: origCurr },
          });
        }

        const isPartial = settlement.settlementStatus === 'PARTIAL_RECEIVED';
        const isDisputed = settlement.settlementStatus === 'DISPUTED';
        const hasReceiptState =
          isPartial
          || settlement.settlementStatus === 'FUNDS_RECEIVED'
          || settlement.settlementStatus === 'CONVERTED'
          || settlement.settlementStatus === 'ALLOCATION_READY'
          || settlement.settlementStatus === 'ALLOCATED';

        if (isPartial || (settlement.discrepancyAmountUnits ?? 0n) > 0n) {
          discrepancies.push({
            code: 'SETTLEMENT_PARTIAL_RECEIPT_DISCREPANCY',
            severity: 'CRITICAL',
            message: `Provider settlement ${settlement.settlementId} (${settlement.provider}) has unresolved receipt shortfall of ${(settlement.discrepancyAmountUnits ?? 0n).toString()} ${origCurr}.`,
            referenceId: settlement.providerSettlementRef,
            periodMonth: settlement.periodMonth,
            expectedCents: settlement.netSettlementAmountUnits.toString(),
            actualCents: (settlement.actualReceivedAmountUnits ?? 0n).toString(),
            metadata: {
              settlementId: settlement.settlementId,
              originalCurrency: origCurr,
              actualCurrency: actualCurr,
              discrepancyNotes: settlement.discrepancyNotes ?? null,
            },
          });
        }

        if (hasReceiptState) {
          const isCrossCurrency = actualCurr !== origCurr;
          if (isCrossCurrency || settlement.conversionStatus === 'PENDING_EVIDENCE') {
            if (!settlement.actualConversion || settlement.conversionStatus !== 'VERIFIED') {
              discrepancies.push({
                code: 'SETTLEMENT_MISSING_CONVERSION_EVIDENCE',
                severity: 'CRITICAL',
                message: `Provider settlement ${settlement.settlementId} received ${actualCurr} against ${origCurr} net settlement without verified bank/intermediary conversion evidence.`,
                referenceId: settlement.providerSettlementRef,
                periodMonth: settlement.periodMonth,
                metadata: {
                  settlementId: settlement.settlementId,
                  originalCurrency: origCurr,
                  actualCurrency: actualCurr,
                  conversionStatus: settlement.conversionStatus ?? 'PENDING_EVIDENCE',
                },
              });
            } else {
              const conv = settlement.actualConversion;
              if (
                resolveCurrency(conv.sourceCurrency) !== origCurr
                || resolveCurrency(conv.destinationCurrency) !== actualCurr
                || (settlement.actualReceivedAmountUnits !== undefined
                    && settlement.settlementStatus !== 'PARTIAL_RECEIVED'
                    && conv.destinationAmountUnits !== settlement.actualReceivedAmountUnits)
              ) {
                discrepancies.push({
                  code: 'SETTLEMENT_MISSING_CONVERSION_EVIDENCE',
                  severity: 'CRITICAL',
                  message: `Provider settlement ${settlement.settlementId} FX conversion record currencies or destination amount do not match actual bank receipt.`,
                  referenceId: settlement.providerSettlementRef,
                  periodMonth: settlement.periodMonth,
                  metadata: {
                    settlementId: settlement.settlementId,
                    conversionId: conv.conversionId,
                  },
                });
              }
            }
          } else if (
            !isPartial
            && settlement.actualReceivedAmountUnits !== undefined
            && settlement.actualReceivedAmountUnits !== settlement.netSettlementAmountUnits
          ) {
            discrepancies.push({
              code: 'SETTLEMENT_RECEIPT_VARIANCE',
              severity: 'CRITICAL',
              message: `Same-currency settlement ${settlement.settlementId} received ${settlement.actualReceivedAmountUnits} ${actualCurr}, expected ${settlement.netSettlementAmountUnits} ${origCurr}.`,
              referenceId: settlement.providerSettlementRef,
              periodMonth: settlement.periodMonth,
              expectedCents: settlement.netSettlementAmountUnits.toString(),
              actualCents: settlement.actualReceivedAmountUnits.toString(),
            });
          }
        }

        const linkedLines = allAttributionLines.filter(
          (l) => l.providerSettlementId === settlement.settlementId
        );
        if (linkedLines.length > 0) {
          const isVerifiedForAllocation =
            (settlement.settlementStatus === 'FUNDS_RECEIVED'
              || settlement.settlementStatus === 'CONVERTED'
              || settlement.settlementStatus === 'ALLOCATION_READY'
              || settlement.settlementStatus === 'ALLOCATED')
            && settlement.conversionStatus !== 'PENDING_EVIDENCE'
            && !isDisputed;

          if (!isVerifiedForAllocation) {
            discrepancies.push({
              code: 'SETTLEMENT_UNVERIFIED_ALLOCATION',
              severity: 'CRITICAL',
              message: `Attribution lines (${linkedLines.length}) reference settlement ${settlement.settlementId} whose funds are not fully verified/settled (status=${settlement.settlementStatus}, conversion=${settlement.conversionStatus}).`,
              referenceId: settlement.providerSettlementRef,
              periodMonth: settlement.periodMonth,
              metadata: { settlementId: settlement.settlementId },
            });
          }

          const allocatedNetByCurrency = new Map<string, bigint>();
          for (const ll of linkedLines) {
            const c = resolveCurrency(ll.currency);
            allocatedNetByCurrency.set(c, (allocatedNetByCurrency.get(c) ?? 0n) + ll.verifiedNetRevenueCents);
          }

          for (const [allocCurr, allocNet] of allocatedNetByCurrency.entries()) {
            let capForAllocCurrency: bigint | null = null;
            if (allocCurr === origCurr) {
              capForAllocCurrency = settlement.netSettlementAmountUnits;
            } else if (allocCurr === actualCurr && !(origCurr === 'USD' && actualCurr === 'RWF')) {
              capForAllocCurrency =
                settlement.actualReceivedAmountUnits ?? settlement.netSettlementAmountUnits;
            }

            if (capForAllocCurrency === null || allocNet > capForAllocCurrency) {
              discrepancies.push({
                code: 'SETTLEMENT_OVER_ALLOCATION',
                severity: 'CRITICAL',
                message: `Attribution lines allocated ${allocNet} ${allocCurr} against settlement ${settlement.settlementId}, exceeding verified settled ceiling (${(capForAllocCurrency ?? settlement.netSettlementAmountUnits).toString()} ${capForAllocCurrency === null ? origCurr : allocCurr}).`,
                referenceId: settlement.providerSettlementRef,
                periodMonth: settlement.periodMonth,
                expectedCents: (capForAllocCurrency ?? settlement.netSettlementAmountUnits).toString(),
                actualCents: allocNet.toString(),
              });
            }
          }
        }
      }
    }

    const settlementsByCurrency: Record<string, CurrencySettlementReconciliationSummary> = {};
    for (const [curr, sb] of settlementBuckets.entries()) {
      settlementsByCurrency[curr] = {
        currency: curr,
        settlementCount: sb.settlementCount,
        reportedNetByOriginalCurrency: sb.reportedNetByOriginalCurrency.toString(),
        actualReceivedByActualCurrency: sb.actualReceivedByActualCurrency.toString(),
        pendingEvidenceCount: sb.pendingEvidenceCount,
        partialReceiptCount: sb.partialReceiptCount,
        outstandingShortfallUnits: sb.outstandingShortfallUnits.toString(),
      };
    }

    const summaryByCurrency: Record<string, CurrencyReconciliationSummary> = {};
    for (const [curr, b] of buckets.entries()) {
      summaryByCurrency[curr] = serializeBucket(curr, b);
    }

    const primaryCurrency =
      normTargetCurrency ||
      (buckets.size === 1 ? Array.from(buckets.keys())[0] : LEDGER_CURRENCY);
    const primarySummary = serializeBucket(primaryCurrency, getBucket(primaryCurrency));
    if (!buckets.has(primaryCurrency)) {
      // Ensure requested or default currency is omitted from summaryByCurrency unless observed, or only keep observed buckets
    }

    const filteredPaymentTransactions = normTargetCurrency
      ? paymentTransactions.filter((pt) => resolveCurrency(pt.currency) === normTargetCurrency)
      : paymentTransactions;

    const criticalDiscrepancies = discrepancies.filter((d) => d.severity === 'CRITICAL');
    const warningDiscrepancies = discrepancies.filter((d) => d.severity === 'WARNING');

    const isBalanced = criticalDiscrepancies.length === 0;

    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));
    const total = discrepancies.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const skip = (page - 1) * limit;
    const paginatedDiscrepancies = discrepancies.slice(skip, skip + limit);

    return {
      periodMonth: periodMonth ?? 'ALL_PERIODS',
      generatedAt: new Date(),
      isBalanced,
      summary: primarySummary,
      summaryByCurrency,
      settlementsByCurrency,
      metrics: {
        reconciliationBatchCount: filteredBatches.length,
        attributionLineCount: attributionLines.length,
        walletTransactionCount: filteredWalletEntries.length,
        paymentTransactionCount: filteredPaymentTransactions.length,
        providerSettlementCount: relevantSettlements.length,
        channelCount: channelIds.length,
        discrepancyCount: discrepancies.length,
        criticalDiscrepancyCount: criticalDiscrepancies.length,
        warningDiscrepancyCount: warningDiscrepancies.length,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      discrepancies: paginatedDiscrepancies,
    };
  }
}
