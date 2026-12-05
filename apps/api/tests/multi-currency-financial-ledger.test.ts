import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import express, { RequestHandler } from 'express';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_CREATOR_CURRENCY,
  DEFAULT_LEGACY_CURRENCY,
  SUPPORTED_CURRENCIES,
  CurrencyMismatchError,
  InvalidCurrencyError,
  MissingConversionEvidenceError,
  InvalidExchangeRateError,
  assertMatchingCurrencies,
  formatMonetaryAmount,
  getCurrencyMetadata,
  normalizeAndValidateCurrency,
  validateAndCreateConversionEvidence,
  createMonetaryValue,
  convertMinorUnitsToDecimalString,
  parseDecimalStringToMinorUnits,
  serializeMonetaryValue,
} from '../src/services/finance/currencies';
import {
  deriveChannelBalanceFromEntries,
  deriveAllChannelBalancesFromEntries,
  InMemoryWalletLedgerRepository,
  WalletLedgerService,
  LedgerEntryRecord,
  InsufficientFundsError,
  LedgerValidationError,
  PayoutConflictError,
} from '../src/services/finance/ledger.service';
import {
  computeRevenueAllocation,
  IRevenueAttributionRepository,
  RevenueAllocationPolicy,
  RevenueAttributionService,
  VerifiedRevenueRecord,
  AttributionPolicyError,
} from '../src/services/advertising/revenueAttribution';
import {
  FinancialReconciliationService,
  InMemoryFinancialReconciliationRepository,
} from '../src/services/finance/reconciliation.service';
import {
  ProviderSettlementService,
  InMemoryProviderSettlementRepository,
  ProviderSettlementError,
} from '../src/services/advertising/providerSettlement.service';
import { createWalletRouter } from '../src/routes/wallet.route';
import { createRevenueReconciliationRouter } from '../src/routes/monetization.route';
import { requireSuperAdmin } from '../src/middleware/admin';
import {
  FinancialNotificationConsumer,
  InMemoryNotificationRepository,
  NotificationService,
} from '../src/services/notifications';
import { EmailDispatcher, MockEmailTransport } from '../src/services/email';

