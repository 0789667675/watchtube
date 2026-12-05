import express, { RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { db as prisma } from '@watchtube/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/admin';
import {
  AttributionPolicyError,
  ProviderSettlementError,
  ProviderSettlementService,
  RevenueAllocationPolicy,
} from '../services/advertising';
import {
  InvalidCurrencyError,
  InvalidExchangeRateError,
  MissingConversionEvidenceError,
  normalizeAndValidateCurrency,
  ProviderReconciliationStatus,
  ProviderSettlementLifecycleStatus,
  ProviderSettlementMetadata,
} from '../services/finance/currencies';
import { FinancialReconciliationService } from '../services/finance/reconciliation.service';
import { getFinancialSchemaCapabilities } from '../services/finance/schemaCapabilities';
import { getProviderSettlementsSummary } from '../services/ceoDashboard.service';

const PERIOD_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const nonNegativeUnitsSchema = z.union([
  z.number().int().nonnegative().refine((n) => Number.isSafeInteger(n), {
    message: 'Amount integer exceeds safe integer range; pass as exact string.',
  }),
  z.bigint().refine((b) => b >= 0n, {
    message: 'Amount units cannot be negative.',
  }),
  z.string().trim().regex(/^\d+$/, {
    message: 'Amount units must be a non-negative integer string.',
  }),
]).transform((val) => BigInt(val));

const positiveUnitsSchema = z.union([
  z.number().int().positive().refine((n) => Number.isSafeInteger(n), {
    message: 'Integer value exceeds safe range; pass as exact string.',
  }),
  z.bigint().refine((b) => b > 0n, {
    message: 'Integer value must be strictly positive.',
  }),
  z.string().trim().regex(/^\d+$/, {
    message: 'Value must be a strictly positive integer string.',
  }).refine((s) => BigInt(s) > 0n, {
    message: 'Value must be strictly positive.',
  }),
]).transform((val) => BigInt(val));

const optionalIsoDateSchema = z.string().trim().datetime({ offset: true }).or(
  z.string().trim().datetime({ local: true })
).transform((val) => new Date(val));

const currencyCodeSchema = z.string().trim().min(1, 'Currency code is required.').superRefine((val, ctx) => {
  try {
    normalizeAndValidateCurrency(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : `Unsupported currency code "${val}".`,
      params: { customCode: 'INVALID_CURRENCY' },
    });
  }
});

const ingestSettlementSchema = z.object({
  provider: z.string().trim().min(1).max(80),
  providerAccountRef: z.string().trim().max(120).optional(),
  providerSettlementRef: z.string().trim().min(1).max(160),
  periodMonth: z.string().trim().regex(PERIOD_MONTH_REGEX, 'periodMonth must follow YYYY-MM format.'),
  settlementCurrency: currencyCodeSchema,
  reportedGrossRevenueUnits: nonNegativeUnitsSchema,
  providerFeeUnits: nonNegativeUnitsSchema.optional(),
  providerFeeCurrency: currencyCodeSchema.optional(),
  invalidTrafficDeductionUnits: nonNegativeUnitsSchema.optional(),
  otherDeductionUnits: nonNegativeUnitsSchema.optional(),
  settlementStatus: z.enum(['ESTIMATED', 'CONFIRMED', 'PAYMENT_INITIATED']).optional(),
  settlementDate: optionalIsoDateSchema.optional(),
  reportedAt: optionalIsoDateSchema.optional(),
  confirmedAt: optionalIsoDateSchema.optional(),
  expectedPaymentDate: optionalIsoDateSchema.optional(),
  supportingEvidenceRef: z.string().trim().min(1).max(255).optional(),
  importMetadata: z.record(z.unknown()).optional(),
  notes: z.string().trim().max(1000).optional(),
}).strict();

const confirmStatementSchema = z.object({
  targetStatus: z.enum(['CONFIRMED', 'PAYMENT_INITIATED']).optional(),
  confirmedAt: optionalIsoDateSchema.optional(),
  expectedPaymentDate: optionalIsoDateSchema.optional(),
  supportingEvidenceRef: z.string().trim().min(1).max(255).optional(),
  notes: z.string().trim().max(1000).optional(),
}).strict();

const revisionSchema = z.object({
  reportedGrossRevenueUnits: nonNegativeUnitsSchema,
  providerFeeUnits: nonNegativeUnitsSchema.optional(),
  invalidTrafficDeductionUnits: nonNegativeUnitsSchema.optional(),
  otherDeductionUnits: nonNegativeUnitsSchema.optional(),
  reason: z.string().trim().min(3).max(500),
  supportingEvidenceRef: z.string().trim().min(1).max(255).optional(),
  notes: z.string().trim().max(1000).optional(),
}).strict();

