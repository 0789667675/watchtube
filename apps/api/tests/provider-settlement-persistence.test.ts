import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import express, { RequestHandler } from 'express';
import { afterEach, describe, it } from 'node:test';
import {
  FinancialReconciliationService,
  InMemoryFinancialReconciliationRepository,
  InvalidCurrencyError,
  InvalidExchangeRateError,
} from '../src/services/finance';
import { resetFinancialSchemaCapabilitiesCache } from '../src/services/finance/schemaCapabilities';
import {
  AttributionPolicyError,
  MigrationRequiredError,
  PrismaProviderSettlementRepository,
  ProviderSettlementError,
  ProviderSettlementService,
} from '../src/services/advertising';
import { PaymentService } from '../src/services/payments/paymentService';
import { createPayoutRouter, createPaymentWebhookRouter } from '../src/routes/wallet.route';
import { createProviderSettlementsRouter } from '../src/routes/settlements.route';
import { createMonetizationRouter } from '../src/routes/monetization.route';
import { ceoDashboardRouter } from '../src/routes/ceo-dashboard.route';
import { requireSuperAdmin } from '../src/middleware/admin';

function createMigratedColumnsProbe(migrated: boolean) {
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

function createTransactionalPrismaSettlementSimulator(options?: {
  migrated?: boolean;
  failOnEventInsert?: boolean;
}) {
  const migrated = options?.migrated ?? true;
  let settlements: any[] = [];
  let conversions: any[] = [];
  let events: any[] = [];

  const attachRelations = (row: any, include?: any) => {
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
      create: async ({ data, include }: any) => {
        if (!migrated) {
          throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
        }
        const conflict = settlements.find(
          (s) =>
            s.provider === data.provider &&
            s.providerAccountRef === (data.providerAccountRef ?? '') &&
            s.periodMonth === data.periodMonth &&
            s.providerSettlementRef === data.providerSettlementRef
        );
        if (conflict) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const now = new Date();
        const created = {
          ...data,
          id: data.id || crypto.randomUUID(),
          providerAccountRef: data.providerAccountRef ?? '',
          createdAt: now,
          updatedAt: now,
        };
        settlements.push(created);
        return attachRelations(created, include);
      },
      findUnique: async ({ where, include }: any) => {
        if (!migrated) {
          throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
        }
        const comp = where.provider_providerAccountRef_periodMonth_providerSettlementRef;
        const found = comp
          ? settlements.find(
              (s) =>
                s.provider === comp.provider &&
                s.providerAccountRef === (comp.providerAccountRef ?? '') &&
                s.periodMonth === comp.periodMonth &&
                s.providerSettlementRef === comp.providerSettlementRef
            )
          : settlements.find((s) => s.id === where.id);
        return found ? attachRelations(found, include) : null;
      },
      findFirst: async ({ where, include }: any) => {
        if (!migrated) {
          throw { code: 'P2021', message: 'The table `ProviderSettlement` does not exist.' };
        }
        const found = settlements.find((s) => {
          if (where.provider !== undefined && s.provider !== where.provider) return false;
          if (where.providerAccountRef !== undefined && s.providerAccountRef !== where.providerAccountRef) return false;
          if (where.periodMonth !== undefined && s.periodMonth !== where.periodMonth) return false;
          if (where.providerSettlementRef !== undefined && s.providerSettlementRef !== where.providerSettlementRef) {
            return false;
          }
          return true;
        });
        return found ? attachRelations(found, include) : null;
      },
      update: async ({ where, data, include }: any) => {
        const idx = settlements.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error('Record not found');
        settlements[idx] = {
          ...settlements[idx],
          ...data,
          updatedAt: new Date(),
        };
        return attachRelations(settlements[idx], include);
      },
      count: async ({ where }: any) => {
        return settlements.filter((s) => matchesWhere(s, where)).length;
      },
      findMany: async ({ where, skip = 0, take = 50, include }: any) => {
        const filtered = settlements
          .filter((s) => matchesWhere(s, where))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return filtered.slice(skip, skip + take).map((s) => attachRelations(s, include));
      },
    },
    actualCurrencyConversion: {
      create: async ({ data }: any) => {
        if (!migrated) {
          throw { code: 'P2021', message: 'The table `ActualCurrencyConversion` does not exist.' };
        }
        const dup = conversions.find((c) => c.externalTransactionRef === data.externalTransactionRef);
        if (dup) {
          const err: any = new Error('Unique constraint failed on externalTransactionRef');
          err.code = 'P2002';
          throw err;
        }
        const created = {
          ...data,
          id: data.id || crypto.randomUUID(),
          createdAt: new Date(),
        };
        conversions.push(created);
        return { ...created };
      },
    },
    providerSettlementEvent: {
      create: async ({ data }: any) => {
        if (options?.failOnEventInsert && data.eventType === 'RECEIPT_RECORDED') {
          throw new Error('SIMULATED_EVENT_WRITE_FAILURE');
        }
        const created = {
          ...data,
          id: data.id || crypto.randomUUID(),
          createdAt: new Date(),
        };
        events.push(created);
        return { ...created };
      },
      findMany: async ({ where }: any) => {
        return events
          .filter((e) => e.settlementId === where.settlementId)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
    },
    revenueReconciliation: {
      findMany: async () => [],
    },
  });

  const matchesWhere = (row: any, where: any = {}) => {
    if (where.provider && row.provider !== where.provider) return false;
    if (where.providerAccountRef !== undefined && row.providerAccountRef !== where.providerAccountRef) return false;
    if (where.periodMonth && row.periodMonth !== where.periodMonth) return false;
    if (where.settlementCurrency && row.settlementCurrency !== where.settlementCurrency) return false;
    if (where.settlementStatus && row.settlementStatus !== where.settlementStatus) return false;
    if (where.reconciliationStatus && row.reconciliationStatus !== where.reconciliationStatus) return false;
    return true;
  };

  const client: any = {
    ...makeTxClient(),
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const snapSettlements = settlements.map((s) => ({ ...s }));
      const snapConversions = conversions.map((c) => ({ ...c }));
      const snapEvents = events.map((e) => ({ ...e }));
      try {
        return await fn(makeTxClient());
      } catch (err) {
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

const activeServers: Server[] = [];
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

afterEach(async () => {
  await Promise.all(
    activeServers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
        })
    )
  );
  if (ORIGINAL_NODE_ENV === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
  }
});

