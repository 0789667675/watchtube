"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.walletRouter = void 0;
exports.createPayoutRouter = createPayoutRouter;
exports.createPaymentWebhookRouter = createPaymentWebhookRouter;
exports.createWalletRouter = createWalletRouter;
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const database_1 = require("@watchtube/database");
const auth_1 = require("../middleware/auth");
const databaseErrors_1 = require("../config/databaseErrors");
const finance_1 = require("../services/finance");
const currencies_1 = require("../services/finance/currencies");
const schemaCapabilities_1 = require("../services/finance/schemaCapabilities");
const payments_1 = require("../services/payments");
const walletRouter = express_1.default.Router();
exports.walletRouter = walletRouter;
const payoutRequestSchema = zod_1.z.object({
    provider: zod_1.z.enum(['MTN_MOMO', 'AIRTEL_MONEY']),
    amountCents: zod_1.z.union([zod_1.z.number().int().positive(), zod_1.z.string().regex(/^\d+$/)]),
    phoneNumber: zod_1.z.string().trim().min(9).max(20),
    idempotencyKey: zod_1.z.string().trim().min(4).max(128).optional(),
    currency: zod_1.z.literal(finance_1.LEDGER_CURRENCY).optional(),
    narrative: zod_1.z.string().trim().max(140).optional(),
}).strict();
function createPayoutRouter(authenticateMiddleware, options = {}) {
    const router = express_1.default.Router();
    router.post('/', authenticateMiddleware, async (req, res) => {
        // Legacy PaymentService mutates WalletTransaction in-place; strictly forbidden in production runtime.
        if (options.paymentService && !options.orchestrator) {
            if (process.env.NODE_ENV === 'production') {
                return res.status(410).json({
                    error: 'Withdrawals are not available yet.',
                });
            }
            const { provider, amountCents, phoneNumber, idempotencyKey, currency } = req.body || {};
            const dbClient = options.prismaClient || database_1.db;
            if (!provider || !options.paymentService.isProviderConfigured(provider)) {
                return res.status(501).json({
                    error: 'Withdrawals are not available yet.',
                });
            }
            if (!amountCents || !phoneNumber || !idempotencyKey) {
                return res.status(400).json({
                    error: 'Missing required payout fields (amountCents, phoneNumber, idempotencyKey)',
                });
            }
            try {
                const userId = req.user?.id || req.user?.id;
                if (!userId) {
                    return res.status(401).json({ error: 'Unauthorized' });
                }
                const result = await options.paymentService.requestPayout(userId, { amountCents, currency, provider: provider, phoneNumber, idempotencyKey }, dbClient);
                if (!result.success) {
                    const statusCode = result.error === 'INSUFFICIENT_FUNDS' ? 400 : 502;
                    return res.status(statusCode).json({
                        error: result.error === 'INSUFFICIENT_FUNDS'
                            ? 'The available balance is not sufficient for this withdrawal.'
                            : 'Your payout request could not be completed. Please try again later.',
                    });
                }
                return res.status(200).json({
                    success: true,
                    transaction: result.transaction,
                });
            }
            catch (error) {
                return (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Payout processing failed due to database unavailability.');
            }
        }
        const orchestrator = options.orchestrator || payments_1.defaultPaymentOrchestrator;
        const rawProvider = req.body?.provider;
        if ((rawProvider === 'MTN_MOMO' || rawProvider === 'AIRTEL_MONEY')
            && !orchestrator.getAdapter(rawProvider).isConfigured()) {
            return res.status(501).json({
                error: 'Withdrawals are not available yet.',
            });
        }
        if (!rawProvider) {
            const anyConfigured = orchestrator.getAdapter('MTN_MOMO').isConfigured()
                || orchestrator.getAdapter('AIRTEL_MONEY').isConfigured();
            if (!anyConfigured) {
                return res.status(501).json({
                    error: 'Withdrawals are not available yet.',
                });
            }
        }
        const parsed = payoutRequestSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid payout request payload',
                details: parsed.error.issues,
            });
        }
        const headerIdemKey = typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key'].trim()
            : undefined;
        const idempotencyKey = headerIdemKey || parsed.data.idempotencyKey;
        if (!idempotencyKey) {
            return res.status(400).json({
                error: 'Missing idempotencyKey in request body or Idempotency-Key header.',
                code: 'MISSING_IDEMPOTENCY_KEY',
            });
        }
        const userId = req.user?.id || req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        try {
            const outcome = await orchestrator.initiateCreatorPayout({
                userId,
                provider: parsed.data.provider,
                amountCents: parsed.data.amountCents,
                currency: parsed.data.currency,
                phoneNumber: parsed.data.phoneNumber,
                idempotencyKey,
                narrative: parsed.data.narrative,
            });
            // Payout initiation ALWAYS leaves status as PENDING (202 Accepted) until verified provider settlement
            return res.status(202).json({
                success: true,
                idempotentReplay: outcome.idempotentReplay,
                payoutId: outcome.transaction.transactionId,
                status: outcome.transaction.status,
                provider: outcome.transaction.provider,
                providerReference: outcome.transaction.providerReference,
                amountCents: outcome.transaction.amountCents.toString(),
                currency: outcome.transaction.currency,
                maskedPhone: outcome.transaction.maskedPhone,
                ...(outcome.balanceAfterCents !== undefined
                    ? { balanceAfterCents: outcome.balanceAfterCents.toString() }
                    : {}),
            });
        }
        catch (error) {
            if (error instanceof payments_1.OrchestratorError || error instanceof payments_1.PaymentProviderError || error instanceof finance_1.LedgerValidationError) {
                if (error instanceof payments_1.OrchestratorError && error.code === 'PROVIDER_UNCONFIGURED') {
                    return res.status(error.statusCode).json({ error: 'Withdrawals are not available yet.' });
                }
                if (error instanceof payments_1.OrchestratorError && error.code === 'CHANNEL_NOT_MONETIZED') {
                    return res.status(error.statusCode).json({
                        error: 'Your channel must be approved for the WatchTube Partner Program before withdrawals can be enabled.',
                    });
                }
                return res.status(error.statusCode).json({
                    error: 'Your payout request could not be completed. Please try again later.',
                });
            }
            if (error instanceof finance_1.InsufficientFundsError) {
                return res.status(409).json({ error: 'The available balance is not sufficient for this withdrawal.' });
            }
            if (error instanceof finance_1.LedgerIntegrityError) {
                return res.status(500).json({ error: 'Balance verification is temporarily unavailable.' });
            }
            return (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Payout processing failed due to database unavailability.');
        }
    });
    return router;
}
function createPaymentWebhookRouter(options = {}) {
    const router = express_1.default.Router();
    const dbClient = options.prismaClient || database_1.db;
    router.post('/webhooks/:provider', async (req, res) => {
        const rawProvider = (req.params.provider || '').trim().toUpperCase();
        const provider = rawProvider === 'MTN' || rawProvider === 'MTN_MOMO'
            ? 'MTN_MOMO'
            : rawProvider === 'AIRTEL' || rawProvider === 'AIRTEL_MONEY'
                ? 'AIRTEL_MONEY'
                : null;
        if (!provider) {
            return res.status(404).json({ error: 'Unknown payment provider.' });
        }
        const rawBody = Buffer.isBuffer(req.body)
            ? req.body
            : req.rawBody || JSON.stringify(req.body || {});
        let parsedBody = req.body;
        if (Buffer.isBuffer(req.body)) {
            try {
                parsedBody = JSON.parse(req.body.toString('utf8'));
            }
            catch {
                return res.status(400).json({ error: 'Malformed JSON webhook body.', code: 'INVALID_PAYLOAD' });
            }
        }
        // Legacy PaymentService mutates WalletTransaction in-place; strictly forbidden in production runtime.
        if (options.paymentService && !options.orchestrator) {
            if (process.env.NODE_ENV === 'production') {
                return res.status(410).json({
                    error: 'Withdrawals are not available yet.',
                });
            }
            const result = await options.paymentService.handleWebhook(provider, req.headers, rawBody, parsedBody, dbClient);
            if (!result.success) {
                return res.status(result.code || 400).json({
                    error: result.error,
                    reason: result.reason,
                });
            }
            return res.status(200).json({
                success: true,
                processed: result.processed,
                status: result.status,
            });
        }
        const orchestrator = options.orchestrator || payments_1.defaultPaymentOrchestrator;
        try {
            const result = await orchestrator.processWebhook({
                provider,
                headers: req.headers,
                rawBody,
                parsedBody,
            });
            return res.status(200).json({
                success: true,
                processed: !result.idempotent,
                idempotent: result.idempotent,
                status: result.status,
                transactionId: result.transactionId,
            });
        }
        catch (error) {
            if (error instanceof payments_1.OrchestratorError || error instanceof finance_1.LedgerValidationError) {
                return res.status(error.statusCode).json({ error: error.message, code: error.code });
            }
            return res.status(500).json({ error: 'Webhook processing failed' });
        }
    });
    return router;
}
const STATEMENT_CATEGORY_VALUES = [
    'EARNINGS_CREDITED',
    'REVENUE_ADJUSTMENT',
    'REVERSAL',
    'CLAWBACK',
    'PAYOUT',
    'PAYOUT_RESERVED',
    'PAYOUT_SETTLED',
    'PAYOUT_FAILED',
    'PAYOUT_REVERSAL',
    'ESCROW_HOLD',
    'ESCROW_RELEASE',
    'ESCROW_FORFEIT',
];
const statementQuerySchema = zod_1.z.object({
    channelId: zod_1.z.string().uuid().optional(),
    currency: zod_1.z.string().trim().min(1).max(12).optional(),
    month: zod_1.z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    from: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    type: zod_1.z.enum(['HOLD', 'REVENUE_CREDIT', 'PAYOUT', 'ADJUSTMENT']).optional(),
    category: zod_1.z.enum(STATEMENT_CATEGORY_VALUES).optional(),
    status: zod_1.z.enum(['PENDING', 'AVAILABLE', 'PAID', 'FAILED']).optional(),
    search: zod_1.z.string().trim().max(120).optional(),
    page: zod_1.z.coerce.number().int().min(1).max(10_000).optional(),
    limit: zod_1.z.coerce.number().int().min(1).max(100).optional(),
}).strict();
const statementExportQuerySchema = zod_1.z.object({
    channelId: zod_1.z.string().uuid().optional(),
    currency: zod_1.z.string().trim().min(1).max(12).optional(),
    month: zod_1.z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    from: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    type: zod_1.z.enum(['HOLD', 'REVENUE_CREDIT', 'PAYOUT', 'ADJUSTMENT']).optional(),
    category: zod_1.z.enum(STATEMENT_CATEGORY_VALUES).optional(),
    status: zod_1.z.enum(['PENDING', 'AVAILABLE', 'PAID', 'FAILED']).optional(),
    search: zod_1.z.string().trim().max(120).optional(),
    mode: zod_1.z.enum(['statement', 'transactions']).optional(),
}).strict();
const earningsQuerySchema = zod_1.z.object({
    channelId: zod_1.z.string().uuid().optional(),
    currency: zod_1.z.string().trim().min(1).max(12).optional(),
    month: zod_1.z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    from: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: zod_1.z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    page: zod_1.z.coerce.number().int().min(1).max(10_000).optional(),
    limit: zod_1.z.coerce.number().int().min(1).max(100).optional(),
}).strict();
const escrowQuerySchema = zod_1.z.object({
    channelId: zod_1.z.string().uuid().optional(),
    currency: zod_1.z.string().trim().min(1).max(12).optional(),
    status: zod_1.z.enum(['HELD', 'RELEASED_TO_CREATOR', 'TRANSFERRED_TO_CLAIMANT', 'REFUNDED']).optional(),
    page: zod_1.z.coerce.number().int().min(1).max(10_000).optional(),
    limit: zod_1.z.coerce.number().int().min(1).max(100).optional(),
}).strict();
const optionalChannelCurrencySchema = zod_1.z.object({
    channelId: zod_1.z.string().uuid().optional(),
    currency: zod_1.z.string().trim().min(1).max(12).optional(),
}).strict();
function handleWalletFinanceError(res, error, fallbackMessage) {
    if (error instanceof finance_1.UnreconciledStatementExportError) {
        return res.status(error.statusCode).json({
            error: 'This statement is being reviewed and cannot be exported yet.',
        });
    }
    if (error instanceof currencies_1.InvalidCurrencyError || error instanceof finance_1.LedgerValidationError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    return (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, fallbackMessage);
}
const creatorInternalFinancialFields = new Set([
    'schemaCapabilities',
    'schemaLimitations',
    'migrationStatus',
    'defaultCreatorCurrency',
    'legacyCurrency',
    'noCrossCurrencyAggregation',
    'currencyPolicyNotice',
    'ledgerIntegrityVerified',
    'statementDiscrepancyCount',
    'integrityVerified',
    'pendingEarningsStatus',
    'pendingEarningsNote',
    'accountEligible',
    'monetizationEligible',
    'policyConfigured',
    'withdrawalRequestEligible',
    'providers',
    'blockers',
    'unconfiguredPolicies',
    'mode',
    'readinessStatus',
    'paymentMethodSetupStatus',
    'paymentMethodSetupNote',
    'policyNotice',
    'automaticCurrencyConversionEnabled',
    'policyStatus',
    'rejectionReason',
    'attributionPolicyConfigured',
    'payoutScheduleConfigured',
    'withdrawalFeeRuleConfigured',
    'taxWithholdingRuleConfigured',
    'paymentMethodAvailable',
    'futureUsdToRwfConverterStatus',
    'founderApprovalRequired',
    'paymentProcessingConfigured',
    'paymentProcessingAvailable',
    'paymentExecutionAvailable',
    'currencySupportedByCurrentRails',
    'reconciliationRequired',
    'reconciliationId',
    'reconciliationRevision',
    'revisionNumber',
    'supersedesReconciliationId',
    'providerSettlementId',
    'providerSettlementRef',
    'settlementId',
    'settlementReference',
    'externalReportId',
    'attributionId',
    'originalCurrency',
    'originalGrossRevenue',
    'originalNetRevenue',
    'failureReason',
    'calculationNote',
    'integrityError',
    'ledgerPositionCents',
    'closingTotalLedgerPositionCents',
    'escrowPoolBalanced',
    'availableBalanceBalanced',
    'ledgerEscrowHeldCents',
    'tableEscrowActiveCents',
    'escrowSyncMismatch',
    'financialStages',
    'ledgerHeldCents',
    'tableHeldCents',
    'ledgerReferenceId',
]);
function creatorWithdrawalMessage(value) {
    if (value.monetizationEligible === false) {
        return 'Your channel must be approved for the WatchTube Partner Program before earnings and withdrawals can be enabled.';
    }
    if (value.accountEligible === false) {
        return 'Your account is not currently eligible for withdrawals. Review your account standing.';
    }
    if (value.payoutMethodAvailable === false || value.paymentProcessingAvailable === false) {
        return 'Withdrawals are not available yet. Payment method setup will become available when supported payment services are enabled.';
    }
    if (value.policyConfigured === false) {
        return 'Withdrawals are not available yet while payment terms are finalized.';
    }
    if (value.currencySupportedByCurrentRails === false) {
        return 'Withdrawals are not available for this currency yet.';
    }
    if (value.canRequestWithdrawal === true) {
        return 'Withdrawals may be requested when the available balance meets the current requirements.';
    }
    return 'Withdrawals are not available yet.';
}
function toCreatorFinancialPayload(value) {
    if (Array.isArray(value))
        return value.map(toCreatorFinancialPayload);
    if (typeof value !== 'object' || value === null)
        return value;
    const record = value;
    const result = {};
    for (const [key, nestedValue] of Object.entries(record)) {
        if (creatorInternalFinancialFields.has(key) || key === 'readinessByCurrency')
            continue;
        if (key === 'referenceId' && typeof nestedValue === 'string') {
            result[key] = (0, finance_1.creatorFacingReference)(nestedValue);
            continue;
        }
        if (key === 'discrepancies') {
            result.discrepancyCount = Array.isArray(nestedValue) ? nestedValue.length : 0;
            continue;
        }
        result[key] = toCreatorFinancialPayload(nestedValue);
    }
    if (typeof record.integrityVerified === 'boolean') {
        result.balanceReviewNeeded = !record.integrityVerified;
    }
    if (typeof record.canRequestWithdrawal === 'boolean') {
        result.availabilityMessage = creatorWithdrawalMessage(record);
        delete result.status;
    }
    return result;
}
function createWalletRouter(options = {}) {
    const router = express_1.default.Router();
    const dbClient = options.prismaClient || database_1.db;
    const ledger = options.ledgerService || new finance_1.WalletLedgerService(new finance_1.PrismaWalletLedgerRepository(dbClient));
    const statementService = options.statementService || new finance_1.CreatorFinancialStatementService(dbClient);
    const orchestrator = options.orchestrator || payments_1.defaultPaymentOrchestrator;
    const authMiddleware = options.authenticateMiddleware || auth_1.authenticate;
    const financeRateMax = options.rateLimitMaxPerMinute ?? 180;
    const exportRateMax = options.exportRateLimitMaxPerMinute ?? 30;
    const rateBuckets = new Map();
    const enforceFinanceRateLimit = (scope, maxPerMin) => {
        return (req, res, next) => {
            const now = Date.now();
            if (rateBuckets.size >= 5000) {
                for (const [k, v] of rateBuckets.entries()) {
                    if (now > v.resetAt)
                        rateBuckets.delete(k);
                }
            }
            const actorKey = `${scope}:${req.user?.id || req.ip || 'anon'}`;
            const existing = rateBuckets.get(actorKey);
            if (!existing || now > existing.resetAt) {
                rateBuckets.set(actorKey, { count: 1, resetAt: now + 60_000 });
                return next();
            }
            if (existing.count >= maxPerMin) {
                return res.status(429).json({
                    error: 'Too many financial history requests. Please wait a moment and try again.',
                    code: 'RATE_LIMITED',
                });
            }
            existing.count += 1;
            return next();
        };
    };
    router.get('/balance', authMiddleware, enforceFinanceRateLimit('balance', financeRateMax), async (req, res) => {
        try {
            const userId = req.user.id;
            const channelIdParam = typeof req.query.channelId === 'string' && req.query.channelId.trim()
                ? req.query.channelId.trim()
                : undefined;
            if (channelIdParam && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelIdParam)) {
                return res.status(400).json({ error: 'Invalid channelId parameter.', code: 'INVALID_CHANNEL_ID' });
            }
            const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(dbClient);
            const channel = await dbClient.channel.findFirst({
                where: { userId, ...(channelIdParam ? { id: channelIdParam } : {}) },
                orderBy: { createdAt: 'asc' },
                select: {
                    id: true,
                    ...(caps.hasChannelWalletPreferenceTable
                        ? { walletPreference: { select: { earningsCurrency: true } } }
                        : {}),
                },
            });
            if (!channel)
                return res.status(404).json({ error: 'Channel not found' });
            const rawPrefCurrency = channel?.walletPreference?.earningsCurrency;
            const designatedWalletCurrency = caps.hasChannelWalletPreferenceTable && rawPrefCurrency
                ? (0, currencies_1.normalizeAndValidateCurrency)(rawPrefCurrency)
                : currencies_1.DEFAULT_CREATOR_CURRENCY;
            if (req.query.multi === 'true') {
                const allBalances = await ledger.getAllChannelBalances(channel.id);
                const serialized = {};
                for (const [curr, b] of Object.entries(allBalances)) {
                    if (!b.integrityVerified) {
                        console.error('[WalletRouter] Ledger integrity violation for channel:', channel.id, b.integrityError);
                        return res.status(500).json({ error: 'Wallet ledger integrity verification failed.' });
                    }
                    serialized[curr] = {
                        balanceCents: b.availableBalanceCents.toString(),
                        availableBalanceCents: b.availableBalanceCents.toString(),
                        pendingPayoutCents: b.pendingPayoutCents.toString(),
                        heldEscrowCents: b.heldEscrowCents.toString(),
                        totalEarnedCents: b.totalEarnedCents.toString(),
                        totalPaidOutCents: b.totalPaidOutCents.toString(),
                        totalReversedPayoutCents: b.totalReversedPayoutCents.toString(),
                        currency: b.currency,
                    };
                }
                return res.status(200).json({
                    designatedWalletCurrency,
                    balances: serialized,
                });
            }
            const queryCurrency = typeof req.query.currency === 'string' && req.query.currency.trim() ? req.query.currency.trim().toUpperCase() : undefined;
            const balance = await ledger.getChannelBalance(channel.id, queryCurrency);
            if (!balance.integrityVerified) {
                console.error('[WalletRouter] Ledger integrity violation detected for channel:', channel.id, balance.integrityError);
                return res.status(500).json({ error: 'Wallet ledger integrity verification failed.' });
            }
            return res.status(200).json({
                designatedWalletCurrency,
                balanceCents: balance.availableBalanceCents.toString(),
                availableBalanceCents: balance.availableBalanceCents.toString(),
                pendingPayoutCents: balance.pendingPayoutCents.toString(),
                heldEscrowCents: balance.heldEscrowCents.toString(),
                totalEarnedCents: balance.totalEarnedCents.toString(),
                totalPaidOutCents: balance.totalPaidOutCents.toString(),
                totalReversedPayoutCents: balance.totalReversedPayoutCents.toString(),
                currency: balance.currency,
            });
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Wallet balance is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/ledger', authMiddleware, enforceFinanceRateLimit('ledger', financeRateMax), async (req, res) => {
        try {
            const userId = req.user.id;
            const channelIdParam = typeof req.query.channelId === 'string' && req.query.channelId.trim()
                ? req.query.channelId.trim()
                : undefined;
            if (channelIdParam && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelIdParam)) {
                return res.status(400).json({ error: 'Invalid channelId parameter.', code: 'INVALID_CHANNEL_ID' });
            }
            const channel = await dbClient.channel.findFirst({
                where: { userId, ...(channelIdParam ? { id: channelIdParam } : {}) },
                orderBy: { createdAt: 'asc' },
                select: { id: true },
            });
            if (!channel)
                return res.status(404).json({ error: 'Channel not found' });
            const page = parseInt(req.query.page, 10) || 1;
            const limit = parseInt(req.query.limit, 10) || 20;
            const queryCurrency = typeof req.query.currency === 'string' && req.query.currency.trim() ? req.query.currency.trim().toUpperCase() : undefined;
            const ledgerPage = await ledger.getChannelLedger(channel.id, { page, limit, currency: queryCurrency });
            const serializedLedger = ledgerPage.items.map((tx) => ({
                ...tx,
                amountCents: tx.amountCents.toString(),
                balanceAfterCents: tx.balanceAfterCents.toString(),
                currency: tx.currency || finance_1.LEDGER_CURRENCY,
            }));
            return res.status(200).json(toCreatorFinancialPayload(serializedLedger));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Wallet history is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/overview', authMiddleware, enforceFinanceRateLimit('overview', financeRateMax), async (req, res) => {
        const parsed = zod_1.z.object({ channelId: zod_1.z.string().uuid().optional() }).strict().safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid overview query parameters.', details: parsed.error.issues });
        }
        try {
            const overview = await statementService.getOverview({
                userId: req.user.id,
                channelId: parsed.data.channelId,
            });
            if (!overview)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(overview));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Creator financial overview is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/transactions', authMiddleware, enforceFinanceRateLimit('transactions', financeRateMax), async (req, res) => {
        const parsed = statementQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid transaction query parameters.', details: parsed.error.issues });
        }
        try {
            const statement = await statementService.getStatement({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                month: parsed.data.month,
                from: parsed.data.from,
                to: parsed.data.to,
                transactionType: parsed.data.type,
                category: parsed.data.category,
                status: parsed.data.status,
                search: parsed.data.search,
                page: parsed.data.page,
                limit: parsed.data.limit,
            });
            if (!statement)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload({
                channel: statement.channel,
                currency: statement.currency,
                currencyMetadata: statement.currencyMetadata,
                period: statement.period,
                filtersApplied: statement.filtersApplied,
                reconciled: statement.reconciled,
                discrepancies: statement.discrepancies,
                pagination: statement.pagination,
                items: statement.items,
            }));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Creator transactions are temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/transactions/export', authMiddleware, enforceFinanceRateLimit('transactions-export', exportRateMax), async (req, res) => {
        const parsed = statementExportQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid transaction export parameters.', details: parsed.error.issues });
        }
        try {
            const exported = await statementService.exportStatementCsv({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                month: parsed.data.month,
                from: parsed.data.from,
                to: parsed.data.to,
                transactionType: parsed.data.type,
                category: parsed.data.category,
                status: parsed.data.status,
                search: parsed.data.search,
                exportMode: 'transactions',
            });
            if (!exported)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('X-Export-Truncated', String(exported.truncated));
            res.setHeader('X-Export-Total-Rows', String(exported.totalRows));
            res.setHeader('X-Export-Row-Count', String(exported.rowCount));
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).send(exported.csv);
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Transaction export is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/transactions/:transactionId', authMiddleware, enforceFinanceRateLimit('tx-detail', financeRateMax), async (req, res) => {
        const parsedQuery = zod_1.z.object({ channelId: zod_1.z.string().uuid().optional() }).strict().safeParse(req.query);
        if (!parsedQuery.success) {
            return res.status(400).json({ error: 'Invalid query parameters.', details: parsedQuery.error.issues });
        }
        try {
            const detail = await statementService.getTransactionDetail({
                userId: req.user.id,
                channelId: parsedQuery.data.channelId,
                transactionId: req.params.transactionId,
            });
            if (!detail)
                return res.status(404).json({ error: 'Transaction not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(detail));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Transaction detail is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/statements', authMiddleware, enforceFinanceRateLimit('statements', financeRateMax), async (req, res) => {
        const parsed = statementQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid statement query parameters.', details: parsed.error.issues });
        }
        try {
            const statement = await statementService.getStatement({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                month: parsed.data.month,
                from: parsed.data.from,
                to: parsed.data.to,
                transactionType: parsed.data.type,
                category: parsed.data.category,
                status: parsed.data.status,
                search: parsed.data.search,
                page: parsed.data.page,
                limit: parsed.data.limit,
            });
            if (!statement)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(statement));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Financial statement is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/statements/export', authMiddleware, enforceFinanceRateLimit('statements-export', exportRateMax), async (req, res) => {
        const parsed = statementExportQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid statement export parameters.', details: parsed.error.issues });
        }
        try {
            const exportMode = parsed.data.mode ?? 'statement';
            const exported = await statementService.exportStatementCsv({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                month: parsed.data.month,
                from: parsed.data.from,
                to: parsed.data.to,
                transactionType: parsed.data.type,
                category: parsed.data.category,
                status: parsed.data.status,
                search: parsed.data.search,
                exportMode,
            });
            if (!exported)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('X-Export-Truncated', String(exported.truncated));
            res.setHeader('X-Export-Total-Rows', String(exported.totalRows));
            res.setHeader('X-Export-Row-Count', String(exported.rowCount));
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).send(exported.csv);
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Statement export is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/earnings-breakdown', authMiddleware, enforceFinanceRateLimit('earnings', financeRateMax), async (req, res) => {
        const parsed = earningsQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid earnings breakdown parameters.', details: parsed.error.issues });
        }
        try {
            const breakdown = await statementService.getEarningsBreakdown({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                month: parsed.data.month,
                from: parsed.data.from,
                to: parsed.data.to,
                page: parsed.data.page,
                limit: parsed.data.limit,
            });
            if (!breakdown)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(breakdown));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Earnings explanation is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/escrows', authMiddleware, enforceFinanceRateLimit('escrows', financeRateMax), async (req, res) => {
        const parsed = escrowQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid escrow query parameters.', details: parsed.error.issues });
        }
        try {
            const escrows = await statementService.getEscrows({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
                status: parsed.data.status,
                page: parsed.data.page,
                limit: parsed.data.limit,
            });
            if (!escrows)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(escrows));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Escrow holds are temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/escrows/:escrowHoldId', authMiddleware, enforceFinanceRateLimit('escrow-detail', financeRateMax), async (req, res) => {
        const parsedQuery = zod_1.z.object({ channelId: zod_1.z.string().uuid().optional() }).strict().safeParse(req.query);
        if (!parsedQuery.success) {
            return res.status(400).json({ error: 'Invalid query parameters.', details: parsedQuery.error.issues });
        }
        try {
            const detail = await statementService.getEscrowDetail({
                userId: req.user.id,
                channelId: parsedQuery.data.channelId,
                escrowHoldId: req.params.escrowHoldId,
            });
            if (!detail)
                return res.status(404).json({ error: 'Escrow hold not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(detail));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Escrow hold detail is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/withdrawal-readiness', authMiddleware, enforceFinanceRateLimit('readiness', financeRateMax), async (req, res) => {
        const parsed = optionalChannelCurrencySchema.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid withdrawal readiness parameters.', details: parsed.error.issues });
        }
        try {
            const readiness = await statementService.getWithdrawalReadiness({
                userId: req.user.id,
                channelId: parsed.data.channelId,
                currency: parsed.data.currency,
            }, {
                getProvidersStatus: () => orchestrator.getProvidersStatus(),
                minimumPayoutThresholdCents: options.minimumPayoutThresholdCents ?? null,
                attributionPolicyConfigured: options.attributionPolicyConfigured ?? false,
            });
            if (!readiness)
                return res.status(404).json({ error: 'Channel not found' });
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json(toCreatorFinancialPayload(readiness));
        }
        catch (error) {
            return handleWalletFinanceError(res, error, 'Withdrawal readiness is temporarily unavailable because the database is unavailable.');
        }
    });
    router.use('/request-payout', createPayoutRouter(authMiddleware, {
        orchestrator: options.orchestrator,
        prismaClient: dbClient,
    }));
    router.use(createPaymentWebhookRouter({
        orchestrator: options.orchestrator,
        prismaClient: dbClient,
    }));
    return router;
}
walletRouter.use('/', createWalletRouter());