const actualConversionSchema = z.object({
  sourceCurrency: currencyCodeSchema,
  sourceAmountUnits: positiveUnitsSchema,
  destinationCurrency: currencyCodeSchema,
  destinationAmountUnits: positiveUnitsSchema,
  actualExchangeRate: z.string().trim().min(1).max(64),
  rateNumerator: positiveUnitsSchema,
  rateDenominator: positiveUnitsSchema,
  rateDirection: z.string().trim().min(3).max(32),
  conversionTimestamp: optionalIsoDateSchema,
  conversionSource: z.string().trim().min(1).max(160),
  conversionFeeUnits: nonNegativeUnitsSchema.optional(),
  conversionFeeCurrency: currencyCodeSchema.optional(),
  externalTransactionRef: z.string().trim().min(1).max(160),
  supportingEvidenceRef: z.string().trim().min(1).max(255),
}).strict();

const confirmReceiptSchema = z.object({
  actualReceivedAmountUnits: positiveUnitsSchema,
  actualReceivedCurrency: currencyCodeSchema,
  receivedAt: optionalIsoDateSchema.optional(),
  bankReference: z.string().trim().min(1).max(160).optional(),
  supportingEvidenceRef: z.string().trim().min(1).max(255).optional(),
  isPartialReceipt: z.boolean().optional(),
  documentedBankFeeUnits: nonNegativeUnitsSchema.optional(),
  markConversionPending: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional(),
  actualConversion: actualConversionSchema.optional(),
}).strict();

const reconcileActionSchema = z.object({
  periodMonth: z.string().trim().regex(PERIOD_MONTH_REGEX).optional(),
}).strict();

const VALID_SETTLEMENT_STATUSES: ReadonlySet<ProviderSettlementLifecycleStatus> = new Set([
  'ESTIMATED',
  'CONFIRMED',
  'PAYMENT_INITIATED',
  'PARTIAL_RECEIVED',
  'FUNDS_RECEIVED',
  'CONVERTED',
  'ALLOCATION_READY',
  'ALLOCATED',
  'DISPUTED',
]);

const VALID_RECONCILIATION_STATUSES: ReadonlySet<ProviderReconciliationStatus> = new Set([
  'UNRECONCILED',
  'PENDING_EVIDENCE',
  'PARTIAL_DISCREPANCY',
  'RECONCILED',
  'DISCREPANCY_DETECTED',
]);

export function serializeSettlementMetadata(s: ProviderSettlementMetadata) {
  return {
    id: s.settlementId,
    settlementId: s.settlementId,
    provider: s.provider,
    providerAccountRef: s.providerAccountRef ?? '',
    providerSettlementRef: s.providerSettlementRef,
    periodMonth: s.periodMonth,
    settlementCurrency: s.originalSettlementCurrency,
    originalSettlementCurrency: s.originalSettlementCurrency,
    reportedGrossRevenueUnits: s.reportedGrossRevenueUnits.toString(),
    providerFeeUnits: s.providerFeeUnits.toString(),
    providerFeeCurrency: s.providerFeeCurrency ?? s.originalSettlementCurrency,
    invalidTrafficDeductionUnits: s.invalidTrafficDeductionUnits.toString(),
    otherDeductionUnits: (s.otherDeductionUnits ?? 0n).toString(),
    netSettlementAmountUnits: s.netSettlementAmountUnits.toString(),
    settlementStatus: s.settlementStatus,
    reconciliationStatus: s.reconciliationStatus ?? 'UNRECONCILED',
    conversionStatus: s.conversionStatus ?? 'NOT_REQUIRED',
    reportedAt: s.reportedAt?.toISOString() ?? null,
    confirmedAt: s.confirmedAt?.toISOString() ?? null,
    expectedPaymentDate: s.expectedPaymentDate?.toISOString() ?? null,
    settlementDate: s.settlementDate?.toISOString() ?? null,
    actualReceivedAmountUnits: s.actualReceivedAmountUnits?.toString() ?? null,
    actualReceivedCurrency: s.actualReceivedCurrency ?? null,
    actualReceivedAt: s.actualReceivedAt?.toISOString() ?? null,
    bankReference: s.bankReference ?? null,
    supportingEvidenceRef: s.supportingEvidenceRef ?? null,
    discrepancyAmountUnits: (s.discrepancyAmountUnits ?? 0n).toString(),
    discrepancyNotes: s.discrepancyNotes ?? null,
    notes: s.notes ?? null,
    actualConversion: s.actualConversion
      ? {
          conversionId: s.actualConversion.conversionId,
          sourceCurrency: s.actualConversion.sourceCurrency,
          sourceAmountUnits: s.actualConversion.sourceAmountUnits.toString(),
          destinationCurrency: s.actualConversion.destinationCurrency,
          destinationAmountUnits: s.actualConversion.destinationAmountUnits.toString(),
          actualExchangeRate: s.actualConversion.actualExchangeRate,
          rateNumerator: s.actualConversion.rateNumerator.toString(),
          rateDenominator: s.actualConversion.rateDenominator.toString(),
          rateDirection: s.actualConversion.rateDirection,
          conversionTimestamp: s.actualConversion.conversionTimestamp.toISOString(),
          conversionSource: s.actualConversion.conversionSource,
          conversionFeeUnits: s.actualConversion.conversionFeeUnits.toString(),
          conversionFeeCurrency: s.actualConversion.conversionFeeCurrency,
          externalTransactionRef: s.actualConversion.externalTransactionRef,
          supportingEvidenceRef: s.actualConversion.supportingEvidenceRef,
        }
      : null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt?.toISOString() ?? null,
  };
}

