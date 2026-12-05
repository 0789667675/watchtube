-- ============================================================================
-- WATCHTUBE — PHASE 6C / 6C.2: PROPOSED MULTI-CURRENCY & PROVIDER SETTLEMENT MIGRATION
-- PROPOSED ONLY — DO NOT APPLY WITHOUT FOUNDER AUTHORIZATION
--
-- Synchronized with `packages/database/prisma/schema.prisma`.
-- Safely extends WatchTube's financial architecture for multi-currency provider
-- settlements, actual bank FX conversions, reconciliation linkage, and immutable
-- settlement audit events while preserving existing RWF accounting (1 unit = 1 RWF).
--
-- PRE-FLIGHT VERIFICATION CHECKLIST (MUST BE VERIFIED BEFORE APPLYING):
-- 1. Confirm zero legacy rows contain unexpected NULLs or invalid currency codes.
-- 2. Confirm `packages/database/prisma/schema.prisma` is synchronized and Prisma
--    Client has been regenerated (`pnpm --filter @watchtube/database db:generate`).
-- 3. Confirm deprecated legacy `PaymentService` (`paymentService.ts`, which runs
--    in-place `UPDATE "WalletTransaction"` in legacy tests) is completely blocked
--    from production routing before enabling Section 7 immutability triggers.
--    `PaymentOrchestratorService` + `WalletLedgerService` are strictly append-only.
-- 4. Confirm the authoritative currency check list matches
--    `apps/api/src/services/finance/currencies.ts` (`SUPPORTED_CURRENCIES`).
-- ============================================================================

-- 0. Create ProviderSettlement lifecycle & reconciliation enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProviderSettlementStatus') THEN
    CREATE TYPE "ProviderSettlementStatus" AS ENUM (
      'ESTIMATED',
      'CONFIRMED',
      'PAYMENT_INITIATED',
      'PARTIAL_RECEIVED',
      'FUNDS_RECEIVED',
      'CONVERTED',
      'ALLOCATION_READY',
      'ALLOCATED',
      'DISPUTED'
    );
  ELSE
    ALTER TYPE "ProviderSettlementStatus" ADD VALUE IF NOT EXISTS 'ALLOCATION_READY' BEFORE 'ALLOCATED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProviderReconciliationStatus') THEN
    CREATE TYPE "ProviderReconciliationStatus" AS ENUM (
      'UNRECONCILED',
      'PENDING_EVIDENCE',
      'PARTIAL_DISCREPANCY',
      'RECONCILED',
      'DISCREPANCY_DETECTED'
    );
  END IF;
END $$;

-- 1. Extend WalletTransaction with explicit supported currency
-- Existing legacy rows default safely to 'RWF' (scale 0: 1 stored unit = 1 whole RWF).
ALTER TABLE "WalletTransaction"
  ADD COLUMN IF NOT EXISTS "currency" VARCHAR(10) NOT NULL DEFAULT 'RWF';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WalletTransaction_currency_supported_chk') THEN
    ALTER TABLE "WalletTransaction"
      ADD CONSTRAINT "WalletTransaction_currency_supported_chk"
      CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "WalletTransaction_channelId_currency_createdAt_idx"
  ON "WalletTransaction" ("channelId", "currency", "createdAt");

