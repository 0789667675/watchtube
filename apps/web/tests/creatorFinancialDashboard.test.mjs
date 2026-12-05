import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

async function withVite(run) {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    await run(vite);
  } finally {
    await vite.close();
  }
}

function buildSampleData() {
  const overview = {
    channel: { id: 'ch-1', name: 'Sample Creator', handle: 'samplecreator', isMonetized: true },
    designatedWalletCurrency: 'USD',
    hasExplicitCurrencyPreference: true,
    defaultCreatorCurrency: 'USD',
    legacyCurrency: 'RWF',
    availableCurrencies: ['USD', 'RWF'],
    noCrossCurrencyAggregation: true,
    currencyPolicyNotice: 'Each currency maintains an isolated balance and statement ledger.',
    migrationStatus: {
      multiCurrencySchema: true,
      channelWalletPreference: true,
      reconciliationEventLog: true,
      escrowEventLog: true,
    },
    balancesByCurrency: {
      USD: {
        currency: 'USD',
        currentBalanceCents: '10500',
        availableBalanceCents: '10500',
        restrictedEscrowCents: '2000',
        pendingPayoutReservedCents: '0',
        ledgerPositionCents: '12500',
        pendingEarningsCents: null,
        pendingEarningsSupported: false,
        pendingEarningsStatus: 'UNAVAILABLE',
        pendingEarningsNote: 'Pending unverified earnings are unavailable. Only verified settled revenue enters your wallet ledger.',
        pendingPayoutCents: '0',
        heldEscrowCents: '2000',
        withdrawnTotalCents: '4000',
        totalEarnedCents: '14500',
        totalPaidOutCents: '4000',
        totalReversedPayoutCents: '0',
        transactionCount: 5,
        integrityVerified: true,
      },
      RWF: {
        currency: 'RWF',
        currentBalanceCents: '5000',
        availableBalanceCents: '5000',
        restrictedEscrowCents: '0',
        pendingPayoutReservedCents: '0',
        ledgerPositionCents: '5000',
        pendingEarningsCents: null,
        pendingEarningsSupported: false,
        pendingEarningsStatus: 'UNAVAILABLE',
        pendingEarningsNote: 'Pending unverified earnings are unavailable. Only verified settled revenue enters your wallet ledger.',
        pendingPayoutCents: '0',
        heldEscrowCents: '0',
        withdrawnTotalCents: '0',
        totalEarnedCents: '5000',
        totalPaidOutCents: '0',
        totalReversedPayoutCents: '0',
        transactionCount: 1,
        integrityVerified: true,
      },
    },
    activitySummaryByCurrency: {
      USD: { currency: 'USD', transactionCount: 5, creditsCount: 2, payoutsCount: 1, holdsCount: 1, adjustmentsCount: 1, activeEscrowHoldCount: 1, lastActivityAt: '2026-02-20T10:00:00.000Z' },
      RWF: { currency: 'RWF', transactionCount: 1, creditsCount: 1, payoutsCount: 0, holdsCount: 0, adjustmentsCount: 0, activeEscrowHoldCount: 0, lastActivityAt: '2026-02-21T10:00:00.000Z' },
    },
  };

  const statement = {
    channel: { id: 'ch-1', name: 'Sample Creator', handle: 'samplecreator' },
    currency: 'USD',
    period: { mode: 'MONTH', label: '2026-02', from: '2026-02-01', to: '2026-02-28' },
    filtersApplied: { transactionType: null, category: null, status: null, search: null },
    reconciled: false,
    openingBalanceDeterminable: true,
    closingBalanceDeterminable: true,
    discrepancyCount: 1,
    summary: {
      currency: 'USD',
      openingBalanceCents: '10000',
      creditsCents: '5000',
      payoutDebitsCents: '4000',
      payoutReversalsCents: '0',
      escrowHeldCents: '2000',
      escrowReleasedCents: '2000',
      escrowForfeitedCents: '0',
      reversalsAndClawbacksCents: '-500',
      otherAdjustmentsCents: '0',
      debitsTotalCents: '4500',
      creditsTotalCents: '7000',
      netChangeCents: '500',
      closingBalanceCents: '10500',
      closingRestrictedEscrowCents: '2000',
      closingPendingPayoutReservedCents: '0',
      closingTotalLedgerPositionCents: '12500',
      periodTransactionCount: 4,
      filteredTransactionCount: 1,
    },
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    items: [
      {
        id: 'tx-usd-1',
        transactionType: 'REVENUE_CREDIT',
        category: 'EARNINGS_CREDITED',
        categoryLabel: 'Earnings Credited',
        amountCents: '5000',
        balanceAfterCents: '15000',
        balanceBeforeCents: '10000',
        currency: 'USD',
        status: 'AVAILABLE',
        referenceId: 'adrev:GOOGLE_ADSENSE:2026-02:rep-1',
        source: 'Verified Advertising Revenue Attribution',
        explanation: 'Settled creator earnings credited from verified provider advertising reports.',
        createdAt: '2026-02-05T10:00:00.000Z',
      },
    ],
  };

  const earnings = {
    channel: { id: 'ch-1', name: 'Sample Creator', handle: 'samplecreator' },
    period: { mode: 'ALL_TIME', label: 'All Recorded History', from: null, to: null },
    requestedCurrency: 'USD',
    policyStatus: 'DERIVED_FROM_RECORDED_SNAPSHOTS',
    availabilityNote: 'All listed calculations reflect persisted attribution snapshots.',
    summaryByCurrency: {
      USD: {
        currency: 'USD',
        reportedGrossRevenueCents: '10000',
        providerFeeCents: '500',
        invalidTrafficDeductionCents: '200',
        verifiedNetRevenueCents: '9300',
        creatorAttributableCents: '5000',
        escrowWithheldCents: '0',
        platformAttributableCents: '4300',
        creditedLineCount: 1,
        escrowedLineCount: 0,
        rejectedLineCount: 0,
      },
    },
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    items: [
      {
        id: 'attr-1',
        provider: 'GOOGLE_ADSENSE',
        periodMonth: '2026-02',
        externalReportId: 'rep-1',
        videoId: 'vid-1',
        videoTitle: 'Documenting Kigali',
        isShort: false,
        currency: 'USD',
        reportedGrossRevenueCents: '10000',
        providerFeeCents: '500',
        invalidTrafficDeductionCents: '200',
        verifiedNetRevenueCents: '9300',
        appliedCreatorShareBps: 5376,
        appliedShortsRateBps: null,
        standardCreatorShareCents: '5000',
        creatorAttributableCents: '5000',
        platformAttributableCents: '4300',
        escrowWithheldCents: '0',
        ledgerReferenceId: 'adrev:GOOGLE_ADSENSE:2026-02:rep-1',
        status: 'VERIFIED_CREDITED',
        rejectionReason: null,
        createdAt: '2026-02-05T10:00:00.000Z',
        formulaSummary: '$100.00 gross - $5.00 provider adjustments - $2.00 traffic deductions = $93.00 eligible revenue',
      },
    ],
  };

  const escrows = {
    channel: { id: 'ch-1', name: 'Sample Creator', handle: 'samplecreator' },
    canCreatorModifyOrResolve: false,
    governanceNotice: 'Creators may inspect hold records and event history but cannot release or alter escrow holds directly.',
    summaryByCurrency: {
      USD: {
        currency: 'USD',
        activeCount: 1,
        releasedCount: 0,
        forfeitedCount: 0,
        activeHeldCents: '2000',
        releasedTotalCents: '0',
        forfeitedTotalCents: '0',
      },
    },
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    items: [
      {
        id: 'esc-1',
        videoId: 'vid-1',
        videoTitle: 'Disputed Upload',
        claimId: 'clm-1',
        heldAmountCents: '2000',
        currency: 'USD',
        status: 'HELD',
        availabilityState: 'RESTRICTED',
        availabilityExplanation: 'Funds are restricted under an active copyright escrow hold.',
        createdAt: '2026-02-10T10:00:00.000Z',
        resolvedAt: null,
        events: [
          {
            id: 'ev-1',
            eventType: 'HOLD_CREATED',
            previousStatus: null,
            newStatus: 'HELD',
            amountDeltaCents: '2000',
            heldAfterCents: '2000',
            currency: 'USD',
            reason: 'Dispute hold initiated',
            createdAt: '2026-02-10T10:00:00.000Z',
          },
        ],
      },
    ],
  };

  const readiness = {
    channel: { id: 'ch-1', name: 'Sample Creator', handle: 'samplecreator', isMonetized: true },
    selectedCurrency: 'USD',
    designatedWalletCurrency: 'USD',
    readiness: {
      currency: 'USD',
      availabilityMessage: 'Withdrawals are not available yet. Payment method setup will become available when supported payment services are enabled.',
      canRequestWithdrawal: false,
      availableBalanceCents: '10500',
      pendingPayoutCents: '0',
      heldEscrowCents: '2000',
      activeEscrowCount: 1,
      currencySupportedByCurrentRails: false,
      ledgerIntegrityVerified: true,
      blockers: ['Minimum withdrawal threshold, schedule, fee, and tax rules are not yet configured.'],
    },
    readinessByCurrency: {},
    accountChecks: {
      wtppApproved: true,
      wtppApplicationStatus: 'APPROVED',
      wtppReviewedAt: '2026-01-01T00:00:00.000Z',
      userStanding: 'GOOD_STANDING',
      activeBlockingStrikesCount: 0,
      paymentMethodSetupStatus: 'NOT_COLLECTED_UPFRONT_RAIL_UNCONFIGURED',
      paymentMethodSetupNote: 'No saved mobile money payout profile is stored upfront.',
    },
    policies: {
      minimumThresholdConfigured: false,
      minimumThresholdCents: null,
      attributionPolicyConfigured: false,
      payoutScheduleConfigured: false,
      withdrawalFeeRuleConfigured: false,
      taxWithholdingRuleConfigured: false,
      automaticCurrencyConversionEnabled: false,
      futureUsdToRwfConverterStatus: 'NOT_IMPLEMENTED_FUTURE_FEATURE',
      policyNotice: 'Unconfigured withdrawal rules are never invented or assumed.',
    },
    providers: [
      {
        provider: 'MTN_MOMO',
        displayName: 'MTN Mobile Money',
        configured: false,
        mode: 'UNCONFIGURED',
        readinessStatus: 'BLOCKED',
        blockers: ['Verified MTN Mobile Money API transport and credentials are not configured.'],
      },
    ],
    paymentHistory: [
      {
        transactionId: 'pay-tx-1',
        kind: 'PAYOUT',
        provider: 'MTN_MOMO',
        amountCents: '4000',
        currency: 'USD',
        maskedPhone: '25078***123',
        providerReference: 'REF-MOMO-1',
        status: 'PAID',
        reconciliationRequired: false,
        failureReason: null,
        createdAt: '2026-02-20T10:00:00.000Z',
        finalizedAt: '2026-02-21T10:00:00.000Z',
      },
    ],
    paymentSummaryByStatus: { pendingOrProcessing: 0, paid: 1, failed: 0, reversedOrRefunded: 0 },
  };

  const transactionDetail = {
    transaction: {
      ...statement.items[0],
      channelId: 'ch-1',
      balanceImpactCents: '5000',
    },
    relatedEntries: [],
    attributionExplanation: {
      attributionId: 'attr-1',
      provider: 'GOOGLE_ADSENSE',
      periodMonth: '2026-02',
      externalReportId: 'rep-1',
      video: { id: 'vid-1', title: 'Documenting Kigali' },
      isShort: false,
      reconciliationId: 'recon-1',
      reportedGrossRevenueCents: '10000',
      providerFeeCents: '500',
      invalidTrafficDeductionCents: '200',
      verifiedNetRevenueCents: '9300',
      appliedCreatorShareBps: 5376,
      appliedShortsRateBps: null,
      standardCreatorShareCents: '5000',
      creatorAttributableCents: '5000',
      platformAttributableCents: '4300',
      escrowWithheldCents: '0',
      originalCurrency: 'USD',
      originalGrossRevenue: '10000',
      originalNetRevenue: '9300',
      status: 'VERIFIED_CREDITED',
    },
    escrowDetail: null,
    payoutDetail: null,
    calculationNote: 'Calculation derived from persisted provider settlement attribution snapshot.',
  };

  return { overview, statement, earnings, escrows, readiness, transactionDetail };
}

