/**
 * Runtime PostgreSQL schema capability inspector for Phase 6C / 6C.2 multi-currency rollout.
 *
 * Why this exists:
 * `packages/database/prisma/schema.prisma` declares the target Phase 6C.2 models and
 * columns (`ProviderSettlement`, `ActualCurrencyConversion`, `ProviderSettlementEvent`,
 * and explicit `currency` / linkage columns on financial ledger tables). Because the
 * accompanying SQL migration (`proposed_multi_currency_migration.sql`) is staged and
 * unapplied until Founder approval, Prisma queries running against an unmigrated DB
 * must use explicit legacy field projections rather than selecting uncreated columns
 * (`P2022`) or querying uncreated tables (`P2021`).
 */

export interface FinancialSchemaCapabilities {
  readonly hasWalletCurrency: boolean;
  readonly hasChannelEarningsCurrency: boolean;
  readonly hasReconciliationCurrency: boolean;
  readonly hasReconciliationSettlementLink: boolean;
  readonly hasReconciliationRevision: boolean;
  readonly hasAttributionCurrency: boolean;
  readonly hasAttributionSettlementLink: boolean;
  readonly hasEscrowCurrency: boolean;
  readonly hasProviderSettlementTable: boolean;
  readonly hasProviderSettlementEventTable: boolean;
  readonly hasActualCurrencyConversionTable: boolean;
  readonly hasRevenueReconciliationEventTable: boolean;
  readonly hasEscrowHoldEventTable: boolean;
  readonly hasChannelWalletPreferenceTable: boolean;
}

export const LEGACY_WALLET_TX_SELECT = {
  id: true,
  channelId: true,
  transactionType: true,
  amountCents: true,
  balanceAfterCents: true,
  referenceId: true,
  createdAt: true,
  status: true,
} as const;

export const LEGACY_RECONCILIATION_SELECT = {
  id: true,
  monthYear: true,
  grossProviderRevenueCents: true,
  platformShareCents: true,
  creatorPoolCents: true,
  status: true,
  finalizedAt: true,
  createdAt: true,
} as const;

export const LEGACY_ATTRIBUTION_LINE_SELECT = {
  id: true,
  reconciliationId: true,
  provider: true,
  periodMonth: true,
  externalReportId: true,
  videoId: true,
  channelId: true,
  sessionId: true,
  isShort: true,
  reportedGrossRevenueCents: true,
  providerFeeCents: true,
  invalidTrafficDeductionCents: true,
  verifiedNetRevenueCents: true,
  appliedCreatorShareBps: true,
  appliedShortsRateBps: true,
  standardCreatorShareCents: true,
  creatorAttributableCents: true,
  platformAttributableCents: true,
  escrowWithheldCents: true,
  ledgerReferenceId: true,
  status: true,
  rejectionReason: true,
  createdAt: true,
} as const;

export const LEGACY_ESCROW_HOLD_SELECT = {
  id: true,
  videoId: true,
  claimId: true,
  heldAmountCents: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
} as const;

const LEGACY_ONLY_CAPABILITIES: FinancialSchemaCapabilities = {
  hasWalletCurrency: false,
  hasChannelEarningsCurrency: false,
  hasReconciliationCurrency: false,
  hasReconciliationSettlementLink: false,
  hasReconciliationRevision: false,
  hasAttributionCurrency: false,
  hasAttributionSettlementLink: false,
  hasEscrowCurrency: false,
  hasProviderSettlementTable: false,
  hasProviderSettlementEventTable: false,
  hasActualCurrencyConversionTable: false,
  hasRevenueReconciliationEventTable: false,
  hasEscrowHoldEventTable: false,
  hasChannelWalletPreferenceTable: false,
};

const capabilityCache = new WeakMap<object, FinancialSchemaCapabilities>();