function handleSettlementError(res: Response, error: unknown, context: string) {
  if (error instanceof InvalidCurrencyError) {
    return res.status(400).json({ error: error.message, code: error.code });
  }
  if (error instanceof InvalidExchangeRateError || error instanceof MissingConversionEvidenceError) {
    return res.status(400).json({ error: error.message, code: error.code });
  }
  if (error instanceof ProviderSettlementError) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code });
  }
  if (error instanceof AttributionPolicyError) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code });
  }
  console.error(`[ProviderSettlementsRouter:${context}]`, error);
  return res.status(500).json({
    error: 'Internal provider settlement processing error.',
    code: 'SETTLEMENT_INTERNAL_ERROR',
  });
}

function formatZodError(parsed: z.SafeParseError<unknown>) {
  const firstIssue = parsed.error.issues[0];
  const issueMessage = firstIssue ? firstIssue.message : 'Invalid request payload.';
  const issueText = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
  const isCurrencyError = parsed.error.issues.some(
    (i: any) => i.code === 'custom' && i.params?.customCode === 'INVALID_CURRENCY'
  );
  const isAmountError = /Amount|Units|integer|positive|negative/i.test(issueText);
  return {
    error: `Validation failed: ${issueMessage}`,
    code: isCurrencyError ? 'INVALID_CURRENCY' : isAmountError ? 'INVALID_AMOUNT' : 'VALIDATION_ERROR',
    details: parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    })),
  };
}

export interface ProviderSettlementsRouterOptions {
  settlementService?: ProviderSettlementService;
  reconciliationService?: FinancialReconciliationService;
  allocationPolicy?: RevenueAllocationPolicy | null;
  authenticateMiddleware?: RequestHandler;
  requireOwnerMiddleware?: RequestHandler;
  includeLegacySummary?: boolean;
  prismaClient?: any;
}