const TEST_CHANNEL_ID = '99999999-9999-4999-8999-111111111111';
const TEST_CHANNEL_ID_2 = '99999999-9999-4999-8999-222222222222';
const TEST_VIDEO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('WatchTube Phase 6C: Multi-Currency Financial Architecture and Ledger Compatibility', () => {

  // =========================================================================
  // 1. RWF Whole-Unit Representation
  // =========================================================================
  describe('1. RWF Whole-Unit Representation', () => {
    it('defines RWF as a zero-decimal whole-unit currency', () => {
      const rwfMeta = getCurrencyMetadata('RWF');
      assert.strictEqual(rwfMeta.code, 'RWF');
      assert.strictEqual(rwfMeta.decimals, 0);
      assert.strictEqual(rwfMeta.isZeroDecimal, true);
      assert.strictEqual(rwfMeta.symbol, 'RWF');
    });

    it('formats RWF amounts without dividing by 100 or producing decimals', () => {
      // 5,000 RWF must stay 5,000 RWF, NEVER divided by 100 into 50.00
      const formatted = formatMonetaryAmount(5000n, 'RWF');
      assert.strictEqual(formatted, '5,000 RWF');

      const formattedZero = formatMonetaryAmount(0n, 'RWF');
      assert.strictEqual(formattedZero, '0 RWF');

      const formattedLarge = formatMonetaryAmount(1250000n, 'RWF');
      assert.strictEqual(formattedLarge, '1,250,000 RWF');
    });

    it('creates exact monetary value preserving RWF scale 0', () => {
      const val = createMonetaryValue(7500n, 'RWF');
      assert.strictEqual(val.amountUnits, 7500n);
      assert.strictEqual(val.currency, 'RWF');
      assert.strictEqual(val.scale, 0);
    });
  });

  // =========================================================================
  // 2. USD Minor-Unit (Cents) Representation
  // =========================================================================
  describe('2. USD Minor-Unit Representation', () => {
    it('defines USD as default creator currency with 2 decimals (cents scale)', () => {
      assert.strictEqual(DEFAULT_CREATOR_CURRENCY, 'USD');
      const usdMeta = getCurrencyMetadata('USD');
      assert.strictEqual(usdMeta.code, 'USD');
      assert.strictEqual(usdMeta.decimals, 2);
      assert.strictEqual(usdMeta.isZeroDecimal, false);
      assert.strictEqual(usdMeta.minorUnitName, 'cent');
      assert.strictEqual(usdMeta.symbol, '$');
    });

    it('formats USD cents with exact two-decimal representation', () => {
      // 5000 USD cents = $50.00
      const formatted = formatMonetaryAmount(5000n, 'USD');
      assert.strictEqual(formatted, '$50.00');

      // 99 cents = $0.99
      const formattedCents = formatMonetaryAmount(99n, 'USD');
      assert.strictEqual(formattedCents, '$0.99');

      // 5 cents = $0.05
      const formattedSmall = formatMonetaryAmount(5n, 'USD');
      assert.strictEqual(formattedSmall, '$0.05');

      // 0 cents = $0.00
      const formattedZero = formatMonetaryAmount(0n, 'USD');
      assert.strictEqual(formattedZero, '$0.00');
    });

    it('creates exact monetary value preserving USD scale 2', () => {
      const val = createMonetaryValue(2500n, 'USD');
      assert.strictEqual(val.amountUnits, 2500n);
      assert.strictEqual(val.currency, 'USD');
      assert.strictEqual(val.scale, 2);
    });
  });

  // =========================================================================
  // 3. Currency Mismatch Rejection
  // =========================================================================
  describe('3. Currency Mismatch Rejection', () => {
    it('assertMatchingCurrencies throws CurrencyMismatchError when comparing different currencies', () => {
      assert.throws(
        () => assertMatchingCurrencies('USD', 'RWF', 'payout reservation'),
        (err: unknown) => {
          assert(err instanceof CurrencyMismatchError);
          assert.strictEqual(err.code, 'CURRENCY_MISMATCH');
          assert.match(err.message, /USD/);
          assert.match(err.message, /RWF/);
          return true;
        }
      );
    });

    it('rejects unsupported currency codes with InvalidCurrencyError', () => {
      assert.throws(
        () => normalizeAndValidateCurrency('BTC'),
        (err: unknown) => {
          assert(err instanceof InvalidCurrencyError);
          assert.strictEqual(err.code, 'INVALID_CURRENCY');
          return true;
        }
      );
    });

    it('accepts valid supported currencies case-insensitively and normalizes to uppercase', () => {
      assert.strictEqual(normalizeAndValidateCurrency('usd'), 'USD');
      assert.strictEqual(normalizeAndValidateCurrency('rwf'), 'RWF');
      assert.strictEqual(normalizeAndValidateCurrency('eur'), 'EUR');
    });
  });

  // =========================================================================
  // 4. Preventing USD and RWF Balances from Being Combined
  // =========================================================================
  describe('4. Preventing USD and RWF Balances from Being Combined', () => {
    it('deriveChannelBalanceFromEntries isolates balances strictly by target currency', () => {
      const entries: LedgerEntryRecord[] = [
        {
          id: '1',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'REVENUE_CREDIT',
          amountCents: 10000n, // $100.00 USD
          balanceAfterCents: 10000n,
          currency: 'USD',
          status: 'AVAILABLE',
          referenceId: 'ref-usd-1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
        {
          id: '2',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'REVENUE_CREDIT',
          amountCents: 75000n, // 75,000 RWF
          balanceAfterCents: 75000n,
          currency: 'RWF',
          status: 'AVAILABLE',
          referenceId: 'ref-rwf-1',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
        {
          id: '3',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'PAYOUT',
          amountCents: -2000n, // $20.00 USD reserved
          balanceAfterCents: 8000n,
          currency: 'USD',
          status: 'PENDING',
          referenceId: 'payout:init:ref-usd-2',
          createdAt: new Date('2026-01-03T00:00:00Z'),
        },
      ];

      // Query USD balance -> must only sum USD entries
      const usdBalance = deriveChannelBalanceFromEntries(TEST_CHANNEL_ID, entries, 'USD');
      assert.strictEqual(usdBalance.currency, 'USD');
      assert.strictEqual(usdBalance.totalEarnedCents, 10000n);
      assert.strictEqual(usdBalance.pendingPayoutCents, 2000n);
      assert.strictEqual(usdBalance.availableBalanceCents, 8000n);

      // Query RWF balance -> must only sum RWF entries
      const rwfBalance = deriveChannelBalanceFromEntries(TEST_CHANNEL_ID, entries, 'RWF');
      assert.strictEqual(rwfBalance.currency, 'RWF');
      assert.strictEqual(rwfBalance.totalEarnedCents, 75000n);
      assert.strictEqual(rwfBalance.pendingPayoutCents, 0n);
      assert.strictEqual(rwfBalance.availableBalanceCents, 75000n);

      // Verify that USD cents and RWF whole units were NEVER summed together
      assert.notStrictEqual(usdBalance.availableBalanceCents, 83000n);
      assert.notStrictEqual(rwfBalance.availableBalanceCents, 83000n);
    });

    it('deriveAllChannelBalancesFromEntries outputs separate balances per currency', () => {
      const entries: LedgerEntryRecord[] = [
        {
          id: '1',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'REVENUE_CREDIT',
          amountCents: 5000n,
          balanceAfterCents: 5000n,
          status: 'AVAILABLE',
          currency: 'USD',
          referenceId: 'ref-1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
        {
          id: '2',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'REVENUE_CREDIT',
          amountCents: 200000n,
          balanceAfterCents: 200000n,
          status: 'AVAILABLE',
          currency: 'RWF',
          referenceId: 'ref-2',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
      ];

      const allBalances = deriveAllChannelBalancesFromEntries(TEST_CHANNEL_ID, entries);
      const usd = allBalances.USD;
      const rwf = allBalances.RWF;

      assert(usd, 'USD balance record must exist');
      assert(rwf, 'RWF balance record must exist');
      assert.strictEqual(usd.availableBalanceCents, 5000n);
      assert.strictEqual(rwf.availableBalanceCents, 200000n);
    });
  });

  // =========================================================================
  // 5. Creator Wallet Balance Isolation by Currency
  // =========================================================================
  describe('5. Creator Wallet Balance Isolation via WalletLedgerService', () => {
    it('maintains strict concurrency isolation for channels with multiple currencies', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Credit USD 100.00 (10,000 cents)
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 10000n,
        currency: 'USD',
        referenceId: 'credit-usd-1',
      });

      // Credit RWF 500,000
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 500000n,
        currency: 'RWF',
        referenceId: 'credit-rwf-1',
      });

      // Query USD
      const usdBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(usdBal.currency, 'USD');
      assert.strictEqual(usdBal.availableBalanceCents, 10000n);

      // Query RWF
      const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
      assert.strictEqual(rwfBal.currency, 'RWF');
      assert.strictEqual(rwfBal.availableBalanceCents, 500000n);

      // Reserve USD payout of 4,000 cents
      const reservation = await ledger.reservePayout({
        channelId: TEST_CHANNEL_ID,
        amountCents: 4000n,
        currency: 'USD',
        payoutId: 'payout-usd-1',
      });
      assert.strictEqual(reservation.entry.currency, 'USD');
      assert.strictEqual(reservation.balanceAfterCents, 6000n);

      // Available USD drops to 6,000 cents; RWF remains untouched at 500,000
      const usdAfter = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      const rwfAfter = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
      assert.strictEqual(usdAfter.availableBalanceCents, 6000n);
      assert.strictEqual(usdAfter.pendingPayoutCents, 4000n);
      assert.strictEqual(rwfAfter.availableBalanceCents, 500000n);
      assert.strictEqual(rwfAfter.pendingPayoutCents, 0n);
    });

    it('rejects payout reservation exceeding currency-specific available balance', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Channel has 1,000,000 RWF, but only 100 USD cents ($1.00)
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 1000000n,
        currency: 'RWF',
        referenceId: 'rwf-fund',
      });
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 100n,
        currency: 'USD',
        referenceId: 'usd-fund',
      });

      // Attempting to reserve $50.00 USD must fail despite huge RWF balance!
      await assert.rejects(
        () =>
          ledger.reservePayout({
            channelId: TEST_CHANNEL_ID,
            amountCents: 5000n, // $50.00
            currency: 'USD',
            payoutId: 'payout-fail-1',
          }),
        (err: unknown) => {
          assert(err instanceof InsufficientFundsError);
          assert.strictEqual(err.currency, 'USD');
          assert.strictEqual(err.availableBalanceCents, 100n);
          assert.strictEqual(err.requestedCents, 5000n);
          return true;
        }
      );
    });
  });

  // =========================================================================
  // 6. Revenue Attribution and Conservation in Each Currency
  // =========================================================================
  describe('6. Revenue Attribution and Conservation in Each Currency', () => {
    const standardPolicy: RevenueAllocationPolicy = {
      creatorShareBasisPoints: 5500, // 55%
    };

    it('conserves revenue allocation exactly in USD minor units (cents)', () => {
      const verifiedUsd: VerifiedRevenueRecord = {
        stage: 'VERIFIED_REVENUE',
        verifiedStatus: 'VERIFIED',
        matchedTelemetryEventIds: ['evt-usd-1'],
        externalReportId: 'rep-usd-100',
        videoId: TEST_VIDEO_ID,
        channelId: TEST_CHANNEL_ID,
        provider: 'GOOGLE_AD_MANAGER',
        periodMonth: '2026-03',
        reportedGrossRevenueCents: 10000n, // $100.00
        providerFeeCents: 1500n,           // $15.00
        invalidTrafficDeductionCents: 500n,// $5.00
        verifiedNetRevenueCents: 8000n,    // $80.00 net
        currency: 'USD',
        isShort: false,
        hasActiveEscrowHold: false,
      };

      const allocation = computeRevenueAllocation({
        verified: verifiedUsd,
        policy: standardPolicy,
        shortsRateBasisPoints: 3000,
      });

      assert.strictEqual(allocation.currency, 'USD');
      assert.strictEqual(allocation.verifiedNetRevenueCents, 8000n);
      // 55% of 8000 = 4400 cents ($44.00)
      assert.strictEqual(allocation.creatorAttributableCents, 4400n);
      // 45% of 8000 = 3600 cents ($36.00)
      assert.strictEqual(allocation.platformAttributableCents, 3600n);
      assert.strictEqual(allocation.escrowWithheldCents, 0n);

      // STRICT CONSERVATION INVARIANT
      const totalAllocated =
        allocation.creatorAttributableCents +
        allocation.platformAttributableCents +
        allocation.escrowWithheldCents;
      assert.strictEqual(totalAllocated, verifiedUsd.verifiedNetRevenueCents);
    });

    it('conserves revenue allocation exactly in RWF whole units', () => {
      const verifiedRwf: VerifiedRevenueRecord = {
        stage: 'VERIFIED_REVENUE',
        verifiedStatus: 'VERIFIED',
        matchedTelemetryEventIds: ['evt-rwf-1'],
        externalReportId: 'rep-rwf-100',
        videoId: TEST_VIDEO_ID,
        channelId: TEST_CHANNEL_ID,
        provider: 'LOCAL_AD_EXCHANGE',
        periodMonth: '2026-03',
        reportedGrossRevenueCents: 1000000n, // 1,000,000 RWF
        providerFeeCents: 100000n,           // 100,000 RWF
        invalidTrafficDeductionCents: 50000n,// 50,000 RWF
        verifiedNetRevenueCents: 850000n,    // 850,000 RWF net
        currency: 'RWF',
        isShort: false,
        hasActiveEscrowHold: false,
      };

      const allocation = computeRevenueAllocation({
        verified: verifiedRwf,
        policy: standardPolicy,
        shortsRateBasisPoints: 3000,
      });

      assert.strictEqual(allocation.currency, 'RWF');
      assert.strictEqual(allocation.verifiedNetRevenueCents, 850000n);
      // 55% of 850,000 = 467,500 RWF
      assert.strictEqual(allocation.creatorAttributableCents, 467500n);
      // 45% of 850,000 = 382,500 RWF
      assert.strictEqual(allocation.platformAttributableCents, 382500n);
      assert.strictEqual(allocation.escrowWithheldCents, 0n);

      // STRICT CONSERVATION INVARIANT
      const totalAllocated =
        allocation.creatorAttributableCents +
        allocation.platformAttributableCents +
        allocation.escrowWithheldCents;
      assert.strictEqual(totalAllocated, verifiedRwf.verifiedNetRevenueCents);
    });

    it('conserves revenue when active escrow hold is placed', () => {
      const verifiedEscrowUsd: VerifiedRevenueRecord = {
        stage: 'VERIFIED_REVENUE',
        verifiedStatus: 'VERIFIED',
        matchedTelemetryEventIds: ['evt-escrow-1'],
        externalReportId: 'rep-escrow-1',
        videoId: TEST_VIDEO_ID,
        channelId: TEST_CHANNEL_ID,
        provider: 'GOOGLE_AD_MANAGER',
        periodMonth: '2026-03',
        reportedGrossRevenueCents: 5000n,
        providerFeeCents: 500n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 4500n,
        currency: 'USD',
        isShort: false,
        hasActiveEscrowHold: true, // ESCROW HOLD ACTIVE
      };

      const allocation = computeRevenueAllocation({
        verified: verifiedEscrowUsd,
        policy: standardPolicy,
        shortsRateBasisPoints: 3000,
      });

      assert.strictEqual(allocation.creatorAttributableCents, 0n);
      assert.strictEqual(allocation.escrowWithheldCents, 2475n); // 55% held in escrow
      assert.strictEqual(allocation.platformAttributableCents, 2025n); // 45% platform

      // Conservation invariant must hold
      assert.strictEqual(
        allocation.creatorAttributableCents +
          allocation.platformAttributableCents +
          allocation.escrowWithheldCents,
        4500n
      );
    });
  });

  // =========================================================================
  // 7. Provider Settlement Replay / Idempotency
  // =========================================================================
  describe('7. Provider Settlement Replay and Idempotency', () => {
    it('ingests settlement idempotently on replay without duplicate records', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      const input = {
        provider: 'GOOGLE_AD_MANAGER',
        providerSettlementRef: 'GAM-SETTLE-2026-03',
        periodMonth: '2026-03',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: 500000n, // $5,000.00
        providerFeeUnits: 50000n,           // $500.00
        invalidTrafficDeductionUnits: 10000n,// $100.00
        supportingEvidenceRef: 'GAM-STATEMENT-HASH-12345',
      };

      // First ingestion
      const { settlement: initial } = await settlementService.ingestProviderSettlement(input);
      assert.strictEqual(initial.settlementStatus, 'ESTIMATED');
      assert.strictEqual(initial.netSettlementAmountUnits, 440000n);

      // Replay identical settlement report
      const { settlement: replay } = await settlementService.ingestProviderSettlement(input);
      assert.strictEqual(replay.settlementId, initial.settlementId);
      assert.strictEqual(replay.netSettlementAmountUnits, initial.netSettlementAmountUnits);

      // Verify repository only has 1 record
      const allSettlements = await repo.listSettlements({ provider: 'GOOGLE_AD_MANAGER' });
      assert.strictEqual(allSettlements.length, 1);
    });
  });

  // =========================================================================
  // 8. Different Providers Using Different Settlement Currencies
  // =========================================================================
  describe('8. Multi-Provider Settlement Currency Preservation', () => {
    it('preserves native currencies across different advertising providers', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      // Provider A settles in USD
      const { settlement: usdSettlement } = await settlementService.ingestProviderSettlement({
        provider: 'US_GLOBAL_AD_EXCHANGE',
        providerSettlementRef: 'US-EXCHANGE-2026-03',
        periodMonth: '2026-03',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: 1000000n, // $10,000.00
        providerFeeUnits: 150000n,
        invalidTrafficDeductionUnits: 20000n,
      });

      // Provider B settles in RWF
      const { settlement: rwfSettlement } = await settlementService.ingestProviderSettlement({
        provider: 'KIGALI_DIRECT_ADS',
        providerSettlementRef: 'KGL-2026-03-A',
        periodMonth: '2026-03',
        settlementCurrency: 'RWF',
        reportedGrossRevenueUnits: 8000000n, // 8,000,000 RWF
        providerFeeUnits: 800000n,
        invalidTrafficDeductionUnits: 100000n,
      });

      assert.strictEqual(usdSettlement.originalSettlementCurrency, 'USD');
      assert.strictEqual(usdSettlement.netSettlementAmountUnits, 830000n);

      assert.strictEqual(rwfSettlement.originalSettlementCurrency, 'RWF');
      assert.strictEqual(rwfSettlement.netSettlementAmountUnits, 7100000n);

      // Verify neither currency was forcefully transformed
      assert.notStrictEqual(rwfSettlement.originalSettlementCurrency, 'USD');
      assert.notStrictEqual(usdSettlement.originalSettlementCurrency, 'RWF');
    });
  });

  // =========================================================================
  // 9. Actual Conversion Records and Fee Handling
  // =========================================================================
  describe('9. Actual Conversion Records and Fee Handling', () => {
    it('records verifiable bank conversion evidence with exact integer rate and fees', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      // Provider settled in EUR 1,000.00 (100,000 cents)
      const { settlement } = await settlementService.ingestProviderSettlement({
        provider: 'EUROPEAN_AD_NETWORK',
        providerSettlementRef: 'EU-SETTLE-001',
        periodMonth: '2026-03',
        settlementCurrency: 'EUR',
        reportedGrossRevenueUnits: 110000n,
        providerFeeUnits: 10000n,
        invalidTrafficDeductionUnits: 0n,
      });

      assert.strictEqual(settlement.netSettlementAmountUnits, 100000n);

      // Bank converts EUR 1,000.00 to USD at rate 1.0850 (1085 / 1000)
      // Gross USD = 108,500 cents ($1,085.00)
      // Bank conversion fee = 1,500 cents ($15.00)
      // Net received USD = 107,000 cents ($1,070.00)
      const confirmed = await settlementService.confirmSettlementReceipt({
        settlementId: settlement.settlementId,
        actualReceivedAmountUnits: 107000n,
        actualReceivedCurrency: 'USD',
        supportingEvidenceRef: 'BANK-SWIFT-CONV-998877',
        actualConversion: {
          sourceCurrency: 'EUR',
          destinationCurrency: 'USD',
          sourceAmountUnits: 100000n,
          destinationAmountUnits: 107000n,
          actualExchangeRate: '1.0850',
          rateNumerator: 1085n,
          rateDenominator: 1000n,
          rateDirection: 'MULTIPLY',
          conversionTimestamp: new Date('2026-03-25T10:00:00Z'),
          conversionSource: 'Bank of Kigali FX Desk',
          conversionFeeUnits: 1500n,
          conversionFeeCurrency: 'USD',
          externalTransactionRef: 'BK-FX-TX-20260325-01',
          supportingEvidenceRef: 'BK-DEAL-SLIP-DOC-9988',
        },
      });

      assert.strictEqual(confirmed.settlementStatus, 'CONVERTED');
      assert.strictEqual(confirmed.actualReceivedCurrency, 'USD');
      assert.strictEqual(confirmed.actualReceivedAmountUnits, 107000n);
      assert(confirmed.actualConversion);
      assert.strictEqual(confirmed.actualConversion.conversionSource, 'Bank of Kigali FX Desk');
      assert.strictEqual(confirmed.actualConversion.conversionFeeUnits, 1500n);
      assert.strictEqual(confirmed.actualConversion.conversionFeeCurrency, 'USD');

      // Prepare for allocation -> currency must now be the converted USD
      const allocPrep = await settlementService.prepareSettlementForAllocation(settlement.settlementId);
      assert.strictEqual(allocPrep.allocationCurrency, 'USD');
      assert.strictEqual(allocPrep.netAllocatableAmountUnits, 107000n);
    });
  });

  // =========================================================================
  // 10. Missing Exchange-Rate Evidence Rejection
  // =========================================================================
  describe('10. Missing Exchange-Rate Evidence Rejection', () => {
    it('throws MissingConversionEvidenceError when received currency differs from settlement without conversion evidence', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      const { settlement } = await settlementService.ingestProviderSettlement({
        provider: 'GLOBAL_NETWORK',
        providerSettlementRef: 'GN-SETTLE-002',
        periodMonth: '2026-03',
        settlementCurrency: 'EUR',
        reportedGrossRevenueUnits: 50000n,
      });

      // Receipt in USD with NO actualConversion payload
      await assert.rejects(
        () =>
          settlementService.confirmSettlementReceipt({
            settlementId: settlement.settlementId,
            actualReceivedAmountUnits: 54000n,
            actualReceivedCurrency: 'USD',
            supportingEvidenceRef: 'BANK-CREDIT-ADVICE-01',
          }),
        (err: unknown) => {
          assert(err instanceof MissingConversionEvidenceError);
          assert.match(err.message, /Never invent exchange rates/);
          return true;
        }
      );
    });

    it('rejects invalid or non-positive exchange rates in conversion evidence', () => {
      assert.throws(
        () =>
          validateAndCreateConversionEvidence({
            sourceCurrency: 'USD',
            destinationCurrency: 'RWF',
            sourceAmountUnits: 100n,
            destinationAmountUnits: 130000n,
            actualExchangeRate: '1300.00',
            rateNumerator: 0n, // INVALID: 0 rate
            rateDenominator: 1n,
            rateDirection: 'MULTIPLY',
            conversionTimestamp: new Date('2026-03-25T10:00:00Z'),
            conversionSource: 'Exchange Desk',
            externalTransactionRef: 'FX-1',
            supportingEvidenceRef: 'DOC-1',
          }),
        (err: unknown) => {
          assert(err instanceof InvalidExchangeRateError);
          return true;
        }
      );
    });
  });

  // =========================================================================
  // 11. Payout and Reversal Currency Consistency
  // =========================================================================
  describe('11. Payout and Reversal Currency Consistency', () => {
    it('reverses failed payout preserving the exact currency without currency mutation', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Credit USD 200.00 (20,000 cents)
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 20000n,
        currency: 'USD',
        referenceId: 'rev-credit-1',
      });

      // Reserve USD 50.00 (5,000 cents)
      await ledger.reservePayout({
        channelId: TEST_CHANNEL_ID,
        amountCents: 5000n,
        currency: 'USD',
        payoutId: 'payout-rev-test',
      });

      let bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 15000n);
      assert.strictEqual(bal.pendingPayoutCents, 5000n);

      // Attempting to finalize or reverse with mismatching currency ('RWF') throws CurrencyMismatchError
      await assert.rejects(
        () =>
          ledger.failAndReversePayout({
            channelId: TEST_CHANNEL_ID,
            currency: 'RWF', // MISMATCH!
            payoutId: 'payout-rev-test',
          }),
        (err: unknown) => {
          assert(err instanceof CurrencyMismatchError);
          return true;
        }
      );

      // Reversing with matching currency ('USD') succeeds and restores available balance
      await ledger.failAndReversePayout({
        channelId: TEST_CHANNEL_ID,
        currency: 'USD',
        payoutId: 'payout-rev-test',
      });

      bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 20000n);
      assert.strictEqual(bal.pendingPayoutCents, 0n);
    });
  });

  // =========================================================================
  // 12. Historical Transaction Compatibility
  // =========================================================================
  describe('12. Historical Transaction Compatibility', () => {
    it('treats legacy entries without explicit currency as RWF scale 0', () => {
      const legacyEntries: LedgerEntryRecord[] = [
        {
          id: 'legacy-1',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'REVENUE_CREDIT',
          amountCents: 45000n, // Legacy 45,000 RWF
          balanceAfterCents: 45000n,
          status: 'AVAILABLE',
          // currency is undefined/null in legacy records
          referenceId: 'legacy-ref-1',
          createdAt: new Date('2025-06-01T00:00:00Z'),
        },
        {
          id: 'legacy-2',
          channelId: TEST_CHANNEL_ID,
          transactionType: 'PAYOUT',
          amountCents: -15000n,
          balanceAfterCents: 30000n,
          status: 'PENDING',
          referenceId: 'payout:init:legacy-ref-2',
          createdAt: new Date('2025-06-02T00:00:00Z'),
        },
      ];

      // Query balance with default parameters (no currency specified) -> defaults to RWF
      const bal = deriveChannelBalanceFromEntries(TEST_CHANNEL_ID, legacyEntries);
      assert.strictEqual(bal.currency, DEFAULT_LEGACY_CURRENCY);
      assert.strictEqual(bal.totalEarnedCents, 45000n);
      assert.strictEqual(bal.pendingPayoutCents, 15000n);
      assert.strictEqual(bal.availableBalanceCents, 30000n);

      // Verify that formatting legacy balance does NOT divide by 100
      const formatted = formatMonetaryAmount(bal.availableBalanceCents, bal.currency);
      assert.strictEqual(formatted, '30,000 RWF');
    });
  });

  // =========================================================================
  // 13. No Automatic Currency Conversion
  // =========================================================================
  describe('13. No Automatic Currency Conversion Policy', () => {
    it('strictly forbids allocating estimated provider earnings without confirmed settlement', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      // Estimated provider revenue report
      const { settlement } = await settlementService.ingestProviderSettlement({
        provider: 'ESTIMATED_AD_NETWORK',
        providerSettlementRef: 'EST-2026-03',
        periodMonth: '2026-03',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: 100000n,
        settlementStatus: 'ESTIMATED',
      });

      // Attempting to prepare estimated earnings for creator allocation MUST be rejected
      await assert.rejects(
        () => settlementService.prepareSettlementForAllocation(settlement.settlementId),
        (err: unknown) => {
          assert(err instanceof ProviderSettlementError);
          assert.strictEqual(err.code, 'ESTIMATED_REVENUE_NOT_ALLOCATABLE');
          assert.match(err.message, /Estimated provider earnings cannot be treated as money received/);
          return true;
        }
      );
    });

    it('creator earnings retain their designated currency without synthetic FX conversion', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Credit USD revenue
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 15000n, // $150.00 USD
        currency: 'USD',
        referenceId: 'ad-attr-usd-1',
      });

      // Check balance: it is stored and returned as USD, not automatically converted to RWF
      const bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.currency, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 15000n);

      // Check RWF balance: channel has 0 RWF
      const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
      assert.strictEqual(rwfBal.currency, 'RWF');
      assert.strictEqual(rwfBal.availableBalanceCents, 0n);
    });
  });

  // =========================================================================
  // 14. Additional Currencies, Exact Decimal Parsing & Serialization
  // =========================================================================
  describe('14. Additional Currencies, Decimal Parsing & Serialization', () => {
    it('supports EUR and GBP as two-decimal currencies and UGX/JPY as zero-decimal', () => {
      const eur = getCurrencyMetadata('EUR');
      assert.strictEqual(eur.decimals, 2);
      assert.strictEqual(eur.isZeroDecimal, false);
      assert.strictEqual(formatMonetaryAmount(2550n, 'EUR'), '€25.50');

      const gbp = getCurrencyMetadata('GBP');
      assert.strictEqual(gbp.decimals, 2);
      assert.strictEqual(formatMonetaryAmount(999n, 'GBP'), '£9.99');

      const ugx = getCurrencyMetadata('UGX');
      assert.strictEqual(ugx.decimals, 0);
      assert.strictEqual(ugx.isZeroDecimal, true);
      assert.strictEqual(formatMonetaryAmount(50000n, 'UGX'), '50,000 UGX');

      const jpy = getCurrencyMetadata('JPY');
      assert.strictEqual(jpy.decimals, 0);
      assert.strictEqual(jpy.isZeroDecimal, true);
      assert.strictEqual(formatMonetaryAmount(1500n, 'JPY'), '1,500 JPY');
    });

    it('parses decimal strings to minor units without floating-point math', () => {
      // USD $123.45 -> 12345n
      assert.strictEqual(parseDecimalStringToMinorUnits('123.45', 'USD'), 12345n);
      // USD $0.05 -> 5n
      assert.strictEqual(parseDecimalStringToMinorUnits('0.05', 'USD'), 5n);
      // RWF 5000 -> 5000n
      assert.strictEqual(parseDecimalStringToMinorUnits('5000', 'RWF'), 5000n);
      // Negative amount
      assert.strictEqual(parseDecimalStringToMinorUnits('-50.25', 'USD'), -5025n);
    });

    it('rejects fractions for zero-decimal currencies like RWF', () => {
      assert.throws(
        () => parseDecimalStringToMinorUnits('5000.50', 'RWF'),
        (err: unknown) => {
          assert(err instanceof InvalidExchangeRateError);
          assert.match(err.message, /zero-decimal currency/);
          return true;
        }
      );
    });

    it('rejects fractional precision exceeding currency scale', () => {
      // USD only allows 2 decimal places; 3 places (12.345) must be rejected
      assert.throws(
        () => parseDecimalStringToMinorUnits('12.345', 'USD'),
        (err: unknown) => {
          assert(err instanceof InvalidExchangeRateError);
          assert.match(err.message, /exceeds allowed 2 decimal places/);
          return true;
        }
      );
    });

    it('converts minor units back to exact decimal string', () => {
      assert.strictEqual(convertMinorUnitsToDecimalString(12345n, 'USD'), '123.45');
      assert.strictEqual(convertMinorUnitsToDecimalString(5n, 'USD'), '0.05');
      assert.strictEqual(convertMinorUnitsToDecimalString(5000n, 'RWF'), '5000');
      assert.strictEqual(convertMinorUnitsToDecimalString(-7550n, 'EUR'), '-75.50');
    });

    it('safely serializes monetary values with scale metadata', () => {
      const val = createMonetaryValue(5000n, 'USD');
      const serialized = serializeMonetaryValue(val);
      assert.strictEqual(serialized.amountUnits, '5000');
      assert.strictEqual(serialized.currency, 'USD');
      assert.strictEqual(serialized.scale, 2);
      assert.strictEqual(serialized.decimalAmount, '50.00');
      assert.strictEqual(serialized.formatted, '$50.00');
    });

    it('handles large monetary amounts safely without numeric overflow', () => {
      // 50 billion USD cents = $500,000,000.00
      const largeUnits = 50_000_000_000n;
      const formatted = formatMonetaryAmount(largeUnits, 'USD');
      assert.strictEqual(formatted, '$500,000,000.00');

      const decimalStr = convertMinorUnitsToDecimalString(largeUnits, 'USD');
      assert.strictEqual(decimalStr, '500000000.00');
      assert.strictEqual(parseDecimalStringToMinorUnits(decimalStr, 'USD'), largeUnits);
    });
  });

  // =========================================================================
  // 15. Advanced Wallet Isolation, Negative Adjustments & Escrow Lifecycles
  // =========================================================================
  describe('15. Advanced Wallet Isolation, Negative Adjustments & Escrow Lifecycles', () => {
    it('applies negative adjustments in USD without affecting RWF balance', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Seed channel with 20000 USD cents ($200.00) and 50000 RWF
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 20000n,
        currency: 'USD',
        referenceId: 'seed-usd',
      });
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 50000n,
        currency: 'RWF',
        referenceId: 'seed-rwf',
      });

      // Apply clawback/adjustment of 5000 USD cents ($50.00)
      const adj = await ledger.recordAdjustmentOrReversal({
        channelId: TEST_CHANNEL_ID,
        deltaCents: -5000n,
        currency: 'USD',
        referenceId: 'clawback:chargeback-1',
      });
      assert.strictEqual(adj.entry.currency, 'USD');
      assert.strictEqual(adj.entry.balanceAfterCents, 15000n);

      // USD balance should now be 15000
      const usdBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(usdBal.availableBalanceCents, 15000n);

      // RWF balance must remain exactly 50000
      const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
      assert.strictEqual(rwfBal.availableBalanceCents, 50000n);
    });

    it('manages escrow hold, release and forfeiture lifecycle in USD', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Channel has $300.00 USD
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 30000n,
        currency: 'USD',
        referenceId: 'credit-escrow-test',
      });

      // Place escrow hold for $100.00
      const claimId = 'claim-usd-888';
      await ledger.placeEscrowHold({
        channelId: TEST_CHANNEL_ID,
        amountCents: 10000n,
        claimId,
        currency: 'USD',
      });

      let bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 20000n);
      assert.strictEqual(bal.heldEscrowCents, 10000n);

      // Release escrow hold back to creator
      await ledger.releaseEscrowHold({
        channelId: TEST_CHANNEL_ID,
        amountCents: 10000n,
        claimId,
        currency: 'USD',
      });

      bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 30000n);
      assert.strictEqual(bal.heldEscrowCents, 0n);

      // Place another hold for $50.00 and forfeit it
      const claimId2 = 'claim-usd-999';
      await ledger.placeEscrowHold({
        channelId: TEST_CHANNEL_ID,
        amountCents: 5000n,
        claimId: claimId2,
        currency: 'USD',
      });

      bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 25000n);
      assert.strictEqual(bal.heldEscrowCents, 5000n);

      // Forfeit escrow hold (transferred to claimant - creator does NOT get balance back)
      await ledger.forfeitEscrowHold({
        channelId: TEST_CHANNEL_ID,
        claimId: claimId2,
        currency: 'USD',
      });

      bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
      assert.strictEqual(bal.availableBalanceCents, 25000n);
      assert.strictEqual(bal.heldEscrowCents, 0n);
    });

    it('rejects cross-currency payout reversal', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      // Create USD balance and reserve payout in USD
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 10000n,
        currency: 'USD',
        referenceId: 'credit-payout-rev-test',
      });

      const payoutId = 'payout-cross-curr-1';
      await ledger.reservePayout({
        channelId: TEST_CHANNEL_ID,
        amountCents: 5000n,
        payoutId,
        currency: 'USD',
      });

      // Attempting to fail and reverse in RWF must throw CurrencyMismatchError
      await assert.rejects(
        () =>
          ledger.failAndReversePayout({
            channelId: TEST_CHANNEL_ID,
            payoutId,
            currency: 'RWF',
          }),
        (err: unknown) => {
          assert(err instanceof CurrencyMismatchError);
          return true;
        }
      );
    });

    it('rejects duplicate transaction reference IDs across all transactions', async () => {
      const repo = new InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
      const ledger = new WalletLedgerService(repo);

      const first = await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 1000n,
        currency: 'USD',
        referenceId: 'unique-ref-xyz',
      });
      assert.strictEqual(first.duplicate, false);

      // Idempotent duplicate returns existing without mutating balance
      const second = await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 1000n,
        currency: 'USD',
        referenceId: 'unique-ref-xyz',
      });
      assert.strictEqual(second.duplicate, true);
      assert.strictEqual(second.entry.id, first.entry.id);
    });
  });

  // =========================================================================
  // 16. Provider Settlement Multi-Currency Scenarios & Reporting
  // =========================================================================
  describe('16. Provider Settlement Multi-Currency Scenarios & Reporting', () => {
    it('records USD provider settlement received as RWF with exact bank conversion evidence', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      // Ingest USD 1,000.00 gross revenue report from Google AdSense
      const { settlement } = await settlementService.ingestProviderSettlement({
        provider: 'GOOGLE_ADSENSE',
        providerSettlementRef: 'ADSENSE-2026-11-USD',
        periodMonth: '2026-11',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: 100000n, // $1,000.00 (100,000 cents)
        providerFeeUnits: 2000n,            // $20.00 fee
        invalidTrafficDeductionUnits: 1000n,// $10.00 IVT
      });

      assert.strictEqual(settlement.netSettlementAmountUnits, 97000n); // $970.00 net
      assert.strictEqual(settlement.originalSettlementCurrency, 'USD');

      // Bank receives funds in RWF after conversion:
      // Rate: 1 USD = 1350 RWF (Numerator: 1350, Denominator: 100 cents)
      // Expected RWF = (97,000 * 1350) / 100 = 1,309,500 RWF
      const confirmed = await settlementService.confirmSettlementReceipt({
        settlementId: settlement.settlementId,
        actualReceivedAmountUnits: 1309500n,
        actualReceivedCurrency: 'RWF',
        supportingEvidenceRef: 'BANK-BK-SWIFT-20261126-001',
        actualConversion: {
          sourceCurrency: 'USD',
          sourceAmountUnits: 97000n,
          destinationCurrency: 'RWF',
          destinationAmountUnits: 1309500n,
          actualExchangeRate: '1350.000000',
          rateNumerator: 1350n,
          rateDenominator: 100n,
          rateDirection: 'USD_TO_RWF',
          conversionTimestamp: new Date(),
          conversionSource: 'Bank of Kigali Treasury',
          conversionFeeUnits: 0n,
          conversionFeeCurrency: 'RWF',
          externalTransactionRef: 'SWIFT-MT103-BK-99120',
          supportingEvidenceRef: 'BK-CREDIT-ADVICE-99120',
        },
      });

      assert.strictEqual(confirmed.settlementStatus, 'CONVERTED');
      assert.strictEqual(confirmed.actualReceivedCurrency, 'RWF');
      assert.strictEqual(confirmed.actualReceivedAmountUnits, 1309500n);

      // Produces complete executive settlement report preserving both currencies
      const report = await settlementService.getSettlementReconciliationReport(settlement.settlementId);
      assert.strictEqual(report.originalSettlement.currency, 'USD');
      assert.strictEqual(report.originalSettlement.netSettlementAmountUnits, '97000');
      assert.strictEqual(report.actualReceipt?.currency, 'RWF');
      assert.strictEqual(report.actualReceipt?.amountUnits, '1309500');
      assert.strictEqual(report.conversion?.actualExchangeRate, '1350.000000');
      assert.strictEqual(report.conversion?.conversionSource, 'Bank of Kigali Treasury');
      assert.strictEqual(report.lifecycle.isAllocatable, true);
    });

    it('rejects foreign currency receipt when actual conversion evidence is omitted', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      const { settlement } = await settlementService.ingestProviderSettlement({
        provider: 'APPLOVIN',
        providerSettlementRef: 'APPLOVIN-EUR-01',
        periodMonth: '2026-11',
        settlementCurrency: 'EUR',
        reportedGrossRevenueUnits: 50000n, // €500.00
      });

      // Confirm receipt in USD without actual conversion evidence -> MUST throw
      await assert.rejects(
        () =>
          settlementService.confirmSettlementReceipt({
            settlementId: settlement.settlementId,
            actualReceivedAmountUnits: 54000n, // $540.00
            actualReceivedCurrency: 'USD',
            supportingEvidenceRef: 'BANK-SLIP-01',
          }),
        (err: unknown) => {
          assert(err instanceof MissingConversionEvidenceError);
          assert.match(err.message, /Never invent exchange rates/);
          return true;
        }
      );
    });

    it('rejects unsupported currency code during settlement ingestion', async () => {
      const repo = new InMemoryProviderSettlementRepository();
      const settlementService = new ProviderSettlementService(repo);

      await assert.rejects(
        () =>
          settlementService.ingestProviderSettlement({
            provider: 'UNKNOWN_NETWORK',
            providerSettlementRef: 'REF-001',
            periodMonth: '2026-11',
            settlementCurrency: 'XYZ',
            reportedGrossRevenueUnits: 1000n,
          }),
        (err: unknown) => {
          assert(err instanceof InvalidCurrencyError);
          return true;
        }
      );
    });
  });

  // =========================================================================
  // 17. Phase 6C.1 Hardening: Reconciliation Isolation, Clawbacks, HTTP 400 & Notifications
  // =========================================================================
  describe('17. Phase 6C.1 Hardening & Integration Regression Coverage', () => {
    const activeServers: Server[] = [];

    afterEach(async () => {
      await Promise.all(
        activeServers.splice(0).map(
          (server) =>
            new Promise<void>((resolve, reject) => {
              server.close((err) => (err ? reject(err) : resolve()));
            })
        )
      );
    });

    it('defaults empty creator wallet lookup to USD without inventing RWF rows', async () => {
      const ledgerRepo = new InMemoryWalletLedgerRepository();
      const ledgerService = new WalletLedgerService(ledgerRepo);

      const emptyDerived = deriveChannelBalanceFromEntries(TEST_CHANNEL_ID, []);
      assert.strictEqual(emptyDerived.currency, 'USD');
      assert.strictEqual(emptyDerived.availableBalanceCents, 0n);

      const balance = await ledgerService.getChannelBalance(TEST_CHANNEL_ID);
      assert.strictEqual(balance.currency, 'USD');
      assert.strictEqual(balance.availableBalanceCents, 0n);
    });

    it('isolates USD and RWF metrics in summaryByCurrency and detects CURRENCY_MISMATCH', async () => {
      const reconRepo = new InMemoryFinancialReconciliationRepository();
      const ledgerRepo = new InMemoryWalletLedgerRepository();
      const ledger = new WalletLedgerService(ledgerRepo);

      // Balanced USD & RWF attribution lines and wallet credits for same channel
      const usdCredit = await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 5500n, // $55.00
        referenceId: 'attr:USD:rep-usd-1',
        currency: 'USD',
      });
      const rwfCredit = await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 75000n, // 75,000 RWF
        referenceId: 'attr:RWF:rep-rwf-1',
        currency: 'RWF',
      });

      reconRepo.channelIds = [TEST_CHANNEL_ID];
      reconRepo.walletTransactions = [usdCredit.entry, rwfCredit.entry];
      reconRepo.batches = [
        {
          id: 'batch-usd-1',
          monthYear: '2026-11',
          grossProviderRevenueCents: 10000n,
          platformShareCents: 4500n,
          creatorPoolCents: 5500n,
          status: 'FINALIZED',
          finalizedAt: new Date('2026-11-26T00:00:00Z'),
          currency: 'USD',
        },
        {
          id: 'batch-rwf-1',
          monthYear: '2026-11',
          grossProviderRevenueCents: 150000n,
          platformShareCents: 75000n,
          creatorPoolCents: 75000n,
          status: 'FINALIZED',
          finalizedAt: new Date('2026-11-26T00:00:00Z'),
          currency: 'RWF',
        },
      ];
      reconRepo.attributionLines = [
        {
          id: 'line-usd-1',
          reconciliationId: 'batch-usd-1',
          provider: 'GOOGLE_ADSENSE',
          periodMonth: '2026-11',
          externalReportId: 'rep-usd-1',
          videoId: TEST_VIDEO_ID,
          channelId: TEST_CHANNEL_ID,
          isShort: false,
          reportedGrossRevenueCents: 10000n,
          providerFeeCents: 0n,
          invalidTrafficDeductionCents: 0n,
          verifiedNetRevenueCents: 10000n,
          appliedCreatorShareBps: 5500,
          appliedShortsRateBps: null,
          standardCreatorShareCents: 5500n,
          creatorAttributableCents: 5500n,
          platformAttributableCents: 4500n,
          escrowWithheldCents: 0n,
          ledgerReferenceId: usdCredit.entry.referenceId,
          status: 'VERIFIED_CREDITED',
          currency: 'USD',
        },
        {
          id: 'line-rwf-1',
          reconciliationId: 'batch-rwf-1',
          provider: 'DIRECT_RW',
          periodMonth: '2026-11',
          externalReportId: 'rep-rwf-1',
          videoId: TEST_VIDEO_ID,
          channelId: TEST_CHANNEL_ID,
          isShort: false,
          reportedGrossRevenueCents: 150000n,
          providerFeeCents: 0n,
          invalidTrafficDeductionCents: 0n,
          verifiedNetRevenueCents: 150000n,
          appliedCreatorShareBps: 5000,
          appliedShortsRateBps: null,
          standardCreatorShareCents: 75000n,
          creatorAttributableCents: 75000n,
          platformAttributableCents: 75000n,
          escrowWithheldCents: 0n,
          ledgerReferenceId: rwfCredit.entry.referenceId,
          status: 'VERIFIED_CREDITED',
          currency: 'RWF',
        },
      ];
      reconRepo.escrowHolds = [
        {
          id: 'escrow-usd-1',
          videoId: TEST_VIDEO_ID,
          claimId: 'claim-usd-1',
          heldAmountCents: 1200n,
          status: 'HELD',
          createdAt: new Date(),
          currency: 'USD',
        },
        {
          id: 'escrow-rwf-1',
          videoId: TEST_VIDEO_ID,
          claimId: 'claim-rwf-1',
          heldAmountCents: 25000n,
          status: 'HELD',
          createdAt: new Date(),
          currency: 'RWF',
        },
      ];

      const auditService = new FinancialReconciliationService(reconRepo);
      const report = await auditService.auditReconciliation({ periodMonth: '2026-11' });

      assert.strictEqual(report.isBalanced, true);
      assert.strictEqual(report.discrepancies.length, 0);
      assert.strictEqual(report.summaryByCurrency?.USD?.totalCreatorAttributableCents, '5500');
      assert.strictEqual(report.summaryByCurrency?.USD?.activeEscrowHeldCents, '1200');
      assert.strictEqual(report.summaryByCurrency?.RWF?.totalCreatorAttributableCents, '75000');
      assert.strictEqual(report.summaryByCurrency?.RWF?.activeEscrowHeldCents, '25000');
      // Primary summary never sums USD + RWF together
      assert.strictEqual(report.summary.currency, 'RWF');
      assert.strictEqual(report.summary.totalCreatorAttributableCents, '75000');

      const usdFiltered = await auditService.auditReconciliation({
        periodMonth: '2026-11',
        targetCurrency: 'USD',
      });
      assert.strictEqual(usdFiltered.summary.currency, 'USD');
      assert.strictEqual(usdFiltered.summary.totalCreatorAttributableCents, '5500');
      assert.strictEqual(usdFiltered.summary.activeEscrowHeldCents, '1200');

      // Now inject a cross-currency corruption: RWF line linked to USD wallet entry
      reconRepo.attributionLines.push({
        id: 'line-mismatch-1',
        reconciliationId: 'batch-rwf-1',
        provider: 'DIRECT_RW',
        periodMonth: '2026-11',
        externalReportId: 'rep-bad-currency',
        videoId: TEST_VIDEO_ID,
        channelId: TEST_CHANNEL_ID,
        isShort: false,
        reportedGrossRevenueCents: 5500n,
        providerFeeCents: 0n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 5500n,
        appliedCreatorShareBps: 10000,
        appliedShortsRateBps: null,
        standardCreatorShareCents: 5500n,
        creatorAttributableCents: 5500n,
        platformAttributableCents: 0n,
        escrowWithheldCents: 0n,
        ledgerReferenceId: usdCredit.entry.referenceId,
        status: 'VERIFIED_CREDITED',
        currency: 'RWF',
      });

      const corruptedReport = await auditService.auditReconciliation({ periodMonth: '2026-11' });
      assert.strictEqual(corruptedReport.isBalanced, false);
      assert(
        corruptedReport.discrepancies.some((d) => d.code === 'CURRENCY_MISMATCH' && d.severity === 'CRITICAL'),
        'Expected CRITICAL CURRENCY_MISMATCH discrepancy'
      );
    });

    it('reverses credited USD attribution lines strictly within USD ledger bucket', async () => {
      const ledgerRepo = new InMemoryWalletLedgerRepository();
      const ledger = new WalletLedgerService(ledgerRepo);

      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 5500n,
        referenceId: 'attr:USD:rep-usd-reverse',
        currency: 'USD',
      });
      await ledger.creditRevenue({
        channelId: TEST_CHANNEL_ID,
        amountCents: 50000n,
        referenceId: 'attr:RWF:rep-rwf-keep',
        currency: 'RWF',
      });

      const auditEvents: any[] = [];
      const mockRepo: IRevenueAttributionRepository = {
        getShortsRateBasisPoints: async () => 3000,
        findVideoAttributionContext: async () => null,
        findMatchingTelemetryEvents: async () => [],
        findAttributionLine: async () => ({
          id: 'attr-line-usd-1',
          channelId: TEST_CHANNEL_ID,
          videoId: TEST_VIDEO_ID,
          creatorAttributableCents: 5500n,
          ledgerReferenceId: 'attr:USD:rep-usd-reverse',
          status: 'VERIFIED_CREDITED',
          currency: 'USD',
        }),
        createReconciliationRecord: async () => ({ id: 'rec-1' }),
        updateReconciliationStatus: async () => undefined,
      };

      const attributionService = new RevenueAttributionService(
        mockRepo,
        ledger,
        async (event) => {
          auditEvents.push(event);
        }
      );

      const reversal = await attributionService.reverseAttributedReportLine({
        sourceType: 'PROVIDER_ADJUSTMENT',
        provider: 'GOOGLE_ADSENSE',
        periodMonth: '2026-11',
        externalReportId: 'rep-usd-reverse',
        clawbackCents: 1500n, // $15.00
        reason: 'Post-settlement invalid traffic adjustment',
        actor: { id: 'founder-1', role: 'SUPER_ADMIN' },
      });

      assert.strictEqual(reversal.clawbackCents, 1500n);
      assert.strictEqual(reversal.duplicate, false);

      const balances = await ledger.getAllChannelBalances(TEST_CHANNEL_ID);
      assert.strictEqual(balances.USD.availableBalanceCents, 4000n); // $55.00 - $15.00 = $40.00
      assert.strictEqual(balances.RWF.availableBalanceCents, 50000n); // Unchanged
      assert.strictEqual(auditEvents[0]?.metadata?.currency, 'USD');
    });

    it('returns HTTP 400 INVALID_CURRENCY on invalid wallet and audit currency query parameters', async () => {
      const ledger = new WalletLedgerService(new InMemoryWalletLedgerRepository());
      const reconService = new FinancialReconciliationService(new InMemoryFinancialReconciliationRepository());

      const app = express();
      app.use(express.json());
      const testAuth: RequestHandler = (req, _res, next) => {
        (req as any).user = { id: 'founder-user-1', role: 'SUPER_ADMIN' };
        next();
      };
      const fakeDbClient = {
        channel: {
          findFirst: async () => ({ id: TEST_CHANNEL_ID }),
        },
      };

      app.use(
        '/api/v1/wallet',
        createWalletRouter({
          prismaClient: fakeDbClient,
          ledgerService: ledger,
          authenticateMiddleware: testAuth,
        })
      );
      app.use(
        '/api/v1/monetization',
        createRevenueReconciliationRouter(testAuth, requireSuperAdmin, {
          reconciliationService: reconService,
        })
      );

      const server = createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      activeServers.push(server);
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const balRes = await fetch(`${baseUrl}/api/v1/wallet/balance?currency=XYZ`);
      assert.strictEqual(balRes.status, 400);
      const balBody = (await balRes.json()) as { code?: string };
      assert.strictEqual(balBody.code, 'INVALID_CURRENCY');

      const ledgerRes = await fetch(`${baseUrl}/api/v1/wallet/ledger?currency=BAD`);
      assert.strictEqual(ledgerRes.status, 400);
      const ledgerBody = (await ledgerRes.json()) as { code?: string };
      assert.strictEqual(ledgerBody.code, 'INVALID_CURRENCY');

      const auditRes = await fetch(`${baseUrl}/api/v1/monetization/reconcile/audit?currency=NOPE`);
      assert.strictEqual(auditRes.status, 400);
      const auditBody = (await auditRes.json()) as { code?: string };
      assert.strictEqual(auditBody.code, 'INVALID_CURRENCY');
    });

    it('formats multi-currency notifications and emails without appending RWF to USD amounts', async () => {
      const notifyRepo = new InMemoryNotificationRepository();
      notifyRepo.seedUser('creator-usd-1', 'creator@usd.test');
      notifyRepo.seedChannel(TEST_CHANNEL_ID, 'creator-usd-1', 'Global Studio');

      const notificationService = new NotificationService(notifyRepo);
      const mockTransport = new MockEmailTransport();
      const emailDispatcher = new EmailDispatcher(mockTransport);
      const consumer = new FinancialNotificationConsumer(notificationService, emailDispatcher);

      await consumer.onFinancialEvent({
        eventId: crypto.randomUUID(),
        eventType: 'REVENUE_ATTRIBUTED',
        attributionLineId: 'attr-usd-99',
        reportId: 'rep-usd-99',
        channelId: TEST_CHANNEL_ID,
        amountCents: 15050n, // $150.50 USD
        currency: 'USD',
        provider: 'GOOGLE_ADSENSE',
        timestamp: new Date(),
      });

      await consumer.onFinancialEvent({
        eventId: crypto.randomUUID(),
        eventType: 'PAYMENT_RECEIVED',
        transactionId: 'tx-usd-1',
        channelId: TEST_CHANNEL_ID,
        payerUserId: 'creator-usd-1',
        amountCents: 2500n, // $25.00 USD
        currency: 'USD',
        provider: 'STRIPE_DIRECT',
        providerReference: 'ref-usd-1',
        timestamp: new Date(),
      });

      const list = await notificationService.listNotifications('creator-usd-1', { limit: 10 });
      assert.strictEqual(list.total, 2);
      const attrNotice = list.notifications.find((n) => n.type === 'REVENUE_ATTRIBUTED');
      const payNotice = list.notifications.find((n) => n.type === 'PAYMENT_RECEIVED');
      assert(attrNotice && attrNotice.message.includes('$150.50'));
      assert(attrNotice && !attrNotice.message.includes('RWF'));
      assert(payNotice && payNotice.message.includes('$25.00'));
      assert(payNotice && !payNotice.message.includes('RWF'));

      const sent = mockTransport.getSentEmails();
      assert.strictEqual(sent.length, 1);
      assert(sent[0].subject.includes('$25.00'));
      assert(!sent[0].subject.includes('RWF'));
    });

    it('detects reconciliation tampering, missing escrow events, webhook evidence gaps, reversal mismatches, and treasury-to-creator currency substitution', async () => {
      const reconRepo = new InMemoryFinancialReconciliationRepository();
      reconRepo.requireEventTrails = true;
      reconRepo.channelEarningsCurrencies.set(TEST_CHANNEL_ID, 'USD');

      // 1. Batch missing event trail + batch event mismatch
      reconRepo.batches.push({
        id: 'rec-missing-ev',
        monthYear: '2026-11',
        grossProviderRevenueCents: 100_00n,
        platformShareCents: 50_00n,
        creatorPoolCents: 50_00n,
        status: 'DISTRIBUTED',
        finalizedAt: new Date(),
        currency: 'USD',
      });

      // 2. Escrow hold missing event trail
      reconRepo.escrowHolds.push({
        id: 'esc-no-history',
        videoId: 'vid-1',
        claimId: 'claim-no-history',
        heldAmountCents: 50_00n,
        status: 'HELD',
        createdAt: new Date(),
        currency: 'USD',
      });

      // 3. Payment PAID missing webhook & providerRef + Refund currency mismatch + bad signature webhook
      reconRepo.paymentTransactions.push(
        {
          id: 'pt-paid-uuid',
          transactionId: 'pt-paid-1',
          kind: 'PAYMENT',
          provider: 'MTN_MOMO',
          channelId: TEST_CHANNEL_ID,
          userId: 'user-1',
          amountCents: 5000n,
          currency: 'RWF',
          status: 'PAID',
          providerReference: null,
          parentTransactionId: null,
          createdAt: new Date(),
        },
        {
          id: 'pt-refund-uuid',
          transactionId: 'pt-refund-1',
          kind: 'REFUND',
          provider: 'MTN_MOMO',
          channelId: TEST_CHANNEL_ID,
          userId: 'user-1',
          amountCents: 5000n,
          currency: 'USD', // Differs from parent RWF!
          status: 'PAID',
          providerReference: 'REF-1',
          parentTransactionId: 'pt-paid-1',
          createdAt: new Date(),
        }
      );
      reconRepo.paymentWebhookEvents.push({
        id: 'wh-bad-sig',
        provider: 'MTN_MOMO',
        webhookEventId: 'evt-bad-sig',
        providerReference: 'MOMO-X',
        paymentTransactionId: null,
        reportedStatus: 'PAID',
        signatureVerified: false,
        processedAt: new Date(),
      });

      // 4. Attribution line substituting RWF treasury FX on USD->RWF settlement for USD-designated channel
      const fxSettlementId = 'stl-usd-to-rwf-1';
      reconRepo.providerSettlements.push({
        settlementId: fxSettlementId,
        provider: 'GOOGLE_ADSENSE',
        providerSettlementRef: 'STL-FX-SUBST',
        periodMonth: '2026-11',
        originalSettlementCurrency: 'USD',
        reportedGrossRevenueUnits: 100_00n,
        providerFeeUnits: 0n,
        invalidTrafficDeductionUnits: 0n,
        netSettlementAmountUnits: 100_00n,
        settlementStatus: 'CONVERTED',
        reconciliationStatus: 'RECONCILED',
        conversionStatus: 'VERIFIED',
        actualReceivedCurrency: 'RWF',
        actualReceivedAmountUnits: 135_000n,
        actualConversion: {
          conversionId: 'conv-1',
          sourceCurrency: 'USD',
          sourceAmountUnits: 100_00n,
          destinationCurrency: 'RWF',
          destinationAmountUnits: 135_000n,
          actualExchangeRate: '1350.00',
          rateNumerator: 135_000n,
          rateDenominator: 100_00n,
          rateDirection: 'USD_TO_RWF',
          conversionTimestamp: new Date(),
          conversionSource: 'Bank of Kigali',
          conversionFeeUnits: 0n,
          conversionFeeCurrency: 'RWF',
          externalTransactionRef: 'FX-1',
          supportingEvidenceRef: 'DOC-1',
          createdAt: new Date(),
        },
        createdAt: new Date(),
      });
      reconRepo.attributionLines.push({
        id: 'attr-sub-1',
        reconciliationId: 'rec-missing-ev',
        providerSettlementId: fxSettlementId,
        provider: 'GOOGLE_ADSENSE',
        periodMonth: '2026-11',
        externalReportId: 'ext-sub-1',
        videoId: 'vid-1',
        channelId: TEST_CHANNEL_ID,
        isShort: false,
        reportedGrossRevenueCents: 135_000n,
        providerFeeCents: 0n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 135_000n,
        appliedCreatorShareBps: 5000,
        appliedShortsRateBps: null,
        standardCreatorShareCents: 67_500n,
        creatorAttributableCents: 67_500n,
        platformAttributableCents: 67_500n,
        escrowWithheldCents: 0n,
        ledgerReferenceId: null,
        status: 'VERIFIED_ZERO_NET',
        currency: 'RWF',
      });

      const auditService = new FinancialReconciliationService(reconRepo);
      const report = await auditService.auditReconciliation({ periodMonth: '2026-11' });
      const codes = new Set(report.discrepancies.map((d) => d.code));

      assert.strictEqual(report.isBalanced, false);
      assert(codes.has('RECONCILIATION_EVENT_MISSING'));
      assert(codes.has('ESCROW_EVENT_HISTORY_MISSING'));
      assert(codes.has('PAYMENT_EVIDENCE_MISSING'));
      assert(codes.has('REVERSAL_CURRENCY_MISMATCH'));
      assert(codes.has('PAYMENT_WEBHOOK_CONFLICT'));
      assert(codes.has('CREATOR_CURRENCY_MISMATCH'));
      assert(codes.has('TREASURY_TO_CREATOR_CURRENCY_SUBSTITUTION'));
    });
  });
});