function detectMockCapabilities(client: any): FinancialSchemaCapabilities {
  if (client?._mockCapabilities) {
    return {
      ...LEGACY_ONLY_CAPABILITIES,
      ...client._mockCapabilities,
    };
  }
  return {
    hasWalletCurrency: Boolean(client?.walletTransaction?.fields?.currency),
    hasChannelEarningsCurrency: Boolean(client?.channelWalletPreference || client?.channel?.fields?.earningsCurrency),
    hasReconciliationCurrency: Boolean(client?.revenueReconciliation?.fields?.currency),
    hasReconciliationSettlementLink: Boolean(client?.revenueReconciliation?.fields?.providerSettlementId),
    hasReconciliationRevision: Boolean(client?.revenueReconciliation?.fields?.revisionNumber),
    hasAttributionCurrency: Boolean(client?.adRevenueAttributionLine?.fields?.currency),
    hasAttributionSettlementLink: Boolean(client?.adRevenueAttributionLine?.fields?.providerSettlementId),
    hasEscrowCurrency: Boolean(client?.escrowHold?.fields?.currency),
    hasProviderSettlementTable: Boolean(client?.providerSettlement),
    hasProviderSettlementEventTable: Boolean(client?.providerSettlementEvent),
    hasActualCurrencyConversionTable: Boolean(client?.actualCurrencyConversion),
    hasRevenueReconciliationEventTable: Boolean(client?.revenueReconciliationEvent),
    hasEscrowHoldEventTable: Boolean(client?.escrowHoldEvent),
    hasChannelWalletPreferenceTable: Boolean(client?.channelWalletPreference),
  };
}

export function resetFinancialSchemaCapabilitiesCache(client?: object): void {
  if (client && typeof client === 'object') {
    capabilityCache.delete(client);
  }
}

/**
 * Inspects actual PostgreSQL schema capabilities once per client instance when `$queryRaw`
 * is backed by PostgreSQL; safely inspects mock client properties otherwise.
 */
export async function getFinancialSchemaCapabilities(client: any): Promise<FinancialSchemaCapabilities> {
  if (!client || typeof client !== 'object') {
    return LEGACY_ONLY_CAPABILITIES;
  }

  const cached = capabilityCache.get(client);
  if (cached) {
    return cached;
  }

  if (typeof client.$queryRaw !== 'function') {
    return detectMockCapabilities(client);
  }

  try {
    const rows = await client.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name IN (
          'ChannelWalletPreference',
          'WalletTransaction',
          'RevenueReconciliation',
          'RevenueReconciliationEvent',
          'AdRevenueAttributionLine',
          'EscrowHold',
          'EscrowHoldEvent',
          'ProviderSettlement',
          'ProviderSettlementEvent',
          'ActualCurrencyConversion'
        )
    `;

    if (!Array.isArray(rows)) {
      return detectMockCapabilities(client);
    }

    const byTable = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = byTable.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      byTable.set(row.table_name, set);
    }

    const caps: FinancialSchemaCapabilities = {
      hasWalletCurrency: byTable.get('WalletTransaction')?.has('currency') ?? false,
      hasChannelEarningsCurrency: byTable.has('ChannelWalletPreference'),
      hasReconciliationCurrency: byTable.get('RevenueReconciliation')?.has('currency') ?? false,
      hasReconciliationSettlementLink: byTable.get('RevenueReconciliation')?.has('providerSettlementId') ?? false,
      hasReconciliationRevision: byTable.get('RevenueReconciliation')?.has('revisionNumber') ?? false,
      hasAttributionCurrency: byTable.get('AdRevenueAttributionLine')?.has('currency') ?? false,
      hasAttributionSettlementLink: byTable.get('AdRevenueAttributionLine')?.has('providerSettlementId') ?? false,
      hasEscrowCurrency: byTable.get('EscrowHold')?.has('currency') ?? false,
      hasProviderSettlementTable: byTable.has('ProviderSettlement'),
      hasProviderSettlementEventTable: byTable.has('ProviderSettlementEvent'),
      hasActualCurrencyConversionTable: byTable.has('ActualCurrencyConversion'),
      hasRevenueReconciliationEventTable: byTable.has('RevenueReconciliationEvent'),
      hasEscrowHoldEventTable: byTable.has('EscrowHoldEvent'),
      hasChannelWalletPreferenceTable: byTable.has('ChannelWalletPreference'),
    };

    capabilityCache.set(client, caps);
    return caps;
  } catch {
    return detectMockCapabilities(client);
  }
}
