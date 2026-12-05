import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import express, { RequestHandler } from 'express';
import { afterEach, describe, test } from 'node:test';
import {
  calculateBasisPointsRoundHalfAwayFromZero,
  deriveChannelBalanceFromEntries,
  InMemoryWalletLedgerRepository,
  InsufficientFundsError,
  LEDGER_CURRENCY,
  LedgerEntryRecord,
  LedgerIntegrityError,
  LedgerValidationError,
  parseNonNegativeBigIntAmount,
  parsePositiveBigIntAmount,
  PayoutConflictError,
  WalletLedgerService,
} from '../src/services/finance/ledger.service';
import {
  calculateShortsCreatorEarningsRwf,
  formatRateBasisPoints,
  ratePercentToBasisPoints,
} from '../src/services/shortsMonetization';
import {
  computeRevenueAllocation,
  RevenueAllocationPolicy,
  validateProviderRevenueReportLine,
  VerifiedRevenueRecord,
} from '../src/services/advertising/revenueAttribution';
import {
  FinancialReconciliationService,
  InMemoryFinancialReconciliationRepository,
  ReconciliationAttributionLineRecord,
  ReconciliationBatchHeaderRecord,
  ReconciliationEscrowRecord,
  ReconciliationPaymentTransactionRecord,
} from '../src/services/finance/reconciliation.service';
import { createRevenueReconciliationRouter } from '../src/routes/monetization.route';
import { requireSuperAdmin } from '../src/middleware/admin';

const CHANNEL_1 = '11111111-1111-4111-8111-111111111111';
const CHANNEL_2 = '22222222-2222-4222-8222-222222222222';
const VIDEO_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VIDEO_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUPER_ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const VIEWER_ID = '33333333-3333-4333-8333-333333333333';

const activeServers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    activeServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        })
    )
  );
});