test('CreatorStudioWallet preserves underlying financial views without creator-facing section navigation', async () => {
  const data = buildSampleData();

  await withVite(async (vite) => {
    const { CreatorStudioWallet } = await vite.ssrLoadModule('/src/components/studio/CreatorStudioWallet.tsx');

    // 1. Overview section renders isolated USD balances and honest Unavailable pending earnings (never fake $0.00)
    const overviewHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'overview',
        initialData: { overview: data.overview, statement: data.statement },
      })),
    );
    assert.match(overviewHtml, /Creator Wallet &amp; Balances/);
    assert.match(overviewHtml, /\$105\.00/);
    assert.match(overviewHtml, /\$145\.00/);
    assert.match(overviewHtml, /\$40\.00/);
    assert.match(overviewHtml, /Withdrawn Totals/);
    assert.match(overviewHtml, /Pending Earnings/);
    assert.match(overviewHtml, /Unavailable/);
    assert.doesNotMatch(overviewHtml, /ledger position|schema|migration/i);

    const noFinancialRecordsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'overview',
        initialData: {
          overview: {
            ...data.overview,
            availableCurrencies: ['USD'],
            balancesByCurrency: {},
            activitySummaryByCurrency: {},
          },
          statement: { ...data.statement, items: [] },
        },
      })),
    );
    assert.match(noFinancialRecordsHtml, /Balance information is not available for this currency/);
    assert.doesNotMatch(noFinancialRecordsHtml, /\$0\.00|\$0\.0[0-9]/);

    // 2. Wallets section renders currency-separated balances without exposing rollout diagnostics
    const legacyOverview = {
      ...data.overview,
      schemaLimitations: ['Database multi-currency migration is pending; legacy WalletTransaction rows default to RWF.'],
    };
    const walletsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'wallets',
        initialData: { overview: legacyOverview },
      })),
    );
    assert.match(walletsHtml, /Currency balances/);
    assert.match(walletsHtml, /5,000 RWF/);
    assert.match(walletsHtml, /\$105\.00/);
    assert.match(walletsHtml, /RWF/);
    assert.doesNotMatch(walletsHtml, /schema|migration|database table|rollout capability/i);

    // 3. Unreconciled Statement blocks authoritative CSV export and offers explicit raw transaction history CSV; Reconciled enables Export CSV
    const statementsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'statements',
        initialData: { overview: data.overview, statement: data.statement },
      })),
    );
    assert.match(statementsHtml, /Financial statements/);
    assert.match(statementsHtml, /Statement review needed/);
    assert.match(statementsHtml, /Your financial records are preserved/);
    assert.doesNotMatch(statementsHtml, /UNCREDITED_ATTRIBUTION_LINE|reconciliation ref|schema limitations/i);
    assert.match(statementsHtml, /\$100\.00/);
    assert.match(statementsHtml, /\$105\.00/);
    assert.match(statementsHtml, /Statement export unavailable/);
    assert.match(statementsHtml, /Export transaction history CSV/);
    assert.match(statementsHtml, /Closing Restricted Escrow/);
    assert.match(statementsHtml, /Print Statement/);

    const reconciledStatementHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'statements',
        initialData: {
          overview: data.overview,
          statement: { ...data.statement, reconciled: true, discrepancies: [] },
        },
      })),
    );
    assert.match(reconciledStatementHtml, /Statement verified/);
    assert.match(reconciledStatementHtml, /Export CSV/);

    // 4. Transaction Detail Drawer renders accessible dialog and attribution breakdown
    const txDetailHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'transactions',
        initialData: {
          overview: data.overview,
          statement: data.statement,
          transactionDetail: data.transactionDetail,
        },
      })),
    );
    assert.match(txDetailHtml, /role="dialog"/);
    assert.match(txDetailHtml, /Transaction Activity Detail/);
    assert.match(txDetailHtml, /53\.76%/);
    assert.match(txDetailHtml, /Documenting Kigali/);

    // 5. Earnings Breakdown section shows snapshot calculation formula
    const earningsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'earnings',
        initialData: { overview: data.overview, earnings: data.earnings },
      })),
    );
    assert.match(earningsHtml, /Verified earnings — USD/);
    assert.match(earningsHtml, /\$100\.00 gross - \$5\.00 provider adjustments/);
    assert.match(earningsHtml, /\$93\.00/);

    // 6. Escrow section shows hold restriction badge, timeline events, and creator-readonly governance notice
    const escrowHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'escrow',
        initialData: { overview: data.overview, escrows: data.escrows },
      })),
    );
    assert.match(escrowHtml, /Escrow Holds &amp; Dispute Transparency/);
    assert.match(escrowHtml, /Disputed Upload/);
    assert.match(escrowHtml, /HOLD_CREATED/);
    assert.match(escrowHtml, /cannot release or alter escrow holds/i);

    // 7. Withdrawals section surfaces distinct readiness dimensions & unconfigured policy blockers accurately
    const readinessHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet, {
        initialSection: 'withdrawals',
        initialData: { overview: data.overview, readiness: data.readiness },
      })),
    );
    assert.match(readinessHtml, /Withdrawals are not available yet/);
    assert.match(readinessHtml, /Payment method setup will become available when supported payment services are enabled/);
    assert.match(readinessHtml, /Not available yet/);
    assert.match(readinessHtml, /MTN Mobile Money/);
    assert.doesNotMatch(readinessHtml, /credentials|callback signature|provider.*not configured|UNAVAILABLE_PROVIDER/i);
    assert.match(readinessHtml, /25078\*\*\*123/);
  });
});