export function createProviderSettlementsRouter(
  options: ProviderSettlementsRouterOptions = {}
): Router {
  const router = express.Router();
  const authMiddleware: RequestHandler =
    options.authenticateMiddleware ||
    ((req: AuthRequest, res, next) => (req.user ? next() : authenticate(req, res, next)));
  const ownerMiddleware = options.requireOwnerMiddleware || requireSuperAdmin;
  const dbClient = options.prismaClient || prisma;

  const getSettlementService = () =>
    options.settlementService ?? new ProviderSettlementService();
  const getReconciliationService = () =>
    options.reconciliationService ?? new FinancialReconciliationService();

  // List paginated provider settlements (SUPER_ADMIN only)
  router.get('/', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const rawPage = req.query.page !== undefined ? String(req.query.page).trim() : undefined;
      const rawLimit = req.query.limit !== undefined ? String(req.query.limit).trim() : undefined;

      let page = 1;
      if (rawPage !== undefined) {
        if (!/^\d+$/.test(rawPage) || Number(rawPage) < 1) {
          return res.status(400).json({ error: 'page must be a positive integer.', code: 'INVALID_PAGINATION' });
        }
        page = Math.trunc(Number(rawPage));
      }

      let limit = 20;
      if (rawLimit !== undefined) {
        if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1) {
          return res.status(400).json({ error: 'limit must be a positive integer.', code: 'INVALID_PAGINATION' });
        }
        limit = Math.min(100, Math.trunc(Number(rawLimit)));
      }

      const periodMonth =
        typeof req.query.periodMonth === 'string' && req.query.periodMonth.trim()
          ? req.query.periodMonth.trim()
          : undefined;
      if (periodMonth && !PERIOD_MONTH_REGEX.test(periodMonth)) {
        return res.status(400).json({ error: 'periodMonth must follow YYYY-MM format.', code: 'INVALID_PERIOD' });
      }

      const settlementCurrency =
        typeof req.query.settlementCurrency === 'string' && req.query.settlementCurrency.trim()
          ? normalizeAndValidateCurrency(req.query.settlementCurrency.trim())
          : typeof req.query.currency === 'string' && req.query.currency.trim()
            ? normalizeAndValidateCurrency(req.query.currency.trim())
            : undefined;

      const settlementStatusRaw =
        typeof req.query.settlementStatus === 'string' && req.query.settlementStatus.trim()
          ? req.query.settlementStatus.trim().toUpperCase()
          : undefined;
      if (settlementStatusRaw && !VALID_SETTLEMENT_STATUSES.has(settlementStatusRaw as ProviderSettlementLifecycleStatus)) {
        return res.status(400).json({ error: 'Unsupported settlementStatus filter.', code: 'INVALID_STATUS' });
      }

      const reconciliationStatusRaw =
        typeof req.query.reconciliationStatus === 'string' && req.query.reconciliationStatus.trim()
          ? req.query.reconciliationStatus.trim().toUpperCase()
          : undefined;
      if (
        reconciliationStatusRaw
        && !VALID_RECONCILIATION_STATUSES.has(reconciliationStatusRaw as ProviderReconciliationStatus)
      ) {
        return res.status(400).json({ error: 'Unsupported reconciliationStatus filter.', code: 'INVALID_STATUS' });
      }

      const provider =
        typeof req.query.provider === 'string' && req.query.provider.trim()
          ? req.query.provider.trim()
          : undefined;
      const providerAccountRef =
        typeof req.query.providerAccountRef === 'string'
          ? req.query.providerAccountRef.trim()
          : undefined;

      // When serving Founder Dashboard without a custom test service and DB is not yet migrated,
      // safely return legacy summary + migrationApplied: false without triggering 500 or raw table access.
      if (options.includeLegacySummary && !options.settlementService) {
        const caps = await getFinancialSchemaCapabilities(dbClient);
        if (!caps.hasProviderSettlementTable) {
          const summary = await getProviderSettlementsSummary();
          return res.status(200).json({
            ...summary,
            items: [],
            pagination: { page, limit, total: 0, totalPages: 1 },
            notice:
              'Multi-currency ProviderSettlement table migration has not been applied to PostgreSQL yet.',
          });
        }
      }

      const settlementService = getSettlementService();
      const result = await settlementService.listSettlementsPaginated({
        provider,
        providerAccountRef,
        periodMonth,
        settlementCurrency,
        settlementStatus: settlementStatusRaw as ProviderSettlementLifecycleStatus | undefined,
        reconciliationStatus: reconciliationStatusRaw as ProviderReconciliationStatus | undefined,
        page,
        limit,
      });

      const serializedItems = result.items.map(serializeSettlementMetadata);
      const legacyOverview = options.includeLegacySummary
        ? await getProviderSettlementsSummary().catch(() => null)
        : null;

      return res.status(200).json({
        migrationApplied: true,
        providerSettlements: serializedItems,
        items: serializedItems,
        settlements: legacyOverview?.settlements ?? [],
        totalReconciled: legacyOverview?.totalReconciled ?? 0,
        totalProviderSettlements: result.total,
        pagination: {
          page: result.page,
          limit: result.limit,
          total: result.total,
          totalPages: result.totalPages,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'list');
    }
  });

  // Shared ingest handler for POST / and POST /import
  const handleIngest = async (req: AuthRequest, res: Response) => {
    const parsed = ingestSettlementSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }

    try {
      const settlementService = getSettlementService();
      const result = await settlementService.ingestProviderSettlement({
        ...parsed.data,
        actor: {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        },
      });
      return res.status(result.idempotentReplay ? 200 : 201).json({
        settlement: serializeSettlementMetadata(result.settlement),
        idempotentReplay: result.idempotentReplay,
      });
    } catch (error) {
      return handleSettlementError(res, error, 'ingest');
    }
  };

  router.post('/', authMiddleware, ownerMiddleware, handleIngest);
  router.post('/import', authMiddleware, ownerMiddleware, handleIngest);

  // Executive reconciliation detail for a specific settlement
  router.get('/:settlementId', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    try {
      const report = await getSettlementService().getSettlementReconciliationReport(settlementId);
      return res.status(200).json(report);
    } catch (error) {
      return handleSettlementError(res, error, 'detail');
    }
  });

  // Immutable settlement audit event timeline
  router.get('/:settlementId/history', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    try {
      const events = await getSettlementService().getSettlementHistory(settlementId);
      return res.status(200).json({
        settlementId,
        events: events.map((ev) => ({
          ...ev,
          createdAt: ev.createdAt.toISOString(),
        })),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'history');
    }
  });

  // Confirm estimated statement -> CONFIRMED or PAYMENT_INITIATED
  router.post('/:settlementId/confirm', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = confirmStatementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const updated = await getSettlementService().confirmProviderStatement({
        settlementId,
        ...parsed.data,
        actor: {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        },
      });
      return res.status(200).json({
        settlement: serializeSettlementMetadata(updated),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'confirm');
    }
  });

  // Auditable provider report revision
  router.post('/:settlementId/revision', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = revisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const updated = await getSettlementService().recordProviderReportRevision({
        settlementId,
        ...parsed.data,
        actor: {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        },
      });
      return res.status(200).json({
        settlement: serializeSettlementMetadata(updated),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'revision');
    }
  });

  // Confirm actual cash receipt (partial, same-currency, pending conversion, or verified FX)
  router.post('/:settlementId/receipt', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = confirmReceiptSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const updated = await getSettlementService().confirmSettlementReceipt({
        settlementId,
        ...parsed.data,
        actor: {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        },
      });
      return res.status(200).json({
        settlement: serializeSettlementMetadata(updated),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'receipt');
    }
  });

  // Run Pass 8 settlement reconciliation audit (explicitly blocks creator allocation pending Founder policy)
  router.post('/:settlementId/reconcile', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = reconcileActionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const settlementReport = await getSettlementService().getSettlementReconciliationReport(settlementId);
      const auditReport = await getReconciliationService().auditReconciliation({
        periodMonth: parsed.data.periodMonth ?? settlementReport.periodMonth,
        providerSettlementId: settlementId,
      });

      const policyConfigured = Boolean(
        options.allocationPolicy &&
          Number.isInteger(options.allocationPolicy.creatorShareBasisPoints)
      );

      return res.status(200).json({
        settlementId,
        periodMonth: settlementReport.periodMonth,
        settlementReport,
        auditReport,
        allocationAuthorized: policyConfigured,
        ...(policyConfigured
          ? {}
          : {
              allocationBlockedCode: 'ATTRIBUTION_POLICY_UNCONFIGURED',
              pendingFounderDecision:
                'Standard commercial creatorShareBasisPoints approval is required before allocating settled revenue to creator wallets.',
            }),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'reconcile');
    }
  });

  // Transition a reconciled FUNDS_RECEIVED / CONVERTED settlement -> ALLOCATION_READY (still zero wallet credits)
  router.post('/:settlementId/allocation-ready', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = reconcileActionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const updated = await getSettlementService().markSettlementAllocationReady({
        settlementId,
        actor: {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        },
      });
      return res.status(200).json({
        settlement: serializeSettlementMetadata(updated),
        allocationAuthorized: Boolean(
          options.allocationPolicy && Number.isInteger(options.allocationPolicy.creatorShareBasisPoints)
        ),
        allocationBlockedCode: 'ATTRIBUTION_POLICY_UNCONFIGURED',
        pendingFounderDecision:
          'Settlement is ALLOCATION_READY. Creator wallet allocation remains blocked until standard commercial creatorShareBasisPoints receives explicit Founder approval.',
      });
    } catch (error) {
      return handleSettlementError(res, error, 'allocation-ready');
    }
  });

  // Allocation endpoint — fails closed (501) unless explicit Founder-approved policy is configured on the server
  router.post('/:settlementId/allocate', authMiddleware, ownerMiddleware, async (req: AuthRequest, res: Response) => {
    const settlementId = (req.params.settlementId || '').trim();
    if (!settlementId || settlementId.length > 128) {
      return res.status(400).json({ error: 'Invalid settlementId parameter.', code: 'INVALID_SETTLEMENT_ID' });
    }
    const parsed = reconcileActionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json(formatZodError(parsed));
    }
    try {
      const updated = await getSettlementService().markSettlementAllocated(
        settlementId,
        options.allocationPolicy ?? null,
        {
          actorId: req.user?.id,
          actorRole: req.user?.role,
        }
      );
      return res.status(200).json({
        settlement: serializeSettlementMetadata(updated),
      });
    } catch (error) {
      return handleSettlementError(res, error, 'allocate');
    }
  });

  return router;
}