async function startAppServer(app: express.Express): Promise<string> {
  const server = createServer(app);
  activeServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

describe('Phase 6C.2: Persistent Provider Settlements Repository & Lifecycle', () => {
  it('persists settlements, isolates uniqueness by providerAccountRef, handles replays, and rejects conflicting duplicates', async () => {
    const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
    resetFinancialSchemaCapabilitiesCache(prismaSim);

    const repo = new PrismaProviderSettlementRepository(prismaSim);
    const service = new ProviderSettlementService(repo);
    const actor = { actorId: crypto.randomUUID(), actorRole: 'SUPER_ADMIN' };

    const first = await service.ingestProviderSettlement({
      provider: 'GOOGLE_ADSENSE',
      providerAccountRef: 'pub-acct-001',
      providerSettlementRef: 'STMT-2026-09',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 500_00n,
      providerFeeUnits: 25_00n,
      invalidTrafficDeductionUnits: 5_00n,
      settlementStatus: 'ESTIMATED',
      supportingEvidenceRef: 'adsense-stmt-2026-09-a',
      actor,
    });

    assert.equal(first.idempotentReplay, false);
    assert.equal(first.settlement.originalSettlementCurrency, 'USD');
    assert.equal(first.settlement.netSettlementAmountUnits, 470_00n);

    // Same reference on a different providerAccountRef succeeds independently
    const differentAccount = await service.ingestProviderSettlement({
      provider: 'GOOGLE_ADSENSE',
      providerAccountRef: 'pub-acct-002',
      providerSettlementRef: 'STMT-2026-09',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 300_00n,
      actor,
    });
    assert.equal(differentAccount.idempotentReplay, false);
    assert.notEqual(differentAccount.settlement.settlementId, first.settlement.settlementId);

    // Identical replay returns idempotentReplay: true without creating a duplicate row
    const replay = await service.ingestProviderSettlement({
      provider: 'GOOGLE_ADSENSE',
      providerAccountRef: 'pub-acct-001',
      providerSettlementRef: 'STMT-2026-09',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 500_00n,
      providerFeeUnits: 25_00n,
      invalidTrafficDeductionUnits: 5_00n,
      actor,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.settlement.settlementId, first.settlement.settlementId);

    // Conflicting financial figures on same key are rejected and logged
    await assert.rejects(
      () =>
        service.ingestProviderSettlement({
          provider: 'GOOGLE_ADSENSE',
          providerAccountRef: 'pub-acct-001',
          providerSettlementRef: 'STMT-2026-09',
          periodMonth: '2026-09',
          settlementCurrency: 'USD',
          reportedGrossRevenueUnits: 999_00n,
          actor,
        }),
      (err: unknown) => err instanceof ProviderSettlementError && err.code === 'IDEMPOTENCY_CONFLICT'
    );

    const history = await service.getSettlementHistory(first.settlement.settlementId);
    assert.equal(history.some((e) => e.eventType === 'IMPORTED'), true);
    assert.equal(history.some((e) => e.eventType === 'CONFLICT_REJECTED'), true);
  });

  it('enforces ACID rollback when event persistence fails during FX conversion', async () => {
    const prismaSim = createTransactionalPrismaSettlementSimulator({
      migrated: true,
      failOnEventInsert: true,
    });
    resetFinancialSchemaCapabilitiesCache(prismaSim);

    const repo = new PrismaProviderSettlementRepository(prismaSim);
    const service = new ProviderSettlementService(repo);
    const actor = { actorId: crypto.randomUUID(), actorRole: 'SUPER_ADMIN' };

    const ingested = await service.ingestProviderSettlement({
      provider: 'DIRECT_AD_PARTNER',
      providerSettlementRef: 'INV-ROLLBACK-1',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 100_00n,
      settlementStatus: 'CONFIRMED',
      actor,
    });

    await assert.rejects(
      () =>
        service.confirmSettlementReceipt({
          settlementId: ingested.settlement.settlementId,
          actualReceivedAmountUnits: 135_000n,
          actualReceivedCurrency: 'RWF',
          bankReference: 'BK-SWIFT-ROLLBACK-1',
          supportingEvidenceRef: 'bk-stmt-rb-1',
          actualConversion: {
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
            externalTransactionRef: 'BK-FX-ROLLBACK-1',
            supportingEvidenceRef: 'bk-stmt-rb-1',
          },
          actor,
        }),
      /SIMULATED_EVENT_WRITE_FAILURE/
    );

    const dump = prismaSim._dump();
    assert.equal(dump.conversions.length, 0, 'Conversion write must roll back on transaction failure');
    const reloaded = await repo.findSettlementById(ingested.settlement.settlementId);
    assert.equal(reloaded?.settlementStatus, 'CONFIRMED', 'Settlement status must roll back cleanly');
  });

  it('fails closed with 503 MigrationRequiredError when PostgreSQL migration has not been applied', async () => {
    const unmigratedClient = createTransactionalPrismaSettlementSimulator({ migrated: false });
    resetFinancialSchemaCapabilitiesCache(unmigratedClient);

    const repo = new PrismaProviderSettlementRepository(unmigratedClient);
    const service = new ProviderSettlementService(repo);

    await assert.rejects(
      () => service.listSettlementsPaginated({ page: 1, limit: 20 }),
      (err: unknown) => err instanceof MigrationRequiredError && err.statusCode === 503
    );
  });

  it('handles USD->USD direct receipt, USD->RWF verified FX, partial installment accumulation, revisions, and policy gates', async () => {
    const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
    resetFinancialSchemaCapabilitiesCache(prismaSim);

    const repo = new PrismaProviderSettlementRepository(prismaSim);
    const service = new ProviderSettlementService(repo);
    const actor = { actorId: crypto.randomUUID(), actorRole: 'SUPER_ADMIN' };

    // 1. Revise ESTIMATED settlement before confirmation, block invalid revision later
    const usdDirect = await service.ingestProviderSettlement({
      provider: 'VAST_NETWORK',
      providerSettlementRef: 'VAST-USD-01',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 200_00n,
      settlementStatus: 'ESTIMATED',
      actor,
    });

    const revised = await service.recordProviderReportRevision({
      settlementId: usdDirect.settlement.settlementId,
      reportedGrossRevenueUnits: 220_00n,
      providerFeeUnits: 20_00n,
      reason: 'Updated final month impression closeout',
      supportingEvidenceRef: 'vast-rev-2',
      actor,
    });
    assert.equal(revised.netSettlementAmountUnits, 200_00n);

    // Same-currency receipt requires zero FX conversion record
    const confirmedUsd = await service.confirmProviderStatement({
      settlementId: usdDirect.settlement.settlementId,
      targetStatus: 'CONFIRMED',
      actor,
    });
    assert.equal(confirmedUsd.settlementStatus, 'CONFIRMED');

    const receivedUsd = await service.confirmSettlementReceipt({
      settlementId: usdDirect.settlement.settlementId,
      actualReceivedAmountUnits: 200_00n,
      actualReceivedCurrency: 'USD',
      bankReference: 'USD-WIRE-01',
      supportingEvidenceRef: 'wire-receipt-01',
      actor,
    });
    assert.equal(receivedUsd.settlementStatus, 'FUNDS_RECEIVED');
    assert.equal(receivedUsd.conversionStatus, 'NOT_REQUIRED');
    assert.equal(receivedUsd.actualConversion, undefined);

    // Exact same receipt replays idempotently
    const sameReplay = await service.confirmSettlementReceipt({
      settlementId: usdDirect.settlement.settlementId,
      actualReceivedAmountUnits: 200_00n,
      actualReceivedCurrency: 'USD',
      bankReference: 'USD-WIRE-01',
      supportingEvidenceRef: 'wire-receipt-01',
      actor,
    });
    assert.equal(sameReplay.settlementId, receivedUsd.settlementId);

    // Conflicting duplicate receipt reference cannot overwrite settled receipt
    await assert.rejects(
      () =>
        service.confirmSettlementReceipt({
          settlementId: usdDirect.settlement.settlementId,
          actualReceivedAmountUnits: 210_00n,
          actualReceivedCurrency: 'USD',
          bankReference: 'USD-WIRE-02-CONFLICT',
          supportingEvidenceRef: 'wire-receipt-02',
          actor,
        }),
      (err: unknown) => err instanceof ProviderSettlementError && err.code === 'DUPLICATE_RECEIPT_CONFLICT'
    );

    // Allocation gate blocks without approved Founder creatorShareBasisPoints policy (even when FUNDS_RECEIVED)
    await assert.rejects(
      () => service.prepareSettlementForAllocation(usdDirect.settlement.settlementId, null),
      (err: unknown) => err instanceof AttributionPolicyError && err.statusCode === 501
    );

    // Post-receipt revision recalculates discrepancy without mutating cash received
    const postReceiptRev = await service.recordProviderReportRevision({
      settlementId: usdDirect.settlement.settlementId,
      reportedGrossRevenueUnits: 250_00n,
      reason: 'Late provider report adjustment creating shortfall discrepancy',
      actor,
    });
    assert.equal(postReceiptRev.reconciliationStatus, 'DISCREPANCY_DETECTED');
    assert.equal(postReceiptRev.discrepancyAmountUnits, 50_00n);

    // Revising after settlement is ALLOCATED is forbidden (409 ALREADY_ALLOCATED)
    await repo.applyLifecycleUpdate(usdDirect.settlement.settlementId, {
      fromStatuses: ['FUNDS_RECEIVED'],
      newStatus: 'ALLOCATED',
      eventType: 'TEST_ALLOCATED',
      actor,
    });
    await assert.rejects(
      () =>
        service.recordProviderReportRevision({
          settlementId: usdDirect.settlement.settlementId,
          reportedGrossRevenueUnits: 260_00n,
          reason: 'Attempted revision after allocation',
          actor,
        }),
      (err: unknown) => err instanceof ProviderSettlementError && err.code === 'ALREADY_ALLOCATED' && err.statusCode === 409
    );

    // 2. Partial installments accumulating to full settlement
    const partial = await service.ingestProviderSettlement({
      provider: 'DIRECT_SPONSOR',
      providerSettlementRef: 'SPONSOR-PARTIAL-01',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 100_00n,
      settlementStatus: 'PAYMENT_INITIATED',
      actor,
    });

    const installment1 = await service.confirmSettlementReceipt({
      settlementId: partial.settlement.settlementId,
      actualReceivedAmountUnits: 70_00n,
      actualReceivedCurrency: 'USD',
      isPartialReceipt: true,
      bankReference: 'PARTIAL-WIRE-1',
      supportingEvidenceRef: 'wire-partial-1',
      actor,
    });
    assert.equal(installment1.settlementStatus, 'PARTIAL_RECEIVED');
    assert.equal(installment1.reconciliationStatus, 'PARTIAL_DISCREPANCY');
    assert.equal(installment1.discrepancyAmountUnits, 30_00n);

    const installment2 = await service.confirmSettlementReceipt({
      settlementId: partial.settlement.settlementId,
      actualReceivedAmountUnits: 30_00n,
      actualReceivedCurrency: 'USD',
      bankReference: 'PARTIAL-WIRE-2',
      supportingEvidenceRef: 'wire-partial-2',
      actor,
    });
    assert.equal(installment2.settlementStatus, 'FUNDS_RECEIVED');
    assert.equal(installment2.actualReceivedAmountUnits, 100_00n);
    assert.equal(installment2.discrepancyAmountUnits, 0n);

    // 3. Reject reversed FX rateDirection (e.g. RWF_TO_USD when sourceCurrency is USD)
    const badFx = await service.ingestProviderSettlement({
      provider: 'BAD_FX_TEST',
      providerSettlementRef: 'BAD-FX-01',
      periodMonth: '2026-09',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 100_00n,
      settlementStatus: 'CONFIRMED',
      actor,
    });

    await assert.rejects(
      () =>
        service.confirmSettlementReceipt({
          settlementId: badFx.settlement.settlementId,
          actualReceivedAmountUnits: 135_000n,
          actualReceivedCurrency: 'RWF',
          supportingEvidenceRef: 'ev-err-1',
          actualConversion: {
            sourceCurrency: 'USD',
            sourceAmountUnits: 100_00n,
            destinationCurrency: 'RWF',
            destinationAmountUnits: 135_000n,
            actualExchangeRate: '1350',
            rateNumerator: 135_000n,
            rateDenominator: 100_00n,
            rateDirection: 'RWF_TO_USD',
            conversionTimestamp: new Date(),
            conversionSource: 'Test Bank',
            externalTransactionRef: 'FX-ERR-1',
            supportingEvidenceRef: 'ev-err-1',
          },
          actor,
        }),
      (err: unknown) => err instanceof InvalidExchangeRateError
    );

    // 4. Reject invalid currency code
    await assert.rejects(
      () =>
        service.ingestProviderSettlement({
          provider: 'BAD_CURR',
          providerSettlementRef: 'BAD-CURR-01',
          periodMonth: '2026-09',
          settlementCurrency: 'ZZZ',
          reportedGrossRevenueUnits: 100n,
          actor,
        }),
      (err: unknown) => err instanceof InvalidCurrencyError
    );
  });
});

describe('Phase 6C.2: Settlement Reconciliation Pass 8 Audit', () => {
  it('detects missing FX evidence, partial shortfall, over-allocation, duplicate reports, and isolates currency summaries', async () => {
    const repo = new InMemoryFinancialReconciliationRepository();
    const auditService = new FinancialReconciliationService(repo);

    // Balanced USD -> RWF converted settlement
    repo.providerSettlements.push({
      settlementId: 'stl-conv-ok',
      provider: 'GOOGLE_ADSENSE',
      providerSettlementRef: 'STMT-FX-OK',
      periodMonth: '2026-10',
      originalSettlementCurrency: 'USD',
      reportedGrossRevenueUnits: 100_00n,
      providerFeeUnits: 0n,
      invalidTrafficDeductionUnits: 0n,
      otherDeductionUnits: 0n,
      netSettlementAmountUnits: 100_00n,
      settlementStatus: 'CONVERTED',
      reconciliationStatus: 'RECONCILED',
      conversionStatus: 'VERIFIED',
      actualReceivedAmountUnits: 135_000n,
      actualReceivedCurrency: 'RWF',
      actualConversion: {
        conversionId: 'conv-ok-1',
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
    assert.equal(cleanReport.isBalanced, true);
    assert.equal(cleanReport.settlementsByCurrency?.USD.reportedNetByOriginalCurrency, '10000');
    assert.equal(cleanReport.settlementsByCurrency?.USD.actualReceivedByActualCurrency, '0');
    assert.equal(cleanReport.settlementsByCurrency?.RWF.actualReceivedByActualCurrency, '135000');
    assert.equal(cleanReport.metrics.providerSettlementCount, 1);

    // Partial + Missing conversion evidence + unverified over-allocation
    repo.providerSettlements.push({
      settlementId: 'stl-bad',
      provider: 'VAST_PARTNER',
      providerSettlementRef: 'STMT-BAD',
      periodMonth: '2026-10',
      originalSettlementCurrency: 'USD',
      reportedGrossRevenueUnits: 100_00n,
      providerFeeUnits: 0n,
      invalidTrafficDeductionUnits: 0n,
      otherDeductionUnits: 0n,
      netSettlementAmountUnits: 100_00n,
      settlementStatus: 'PARTIAL_RECEIVED',
      reconciliationStatus: 'PENDING_EVIDENCE',
      conversionStatus: 'PENDING_EVIDENCE',
      actualReceivedAmountUnits: 60_000n,
      actualReceivedCurrency: 'RWF',
      discrepancyAmountUnits: 50_00n,
      createdAt: new Date(),
    });

    repo.attributionLines.push(
      {
        id: 'line-1',
        reconciliationId: 'rec-1',
        providerSettlementId: 'stl-bad',
        provider: 'VAST_PARTNER',
        periodMonth: '2026-10',
        externalReportId: 'ext-dup-1',
        videoId: 'vid-1',
        channelId: 'ch-1',
        isShort: false,
        reportedGrossRevenueCents: 80_000n,
        providerFeeCents: 0n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 80_000n,
        appliedCreatorShareBps: 5000,
        appliedShortsRateBps: null,
        standardCreatorShareCents: 40_000n,
        creatorAttributableCents: 40_000n,
        platformAttributableCents: 40_000n,
        escrowWithheldCents: 0n,
        ledgerReferenceId: 'attr:dup:1',
        status: 'VERIFIED_CREDITED',
        currency: 'RWF',
      },
      {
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
      }
    );

    const faultyReport = await auditService.auditReconciliation({ periodMonth: '2026-10' });
    assert.equal(faultyReport.isBalanced, false);
    const codes = new Set(faultyReport.discrepancies.map((d) => d.code));
    assert.equal(codes.has('SETTLEMENT_PARTIAL_RECEIPT_DISCREPANCY'), true);
    assert.equal(codes.has('SETTLEMENT_MISSING_CONVERSION_EVIDENCE'), true);
    assert.equal(codes.has('SETTLEMENT_UNVERIFIED_ALLOCATION'), true);
    assert.equal(codes.has('SETTLEMENT_OVER_ALLOCATION'), true);
    assert.equal(codes.has('DUPLICATE_ATTRIBUTION_REPORT'), true);
    assert.equal(codes.has('DUPLICATE_LEDGER_REFERENCE'), true);
  });
});

describe('Phase 6C.2: SUPER_ADMIN HTTP Route Security, Mass Assignment & Bounded Pagination', () => {
  it('enforces 401/403 RBAC, strict validation, bounded pagination, and full settlement HTTP lifecycle', async () => {
    const prismaSim = createTransactionalPrismaSettlementSimulator({ migrated: true });
    resetFinancialSchemaCapabilitiesCache(prismaSim);
    const settlementService = new ProviderSettlementService(
      new PrismaProviderSettlementRepository(prismaSim)
    );
    const reconRepo = new InMemoryFinancialReconciliationRepository();
    reconRepo.listProviderSettlements = () => settlementService.listSettlements();
    const reconciliationService = new FinancialReconciliationService(reconRepo);

    const headerAuth: RequestHandler = (req: any, res, next) => {
      const role = req.headers['x-test-role'];
      if (!role || typeof role !== 'string') {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      req.user = { id: crypto.randomUUID(), role };
      next();
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin',
      headerAuth,
      (req: any, res, next) => {
        // Test ceoDashboardRouter under mock auth context
        next();
      },
      ceoDashboardRouter
    );
    app.use(
      '/api/v1/monetization',
      createMonetizationRouter({
        authenticateMiddleware: headerAuth,
        requireAdminMiddleware: requireSuperAdmin,
        secret: 'test-ads-tracking-secret-unit',
        settlementService,
        reconciliationService,
      })
    );
    app.use(
      '/api/v1/test-settlements',
      createProviderSettlementsRouter({
        authenticateMiddleware: headerAuth,
        requireOwnerMiddleware: requireSuperAdmin,
        settlementService,
        reconciliationService,
      })
    );

    const baseUrl = await startAppServer(app);

    // 1. Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/api/v1/test-settlements`);
    assert.equal(unauthRes.status, 401);

    // 2. ADMIN, MODERATOR, USER -> 403
    for (const role of ['ADMIN', 'MODERATOR', 'USER']) {
      const forbiddenGet = await fetch(`${baseUrl}/api/v1/test-settlements`, {
        headers: { 'x-test-role': role },
      });
      assert.equal(forbiddenGet.status, 403);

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
      assert.equal(forbiddenPost.status, 403);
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
    assert.equal(badCurr.status, 400);
    const badCurrBody: any = await badCurr.json();
    assert.equal(badCurrBody.code, 'INVALID_CURRENCY');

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
    assert.equal(badAmt.status, 400);
    const badAmtBody: any = await badAmt.json();
    assert.equal(badAmtBody.code, 'INVALID_AMOUNT');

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
    assert.equal(massAssign.status, 400);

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
    assert.equal(createRes.status, 201);
    const createdJson: any = await createRes.json();
    const settlementId = createdJson.settlement.id;
    assert.equal(createdJson.settlement.netSettlementAmountUnits, '47000');

    const confirmRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/confirm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
        body: JSON.stringify({ targetStatus: 'CONFIRMED', supportingEvidenceRef: 'remit-2026-11' }),
      }
    );
    assert.equal(confirmRes.status, 200);

    const receiptRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/receipt`,
      {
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
      }
    );
    assert.equal(receiptRes.status, 200);

    const reconcileRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/reconcile`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(reconcileRes.status, 200);
    const reconcileJson: any = await reconcileRes.json();
    assert.equal(reconcileJson.auditReport.isBalanced, true);
    assert.equal(reconcileJson.allocationAuthorized, false);
    assert.equal(reconcileJson.allocationBlockedCode, 'ATTRIBUTION_POLICY_UNCONFIGURED');

    const historyRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/history`,
      { headers: { 'x-test-role': 'SUPER_ADMIN' } }
    );
    assert.equal(historyRes.status, 200);
    const historyJson: any = await historyRes.json();
    assert.equal(historyJson.events.length >= 3, true);

    const readyRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/allocation-ready`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(readyRes.status, 200);
    const readyJson: any = await readyRes.json();
    assert.equal(readyJson.settlement.settlementStatus, 'ALLOCATION_READY');
    assert.equal(readyJson.allocationAuthorized, false);

    const allocRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlementId}/allocate`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-role': 'SUPER_ADMIN' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(allocRes.status, 501);
    const allocJson: any = await allocRes.json();
    assert.equal(allocJson.code, 'ATTRIBUTION_POLICY_UNCONFIGURED');

    const listRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements?page=1&limit=999`,
      { headers: { 'x-test-role': 'SUPER_ADMIN' } }
    );
    assert.equal(listRes.status, 200);
    const listJson: any = await listRes.json();
    assert.equal(listJson.pagination.limit, 100);
    assert.equal(listJson.providerSettlements.length, 1);
  });
});

describe('Phase 6C.2: Legacy PaymentService Production Isolation', () => {
  it('blocks deprecated PaymentService routes in production with 410 and rejects non-RWF currencies', async () => {
    process.env.NODE_ENV = 'production';
    const passAuth: RequestHandler = (req: any, _res, next) => {
      req.user = { id: 'user-1', role: 'USER' };
      next();
    };
    const app = express();
    app.use(express.json());
    app.use('/api/v1/wallet/request-payout', createPayoutRouter(passAuth, { paymentService: {} as any }));
    app.use('/api/v1/payments', createPaymentWebhookRouter({ paymentService: {} as any }));

    const baseUrl = await startAppServer(app);

    const payoutRes = await fetch(`${baseUrl}/api/v1/wallet/request-payout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountCents: 1000 }),
    });
    assert.equal(payoutRes.status, 410);
    const payoutJson: any = await payoutRes.json();
    assert.match(payoutJson.error, /Withdrawals are not available yet/);
    assert.equal(payoutJson.code, undefined);

    const webhookRes = await fetch(`${baseUrl}/api/v1/payments/webhooks/MTN_MOMO`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'PAID' }),
    });
    assert.equal(webhookRes.status, 410);

    const legacySvc = new PaymentService();
    const legacyUsdRes = await legacySvc.requestPayout('ch-1', {
      amountCents: 1000n,
      currency: 'USD',
      provider: 'MTN_MOMO',
      phoneNumber: '0780000000',
      idempotencyKey: 'legacy-usd-block',
    });
    assert.equal(legacyUsdRes.success, false);
    assert.equal(legacyUsdRes.error, 'CURRENCY_MISMATCH');
  });
});
