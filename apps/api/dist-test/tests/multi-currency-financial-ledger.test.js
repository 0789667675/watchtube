"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_http_1 = require("node:http");
const express_1 = __importDefault(require("express"));
const node_test_1 = require("node:test");
const currencies_1 = require("../src/services/finance/currencies");
const ledger_service_1 = require("../src/services/finance/ledger.service");
const revenueAttribution_1 = require("../src/services/advertising/revenueAttribution");
const reconciliation_service_1 = require("../src/services/finance/reconciliation.service");
const providerSettlement_service_1 = require("../src/services/advertising/providerSettlement.service");
const wallet_route_1 = require("../src/routes/wallet.route");
const monetization_route_1 = require("../src/routes/monetization.route");
const admin_1 = require("../src/middleware/admin");
const notifications_1 = require("../src/services/notifications");
const email_1 = require("../src/services/email");
const TEST_CHANNEL_ID = '99999999-9999-4999-8999-111111111111';
const TEST_CHANNEL_ID_2 = '99999999-9999-4999-8999-222222222222';
const TEST_VIDEO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
(0, node_test_1.describe)('WatchTube Phase 6C: Multi-Currency Financial Architecture and Ledger Compatibility', () => {
    // =========================================================================
    // 1. RWF Whole-Unit Representation
    // =========================================================================
    (0, node_test_1.describe)('1. RWF Whole-Unit Representation', () => {
        (0, node_test_1.it)('defines RWF as a zero-decimal whole-unit currency', () => {
            const rwfMeta = (0, currencies_1.getCurrencyMetadata)('RWF');
            strict_1.default.strictEqual(rwfMeta.code, 'RWF');
            strict_1.default.strictEqual(rwfMeta.decimals, 0);
            strict_1.default.strictEqual(rwfMeta.isZeroDecimal, true);
            strict_1.default.strictEqual(rwfMeta.symbol, 'RWF');
        });
        (0, node_test_1.it)('formats RWF amounts without dividing by 100 or producing decimals', () => {
            // 5,000 RWF must stay 5,000 RWF, NEVER divided by 100 into 50.00
            const formatted = (0, currencies_1.formatMonetaryAmount)(5000n, 'RWF');
            strict_1.default.strictEqual(formatted, '5,000 RWF');
            const formattedZero = (0, currencies_1.formatMonetaryAmount)(0n, 'RWF');
            strict_1.default.strictEqual(formattedZero, '0 RWF');
            const formattedLarge = (0, currencies_1.formatMonetaryAmount)(1250000n, 'RWF');
            strict_1.default.strictEqual(formattedLarge, '1,250,000 RWF');
        });
        (0, node_test_1.it)('creates exact monetary value preserving RWF scale 0', () => {
            const val = (0, currencies_1.createMonetaryValue)(7500n, 'RWF');
            strict_1.default.strictEqual(val.amountUnits, 7500n);
            strict_1.default.strictEqual(val.currency, 'RWF');
            strict_1.default.strictEqual(val.scale, 0);
        });
    });
    // =========================================================================
    // 2. USD Minor-Unit (Cents) Representation
    // =========================================================================
    (0, node_test_1.describe)('2. USD Minor-Unit Representation', () => {
        (0, node_test_1.it)('defines USD as default creator currency with 2 decimals (cents scale)', () => {
            strict_1.default.strictEqual(currencies_1.DEFAULT_CREATOR_CURRENCY, 'USD');
            const usdMeta = (0, currencies_1.getCurrencyMetadata)('USD');
            strict_1.default.strictEqual(usdMeta.code, 'USD');
            strict_1.default.strictEqual(usdMeta.decimals, 2);
            strict_1.default.strictEqual(usdMeta.isZeroDecimal, false);
            strict_1.default.strictEqual(usdMeta.minorUnitName, 'cent');
            strict_1.default.strictEqual(usdMeta.symbol, '$');
        });
        (0, node_test_1.it)('formats USD cents with exact two-decimal representation', () => {
            // 5000 USD cents = $50.00
            const formatted = (0, currencies_1.formatMonetaryAmount)(5000n, 'USD');
            strict_1.default.strictEqual(formatted, '$50.00');
            // 99 cents = $0.99
            const formattedCents = (0, currencies_1.formatMonetaryAmount)(99n, 'USD');
            strict_1.default.strictEqual(formattedCents, '$0.99');
            // 5 cents = $0.05
            const formattedSmall = (0, currencies_1.formatMonetaryAmount)(5n, 'USD');
            strict_1.default.strictEqual(formattedSmall, '$0.05');
            // 0 cents = $0.00
            const formattedZero = (0, currencies_1.formatMonetaryAmount)(0n, 'USD');
            strict_1.default.strictEqual(formattedZero, '$0.00');
        });
        (0, node_test_1.it)('creates exact monetary value preserving USD scale 2', () => {
            const val = (0, currencies_1.createMonetaryValue)(2500n, 'USD');
            strict_1.default.strictEqual(val.amountUnits, 2500n);
            strict_1.default.strictEqual(val.currency, 'USD');
            strict_1.default.strictEqual(val.scale, 2);
        });
    });
    // =========================================================================
    // 3. Currency Mismatch Rejection
    // =========================================================================
    (0, node_test_1.describe)('3. Currency Mismatch Rejection', () => {
        (0, node_test_1.it)('assertMatchingCurrencies throws CurrencyMismatchError when comparing different currencies', () => {
            strict_1.default.throws(() => (0, currencies_1.assertMatchingCurrencies)('USD', 'RWF', 'payout reservation'), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.CurrencyMismatchError);
                strict_1.default.strictEqual(err.code, 'CURRENCY_MISMATCH');
                strict_1.default.match(err.message, /USD/);
                strict_1.default.match(err.message, /RWF/);
                return true;
            });
        });
        (0, node_test_1.it)('rejects unsupported currency codes with InvalidCurrencyError', () => {
            strict_1.default.throws(() => (0, currencies_1.normalizeAndValidateCurrency)('BTC'), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.InvalidCurrencyError);
                strict_1.default.strictEqual(err.code, 'INVALID_CURRENCY');
                return true;
            });
        });
        (0, node_test_1.it)('accepts valid supported currencies case-insensitively and normalizes to uppercase', () => {
            strict_1.default.strictEqual((0, currencies_1.normalizeAndValidateCurrency)('usd'), 'USD');
            strict_1.default.strictEqual((0, currencies_1.normalizeAndValidateCurrency)('rwf'), 'RWF');
            strict_1.default.strictEqual((0, currencies_1.normalizeAndValidateCurrency)('eur'), 'EUR');
        });
    });
    // =========================================================================
    // 4. Preventing USD and RWF Balances from Being Combined
    // =========================================================================
    (0, node_test_1.describe)('4. Preventing USD and RWF Balances from Being Combined', () => {
        (0, node_test_1.it)('deriveChannelBalanceFromEntries isolates balances strictly by target currency', () => {
            const entries = [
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
            const usdBalance = (0, ledger_service_1.deriveChannelBalanceFromEntries)(TEST_CHANNEL_ID, entries, 'USD');
            strict_1.default.strictEqual(usdBalance.currency, 'USD');
            strict_1.default.strictEqual(usdBalance.totalEarnedCents, 10000n);
            strict_1.default.strictEqual(usdBalance.pendingPayoutCents, 2000n);
            strict_1.default.strictEqual(usdBalance.availableBalanceCents, 8000n);
            // Query RWF balance -> must only sum RWF entries
            const rwfBalance = (0, ledger_service_1.deriveChannelBalanceFromEntries)(TEST_CHANNEL_ID, entries, 'RWF');
            strict_1.default.strictEqual(rwfBalance.currency, 'RWF');
            strict_1.default.strictEqual(rwfBalance.totalEarnedCents, 75000n);
            strict_1.default.strictEqual(rwfBalance.pendingPayoutCents, 0n);
            strict_1.default.strictEqual(rwfBalance.availableBalanceCents, 75000n);
            // Verify that USD cents and RWF whole units were NEVER summed together
            strict_1.default.notStrictEqual(usdBalance.availableBalanceCents, 83000n);
            strict_1.default.notStrictEqual(rwfBalance.availableBalanceCents, 83000n);
        });
        (0, node_test_1.it)('deriveAllChannelBalancesFromEntries outputs separate balances per currency', () => {
            const entries = [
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
            const allBalances = (0, ledger_service_1.deriveAllChannelBalancesFromEntries)(TEST_CHANNEL_ID, entries);
            const usd = allBalances.USD;
            const rwf = allBalances.RWF;
            (0, strict_1.default)(usd, 'USD balance record must exist');
            (0, strict_1.default)(rwf, 'RWF balance record must exist');
            strict_1.default.strictEqual(usd.availableBalanceCents, 5000n);
            strict_1.default.strictEqual(rwf.availableBalanceCents, 200000n);
        });
    });
    // =========================================================================
    // 5. Creator Wallet Balance Isolation by Currency
    // =========================================================================
    (0, node_test_1.describe)('5. Creator Wallet Balance Isolation via WalletLedgerService', () => {
        (0, node_test_1.it)('maintains strict concurrency isolation for channels with multiple currencies', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            strict_1.default.strictEqual(usdBal.currency, 'USD');
            strict_1.default.strictEqual(usdBal.availableBalanceCents, 10000n);
            // Query RWF
            const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
            strict_1.default.strictEqual(rwfBal.currency, 'RWF');
            strict_1.default.strictEqual(rwfBal.availableBalanceCents, 500000n);
            // Reserve USD payout of 4,000 cents
            const reservation = await ledger.reservePayout({
                channelId: TEST_CHANNEL_ID,
                amountCents: 4000n,
                currency: 'USD',
                payoutId: 'payout-usd-1',
            });
            strict_1.default.strictEqual(reservation.entry.currency, 'USD');
            strict_1.default.strictEqual(reservation.balanceAfterCents, 6000n);
            // Available USD drops to 6,000 cents; RWF remains untouched at 500,000
            const usdAfter = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            const rwfAfter = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
            strict_1.default.strictEqual(usdAfter.availableBalanceCents, 6000n);
            strict_1.default.strictEqual(usdAfter.pendingPayoutCents, 4000n);
            strict_1.default.strictEqual(rwfAfter.availableBalanceCents, 500000n);
            strict_1.default.strictEqual(rwfAfter.pendingPayoutCents, 0n);
        });
        (0, node_test_1.it)('rejects payout reservation exceeding currency-specific available balance', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            await strict_1.default.rejects(() => ledger.reservePayout({
                channelId: TEST_CHANNEL_ID,
                amountCents: 5000n, // $50.00
                currency: 'USD',
                payoutId: 'payout-fail-1',
            }), (err) => {
                (0, strict_1.default)(err instanceof ledger_service_1.InsufficientFundsError);
                strict_1.default.strictEqual(err.currency, 'USD');
                strict_1.default.strictEqual(err.availableBalanceCents, 100n);
                strict_1.default.strictEqual(err.requestedCents, 5000n);
                return true;
            });
        });
    });
    // =========================================================================
    // 6. Revenue Attribution and Conservation in Each Currency
    // =========================================================================
    (0, node_test_1.describe)('6. Revenue Attribution and Conservation in Each Currency', () => {
        const standardPolicy = {
            creatorShareBasisPoints: 5500, // 55%
        };
        (0, node_test_1.it)('conserves revenue allocation exactly in USD minor units (cents)', () => {
            const verifiedUsd = {
                stage: 'VERIFIED_REVENUE',
                verifiedStatus: 'VERIFIED',
                matchedTelemetryEventIds: ['evt-usd-1'],
                externalReportId: 'rep-usd-100',
                videoId: TEST_VIDEO_ID,
                channelId: TEST_CHANNEL_ID,
                provider: 'GOOGLE_AD_MANAGER',
                periodMonth: '2026-03',
                reportedGrossRevenueCents: 10000n, // $100.00
                providerFeeCents: 1500n, // $15.00
                invalidTrafficDeductionCents: 500n, // $5.00
                verifiedNetRevenueCents: 8000n, // $80.00 net
                currency: 'USD',
                isShort: false,
                hasActiveEscrowHold: false,
            };
            const allocation = (0, revenueAttribution_1.computeRevenueAllocation)({
                verified: verifiedUsd,
                policy: standardPolicy,
                shortsRateBasisPoints: 3000,
            });
            strict_1.default.strictEqual(allocation.currency, 'USD');
            strict_1.default.strictEqual(allocation.verifiedNetRevenueCents, 8000n);
            // 55% of 8000 = 4400 cents ($44.00)
            strict_1.default.strictEqual(allocation.creatorAttributableCents, 4400n);
            // 45% of 8000 = 3600 cents ($36.00)
            strict_1.default.strictEqual(allocation.platformAttributableCents, 3600n);
            strict_1.default.strictEqual(allocation.escrowWithheldCents, 0n);
            // STRICT CONSERVATION INVARIANT
            const totalAllocated = allocation.creatorAttributableCents +
                allocation.platformAttributableCents +
                allocation.escrowWithheldCents;
            strict_1.default.strictEqual(totalAllocated, verifiedUsd.verifiedNetRevenueCents);
        });
        (0, node_test_1.it)('conserves revenue allocation exactly in RWF whole units', () => {
            const verifiedRwf = {
                stage: 'VERIFIED_REVENUE',
                verifiedStatus: 'VERIFIED',
                matchedTelemetryEventIds: ['evt-rwf-1'],
                externalReportId: 'rep-rwf-100',
                videoId: TEST_VIDEO_ID,
                channelId: TEST_CHANNEL_ID,
                provider: 'LOCAL_AD_EXCHANGE',
                periodMonth: '2026-03',
                reportedGrossRevenueCents: 1000000n, // 1,000,000 RWF
                providerFeeCents: 100000n, // 100,000 RWF
                invalidTrafficDeductionCents: 50000n, // 50,000 RWF
                verifiedNetRevenueCents: 850000n, // 850,000 RWF net
                currency: 'RWF',
                isShort: false,
                hasActiveEscrowHold: false,
            };
            const allocation = (0, revenueAttribution_1.computeRevenueAllocation)({
                verified: verifiedRwf,
                policy: standardPolicy,
                shortsRateBasisPoints: 3000,
            });
            strict_1.default.strictEqual(allocation.currency, 'RWF');
            strict_1.default.strictEqual(allocation.verifiedNetRevenueCents, 850000n);
            // 55% of 850,000 = 467,500 RWF
            strict_1.default.strictEqual(allocation.creatorAttributableCents, 467500n);
            // 45% of 850,000 = 382,500 RWF
            strict_1.default.strictEqual(allocation.platformAttributableCents, 382500n);
            strict_1.default.strictEqual(allocation.escrowWithheldCents, 0n);
            // STRICT CONSERVATION INVARIANT
            const totalAllocated = allocation.creatorAttributableCents +
                allocation.platformAttributableCents +
                allocation.escrowWithheldCents;
            strict_1.default.strictEqual(totalAllocated, verifiedRwf.verifiedNetRevenueCents);
        });
        (0, node_test_1.it)('conserves revenue when active escrow hold is placed', () => {
            const verifiedEscrowUsd = {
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
            const allocation = (0, revenueAttribution_1.computeRevenueAllocation)({
                verified: verifiedEscrowUsd,
                policy: standardPolicy,
                shortsRateBasisPoints: 3000,
            });
            strict_1.default.strictEqual(allocation.creatorAttributableCents, 0n);
            strict_1.default.strictEqual(allocation.escrowWithheldCents, 2475n); // 55% held in escrow
            strict_1.default.strictEqual(allocation.platformAttributableCents, 2025n); // 45% platform
            // Conservation invariant must hold
            strict_1.default.strictEqual(allocation.creatorAttributableCents +
                allocation.platformAttributableCents +
                allocation.escrowWithheldCents, 4500n);
        });
    });
    // =========================================================================
    // 7. Provider Settlement Replay / Idempotency
    // =========================================================================
    (0, node_test_1.describe)('7. Provider Settlement Replay and Idempotency', () => {
        (0, node_test_1.it)('ingests settlement idempotently on replay without duplicate records', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
            const input = {
                provider: 'GOOGLE_AD_MANAGER',
                providerSettlementRef: 'GAM-SETTLE-2026-03',
                periodMonth: '2026-03',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: 500000n, // $5,000.00
                providerFeeUnits: 50000n, // $500.00
                invalidTrafficDeductionUnits: 10000n, // $100.00
                supportingEvidenceRef: 'GAM-STATEMENT-HASH-12345',
            };
            // First ingestion
            const { settlement: initial } = await settlementService.ingestProviderSettlement(input);
            strict_1.default.strictEqual(initial.settlementStatus, 'ESTIMATED');
            strict_1.default.strictEqual(initial.netSettlementAmountUnits, 440000n);
            // Replay identical settlement report
            const { settlement: replay } = await settlementService.ingestProviderSettlement(input);
            strict_1.default.strictEqual(replay.settlementId, initial.settlementId);
            strict_1.default.strictEqual(replay.netSettlementAmountUnits, initial.netSettlementAmountUnits);
            // Verify repository only has 1 record
            const allSettlements = await repo.listSettlements({ provider: 'GOOGLE_AD_MANAGER' });
            strict_1.default.strictEqual(allSettlements.length, 1);
        });
    });
    // =========================================================================
    // 8. Different Providers Using Different Settlement Currencies
    // =========================================================================
    (0, node_test_1.describe)('8. Multi-Provider Settlement Currency Preservation', () => {
        (0, node_test_1.it)('preserves native currencies across different advertising providers', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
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
            strict_1.default.strictEqual(usdSettlement.originalSettlementCurrency, 'USD');
            strict_1.default.strictEqual(usdSettlement.netSettlementAmountUnits, 830000n);
            strict_1.default.strictEqual(rwfSettlement.originalSettlementCurrency, 'RWF');
            strict_1.default.strictEqual(rwfSettlement.netSettlementAmountUnits, 7100000n);
            // Verify neither currency was forcefully transformed
            strict_1.default.notStrictEqual(rwfSettlement.originalSettlementCurrency, 'USD');
            strict_1.default.notStrictEqual(usdSettlement.originalSettlementCurrency, 'RWF');
        });
    });
    // =========================================================================
    // 9. Actual Conversion Records and Fee Handling
    // =========================================================================
    (0, node_test_1.describe)('9. Actual Conversion Records and Fee Handling', () => {
        (0, node_test_1.it)('records verifiable bank conversion evidence with exact integer rate and fees', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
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
            strict_1.default.strictEqual(settlement.netSettlementAmountUnits, 100000n);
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
            strict_1.default.strictEqual(confirmed.settlementStatus, 'CONVERTED');
            strict_1.default.strictEqual(confirmed.actualReceivedCurrency, 'USD');
            strict_1.default.strictEqual(confirmed.actualReceivedAmountUnits, 107000n);
            (0, strict_1.default)(confirmed.actualConversion);
            strict_1.default.strictEqual(confirmed.actualConversion.conversionSource, 'Bank of Kigali FX Desk');
            strict_1.default.strictEqual(confirmed.actualConversion.conversionFeeUnits, 1500n);
            strict_1.default.strictEqual(confirmed.actualConversion.conversionFeeCurrency, 'USD');
            // Prepare for allocation -> currency must now be the converted USD
            const allocPrep = await settlementService.prepareSettlementForAllocation(settlement.settlementId);
            strict_1.default.strictEqual(allocPrep.allocationCurrency, 'USD');
            strict_1.default.strictEqual(allocPrep.netAllocatableAmountUnits, 107000n);
        });
    });
    // =========================================================================
    // 10. Missing Exchange-Rate Evidence Rejection
    // =========================================================================
    (0, node_test_1.describe)('10. Missing Exchange-Rate Evidence Rejection', () => {
        (0, node_test_1.it)('throws MissingConversionEvidenceError when received currency differs from settlement without conversion evidence', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
            const { settlement } = await settlementService.ingestProviderSettlement({
                provider: 'GLOBAL_NETWORK',
                providerSettlementRef: 'GN-SETTLE-002',
                periodMonth: '2026-03',
                settlementCurrency: 'EUR',
                reportedGrossRevenueUnits: 50000n,
            });
            // Receipt in USD with NO actualConversion payload
            await strict_1.default.rejects(() => settlementService.confirmSettlementReceipt({
                settlementId: settlement.settlementId,
                actualReceivedAmountUnits: 54000n,
                actualReceivedCurrency: 'USD',
                supportingEvidenceRef: 'BANK-CREDIT-ADVICE-01',
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.MissingConversionEvidenceError);
                strict_1.default.match(err.message, /Never invent exchange rates/);
                return true;
            });
        });
        (0, node_test_1.it)('rejects invalid or non-positive exchange rates in conversion evidence', () => {
            strict_1.default.throws(() => (0, currencies_1.validateAndCreateConversionEvidence)({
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
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.InvalidExchangeRateError);
                return true;
            });
        });
    });
    // =========================================================================
    // 11. Payout and Reversal Currency Consistency
    // =========================================================================
    (0, node_test_1.describe)('11. Payout and Reversal Currency Consistency', () => {
        (0, node_test_1.it)('reverses failed payout preserving the exact currency without currency mutation', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            strict_1.default.strictEqual(bal.availableBalanceCents, 15000n);
            strict_1.default.strictEqual(bal.pendingPayoutCents, 5000n);
            // Attempting to finalize or reverse with mismatching currency ('RWF') throws CurrencyMismatchError
            await strict_1.default.rejects(() => ledger.failAndReversePayout({
                channelId: TEST_CHANNEL_ID,
                currency: 'RWF', // MISMATCH!
                payoutId: 'payout-rev-test',
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.CurrencyMismatchError);
                return true;
            });
            // Reversing with matching currency ('USD') succeeds and restores available balance
            await ledger.failAndReversePayout({
                channelId: TEST_CHANNEL_ID,
                currency: 'USD',
                payoutId: 'payout-rev-test',
            });
            bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(bal.availableBalanceCents, 20000n);
            strict_1.default.strictEqual(bal.pendingPayoutCents, 0n);
        });
    });
    // =========================================================================
    // 12. Historical Transaction Compatibility
    // =========================================================================
    (0, node_test_1.describe)('12. Historical Transaction Compatibility', () => {
        (0, node_test_1.it)('treats legacy entries without explicit currency as RWF scale 0', () => {
            const legacyEntries = [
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
            const bal = (0, ledger_service_1.deriveChannelBalanceFromEntries)(TEST_CHANNEL_ID, legacyEntries);
            strict_1.default.strictEqual(bal.currency, currencies_1.DEFAULT_LEGACY_CURRENCY);
            strict_1.default.strictEqual(bal.totalEarnedCents, 45000n);
            strict_1.default.strictEqual(bal.pendingPayoutCents, 15000n);
            strict_1.default.strictEqual(bal.availableBalanceCents, 30000n);
            // Verify that formatting legacy balance does NOT divide by 100
            const formatted = (0, currencies_1.formatMonetaryAmount)(bal.availableBalanceCents, bal.currency);
            strict_1.default.strictEqual(formatted, '30,000 RWF');
        });
    });
    // =========================================================================
    // 13. No Automatic Currency Conversion
    // =========================================================================
    (0, node_test_1.describe)('13. No Automatic Currency Conversion Policy', () => {
        (0, node_test_1.it)('strictly forbids allocating estimated provider earnings without confirmed settlement', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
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
            await strict_1.default.rejects(() => settlementService.prepareSettlementForAllocation(settlement.settlementId), (err) => {
                (0, strict_1.default)(err instanceof providerSettlement_service_1.ProviderSettlementError);
                strict_1.default.strictEqual(err.code, 'ESTIMATED_REVENUE_NOT_ALLOCATABLE');
                strict_1.default.match(err.message, /Estimated provider earnings cannot be treated as money received/);
                return true;
            });
        });
        (0, node_test_1.it)('creator earnings retain their designated currency without synthetic FX conversion', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
            // Credit USD revenue
            await ledger.creditRevenue({
                channelId: TEST_CHANNEL_ID,
                amountCents: 15000n, // $150.00 USD
                currency: 'USD',
                referenceId: 'ad-attr-usd-1',
            });
            // Check balance: it is stored and returned as USD, not automatically converted to RWF
            const bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(bal.currency, 'USD');
            strict_1.default.strictEqual(bal.availableBalanceCents, 15000n);
            // Check RWF balance: channel has 0 RWF
            const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
            strict_1.default.strictEqual(rwfBal.currency, 'RWF');
            strict_1.default.strictEqual(rwfBal.availableBalanceCents, 0n);
        });
    });
    // =========================================================================
    // 14. Additional Currencies, Exact Decimal Parsing & Serialization
    // =========================================================================
    (0, node_test_1.describe)('14. Additional Currencies, Decimal Parsing & Serialization', () => {
        (0, node_test_1.it)('supports EUR and GBP as two-decimal currencies and UGX/JPY as zero-decimal', () => {
            const eur = (0, currencies_1.getCurrencyMetadata)('EUR');
            strict_1.default.strictEqual(eur.decimals, 2);
            strict_1.default.strictEqual(eur.isZeroDecimal, false);
            strict_1.default.strictEqual((0, currencies_1.formatMonetaryAmount)(2550n, 'EUR'), '€25.50');
            const gbp = (0, currencies_1.getCurrencyMetadata)('GBP');
            strict_1.default.strictEqual(gbp.decimals, 2);
            strict_1.default.strictEqual((0, currencies_1.formatMonetaryAmount)(999n, 'GBP'), '£9.99');
            const ugx = (0, currencies_1.getCurrencyMetadata)('UGX');
            strict_1.default.strictEqual(ugx.decimals, 0);
            strict_1.default.strictEqual(ugx.isZeroDecimal, true);
            strict_1.default.strictEqual((0, currencies_1.formatMonetaryAmount)(50000n, 'UGX'), '50,000 UGX');
            const jpy = (0, currencies_1.getCurrencyMetadata)('JPY');
            strict_1.default.strictEqual(jpy.decimals, 0);
            strict_1.default.strictEqual(jpy.isZeroDecimal, true);
            strict_1.default.strictEqual((0, currencies_1.formatMonetaryAmount)(1500n, 'JPY'), '1,500 JPY');
        });
        (0, node_test_1.it)('parses decimal strings to minor units without floating-point math', () => {
            // USD $123.45 -> 12345n
            strict_1.default.strictEqual((0, currencies_1.parseDecimalStringToMinorUnits)('123.45', 'USD'), 12345n);
            // USD $0.05 -> 5n
            strict_1.default.strictEqual((0, currencies_1.parseDecimalStringToMinorUnits)('0.05', 'USD'), 5n);
            // RWF 5000 -> 5000n
            strict_1.default.strictEqual((0, currencies_1.parseDecimalStringToMinorUnits)('5000', 'RWF'), 5000n);
            // Negative amount
            strict_1.default.strictEqual((0, currencies_1.parseDecimalStringToMinorUnits)('-50.25', 'USD'), -5025n);
        });
        (0, node_test_1.it)('rejects fractions for zero-decimal currencies like RWF', () => {
            strict_1.default.throws(() => (0, currencies_1.parseDecimalStringToMinorUnits)('5000.50', 'RWF'), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.InvalidExchangeRateError);
                strict_1.default.match(err.message, /zero-decimal currency/);
                return true;
            });
        });
        (0, node_test_1.it)('rejects fractional precision exceeding currency scale', () => {
            // USD only allows 2 decimal places; 3 places (12.345) must be rejected
            strict_1.default.throws(() => (0, currencies_1.parseDecimalStringToMinorUnits)('12.345', 'USD'), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.InvalidExchangeRateError);
                strict_1.default.match(err.message, /exceeds allowed 2 decimal places/);
                return true;
            });
        });
        (0, node_test_1.it)('converts minor units back to exact decimal string', () => {
            strict_1.default.strictEqual((0, currencies_1.convertMinorUnitsToDecimalString)(12345n, 'USD'), '123.45');
            strict_1.default.strictEqual((0, currencies_1.convertMinorUnitsToDecimalString)(5n, 'USD'), '0.05');
            strict_1.default.strictEqual((0, currencies_1.convertMinorUnitsToDecimalString)(5000n, 'RWF'), '5000');
            strict_1.default.strictEqual((0, currencies_1.convertMinorUnitsToDecimalString)(-7550n, 'EUR'), '-75.50');
        });
        (0, node_test_1.it)('safely serializes monetary values with scale metadata', () => {
            const val = (0, currencies_1.createMonetaryValue)(5000n, 'USD');
            const serialized = (0, currencies_1.serializeMonetaryValue)(val);
            strict_1.default.strictEqual(serialized.amountUnits, '5000');
            strict_1.default.strictEqual(serialized.currency, 'USD');
            strict_1.default.strictEqual(serialized.scale, 2);
            strict_1.default.strictEqual(serialized.decimalAmount, '50.00');
            strict_1.default.strictEqual(serialized.formatted, '$50.00');
        });
        (0, node_test_1.it)('handles large monetary amounts safely without numeric overflow', () => {
            // 50 billion USD cents = $500,000,000.00
            const largeUnits = 50000000000n;
            const formatted = (0, currencies_1.formatMonetaryAmount)(largeUnits, 'USD');
            strict_1.default.strictEqual(formatted, '$500,000,000.00');
            const decimalStr = (0, currencies_1.convertMinorUnitsToDecimalString)(largeUnits, 'USD');
            strict_1.default.strictEqual(decimalStr, '500000000.00');
            strict_1.default.strictEqual((0, currencies_1.parseDecimalStringToMinorUnits)(decimalStr, 'USD'), largeUnits);
        });
    });
    // =========================================================================
    // 15. Advanced Wallet Isolation, Negative Adjustments & Escrow Lifecycles
    // =========================================================================
    (0, node_test_1.describe)('15. Advanced Wallet Isolation, Negative Adjustments & Escrow Lifecycles', () => {
        (0, node_test_1.it)('applies negative adjustments in USD without affecting RWF balance', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            strict_1.default.strictEqual(adj.entry.currency, 'USD');
            strict_1.default.strictEqual(adj.entry.balanceAfterCents, 15000n);
            // USD balance should now be 15000
            const usdBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(usdBal.availableBalanceCents, 15000n);
            // RWF balance must remain exactly 50000
            const rwfBal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'RWF');
            strict_1.default.strictEqual(rwfBal.availableBalanceCents, 50000n);
        });
        (0, node_test_1.it)('manages escrow hold, release and forfeiture lifecycle in USD', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            strict_1.default.strictEqual(bal.availableBalanceCents, 20000n);
            strict_1.default.strictEqual(bal.heldEscrowCents, 10000n);
            // Release escrow hold back to creator
            await ledger.releaseEscrowHold({
                channelId: TEST_CHANNEL_ID,
                amountCents: 10000n,
                claimId,
                currency: 'USD',
            });
            bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(bal.availableBalanceCents, 30000n);
            strict_1.default.strictEqual(bal.heldEscrowCents, 0n);
            // Place another hold for $50.00 and forfeit it
            const claimId2 = 'claim-usd-999';
            await ledger.placeEscrowHold({
                channelId: TEST_CHANNEL_ID,
                amountCents: 5000n,
                claimId: claimId2,
                currency: 'USD',
            });
            bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(bal.availableBalanceCents, 25000n);
            strict_1.default.strictEqual(bal.heldEscrowCents, 5000n);
            // Forfeit escrow hold (transferred to claimant - creator does NOT get balance back)
            await ledger.forfeitEscrowHold({
                channelId: TEST_CHANNEL_ID,
                claimId: claimId2,
                currency: 'USD',
            });
            bal = await ledger.getChannelBalance(TEST_CHANNEL_ID, 'USD');
            strict_1.default.strictEqual(bal.availableBalanceCents, 25000n);
            strict_1.default.strictEqual(bal.heldEscrowCents, 0n);
        });
        (0, node_test_1.it)('rejects cross-currency payout reversal', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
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
            await strict_1.default.rejects(() => ledger.failAndReversePayout({
                channelId: TEST_CHANNEL_ID,
                payoutId,
                currency: 'RWF',
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.CurrencyMismatchError);
                return true;
            });
        });
        (0, node_test_1.it)('rejects duplicate transaction reference IDs across all transactions', async () => {
            const repo = new ledger_service_1.InMemoryWalletLedgerRepository([TEST_CHANNEL_ID]);
            const ledger = new ledger_service_1.WalletLedgerService(repo);
            const first = await ledger.creditRevenue({
                channelId: TEST_CHANNEL_ID,
                amountCents: 1000n,
                currency: 'USD',
                referenceId: 'unique-ref-xyz',
            });
            strict_1.default.strictEqual(first.duplicate, false);
            // Idempotent duplicate returns existing without mutating balance
            const second = await ledger.creditRevenue({
                channelId: TEST_CHANNEL_ID,
                amountCents: 1000n,
                currency: 'USD',
                referenceId: 'unique-ref-xyz',
            });
            strict_1.default.strictEqual(second.duplicate, true);
            strict_1.default.strictEqual(second.entry.id, first.entry.id);
        });
    });
    // =========================================================================
    // 16. Provider Settlement Multi-Currency Scenarios & Reporting
    // =========================================================================
    (0, node_test_1.describe)('16. Provider Settlement Multi-Currency Scenarios & Reporting', () => {
        (0, node_test_1.it)('records USD provider settlement received as RWF with exact bank conversion evidence', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
            // Ingest USD 1,000.00 gross revenue report from Google AdSense
            const { settlement } = await settlementService.ingestProviderSettlement({
                provider: 'GOOGLE_ADSENSE',
                providerSettlementRef: 'ADSENSE-2026-11-USD',
                periodMonth: '2026-11',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: 100000n, // $1,000.00 (100,000 cents)
                providerFeeUnits: 2000n, // $20.00 fee
                invalidTrafficDeductionUnits: 1000n, // $10.00 IVT
            });
            strict_1.default.strictEqual(settlement.netSettlementAmountUnits, 97000n); // $970.00 net
            strict_1.default.strictEqual(settlement.originalSettlementCurrency, 'USD');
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
            strict_1.default.strictEqual(confirmed.settlementStatus, 'CONVERTED');
            strict_1.default.strictEqual(confirmed.actualReceivedCurrency, 'RWF');
            strict_1.default.strictEqual(confirmed.actualReceivedAmountUnits, 1309500n);
            // Produces complete executive settlement report preserving both currencies
            const report = await settlementService.getSettlementReconciliationReport(settlement.settlementId);
            strict_1.default.strictEqual(report.originalSettlement.currency, 'USD');
            strict_1.default.strictEqual(report.originalSettlement.netSettlementAmountUnits, '97000');
            strict_1.default.strictEqual(report.actualReceipt?.currency, 'RWF');
            strict_1.default.strictEqual(report.actualReceipt?.amountUnits, '1309500');
            strict_1.default.strictEqual(report.conversion?.actualExchangeRate, '1350.000000');
            strict_1.default.strictEqual(report.conversion?.conversionSource, 'Bank of Kigali Treasury');
            strict_1.default.strictEqual(report.lifecycle.isAllocatable, true);
        });
        (0, node_test_1.it)('rejects foreign currency receipt when actual conversion evidence is omitted', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
            const { settlement } = await settlementService.ingestProviderSettlement({
                provider: 'APPLOVIN',
                providerSettlementRef: 'APPLOVIN-EUR-01',
                periodMonth: '2026-11',
                settlementCurrency: 'EUR',
                reportedGrossRevenueUnits: 50000n, // €500.00
            });
            // Confirm receipt in USD without actual conversion evidence -> MUST throw
            await strict_1.default.rejects(() => settlementService.confirmSettlementReceipt({
                settlementId: settlement.settlementId,
                actualReceivedAmountUnits: 54000n, // $540.00
                actualReceivedCurrency: 'USD',
                supportingEvidenceRef: 'BANK-SLIP-01',
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.MissingConversionEvidenceError);
                strict_1.default.match(err.message, /Never invent exchange rates/);
                return true;
            });
        });
        (0, node_test_1.it)('rejects unsupported currency code during settlement ingestion', async () => {
            const repo = new providerSettlement_service_1.InMemoryProviderSettlementRepository();
            const settlementService = new providerSettlement_service_1.ProviderSettlementService(repo);
            await strict_1.default.rejects(() => settlementService.ingestProviderSettlement({
                provider: 'UNKNOWN_NETWORK',
                providerSettlementRef: 'REF-001',
                periodMonth: '2026-11',
                settlementCurrency: 'XYZ',
                reportedGrossRevenueUnits: 1000n,
            }), (err) => {
                (0, strict_1.default)(err instanceof currencies_1.InvalidCurrencyError);
                return true;
            });
        });
    });
    // =========================================================================
    // 17. Phase 6C.1 Hardening: Reconciliation Isolation, Clawbacks, HTTP 400 & Notifications
    // =========================================================================
    (0, node_test_1.describe)('17. Phase 6C.1 Hardening & Integration Regression Coverage', () => {
        const activeServers = [];
        (0, node_test_1.afterEach)(async () => {
            await Promise.all(activeServers.splice(0).map((server) => new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            })));
        });
        (0, node_test_1.it)('defaults empty creator wallet lookup to USD without inventing RWF rows', async () => {
            const ledgerRepo = new ledger_service_1.InMemoryWalletLedgerRepository();
            const ledgerService = new ledger_service_1.WalletLedgerService(ledgerRepo);
            const emptyDerived = (0, ledger_service_1.deriveChannelBalanceFromEntries)(TEST_CHANNEL_ID, []);
            strict_1.default.strictEqual(emptyDerived.currency, 'USD');
            strict_1.default.strictEqual(emptyDerived.availableBalanceCents, 0n);
            const balance = await ledgerService.getChannelBalance(TEST_CHANNEL_ID);
            strict_1.default.strictEqual(balance.currency, 'USD');
            strict_1.default.strictEqual(balance.availableBalanceCents, 0n);
        });
        (0, node_test_1.it)('isolates USD and RWF metrics in summaryByCurrency and detects CURRENCY_MISMATCH', async () => {
            const reconRepo = new reconciliation_service_1.InMemoryFinancialReconciliationRepository();
            const ledgerRepo = new ledger_service_1.InMemoryWalletLedgerRepository();
            const ledger = new ledger_service_1.WalletLedgerService(ledgerRepo);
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
            const auditService = new reconciliation_service_1.FinancialReconciliationService(reconRepo);
            const report = await auditService.auditReconciliation({ periodMonth: '2026-11' });
            strict_1.default.strictEqual(report.isBalanced, true);
            strict_1.default.strictEqual(report.discrepancies.length, 0);
            strict_1.default.strictEqual(report.summaryByCurrency?.USD?.totalCreatorAttributableCents, '5500');
            strict_1.default.strictEqual(report.summaryByCurrency?.USD?.activeEscrowHeldCents, '1200');
            strict_1.default.strictEqual(report.summaryByCurrency?.RWF?.totalCreatorAttributableCents, '75000');
            strict_1.default.strictEqual(report.summaryByCurrency?.RWF?.activeEscrowHeldCents, '25000');
            // Primary summary never sums USD + RWF together
            strict_1.default.strictEqual(report.summary.currency, 'RWF');
            strict_1.default.strictEqual(report.summary.totalCreatorAttributableCents, '75000');
            const usdFiltered = await auditService.auditReconciliation({
                periodMonth: '2026-11',
                targetCurrency: 'USD',
            });
            strict_1.default.strictEqual(usdFiltered.summary.currency, 'USD');
            strict_1.default.strictEqual(usdFiltered.summary.totalCreatorAttributableCents, '5500');
            strict_1.default.strictEqual(usdFiltered.summary.activeEscrowHeldCents, '1200');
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
            strict_1.default.strictEqual(corruptedReport.isBalanced, false);
            (0, strict_1.default)(corruptedReport.discrepancies.some((d) => d.code === 'CURRENCY_MISMATCH' && d.severity === 'CRITICAL'), 'Expected CRITICAL CURRENCY_MISMATCH discrepancy');
        });
        (0, node_test_1.it)('reverses credited USD attribution lines strictly within USD ledger bucket', async () => {
            const ledgerRepo = new ledger_service_1.InMemoryWalletLedgerRepository();
            const ledger = new ledger_service_1.WalletLedgerService(ledgerRepo);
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
            const auditEvents = [];
            const mockRepo = {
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
            const attributionService = new revenueAttribution_1.RevenueAttributionService(mockRepo, ledger, async (event) => {
                auditEvents.push(event);
            });
            const reversal = await attributionService.reverseAttributedReportLine({
                sourceType: 'PROVIDER_ADJUSTMENT',
                provider: 'GOOGLE_ADSENSE',
                periodMonth: '2026-11',
                externalReportId: 'rep-usd-reverse',
                clawbackCents: 1500n, // $15.00
                reason: 'Post-settlement invalid traffic adjustment',
                actor: { id: 'founder-1', role: 'SUPER_ADMIN' },
            });
            strict_1.default.strictEqual(reversal.clawbackCents, 1500n);
            strict_1.default.strictEqual(reversal.duplicate, false);
            const balances = await ledger.getAllChannelBalances(TEST_CHANNEL_ID);
            strict_1.default.strictEqual(balances.USD.availableBalanceCents, 4000n); // $55.00 - $15.00 = $40.00
            strict_1.default.strictEqual(balances.RWF.availableBalanceCents, 50000n); // Unchanged
            strict_1.default.strictEqual(auditEvents[0]?.metadata?.currency, 'USD');
        });
        (0, node_test_1.it)('returns HTTP 400 INVALID_CURRENCY on invalid wallet and audit currency query parameters', async () => {
            const ledger = new ledger_service_1.WalletLedgerService(new ledger_service_1.InMemoryWalletLedgerRepository());
            const reconService = new reconciliation_service_1.FinancialReconciliationService(new reconciliation_service_1.InMemoryFinancialReconciliationRepository());
            const app = (0, express_1.default)();
            app.use(express_1.default.json());
            const testAuth = (req, _res, next) => {
                req.user = { id: 'founder-user-1', role: 'SUPER_ADMIN' };
                next();
            };
            const fakeDbClient = {
                channel: {
                    findFirst: async () => ({ id: TEST_CHANNEL_ID }),
                },
            };
            app.use('/api/v1/wallet', (0, wallet_route_1.createWalletRouter)({
                prismaClient: fakeDbClient,
                ledgerService: ledger,
                authenticateMiddleware: testAuth,
            }));
            app.use('/api/v1/monetization', (0, monetization_route_1.createRevenueReconciliationRouter)(testAuth, admin_1.requireSuperAdmin, {
                reconciliationService: reconService,
            }));
            const server = (0, node_http_1.createServer)(app);
            await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
            activeServers.push(server);
            const baseUrl = `http://127.0.0.1:${server.address().port}`;
            const balRes = await fetch(`${baseUrl}/api/v1/wallet/balance?currency=XYZ`);
            strict_1.default.strictEqual(balRes.status, 400);
            const balBody = (await balRes.json());
            strict_1.default.strictEqual(balBody.code, 'INVALID_CURRENCY');
            const ledgerRes = await fetch(`${baseUrl}/api/v1/wallet/ledger?currency=BAD`);
            strict_1.default.strictEqual(ledgerRes.status, 400);
            const ledgerBody = (await ledgerRes.json());
            strict_1.default.strictEqual(ledgerBody.code, 'INVALID_CURRENCY');
            const auditRes = await fetch(`${baseUrl}/api/v1/monetization/reconcile/audit?currency=NOPE`);
            strict_1.default.strictEqual(auditRes.status, 400);
            const auditBody = (await auditRes.json());
            strict_1.default.strictEqual(auditBody.code, 'INVALID_CURRENCY');
        });
        (0, node_test_1.it)('formats multi-currency notifications and emails without appending RWF to USD amounts', async () => {
            const notifyRepo = new notifications_1.InMemoryNotificationRepository();
            notifyRepo.seedUser('creator-usd-1', 'creator@usd.test');
            notifyRepo.seedChannel(TEST_CHANNEL_ID, 'creator-usd-1', 'Global Studio');
            const notificationService = new notifications_1.NotificationService(notifyRepo);
            const mockTransport = new email_1.MockEmailTransport();
            const emailDispatcher = new email_1.EmailDispatcher(mockTransport);
            const consumer = new notifications_1.FinancialNotificationConsumer(notificationService, emailDispatcher);
            await consumer.onFinancialEvent({
                eventId: node_crypto_1.default.randomUUID(),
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
                eventId: node_crypto_1.default.randomUUID(),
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
            strict_1.default.strictEqual(list.total, 2);
            const attrNotice = list.notifications.find((n) => n.type === 'REVENUE_ATTRIBUTED');
            const payNotice = list.notifications.find((n) => n.type === 'PAYMENT_RECEIVED');
            (0, strict_1.default)(attrNotice && attrNotice.message.includes('$150.50'));
            (0, strict_1.default)(attrNotice && !attrNotice.message.includes('RWF'));
            (0, strict_1.default)(payNotice && payNotice.message.includes('$25.00'));
            (0, strict_1.default)(payNotice && !payNotice.message.includes('RWF'));
            const sent = mockTransport.getSentEmails();
            strict_1.default.strictEqual(sent.length, 1);
            (0, strict_1.default)(sent[0].subject.includes('$25.00'));
            (0, strict_1.default)(!sent[0].subject.includes('RWF'));
        });
        (0, node_test_1.it)('detects reconciliation tampering, missing escrow events, webhook evidence gaps, reversal mismatches, and treasury-to-creator currency substitution', async () => {
            const reconRepo = new reconciliation_service_1.InMemoryFinancialReconciliationRepository();
            reconRepo.requireEventTrails = true;
            reconRepo.channelEarningsCurrencies.set(TEST_CHANNEL_ID, 'USD');
            // 1. Batch missing event trail + batch event mismatch
            reconRepo.batches.push({
                id: 'rec-missing-ev',
                monthYear: '2026-11',
                grossProviderRevenueCents: 10000n,
                platformShareCents: 5000n,
                creatorPoolCents: 5000n,
                status: 'DISTRIBUTED',
                finalizedAt: new Date(),
                currency: 'USD',
            });
            // 2. Escrow hold missing event trail
            reconRepo.escrowHolds.push({
                id: 'esc-no-history',
                videoId: 'vid-1',
                claimId: 'claim-no-history',
                heldAmountCents: 5000n,
                status: 'HELD',
                createdAt: new Date(),
                currency: 'USD',
            });
            // 3. Payment PAID missing webhook & providerRef + Refund currency mismatch + bad signature webhook
            reconRepo.paymentTransactions.push({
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
            }, {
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
            });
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
                reportedGrossRevenueUnits: 10000n,
                providerFeeUnits: 0n,
                invalidTrafficDeductionUnits: 0n,
                netSettlementAmountUnits: 10000n,
                settlementStatus: 'CONVERTED',
                reconciliationStatus: 'RECONCILED',
                conversionStatus: 'VERIFIED',
                actualReceivedCurrency: 'RWF',
                actualReceivedAmountUnits: 135000n,
                actualConversion: {
                    conversionId: 'conv-1',
                    sourceCurrency: 'USD',
                    sourceAmountUnits: 10000n,
                    destinationCurrency: 'RWF',
                    destinationAmountUnits: 135000n,
                    actualExchangeRate: '1350.00',
                    rateNumerator: 135000n,
                    rateDenominator: 10000n,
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
                reportedGrossRevenueCents: 135000n,
                providerFeeCents: 0n,
                invalidTrafficDeductionCents: 0n,
                verifiedNetRevenueCents: 135000n,
                appliedCreatorShareBps: 5000,
                appliedShortsRateBps: null,
                standardCreatorShareCents: 67500n,
                creatorAttributableCents: 67500n,
                platformAttributableCents: 67500n,
                escrowWithheldCents: 0n,
                ledgerReferenceId: null,
                status: 'VERIFIED_ZERO_NET',
                currency: 'RWF',
            });
            const auditService = new reconciliation_service_1.FinancialReconciliationService(reconRepo);
            const report = await auditService.auditReconciliation({ periodMonth: '2026-11' });
            const codes = new Set(report.discrepancies.map((d) => d.code));
            strict_1.default.strictEqual(report.isBalanced, false);
            (0, strict_1.default)(codes.has('RECONCILIATION_EVENT_MISSING'));
            (0, strict_1.default)(codes.has('ESCROW_EVENT_HISTORY_MISSING'));
            (0, strict_1.default)(codes.has('PAYMENT_EVIDENCE_MISSING'));
            (0, strict_1.default)(codes.has('REVERSAL_CURRENCY_MISMATCH'));
            (0, strict_1.default)(codes.has('PAYMENT_WEBHOOK_CONFLICT'));
            (0, strict_1.default)(codes.has('CREATOR_CURRENCY_MISMATCH'));
            (0, strict_1.default)(codes.has('TREASURY_TO_CREATOR_CURRENCY_SUBSTITUTION'));
        });
    });
});