-- 2. Create ProviderSettlement table (authoritative persistent provider settlement store)
-- Scopes uniqueness by (provider, providerAccountRef, periodMonth, providerSettlementRef).
CREATE TABLE IF NOT EXISTS "ProviderSettlement" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider" TEXT NOT NULL,
  "providerAccountRef" TEXT NOT NULL DEFAULT '',
  "providerSettlementRef" TEXT NOT NULL,
  "periodMonth" VARCHAR(7) NOT NULL,
  "settlementCurrency" VARCHAR(10) NOT NULL,
  "reportedGrossRevenueUnits" BIGINT NOT NULL,
  "providerFeeUnits" BIGINT NOT NULL DEFAULT 0,
  "providerFeeCurrency" VARCHAR(10) NOT NULL,
  "invalidTrafficDeductionUnits" BIGINT NOT NULL DEFAULT 0,
  "otherDeductionUnits" BIGINT NOT NULL DEFAULT 0,
  "netSettlementAmountUnits" BIGINT NOT NULL,
  "settlementStatus" "ProviderSettlementStatus" NOT NULL DEFAULT 'ESTIMATED',
  "reconciliationStatus" "ProviderReconciliationStatus" NOT NULL DEFAULT 'UNRECONCILED',
  "conversionStatus" VARCHAR(30) NOT NULL DEFAULT 'NOT_REQUIRED',
  "reportedAt" TIMESTAMP(3),
  "confirmedAt" TIMESTAMP(3),
  "expectedPaymentDate" TIMESTAMP(3),
  "settlementDate" TIMESTAMP(3),
  "actualReceivedAmountUnits" BIGINT,
  "actualReceivedCurrency" VARCHAR(10),
  "actualReceivedAt" TIMESTAMP(3),
  "bankReference" TEXT,
  "supportingEvidenceRef" TEXT,
  "discrepancyAmountUnits" BIGINT NOT NULL DEFAULT 0,
  "discrepancyNotes" TEXT,
  "importMetadata" JSONB,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "uq_provider_settlement_ref" UNIQUE ("provider", "providerAccountRef", "periodMonth", "providerSettlementRef"),
  CONSTRAINT "chk_provider_settlement_period_fmt" CHECK ("periodMonth" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "chk_provider_settlement_currency_supported" CHECK ("settlementCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_provider_settlement_fee_currency_supported" CHECK ("providerFeeCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_provider_settlement_actual_currency_supported" CHECK ("actualReceivedCurrency" IS NULL OR "actualReceivedCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_provider_settlement_conversion_status" CHECK ("conversionStatus" IN ('NOT_REQUIRED', 'PENDING_EVIDENCE', 'VERIFIED')),
  CONSTRAINT "chk_provider_settlement_amounts" CHECK (
    "reportedGrossRevenueUnits" > 0 AND
    "providerFeeUnits" >= 0 AND
    "invalidTrafficDeductionUnits" >= 0 AND
    "otherDeductionUnits" >= 0 AND
    "netSettlementAmountUnits" >= 0 AND
    "discrepancyAmountUnits" >= 0 AND
    "netSettlementAmountUnits" = "reportedGrossRevenueUnits" - "providerFeeUnits" - "invalidTrafficDeductionUnits" - "otherDeductionUnits"
  ),
  CONSTRAINT "chk_provider_settlement_actual_positive" CHECK (
    "actualReceivedAmountUnits" IS NULL OR "actualReceivedAmountUnits" > 0
  )
);

CREATE INDEX IF NOT EXISTS "ProviderSettlement_periodMonth_provider_idx"
  ON "ProviderSettlement" ("periodMonth", "provider");
CREATE INDEX IF NOT EXISTS "ProviderSettlement_status_recon_idx"
  ON "ProviderSettlement" ("settlementStatus", "reconciliationStatus");
CREATE INDEX IF NOT EXISTS "ProviderSettlement_currency_createdAt_idx"
  ON "ProviderSettlement" ("settlementCurrency", "createdAt");

-- 3. Create ProviderSettlementEvent (strictly append-only audit & correction log)
CREATE TABLE IF NOT EXISTS "ProviderSettlementEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "settlementId" UUID NOT NULL REFERENCES "ProviderSettlement" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "eventType" VARCHAR(40) NOT NULL,
  "previousStatus" VARCHAR(30),
  "newStatus" VARCHAR(30),
  "actorId" UUID,
  "actorRole" VARCHAR(30),
  "reason" TEXT,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "ProviderSettlementEvent_settlementId_createdAt_idx"
  ON "ProviderSettlementEvent" ("settlementId", "createdAt");
CREATE INDEX IF NOT EXISTS "ProviderSettlementEvent_eventType_createdAt_idx"
  ON "ProviderSettlementEvent" ("eventType", "createdAt");

-- 4. Extend RevenueReconciliation with explicit currency, settlement FK, revision tracking, and append-only event log
ALTER TABLE "RevenueReconciliation"
  ADD COLUMN IF NOT EXISTS "currency" VARCHAR(10) NOT NULL DEFAULT 'RWF',
  ADD COLUMN IF NOT EXISTS "providerSettlementId" UUID,
  ADD COLUMN IF NOT EXISTS "revisionNumber" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "supersedesReconciliationId" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RevenueReconciliation_currency_supported_chk') THEN
    ALTER TABLE "RevenueReconciliation"
      ADD CONSTRAINT "RevenueReconciliation_currency_supported_chk"
      CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RevenueReconciliation_providerSettlementId_fkey') THEN
    ALTER TABLE "RevenueReconciliation"
      ADD CONSTRAINT "RevenueReconciliation_providerSettlementId_fkey"
      FOREIGN KEY ("providerSettlementId") REFERENCES "ProviderSettlement" ("id")
      ON DELETE RESTRICT ON UPDATE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RevenueReconciliation_supersedesReconciliationId_fkey') THEN
    ALTER TABLE "RevenueReconciliation"
      ADD CONSTRAINT "RevenueReconciliation_supersedesReconciliationId_fkey"
      FOREIGN KEY ("supersedesReconciliationId") REFERENCES "RevenueReconciliation" ("id")
      ON DELETE RESTRICT ON UPDATE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RevenueReconciliation_non_negative_chk') THEN
    ALTER TABLE "RevenueReconciliation"
      ADD CONSTRAINT "RevenueReconciliation_non_negative_chk"
      CHECK ("grossProviderRevenueCents" >= 0 AND "platformShareCents" >= 0 AND "creatorPoolCents" >= 0 AND "revisionNumber" >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "RevenueReconciliation_monthYear_currency_idx"
  ON "RevenueReconciliation" ("monthYear", "currency");
CREATE INDEX IF NOT EXISTS "RevenueReconciliation_providerSettlementId_idx"
  ON "RevenueReconciliation" ("providerSettlementId");
CREATE INDEX IF NOT EXISTS "RevenueReconciliation_supersedesReconciliationId_idx"
  ON "RevenueReconciliation" ("supersedesReconciliationId");

CREATE TABLE IF NOT EXISTS "RevenueReconciliationEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "reconciliationId" UUID NOT NULL REFERENCES "RevenueReconciliation" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "eventType" VARCHAR(40) NOT NULL,
  "previousStatus" "ReconStatus",
  "newStatus" "ReconStatus" NOT NULL,
  "grossProviderRevenueCents" BIGINT NOT NULL,
  "platformShareCents" BIGINT NOT NULL,
  "creatorPoolCents" BIGINT NOT NULL,
  "currency" VARCHAR(10) NOT NULL,
  "providerSettlementId" UUID,
  "supersedesReconciliationId" UUID,
  "actorId" UUID,
  "actorRole" VARCHAR(30),
  "reason" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chk_recon_event_currency_supported" CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_recon_event_non_negative" CHECK ("grossProviderRevenueCents" >= 0 AND "platformShareCents" >= 0 AND "creatorPoolCents" >= 0 AND "version" >= 1)
);

CREATE INDEX IF NOT EXISTS "RevenueReconciliationEvent_reconciliationId_createdAt_idx"
  ON "RevenueReconciliationEvent" ("reconciliationId", "createdAt");
CREATE INDEX IF NOT EXISTS "RevenueReconciliationEvent_eventType_createdAt_idx"
  ON "RevenueReconciliationEvent" ("eventType", "createdAt");

-- 5. Extend AdRevenueAttributionLine with explicit currency & settlement foreign key
ALTER TABLE "AdRevenueAttributionLine"
  ADD COLUMN IF NOT EXISTS "currency" VARCHAR(10) NOT NULL DEFAULT 'RWF',
  ADD COLUMN IF NOT EXISTS "originalCurrency" VARCHAR(10),
  ADD COLUMN IF NOT EXISTS "originalGrossRevenue" BIGINT,
  ADD COLUMN IF NOT EXISTS "originalNetRevenue" BIGINT,
  ADD COLUMN IF NOT EXISTS "providerSettlementId" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AdRevenueAttributionLine_currency_supported_chk') THEN
    ALTER TABLE "AdRevenueAttributionLine"
      ADD CONSTRAINT "AdRevenueAttributionLine_currency_supported_chk"
      CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AdRevenueAttributionLine_origCurrency_supported_chk') THEN
    ALTER TABLE "AdRevenueAttributionLine"
      ADD CONSTRAINT "AdRevenueAttributionLine_origCurrency_supported_chk"
      CHECK ("originalCurrency" IS NULL OR "originalCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AdRevenueAttributionLine_providerSettlementId_fkey') THEN
    ALTER TABLE "AdRevenueAttributionLine"
      ADD CONSTRAINT "AdRevenueAttributionLine_providerSettlementId_fkey"
      FOREIGN KEY ("providerSettlementId") REFERENCES "ProviderSettlement" ("id")
      ON DELETE RESTRICT ON UPDATE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "AdRevenueAttributionLine_providerSettlementId_idx"
  ON "AdRevenueAttributionLine" ("providerSettlementId");
CREATE INDEX IF NOT EXISTS "AdRevenueAttributionLine_channelId_currency_periodMonth_idx"
  ON "AdRevenueAttributionLine" ("channelId", "currency", "periodMonth");

-- 6. Extend EscrowHold with explicit supported currency & append-only EscrowHoldEvent table
ALTER TABLE "EscrowHold"
  ADD COLUMN IF NOT EXISTS "currency" VARCHAR(10) NOT NULL DEFAULT 'RWF';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EscrowHold_currency_supported_chk') THEN
    ALTER TABLE "EscrowHold"
      ADD CONSTRAINT "EscrowHold_currency_supported_chk"
      CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EscrowHold_amount_non_negative_chk') THEN
    ALTER TABLE "EscrowHold"
      ADD CONSTRAINT "EscrowHold_amount_non_negative_chk"
      CHECK ("heldAmountCents" >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "EscrowHold_status_currency_idx"
  ON "EscrowHold" ("status", "currency");

CREATE TABLE IF NOT EXISTS "EscrowHoldEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "escrowHoldId" UUID NOT NULL REFERENCES "EscrowHold" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "eventType" VARCHAR(40) NOT NULL,
  "previousStatus" "EscrowStatus",
  "newStatus" "EscrowStatus" NOT NULL,
  "amountDeltaCents" BIGINT NOT NULL DEFAULT 0,
  "heldAfterCents" BIGINT NOT NULL,
  "currency" VARCHAR(10) NOT NULL,
  "actorId" UUID,
  "actorRole" VARCHAR(30),
  "referenceId" TEXT,
  "reason" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chk_escrow_event_currency_supported" CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_escrow_event_non_negative_held" CHECK ("heldAfterCents" >= 0)
);

CREATE INDEX IF NOT EXISTS "EscrowHoldEvent_escrowHoldId_createdAt_idx"
  ON "EscrowHoldEvent" ("escrowHoldId", "createdAt");
CREATE INDEX IF NOT EXISTS "EscrowHoldEvent_eventType_createdAt_idx"
  ON "EscrowHoldEvent" ("eventType", "createdAt");

-- 6b. Create dedicated ChannelWalletPreference table (preserves existing Channel table columns intact
-- for unmigrated safety while recording explicit creator earnings currency designations).
CREATE TABLE IF NOT EXISTS "ChannelWalletPreference" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "channelId" UUID NOT NULL UNIQUE REFERENCES "Channel" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "earningsCurrency" VARCHAR(10) NOT NULL DEFAULT 'USD',
  "designatedById" UUID,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChannelWalletPreference_currency_supported_chk"
    CHECK ("earningsCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'))
);

CREATE INDEX IF NOT EXISTS "ChannelWalletPreference_earningsCurrency_idx"
  ON "ChannelWalletPreference" ("earningsCurrency");

-- Backfill legacy RWF-only channels safely to 'RWF'; newly created or empty channels default to 'USD'
INSERT INTO "ChannelWalletPreference" ("channelId", "earningsCurrency", "reason")
SELECT c."id", 'RWF', 'Migration backfill for historical whole-unit RWF wallet ledger channel'
FROM "Channel" c
WHERE EXISTS (
  SELECT 1 FROM "WalletTransaction" wt
  WHERE wt."channelId" = c."id" AND wt."currency" = 'RWF'
)
AND NOT EXISTS (
  SELECT 1 FROM "WalletTransaction" wt
  WHERE wt."channelId" = c."id" AND wt."currency" <> 'RWF'
)
ON CONFLICT ("channelId") DO NOTHING;

-- 6c. Enforce PaymentTransaction constraints and PaymentWebhookEvent ON DELETE RESTRICT
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentTransaction_currency_supported_chk') THEN
    ALTER TABLE "PaymentTransaction"
      ADD CONSTRAINT "PaymentTransaction_currency_supported_chk"
      CHECK ("currency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentTransaction_positive_amount_chk') THEN
    ALTER TABLE "PaymentTransaction"
      ADD CONSTRAINT "PaymentTransaction_positive_amount_chk"
      CHECK ("amountCents" > 0);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentWebhookEvent_paymentTransactionId_fkey') THEN
    ALTER TABLE "PaymentWebhookEvent"
      DROP CONSTRAINT "PaymentWebhookEvent_paymentTransactionId_fkey";
  END IF;
  ALTER TABLE "PaymentWebhookEvent"
    ADD CONSTRAINT "PaymentWebhookEvent_paymentTransactionId_fkey"
    FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction" ("id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;
END $$;

-- 7. Create ActualCurrencyConversion table for verifiable bank/intermediary FX events
CREATE TABLE IF NOT EXISTS "ActualCurrencyConversion" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "settlementId" UUID REFERENCES "ProviderSettlement" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "reconciliationId" UUID REFERENCES "RevenueReconciliation" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "sourceCurrency" VARCHAR(10) NOT NULL,
  "sourceAmountUnits" BIGINT NOT NULL,
  "destinationCurrency" VARCHAR(10) NOT NULL,
  "destinationAmountUnits" BIGINT NOT NULL,
  "actualExchangeRate" VARCHAR(60) NOT NULL,
  "rateNumerator" BIGINT NOT NULL,
  "rateDenominator" BIGINT NOT NULL,
  "rateDirection" VARCHAR(30) NOT NULL,
  "conversionTimestamp" TIMESTAMP(3) NOT NULL,
  "conversionSource" TEXT NOT NULL,
  "conversionFeeUnits" BIGINT NOT NULL DEFAULT 0,
  "conversionFeeCurrency" VARCHAR(10) NOT NULL,
  "externalTransactionRef" TEXT NOT NULL,
  "supportingEvidenceRef" TEXT NOT NULL,
  "verificationStatus" VARCHAR(30) NOT NULL DEFAULT 'VERIFIED',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chk_actual_conv_currencies_distinct" CHECK ("sourceCurrency" <> "destinationCurrency"),
  CONSTRAINT "chk_actual_conv_src_currency_supported" CHECK ("sourceCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_actual_conv_dst_currency_supported" CHECK ("destinationCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_actual_conv_fee_currency_supported" CHECK ("conversionFeeCurrency" IN ('USD', 'RWF', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'CAD', 'AUD', 'JPY', 'BIF')),
  CONSTRAINT "chk_actual_conv_verification_status" CHECK ("verificationStatus" IN ('PENDING_EVIDENCE', 'VERIFIED')),
  CONSTRAINT "chk_actual_conv_positive_amounts" CHECK (
    "sourceAmountUnits" > 0 AND
    "destinationAmountUnits" > 0 AND
    "rateNumerator" > 0 AND
    "rateDenominator" > 0 AND
    "conversionFeeUnits" >= 0
  )
);

CREATE INDEX IF NOT EXISTS "ActualCurrencyConversion_settlementId_idx"
  ON "ActualCurrencyConversion" ("settlementId");
CREATE INDEX IF NOT EXISTS "ActualCurrencyConversion_reconciliationId_idx"
  ON "ActualCurrencyConversion" ("reconciliationId");
CREATE INDEX IF NOT EXISTS "ActualCurrencyConversion_externalTransactionRef_idx"
  ON "ActualCurrencyConversion" ("externalTransactionRef");
CREATE INDEX IF NOT EXISTS "ActualCurrencyConversion_sourceCurrency_destinationCurrency_idx"
  ON "ActualCurrencyConversion" ("sourceCurrency", "destinationCurrency");

-- ============================================================================
-- 8. Database-Level Trigger Protection for Financial Record Immutability
-- ============================================================================
-- * SAFE with WalletLedgerService, PaymentOrchestratorService, RevenueAttributionService,
--   and PrismaProviderSettlementRepository (append-only for events, conversions, attribution
--   lines, and wallet entries; controlled updates allowed only on lifecycle header rows
--   ProviderSettlement, RevenueReconciliation, and EscrowHold).
-- * INCOMPATIBLE with deprecated legacy PaymentService (`paymentService.ts`), which executes
--   in-place `walletTransaction.update({ status })`. Ensure legacy PaymentService is not
--   mounted before executing this migration.

CREATE OR REPLACE FUNCTION prevent_immutable_financial_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'CANNOT_MODIFY_IMMUTABLE_FINANCIAL_RECORD: Table % operation % is prohibited by financial architecture policy.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '55000';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_wallet_transaction ON "WalletTransaction";
CREATE TRIGGER trg_protect_wallet_transaction
  BEFORE UPDATE OR DELETE ON "WalletTransaction"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

DROP TRIGGER IF EXISTS trg_protect_ad_revenue_attribution ON "AdRevenueAttributionLine";
CREATE TRIGGER trg_protect_ad_revenue_attribution
  BEFORE UPDATE OR DELETE ON "AdRevenueAttributionLine"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

DROP TRIGGER IF EXISTS trg_protect_currency_conversion ON "ActualCurrencyConversion";
CREATE TRIGGER trg_protect_currency_conversion
  BEFORE UPDATE OR DELETE ON "ActualCurrencyConversion"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

DROP TRIGGER IF EXISTS trg_protect_settlement_event ON "ProviderSettlementEvent";
CREATE TRIGGER trg_protect_settlement_event
  BEFORE UPDATE OR DELETE ON "ProviderSettlementEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

-- Prevent deleting ProviderSettlement records (historical evidence preserved; revisions use events)
DROP TRIGGER IF EXISTS trg_prevent_delete_provider_settlement ON "ProviderSettlement";
CREATE TRIGGER trg_prevent_delete_provider_settlement
  BEFORE DELETE ON "ProviderSettlement"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

-- Prevent mutating core provenance/currency columns or modifying SETTLEMENT after ALLOCATED
CREATE OR REPLACE FUNCTION guard_provider_settlement_update()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."settlementStatus" = 'ALLOCATED' THEN
    RAISE EXCEPTION 'CANNOT_MODIFY_ALLOCATED_PROVIDER_SETTLEMENT: Settlement % is already ALLOCATED and locked against modification.', OLD."id"
      USING ERRCODE = '55000';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."provider" IS DISTINCT FROM OLD."provider"
    OR NEW."providerAccountRef" IS DISTINCT FROM OLD."providerAccountRef"
    OR NEW."providerSettlementRef" IS DISTINCT FROM OLD."providerSettlementRef"
    OR NEW."periodMonth" IS DISTINCT FROM OLD."periodMonth"
    OR NEW."settlementCurrency" IS DISTINCT FROM OLD."settlementCurrency"
    OR NEW."providerFeeCurrency" IS DISTINCT FROM OLD."providerFeeCurrency"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'CANNOT_MUTATE_SETTLEMENT_PROVENANCE: Identity and original settlement currency fields are immutable.'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_provider_settlement_immutable_fields ON "ProviderSettlement";
CREATE TRIGGER trg_guard_provider_settlement_immutable_fields
  BEFORE UPDATE ON "ProviderSettlement"
  FOR EACH ROW
  EXECUTE FUNCTION guard_provider_settlement_update();

-- Append-only enforcement for RevenueReconciliationEvent, EscrowHoldEvent, and PaymentWebhookEvent
DROP TRIGGER IF EXISTS trg_protect_revenue_reconciliation_event ON "RevenueReconciliationEvent";
CREATE TRIGGER trg_protect_revenue_reconciliation_event
  BEFORE UPDATE OR DELETE ON "RevenueReconciliationEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

DROP TRIGGER IF EXISTS trg_protect_escrow_hold_event ON "EscrowHoldEvent";
CREATE TRIGGER trg_protect_escrow_hold_event
  BEFORE UPDATE OR DELETE ON "EscrowHoldEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

DROP TRIGGER IF EXISTS trg_protect_payment_webhook_event ON "PaymentWebhookEvent";
CREATE TRIGGER trg_protect_payment_webhook_event
  BEFORE UPDATE OR DELETE ON "PaymentWebhookEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

-- Prevent deleting RevenueReconciliation records and lock FINALIZED / DISTRIBUTED batches
DROP TRIGGER IF EXISTS trg_prevent_delete_revenue_reconciliation ON "RevenueReconciliation";
CREATE TRIGGER trg_prevent_delete_revenue_reconciliation
  BEFORE DELETE ON "RevenueReconciliation"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

CREATE OR REPLACE FUNCTION guard_revenue_reconciliation_update()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" IN ('FINALIZED', 'DISTRIBUTED') THEN
    RAISE EXCEPTION 'CANNOT_MODIFY_FINALIZED_REVENUE_RECONCILIATION: Reconciliation % is already % and locked against modification. Record a new superseding revision instead.', OLD."id", OLD."status"
      USING ERRCODE = '55000';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."monthYear" IS DISTINCT FROM OLD."monthYear"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."providerSettlementId" IS DISTINCT FROM OLD."providerSettlementId"
    OR NEW."revisionNumber" IS DISTINCT FROM OLD."revisionNumber"
    OR NEW."supersedesReconciliationId" IS DISTINCT FROM OLD."supersedesReconciliationId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'CANNOT_MUTATE_RECONCILIATION_PROVENANCE: Identity, period, currency, settlement link, and lineage columns are immutable.'
      USING ERRCODE = '55000';
  END IF;

  IF OLD."status" IN ('ESTIMATED', 'REPORTED')
    AND NEW."status" NOT IN ('REPORTED', 'FINALIZED', 'DISTRIBUTED') THEN
    RAISE EXCEPTION 'INVALID_RECONCILIATION_TRANSITION: Cannot revert reconciliation % from % to %.', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_revenue_reconciliation_update ON "RevenueReconciliation";
CREATE TRIGGER trg_guard_revenue_reconciliation_update
  BEFORE UPDATE ON "RevenueReconciliation"
  FOR EACH ROW
  EXECUTE FUNCTION guard_revenue_reconciliation_update();

-- Prevent deleting EscrowHold records, protect provenance fields, and lock resolved holds
DROP TRIGGER IF EXISTS trg_prevent_delete_escrow_hold ON "EscrowHold";
CREATE TRIGGER trg_prevent_delete_escrow_hold
  BEFORE DELETE ON "EscrowHold"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

CREATE OR REPLACE FUNCTION guard_escrow_hold_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."videoId" IS DISTINCT FROM OLD."videoId"
    OR NEW."claimId" IS DISTINCT FROM OLD."claimId"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'CANNOT_MUTATE_ESCROW_HOLD_PROVENANCE: EscrowHold %, videoId, claimId, currency, and createdAt are immutable.', OLD."id"
      USING ERRCODE = '55000';
  END IF;

  IF OLD."status" IN ('RELEASED_TO_CREATOR', 'TRANSFERRED_TO_CLAIMANT', 'REFUNDED') THEN
    RAISE EXCEPTION 'CANNOT_MODIFY_RESOLVED_ESCROW_HOLD: EscrowHold % is already resolved (%) and locked against mutation.', OLD."id", OLD."status"
      USING ERRCODE = '55000';
  END IF;

  IF OLD."status" = 'HELD' AND NEW."status" <> 'HELD' THEN
    IF NEW."resolvedAt" IS NULL THEN
      RAISE EXCEPTION 'ESCROW_RESOLUTION_REQUIRES_TIMESTAMP: Resolving EscrowHold % to % requires resolvedAt.', OLD."id", NEW."status"
        USING ERRCODE = '55000';
    END IF;
    IF NEW."heldAmountCents" IS DISTINCT FROM OLD."heldAmountCents" THEN
      RAISE EXCEPTION 'ESCROW_RESOLUTION_AMOUNT_MISMATCH: Held amount cannot change while resolving EscrowHold %.', OLD."id"
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF OLD."status" = 'HELD' AND NEW."status" = 'HELD' AND NEW."resolvedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'ESCROW_HELD_CANNOT_SET_RESOLVED_AT: Active HELD escrow % cannot set resolvedAt.', OLD."id"
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_escrow_hold_update ON "EscrowHold";
CREATE TRIGGER trg_guard_escrow_hold_update
  BEFORE UPDATE ON "EscrowHold"
  FOR EACH ROW
  EXECUTE FUNCTION guard_escrow_hold_update();

-- Prevent deleting PaymentTransaction records and lock immutable financial evidence + enforce state machine
DROP TRIGGER IF EXISTS trg_prevent_delete_payment_transaction ON "PaymentTransaction";
CREATE TRIGGER trg_prevent_delete_payment_transaction
  BEFORE DELETE ON "PaymentTransaction"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

CREATE OR REPLACE FUNCTION guard_payment_transaction_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."transactionId" IS DISTINCT FROM OLD."transactionId"
    OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."provider" IS DISTINCT FROM OLD."provider"
    OR NEW."ownerScope" IS DISTINCT FROM OLD."ownerScope"
    OR NEW."userId" IS DISTINCT FROM OLD."userId"
    OR NEW."channelId" IS DISTINCT FROM OLD."channelId"
    OR NEW."amountCents" IS DISTINCT FROM OLD."amountCents"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."msisdnHash" IS DISTINCT FROM OLD."msisdnHash"
    OR NEW."maskedPhone" IS DISTINCT FROM OLD."maskedPhone"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."parentTransactionId" IS DISTINCT FROM OLD."parentTransactionId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'CANNOT_MUTATE_PAYMENT_TRANSACTION_EVIDENCE: PaymentTransaction % financial identity, amount, currency, MSISDN hash, idempotency key, and creation timestamp are immutable.', OLD."transactionId"
      USING ERRCODE = '55000';
  END IF;

  IF OLD."status" IN ('FAILED', 'EXPIRED', 'REVERSED', 'REFUNDED') THEN
    IF NOT (
      NEW."status" = OLD."status"
      AND OLD."reconciliationRequired" = TRUE
      AND NEW."reconciliationRequired" = FALSE
      AND NEW."providerReference" IS NOT DISTINCT FROM OLD."providerReference"
      AND NEW."providerTransactionId" IS NOT DISTINCT FROM OLD."providerTransactionId"
      AND NEW."failureReason" IS NOT DISTINCT FROM OLD."failureReason"
      AND NEW."finalizedAt" IS NOT DISTINCT FROM OLD."finalizedAt"
    ) THEN
      RAISE EXCEPTION 'CANNOT_MUTATE_TERMINAL_PAYMENT_TRANSACTION: Terminal PaymentTransaction % (%) cannot be modified.', OLD."transactionId", OLD."status"
        USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'PAID' THEN
    IF NEW."providerReference" IS DISTINCT FROM OLD."providerReference"
      OR NEW."providerTransactionId" IS DISTINCT FROM OLD."providerTransactionId" THEN
      RAISE EXCEPTION 'CANNOT_MUTATE_SETTLED_PAYMENT_REFERENCE: Provider references on settled PaymentTransaction % are immutable.', OLD."transactionId"
        USING ERRCODE = '55000';
    END IF;

    IF NEW."status" = 'PAID' THEN
      IF NOT (
        OLD."reconciliationRequired" = TRUE
        AND NEW."reconciliationRequired" = FALSE
        AND NEW."failureReason" IS NOT DISTINCT FROM OLD."failureReason"
        AND NEW."finalizedAt" IS NOT DISTINCT FROM OLD."finalizedAt"
      ) THEN
        RAISE EXCEPTION 'CANNOT_MUTATE_SETTLED_PAYMENT_TRANSACTION: Settled PAID transaction % can only transition to REFUNDED or REVERSED.', OLD."transactionId"
          USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    ELSIF NEW."status" NOT IN ('REFUNDED', 'REVERSED') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_STATUS_TRANSITION: Settled PAID transaction % cannot transition to %.', OLD."transactionId", NEW."status"
        USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  -- PENDING or PROCESSING transitions
  IF OLD."status" = 'PROCESSING' AND NEW."status" = 'PENDING' THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_STATUS_TRANSITION: Cannot revert PROCESSING transaction % back to PENDING.', OLD."transactionId"
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_payment_transaction_update ON "PaymentTransaction";
CREATE TRIGGER trg_guard_payment_transaction_update
  BEFORE UPDATE ON "PaymentTransaction"
  FOR EACH ROW
  EXECUTE FUNCTION guard_payment_transaction_update();

-- Prevent deleting ChannelWalletPreference (preserves designated currency lineage)
DROP TRIGGER IF EXISTS trg_prevent_delete_channel_wallet_preference ON "ChannelWalletPreference";
CREATE TRIGGER trg_prevent_delete_channel_wallet_preference
  BEFORE DELETE ON "ChannelWalletPreference"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_financial_mutation();

-- ============================================================================
-- ROLLBACK RUNBOOK:
-- WARNING: Dropping currency columns, audit event tables, or triggers AFTER
-- multi-currency or settlement records exist PERMANENTLY DESTROYS minor-unit
-- scale distinction, settlement lineage, and FX conversion evidence.
-- NEVER execute rollback drops in any environment containing live rows
-- without an audited cold export first.
--
-- DROP TRIGGER IF EXISTS trg_prevent_delete_channel_wallet_preference ON "ChannelWalletPreference";
-- DROP TRIGGER IF EXISTS trg_guard_payment_transaction_update ON "PaymentTransaction";
-- DROP FUNCTION IF EXISTS guard_payment_transaction_update();
-- DROP TRIGGER IF EXISTS trg_prevent_delete_payment_transaction ON "PaymentTransaction";
-- DROP TRIGGER IF EXISTS trg_protect_payment_webhook_event ON "PaymentWebhookEvent";
-- DROP TRIGGER IF EXISTS trg_guard_escrow_hold_update ON "EscrowHold";
-- DROP FUNCTION IF EXISTS guard_escrow_hold_update();
-- DROP TRIGGER IF EXISTS trg_prevent_delete_escrow_hold ON "EscrowHold";
-- DROP TRIGGER IF EXISTS trg_protect_escrow_hold_event ON "EscrowHoldEvent";
-- DROP TRIGGER IF EXISTS trg_guard_revenue_reconciliation_update ON "RevenueReconciliation";
-- DROP FUNCTION IF EXISTS guard_revenue_reconciliation_update();
-- DROP TRIGGER IF EXISTS trg_prevent_delete_revenue_reconciliation ON "RevenueReconciliation";
-- DROP TRIGGER IF EXISTS trg_protect_revenue_reconciliation_event ON "RevenueReconciliationEvent";
-- DROP TRIGGER IF EXISTS trg_guard_provider_settlement_immutable_fields ON "ProviderSettlement";
-- DROP FUNCTION IF EXISTS guard_provider_settlement_update();
-- DROP TRIGGER IF EXISTS trg_prevent_delete_provider_settlement ON "ProviderSettlement";
-- DROP TRIGGER IF EXISTS trg_protect_settlement_event ON "ProviderSettlementEvent";
-- DROP TRIGGER IF EXISTS trg_protect_currency_conversion ON "ActualCurrencyConversion";
-- DROP TRIGGER IF EXISTS trg_protect_ad_revenue_attribution ON "AdRevenueAttributionLine";
-- DROP TRIGGER IF EXISTS trg_protect_wallet_transaction ON "WalletTransaction";
-- DROP FUNCTION IF EXISTS prevent_immutable_financial_mutation();
-- ALTER TABLE "PaymentTransaction" DROP CONSTRAINT IF EXISTS "PaymentTransaction_currency_supported_chk";
-- ALTER TABLE "PaymentTransaction" DROP CONSTRAINT IF EXISTS "PaymentTransaction_positive_amount_chk";
-- ALTER TABLE "PaymentWebhookEvent" DROP CONSTRAINT IF EXISTS "PaymentWebhookEvent_paymentTransactionId_fkey";
-- ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_paymentTransactionId_fkey" FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- DROP TABLE IF EXISTS "ChannelWalletPreference";
-- ALTER TABLE "AdRevenueAttributionLine" DROP CONSTRAINT IF EXISTS "AdRevenueAttributionLine_providerSettlementId_fkey";
-- ALTER TABLE "RevenueReconciliation" DROP CONSTRAINT IF EXISTS "RevenueReconciliation_providerSettlementId_fkey";
-- ALTER TABLE "RevenueReconciliation" DROP CONSTRAINT IF EXISTS "RevenueReconciliation_supersedesReconciliationId_fkey";
-- ALTER TABLE "RevenueReconciliation" DROP CONSTRAINT IF EXISTS "RevenueReconciliation_non_negative_chk";
-- DROP TABLE IF EXISTS "RevenueReconciliationEvent";
-- DROP TABLE IF EXISTS "EscrowHoldEvent";
-- DROP TABLE IF EXISTS "ActualCurrencyConversion";
-- DROP TABLE IF EXISTS "ProviderSettlementEvent";
-- DROP TABLE IF EXISTS "ProviderSettlement";
-- DROP INDEX IF EXISTS "EscrowHold_status_currency_idx";
-- ALTER TABLE "EscrowHold" DROP CONSTRAINT IF EXISTS "EscrowHold_currency_supported_chk";
-- ALTER TABLE "EscrowHold" DROP CONSTRAINT IF EXISTS "EscrowHold_amount_non_negative_chk";
-- ALTER TABLE "EscrowHold" DROP COLUMN IF EXISTS "currency";
-- DROP INDEX IF EXISTS "AdRevenueAttributionLine_providerSettlementId_idx";
-- DROP INDEX IF EXISTS "AdRevenueAttributionLine_channelId_currency_periodMonth_idx";
-- ALTER TABLE "AdRevenueAttributionLine" DROP CONSTRAINT IF EXISTS "AdRevenueAttributionLine_currency_supported_chk";
-- ALTER TABLE "AdRevenueAttributionLine" DROP CONSTRAINT IF EXISTS "AdRevenueAttributionLine_origCurrency_supported_chk";
-- ALTER TABLE "AdRevenueAttributionLine" DROP COLUMN IF EXISTS "providerSettlementId", DROP COLUMN IF EXISTS "originalNetRevenue", DROP COLUMN IF EXISTS "originalGrossRevenue", DROP COLUMN IF EXISTS "originalCurrency", DROP COLUMN IF EXISTS "currency";
-- DROP INDEX IF EXISTS "RevenueReconciliation_monthYear_currency_idx";
-- DROP INDEX IF EXISTS "RevenueReconciliation_providerSettlementId_idx";
-- DROP INDEX IF EXISTS "RevenueReconciliation_supersedesReconciliationId_idx";
-- ALTER TABLE "RevenueReconciliation" DROP CONSTRAINT IF EXISTS "RevenueReconciliation_currency_supported_chk";
-- ALTER TABLE "RevenueReconciliation" DROP COLUMN IF EXISTS "supersedesReconciliationId", DROP COLUMN IF EXISTS "revisionNumber", DROP COLUMN IF EXISTS "providerSettlementId", DROP COLUMN IF EXISTS "currency";
-- DROP INDEX IF EXISTS "WalletTransaction_channelId_currency_createdAt_idx";
-- ALTER TABLE "WalletTransaction" DROP CONSTRAINT IF EXISTS "WalletTransaction_currency_supported_chk";
-- ALTER TABLE "WalletTransaction" DROP COLUMN IF EXISTS "currency";
-- DROP TYPE IF EXISTS "ProviderReconciliationStatus";
-- DROP TYPE IF EXISTS "ProviderSettlementStatus";
-- ============================================================================