test('Phase 6D Studio UI exports CSV via authoritative endpoint and preserves CreatorStudio privacy contracts', async () => {
  const walletSrc = await readFile(new URL('../src/components/studio/CreatorStudioWallet.tsx', import.meta.url), 'utf8');
  const stmtSrc = await readFile(new URL('../src/components/studio/CreatorStatementsPanel.tsx', import.meta.url), 'utf8');
  const escrowSrc = await readFile(new URL('../src/components/studio/CreatorEscrowPanel.tsx', import.meta.url), 'utf8');

  // Statement panel integrates authentic CSV blob endpoint and window.print()
  assert.match(stmtSrc, /\/api\/v1\/wallet\/statements\/export/);
  assert.match(stmtSrc, /responseType:\s*'blob'/);
  assert.match(stmtSrc, /window\.print/);

  // Escrow UI never exposes any creator release/resolve mutation endpoints
  assert.doesNotMatch(escrowSrc, /resolve-escrow/i);
  assert.doesNotMatch(escrowSrc, /POST|PATCH|DELETE/);

  // Responsive navigation & mobile/desktop tailwind styling preserved
  assert.match(walletSrc, /overflow-x-auto/);
  assert.match(walletSrc, /dark:bg-surface-dark/);
  assert.doesNotMatch(walletSrc, /SECTION_TABS|aria-label="Creator financial sections"|>Wallets<|>Transactions<|>Statements<|>Earnings breakdown<|>Escrow<|>Withdrawals</);
});
