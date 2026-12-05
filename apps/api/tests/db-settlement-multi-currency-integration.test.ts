import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import path from 'node:path';
import express, { RequestHandler } from 'express';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@watchtube/database';
import {
  AttributionPolicyError,
  AttributionValidationError,
  PrismaProviderSettlementRepository,
  PrismaRevenueAttributionRepository,
  ProviderSettlementError,
  ProviderSettlementService,
  RevenueAllocationPolicy,
  RevenueAttributionService,
} from '../src/services/advertising';
import {
  CreatorFinancialStatementService,
  deriveAllChannelBalancesFromEntries,
  deriveChannelBalanceFromEntries,
  DEFAULT_CREATOR_CURRENCY,
  DEFAULT_LEGACY_CURRENCY,
  EscrowLifecycleError,
  EscrowLifecycleService,
  FinancialReconciliationService,
  formatMonetaryAmount,
  InvalidCurrencyError,
  InvalidExchangeRateError,
  LEDGER_CURRENCY,
  MissingConversionEvidenceError,
  PrismaFinancialReconciliationRepository,
  PrismaWalletLedgerRepository,
  WalletLedgerService,
} from '../src/services/finance';
import {
  getFinancialSchemaCapabilities,
  resetFinancialSchemaCapabilitiesCache,
} from '../src/services/finance/schemaCapabilities';
import {
  createMonetizationRouter,
  createRevenueReconciliationRouter,
} from '../src/routes/monetization.route';
import { createProviderSettlementsRouter } from '../src/routes/settlements.route';
import { createWalletRouter } from '../src/routes/wallet.route';
import { requireSuperAdmin } from '../src/middleware/admin';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function findRepoRoot(): string {
  let cursor = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cursor, 'packages', 'database', 'prisma', 'schema.prisma'))) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.resolve(process.cwd(), '../..');
}

function parseEnvValue(envFilePath: string, key: string): string | undefined {
  if (!fs.existsSync(envFilePath)) return undefined;
  const raw = fs.readFileSync(envFilePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    if (trimmed.slice(0, eqIdx).trim() !== key) continue;
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    return val;
  }
  return undefined;
}