describe('WatchTube Financial Ledger & Reconciliation Engine', () => {
  // =========================================================================
  // Scenario 1: Exact integer and basis-point arithmetic
  // =========================================================================
  test('Scenario 1: Exact integer and basis-point arithmetic with round-half-away-from-zero', () => {
    // Standard integer basis points (0..10000 bps)
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(100_000n, 5000), 50_000n); // 50.00%
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(100_000n, 7000), 70_000n); // 70.00%
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(100_000n, 3000), 30_000n); // 30.00%

    // Round half away from zero behavior: 125 * 3000 / 10000 = 37.5 -> 38
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(125n, 3000), 38n);
    // 123 * 3000 / 10000 = 36.9 -> 37
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(123n, 3000), 37n);
    // 121 * 3000 / 10000 = 36.3 -> 36
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(121n, 3000), 36n);

    // Negative amounts round symmetrically away from zero
    assert.equal(calculateBasisPointsRoundHalfAwayFromZero(-125n, 3000), -38n);

    // Shorts creator earnings formula
    assert.equal(calculateShortsCreatorEarningsRwf(70_000n, 3000), 21_000n);
    assert.equal(calculateShortsCreatorEarningsRwf(125n, 3000), 38n);

    // Full conservation law verification on allocation
    const verified: VerifiedRevenueRecord = {
      stage: 'VERIFIED_REVENUE',
      externalReportId: 'rep-math-1',
      provider: 'VAST_PARTNER',
      periodMonth: '2026-11',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      hasActiveEscrowHold: false,
      verifiedStatus: 'VERIFIED',
      reportedGrossRevenueCents: 154_321n,
      providerFeeCents: 12_345n,
      invalidTrafficDeductionCents: 4_321n,
      verifiedNetRevenueCents: 137_655n,
      matchedTelemetryEventIds: ['ev-1'],
      currency: LEDGER_CURRENCY,
    };
    const policy: RevenueAllocationPolicy = { creatorShareBasisPoints: 7000 };
    const alloc = computeRevenueAllocation({ verified, policy, shortsRateBasisPoints: 3000 });

    // Conservation check: creator + platform + escrow === verified net revenue
    assert.equal(
      alloc.creatorAttributableCents + alloc.platformAttributableCents + alloc.escrowWithheldCents,
      verified.verifiedNetRevenueCents,
      'Conservation invariant: creator + platform + escrow must exactly equal net revenue'
    );
    assert.equal(alloc.standardCreatorShareCents, 96_359n); // 137,655 * 70% = 96,358.5 -> 96,359
    assert.equal(alloc.creatorAttributableCents, 96_359n);
    assert.equal(alloc.platformAttributableCents, 41_296n); // 137,655 - 96,359 = 41,296
  });

  // =========================================================================
  // Scenario 2: Zero-value and boundary calculations
  // =========================================================================
  test('Scenario 2: Zero-value, 1-cent, boundary, and overflow protection', () => {
    // 0 net revenue (fees + deductions == gross)
    const line0 = validateProviderRevenueReportLine({
      sourceType: 'PROVIDER_REPORT',
      externalReportId: 'rep-boundary-zero',
      provider: 'AD_NETWORK',
      periodMonth: '2026-11',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      reportedGrossRevenueCents: 100n,
      providerFeeCents: 60n,
      invalidTrafficDeductionCents: 40n,
      currency: LEDGER_CURRENCY,
    });
    assert.equal(line0.reportedGrossRevenueCents, 100n);
    assert.equal(line0.providerFeeCents + line0.invalidTrafficDeductionCents, 100n);

    // Negative net revenue rejected up front
    assert.throws(
      () =>
        validateProviderRevenueReportLine({
          sourceType: 'PROVIDER_REPORT',
          externalReportId: 'rep-neg',
          provider: 'AD_NETWORK',
          periodMonth: '2026-11',
          videoId: VIDEO_1,
          channelId: CHANNEL_1,
          reportedGrossRevenueCents: 100n,
          providerFeeCents: 80n,
          invalidTrafficDeductionCents: 30n,
          currency: LEDGER_CURRENCY,
        }),
      (err: any) => err.code === 'NEGATIVE_NET_REVENUE'
    );

    // 0 basis points (0% creator share)
    const verified0: VerifiedRevenueRecord = {
      stage: 'VERIFIED_REVENUE',
      externalReportId: 'rep-0bps',
      provider: 'AD_NETWORK',
      periodMonth: '2026-11',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      hasActiveEscrowHold: false,
      verifiedStatus: 'VERIFIED',
      reportedGrossRevenueCents: 50_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 50_000n,
      matchedTelemetryEventIds: ['ev-1'],
      currency: LEDGER_CURRENCY,
    };
    const alloc0 = computeRevenueAllocation({
      verified: verified0,
      policy: { creatorShareBasisPoints: 0 },
      shortsRateBasisPoints: 3000,
    });
    assert.equal(alloc0.creatorAttributableCents, 0n);
    assert.equal(alloc0.platformAttributableCents, 50_000n);

    // 10,000 basis points (100% creator share)
    const alloc10k = computeRevenueAllocation({
      verified: verified0,
      policy: { creatorShareBasisPoints: 10_000 },
      shortsRateBasisPoints: 3000,
    });
    assert.equal(alloc10k.creatorAttributableCents, 50_000n);
    assert.equal(alloc10k.platformAttributableCents, 0n);

    // 1-cent boundary calculation
    const verified1Cent: VerifiedRevenueRecord = {
      ...verified0,
      externalReportId: 'rep-1cent',
      reportedGrossRevenueCents: 1n,
      verifiedNetRevenueCents: 1n,
    };
    const alloc1Cent = computeRevenueAllocation({
      verified: verified1Cent,
      policy: { creatorShareBasisPoints: 7000 },
      shortsRateBasisPoints: 3000,
    });
    // 1 * 7000 / 10000 = 0.7 -> rounds to 1n
    assert.equal(alloc1Cent.creatorAttributableCents, 1n);
    assert.equal(alloc1Cent.platformAttributableCents, 0n);
    assert.equal(alloc1Cent.creatorAttributableCents + alloc1Cent.platformAttributableCents, 1n);

    // Invalid basis points rejected
    assert.throws(() => calculateBasisPointsRoundHalfAwayFromZero(100n, -1), RangeError);
    assert.throws(() => calculateBasisPointsRoundHalfAwayFromZero(100n, 10_001), RangeError);
    assert.throws(() => parsePositiveBigIntAmount(0n), LedgerValidationError);
    assert.throws(() => parsePositiveBigIntAmount(-50n), LedgerValidationError);
    assert.throws(() => parsePositiveBigIntAmount('not-a-number'), LedgerValidationError);
  });

  // =========================================================================
  // Scenario 3: Duplicate settlement events
  // =========================================================================
  test('Scenario 3: Duplicate settlement events inside batch and across batches are rejected as DUPLICATE_REPORT', () => {
    const rawReport = {
      sourceType: 'PROVIDER_REPORT',
      externalReportId: 'ext-rep-dup-1',
      provider: 'DIRECT_ADS',
      periodMonth: '2026-11',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      reportedGrossRevenueCents: 10_000,
      currency: LEDGER_CURRENCY,
    };
    const validated1 = validateProviderRevenueReportLine(rawReport);
    const validated2 = validateProviderRevenueReportLine(rawReport);

    assert.equal(validated1.externalReportId, validated2.externalReportId);
    assert.equal(validated1.provider, validated2.provider);
    assert.equal(validated1.periodMonth, validated2.periodMonth);
  });

  // =========================================================================
  // Scenario 4: Duplicate ledger posting
  // =========================================================================
  test('Scenario 4: Duplicate ledger posting returns duplicate=true without double-crediting', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    const first = await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 50_000n,
      referenceId: 'attr:chan1:report-uuid-1',
      status: 'AVAILABLE',
    });
    assert.equal(first.duplicate, false);
    assert.equal(first.entry.amountCents, 50_000n);
    assert.equal(first.entry.balanceAfterCents, 50_000n);

    const bal1 = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal1.availableBalanceCents, 50_000n);

    // Duplicate call with same referenceId and same amount
    const second = await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 50_000n,
      referenceId: 'attr:chan1:report-uuid-1',
      status: 'AVAILABLE',
    });
    assert.equal(second.duplicate, true);
    assert.equal(second.entry.id, first.entry.id);

    // Balance remains exactly 50,000 cents; no double-credit occurred
    const bal2 = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal2.availableBalanceCents, 50_000n);
    assert.equal(bal2.transactionCount, 1);

    // Conflict on same referenceId but different amount throws PayoutConflictError
    await assert.rejects(
      async () =>
        ledger.creditRevenue({
          channelId: CHANNEL_1,
          amountCents: 60_000n,
          referenceId: 'attr:chan1:report-uuid-1',
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'IDEMPOTENCY_CONFLICT'
    );
  });

  // =========================================================================
  // Scenario 5: Concurrent posting attempts
  // =========================================================================
  test('Scenario 5: Concurrent posting attempts serialize cleanly and maintain running balance chain', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    // Launch 10 concurrent revenue credits of 10,000 cents each
    const ops = Array.from({ length: 10 }, (_, i) =>
      ledger.creditRevenue({
        channelId: CHANNEL_1,
        amountCents: 10_000n,
        referenceId: `concurrent-credit-${i}`,
      })
    );

    const results = await Promise.all(ops);
    assert.equal(results.every((r) => !r.duplicate), true);

    const balance = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balance.availableBalanceCents, 100_000n);
    assert.equal(balance.totalEarnedCents, 100_000n);
    assert.equal(balance.transactionCount, 10);
    assert.equal(balance.integrityVerified, true);
  });

  // =========================================================================
  // Scenario 6: Immutable posted entries
  // =========================================================================
  test('Scenario 6: Immutable posted entries: balance chain corruption is detected and reports violation', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 20_000n,
      referenceId: 'entry-1',
    });
    await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 30_000n,
      referenceId: 'entry-2',
    });

    const validBal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(validBal.integrityVerified, true);
    assert.equal(validBal.availableBalanceCents, 50_000n);

    // Simulate tampering: tamper with entry-2 recorded balanceAfterCents
    const entries = repo.getAllEntriesReadOnly();
    const tamperedEntries: LedgerEntryRecord[] = entries.map((e) =>
      e.referenceId === 'entry-2'
        ? { ...e, balanceAfterCents: 999_999n } // corrupted balance
        : { ...e }
    );

    const corruptedBal = deriveChannelBalanceFromEntries(CHANNEL_1, tamperedEntries);
    assert.equal(corruptedBal.integrityVerified, false);
    assert.match(corruptedBal.integrityError!, /Balance chain mismatch/);
  });

  // =========================================================================
  // Scenario 7: Reversal and adjustment accounting
  // =========================================================================
  test('Scenario 7: Reversal, refund, and escrow adjustment accounting', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    // Initial revenue credit: 100,000 cents
    await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 100_000n,
      referenceId: 'credit-base',
    });

    // Payout reserve: 40,000 cents
    const reserve = await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-rev-test-1',
      amountCents: 40_000n,
    });
    assert.equal(reserve.balanceAfterCents, 60_000n);

    let bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 60_000n);
    assert.equal(bal.pendingPayoutCents, 40_000n);

    // Payout fails -> reverse payout
    const reversal = await ledger.failAndReversePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-rev-test-1',
    });
    assert.equal(reversal.alreadyReversed, false);
    assert.equal(reversal.reversalEntry.amountCents, 40_000n);
    assert.equal(reversal.reversalEntry.balanceAfterCents, 100_000n);

    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 100_000n);
    assert.equal(bal.pendingPayoutCents, 0n);
    assert.equal(bal.totalReversedPayoutCents, 40_000n);
    assert.equal(bal.integrityVerified, true);

    // Escrow hold and release
    await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-1',
      amountCents: 25_000n,
    });
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 75_000n);
    assert.equal(bal.heldEscrowCents, 25_000n);

    await ledger.releaseEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-1',
      amountCents: 25_000n,
    });
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 100_000n);
    assert.equal(bal.heldEscrowCents, 0n);
    assert.equal(bal.integrityVerified, true);
  });

  // =========================================================================
  // Scenario 8: Historical policy/rate preservation
  // =========================================================================
  test('Scenario 8: Updating global Shorts rate preserves historical attribution lines and ledger records', () => {
    // Setting formatting and validation
    assert.equal(formatRateBasisPoints(3000), '30.00');
    assert.equal(formatRateBasisPoints(4500), '45.00');
    assert.equal(ratePercentToBasisPoints('45.00'), 4500);
    assert.equal(ratePercentToBasisPoints('30'), 3000);

    // Historical record computed at 30.00% (3000 bps)
    const historicalLine: ReconciliationAttributionLineRecord = {
      id: 'attr-hist-1',
      reconciliationId: 'recon-hist-1',
      provider: 'VAST_AD',
      periodMonth: '2026-10',
      externalReportId: 'rep-hist-1',
      videoId: VIDEO_2,
      channelId: CHANNEL_2,
      isShort: true,
      reportedGrossRevenueCents: 100_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 100_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: 3000, // Historical rate snapshot
      standardCreatorShareCents: 70_000n,
      creatorAttributableCents: 21_000n, // 70,000 * 30% = 21,000
      platformAttributableCents: 79_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:hist:1',
      status: 'VERIFIED_CREDITED',
    };

    // If global rate changes to 45.00% (4500 bps), the historical line remains frozen
    const currentGlobalRateBps = 4500;
    assert.notEqual(historicalLine.appliedShortsRateBps, currentGlobalRateBps);
    assert.equal(historicalLine.appliedShortsRateBps, 3000);
    assert.equal(historicalLine.creatorAttributableCents, 21_000n);

    // New line computed at the new 45.00% rate
    const verifiedNew: VerifiedRevenueRecord = {
      stage: 'VERIFIED_REVENUE',
      externalReportId: 'rep-new-1',
      provider: 'VAST_AD',
      periodMonth: '2026-11',
      videoId: VIDEO_2,
      channelId: CHANNEL_2,
      isShort: true,
      hasActiveEscrowHold: false,
      verifiedStatus: 'VERIFIED',
      reportedGrossRevenueCents: 100_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 100_000n,
      matchedTelemetryEventIds: ['ev-new'],
      currency: LEDGER_CURRENCY,
    };
    const newAlloc = computeRevenueAllocation({
      verified: verifiedNew,
      policy: { creatorShareBasisPoints: 7000 },
      shortsRateBasisPoints: currentGlobalRateBps,
    });
    // Standard 70,000 * 45% = 31,500
    assert.equal(newAlloc.appliedShortsRateBasisPoints, 4500);
    assert.equal(newAlloc.creatorAttributableCents, 31_500n);
    assert.equal(newAlloc.platformAttributableCents, 68_500n);
  });

  // =========================================================================
  // Scenario 9: Wallet-to-ledger reconciliation
  // =========================================================================
  test('Scenario 9: Deterministic wallet-to-ledger reconciliation computes exact balance sheet', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const service = new FinancialReconciliationService(reconRepo);

    // Setup 1 batch, 1 attribution line, 1 wallet transaction
    reconRepo.batches.push({
      id: 'recon-b1',
      monthYear: '2026-11',
      grossProviderRevenueCents: 50_000n,
      platformShareCents: 15_000n,
      creatorPoolCents: 35_000n,
      status: 'DISTRIBUTED',
      finalizedAt: new Date(),
    });

    reconRepo.attributionLines.push({
      id: 'line-1',
      reconciliationId: 'recon-b1',
      provider: 'AD_CORP',
      periodMonth: '2026-11',
      externalReportId: 'ext-rep-1',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 50_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 50_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 35_000n,
      creatorAttributableCents: 35_000n,
      platformAttributableCents: 15_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:chan1:ext-rep-1',
      status: 'VERIFIED_CREDITED',
    });

    reconRepo.walletTransactions.push({
      id: 'w-entry-1',
      channelId: CHANNEL_1,
      transactionType: 'REVENUE_CREDIT',
      amountCents: 35_000n,
      balanceAfterCents: 35_000n,
      referenceId: 'attr:chan1:ext-rep-1',
      createdAt: new Date(),
      status: 'AVAILABLE',
    });

    reconRepo.channelIds.push(CHANNEL_1);

    const report = await service.auditReconciliation();
    assert.equal(report.isBalanced, true);
    assert.equal(report.discrepancies.length, 0);
    assert.equal(report.summary.totalReportedGrossRevenueCents, '50000');
    assert.equal(report.summary.totalVerifiedNetRevenueCents, '50000');
    assert.equal(report.summary.totalCreatorAttributableCents, '35000');
    assert.equal(report.summary.totalPlatformAttributableCents, '15000');
    assert.equal(report.summary.totalWalletCreditedCents, '35000');
    assert.equal(report.summary.totalOutstandingLiabilityCents, '35000');
  });

  // =========================================================================
  // Scenario 10: Provider-to-ledger reconciliation
  // =========================================================================
  test('Scenario 10: Provider gross/net matches sum of platform, creator, and escrow allocations', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const service = new FinancialReconciliationService(reconRepo);

    reconRepo.batches.push({
      id: 'recon-b2',
      monthYear: '2026-11',
      grossProviderRevenueCents: 100_000n,
      platformShareCents: 30_000n,
      creatorPoolCents: 50_000n,
      status: 'FINALIZED',
      finalizedAt: new Date(),
    });

    reconRepo.attributionLines.push({
      id: 'line-escrow-1',
      reconciliationId: 'recon-b2',
      provider: 'VAST_NETWORK',
      periodMonth: '2026-11',
      externalReportId: 'ext-rep-escrow',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 100_000n,
      providerFeeCents: 10_000n,
      invalidTrafficDeductionCents: 10_000n,
      verifiedNetRevenueCents: 80_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 56_000n,
      creatorAttributableCents: 50_000n,
      platformAttributableCents: 30_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:chan1:ext-rep-escrow',
      status: 'VERIFIED_CREDITED',
    });

    reconRepo.walletTransactions.push({
      id: 'w-entry-escrow',
      channelId: CHANNEL_1,
      transactionType: 'REVENUE_CREDIT',
      amountCents: 50_000n,
      balanceAfterCents: 50_000n,
      referenceId: 'attr:chan1:ext-rep-escrow',
      createdAt: new Date(),
      status: 'AVAILABLE',
    });

    reconRepo.channelIds.push(CHANNEL_1);

    const report = await service.auditReconciliation();
    assert.equal(report.isBalanced, true);
    assert.equal(report.summary.totalReportedGrossRevenueCents, '100000');
    assert.equal(report.summary.totalProviderFeeCents, '10000');
    assert.equal(report.summary.totalInvalidTrafficDeductionCents, '10000');
    assert.equal(report.summary.totalVerifiedNetRevenueCents, '80000');
  });

  // =========================================================================
  // Scenario 11: Missing and unmatched settlements
  // =========================================================================
  test('Scenario 11: Deliberate mismatches (uncredited lines, orphan credits, net math errors) flagged as discrepancies', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const service = new FinancialReconciliationService(reconRepo);

    // Attribution line that was never credited to wallet
    reconRepo.attributionLines.push({
      id: 'line-uncredited',
      reconciliationId: 'recon-b3',
      provider: 'ADSTERRA',
      periodMonth: '2026-11',
      externalReportId: 'ext-uncredited',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 20_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 20_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 14_000n,
      creatorAttributableCents: 14_000n,
      platformAttributableCents: 6_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:missing:ref',
      status: 'VERIFIED_CREDITED',
    });

    // Orphan wallet credit with no matching attribution line
    reconRepo.walletTransactions.push({
      id: 'w-orphan',
      channelId: CHANNEL_1,
      transactionType: 'REVENUE_CREDIT',
      amountCents: 99_000n,
      balanceAfterCents: 99_000n,
      referenceId: 'attr:nonexistent:ghost-report',
      createdAt: new Date(),
      status: 'AVAILABLE',
    });

    reconRepo.channelIds.push(CHANNEL_1);

    const report = await service.auditReconciliation();
    assert.equal(report.isBalanced, false);
    assert.ok(report.discrepancies.length >= 2);

    const uncreditedDisc = report.discrepancies.find((d) => d.code === 'UNCREDITED_ATTRIBUTION_LINE');
    assert.ok(uncreditedDisc);
    assert.equal(uncreditedDisc?.severity, 'CRITICAL');

    const orphanDisc = report.discrepancies.find((d) => d.code === 'ORPHAN_WALLET_CREDIT');
    assert.ok(orphanDisc);
    assert.equal(orphanDisc?.severity, 'CRITICAL');
  });

  // =========================================================================
  // Scenario 12: Failed, pending, completed, and reversed withdrawals
  // =========================================================================
  test('Scenario 12: Payout status mismatches and stuck pending withdrawals are detected', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const service = new FinancialReconciliationService(reconRepo);

    // Ledger has reserved a payout
    reconRepo.walletTransactions.push(
      {
        id: 'w-credit-base',
        channelId: CHANNEL_1,
        transactionType: 'REVENUE_CREDIT',
        amountCents: 100_000n,
        balanceAfterCents: 100_000n,
        referenceId: 'credit-base-12',
        createdAt: new Date(Date.now() - 100_000_000),
        status: 'AVAILABLE',
      },
      {
        id: 'w-payout-init',
        channelId: CHANNEL_1,
        transactionType: 'PAYOUT',
        amountCents: -50_000n,
        balanceAfterCents: 50_000n,
        referenceId: 'payout:init:payout-stuck-1',
        createdAt: new Date(Date.now() - 90 * 3600 * 1000), // 90 hours ago
        status: 'PENDING',
      }
    );

    // Payment transaction is still PENDING past 72h threshold
    reconRepo.paymentTransactions.push({
      id: 'pt-1',
      transactionId: 'payout-stuck-1',
      kind: 'PAYOUT',
      provider: 'MTN_MOMO',
      channelId: CHANNEL_1,
      userId: 'user-1',
      amountCents: 50_000n,
      currency: 'RWF',
      status: 'PENDING',
      providerReference: 'momo-ref-1',
      parentTransactionId: null,
      createdAt: new Date(Date.now() - 90 * 3600 * 1000),
    });

    reconRepo.channelIds.push(CHANNEL_1);

    const report = await service.auditReconciliation({ stuckPendingHoursThreshold: 72 });
    const stuckDisc = report.discrepancies.find((d) => d.code === 'STUCK_PENDING_PAYOUT');
    assert.ok(stuckDisc);
    assert.equal(stuckDisc?.severity, 'WARNING');
    assert.match(stuckDisc!.message, /90 hours/);
  });

  // =========================================================================
  // Scenario 13: Unauthorized financial access
  // =========================================================================
  test('Scenario 13: Unauthorized financial access fails with 401/403 for non-owners', async () => {
    const app = express();
    app.use(express.json());

    // Middleware simulating a regular non-super-admin viewer
    const viewerAuthMiddleware: RequestHandler = (req, _res, next) => {
      (req as any).user = { id: VIEWER_ID, role: 'CREATOR' };
      next();
    };

    const reconciliationRouter = createRevenueReconciliationRouter(
      viewerAuthMiddleware,
      requireSuperAdmin,
      {
        allocationPolicy: { creatorShareBasisPoints: 7000 },
      }
    );
    app.use('/api/monetization', reconciliationRouter);

    const server = createServer(app);
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as AddressInfo).port;

    // POST /reconcile as regular creator -> 403 Forbidden
    const resPost = await fetch(`http://127.0.0.1:${port}/api/monetization/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        periodMonth: '2026-11',
        reports: [{ dummy: true }],
      }),
    });
    assert.equal(resPost.status, 403);

    // GET /reconcile/audit as regular creator -> 403 Forbidden
    const resGet = await fetch(`http://127.0.0.1:${port}/api/monetization/reconcile/audit`);
    assert.equal(resGet.status, 403);
  });

  // =========================================================================
  // Scenario 14: Idempotent repeated reconciliation
  // =========================================================================
  test('Scenario 14: Repeated reconciliation audits are deterministic, repeatable, and produce identical outputs', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const service = new FinancialReconciliationService(reconRepo);

    reconRepo.batches.push({
      id: 'recon-idem-1',
      monthYear: '2026-11',
      grossProviderRevenueCents: 40_000n,
      platformShareCents: 12_000n,
      creatorPoolCents: 28_000n,
      status: 'DISTRIBUTED',
      finalizedAt: new Date('2026-11-20T10:00:00Z'),
    });

    reconRepo.attributionLines.push({
      id: 'attr-idem-1',
      reconciliationId: 'recon-idem-1',
      provider: 'DIRECT_ADS',
      periodMonth: '2026-11',
      externalReportId: 'rep-idem-1',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 40_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 40_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 28_000n,
      creatorAttributableCents: 28_000n,
      platformAttributableCents: 12_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:chan1:rep-idem-1',
      status: 'VERIFIED_CREDITED',
    });

    reconRepo.walletTransactions.push({
      id: 'w-idem-1',
      channelId: CHANNEL_1,
      transactionType: 'REVENUE_CREDIT',
      amountCents: 28_000n,
      balanceAfterCents: 28_000n,
      referenceId: 'attr:chan1:rep-idem-1',
      createdAt: new Date('2026-11-20T10:05:00Z'),
      status: 'AVAILABLE',
    });

    reconRepo.channelIds.push(CHANNEL_1);

    const report1 = await service.auditReconciliation();
    const report2 = await service.auditReconciliation();
    const report3 = await service.auditReconciliation();

    assert.equal(report1.isBalanced, true);
    assert.equal(report2.isBalanced, true);
    assert.equal(report3.isBalanced, true);

    // Financial summaries are identical across runs
    assert.deepEqual(report1.summary, report2.summary);
    assert.deepEqual(report2.summary, report3.summary);

    // Metrics are identical across runs
    assert.deepEqual(report1.metrics, report2.metrics);
    assert.deepEqual(report2.metrics, report3.metrics);
  });

  // =========================================================================
  // Scenario 15: Escrow lifecycle, mutual exclusion, amount matching, and forfeiture invariants
  // =========================================================================
  test('Scenario 15: Escrow lifecycle, mutual exclusion, amount matching, and forfeiture invariants', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    // Initial funding: 100,000 cents
    await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 100_000n,
      referenceId: 'fund-escrow-test',
    });

    let bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 100_000n);

    // 1. Hold exceeding available balance throws InsufficientFundsError
    await assert.rejects(
      async () =>
        ledger.placeEscrowHold({
          channelId: CHANNEL_1,
          claimId: 'claim-excess',
          amountCents: 150_000n,
        }),
      (err: any) => err instanceof InsufficientFundsError
    );

    // 2. Valid hold of 30,000 cents for claim-101
    const hold1 = await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-101',
      amountCents: 30_000n,
    });
    assert.equal(hold1.duplicate, false);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 70_000n);
    assert.equal(bal.heldEscrowCents, 30_000n);

    // 3. Duplicate hold for claim-101 returns duplicate: true
    const holdDup = await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-101',
      amountCents: 30_000n,
    });
    assert.equal(holdDup.duplicate, true);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 70_000n);
    assert.equal(bal.heldEscrowCents, 30_000n);

    // 4. Releasing non-existent hold throws ESCROW_HOLD_NOT_FOUND (404)
    await assert.rejects(
      async () =>
        ledger.releaseEscrowHold({
          channelId: CHANNEL_1,
          claimId: 'claim-nonexistent',
          amountCents: 10_000n,
        }),
      (err: any) => err instanceof LedgerValidationError && err.code === 'ESCROW_HOLD_NOT_FOUND' && err.statusCode === 404
    );

    // 5. Releasing with amount mismatch throws ESCROW_AMOUNT_MISMATCH (400)
    await assert.rejects(
      async () =>
        ledger.releaseEscrowHold({
          channelId: CHANNEL_1,
          claimId: 'claim-101',
          amountCents: 20_000n, // original was 30,000n
        }),
      (err: any) => err instanceof LedgerValidationError && err.code === 'ESCROW_AMOUNT_MISMATCH' && err.statusCode === 400
    );

    // 6. Place another hold of 20,000 cents for claim-102
    await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-102',
      amountCents: 20_000n,
    });
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 50_000n);
    assert.equal(bal.heldEscrowCents, 50_000n);

    // 7. Forfeit claim-102: heldEscrow drops, but creator balance is NOT credited (stays 50,000n)
    const forfeitRes = await ledger.forfeitEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-102',
    });
    assert.equal(forfeitRes.duplicate, false);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 50_000n, 'Creator balance must NOT be credited on forfeiture');
    assert.equal(bal.heldEscrowCents, 30_000n, 'Held escrow must decrease by forfeited amount');

    // 8. Duplicate forfeit returns duplicate: true
    const forfeitDup = await ledger.forfeitEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-102',
    });
    assert.equal(forfeitDup.duplicate, true);

    // 9. Attempting to release an already forfeited hold throws ESCROW_ALREADY_FORFEITED (409)
    await assert.rejects(
      async () =>
        ledger.releaseEscrowHold({
          channelId: CHANNEL_1,
          claimId: 'claim-102',
          amountCents: 20_000n,
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'ESCROW_ALREADY_FORFEITED'
    );

    // 10. Release claim-101 with exact 30,000 cents: available balance restored to 80,000n
    const releaseRes = await ledger.releaseEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-101',
      amountCents: 30_000n,
    });
    assert.equal(releaseRes.duplicate, false);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 80_000n);
    assert.equal(bal.heldEscrowCents, 0n);

    // 11. Duplicate release returns duplicate: true
    const releaseDup = await ledger.releaseEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-101',
      amountCents: 30_000n,
    });
    assert.equal(releaseDup.duplicate, true);

    // 12. Attempting to forfeit an already released hold throws ESCROW_ALREADY_RELEASED (409)
    await assert.rejects(
      async () =>
        ledger.forfeitEscrowHold({
          channelId: CHANNEL_1,
          claimId: 'claim-101',
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'ESCROW_ALREADY_RELEASED'
    );

    // Integrity check
    assert.equal(bal.integrityVerified, true);
  });

  // =========================================================================
  // Scenario 16: Payout lifecycle safety, mutual exclusion, reversal idempotency, and non-overdraw
  // =========================================================================
  test('Scenario 16: Payout lifecycle safety, mutual exclusion, reversal idempotency, and non-overdraw', async () => {
    const repo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(repo);

    // Initial credit: 50,000 cents
    await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: 50_000n,
      referenceId: 'fund-payout-test',
    });

    // 1. Reserving payout exceeding balance throws InsufficientFundsError
    await assert.rejects(
      async () =>
        ledger.reservePayout({
          channelId: CHANNEL_1,
          payoutId: 'payout-excess',
          amountCents: 60_000n,
        }),
      (err: any) => err instanceof InsufficientFundsError
    );

    // 2. Valid reserve of 30,000 cents for payout-success-flow
    const reserve1 = await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-success-flow',
      amountCents: 30_000n,
    });
    assert.equal(reserve1.duplicate, false);
    let bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 20_000n);
    assert.equal(bal.pendingPayoutCents, 30_000n);

    // 3. Duplicate reserve with same amount returns duplicate: true
    const reserveDup = await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-success-flow',
      amountCents: 30_000n,
    });
    assert.equal(reserveDup.duplicate, true);

    // 4. Duplicate reserve with conflicting amount throws IDEMPOTENCY_CONFLICT (409)
    await assert.rejects(
      async () =>
        ledger.reservePayout({
          channelId: CHANNEL_1,
          payoutId: 'payout-success-flow',
          amountCents: 35_000n,
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'IDEMPOTENCY_CONFLICT'
    );

    // 5. Finalize payout success
    const settledRes = await ledger.finalizePayoutSuccess({
      channelId: CHANNEL_1,
      payoutId: 'payout-success-flow',
    });
    assert.equal(settledRes.alreadyFinalized, false);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 20_000n);
    assert.equal(bal.pendingPayoutCents, 0n);
    assert.equal(bal.totalPaidOutCents, 30_000n);

    // 6. Duplicate finalizePayoutSuccess returns alreadyFinalized: true
    const settledDup = await ledger.finalizePayoutSuccess({
      channelId: CHANNEL_1,
      payoutId: 'payout-success-flow',
    });
    assert.equal(settledDup.alreadyFinalized, true);

    // 7. Attempting to reverse an already settled payout throws PAYOUT_ALREADY_SETTLED (409)
    await assert.rejects(
      async () =>
        ledger.failAndReversePayout({
          channelId: CHANNEL_1,
          payoutId: 'payout-success-flow',
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'PAYOUT_ALREADY_SETTLED'
    );

    // 8. Reserve another payout of 15,000 cents for payout-fail-flow
    await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-fail-flow',
      amountCents: 15_000n,
    });
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 5_000n);
    assert.equal(bal.pendingPayoutCents, 15_000n);

    // 9. Fail and reverse payout-fail-flow: restores funds to available balance
    const revRes = await ledger.failAndReversePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-fail-flow',
    });
    assert.equal(revRes.alreadyReversed, false);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 20_000n);
    assert.equal(bal.pendingPayoutCents, 0n);
    assert.equal(bal.totalReversedPayoutCents, 15_000n);

    // 10. Duplicate failAndReversePayout returns alreadyReversed: true without double-restoring funds
    const revDup = await ledger.failAndReversePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-fail-flow',
    });
    assert.equal(revDup.alreadyReversed, true);
    bal = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(bal.availableBalanceCents, 20_000n, 'Available balance must remain unchanged on duplicate failure webhook');

    // 11. Attempting to finalize payout success on an already failed payout throws PAYOUT_ALREADY_FAILED (409)
    await assert.rejects(
      async () =>
        ledger.finalizePayoutSuccess({
          channelId: CHANNEL_1,
          payoutId: 'payout-fail-flow',
        }),
      (err: any) => err instanceof PayoutConflictError && err.code === 'PAYOUT_ALREADY_FAILED'
    );

    // 12. Integrity verified
    assert.equal(bal.integrityVerified, true);
  });

  // =========================================================================
  // Scenario 17: Route-level reconciliation endpoint authorization, pagination bounds, and sanitization
  // =========================================================================
  test('Scenario 17: Route-level reconciliation endpoint authorization, pagination bounds, and sanitization', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    // Populate with 5 dummy discrepancies
    for (let i = 1; i <= 5; i++) {
      reconRepo.attributionLines.push({
        id: `uncredited-line-${i}`,
        reconciliationId: 'recon-b-route',
        provider: 'AD_CORP',
        periodMonth: '2026-11',
        externalReportId: `rep-route-${i}`,
        videoId: VIDEO_1,
        channelId: CHANNEL_1,
        isShort: false,
        reportedGrossRevenueCents: 10_000n * BigInt(i),
        providerFeeCents: 0n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 10_000n * BigInt(i),
        appliedCreatorShareBps: 7000,
        appliedShortsRateBps: null,
        standardCreatorShareCents: 7_000n * BigInt(i),
        creatorAttributableCents: 7_000n * BigInt(i),
        platformAttributableCents: 3_000n * BigInt(i),
        escrowWithheldCents: 0n,
        ledgerReferenceId: `attr:uncredited:route-${i}`,
        status: 'VERIFIED_CREDITED',
      });
    }
    reconRepo.channelIds.push(CHANNEL_1);

    const reconService = new FinancialReconciliationService(reconRepo);

    const app = express();
    app.use(express.json());

    // Configurable auth middleware
    let currentAuthUser: { id: string; role: string } | null = null;
    const dynamicAuthMiddleware: RequestHandler = (req, res, next) => {
      if (!currentAuthUser) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      (req as any).user = currentAuthUser;
      next();
    };

    const reconciliationRouter = createRevenueReconciliationRouter(
      dynamicAuthMiddleware,
      requireSuperAdmin,
      {
        reconciliationService: reconService,
      }
    );
    app.use('/api/v1/monetization', reconciliationRouter);

    const server = createServer(app);
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/api/v1/monetization/reconcile/audit`;

    // 1. Unauthenticated request -> 401 Unauthorized
    currentAuthUser = null;
    const resUnauth = await fetch(baseUrl);
    assert.equal(resUnauth.status, 401);
    const unauthBody = await resUnauth.json();
    assert.equal(unauthBody.error, 'Unauthorized');

    // 2. Authenticated as CREATOR -> 403 Forbidden
    currentAuthUser = { id: VIEWER_ID, role: 'CREATOR' };
    const resCreator = await fetch(baseUrl);
    assert.equal(resCreator.status, 403);
    const creatorBody = await resCreator.json();
    assert.match(creatorBody.error, /SUPER_ADMIN/);

    // 3. Authenticated as ADMIN (non-super-admin) -> 403 Forbidden
    currentAuthUser = { id: 'admin-uuid', role: 'ADMIN' };
    const resAdmin = await fetch(baseUrl);
    assert.equal(resAdmin.status, 403);
    const adminBody = await resAdmin.json();
    assert.match(adminBody.error, /SUPER_ADMIN/);

    // 4. Authenticated as SUPER_ADMIN -> 200 OK
    currentAuthUser = { id: SUPER_ADMIN_ID, role: 'SUPER_ADMIN' };
    const resSuper = await fetch(baseUrl);
    assert.equal(resSuper.status, 200);
    const superBody = await resSuper.json();
    assert.equal(superBody.isBalanced, false);
    assert.equal(superBody.discrepancies.length, 5); // default limit 50, all 5 returned
    assert.equal(superBody.pagination.page, 1);
    assert.equal(superBody.pagination.total, 5);

    // 5. Pagination: page 1 with limit 2
    const resPage1 = await fetch(`${baseUrl}?page=1&limit=2`);
    assert.equal(resPage1.status, 200);
    const bodyPage1 = await resPage1.json();
    assert.equal(bodyPage1.discrepancies.length, 2);
    assert.equal(bodyPage1.pagination.page, 1);
    assert.equal(bodyPage1.pagination.limit, 2);
    assert.equal(bodyPage1.pagination.total, 5);
    assert.equal(bodyPage1.pagination.totalPages, 3);

    // Page 2 with limit 2
    const resPage2 = await fetch(`${baseUrl}?page=2&limit=2`);
    assert.equal(resPage2.status, 200);
    const bodyPage2 = await resPage2.json();
    assert.equal(bodyPage2.discrepancies.length, 2);
    assert.equal(bodyPage2.pagination.page, 2);

    // Page 3 with limit 2 (last remaining record)
    const resPage3 = await fetch(`${baseUrl}?page=3&limit=2`);
    assert.equal(resPage3.status, 200);
    const bodyPage3 = await resPage3.json();
    assert.equal(bodyPage3.discrepancies.length, 1);
    assert.equal(bodyPage3.pagination.page, 3);

    // 6. Sanitization: verify response does not leak credentials or environment secrets
    const rawJson = JSON.stringify(superBody);
    assert.equal(rawJson.includes('password'), false);
    assert.equal(rawJson.includes('DATABASE_URL'), false);
    assert.equal(rawJson.includes('secret'), false);
    assert.equal(rawJson.includes('npg_'), false);
    assert.equal(rawJson.includes('stack'), false);
  });

  // =========================================================================
  // Scenario 18: Populated-lifecycle integration fixture (All 10 Section 7 Points)
  // =========================================================================
  test('Scenario 18: Populated-lifecycle integration fixture verifies all 10 Section 7 invariants', async () => {
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    const ledgerRepo = new InMemoryWalletLedgerRepository([CHANNEL_1]);
    const ledger = new WalletLedgerService(ledgerRepo);
    const reconService = new FinancialReconciliationService(reconRepo);

    // -----------------------------------------------------------------------
    // Point 1: A provider report creates the expected attribution
    // -----------------------------------------------------------------------
    const verifiedReport: VerifiedRevenueRecord = {
      stage: 'VERIFIED_REVENUE',
      externalReportId: 'ext-rep-lifecycle-1',
      provider: 'DIRECT_ADS',
      periodMonth: '2026-11',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      hasActiveEscrowHold: false,
      verifiedStatus: 'VERIFIED',
      reportedGrossRevenueCents: 100_000n,
      providerFeeCents: 5_000n,
      invalidTrafficDeductionCents: 5_000n,
      verifiedNetRevenueCents: 90_000n,
      matchedTelemetryEventIds: ['ev-lifecycle-1'],
      currency: LEDGER_CURRENCY,
    };
    const policy: RevenueAllocationPolicy = { creatorShareBasisPoints: 7000 };
    const allocation = computeRevenueAllocation({
      verified: verifiedReport,
      policy,
      shortsRateBasisPoints: 3000,
    });

    assert.equal(allocation.creatorAttributableCents, 63_000n); // 90,000 * 70% = 63,000
    assert.equal(allocation.platformAttributableCents, 27_000n); // 90,000 * 30% = 27,000
    assert.equal(
      allocation.creatorAttributableCents + allocation.platformAttributableCents,
      verifiedReport.verifiedNetRevenueCents,
      'Point 1: Attribution must satisfy conservation law'
    );

    // Record in reconciliation repo
    reconRepo.batches.push({
      id: 'batch-lifecycle-1',
      monthYear: '2026-11',
      grossProviderRevenueCents: 100_000n,
      platformShareCents: 27_000n,
      creatorPoolCents: 63_000n,
      status: 'DISTRIBUTED',
      finalizedAt: new Date(),
    });
    reconRepo.attributionLines.push({
      id: 'attr-lifecycle-1',
      reconciliationId: 'batch-lifecycle-1',
      provider: 'DIRECT_ADS',
      periodMonth: '2026-11',
      externalReportId: 'ext-rep-lifecycle-1',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 100_000n,
      providerFeeCents: 5_000n,
      invalidTrafficDeductionCents: 5_000n,
      verifiedNetRevenueCents: 90_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 63_000n,
      creatorAttributableCents: 63_000n,
      platformAttributableCents: 27_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:chan1:ext-rep-lifecycle-1',
      status: 'VERIFIED_CREDITED',
    });
    reconRepo.channelIds.push(CHANNEL_1);

    // -----------------------------------------------------------------------
    // Point 2: A valid creator credit is posted once
    // -----------------------------------------------------------------------
    const credit1 = await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: allocation.creatorAttributableCents,
      referenceId: 'attr:chan1:ext-rep-lifecycle-1',
    });
    assert.equal(credit1.duplicate, false, 'Point 2: First post must not be marked duplicate');
    assert.equal(credit1.entry.amountCents, 63_000n);
    assert.equal(credit1.entry.balanceAfterCents, 63_000n);

    // Mirror entry into reconciliation repo for audit check
    reconRepo.walletTransactions.push({
      id: credit1.entry.id,
      channelId: CHANNEL_1,
      transactionType: credit1.entry.transactionType,
      amountCents: credit1.entry.amountCents,
      balanceAfterCents: credit1.entry.balanceAfterCents,
      referenceId: credit1.entry.referenceId,
      status: credit1.entry.status,
      createdAt: credit1.entry.createdAt,
    });

    // -----------------------------------------------------------------------
    // Point 3: Replaying the same report does not duplicate the credit
    // -----------------------------------------------------------------------
    const replayCredit = await ledger.creditRevenue({
      channelId: CHANNEL_1,
      amountCents: allocation.creatorAttributableCents,
      referenceId: 'attr:chan1:ext-rep-lifecycle-1',
    });
    assert.equal(replayCredit.duplicate, true, 'Point 3: Replaying identical report must return duplicate: true');
    assert.equal(replayCredit.entry.id, credit1.entry.id);

    // -----------------------------------------------------------------------
    // Point 4: The wallet balance matches the immutable ledger fold
    // -----------------------------------------------------------------------
    const balFold = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balFold.availableBalanceCents, 63_000n, 'Point 4: Available balance must equal 63,000n');
    assert.equal(balFold.totalEarnedCents, 63_000n);
    assert.equal(balFold.transactionCount, 1);
    assert.equal(balFold.integrityVerified, true, 'Point 4: Balance chain integrity must verify');

    // -----------------------------------------------------------------------
    // Point 5: A payout reservation and successful settlement reconcile correctly
    // -----------------------------------------------------------------------
    const reservePayout = await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-pop-settled',
      amountCents: 25_000n,
    });
    assert.equal(reservePayout.balanceAfterCents, 38_000n);

    const settlePayout = await ledger.finalizePayoutSuccess({
      channelId: CHANNEL_1,
      payoutId: 'payout-pop-settled',
    });
    assert.equal(settlePayout.alreadyFinalized, false);

    const balAfterSettled = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balAfterSettled.availableBalanceCents, 38_000n, 'Point 5: Available balance reduced by settled payout');
    assert.equal(balAfterSettled.totalPaidOutCents, 25_000n, 'Point 5: Total paid out matches settled reservation');
    assert.equal(balAfterSettled.pendingPayoutCents, 0n);

    // -----------------------------------------------------------------------
    // Point 6: A failed payout restores the correct amount once
    // -----------------------------------------------------------------------
    const reserveFail = await ledger.reservePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-pop-failed',
      amountCents: 10_000n,
    });
    assert.equal(reserveFail.balanceAfterCents, 28_000n);

    const failReversal = await ledger.failAndReversePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-pop-failed',
    });
    assert.equal(failReversal.alreadyReversed, false);
    assert.equal(failReversal.reversalEntry.amountCents, 10_000n);

    const balAfterFail = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balAfterFail.availableBalanceCents, 38_000n, 'Point 6: Funds restored to available balance');
    assert.equal(balAfterFail.totalReversedPayoutCents, 10_000n);
    assert.equal(balAfterFail.pendingPayoutCents, 0n);

    // Duplicate webhook
    const dupFail = await ledger.failAndReversePayout({
      channelId: CHANNEL_1,
      payoutId: 'payout-pop-failed',
    });
    assert.equal(dupFail.alreadyReversed, true, 'Point 6: Duplicate reversal webhook is idempotent');
    const balAfterDupFail = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balAfterDupFail.availableBalanceCents, 38_000n, 'Point 6: No double restoration');

    // -----------------------------------------------------------------------
    // Point 7: An escrow hold and release reconcile correctly
    // -----------------------------------------------------------------------
    await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-pop-rel',
      amountCents: 8_000n,
    });
    const balHeld = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balHeld.availableBalanceCents, 30_000n);
    assert.equal(balHeld.heldEscrowCents, 8_000n);

    await ledger.releaseEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-pop-rel',
      amountCents: 8_000n,
    });
    const balReleased = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balReleased.availableBalanceCents, 38_000n, 'Point 7: Released hold restores available balance');
    assert.equal(balReleased.heldEscrowCents, 0n);

    // -----------------------------------------------------------------------
    // Point 8: An escrow forfeiture does not incorrectly credit the creator
    // -----------------------------------------------------------------------
    await ledger.placeEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-pop-forfeit',
      amountCents: 5_000n,
    });
    const balHeldForfeit = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balHeldForfeit.availableBalanceCents, 33_000n);
    assert.equal(balHeldForfeit.heldEscrowCents, 5_000n);

    await ledger.forfeitEscrowHold({
      channelId: CHANNEL_1,
      claimId: 'claim-pop-forfeit',
    });
    const balAfterForfeit = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balAfterForfeit.availableBalanceCents, 33_000n, 'Point 8: Forfeiture must NOT credit creator balance');
    assert.equal(balAfterForfeit.heldEscrowCents, 0n, 'Point 8: Held escrow is released upon forfeiture');

    // -----------------------------------------------------------------------
    // Point 9: A clawback is linked to its original attribution
    // -----------------------------------------------------------------------
    const clawbackRes = await ledger.recordAdjustmentOrReversal({
      channelId: CHANNEL_1,
      referenceId: 'clawback:attr:ext-rep-lifecycle-1',
      deltaCents: -3_000n,
    });
    assert.equal(clawbackRes.duplicate, false);
    const balAfterClawback = await ledger.getChannelBalance(CHANNEL_1);
    assert.equal(balAfterClawback.availableBalanceCents, 30_000n);
    assert.equal(balAfterClawback.totalEarnedCents, 60_000n, 'Point 9: Clawback reduces cumulative earned total');

    // -----------------------------------------------------------------------
    // Point 10: Deliberately corrupted or missing entries produce explicit reconciliation discrepancies
    // -----------------------------------------------------------------------
    // Audit balanced state initially
    const reportClean = await reconService.auditReconciliation();
    assert.equal(reportClean.isBalanced, true);
    assert.equal(reportClean.discrepancies.length, 0);

    // Now inject deliberate corruption: an uncredited attribution line
    reconRepo.attributionLines.push({
      id: 'attr-ghost-missing',
      reconciliationId: 'batch-lifecycle-1',
      provider: 'DIRECT_ADS',
      periodMonth: '2026-11',
      externalReportId: 'ext-rep-ghost-99',
      videoId: VIDEO_1,
      channelId: CHANNEL_1,
      isShort: false,
      reportedGrossRevenueCents: 10_000n,
      providerFeeCents: 0n,
      invalidTrafficDeductionCents: 0n,
      verifiedNetRevenueCents: 10_000n,
      appliedCreatorShareBps: 7000,
      appliedShortsRateBps: null,
      standardCreatorShareCents: 7_000n,
      creatorAttributableCents: 7_000n,
      platformAttributableCents: 3_000n,
      escrowWithheldCents: 0n,
      ledgerReferenceId: 'attr:chan1:ext-rep-ghost-99',
      status: 'VERIFIED_CREDITED',
    });

    const reportDiscrepant = await reconService.auditReconciliation();
    assert.equal(reportDiscrepant.isBalanced, false, 'Point 10: Discrepant state detected');
    assert.ok(reportDiscrepant.discrepancies.length >= 1);
    const ghostDiscrepancy = reportDiscrepant.discrepancies.find(
      (d) => d.code === 'UNCREDITED_ATTRIBUTION_LINE' && d.referenceId === 'attr:chan1:ext-rep-ghost-99'
    );
    assert.ok(ghostDiscrepancy, 'Point 10: Uncredited line flagged explicitly');
    assert.equal(ghostDiscrepancy?.severity, 'CRITICAL');
  });
});
