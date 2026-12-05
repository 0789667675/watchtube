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
const finance_1 = require("../src/services/finance");
const schemaCapabilities_1 = require("../src/services/finance/schemaCapabilities");
const advertising_1 = require("../src/services/advertising");
const paymentService_1 = require("../src/services/payments/paymentService");
const wallet_route_1 = require("../src/routes/wallet.route");
const settlements_route_1 = require("../src/routes/settlements.route");
const monetization_route_1 = require("../src/routes/monetization.route");
const ceo_dashboard_route_1 = require("../src/routes/ceo-dashboard.route");
const admin_1 = require("../src/middleware/admin");
function createMigratedColumnsProbe(migrated) {
    if (!migrated) {
        return [
            { table_name: 'WalletTransaction', column_name: 'id' },
            { table_name: 'RevenueReconciliation', column_name: 'id' },
            { table_name: 'AdRevenueAttributionLine', column_name: 'id' },
            { table_name: 'EscrowHold', column_name: 'id' },
        ];
    }
    return [
        { table_name: 'WalletTransaction', column_name: 'currency' },
        { table_name: 'RevenueReconciliation', column_name: 'currency' },
        { table_name: 'RevenueReconciliation', column_name: 'providerSettlementId' },
        { table_name: 'AdRevenueAttributionLine', column_name: 'currency' },
        { table_name: 'AdRevenueAttributionLine', column_name: 'providerSettlementId' },
        { table_name: 'EscrowHold', column_name: 'currency' },
        { table_name: 'ProviderSettlement', column_name: 'id' },
        { table_name: 'ActualCurrencyConversion', column_name: 'id' },
        { table_name: 'ProviderSettlementEvent', column_name: 'id' },
    ];
}
function createTransactionalPrismaSettlementSimulator(options) {
    const migrated = options?.migrated ?? true;
    let settlements = [];
    let conversions = [];
    let events = [];
    const attachRelations = (row, include) => {
        const out = { ...row };
        if (include?.conversions) {
            out.conversions = conversions
                .filter((c) => c.settlementId === row.id)
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .slice(0, include.conversions.take ?? 10)
                .map((c) => ({ ...c }));
        }
        return out;
    };
    const makeTxClient = () => ({
        $queryRaw: async () => createMigratedColumnsProbe(migrated),
        providerSettlement: {
            create: async ({ data, include }) => {
                if (!migrated) {
                    throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
                }
                const conflict = settlements.find((s) => s.provider === data.provider &&
                    s.providerAccountRef === (data.providerAccountRef ?? '') &&
                    s.periodMonth === data.periodMonth &&
                    s.providerSettlementRef === data.providerSettlementRef);
                if (conflict) {
                    const err = new Error('Unique constraint failed');
                    err.code = 'P2002';
                    throw err;
                }
                const now = new Date();
                const created = {
                    ...data,
                    id: data.id || node_crypto_1.default.randomUUID(),
                    providerAccountRef: data.providerAccountRef ?? '',
                    createdAt: now,
                    updatedAt: now,
                };
                settlements.push(created);
                return attachRelations(created, include);
            },
            findUnique: async ({ where, include }) => {
                if (!migrated) {
                    throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
                }
                const comp = where.provider_providerAccountRef_periodMonth_providerSettlementRef;
                const found = comp
                    ? settlements.find((s) => s.provider === comp.provider &&
                        s.providerAccountRef === (comp.providerAccountRef ?? '') &&
                        s.periodMonth === comp.periodMonth &&
                        s.providerSettlementRef === comp.providerSettlementRef)
                    : settlements.find((s) => s.id === where.id);
                return found ? attachRelations(found, include) : null;
            },
            findFirst: async ({ where, include }) => {
                if (!migrated) {
                    throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
                }
                const found = settlements.find((s) => {
                    if (where.provider !== undefined && s.provider !== where.provider)
                        return false;
                    if (where.providerAccountRef !== undefined && s.providerAccountRef !== where.providerAccountRef)
                        return false;
                    if (where.periodMonth !== undefined && s.periodMonth !== where.periodMonth)
                        return false;
                    if (where.providerSettlementRef !== undefined && s.providerSettlementRef !== where.providerSettlementRef) {
                        return false;
                    }
                    return true;
                });
                return found ? attachRelations(found, include) : null;
            },
            update: async ({ where, data, include }) => {
                const idx = settlements.findIndex((s) => s.id === where.id);
                if (idx === -1)
                    throw new Error('Record not found');
                settlements[idx] = {
                    ...settlements[idx],
                    ...data,
                    updatedAt: new Date(),
                };
                return attachRelations(settlements[idx], include);
            },
            count: async ({ where }) => {
                return settlements.filter((s) => matchesWhere(s, where)).length;
            },
            findMany: async ({ where, skip = 0, take = 50, include }) => {
                const filtered = settlements
                    .filter((s) => matchesWhere(s, where))
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
                return filtered.slice(skip, skip + take).map((s) => attachRelations(s, include));
            },
        },
        actualCurrencyConversion: {
            create: async ({ data }) => {
                if (!migrated) {
                    throw { code: 'P2021', message: 'The table `ActualCurrencyConversion` does not exist.' };
                }
                const dup = conversions.find((c) => c.externalTransactionRef === data.externalTransactionRef);
                if (dup) {
                    const err = new Error('Unique constraint failed on externalTransactionRef');
                    err.code = 'P2002';
                    throw err;
                }
                const created = {
                    ...data,
                    id: data.id || node_crypto_1.default.randomUUID(),
                    createdAt: new Date(),
                };
                conversions.push(created);
                return { ...created };
            },
        },
        providerSettlementEvent: {
            create: async ({ data }) => {
                if (options?.failOnEventInsert && data.eventType === 'RECEIPT_RECORDED') {
                    throw new Error('SIMULATED_EVENT_WRITE_FAILURE');
                }
                const created = {
                    ...data,
                    id: data.id || node_crypto_1.default.randomUUID(),
                    createdAt: new Date(),
                };
                events.push(created);
                return { ...created };
            },
            findMany: async ({ where }) => {
                return events
                    .filter((e) => e.settlementId === where.settlementId)
                    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
            },
        },
        revenueReconciliation: {
            findMany: async () => [],
        },
    });
    const matchesWhere = (row, where = {}) => {
        if (where.provider && row.provider !== where.provider)
            return false;
        if (where.providerAccountRef !== undefined && row.providerAccountRef !== where.providerAccountRef)
            return false;
        if (where.periodMonth && row.periodMonth !== where.periodMonth)
            return false;
        if (where.settlementCurrency && row.settlementCurrency !== where.settlementCurrency)
            return false;
        if (where.settlementStatus && row.settlementStatus !== where.settlementStatus)
            return false;
        if (where.reconciliationStatus && row.reconciliationStatus !== where.reconciliationStatus)
            return false;
        return true;
    };
    const client = {
        ...makeTxClient(),
        $transaction: async (fn) => {
            const snapSettlements = settlements.map((s) => ({ ...s }));
            const snapConversions = conversions.map((c) => ({ ...c }));
            const snapEvents = events.map((e) => ({ ...e }));
            try {
                return await fn(makeTxClient());
            }
            catch (err) {
                settlements = snapSettlements;
                conversions = snapConversions;
                events = snapEvents;
                throw err;
            }
        },
        _dump: () => ({ settlements, conversions, events }),
    };
    return client;
}
const activeServers = [];
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
(0, node_test_1.afterEach)(async () => {
    await Promise.all(activeServers.splice(0).map((s) => new Promise((resolve) => {
        s.close(() => resolve());
    })));
    if (ORIGINAL_NODE_ENV === undefined) {
        delete process.env.NODE_ENV;
    }
    else {
        process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    }
});
async function startAppServer(app) {
    const server = (0, node_http_1.createServer)(app);
    activeServers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    return `http://127.0.0.1:${addr.port}`;
}
(0, node_test_1.describe)('Phase 6C.2: Persistent Provider Settlements Repository & Lifecycle', () => {
    (0, node_test_1.it)('persists settlements, isolates uniqueness by providerAccountRef, handles replays, and rejects conflicting duplicates', async () => {
        const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(prismaSim);
        const repo = new advertising_1.PrismaProviderSettlementRepository(prismaSim);
        const service = new advertising_1.ProviderSettlementService(repo);
        const actor = { actorId: node_crypto_1.default.randomUUID(), actorRole: 'SUPER_ADMIN' };
        const first = await service.ingestProviderSettlement({
            provider: 'GOOGLE_ADSENSE',
            providerAccountRef: 'pub-acct-001',
            providerSettlementRef: 'STMT-2026-09',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 50000n,
            providerFeeUnits: 2500n,
            invalidTrafficDeductionUnits: 500n,
            settlementStatus: 'ESTIMATED',
            supportingEvidenceRef: 'adsense-stmt-2026-09-a',
            actor,
        });
        strict_1.default.equal(first.idempotentReplay, false);
        strict_1.default.equal(first.settlement.originalSettlementCurrency, 'USD');
        strict_1.default.equal(first.settlement.netSettlementAmountUnits, 47000n);
        // Same reference on a different providerAccountRef succeeds independently
        const differentAccount = await service.ingestProviderSettlement({
            provider: 'GOOGLE_ADSENSE',
            providerAccountRef: 'pub-acct-002',
            providerSettlementRef: 'STMT-2026-09',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 30000n,
            actor,
        });
        strict_1.default.equal(differentAccount.idempotentReplay, false);
        strict_1.default.notEqual(differentAccount.settlement.settlementId, first.settlement.settlementId);
        // Identical replay returns idempotentReplay: true without creating a duplicate row
        const replay = await service.ingestProviderSettlement({
            provider: 'GOOGLE_ADSENSE',
            providerAccountRef: 'pub-acct-001',
            providerSettlementRef: 'STMT-2026-09',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 50000n,
            providerFeeUnits: 2500n,
            invalidTrafficDeductionUnits: 500n,
            actor,
        });
        strict_1.default.equal(replay.idempotentReplay, true);
        strict_1.default.equal(replay.settlement.settlementId, first.settlement.settlementId);
        // Conflicting financial figures on same key are rejected and logged
        await strict_1.default.rejects(() => service.ingestProviderSettlement({
            provider: 'GOOGLE_ADSENSE',
            providerAccountRef: 'pub-acct-001',
            providerSettlementRef: 'STMT-2026-09',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 99900n,
            actor,
        }), (err) => err instanceof advertising_1.ProviderSettlementError && err.code === 'IDEMPOTENCY_CONFLICT');
        const history = await service.getSettlementHistory(first.settlement.settlementId);
        strict_1.default.equal(history.some((e) => e.eventType === 'IMPORTED'), true);
        strict_1.default.equal(history.some((e) => e.eventType === 'CONFLICT_REJECTED'), true);
    });
    (0, node_test_1.it)('enforces ACID rollback when event persistence fails during FX conversion', async () => {
        const prismaSim = createTransactionalPrismaSettlementSimulator({
            migrated: true,
            failOnEventInsert: true,
        });
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(prismaSim);
        const repo = new advertising_1.PrismaProviderSettlementRepository(prismaSim);
        const service = new advertising_1.ProviderSettlementService(repo);
        const actor = { actorId: node_crypto_1.default.randomUUID(), actorRole: 'SUPER_ADMIN' };
        const ingested = await service.ingestProviderSettlement({
            provider: 'DIRECT_AD_PARTNER',
            providerSettlementRef: 'INV-ROLLBACK-1',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 10000n,
            settlementStatus: 'CONFIRMED',
            actor,
        });
        await strict_1.default.rejects(() => service.confirmSettlementReceipt({
            settlementId: ingested.settlement.settlementId,
            actualReceivedAmountUnits: 135000n,
            actualReceivedCurrency: 'RWF',
            bankReference: 'BK-SWIFT-ROLLBACK-1',
            supportingEvidenceRef: 'bk-stmt-rb-1',
            actualConversion: {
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
                externalTransactionRef: 'BK-FX-ROLLBACK-1',
                supportingEvidenceRef: 'bk-stmt-rb-1',
            },
            actor,
        }), /SIMULATED_EVENT_WRITE_FAILURE/);
        const dump = prismaSim._dump();
        strict_1.default.equal(dump.conversions.length, 0, 'Conversion write must roll back on transaction failure');
        const reloaded = await repo.findSettlementById(ingested.settlement.settlementId);
        strict_1.default.equal(reloaded?.settlementStatus, 'CONFIRMED', 'Settlement status must roll back cleanly');
    });
    (0, node_test_1.it)('fails closed with 503 MigrationRequiredError when PostgreSQL migration has not been applied', async () => {
        const unmigratedClient = createTransactionalPrismaSettlementSimulator({ migrated: false });
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(unmigratedClient);
        const repo = new advertising_1.PrismaProviderSettlementRepository(unmigratedClient);
        const service = new advertising_1.ProviderSettlementService(repo);
        await strict_1.default.rejects(() => service.listSettlementsPaginated({ page: 1, limit: 20 }), (err) => err instanceof advertising_1.MigrationRequiredError && err.statusCode === 503);
    });
    (0, node_test_1.it)('handles USD->USD direct receipt, USD->RWF verified FX, partial installment accumulation, revisions, and policy gates', async () => {
        const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(prismaSim);
        const repo = new advertising_1.PrismaProviderSettlementRepository(prismaSim);
        const service = new advertising_1.ProviderSettlementService(repo);
        const actor = { actorId: node_crypto_1.default.randomUUID(), actorRole: 'SUPER_ADMIN' };
        // 1. Revise ESTIMATED settlement before confirmation, block invalid revision later
        const usdDirect = await service.ingestProviderSettlement({
            provider: 'VAST_NETWORK',
            providerSettlementRef: 'VAST-USD-01',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 20000n,
            settlementStatus: 'ESTIMATED',
            actor,
        });
        const revised = await service.recordProviderReportRevision({
            settlementId: usdDirect.settlement.settlementId,
            reportedGrossRevenueUnits: 22000n,
            providerFeeUnits: 2000n,
            reason: 'Updated final month impression closeout',
            supportingEvidenceRef: 'vast-rev-2',
            actor,
        });
        strict_1.default.equal(revised.netSettlementAmountUnits, 20000n);
        // Same-currency receipt requires zero FX conversion record
        const confirmedUsd = await service.confirmProviderStatement({
            settlementId: usdDirect.settlement.settlementId,
            targetStatus: 'CONFIRMED',
            actor,
        });
        strict_1.default.equal(confirmedUsd.settlementStatus, 'CONFIRMED');
        const receivedUsd = await service.confirmSettlementReceipt({
            settlementId: usdDirect.settlement.settlementId,
            actualReceivedAmountUnits: 20000n,
            actualReceivedCurrency: 'USD',
            bankReference: 'USD-WIRE-01',
            supportingEvidenceRef: 'wire-receipt-01',
            actor,
        });
        strict_1.default.equal(receivedUsd.settlementStatus, 'FUNDS_RECEIVED');
        strict_1.default.equal(receivedUsd.conversionStatus, 'NOT_REQUIRED');
        strict_1.default.equal(receivedUsd.actualConversion, undefined);
        // Exact same receipt replays idempotently
        const sameReplay = await service.confirmSettlementReceipt({
            settlementId: usdDirect.settlement.settlementId,
            actualReceivedAmountUnits: 20000n,
            actualReceivedCurrency: 'USD',
            bankReference: 'USD-WIRE-01',
            supportingEvidenceRef: 'wire-receipt-01',
            actor,
        });
        strict_1.default.equal(sameReplay.settlementId, receivedUsd.settlementId);
        // Conflicting duplicate receipt reference cannot overwrite settled receipt
        await strict_1.default.rejects(() => service.confirmSettlementReceipt({
            settlementId: usdDirect.settlement.settlementId,
            actualReceivedAmountUnits: 21000n,
            actualReceivedCurrency: 'USD',
            bankReference: 'USD-WIRE-02-CONFLICT',
            supportingEvidenceRef: 'wire-receipt-02',
            actor,
        }), (err) => err instanceof advertising_1.ProviderSettlementError && err.code === 'DUPLICATE_RECEIPT_CONFLICT');
        // Allocation gate blocks without approved Founder creatorShareBasisPoints policy (even when FUNDS_RECEIVED)
        await strict_1.default.rejects(() => service.prepareSettlementForAllocation(usdDirect.settlement.settlementId, null), (err) => err instanceof advertising_1.AttributionPolicyError && err.statusCode === 501);
        // Post-receipt revision recalculates discrepancy without mutating cash received
        const postReceiptRev = await service.recordProviderReportRevision({
            settlementId: usdDirect.settlement.settlementId,
            reportedGrossRevenueUnits: 25000n,
            reason: 'Late provider report adjustment creating shortfall discrepancy',
            actor,
        });
        strict_1.default.equal(postReceiptRev.reconciliationStatus, 'DISCREPANCY_DETECTED');
        strict_1.default.equal(postReceiptRev.discrepancyAmountUnits, 5000n);
        // Revising after settlement is ALLOCATED is forbidden (409 ALREADY_ALLOCATED)
        await repo.applyLifecycleUpdate(usdDirect.settlement.settlementId, {
            fromStatuses: ['FUNDS_RECEIVED'],
            newStatus: 'ALLOCATED',
            eventType: 'TEST_ALLOCATED',
            actor,
        });
        await strict_1.default.rejects(() => service.recordProviderReportRevision({
            settlementId: usdDirect.settlement.settlementId,
            reportedGrossRevenueUnits: 26000n,
            reason: 'Attempted revision after allocation',
            actor,
        }), (err) => err instanceof advertising_1.ProviderSettlementError && err.code === 'ALREADY_ALLOCATED' && err.statusCode === 409);
        // 2. Partial installments accumulating to full settlement
        const partial = await service.ingestProviderSettlement({
            provider: 'DIRECT_SPONSOR',
            providerSettlementRef: 'SPONSOR-PARTIAL-01',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 10000n,
            settlementStatus: 'PAYMENT_INITIATED',
            actor,
        });
        const installment1 = await service.confirmSettlementReceipt({
            settlementId: partial.settlement.settlementId,
            actualReceivedAmountUnits: 7000n,
            actualReceivedCurrency: 'USD',
            isPartialReceipt: true,
            bankReference: 'PARTIAL-WIRE-1',
            supportingEvidenceRef: 'wire-partial-1',
            actor,
        });
        strict_1.default.equal(installment1.settlementStatus, 'PARTIAL_RECEIVED');
        strict_1.default.equal(installment1.reconciliationStatus, 'PARTIAL_DISCREPANCY');
        strict_1.default.equal(installment1.discrepancyAmountUnits, 3000n);
        const installment2 = await service.confirmSettlementReceipt({
            settlementId: partial.settlement.settlementId,
            actualReceivedAmountUnits: 3000n,
            actualReceivedCurrency: 'USD',
            bankReference: 'PARTIAL-WIRE-2',
            supportingEvidenceRef: 'wire-partial-2',
            actor,
        });
        strict_1.default.equal(installment2.settlementStatus, 'FUNDS_RECEIVED');
        strict_1.default.equal(installment2.actualReceivedAmountUnits, 10000n);
        strict_1.default.equal(installment2.discrepancyAmountUnits, 0n);
        // 3. Reject reversed FX rateDirection (e.g. RWF_TO_USD when sourceCurrency is USD)
        const badFx = await service.ingestProviderSettlement({
            provider: 'BAD_FX_TEST',
            providerSettlementRef: 'BAD-FX-01',
            periodMonth: '2026-09',
            settlementCurrency: 'USD',
            reportedGrossRevenueUnits: 10000n,
            settlementStatus: 'CONFIRMED',
            actor,
        });
        await strict_1.default.rejects(() => service.confirmSettlementReceipt({
            settlementId: badFx.settlement.settlementId,
            actualReceivedAmountUnits: 135000n,
            actualReceivedCurrency: 'RWF',
            supportingEvidenceRef: 'ev-err-1',
            actualConversion: {
                sourceCurrency: 'USD',
                sourceAmountUnits: 10000n,
                destinationCurrency: 'RWF',
                destinationAmountUnits: 135000n,
                actualExchangeRate: '1350',
                rateNumerator: 135000n,
                rateDenominator: 10000n,
                rateDirection: 'RWF_TO_USD',
                conversionTimestamp: new Date(),
                conversionSource: 'Test Bank',
                externalTransactionRef: 'FX-ERR-1',
                supportingEvidenceRef: 'ev-err-1',
            },
            actor,
        }), (err) => err instanceof finance_1.InvalidExchangeRateError);
        // 4. Reject invalid currency code
        await strict_1.default.rejects(() => service.ingestProviderSettlement({
            provider: 'BAD_CURR',
            providerSettlementRef: 'BAD-CURR-01',
            periodMonth: '2026-09',
            settlementCurrency: 'ZZZ',
            reportedGrossRevenueUnits: 100n,
            actor,
        }), (err) => err instanceof finance_1.InvalidCurrencyError);
    });
});
(0, node_test_1.describe)('Phase 6C.2: Settlement Reconciliation Pass 8 Audit', () => {
    (0, node_test_1.it)('detects missing FX evidence, partial shortfall, over-allocation, duplicate reports, and isolates currency summaries', async () => {
        const repo = new finance_1.InMemoryFinancialReconciliationRepository();
        const auditService = new finance_1.FinancialReconciliationService(repo);
        // Balanced USD -> RWF converted settlement
        repo.providerSettlements.push({
            settlementId: 'stl-conv-ok',
            provider: 'GOOGLE_ADSENSE',
            providerSettlementRef: 'STMT-FX-OK',
            periodMonth: '2026-10',
            originalSettlementCurrency: 'USD',
            reportedGrossRevenueUnits: 10000n,
            providerFeeUnits: 0n,
            invalidTrafficDeductionUnits: 0n,
            otherDeductionUnits: 0n,
            netSettlementAmountUnits: 10000n,
            settlementStatus: 'CONVERTED',
            reconciliationStatus: 'RECONCILED',
            conversionStatus: 'VERIFIED',
            actualReceivedAmountUnits: 135000n,
            actualReceivedCurrency: 'RWF',
            actualConversion: {
                conversionId: 'conv-ok-1',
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
                externalTransactionRef: 'BK-REF-1',
                supportingEvidenceRef: 'BK-DOC-1',
                createdAt: new Date(),
            },
            createdAt: new Date(),
        });
        const cleanReport = await auditService.auditReconciliation({
            periodMonth: '2026-10',
            providerSettlementId: 'stl-conv-ok',
        });
        strict_1.default.equal(cleanReport.isBalanced, true);
        strict_1.default.equal(cleanReport.settlementsByCurrency?.USD.reportedNetByOriginalCurrency, '10000');
        strict_1.default.equal(cleanReport.settlementsByCurrency?.USD.actualReceivedByActualCurrency, '0');
        strict_1.default.equal(cleanReport.settlementsByCurrency?.RWF.actualReceivedByActualCurrency, '135000');
        strict_1.default.equal(cleanReport.metrics.providerSettlementCount, 1);
        // Partial + Missing conversion evidence + unverified over-allocation
        repo.providerSettlements.push({
            settlementId: 'stl-bad',
            provider: 'VAST_PARTNER',
            providerSettlementRef: 'STMT-BAD',
            periodMonth: '2026-10',
            originalSettlementCurrency: 'USD',
            reportedGrossRevenueUnits: 10000n,
            providerFeeUnits: 0n,
            invalidTrafficDeductionUnits: 0n,
            otherDeductionUnits: 0n,
            netSettlementAmountUnits: 10000n,
            settlementStatus: 'PARTIAL_RECEIVED',
            reconciliationStatus: 'PENDING_EVIDENCE',
            conversionStatus: 'PENDING_EVIDENCE',
            actualReceivedAmountUnits: 60000n,
            actualReceivedCurrency: 'RWF',
            discrepancyAmountUnits: 5000n,
            createdAt: new Date(),
        });
        repo.attributionLines.push({
            id: 'line-1',
            reconciliationId: 'rec-1',
            providerSettlementId: 'stl-bad',
            provider: 'VAST_PARTNER',
            periodMonth: '2026-10',
            externalReportId: 'ext-dup-1',
            videoId: 'vid-1',
            channelId: 'ch-1',
            isShort: false,
            reportedGrossRevenueCents: 80000n,
            providerFeeCents: 0n,
            invalidTrafficDeductionCents: 0n,
            verifiedNetRevenueCents: 80000n,
            appliedCreatorShareBps: 5000,
            appliedShortsRateBps: null,
            standardCreatorShareCents: 40000n,
            creatorAttributableCents: 40000n,
            platformAttributableCents: 40000n,
            escrowWithheldCents: 0n,
            ledgerReferenceId: 'attr:dup:1',
            status: 'VERIFIED_CREDITED',
            currency: 'RWF',
        }, {
            id: 'line-2',
            reconciliationId: 'rec-1',
            provider: 'VAST_PARTNER',
            periodMonth: '2026-10',
            externalReportId: 'ext-dup-1',
            videoId: 'vid-1',
            channelId: 'ch-1',
            isShort: false,
            reportedGrossRevenueCents: 1000n,
            providerFeeCents: 0n,
            invalidTrafficDeductionCents: 0n,
            verifiedNetRevenueCents: 1000n,
            appliedCreatorShareBps: 5000,
            appliedShortsRateBps: null,
            standardCreatorShareCents: 500n,
            creatorAttributableCents: 500n,
            platformAttributableCents: 500n,
            escrowWithheldCents: 0n,
            ledgerReferenceId: 'attr:dup:1',
            status: 'VERIFIED_CREDITED',
            currency: 'RWF',
        });
        const faultyReport = await auditService.auditReconciliation({ periodMonth: '2026-10' });
        strict_1.default.equal(faultyReport.isBalanced, false);
        const codes = new Set(faultyReport.discrepancies.map((d) => d.code));
        strict_1.default.equal(codes.has('SETTLEMENT_PARTIAL_RECEIPT_DISCREPANCY'), true);
        strict_1.default.equal(codes.has('SETTLEMENT_MISSING_CONVERSION_EVIDENCE'), true);
        strict_1.default.equal(codes.has('SETTLEMENT_UNVERIFIED_ALLOCATION'), true);
        strict_1.default.equal(codes.has('SETTLEMENT_OVER_ALLOCATION'), true);
        strict_1.default.equal(codes.has('DUPLICATE_ATTRIBUTION_REPORT'), true);
        strict_1.default.equal(codes.has('DUPLICATE_LEDGER_REFERENCE'), true);
    });
});
(0, node_test_1.describe)('Phase 6C.2: SUPER_ADMIN HTTP Route Security, Mass Assignment & Bounded Pagination', () => {
    (0, node_test_1.it)('enforces 401/403 RBAC, strict validation, bounded pagination, and full settlement HTTP lifecycle', async () => {
        const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(prismaSim);
        const settlementService = new advertising_1.ProviderSettlementService(new advertising_1.PrismaProviderSettlementRepository(prismaSim));
        const reconRepo = new finance_1.InMemoryFinancialReconciliationRepository();
        reconRepo.listProviderSettlements = () => settlementService.listSettlements();
        const reconciliationService = new finance_1.FinancialReconciliationService(reconRepo);
        const headerAuth = (req, res, next) => {
            const role = req.headers['x-test-role'];
            if (!role || typeof role !== 'string') {
                res.status(401).json({ error: 'Unauthorized' });
                return;
            }
            req.user = { id: node_crypto_1.default.randomUUID(), role };
            next();
        };
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        app.use('/api/v1/admin', headerAuth, (req, res, next) => {
            // Test ceoDashboardRouter under mock auth context
            next();
        }, ceo_dashboard_route_1.ceoDashboardRouter);
        app.use('/api/v1/monetization', (0, monetization_route_1.createMonetizationRouter)({
            authenticateMiddleware: headerAuth,
            requireAdminMiddleware: admin_1.requireSuperAdmin,
            secret: 'test-ads-tracking-secret-unit',
            settlementService,
            reconciliationService,
        }));
        app.use('/api/v1/test-settlements', (0, settlements_route_1.createProviderSettlementsRouter)({
            authenticateMiddleware: headerAuth,
            requireOwnerMiddleware: admin_1.requireSuperAdmin,
            settlementService,
            reconciliationService,
        }));
        const baseUrl = await startAppServer(app);
        // 1. Unauthenticated -> 401
        const unauthRes = await fetch(`${baseUrl}/api/v1/test-settlements`);
        strict_1.default.equal(unauthRes.status, 401);
        // 2. ADMIN, MODERATOR, USER -> 403
        for (const role of ['ADMIN', 'MODERATOR', 'USER']) {
            const forbiddenGet = await fetch(`${baseUrl}/api/v1/test-settlements`, {
                headers: { 'x-test-role': role },
            });
            strict_1.default.equal(forbiddenGet.status, 403);
            const forbiddenPost = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-test-role': role },
                body: JSON.stringify({
                    provider: 'GOOGLE_ADSENSE',
                    providerSettlementRef: 'FORBIDDEN-1',
                    periodMonth: '2026-11',
                    settlementCurrency: 'USD',
                    reportedGrossRevenueUnits: '1000',
                }),
            });
            strict_1.default.equal(forbiddenPost.status, 403);
        }
        // 3. Invalid currency / invalid negative or float amount / mass-assignment rejected with 400
        const badCurr = await fetch(`${baseUrl}/api/v1/test-settlements/import`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({
                provider: 'GOOGLE_ADSENSE',
                providerSettlementRef: 'BAD-CURR',
                periodMonth: '2026-11',
                settlementCurrency: 'XYZ',
                reportedGrossRevenueUnits: '1000',
            }),
        });
        strict_1.default.equal(badCurr.status, 400);
        const badCurrBody = await badCurr.json();
        strict_1.default.equal(badCurrBody.code, 'INVALID_CURRENCY');
        const badAmt = await fetch(`${baseUrl}/api/v1/test-settlements`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({
                provider: 'GOOGLE_ADSENSE',
                providerSettlementRef: 'BAD-AMT',
                periodMonth: '2026-11',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: '-500',
            }),
        });
        strict_1.default.equal(badAmt.status, 400);
        const badAmtBody = await badAmt.json();
        strict_1.default.equal(badAmtBody.code, 'INVALID_AMOUNT');
        const massAssign = await fetch(`${baseUrl}/api/v1/test-settlements`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({
                provider: 'GOOGLE_ADSENSE',
                providerSettlementRef: 'MASS-1',
                periodMonth: '2026-11',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: '50000',
                actualReceivedAmountUnits: '50000',
                settlementStatus: 'ALLOCATED',
            }),
        });
        strict_1.default.equal(massAssign.status, 400);
        // 4. SUPER_ADMIN happy path: ingest -> confirm -> receipt FX -> detail -> history -> reconcile -> bounded list
        const createRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({
                provider: 'GOOGLE_ADSENSE',
                providerAccountRef: 'pub-main',
                providerSettlementRef: 'ADSENSE-2026-11',
                periodMonth: '2026-11',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: '50000',
                providerFeeUnits: '2500',
                invalidTrafficDeductionUnits: '500',
                settlementStatus: 'ESTIMATED',
            }),
        });
        strict_1.default.equal(createRes.status, 201);
        const createdJson = await createRes.json();
        const settlementId = createdJson.settlement.id;
        strict_1.default.equal(createdJson.settlement.netSettlementAmountUnits, '47000');
        const confirmRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/confirm`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({ targetStatus: 'CONFIRMED', supportingEvidenceRef: 'remit-2026-11' }),
        });
        strict_1.default.equal(confirmRes.status, 200);
        const receiptRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/receipt`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({
                actualReceivedAmountUnits: '634500',
                actualReceivedCurrency: 'RWF',
                bankReference: 'BK-2026-11-FINAL',
                supportingEvidenceRef: 'bk-stmt-11',
                actualConversion: {
                    sourceCurrency: 'USD',
                    sourceAmountUnits: '47000',
                    destinationCurrency: 'RWF',
                    destinationAmountUnits: '634500',
                    actualExchangeRate: '1350.00',
                    rateNumerator: '634500',
                    rateDenominator: '47000',
                    rateDirection: 'USD_TO_RWF',
                    conversionTimestamp: '2026-11-26T10:00:00.000Z',
                    conversionSource: 'Bank of Kigali',
                    conversionFeeUnits: '0',
                    conversionFeeCurrency: 'RWF',
                    externalTransactionRef: 'FX-BK-11',
                    supportingEvidenceRef: 'fx-slip-11',
                },
            }),
        });
        strict_1.default.equal(receiptRes.status, 200);
        const reconcileRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/reconcile`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({}),
        });
        strict_1.default.equal(reconcileRes.status, 200);
        const reconcileJson = await reconcileRes.json();
        strict_1.default.equal(reconcileJson.auditReport.isBalanced, true);
        strict_1.default.equal(reconcileJson.allocationAuthorized, false);
        strict_1.default.equal(reconcileJson.allocationBlockedCode, 'ATTRIBUTION_POLICY_UNCONFIGURED');
        const historyRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/history`, { headers: { 'x-test-role': 'SUPER_ADMIN' } });
        strict_1.default.equal(historyRes.status, 200);
        const historyJson = await historyRes.json();
        strict_1.default.equal(historyJson.events.length >= 3, true);
        const readyRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/allocation-ready`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({}),
        });
        strict_1.default.equal(readyRes.status, 200);
        const readyJson = await readyRes.json();
        strict_1.default.equal(readyJson.settlement.settlementStatus, 'ALLOCATION_READY');
        strict_1.default.equal(readyJson.allocationAuthorized, false);
        const allocRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/allocate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
            body: JSON.stringify({}),
        });
        strict_1.default.equal(allocRes.status, 501);
        const allocJson = await allocRes.json();
        strict_1.default.equal(allocJson.code, 'ATTRIBUTION_POLICY_UNCONFIGURED');
        const listRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements?page=1&limit=999`, { headers: { 'x-test-role': 'SUPER_ADMIN' } });
        strict_1.default.equal(listRes.status, 200);
        const listJson = await listRes.json();
        strict_1.default.equal(listJson.pagination.limit, 100);
        strict_1.default.equal(listJson.providerSettlements.length, 1);
    });
});
(0, node_test_1.describe)('Phase 6C.2: Legacy PaymentService Production Isolation', () => {
    (0, node_test_1.it)('blocks deprecated PaymentService routes in production with 410 and rejects non-RWF currencies', async () => {
        process.env.NODE_ENV = 'production';
        const passAuth = (req, _res, next) => {
            req.user = { id: 'user-1', role: 'USER' };
            next();
        };
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        app.use('/api/v1/wallet/request-payout', (0, wallet_route_1.createPayoutRouter)(passAuth, { paymentService: {} }));
        app.use('/api/v1/payments', (0, wallet_route_1.createPaymentWebhookRouter)({ paymentService: {} }));
        const baseUrl = await startAppServer(app);
        const payoutRes = await fetch(`${baseUrl}/api/v1/wallet/request-payout`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ amountCents: 1000 }),
        });
        strict_1.default.equal(payoutRes.status, 410);
        const payoutJson = await payoutRes.json();
        strict_1.default.match(payoutJson.error, /Withdrawals are not available yet/);
        strict_1.default.equal(payoutJson.code, undefined);
        const webhookRes = await fetch(`${baseUrl}/api/v1/payments/webhooks/MTN_MOMO`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ status: 'PAID' }),
        });
        strict_1.default.equal(webhookRes.status, 410);
        const legacySvc = new paymentService_1.PaymentService();
        const legacyUsdRes = await legacySvc.requestPayout('ch-1', {
            amountCents: 1000n,
            currency: 'USD',
            provider: 'MTN_MOMO',
            phoneNumber: '0780000000',
            idempotencyKey: 'legacy-usd-block',
        });
        strict_1.default.equal(legacyUsdRes.success, false);
        strict_1.default.equal(legacyUsdRes.error, 'CURRENCY_MISMATCH');
    });
});