function resolveValidatedLocalBaseUrl(): string {
  const repoRoot = findRepoRoot();
  const dbEnvPath = path.join(repoRoot, 'packages', 'database', '.env');
  const candidate =
    process.env.WATCHTUBE_DATABASE_URL ||
    process.env.DATABASE_URL ||
    parseEnvValue(dbEnvPath, 'WATCHTUBE_DATABASE_URL') ||
    parseEnvValue(dbEnvPath, 'DATABASE_URL');

  if (!candidate) {
    throw new Error('No local PostgreSQL URL available to provision an isolated disposable test database.');
  }

  const parsed = new URL(candidate);
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('Isolated PostgreSQL verification requires a postgresql:// URL.');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing non-loopback PostgreSQL host "${parsed.hostname}" for isolated disposable test DB provisioning.`
    );
  }
  return candidate;
}

function buildDbUrlForDatabase(baseUrl: string, dbName: string): string {
  const u = new URL(baseUrl);
  u.pathname = `/${dbName}`;
  u.search = '';
  return u.toString();
}

function splitPostgresStatements(sql: string): string[] {
  const statements: string[] = [];
  let buf = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag: string | null = null;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        buf += ch;
      }
      i += 1;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        buf += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
      } else {
        buf += ch;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      buf += ch;
      if (ch === "'" && next === "'") {
        buf += "'";
        i += 2;
      } else {
        if (ch === "'") inSingle = false;
        i += 1;
      }
      continue;
    }
    if (inDouble) {
      buf += ch;
      if (ch === '"' && next === '"') {
        buf += '"';
        i += 2;
      } else {
        if (ch === '"') inDouble = false;
        i += 1;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      buf += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      buf += ch;
      i += 1;
      continue;
    }
    if (ch === '$') {
      const m = sql.slice(i).match(/^\$[a-zA-Z0-9_]*\$/);
      if (m) {
        dollarTag = m[0];
        buf += dollarTag;
        i += dollarTag.length;
        continue;
      }
    }
    if (ch === ';') {
      const stmt = buf.trim();
      buf = '';
      if (stmt && !/^(BEGIN|COMMIT)$/i.test(stmt)) {
        statements.push(stmt);
      }
      i += 1;
      continue;
    }

    buf += ch;
    i += 1;
  }

  const tail = buf.trim();
  if (tail && !/^(BEGIN|COMMIT)$/i.test(tail)) {
    statements.push(tail);
  }
  return statements;
}

async function executeSqlScript(prisma: PrismaClient, sqlText: string): Promise<void> {
  for (const stmt of splitPostgresStatements(sqlText)) {
    await prisma.$executeRawUnsafe(stmt);
  }
}

function extractRollbackStatements(proposedSql: string): string[] {
  const lines = proposedSql.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes('ROLLBACK RUNBOOK:'));
  assert.notEqual(startIdx, -1, 'proposed_multi_currency_migration.sql must include ROLLBACK RUNBOOK');
  const sqlLines: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      trimmed.startsWith('-- DROP ') ||
      trimmed.startsWith('-- ALTER ')
    ) {
      sqlLines.push(trimmed.slice(3));
    }
  }
  return splitPostgresStatements(sqlLines.join('\n'));
}

async function assertPgTriggerRejects(fn: () => Promise<unknown>, expectedFragment: RegExp): Promise<void> {
  let caught: any;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, 'Expected PostgreSQL trigger/constraint error but operation succeeded.');
  const msg = String(caught?.message ?? '') + ' ' + String(caught?.meta?.message ?? '');
  assert.match(msg, expectedFragment);
}

describe('Phase 6C.3: Real Isolated Migrated PostgreSQL Verification & Earnings Readiness', () => {
  const repoRoot = findRepoRoot();
  const baseUrl = resolveValidatedLocalBaseUrl();
  const configuredDbName = new URL(baseUrl).pathname.replace(/^\//, '');
  const isolatedDbName = `watchtube_phase6c3_iso_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const maintenanceUrl = buildDbUrlForDatabase(baseUrl, 'postgres');
  const isolatedUrl = buildDbUrlForDatabase(baseUrl, isolatedDbName);

  let maintenancePrisma: PrismaClient;
  let prisma: PrismaClient;
  const servers: Server[] = [];

  before(async () => {
    assert.notEqual(isolatedDbName, configuredDbName);
    assert.notEqual(isolatedDbName, 'watchtube');

    maintenancePrisma = new PrismaClient({ datasources: { db: { url: maintenanceUrl } } });
    await maintenancePrisma.$connect();
    await maintenancePrisma.$executeRawUnsafe(`CREATE DATABASE "${isolatedDbName}"`);

    prisma = new PrismaClient({ datasources: { db: { url: isolatedUrl } } });
    await prisma.$connect();

    // Apply all 10 existing baseline Prisma migrations chronologically to the fresh disposable DB
    const migrationsDir = path.join(repoRoot, 'packages', 'database', 'prisma', 'migrations');
    const migrationDirs = fs
      .readdirSync(migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    assert.ok(migrationDirs.length >= 10, `Expected at least 10 baseline migrations, found ${migrationDirs.length}`);

    for (const dir of migrationDirs) {
      const sqlPath = path.join(migrationsDir, dir, 'migration.sql');
      if (fs.existsSync(sqlPath)) {
        await executeSqlScript(prisma, fs.readFileSync(sqlPath, 'utf8'));
      }
    }

    // Apply the proposed multi-currency migration ONLY to this disposable isolated database
    const proposedPath = path.join(repoRoot, 'packages', 'database', 'prisma', 'proposed_multi_currency_migration.sql');
    await executeSqlScript(prisma, fs.readFileSync(proposedPath, 'utf8'));
    resetFinancialSchemaCapabilitiesCache(prisma);
  });

  after(async () => {
    await Promise.all(
      servers.splice(0).map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve());
          })
      )
    );
    if (prisma) {
      await prisma.$disconnect().catch(() => {});
    }
    if (maintenancePrisma) {
      await maintenancePrisma
        .$executeRawUnsafe(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${isolatedDbName}' AND pid <> pg_backend_pid()`
        )
        .catch(() => {});
      await maintenancePrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${isolatedDbName}"`).catch(() => {});
      await maintenancePrisma.$disconnect().catch(() => {});
    }
  });

  test('1. Validates migrated PostgreSQL enums, schema capabilities, indexes, constraints, and Foreign Keys', async () => {
    const caps = await getFinancialSchemaCapabilities(prisma);
    assert.equal(caps.hasWalletCurrency, true);
    assert.equal(caps.hasChannelWalletPreferenceTable, true);
    assert.equal(caps.hasChannelEarningsCurrency, true);
    assert.equal(caps.hasReconciliationCurrency, true);
    assert.equal(caps.hasReconciliationSettlementLink, true);
    assert.equal(caps.hasReconciliationRevision, true);
    assert.equal(caps.hasAttributionCurrency, true);
    assert.equal(caps.hasAttributionSettlementLink, true);
    assert.equal(caps.hasEscrowCurrency, true);
    assert.equal(caps.hasProviderSettlementTable, true);
    assert.equal(caps.hasActualCurrencyConversionTable, true);
    assert.equal(caps.hasProviderSettlementEventTable, true);
    assert.equal(caps.hasRevenueReconciliationEventTable, true);
    assert.equal(caps.hasEscrowHoldEventTable, true);

    const enumLabels: Array<{ enumlabel: string }> = await prisma.$queryRawUnsafe(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON e.enumtypid = t.oid WHERE t.typname = 'ProviderSettlementStatus' ORDER BY e.enumsortorder`
    );
    assert.deepEqual(
      enumLabels.map((r) => r.enumlabel),
      [
        'ESTIMATED',
        'CONFIRMED',
        'PAYMENT_INITIATED',
        'PARTIAL_RECEIVED',
        'FUNDS_RECEIVED',
        'CONVERTED',
        'ALLOCATION_READY',
        'ALLOCATED',
        'DISPUTED',
      ]
    );

    const indexes: Array<{ indexname: string }> = await prisma.$queryRawUnsafe(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('ChannelWalletPreference','WalletTransaction','ProviderSettlement','ProviderSettlementEvent','ActualCurrencyConversion','RevenueReconciliation','RevenueReconciliationEvent','AdRevenueAttributionLine','EscrowHold','EscrowHoldEvent')`
    );
    const indexSet = new Set(indexes.map((r) => r.indexname));
    for (const expectedIdx of [
      'ChannelWalletPreference_earningsCurrency_idx',
      'WalletTransaction_channelId_currency_createdAt_idx',
      'uq_provider_settlement_ref',
      'ProviderSettlement_periodMonth_provider_idx',
      'ProviderSettlement_status_recon_idx',
      'ProviderSettlement_currency_createdAt_idx',
      'ProviderSettlementEvent_settlementId_createdAt_idx',
      'ProviderSettlementEvent_eventType_createdAt_idx',
      'RevenueReconciliation_monthYear_currency_idx',
      'RevenueReconciliation_providerSettlementId_idx',
      'RevenueReconciliation_supersedesReconciliationId_idx',
      'RevenueReconciliationEvent_reconciliationId_createdAt_idx',
      'RevenueReconciliationEvent_eventType_createdAt_idx',
      'AdRevenueAttributionLine_providerSettlementId_idx',
      'AdRevenueAttributionLine_channelId_currency_periodMonth_idx',
      'EscrowHold_status_currency_idx',
      'EscrowHoldEvent_escrowHoldId_createdAt_idx',
      'EscrowHoldEvent_eventType_createdAt_idx',
      'ActualCurrencyConversion_settlementId_idx',
      'ActualCurrencyConversion_reconciliationId_idx',
      'ActualCurrencyConversion_externalTransactionRef_idx',
      'ActualCurrencyConversion_sourceCurrency_destinationCurrency_idx',
    ]) {
      assert.equal(indexSet.has(expectedIdx), true, `Missing expected PostgreSQL index "${expectedIdx}"`);
    }

    const triggers: Array<{ tgname: string; relname: string }> = await prisma.$queryRawUnsafe(
      `SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON t.tgrelid = c.oid WHERE NOT t.tgisinternal`
    );
    const triggerNames = new Set(triggers.map((t) => `${t.relname}:${t.tgname}`));
    for (const reqTrig of [
      'ChannelWalletPreference:trg_prevent_delete_channel_wallet_preference',
      'WalletTransaction:trg_protect_wallet_transaction',
      'AdRevenueAttributionLine:trg_protect_ad_revenue_attribution',
      'ActualCurrencyConversion:trg_protect_currency_conversion',
      'ProviderSettlementEvent:trg_protect_settlement_event',
      'ProviderSettlement:trg_prevent_delete_provider_settlement',
      'ProviderSettlement:trg_guard_provider_settlement_immutable_fields',
      'RevenueReconciliationEvent:trg_protect_revenue_reconciliation_event',
      'RevenueReconciliation:trg_prevent_delete_revenue_reconciliation',
      'RevenueReconciliation:trg_guard_revenue_reconciliation_update',
      'EscrowHoldEvent:trg_protect_escrow_hold_event',
      'EscrowHold:trg_prevent_delete_escrow_hold',
      'EscrowHold:trg_guard_escrow_hold_update',
      'PaymentWebhookEvent:trg_protect_payment_webhook_event',
      'PaymentTransaction:trg_prevent_delete_payment_transaction',
      'PaymentTransaction:trg_guard_payment_transaction_update',
    ]) {
      assert.equal(triggerNames.has(reqTrig), true, `Missing required PostgreSQL trigger ${reqTrig}`);
    }
  });

  test('2. Real PostgreSQL settlement lifecycle: USD direct, USD->RWF FX conversion, zero-decimal JPY, partial accumulation, concurrency, and rollback', async () => {
    const repo = new PrismaProviderSettlementRepository(prisma);
    const service = new ProviderSettlementService(repo);
    const actor = { actorId: crypto.randomUUID(), actorRole: 'SUPER_ADMIN' };

    // A) USD -> RWF cross-currency lifecycle + concurrent duplicate ingest + FX evidence + ALLOCATION_READY
    const ingestPayload = {
      provider: 'GOOGLE_ADSENSE',
      providerAccountRef: 'pub-rw-real-01',
      providerSettlementRef: 'ADS-REAL-2026-10',
      periodMonth: '2026-10',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 500_00n,
      providerFeeUnits: 25_00n,
      invalidTrafficDeductionUnits: 5_00n,
      settlementStatus: 'ESTIMATED' as const,
      supportingEvidenceRef: 'adsense-est-2026-10',
      actor,
    };

    const [c1, c2] = await Promise.all([
      service.ingestProviderSettlement(ingestPayload),
      service.ingestProviderSettlement(ingestPayload),
    ]);
    assert.equal(c1.settlement.settlementId, c2.settlement.settlementId);
    assert.equal([c1.idempotentReplay, c2.idempotentReplay].filter(Boolean).length, 1);

    const usdFxId = c1.settlement.settlementId;

    // Estimate cannot skip straight to ALLOCATION_READY
    await assert.rejects(
      () => service.markSettlementAllocationReady({ settlementId: usdFxId, actor }),
      (e: unknown) => e instanceof ProviderSettlementError && e.code === 'ESTIMATED_REVENUE_NOT_ALLOCATABLE'
    );

    await service.confirmProviderStatement({
      settlementId: usdFxId,
      targetStatus: 'CONFIRMED',
      supportingEvidenceRef: 'adsense-stmt-2026-10',
      actor,
    });
    await service.confirmProviderStatement({
      settlementId: usdFxId,
      targetStatus: 'PAYMENT_INITIATED',
      expectedPaymentDate: new Date('2026-11-05T00:00:00.000Z'),
      actor,
    });

    // Conflicting duplicate import rejected in real DB and logged to ProviderSettlementEvent
    await assert.rejects(
      () =>
        service.ingestProviderSettlement({
          ...ingestPayload,
          reportedGrossRevenueUnits: 777_00n,
        }),
      (e: unknown) => e instanceof ProviderSettlementError && e.code === 'IDEMPOTENCY_CONFLICT'
    );

    const converted = await service.confirmSettlementReceipt({
      settlementId: usdFxId,
      actualReceivedAmountUnits: 634_500n,
      actualReceivedCurrency: 'RWF',
      bankReference: 'BK-REAL-2026-10',
      supportingEvidenceRef: 'bk-stmt-2026-10',
      actualConversion: {
        sourceCurrency: 'USD',
        sourceAmountUnits: 470_00n,
        destinationCurrency: 'RWF',
        destinationAmountUnits: 634_500n,
        actualExchangeRate: '1350.00',
        rateNumerator: 634_500n,
        rateDenominator: 470_00n,
        rateDirection: 'USD_TO_RWF',
        conversionTimestamp: new Date('2026-11-06T09:30:00.000Z'),
        conversionSource: 'Bank of Kigali',
        conversionFeeUnits: 0n,
        conversionFeeCurrency: 'RWF',
        externalTransactionRef: 'FX-BK-REAL-2026-10',
        supportingEvidenceRef: 'bk-fx-ticket-2026-10',
      },
      actor,
    });
    assert.equal(converted.settlementStatus, 'CONVERTED');
    assert.equal(converted.conversionStatus, 'VERIFIED');
    assert.equal(converted.actualConversion?.destinationAmountUnits, 634_500n);

    const readyFx = await service.markSettlementAllocationReady({ settlementId: usdFxId, actor });
    assert.equal(readyFx.settlementStatus, 'ALLOCATION_READY');

    // Missing policy must block allocation with 501 AttributionPolicyError without crediting or mutating DB
    await assert.rejects(
      () => service.markSettlementAllocated(usdFxId, null, actor),
      (e: unknown) => e instanceof AttributionPolicyError && e.statusCode === 501
    );

    // B) USD -> USD direct deposit creates zero FX record; zero-decimal JPY preserves exact integer units
    const usdDirect = await service.ingestProviderSettlement({
      provider: 'DIRECT_AD_DEAL',
      providerSettlementRef: 'USD-DIRECT-2026-10',
      periodMonth: '2026-10',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 120_00n,
      settlementStatus: 'CONFIRMED',
      actor,
    });
    const receivedUsdDirect = await service.confirmSettlementReceipt({
      settlementId: usdDirect.settlement.settlementId,
      actualReceivedAmountUnits: 120_00n,
      actualReceivedCurrency: 'USD',
      bankReference: 'US-ACH-01',
      supportingEvidenceRef: 'ach-receipt-01',
      actor,
    });
    assert.equal(receivedUsdDirect.settlementStatus, 'FUNDS_RECEIVED');
    assert.equal(receivedUsdDirect.conversionStatus, 'NOT_REQUIRED');
    assert.equal(receivedUsdDirect.actualConversion, undefined);

    const jpySettlement = await service.ingestProviderSettlement({
      provider: 'APAC_NETWORK',
      providerSettlementRef: 'JPY-2026-10',
      periodMonth: '2026-10',
      settlementCurrency: 'JPY',
      reportedGrossRevenueUnits: 50_000n,
      settlementStatus: 'CONFIRMED',
      actor,
    });
    const receivedJpy = await service.confirmSettlementReceipt({
      settlementId: jpySettlement.settlement.settlementId,
      actualReceivedAmountUnits: 50_000n,
      actualReceivedCurrency: 'JPY',
      bankReference: 'JPY-WIRE-01',
      supportingEvidenceRef: 'jpy-doc-01',
      actor,
    });
    assert.equal(receivedJpy.netSettlementAmountUnits, 50_000n);
    assert.equal(formatMonetaryAmount(receivedJpy.actualReceivedAmountUnits!, 'JPY'), '50,000 JPY');

    // C) Partial receipt shortfall + ACID transaction rollback on failing conversion ref
    const partial = await service.ingestProviderSettlement({
      provider: 'EU_SPONSOR',
      providerSettlementRef: 'EUR-PARTIAL-2026-10',
      periodMonth: '2026-10',
      settlementCurrency: 'EUR',
      reportedGrossRevenueUnits: 200_00n,
      settlementStatus: 'PAYMENT_INITIATED',
      actor,
    });
    await service.confirmSettlementReceipt({
      settlementId: partial.settlement.settlementId,
      actualReceivedAmountUnits: 140_00n,
      actualReceivedCurrency: 'EUR',
      isPartialReceipt: true,
      bankReference: 'EUR-SEPA-PART-1',
      supportingEvidenceRef: 'sepa-1',
      actor,
    });

    await assert.rejects(
      () => service.markSettlementAllocationReady({ settlementId: partial.settlement.settlementId, actor }),
      (e: unknown) => e instanceof ProviderSettlementError && e.code === 'PARTIAL_SETTLEMENT_NOT_ALLOCATABLE'
    );

    // Force DB error inside transaction (violate chk_actual_conv_currencies_distinct via raw or invalid event type >40 chars)
    await assert.rejects(
      () =>
        repo.applyLifecycleUpdate(usdDirect.settlement.settlementId, {
          fromStatuses: ['FUNDS_RECEIVED'],
          newStatus: 'ALLOCATION_READY',
          eventType: 'EVENT_TYPE_EXCEEDING_40_CHARACTER_COLUMN_LIMIT_TO_TEST_ROLLBACK',
          actor,
        })
    );
    const afterRollback = await repo.findSettlementById(usdDirect.settlement.settlementId);
    assert.equal(afterRollback?.settlementStatus, 'FUNDS_RECEIVED', 'Failed PostgreSQL transaction must roll back settlement status');

    // Audit Pass 8 against real migrated PostgreSQL rows
    const reconService = new FinancialReconciliationService(new PrismaFinancialReconciliationRepository(prisma));
    const dbAudit = await reconService.auditReconciliation({ periodMonth: '2026-10' });
    assert.equal(dbAudit.settlementsByCurrency?.USD.reportedNetByOriginalCurrency, String(470_00 + 120_00));
    assert.equal(dbAudit.settlementsByCurrency?.USD.actualReceivedByActualCurrency, String(120_00));
    assert.equal(dbAudit.settlementsByCurrency?.RWF.actualReceivedByActualCurrency, String(634_500));
    assert.equal(dbAudit.settlementsByCurrency?.JPY.actualReceivedByActualCurrency, String(50_000));
    assert.equal(dbAudit.settlementsByCurrency?.EUR.partialReceiptCount, 1);
    assert.equal(
      dbAudit.discrepancies.some((d) => d.code === 'SETTLEMENT_PARTIAL_RECEIPT_DISCREPANCY'),
      true
    );

    // Finish partial EUR settlement -> FUNDS_RECEIVED -> ALLOCATION_READY
    const completedEur = await service.confirmSettlementReceipt({
      settlementId: partial.settlement.settlementId,
      actualReceivedAmountUnits: 60_00n,
      actualReceivedCurrency: 'EUR',
      bankReference: 'EUR-SEPA-PART-2',
      supportingEvidenceRef: 'sepa-2',
      actor,
    });
    assert.equal(completedEur.settlementStatus, 'FUNDS_RECEIVED');
    const readyEur = await service.markSettlementAllocationReady({ settlementId: partial.settlement.settlementId, actor });
    assert.equal(readyEur.settlementStatus, 'ALLOCATION_READY');
  });

  test('3. Proves real PostgreSQL database triggers, constraints, legacy RWF safety, USD default wallet, and creator allocation readiness handoff', async () => {
    const userId = crypto.randomUUID();
    const channelId = crypto.randomUUID();
    const rwfChannelId = crypto.randomUUID();
    const videoId = crypto.randomUUID();
    const settlementId = crypto.randomUUID();

    await prisma.user.create({
      data: {
        id: userId,
        email: `phase6c3-${userId.slice(0, 8)}@watchtube.local`,
        passwordHash: 'not-used-in-test',
        role: 'USER',
        status: 'GOOD_STANDING',
      },
    });
    await prisma.channel.create({
      data: {
        id: channelId,
        userId,
        name: 'Phase 6C.3 Creator',
        handle: `@p6c3_${userId.slice(0, 8)}`,
        isMonetized: true,
      },
    });
    const rwfUserId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: rwfUserId,
        email: `phase6c3-rwf-${rwfUserId.slice(0, 8)}@watchtube.local`,
        passwordHash: 'not-used-in-test',
        role: 'USER',
        status: 'GOOD_STANDING',
      },
    });
    await prisma.channel.create({
      data: {
        id: rwfChannelId,
        userId: rwfUserId,
        name: 'Legacy RWF Channel',
        handle: `@rwf_${rwfUserId.slice(0, 8)}`,
        isMonetized: true,
      },
    });
    await prisma.channelWalletPreference.create({
      data: {
        channelId: rwfChannelId,
        earningsCurrency: 'RWF',
        reason: 'Explicit legacy RWF channel designation',
      },
    });
    const rwfVideoId = crypto.randomUUID();
    await prisma.video.create({
      data: {
        id: rwfVideoId,
        channelId: rwfChannelId,
        title: 'Direct RWF Video',
        isShort: false,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        duration: 120,
        copyrightReviewStatus: 'NOT_SCANNED',
      },
    });
    await prisma.adEvent.create({
      data: {
        videoId: rwfVideoId,
        channelId: rwfChannelId,
        eventType: 'AD_SERVED',
        provider: 'LOCAL_RW_TELCO',
        grossRevenueCents: 0n,
        ipHash: 'hash-phase6c4-rwf-1',
        sessionId: 'sess-6c4-rwf-1',
      },
    });
    await prisma.video.create({
      data: {
        id: videoId,
        channelId,
        title: 'Monetized Multi-Currency Video',
        isShort: false,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        duration: 180,
        copyrightReviewStatus: 'NOT_SCANNED',
      },
    });
    await prisma.adEvent.create({
      data: {
        videoId,
        channelId,
        eventType: 'AD_SERVED',
        provider: 'GOOGLE_ADSENSE',
        grossRevenueCents: 0n,
        ipHash: 'hash-phase6c3-test-1',
        sessionId: 'sess-6c3-1',
      },
    });
    await prisma.shortsMonetizationSetting.upsert({
      where: { id: 'global' },
      update: {},
      create: { id: 'global', rateBasisPoints: 3000 },
    });

    const settlementService = new ProviderSettlementService(new PrismaProviderSettlementRepository(prisma));
    const ledger = new WalletLedgerService(new PrismaWalletLedgerRepository(prisma));
    const attributionService = new RevenueAttributionService(
      new PrismaRevenueAttributionRepository(prisma),
      ledger
    );

    // Empty new creator wallet defaults strictly to USD (zero credits written yet)
    const emptyUsdBal = await ledger.getChannelBalance(channelId);
    assert.equal(emptyUsdBal.currency, DEFAULT_CREATOR_CURRENCY);
    assert.equal(emptyUsdBal.availableBalanceCents, 0n);

    // Direct RWF attribution into RWF-designated channel succeeds and preserves whole-unit RWF
    const directRwfStlId = crypto.randomUUID();
    await prisma.providerSettlement.create({
      data: {
        id: directRwfStlId,
        provider: 'LOCAL_RW_TELCO',
        providerAccountRef: 'rw-telco-1',
        providerSettlementRef: 'RW-STL-2026-11',
        periodMonth: '2026-11',
        settlementCurrency: 'RWF',
        reportedGrossRevenueUnits: 10_000n,
        providerFeeUnits: 0n,
        providerFeeCurrency: 'RWF',
        invalidTrafficDeductionUnits: 0n,
        otherDeductionUnits: 0n,
        netSettlementAmountUnits: 10_000n,
        settlementStatus: 'CONFIRMED',
        reconciliationStatus: 'UNRECONCILED',
      },
    });
    await settlementService.confirmSettlementReceipt({
      settlementId: directRwfStlId,
      actualReceivedAmountUnits: 10_000n,
      actualReceivedCurrency: 'RWF',
      bankReference: 'BK-RW-DIRECT-11',
      supportingEvidenceRef: 'bk-rw-doc-11',
    });

    const rwfDirectPolicy: RevenueAllocationPolicy = {
      creatorShareBasisPoints: 5000,
      policyVersion: 'TEST-ONLY-6C4-RWF',
      approvedBy: 'phase6c4-integration-harness',
      approvedAt: new Date().toISOString(),
    };
    const rwfBatch = await attributionService.reconcileVerifiedReports({
      periodMonth: '2026-11',
      providerSettlementId: directRwfStlId,
      policy: rwfDirectPolicy,
      actor: { id: rwfUserId, role: 'SUPER_ADMIN' },
      reports: [
        {
          sourceType: 'PROVIDER_REPORT',
          externalReportId: 'rep-rwf-direct-1',
          provider: 'LOCAL_RW_TELCO',
          periodMonth: '2026-11',
          videoId: rwfVideoId,
          channelId: rwfChannelId,
          sessionId: 'sess-6c4-rwf-1',
          currency: 'RWF',
          providerSettlementId: directRwfStlId,
          reportedGrossRevenueCents: 10_000n,
          reportedAt: new Date(),
        },
      ],
    });
    assert.equal(rwfBatch.totalCreatorAttributableCents, 5000n);
    const rwfBal = await ledger.getChannelBalance(rwfChannelId, DEFAULT_LEGACY_CURRENCY);
    assert.equal(rwfBal.currency, 'RWF');
    assert.equal(rwfBal.availableBalanceCents, 5000n);
    assert.equal(formatMonetaryAmount(rwfBal.availableBalanceCents, 'RWF'), '5,000 RWF');

    // Create settlement -> CONFIRM -> CONVERT (USD 100.00 -> RWF 135,000) -> ALLOCATION_READY
    await prisma.providerSettlement.create({
      data: {
        id: settlementId,
        provider: 'GOOGLE_ADSENSE',
        providerAccountRef: 'pub-alloc-test',
        providerSettlementRef: 'STL-ALLOC-2026-11',
        periodMonth: '2026-11',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: 100_00n,
        providerFeeUnits: 0n,
        providerFeeCurrency: 'USD',
        invalidTrafficDeductionUnits: 0n,
        otherDeductionUnits: 0n,
        netSettlementAmountUnits: 100_00n,
        settlementStatus: 'CONFIRMED',
        reconciliationStatus: 'UNRECONCILED',
      },
    });
    await settlementService.confirmSettlementReceipt({
      settlementId,
      actualReceivedAmountUnits: 135_000n,
      actualReceivedCurrency: 'RWF',
      bankReference: 'BK-ALLOC-11',
      supportingEvidenceRef: 'bk-stmt-alloc-11',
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
        externalTransactionRef: 'FX-ALLOC-11',
        supportingEvidenceRef: 'fx-doc-alloc-11',
      },
    });
    const readyStl = await settlementService.markSettlementAllocationReady({ settlementId });
    assert.equal(readyStl.settlementStatus, 'ALLOCATION_READY');

    // Verify zero creator credit can happen when allocation policy is unconfigured (501)
    await assert.rejects(
      () =>
        attributionService.reconcileVerifiedReports({
          periodMonth: '2026-11',
          providerSettlementId: settlementId,
          policy: null,
          actor: { id: crypto.randomUUID(), role: 'SUPER_ADMIN' },
          reports: [
            {
              sourceType: 'PROVIDER_REPORT',
              externalReportId: 'rep-blocked-1',
              provider: 'GOOGLE_ADSENSE',
              periodMonth: '2026-11',
              videoId,
              channelId,
              currency: 'USD',
              reportedGrossRevenueCents: 100_00n,
              reportedAt: new Date(),
            },
          ],
        }),
      (e: unknown) => e instanceof AttributionPolicyError && e.statusCode === 501
    );
    assert.equal((await ledger.getChannelBalance(channelId, 'USD')).availableBalanceCents, 0n);

    // PHASE 6C.4 SECTION 3: Treasury USD -> RWF FX conversion NEVER changes USD creator earnings into RWF!
    const testPolicy: RevenueAllocationPolicy = {
      creatorShareBasisPoints: 5000,
      policyVersion: 'TEST-ONLY-6C4-V1',
      approvedBy: 'phase6c4-integration-harness',
      approvedAt: new Date().toISOString(),
    };
    const prep = await settlementService.prepareSettlementForAllocation(settlementId, testPolicy);
    assert.equal(prep.providerSettlementCurrency, 'USD');
    assert.equal(prep.treasuryReceiptCurrency, 'RWF');
    assert.equal(prep.treasuryConversionOccurred, true);
    assert.equal(prep.treasuryConversionAppliedToAllocation, false);
    assert.equal(prep.allocationCurrency, 'USD');
    assert.equal(prep.netAllocatableAmountUnits, 100_00n);
    assert.equal(prep.treasuryReceivedAmountUnits, 135_000n);

    // Attempting to allocate RWF to the USD channel using the USD->RWF treasury FX settlement MUST FAIL
    await assert.rejects(
      () =>
        attributionService.reconcileVerifiedReports({
          periodMonth: '2026-11',
          providerSettlementId: settlementId,
          policy: testPolicy,
          actor: { id: userId, role: 'SUPER_ADMIN' },
          reports: [
            {
              sourceType: 'PROVIDER_REPORT',
              externalReportId: 'rep-blocked-treasury-rwf',
              provider: 'GOOGLE_ADSENSE',
              periodMonth: '2026-11',
              videoId,
              channelId,
              sessionId: 'sess-6c3-1',
              currency: 'RWF',
              providerSettlementId: settlementId,
              reportedGrossRevenueCents: 135_000n,
              reportedAt: new Date(),
            },
          ],
        }),
      (e: unknown) =>
        e instanceof AttributionValidationError
        && e.code === 'TREASURY_FX_CANNOT_CONVERT_CREATOR_CURRENCY'
    );
    assert.equal((await ledger.getChannelBalance(channelId, 'RWF')).availableBalanceCents, 0n);

    // Attempting to credit USD into the RWF-designated channel MUST ALSO FAIL
    await assert.rejects(
      () =>
        attributionService.reconcileVerifiedReports({
          periodMonth: '2026-11',
          policy: testPolicy,
          actor: { id: userId, role: 'SUPER_ADMIN' },
          reports: [
            {
              sourceType: 'PROVIDER_REPORT',
              externalReportId: 'rep-blocked-mismatch-rwf-ch',
              provider: 'LOCAL_RW_TELCO',
              periodMonth: '2026-11',
              videoId: rwfVideoId,
              channelId: rwfChannelId,
              sessionId: 'sess-6c4-rwf-1',
              currency: 'USD',
              reportedGrossRevenueCents: 10_00n,
              reportedAt: new Date(),
            },
          ],
        }),
      (e: unknown) =>
        e instanceof AttributionValidationError
        && e.code === 'CREATOR_CURRENCY_MISMATCH'
    );

    // Attributing the settlement in its original USD currency for the USD-default creator SUCCEEDS in USD!
    const batch = await attributionService.reconcileVerifiedReports({
      periodMonth: '2026-11',
      providerSettlementId: settlementId,
      policy: testPolicy,
      actor: { id: userId, role: 'SUPER_ADMIN' },
      reports: [
        {
          sourceType: 'PROVIDER_REPORT',
          externalReportId: 'rep-alloc-real-1',
          provider: 'GOOGLE_ADSENSE',
          periodMonth: '2026-11',
          videoId,
          channelId,
          sessionId: 'sess-6c3-1',
          currency: 'USD',
          providerSettlementId: settlementId,
          originalCurrency: 'USD',
          originalGrossRevenueCents: 100_00n,
          originalNetRevenueCents: 100_00n,
          reportedGrossRevenueCents: 100_00n,
          reportedAt: new Date(),
        },
      ],
    });
    assert.equal(batch.currency, 'USD');
    assert.equal(batch.totalCreatorAttributableCents, 50_00n); // $50.00 USD
    assert.equal(batch.totalPlatformAttributableCents, 50_00n);

    const persistedAttrLine = await prisma.adRevenueAttributionLine.findUnique({
      where: {
        provider_periodMonth_externalReportId: {
          provider: 'GOOGLE_ADSENSE',
          periodMonth: '2026-11',
          externalReportId: 'rep-alloc-real-1',
        },
      },
    });
    assert.equal(persistedAttrLine?.providerSettlementId, settlementId);
    assert.equal(persistedAttrLine?.currency, 'USD');
    assert.equal(persistedAttrLine?.originalCurrency, 'USD');
    assert.equal(persistedAttrLine?.originalGrossRevenue, 100_00n);
    assert.equal(persistedAttrLine?.originalNetRevenue, 100_00n);

    const chRepo = new PrismaWalletLedgerRepository(prisma);
    const allBalances = deriveAllChannelBalancesFromEntries(channelId, await chRepo.listChannelEntries(channelId));
    assert.equal(allBalances.USD.availableBalanceCents, 50_00n);
    assert.equal(allBalances.RWF, undefined);

    // Finalize ALLOCATED state on settlement
    const allocated = await settlementService.markSettlementAllocated(settlementId, testPolicy);
    assert.equal(allocated.settlementStatus, 'ALLOCATED');

    // Create & resolve EscrowHold with immutable EscrowHoldEvent audit trail + PaymentTransaction/WebhookEvent
    const claimId = crypto.randomUUID();
    await prisma.copyrightClaim.create({
      data: {
        id: claimId,
        claimantId: rwfUserId,
        videoId,
        description: 'Copyright review for Phase 6C.4 trigger test',
        status: 'OPEN',
      },
    });
    const escrowService = new EscrowLifecycleService(prisma, ledger);
    const { hold } = await escrowService.createHold({
      videoId,
      claimId,
      initialHeldAmountCents: 10_00n,
      currency: 'USD',
      actor: { actorId: userId, actorRole: 'SUPER_ADMIN' },
      reason: 'Hold disputed earnings pending claim review',
    });
    const accrued = await escrowService.accrueHoldAmount({
      claimId,
      amountDeltaCents: 5_00n,
      currency: 'USD',
      actor: { actorId: userId, actorRole: 'SUPER_ADMIN' },
      reason: 'Additional disputed ad revenue accrued',
    });
    assert.equal(accrued.heldAmountCents, 15_00n);
    const resolvedEscrow = await escrowService.resolveHold({
      claimId,
      decision: 'TRANSFERRED_TO_CLAIMANT',
      actor: { actorId: userId, actorRole: 'SUPER_ADMIN' },
      reason: 'Upheld claimant right on disputed segment',
    });
    assert.equal(resolvedEscrow.status, 'TRANSFERRED_TO_CLAIMANT');
    const escrowEvents = await escrowService.getHoldHistory(hold.id);
    assert.equal(escrowEvents.length, 3);
    assert.deepEqual(escrowEvents.map((e) => e.eventType), ['HOLD_CREATED', 'HOLD_AMOUNT_ADDED', 'TRANSFERRED_TO_CLAIMANT']);

    // PaymentTransaction lifecycle + immutable PaymentWebhookEvent
    const paidTxUuid = crypto.randomUUID();
    const paidTxId = `pay-6c4-${crypto.randomBytes(4).toString('hex')}`;
    const failedTxId = `fail-6c4-${crypto.randomBytes(4).toString('hex')}`;
    await prisma.paymentTransaction.create({
      data: {
        id: paidTxUuid,
        transactionId: paidTxId,
        kind: 'PAYOUT',
        provider: 'MTN_MOMO',
        ownerScope: userId,
        userId,
        channelId: rwfChannelId,
        amountCents: 2_500n,
        currency: 'RWF',
        msisdnHash: 'hash-6c4-rwf',
        maskedPhone: '25078***600',
        idempotencyKey: `idem-${paidTxId}`,
        status: 'PENDING',
      },
    });
    await prisma.paymentTransaction.update({
      where: { transactionId: paidTxId },
      data: {
        status: 'PAID',
        providerReference: `MOMO-6C4-${paidTxId}`,
        finalizedAt: new Date(),
      },
    });
    const webhookId = crypto.randomUUID();
    await prisma.paymentWebhookEvent.create({
      data: {
        id: webhookId,
        provider: 'MTN_MOMO',
        webhookEventId: `wh-6c4-${paidTxId}`,
        providerReference: `MOMO-6C4-${paidTxId}`,
        paymentTransactionId: paidTxUuid,
        payloadSha256: crypto.createHash('sha256').update(paidTxId).digest('hex'),
        reportedStatus: 'PAID',
        signatureVerified: true,
      },
    });
    // Record matching wallet ledger entries for paidTxId so Pass 6 balances cleanly
    await ledger.reservePayout({ channelId: rwfChannelId, payoutId: paidTxId, amountCents: 2_500n, currency: 'RWF' });
    await ledger.finalizePayoutSuccess({ channelId: rwfChannelId, payoutId: paidTxId, currency: 'RWF' });

    await prisma.paymentTransaction.create({
      data: {
        transactionId: failedTxId,
        kind: 'PAYMENT',
        provider: 'AIRTEL_MONEY',
        ownerScope: userId,
        userId,
        amountCents: 1_000n,
        currency: 'RWF',
        msisdnHash: 'hash-6c4-fail',
        maskedPhone: '25073***700',
        idempotencyKey: `idem-${failedTxId}`,
        status: 'FAILED',
        failureReason: 'Subscriber rejected prompt',
        finalizedAt: new Date(),
      },
    });

    // Run real-DB full multi-pass reconciliation audit across all hardened records
    const fullAudit = await new FinancialReconciliationService(
      new PrismaFinancialReconciliationRepository(prisma)
    ).auditReconciliation({ periodMonth: '2026-11' });
    assert.equal(fullAudit.isBalanced, true, JSON.stringify(fullAudit.discrepancies));
    assert.equal(fullAudit.discrepancies.length, 0);

    // Create an immutable superseding correction batch on RevenueReconciliation WITHOUT mutating locked v1
    const attrRepo = new PrismaRevenueAttributionRepository(prisma);
    const v2Correction = await attrRepo.createSupersedingCorrectionRecord({
      supersedesReconciliationId: batch.reconciliationId,
      grossProviderRevenueCents: 100_00n,
      platformShareCents: 50_00n,
      creatorPoolCents: 50_00n,
      status: 'FINALIZED',
      reason: 'Verified v2 metadata restatement without modifying original DISTRIBUTED record',
      actor: { id: userId, role: 'SUPER_ADMIN' },
    });
    assert.equal(v2Correction.revisionNumber, 2);
    const v1Events = await attrRepo.listReconciliationEvents(batch.reconciliationId);
    assert.equal(v1Events.length, 2); // BATCH_CREATED -> BATCH_DISTRIBUTED
    const v2Events = await attrRepo.listReconciliationEvents(v2Correction.id);
    assert.equal(v2Events.length, 1);
    assert.equal(v2Events[0].eventType, 'CORRECTION_CREATED');

    // DATABASE TRIGGER & CHECK CONSTRAINT ENFORCEMENT AUDIT (DIRECT SQL):
    // 1. WalletTransaction: UPDATE and DELETE blocked by SQLSTATE 55000
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "WalletTransaction" SET "amountCents" = 999999 WHERE "channelId" = '${channelId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "WalletTransaction" WHERE "channelId" = '${channelId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 2. AdRevenueAttributionLine: UPDATE and DELETE blocked by SQLSTATE 55000
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "AdRevenueAttributionLine" SET "creatorAttributableCents" = 1`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "AdRevenueAttributionLine"`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 3. ActualCurrencyConversion: UPDATE and DELETE blocked by SQLSTATE 55000
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "ActualCurrencyConversion" SET "destinationAmountUnits" = 1`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "ActualCurrencyConversion"`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 4. ProviderSettlementEvent: UPDATE and DELETE blocked by SQLSTATE 55000
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "ProviderSettlementEvent" SET "reason" = 'tampered'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "ProviderSettlementEvent"`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 5. ProviderSettlement: DELETE blocked & POST-ALLOCATED UPDATE blocked by triggers
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "ProviderSettlement" WHERE "id" = '${settlementId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "ProviderSettlement" SET "notes" = 'post-alloc-tamper' WHERE "id" = '${settlementId}'`),
      /CANNOT_MODIFY_ALLOCATED_PROVIDER_SETTLEMENT/
    );

    // 6. Direct SQL mutating immutable currency/provenance on unallocated settlement blocked
    const tempStl = await settlementService.ingestProviderSettlement({
      provider: 'PROV_IMMUTABLE_TEST',
      providerSettlementRef: 'IMMUT-TEST-01',
      periodMonth: '2026-11',
      settlementCurrency: 'USD',
      reportedGrossRevenueUnits: 50_00n,
    });
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "ProviderSettlement" SET "settlementCurrency" = 'RWF' WHERE "id" = '${tempStl.settlement.settlementId}'`),
      /CANNOT_MUTATE_SETTLEMENT_PROVENANCE/
    );

    // 7. CHECK constraint rejects unsupported currency & identical conversion currencies
    await assertPgTriggerRejects(
      () =>
        prisma.$executeRawUnsafe(
          `INSERT INTO "ProviderSettlement" ("provider","providerSettlementRef","periodMonth","settlementCurrency","reportedGrossRevenueUnits","providerFeeCurrency","netSettlementAmountUnits") VALUES ('BAD','BAD-REF','2026-11','ZZZ',100,'ZZZ',100)`
        ),
      /chk_provider_settlement_currency_supported/
    );

    // 8. PHASE 6C.4 HARDENING: RevenueReconciliation + RevenueReconciliationEvent triggers
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "RevenueReconciliation" SET "creatorPoolCents" = 999 WHERE "id" = '${batch.reconciliationId}'`),
      /CANNOT_MODIFY_FINALIZED_REVENUE_RECONCILIATION/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "RevenueReconciliation" WHERE "id" = '${batch.reconciliationId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "RevenueReconciliationEvent" SET "reason" = 'tamper'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "RevenueReconciliationEvent"`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 9. PHASE 6C.4 HARDENING: EscrowHold + EscrowHoldEvent triggers
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "EscrowHold" SET "heldAmountCents" = 0 WHERE "id" = '${hold.id}'`),
      /CANNOT_MODIFY_RESOLVED_ESCROW_HOLD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "EscrowHold" SET "currency" = 'RWF' WHERE "id" = '${hold.id}'`),
      /CANNOT_MUTATE_ESCROW_HOLD_PROVENANCE/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "EscrowHold" WHERE "id" = '${hold.id}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "EscrowHoldEvent" SET "heldAfterCents" = 1`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "EscrowHoldEvent"`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );

    // 10. PHASE 6C.4 HARDENING: PaymentTransaction + PaymentWebhookEvent triggers
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "PaymentTransaction" SET "amountCents" = 999999 WHERE "transactionId" = '${paidTxId}'`),
      /CANNOT_MUTATE_PAYMENT_TRANSACTION_EVIDENCE/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "PaymentTransaction" SET "providerReference" = 'FORGED-REF' WHERE "transactionId" = '${paidTxId}'`),
      /CANNOT_MUTATE_SETTLED_PAYMENT_REFERENCE/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "PaymentTransaction" SET "status" = 'PENDING' WHERE "transactionId" = '${paidTxId}'`),
      /INVALID_PAYMENT_STATUS_TRANSITION/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "PaymentTransaction" SET "status" = 'PAID' WHERE "transactionId" = '${failedTxId}'`),
      /CANNOT_MUTATE_TERMINAL_PAYMENT_TRANSACTION/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "PaymentTransaction" WHERE "transactionId" = '${paidTxId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`UPDATE "PaymentWebhookEvent" SET "signatureVerified" = FALSE WHERE "id" = '${webhookId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
    await assertPgTriggerRejects(
      () => prisma.$executeRawUnsafe(`DELETE FROM "PaymentWebhookEvent" WHERE "id" = '${webhookId}'`),
      /CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD/
    );
  });

  test('4. Mounted Express settlement & admin endpoints enforced with real migrated PostgreSQL (401/403/400/501/200/201)', async () => {
    const settlementService = new ProviderSettlementService(new PrismaProviderSettlementRepository(prisma));
    const reconService = new FinancialReconciliationService(new PrismaFinancialReconciliationRepository(prisma));

    const headerAuth: RequestHandler = (req: any, res, next) => {
      const role = req.headers['x-role'];
      if (!role || typeof role !== 'string') {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      req.user = { id: crypto.randomUUID(), role };
      next();
    };

    const app = express();
    app.use(express.json());
    app.use('/api/v1/monetization', createMonetizationRouter({
      authenticateMiddleware: headerAuth,
      requireAdminMiddleware: requireSuperAdmin,
      secret: 'phase6c3-real-db-test-secret',
      prismaClient: prisma,
      settlementService,
      reconciliationService: reconService,
    }));
    app.use('/api/v1/admin/monetization/provider-settlements', createProviderSettlementsRouter({
      authenticateMiddleware: headerAuth,
      requireOwnerMiddleware: requireSuperAdmin,
      prismaClient: prisma,
      settlementService,
      reconciliationService: reconService,
    }));
    app.use('/api/v1/admin/monetization', createRevenueReconciliationRouter(headerAuth, requireSuperAdmin, {
      reconciliationService: reconService,
      prismaClient: prisma,
    }));

    const srv = createServer(app);
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const baseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    assert.equal((await fetch(`${baseUrl}/api/v1/monetization/provider-settlements`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`, { headers: { 'x-role': 'USER' } })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`, { headers: { 'x-role': 'ADMIN' } })).status,
      403
    );

    const createRes = await fetch(`${baseUrl}/api/v1/monetization/provider-settlements`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-role': 'SUPER_ADMIN' },
      body: JSON.stringify({
        provider: 'HTTP_REAL_DB_TEST',
        providerAccountRef: 'http-acct-1',
        providerSettlementRef: 'HTTP-STL-2026-12',
        periodMonth: '2026-12',
        settlementCurrency: 'USD',
        reportedGrossRevenueUnits: '30000',
        providerFeeUnits: '0',
        settlementStatus: 'CONFIRMED',
      }),
    });
    assert.equal(createRes.status, 201);
    const { settlement }: any = await createRes.json();

    const receiptRes = await fetch(
      `${baseUrl}/api/v1/admin/monetization/provider-settlements/${settlement.id}/receipt`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-role': 'SUPER_ADMIN' },
        body: JSON.stringify({
          actualReceivedAmountUnits: '30000',
          actualReceivedCurrency: 'USD',
          bankReference: 'BANK-HTTP-DEC',
          supportingEvidenceRef: 'doc-http-dec',
        }),
      }
    );
    assert.equal(receiptRes.status, 200);

    const readyRes = await fetch(
      `${baseUrl}/api/v1/admin/monetization/provider-settlements/${settlement.id}/allocation-ready`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-role': 'SUPER_ADMIN' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(readyRes.status, 200);
    assert.equal(((await readyRes.json()) as any).settlement.settlementStatus, 'ALLOCATION_READY');

    // Allocate without approved policy fails closed with 501
    const allocRes = await fetch(
      `${baseUrl}/api/v1/monetization/provider-settlements/${settlement.id}/allocate`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-role': 'SUPER_ADMIN' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(allocRes.status, 501);
    assert.equal(((await allocRes.json()) as any).code, 'ATTRIBUTION_POLICY_UNCONFIGURED');

    // Audit endpoint works under both prefixes
    const adminAudit = await fetch(`${baseUrl}/api/v1/admin/monetization/reconcile/audit?periodMonth=2026-12`, {
      headers: { 'x-role': 'SUPER_ADMIN' },
    });
    assert.equal(adminAudit.status, 200);

    // Reconciliation history endpoint RBAC & test policy production guard
    const existingRecon = await prisma.revenueReconciliation.findFirst({ select: { id: true } });
    if (existingRecon) {
      assert.equal(
        (await fetch(`${baseUrl}/api/v1/admin/monetization/reconciliations/${existingRecon.id}/history`, { headers: { 'x-role': 'ADMIN' } })).status,
        403
      );
      const histRes = await fetch(`${baseUrl}/api/v1/admin/monetization/reconciliations/${existingRecon.id}/history`, {
        headers: { 'x-role': 'SUPER_ADMIN' },
      });
      assert.equal(histRes.status, 200);
      const histBody: any = await histRes.json();
      assert.equal(histBody.migrationApplied, true);
      assert.ok(histBody.events.length >= 1);
    }

    // Production environment guard rejects TEST-ONLY allocation policy with 501
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const ledger = new WalletLedgerService(new PrismaWalletLedgerRepository(prisma));
      const attrService = new RevenueAttributionService(new PrismaRevenueAttributionRepository(prisma), ledger);
      await assert.rejects(
        () =>
          attrService.reconcileVerifiedReports({
            periodMonth: '2026-12',
            policy: {
              creatorShareBasisPoints: 5000,
              policyVersion: 'TEST-ONLY-LEAK',
              approvedBy: 'integration-test',
            },
            actor: { id: crypto.randomUUID(), role: 'SUPER_ADMIN' },
            reports: [],
          }),
        (e: unknown) => e instanceof AttributionPolicyError && e.code === 'TEST_POLICY_FORBIDDEN_IN_PRODUCTION' && e.statusCode === 501
      );
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  test('4B. Phase 6D Creator Financial Statements, Escrow History, Withdrawal Readiness & Mounted Wallet APIs on Real Migrated PostgreSQL', async () => {
    const ledger = new WalletLedgerService(new PrismaWalletLedgerRepository(prisma));
    const statementService = new CreatorFinancialStatementService(prisma);

    const creatorAUserId = crypto.randomUUID();
    const creatorBUserId = crypto.randomUUID();
    const creatorAChannelId = crypto.randomUUID();
    const creatorBChannelId = crypto.randomUUID();
    const videoAId = crypto.randomUUID();
    const claimAId = crypto.randomUUID();

    await prisma.user.create({
      data: {
        id: creatorAUserId,
        email: `creatora-${creatorAUserId.slice(0, 8)}@watchtube.test`,
        passwordHash: 'hash',
        role: 'CREATOR',
        status: 'GOOD_STANDING',
      },
    });
    await prisma.user.create({
      data: {
        id: creatorBUserId,
        email: `creatorb-${creatorBUserId.slice(0, 8)}@watchtube.test`,
        passwordHash: 'hash',
        role: 'CREATOR',
        status: 'GOOD_STANDING',
      },
    });

    await prisma.channel.create({
      data: {
        id: creatorAChannelId,
        userId: creatorAUserId,
        handle: `phase6d-a-${creatorAUserId.slice(0, 8)}`,
        name: 'Phase 6D Creator A',
        isMonetized: true,
      },
    });
    await prisma.channel.create({
      data: {
        id: creatorBChannelId,
        userId: creatorBUserId,
        handle: `phase6d-b-${creatorBUserId.slice(0, 8)}`,
        name: 'Phase 6D Creator B',
        isMonetized: true,
      },
    });

    await (prisma as any).channelWalletPreference.create({
      data: {
        channelId: creatorAChannelId,
        earningsCurrency: 'USD',
        reason: 'Phase 6D real PG verification default USD',
      },
    });
    await (prisma as any).channelWalletPreference.create({
      data: {
        channelId: creatorBChannelId,
        earningsCurrency: 'RWF',
        reason: 'Phase 6D real PG legacy RWF preservation',
      },
    });

    await prisma.video.create({
      data: {
        id: videoAId,
        channelId: creatorAChannelId,
        title: 'Real PostgreSQL Statement Documentary',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        isShort: false,
      },
    });

    await prisma.copyrightClaim.create({
      data: {
        id: claimAId,
        claimantId: creatorBUserId,
        videoId: videoAId,
        description: 'Disputed music excerpt claim for real PG escrow timeline test',
        status: 'OPEN',
      },
    });

    // Creator A receives $80.00 USD credit, places $15.00 USD in EscrowHold (with EscrowHoldEvent), then releases it
    const creditRes = await ledger.creditRevenue({
      channelId: creatorAChannelId,
      amountCents: 8000n,
      referenceId: `adrev:PG6D:${creatorAChannelId}:1`,
      currency: 'USD',
    });

    const escrowService = new EscrowLifecycleService(prisma, ledger);
    const createdHold = await escrowService.createHold({
      videoId: videoAId,
      claimId: claimAId,
      initialHeldAmountCents: 1500n,
      currency: 'USD',
      actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
      reason: 'Real PostgreSQL copyright escrow hold created',
    });
    await ledger.placeEscrowHold({
      channelId: creatorAChannelId,
      claimId: claimAId,
      amountCents: 1500n,
      currency: 'USD',
    });
    await escrowService.resolveHold({
      claimId: claimAId,
      decision: 'RELEASED_TO_CREATOR',
      channelId: creatorAChannelId,
      actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
      reason: 'Claim reviewed and released in favor of Creator A',
    });

    // Mounted Wallet Router with real Prisma DB
    const authHeaderMiddleware: RequestHandler = (req: any, res, next) => {
      const uid = req.headers['x-user-id'];
      if (!uid || typeof uid !== 'string') {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      req.user = { id: uid, role: 'CREATOR' };
      next();
    };
    const app = express();
    app.use(express.json());
    app.use('/api/v1/wallet', createWalletRouter({ prismaClient: prisma, authenticateMiddleware: authHeaderMiddleware }));
    const srv = createServer(app);
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const baseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    // Verify Overview with designated USD preference and exact isolated balance
    const ovRes = await fetch(`${baseUrl}/api/v1/wallet/overview`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(ovRes.status, 200);
    const ovBody: any = await ovRes.json();
    assert.equal(ovBody.designatedWalletCurrency, 'USD');
    assert.equal(ovBody.hasExplicitCurrencyPreference, true);
    assert.equal(ovBody.balancesByCurrency.USD.availableBalanceCents, '8000');

    // Verify Statement + CSV export match real PostgreSQL ledger
    const stmtRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(stmtRes.status, 200);
    const stmtBody: any = await stmtRes.json();
    assert.equal(stmtBody.reconciled, true);
    assert.equal(stmtBody.summary.creditsCents, '8000');
    assert.equal(stmtBody.summary.escrowHeldCents, '1500');
    assert.equal(stmtBody.summary.escrowReleasedCents, '1500');
    assert.equal(stmtBody.summary.closingBalanceCents, '8000');

    const csvRes = await fetch(`${baseUrl}/api/v1/wallet/statements/export?currency=USD`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(csvRes.status, 200);
    const csvBody = await csvRes.text();
    assert.match(csvBody, /Statement Status,Ready/);
    assert.match(csvBody, /\$80\.00/);

    // Verify Transaction Detail & Escrow Timeline on real PostgreSQL
    const txDetailRes = await fetch(`${baseUrl}/api/v1/wallet/transactions/${creditRes.entry.id}`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(txDetailRes.status, 200);
    assert.equal(((await txDetailRes.json()) as any).transaction.balanceAfterCents, '8000');

    const escRes = await fetch(`${baseUrl}/api/v1/wallet/escrows`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(escRes.status, 200);
    const escBody: any = await escRes.json();
    assert.equal(escBody.items.length, 1);
    assert.equal(escBody.items[0].id, createdHold.hold.id);
    assert.equal(escBody.items[0].events.length, 2);

    // Cross-creator isolation in real DB: Creator B cannot read Creator A escrow or transaction
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/wallet/escrows/${createdHold.hold.id}`, { headers: { 'x-user-id': creatorBUserId } })).status,
      404,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/wallet/transactions/${creditRes.entry.id}`, { headers: { 'x-user-id': creatorBUserId } })).status,
      404,
    );

    // Withdrawal readiness checks real DB state & unconfigured policies honestly
    const readyRes = await fetch(`${baseUrl}/api/v1/wallet/withdrawal-readiness?currency=USD`, {
      headers: { 'x-user-id': creatorAUserId },
    });
    assert.equal(readyRes.status, 200);
    const readyBody: any = await readyRes.json();
    assert.match(readyBody.readiness.availabilityMessage, /Withdrawals are not available yet/);
    assert.equal(readyBody.readiness.canRequestWithdrawal, false);
    assert.equal(readyBody.readiness.payoutMethodAvailable, false);
    assert.equal(readyBody.readiness.paymentExecutionAvailable, undefined);
    assert.equal(readyBody.providers, undefined);
    assert.equal(readyBody.schemaLimitations, undefined);
    assert.equal(ovBody.balancesByCurrency.USD.pendingEarningsCents, null);
    assert.equal(ovBody.balancesByCurrency.USD.pendingEarningsStatus, undefined);
    assert.equal((await statementService.getOverview({ userId: creatorBUserId }))?.designatedWalletCurrency, 'RWF');

    // Phase 6D.1 Real PG Check 1: Escrow ownership guard, partial block, and full forfeiture statement accounting
    const claimA2Id = crypto.randomUUID();
    await prisma.copyrightClaim.create({
      data: {
        id: claimA2Id,
        claimantId: creatorBUserId,
        videoId: videoAId,
        description: 'Second claim for real PostgreSQL ownership and forfeiture test',
        status: 'OPEN',
      },
    });
    await escrowService.createHold({
      videoId: videoAId,
      claimId: claimA2Id,
      initialHeldAmountCents: 2000n,
      currency: 'USD',
      actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
      reason: 'Second real PG escrow hold for forfeiture test',
    });
    await ledger.placeEscrowHold({
      channelId: creatorAChannelId,
      claimId: claimA2Id,
      amountCents: 2000n,
      currency: 'USD',
    });

    await assert.rejects(
      () =>
        escrowService.resolveHold({
          claimId: claimA2Id,
          decision: 'RELEASED_TO_CREATOR',
          channelId: creatorBChannelId, // Wrong creator!
          actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
          reason: 'Should reject cross-channel release',
        }),
      (err: any) => err?.code === 'ESCROW_CHANNEL_MISMATCH',
    );
    await assert.rejects(
      () =>
        escrowService.resolveHold({
          claimId: claimA2Id,
          decision: 'RELEASED_TO_CREATOR',
          channelId: creatorAChannelId,
          amountCents: 500n, // Partial attempt!
          actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
          reason: 'Should reject partial resolution',
        }),
      (err: any) => err?.code === 'ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED',
    );

    const forfeited = await escrowService.resolveHold({
      claimId: claimA2Id,
      decision: 'TRANSFERRED_TO_CLAIMANT',
      channelId: creatorAChannelId,
      expectedCurrency: 'USD',
      actor: { actorId: creatorBUserId, actorRole: 'SUPER_ADMIN' },
      reason: 'Forfeited to copyright claimant in real PostgreSQL',
    });
    assert.equal(forfeited.status, 'TRANSFERRED_TO_CLAIMANT');

    const postForfeitStmt = await (
      await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD`, { headers: { 'x-user-id': creatorAUserId } })
    ).json() as any;
    assert.equal(postForfeitStmt.reconciled, true);
    assert.equal(postForfeitStmt.summary.closingAvailableBalanceCents, '6000');
    assert.equal(postForfeitStmt.summary.closingRestrictedEscrowCents, '0');
    assert.equal(postForfeitStmt.summary.escrowForfeitedCents, '2000');
    assert.equal(postForfeitStmt.summary.escrowPoolBalanced, undefined);

    // Phase 6D.1 Real PG Check 2: Orphaned VERIFIED_CREDITED attribution blocks statement export (409) and withdrawals (BLOCKED_LEDGER_DISCREPANCY)
    const videoBId = crypto.randomUUID();
    const recBId = crypto.randomUUID();
    await prisma.video.create({
      data: {
        id: videoBId,
        channelId: creatorBChannelId,
        title: 'Creator B PG Reconciliation Video',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        isShort: false,
      },
    });
    await (prisma as any).revenueReconciliation.create({
      data: {
        id: recBId,
        monthYear: '2026-03',
        grossProviderRevenueCents: 5000n,
        platformShareCents: 1500n,
        creatorPoolCents: 3500n,
        currency: 'RWF',
        status: 'FINALIZED',
        finalizedAt: new Date(),
      },
    });
    await (prisma as any).adRevenueAttributionLine.create({
      data: {
        id: crypto.randomUUID(),
        reconciliationId: recBId,
        provider: 'GOOGLE_ADSENSE',
        periodMonth: '2026-03',
        externalReportId: 'rep-pg-6d1-missing',
        videoId: videoBId,
        channelId: creatorBChannelId,
        isShort: false,
        reportedGrossRevenueCents: 5000n,
        providerFeeCents: 0n,
        invalidTrafficDeductionCents: 0n,
        verifiedNetRevenueCents: 5000n,
        currency: 'RWF',
        appliedCreatorShareBps: 7000,
        standardCreatorShareCents: 3500n,
        creatorAttributableCents: 3500n,
        platformAttributableCents: 1500n,
        escrowWithheldCents: 0n,
        ledgerReferenceId: null,
        status: 'VERIFIED_CREDITED',
      },
    });

    const bStmtRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=RWF`, {
      headers: { 'x-user-id': creatorBUserId },
    });
    assert.equal(bStmtRes.status, 200);
    const bStmtBody: any = await bStmtRes.json();
    assert.equal(bStmtBody.reconciled, false);
    assert.ok(bStmtBody.discrepancyCount > 0);
    assert.equal(bStmtBody.discrepancies, undefined);

    const bBlockedExport = await fetch(`${baseUrl}/api/v1/wallet/statements/export?currency=RWF`, {
      headers: { 'x-user-id': creatorBUserId },
    });
    assert.equal(bBlockedExport.status, 409);
    assert.match(((await bBlockedExport.json()) as any).error, /being reviewed/i);

    const bRawExport = await fetch(`${baseUrl}/api/v1/wallet/statements/export?currency=RWF&mode=transactions`, {
      headers: { 'x-user-id': creatorBUserId },
    });
    assert.equal(bRawExport.status, 200);
    assert.match(await bRawExport.text(), /Transaction history \(not a statement\)/);

    const bReadyBody: any = await (
      await fetch(`${baseUrl}/api/v1/wallet/withdrawal-readiness?currency=RWF`, {
        headers: { 'x-user-id': creatorBUserId },
      })
    ).json();
    assert.match(bReadyBody.readiness.availabilityMessage, /Withdrawals are not available yet/);
    assert.equal(bReadyBody.readiness.status, undefined);
    assert.equal(bReadyBody.readiness.canRequestWithdrawal, false);
  });

  test('5. Verifies documented Rollback Runbook SQL executes cleanly on disposable DB', async () => {
    const proposedPath = path.join(repoRoot, 'packages', 'database', 'prisma', 'proposed_multi_currency_migration.sql');
    const rollbackStatements = extractRollbackStatements(fs.readFileSync(proposedPath, 'utf8'));
    assert.ok(rollbackStatements.length >= 15, 'Expected full rollback DDL statement set');

    for (const stmt of rollbackStatements) {
      await prisma.$executeRawUnsafe(stmt);
    }

    resetFinancialSchemaCapabilitiesCache(prisma);
    const capsAfterRollback = await getFinancialSchemaCapabilities(prisma);
    assert.equal(capsAfterRollback.hasProviderSettlementTable, false);
    assert.equal(capsAfterRollback.hasActualCurrencyConversionTable, false);
    assert.equal(capsAfterRollback.hasProviderSettlementEventTable, false);
    assert.equal(capsAfterRollback.hasRevenueReconciliationEventTable, false);
    assert.equal(capsAfterRollback.hasEscrowHoldEventTable, false);
    assert.equal(capsAfterRollback.hasChannelWalletPreferenceTable, false);
    assert.equal(capsAfterRollback.hasChannelEarningsCurrency, false);
    assert.equal(capsAfterRollback.hasReconciliationRevision, false);
    assert.equal(capsAfterRollback.hasWalletCurrency, false);
    assert.equal(capsAfterRollback.hasReconciliationCurrency, false);
    assert.equal(capsAfterRollback.hasAttributionCurrency, false);
    assert.equal(capsAfterRollback.hasEscrowCurrency, false);
  });
});
