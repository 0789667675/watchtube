"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CreatorFinancialStatementService = exports.UnreconciledStatementExportError = void 0;
exports.resolveStatementPeriodWindow = resolveStatementPeriodWindow;
exports.classifyLedgerEntry = classifyLedgerEntry;
exports.escapeCsvCell = escapeCsvCell;
exports.creatorFacingReference = creatorFacingReference;
const node_crypto_1 = __importDefault(require("node:crypto"));
const database_1 = require("@watchtube/database");
const currencies_1 = require("./currencies");
const escrow_service_1 = require("./escrow.service");
const ledger_service_1 = require("./ledger.service");
const schemaCapabilities_1 = require("./schemaCapabilities");
class UnreconciledStatementExportError extends ledger_service_1.LedgerValidationError {
    discrepancies;
    currency;
    periodLabel;
    constructor(input) {
        super(`Authoritative ${input.currency} statement export for "${input.periodLabel}" is blocked because reconciliation discrepancies exist. Use raw transaction history export (?mode=transactions) if you need an unverified ledger dump.`, 'STATEMENT_UNRECONCILED', 409);
        this.name = 'UnreconciledStatementExportError';
        this.discrepancies = input.discrepancies;
        this.currency = input.currency;
        this.periodLabel = input.periodLabel;
    }
}
exports.UnreconciledStatementExportError = UnreconciledStatementExportError;
const MAX_STATEMENT_EXPORT_ROWS = 5000;
const DATE_YYYY_MM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function compareChronological(a, b) {
    const diff = a.createdAt.getTime() - b.createdAt.getTime();
    if (diff !== 0)
        return diff;
    return a.id.localeCompare(b.id);
}
function assertValidCalendarDate(dateStr) {
    if (!DATE_YYYY_MM_DD_RE.test(dateStr)) {
        throw new ledger_service_1.LedgerValidationError(`Invalid date "${dateStr}". Expected YYYY-MM-DD format.`, 'INVALID_DATE', 400);
    }
    const parsed = new Date(`${dateStr}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) {
        throw new ledger_service_1.LedgerValidationError(`Invalid calendar date "${dateStr}".`, 'INVALID_DATE', 400);
    }
    return parsed;
}
function resolveStatementPeriodWindow(input) {
    const month = input.month?.trim() || undefined;
    const from = input.from?.trim() || undefined;
    const to = input.to?.trim() || undefined;
    if (month && (from || to)) {
        throw new ledger_service_1.LedgerValidationError('Specify either month (YYYY-MM) or a custom from/to date range, not both.', 'INVALID_PERIOD', 400);
    }
    if (Boolean(from) !== Boolean(to)) {
        throw new ledger_service_1.LedgerValidationError('Both "from" and "to" YYYY-MM-DD dates are required for a custom statement range.', 'INVALID_PERIOD', 400);
    }
    if (month) {
        if (!DATE_YYYY_MM_RE.test(month)) {
            throw new ledger_service_1.LedgerValidationError('month must use YYYY-MM format.', 'INVALID_PERIOD', 400);
        }
        const [yearStr, monthStr] = month.split('-');
        const year = Number(yearStr);
        const mon = Number(monthStr);
        const fromDate = new Date(Date.UTC(year, mon - 1, 1, 0, 0, 0, 0));
        const toExclusiveDate = new Date(Date.UTC(year, mon, 1, 0, 0, 0, 0));
        const toInclusiveDate = new Date(toExclusiveDate.getTime() - 24 * 60 * 60 * 1000);
        return {
            mode: 'MONTH',
            label: month,
            fromDate,
            toExclusiveDate,
            fromIso: fromDate.toISOString().slice(0, 10),
            toInclusiveIso: toInclusiveDate.toISOString().slice(0, 10),
        };
    }
    if (from && to) {
        const fromDate = assertValidCalendarDate(from);
        const toInclusiveDate = assertValidCalendarDate(to);
        if (toInclusiveDate.getTime() < fromDate.getTime()) {
            throw new ledger_service_1.LedgerValidationError('"to" date must be on or after "from" date.', 'INVALID_PERIOD', 400);
        }
        const toExclusiveDate = new Date(toInclusiveDate.getTime() + 24 * 60 * 60 * 1000);
        const maxSpanMs = 3660 * 24 * 60 * 60 * 1000;
        if (toExclusiveDate.getTime() - fromDate.getTime() > maxSpanMs) {
            throw new ledger_service_1.LedgerValidationError('Statement date range cannot exceed 10 years.', 'INVALID_PERIOD', 400);
        }
        return {
            mode: 'CUSTOM_RANGE',
            label: `${from} to ${to}`,
            fromDate,
            toExclusiveDate,
            fromIso: from,
            toInclusiveIso: to,
        };
    }
    return {
        mode: 'ALL_TIME',
        label: 'All Recorded History',
        fromDate: null,
        toExclusiveDate: null,
        fromIso: null,
        toInclusiveIso: null,
    };
}
function classifyLedgerEntry(entry) {
    const ref = entry.referenceId || '';
    if (entry.transactionType === 'REVENUE_CREDIT') {
        return {
            category: 'EARNINGS_CREDITED',
            categoryLabel: 'Earnings Credited',
            source: 'Verified Advertising Revenue Attribution',
            explanation: 'Settled creator earnings credited from verified provider advertising reports.',
        };
    }
    if (entry.transactionType === 'HOLD') {
        return {
            category: 'ESCROW_HOLD',
            categoryLabel: 'Escrowed Earnings Hold',
            source: 'Copyright Escrow Lifecycle',
            explanation: 'Earnings restricted under an active copyright dispute escrow hold pending resolution.',
        };
    }
    if (entry.transactionType === 'PAYOUT') {
        if (ref.startsWith('payout:init:')) {
            return {
                category: 'PAYOUT_RESERVED',
                categoryLabel: 'Withdrawal Reserved',
                source: 'Mobile Money Payout Initiation',
                explanation: 'Available balance reserved while withdrawal request awaits provider confirmation.',
            };
        }
        if (ref.startsWith('payout:settled:') && entry.status === 'PAID') {
            return {
                category: 'PAYOUT_SETTLED',
                categoryLabel: 'Withdrawal Settled',
                source: 'Verified Payment Provider Settlement',
                explanation: 'Withdrawal confirmed paid by provider; balance was previously reserved at initiation.',
            };
        }
        if (ref.startsWith('payout:failed:') && entry.status === 'FAILED') {
            return {
                category: 'PAYOUT_FAILED',
                categoryLabel: 'Withdrawal Failed Marker',
                source: 'Payment Provider Failure Notice',
                explanation: 'Provider reported withdrawal failure; accompanied by balance restoration entry.',
            };
        }
        return {
            category: 'PAYOUT',
            categoryLabel: 'Payout Transaction',
            source: 'Creator Withdrawal Disbursement',
            explanation: entry.status === 'PAID'
                ? 'Completed payout disbursement debited from creator wallet.'
                : 'Withdrawal transaction recorded in creator wallet ledger.',
        };
    }
    // ADJUSTMENT classification
    if (ref.startsWith('escrow:release:')) {
        return {
            category: 'ESCROW_RELEASE',
            categoryLabel: 'Escrow Released',
            source: 'Copyright Escrow Resolution',
            explanation: 'Previously escrowed earnings released back into withdrawable available balance.',
        };
    }
    if (ref.startsWith('escrow:forfeit:')) {
        return {
            category: 'ESCROW_FORFEIT',
            categoryLabel: 'Escrow Forfeited',
            source: 'Copyright Escrow Resolution',
            explanation: 'Held escrow balance forfeited following claim resolution; funds remain excluded from available balance.',
        };
    }
    if (ref.startsWith('payout:reversal:')) {
        return {
            category: 'PAYOUT_REVERSAL',
            categoryLabel: 'Withdrawal Reversed / Restored',
            source: 'Failed or Reversed Payout Restoration',
            explanation: 'Reserved withdrawal funds restored to available balance after failed or reversed transfer.',
        };
    }
    if (ref.startsWith('clawback:')) {
        return {
            category: 'CLAWBACK',
            categoryLabel: 'Invalid-Traffic / Settlement Clawback',
            source: 'Post-Settlement Provider Deduction',
            explanation: 'Verified post-settlement adjustment or invalid-traffic clawback debited from creator wallet.',
        };
    }
    if (ref.startsWith('reversal:') || ref.startsWith('refund:')) {
        return {
            category: 'REVERSAL',
            categoryLabel: 'Revenue Reversal',
            source: 'Verified Provider Reversal',
            explanation: 'Reversal adjustment recorded against a prior financial entry.',
        };
    }
    return {
        category: 'REVENUE_ADJUSTMENT',
        categoryLabel: 'Revenue Adjustment',
        source: 'Authoritative Ledger Adjustment',
        explanation: entry.amountCents >= 0n
            ? 'Positive ledger adjustment credited to available balance.'
            : 'Negative ledger adjustment debited from available balance.',
    };
}
/**
 * Neutralizes spreadsheet CSV formula injection on text fields (RFC 4180 + OWASP CSV safety).
 */
function escapeCsvCell(value, isText = true) {
    if (value === null || value === undefined)
        return '';
    let str = String(value);
    if (isText && /^[\s\u00A0]*[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}
function creatorFacingReference(referenceId) {
    if (referenceId.startsWith('adrev:'))
        return 'Verified earnings';
    if (referenceId.startsWith('clawback:'))
        return 'Earnings adjustment';
    if (referenceId.startsWith('escrow:hold:'))
        return 'Escrow hold';
    if (referenceId.startsWith('escrow:release:'))
        return 'Escrow release';
    if (referenceId.startsWith('escrow:forfeit:'))
        return 'Escrow resolution';
    if (referenceId.startsWith('payout:'))
        return 'Withdrawal';
    return referenceId;
}
function getDefaultProvidersStatus() {
    const mtnConfigured = Boolean(process.env.MTN_MOMO_PRIMARY_KEY?.trim());
    const airtelConfigured = Boolean(process.env.AIRTEL_MONEY_CLIENT_SECRET?.trim());
    return [
        {
            provider: 'MTN_MOMO',
            displayName: 'MTN Mobile Money',
            configured: mtnConfigured,
            mode: mtnConfigured ? 'LIVE_OR_SANDBOX_ENV' : 'UNCONFIGURED',
            readinessStatus: mtnConfigured ? 'IMPLEMENTED_UNVERIFIED' : 'BLOCKED',
            blockers: mtnConfigured
                ? []
                : [
                    'Verified MTN Mobile Money API transport and credentials are not configured.',
                    'Official MTN Mobile Money callback signature verification spec and merchant approval are required.',
                ],
            capabilities: {
                collections: mtnConfigured,
                disbursements: mtnConfigured,
                statusLookup: mtnConfigured,
                webhooks: Boolean(process.env.MTN_MOMO_WEBHOOK_SECRET?.trim()),
                refunds: false,
                reversals: false,
            },
        },
        {
            provider: 'AIRTEL_MONEY',
            displayName: 'Airtel Money',
            configured: airtelConfigured,
            mode: airtelConfigured ? 'LIVE_OR_SANDBOX_ENV' : 'UNCONFIGURED',
            readinessStatus: airtelConfigured ? 'IMPLEMENTED_UNVERIFIED' : 'BLOCKED',
            blockers: airtelConfigured
                ? []
                : [
                    'Verified Airtel Money API transport and credentials are not configured.',
                    'Official Airtel Money callback signature verification spec and merchant approval are required.',
                ],
            capabilities: {
                collections: airtelConfigured,
                disbursements: airtelConfigured,
                statusLookup: airtelConfigured,
                webhooks: Boolean(process.env.AIRTEL_MONEY_WEBHOOK_SECRET?.trim()),
                refunds: false,
                reversals: false,
            },
        },
    ];
}
function toSafeMetadata(currency) {
    const meta = (0, currencies_1.getCurrencyMetadata)(currency);
    return {
        code: meta.code,
        name: meta.name,
        decimals: meta.decimals,
        minorUnitName: meta.minorUnitName,
        symbol: meta.symbol,
        isZeroDecimal: meta.isZeroDecimal,
    };
}
function buildSchemaLimitationsSummary(caps) {
    const limitations = [];
    if (!caps.hasWalletCurrency) {
        limitations.push('Database multi-currency migration is pending; legacy WalletTransaction rows without a currency column default to RWF.');
    }
    if (!caps.hasChannelWalletPreferenceTable) {
        limitations.push('ChannelWalletPreference table is not present yet; USD is used as the platform default designated wallet currency.');
    }
    if (!caps.hasEscrowCurrency) {
        limitations.push('EscrowHold currency column is pending migration; escrow rows without currency default to RWF.');
    }
    if (!caps.hasEscrowHoldEventTable) {
        limitations.push('EscrowHoldEvent audit log table is pending migration; detailed step-by-step escrow event timelines are unavailable.');
    }
    if (!caps.hasAttributionCurrency) {
        limitations.push('AdRevenueAttributionLine multi-currency columns are pending migration; legacy attribution rows default to RWF.');
    }
    if (!caps.hasReconciliationRevision) {
        limitations.push('RevenueReconciliation revision tracking columns are pending migration.');
    }
    if (!caps.hasProviderSettlementTable) {
        limitations.push('ProviderSettlement persistence table is pending migration.');
    }
    return {
        capabilities: {
            walletCurrencyColumn: caps.hasWalletCurrency,
            channelWalletPreferenceTable: caps.hasChannelWalletPreferenceTable,
            reconciliationRevisionColumns: caps.hasReconciliationRevision,
            attributionCurrencyColumn: caps.hasAttributionCurrency,
            escrowCurrencyColumn: caps.hasEscrowCurrency,
            escrowHoldEventTable: caps.hasEscrowHoldEventTable,
            providerSettlementTable: caps.hasProviderSettlementTable,
        },
        multiCurrencySchemaReady: caps.hasWalletCurrency && caps.hasProviderSettlementTable,
        limitations,
    };
}
function summarizeEscrowAndPayoutState(entries) {
    const heldByClaim = new Map();
    let legacyHeldCents = 0n;
    const payoutReserved = new Map();
    const payoutSettled = new Set();
    const payoutReversedOrFailed = new Set();
    for (const e of entries) {
        const ref = e.referenceId || '';
        if (e.transactionType === 'HOLD') {
            const absAmt = e.amountCents < 0n ? -e.amountCents : e.amountCents;
            if (ref.startsWith('escrow:hold:')) {
                heldByClaim.set(ref.slice('escrow:hold:'.length), absAmt);
            }
            else {
                legacyHeldCents += absAmt;
            }
        }
        else if (e.transactionType === 'ADJUSTMENT') {
            if (ref.startsWith('escrow:release:')) {
                const claimId = ref.slice('escrow:release:'.length);
                if (heldByClaim.has(claimId)) {
                    heldByClaim.delete(claimId);
                }
                else {
                    const absAmt = e.amountCents < 0n ? -e.amountCents : e.amountCents;
                    legacyHeldCents = legacyHeldCents >= absAmt ? legacyHeldCents - absAmt : 0n;
                }
            }
            else if (ref.startsWith('escrow:forfeit:')) {
                heldByClaim.delete(ref.slice('escrow:forfeit:'.length));
            }
            else if (ref.startsWith('payout:reversal:')) {
                payoutReversedOrFailed.add(ref.slice('payout:reversal:'.length));
            }
        }
        else if (e.transactionType === 'PAYOUT') {
            if (ref.startsWith('payout:init:')) {
                const payoutId = ref.slice('payout:init:'.length);
                payoutReserved.set(payoutId, e.amountCents < 0n ? -e.amountCents : e.amountCents);
            }
            else if (ref.startsWith('payout:settled:') && e.status === 'PAID') {
                payoutSettled.add(ref.slice('payout:settled:'.length));
            }
            else if (ref.startsWith('payout:failed:') && e.status === 'FAILED') {
                payoutReversedOrFailed.add(ref.slice('payout:failed:'.length));
            }
            else if (e.status === 'PENDING' && e.amountCents < 0n) {
                payoutReserved.set(ref, -e.amountCents);
            }
            else if (e.status === 'PAID' && e.amountCents < 0n) {
                payoutReserved.set(ref, -e.amountCents);
                payoutSettled.add(ref);
            }
        }
    }
    let restrictedEscrowCents = legacyHeldCents;
    for (const amt of heldByClaim.values())
        restrictedEscrowCents += amt;
    let pendingPayoutReservedCents = 0n;
    for (const [payoutId, amt] of payoutReserved.entries()) {
        if (!payoutSettled.has(payoutId) && !payoutReversedOrFailed.has(payoutId)) {
            pendingPayoutReservedCents += amt;
        }
    }
    return {
        restrictedEscrowCents,
        pendingPayoutReservedCents,
    };
}
class CreatorFinancialStatementService {
    prismaClient;
    constructor(prismaClient = database_1.db) {
        this.prismaClient = prismaClient;
    }
    async resolveOwnedChannel(userId, channelId) {
        if (channelId !== undefined && !UUID_REGEX.test(channelId)) {
            throw new ledger_service_1.LedgerValidationError('Invalid channelId parameter.', 'INVALID_CHANNEL_ID', 400);
        }
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const channel = await this.prismaClient.channel.findFirst({
            where: {
                userId,
                ...(channelId ? { id: channelId } : {}),
            },
            orderBy: { createdAt: 'asc' },
            select: {
                id: true,
                name: true,
                handle: true,
                isMonetized: true,
                userId: true,
                ...(caps.hasChannelWalletPreferenceTable
                    ? { walletPreference: { select: { earningsCurrency: true } } }
                    : {}),
            },
        });
        if (!channel)
            return null;
        const rawPref = channel?.walletPreference?.earningsCurrency;
        return {
            id: channel.id,
            name: channel.name,
            handle: channel.handle,
            isMonetized: Boolean(channel.isMonetized),
            userId: channel.userId,
            earningsCurrency: rawPref ? (0, currencies_1.normalizeAndValidateCurrency)(rawPref) : null,
            hasExplicitPreference: Boolean(caps.hasChannelWalletPreferenceTable && rawPref),
        };
    }
    async loadChannelWalletEntries(channelId) {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const rows = await this.prismaClient.walletTransaction.findMany({
            where: { channelId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            ...(caps.hasWalletCurrency ? {} : { select: schemaCapabilities_1.LEGACY_WALLET_TX_SELECT }),
        });
        return (rows || []).map((row) => ({
            id: row.id,
            channelId: row.channelId,
            transactionType: row.transactionType,
            amountCents: BigInt(row.amountCents ?? 0),
            balanceAfterCents: BigInt(row.balanceAfterCents ?? 0),
            referenceId: row.referenceId,
            createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
            status: row.status,
            currency: caps.hasWalletCurrency
                ? (0, currencies_1.normalizeAndValidateCurrency)(row.currency || currencies_1.DEFAULT_LEGACY_CURRENCY)
                : currencies_1.DEFAULT_LEGACY_CURRENCY,
        }));
    }
    async loadChannelAttributionLines(channelId, currency, periodMonthFilter) {
        if (!this.prismaClient?.adRevenueAttributionLine?.findMany) {
            return [];
        }
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const where = { channelId };
        if (periodMonthFilter) {
            where.periodMonth = periodMonthFilter;
        }
        if (currency && caps.hasAttributionCurrency) {
            where.currency = currency;
        }
        const select = caps.hasAttributionCurrency
            ? {
                id: true,
                reconciliationId: true,
                providerSettlementId: caps.hasAttributionSettlementLink,
                provider: true,
                periodMonth: true,
                externalReportId: true,
                videoId: true,
                channelId: true,
                isShort: true,
                reportedGrossRevenueCents: true,
                providerFeeCents: true,
                invalidTrafficDeductionCents: true,
                verifiedNetRevenueCents: true,
                currency: true,
                originalCurrency: true,
                originalGrossRevenue: true,
                originalNetRevenue: true,
                appliedCreatorShareBps: true,
                appliedShortsRateBps: true,
                standardCreatorShareCents: true,
                creatorAttributableCents: true,
                platformAttributableCents: true,
                escrowWithheldCents: true,
                ledgerReferenceId: true,
                status: true,
                rejectionReason: true,
                createdAt: true,
                video: { select: { id: true, title: true } },
            }
            : {
                ...schemaCapabilities_1.LEGACY_ATTRIBUTION_LINE_SELECT,
                video: { select: { id: true, title: true } },
            };
        const rows = await this.prismaClient.adRevenueAttributionLine.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select,
        });
        const filtered = (rows || [])
            .map((line) => ({
            ...line,
            currency: caps.hasAttributionCurrency
                ? (0, currencies_1.normalizeAndValidateCurrency)(line.currency || currencies_1.DEFAULT_LEGACY_CURRENCY)
                : currencies_1.DEFAULT_LEGACY_CURRENCY,
        }))
            .filter((line) => {
            if (!currency)
                return true;
            return line.currency === currency;
        });
        return filtered;
    }
    async loadChannelPaymentTransactions(channelId, currency, limit = 100) {
        if (!this.prismaClient?.paymentTransaction?.findMany) {
            return [];
        }
        const rows = await this.prismaClient.paymentTransaction.findMany({
            where: {
                channelId,
                ...(currency ? { currency } : {}),
            },
            orderBy: { createdAt: 'desc' },
            ...(limit !== null ? { take: limit } : {}),
            select: {
                transactionId: true,
                kind: true,
                provider: true,
                channelId: true,
                amountCents: true,
                currency: true,
                maskedPhone: true,
                providerReference: true,
                providerTransactionId: true,
                status: true,
                reconciliationRequired: true,
                failureReason: true,
                parentTransactionId: true,
                createdAt: true,
                updatedAt: true,
                finalizedAt: true,
            },
        });
        return rows || [];
    }
    async loadReconciliationStates(reconciliationIds, caps) {
        const byId = new Map();
        const supersededById = new Map();
        if (reconciliationIds.length === 0
            || typeof this.prismaClient?.revenueReconciliation?.findMany !== 'function') {
            return { byId, supersededById };
        }
        const baseSelect = {
            id: true,
            monthYear: true,
            status: true,
            finalizedAt: true,
            ...(caps.hasReconciliationRevision
                ? { revisionNumber: true, supersedesReconciliationId: true }
                : {}),
        };
        const rows = await this.prismaClient.revenueReconciliation.findMany({
            where: { id: { in: reconciliationIds } },
            select: baseSelect,
        });
        for (const r of rows || []) {
            byId.set(r.id, r);
        }
        if (caps.hasReconciliationRevision) {
            const childRows = await this.prismaClient.revenueReconciliation.findMany({
                where: { supersedesReconciliationId: { in: reconciliationIds } },
                select: { id: true, supersedesReconciliationId: true, status: true },
            });
            for (const ch of childRows || []) {
                const parentId = ch.supersedesReconciliationId;
                if (!parentId)
                    continue;
                const list = supersededById.get(parentId) ?? [];
                list.push(ch.id);
                supersededById.set(parentId, list);
            }
        }
        return { byId, supersededById };
    }
    resolveTargetCurrency(requestedCurrency, channel, entries) {
        if (requestedCurrency) {
            return (0, currencies_1.normalizeAndValidateCurrency)(requestedCurrency);
        }
        const entryCurrencies = new Set(entries.map((e) => (0, currencies_1.normalizeAndValidateCurrency)(e.currency || currencies_1.DEFAULT_LEGACY_CURRENCY)));
        if (channel.hasExplicitPreference && channel.earningsCurrency) {
            return channel.earningsCurrency;
        }
        if (entryCurrencies.size === 1) {
            return Array.from(entryCurrencies)[0];
        }
        if (entryCurrencies.has(currencies_1.DEFAULT_CREATOR_CURRENCY)) {
            return currencies_1.DEFAULT_CREATOR_CURRENCY;
        }
        return channel.earningsCurrency || currencies_1.DEFAULT_CREATOR_CURRENCY;
    }
    async getOverview(input) {
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const schemaSummary = buildSchemaLimitationsSummary(caps);
        const entries = await this.loadChannelWalletEntries(channel.id);
        const escrowService = new escrow_service_1.EscrowLifecycleService(this.prismaClient);
        const escrows = await escrowService.listHoldsWithHistory({ channelId: channel.id, limit: null });
        const paymentTxs = await this.loadChannelPaymentTransactions(channel.id, undefined, null);
        const attributionLines = await this.loadChannelAttributionLines(channel.id);
        const designatedWalletCurrency = channel.earningsCurrency || currencies_1.DEFAULT_CREATOR_CURRENCY;
        const allBalances = (0, ledger_service_1.deriveAllChannelBalancesFromEntries)(channel.id, entries);
        // Ensure designated currency & any currency appearing in escrow or payments exist in isolated map
        const extraCurrencies = new Set([designatedWalletCurrency]);
        for (const esc of escrows)
            extraCurrencies.add(esc.currency);
        for (const pt of paymentTxs) {
            extraCurrencies.add((0, currencies_1.normalizeAndValidateCurrency)(pt.currency || currencies_1.DEFAULT_LEGACY_CURRENCY));
        }
        for (const curr of extraCurrencies) {
            if (!allBalances[curr]) {
                allBalances[curr] = (0, ledger_service_1.deriveChannelBalanceFromEntries)(channel.id, entries, curr);
            }
        }
        const balancesByCurrency = {};
        const activitySummaryByCurrency = {};
        for (const [curr, b] of Object.entries(allBalances)) {
            const currEntries = entries.filter((e) => (0, currencies_1.normalizeAndValidateCurrency)(e.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === curr);
            const currHoldRefs = new Set(currEntries
                .filter((e) => e.transactionType === 'HOLD' && e.referenceId.startsWith('escrow:hold:'))
                .map((e) => e.referenceId.slice('escrow:hold:'.length)));
            const currActiveEscrows = escrows.filter((esc) => esc.currency === curr && esc.status === 'HELD');
            const escrowTableActiveCents = currActiveEscrows.reduce((sum, esc) => sum + esc.heldAmountCents, 0n);
            const ledgerBackedActiveEscrowTableCents = currActiveEscrows
                .filter((esc) => currHoldRefs.has(esc.claimId))
                .reduce((sum, esc) => sum + esc.heldAmountCents, 0n);
            const effectiveEscrowHeld = b.heldEscrowCents > 0n ? b.heldEscrowCents : escrowTableActiveCents;
            const escrowSyncMismatch = (b.heldEscrowCents > 0n && escrowTableActiveCents > 0n && b.heldEscrowCents !== ledgerBackedActiveEscrowTableCents)
                || (ledgerBackedActiveEscrowTableCents > 0n && b.heldEscrowCents !== ledgerBackedActiveEscrowTableCents);
            const currAttributions = attributionLines.filter((line) => (0, currencies_1.normalizeAndValidateCurrency)(line.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === curr);
            const allocatedCreditedFromAttrCents = currAttributions
                .filter((line) => line.status === 'VERIFIED_CREDITED')
                .reduce((sum, line) => sum + BigInt(line.creatorAttributableCents ?? 0), 0n);
            const allocatedEscrowFromAttrCents = currAttributions
                .filter((line) => line.status === 'VERIFIED_ESCROW_HELD')
                .reduce((sum, line) => sum + BigInt(line.escrowWithheldCents ?? 0), 0n);
            const verifiedProviderNetCents = currAttributions
                .filter((line) => line.status === 'VERIFIED_CREDITED' || line.status === 'VERIFIED_ESCROW_HELD')
                .reduce((sum, line) => sum + BigInt(line.verifiedNetRevenueCents ?? 0), 0n);
            const ledgerPositionCents = b.availableBalanceCents + b.heldEscrowCents + b.pendingPayoutCents;
            let creditsCount = 0;
            let payoutsCount = 0;
            let holdsCount = 0;
            let adjustmentsCount = 0;
            for (const e of currEntries) {
                if (e.transactionType === 'REVENUE_CREDIT')
                    creditsCount += 1;
                else if (e.transactionType === 'PAYOUT')
                    payoutsCount += 1;
                else if (e.transactionType === 'HOLD')
                    holdsCount += 1;
                else
                    adjustmentsCount += 1;
            }
            balancesByCurrency[curr] = {
                currency: curr,
                currencyMetadata: toSafeMetadata(curr),
                currentBalanceCents: b.availableBalanceCents.toString(),
                availableBalanceCents: b.availableBalanceCents.toString(),
                restrictedEscrowCents: effectiveEscrowHeld.toString(),
                pendingPayoutReservedCents: b.pendingPayoutCents.toString(),
                ledgerPositionCents: ledgerPositionCents.toString(),
                ledgerEscrowHeldCents: b.heldEscrowCents.toString(),
                tableEscrowActiveCents: escrowTableActiveCents.toString(),
                escrowSyncMismatch,
                pendingEarningsCents: null,
                pendingEarningsSupported: false,
                pendingEarningsStatus: 'UNAVAILABLE',
                pendingEarningsNote: 'Pending unverified earnings are unavailable. Estimated ad telemetry metrics are never treated as pending wallet earnings; only verified settled revenue enters your wallet ledger.',
                pendingPayoutCents: b.pendingPayoutCents.toString(),
                heldEscrowCents: effectiveEscrowHeld.toString(),
                withdrawnTotalCents: b.totalPaidOutCents.toString(),
                totalEarnedCents: b.totalEarnedCents.toString(),
                totalPaidOutCents: b.totalPaidOutCents.toString(),
                totalReversedPayoutCents: b.totalReversedPayoutCents.toString(),
                transactionCount: b.transactionCount,
                integrityVerified: b.integrityVerified && !escrowSyncMismatch,
                ...(b.integrityError ? { integrityError: b.integrityError } : {}),
                financialStages: {
                    estimatedRevenue: {
                        status: 'NOT_APPLICABLE_TO_WALLET',
                        supported: false,
                        amountCents: null,
                        label: 'Estimated Ad Telemetry (Not Wallet Money)',
                    },
                    providerReportedRevenue: {
                        status: currAttributions.length > 0 ? 'RECORDED_IN_ATTRIBUTION_SNAPSHOTS' : 'UNAVAILABLE',
                        supported: currAttributions.length > 0,
                        amountCents: currAttributions.length > 0 ? verifiedProviderNetCents.toString() : null,
                        label: 'Verified Provider Net Revenue',
                    },
                    confirmedSettlement: {
                        status: caps.hasProviderSettlementTable ? (currAttributions.length > 0 ? 'LINKED_VIA_ATTRIBUTION' : 'NONE_RECORDED') : 'MIGRATION_PENDING',
                        supported: caps.hasProviderSettlementTable,
                        amountCents: null,
                        label: 'Platform Treasury Settlement Basis',
                    },
                    allocatedCreatorRevenue: {
                        status: currAttributions.length > 0 ? 'RECORDED' : 'NONE_RECORDED',
                        supported: true,
                        amountCents: (allocatedCreditedFromAttrCents + allocatedEscrowFromAttrCents).toString(),
                        creditedAllocationCents: allocatedCreditedFromAttrCents.toString(),
                        escrowAllocationCents: allocatedEscrowFromAttrCents.toString(),
                        label: 'Allocated Creator Revenue',
                    },
                    pendingFinancialProcessing: {
                        status: 'UNAVAILABLE',
                        supported: false,
                        amountCents: null,
                        label: 'Pending Financial Processing',
                    },
                    creditedLedgerEarnings: {
                        status: 'AUTHORITATIVE',
                        supported: true,
                        amountCents: b.totalEarnedCents.toString(),
                        label: 'Credited Ledger Earnings',
                    },
                    escrowRestrictedFunds: {
                        status: escrowSyncMismatch
                            ? 'SYNC_MISMATCH'
                            : effectiveEscrowHeld > 0n
                                ? 'ACTIVE_HOLD'
                                : 'NONE',
                        supported: true,
                        amountCents: effectiveEscrowHeld.toString(),
                        ledgerHeldCents: b.heldEscrowCents.toString(),
                        tableHeldCents: escrowTableActiveCents.toString(),
                        label: 'Escrow-Restricted Funds',
                    },
                    pendingPayoutReserved: {
                        status: b.pendingPayoutCents > 0n ? 'PENDING_CONFIRMATION' : 'NONE',
                        supported: true,
                        amountCents: b.pendingPayoutCents.toString(),
                        label: 'Pending Payout Reservations',
                    },
                    withdrawableAvailableBalance: {
                        status: b.integrityVerified && !escrowSyncMismatch ? 'AUTHORITATIVE' : 'UNVERIFIED_DISCREPANCY',
                        supported: true,
                        amountCents: b.availableBalanceCents.toString(),
                        label: 'Available Withdrawable Balance',
                    },
                },
            };
            activitySummaryByCurrency[curr] = {
                currency: curr,
                transactionCount: currEntries.length,
                creditsCount,
                payoutsCount,
                holdsCount,
                adjustmentsCount,
                activeEscrowHoldCount: currActiveEscrows.length,
                lastActivityAt: currEntries.length > 0
                    ? currEntries[currEntries.length - 1].createdAt.toISOString()
                    : null,
            };
        }
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
                isMonetized: channel.isMonetized,
            },
            designatedWalletCurrency,
            hasExplicitCurrencyPreference: channel.hasExplicitPreference,
            defaultCreatorCurrency: currencies_1.DEFAULT_CREATOR_CURRENCY,
            legacyCurrency: currencies_1.DEFAULT_LEGACY_CURRENCY,
            availableCurrencies: Object.keys(balancesByCurrency),
            noCrossCurrencyAggregation: true,
            currencyPolicyNotice: 'Each currency maintains an isolated balance and statement ledger. USD is the default wallet currency; existing RWF balances remain in RWF, and automatic USD-to-RWF wallet conversion is disabled.',
            migrationStatus: {
                multiCurrencySchema: caps.hasWalletCurrency && caps.hasProviderSettlementTable,
                channelWalletPreference: caps.hasChannelWalletPreferenceTable,
                reconciliationEventLog: caps.hasRevenueReconciliationEventTable,
                escrowEventLog: caps.hasEscrowHoldEventTable,
            },
            schemaCapabilities: schemaSummary.capabilities,
            schemaLimitations: schemaSummary.limitations,
            balancesByCurrency,
            activitySummaryByCurrency,
        };
    }
    async computeStatementCore(query) {
        const channel = await this.resolveOwnedChannel(query.userId, query.channelId);
        if (!channel)
            return null;
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const schemaSummary = buildSchemaLimitationsSummary(caps);
        const period = resolveStatementPeriodWindow({
            month: query.month,
            from: query.from,
            to: query.to,
        });
        const entries = await this.loadChannelWalletEntries(channel.id);
        const targetCurrency = this.resolveTargetCurrency(query.currency, channel, entries);
        const allCurrencyEntries = entries
            .filter((e) => (0, currencies_1.normalizeAndValidateCurrency)(e.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === targetCurrency)
            .sort(compareChronological);
        const discrepancies = [];
        let runningBalance = 0n;
        let prePeriodChainValid = true;
        let periodChainValid = true;
        let lastPrePeriodBalance = 0n;
        let hasPrePeriodEntries = false;
        const enrichedAllInCurrency = [];
        for (let idx = 0; idx < allCurrencyEntries.length; idx += 1) {
            const entry = allCurrencyEntries[idx];
            const balanceBefore = idx === 0 && entry.balanceAfterCents !== entry.amountCents
                ? entry.balanceAfterCents - entry.amountCents
                : runningBalance;
            runningBalance += entry.amountCents;
            const chainMatch = entry.balanceAfterCents === runningBalance;
            const tMs = entry.createdAt.getTime();
            const inPeriod = (!period.fromDate || tMs >= period.fromDate.getTime())
                && (!period.toExclusiveDate || tMs < period.toExclusiveDate.getTime());
            const isBeforePeriod = Boolean(period.fromDate && tMs < period.fromDate.getTime());
            if (!chainMatch) {
                if (idx === 0) {
                    discrepancies.push({
                        code: 'MISSING_HISTORICAL_RECORDS',
                        severity: 'CRITICAL',
                        message: `Initial ledger entry ${entry.referenceId} records balanceAfterCents=${entry.balanceAfterCents.toString()} ${targetCurrency}, expected ${runningBalance.toString()} ${targetCurrency}; historical opening records may be missing.`,
                        referenceId: entry.referenceId,
                        expectedCents: runningBalance.toString(),
                        actualCents: entry.balanceAfterCents.toString(),
                    });
                }
                else {
                    discrepancies.push({
                        code: 'LEDGER_BALANCE_CHAIN_VIOLATION',
                        severity: 'CRITICAL',
                        message: `Running balance chain mismatch at ${entry.referenceId}: expected ${runningBalance.toString()} ${targetCurrency}, recorded ${entry.balanceAfterCents.toString()} ${targetCurrency}.`,
                        referenceId: entry.referenceId,
                        expectedCents: runningBalance.toString(),
                        actualCents: entry.balanceAfterCents.toString(),
                    });
                }
                if (isBeforePeriod)
                    prePeriodChainValid = false;
                if (inPeriod)
                    periodChainValid = false;
            }
            if (isBeforePeriod) {
                hasPrePeriodEntries = true;
                lastPrePeriodBalance = entry.balanceAfterCents;
            }
            const meta = classifyLedgerEntry(entry);
            enrichedAllInCurrency.push({
                raw: entry,
                classified: {
                    id: entry.id,
                    transactionType: entry.transactionType,
                    category: meta.category,
                    categoryLabel: meta.categoryLabel,
                    amountCents: entry.amountCents.toString(),
                    balanceAfterCents: entry.balanceAfterCents.toString(),
                    balanceBeforeCents: balanceBefore.toString(),
                    currency: targetCurrency,
                    status: entry.status,
                    referenceId: entry.referenceId,
                    source: meta.source,
                    explanation: meta.explanation,
                    createdAt: entry.createdAt.toISOString(),
                },
                runningExpected: runningBalance,
                chainMatch,
                inPeriod,
                isBeforePeriod,
            });
        }
        const prePeriodEntries = enrichedAllInCurrency.filter((x) => x.isBeforePeriod).map((x) => x.raw);
        const throughPeriodEntries = enrichedAllInCurrency
            .filter((x) => x.isBeforePeriod || x.inPeriod)
            .map((x) => x.raw);
        const periodItemsAll = enrichedAllInCurrency.filter((x) => x.inPeriod);
        const openingPoolState = summarizeEscrowAndPayoutState(prePeriodEntries);
        const closingPoolState = summarizeEscrowAndPayoutState(throughPeriodEntries);
        const holdAmountByClaim = new Map();
        const holdEntriesByClaim = new Map();
        const releaseEntriesByClaim = new Map();
        const forfeitEntriesByClaim = new Map();
        const payoutInitEntries = new Map();
        const payoutSettledEntries = new Map();
        const payoutReversalEntries = new Map();
        for (const item of enrichedAllInCurrency) {
            const ref = item.raw.referenceId || '';
            if (item.raw.transactionType === 'HOLD' && ref.startsWith('escrow:hold:')) {
                const claimId = ref.slice('escrow:hold:'.length);
                const absAmt = item.raw.amountCents < 0n ? -item.raw.amountCents : item.raw.amountCents;
                holdAmountByClaim.set(claimId, absAmt);
                const list = holdEntriesByClaim.get(claimId) ?? [];
                list.push(item.raw);
                holdEntriesByClaim.set(claimId, list);
            }
            else if (item.raw.transactionType === 'ADJUSTMENT' && ref.startsWith('escrow:release:')) {
                const claimId = ref.slice('escrow:release:'.length);
                const list = releaseEntriesByClaim.get(claimId) ?? [];
                list.push(item.raw);
                releaseEntriesByClaim.set(claimId, list);
            }
            else if (item.raw.transactionType === 'ADJUSTMENT' && ref.startsWith('escrow:forfeit:')) {
                const claimId = ref.slice('escrow:forfeit:'.length);
                const list = forfeitEntriesByClaim.get(claimId) ?? [];
                list.push(item.raw);
                forfeitEntriesByClaim.set(claimId, list);
            }
            else if (item.raw.transactionType === 'PAYOUT' && ref.startsWith('payout:init:')) {
                payoutInitEntries.set(ref.slice('payout:init:'.length), item.raw);
            }
            else if (item.raw.transactionType === 'PAYOUT' && ref.startsWith('payout:settled:')) {
                payoutSettledEntries.set(ref.slice('payout:settled:'.length), item.raw);
            }
            else if (item.raw.transactionType === 'ADJUSTMENT' && ref.startsWith('payout:reversal:')) {
                payoutReversalEntries.set(ref.slice('payout:reversal:'.length), item.raw);
            }
        }
        const openingBalanceDeterminable = prePeriodChainValid
            && !(period.mode === 'ALL_TIME'
                && periodItemsAll.length > 0
                && !periodItemsAll[0].chainMatch)
            && !(!hasPrePeriodEntries
                && periodItemsAll.length > 0
                && periodItemsAll[0].raw.id === allCurrencyEntries[0]?.id
                && !periodItemsAll[0].chainMatch);
        const openingBalanceCents = hasPrePeriodEntries ? lastPrePeriodBalance : 0n;
        let creditsCents = 0n;
        let payoutDebitsCents = 0n;
        let payoutReversalsCents = 0n;
        let escrowHeldCents = 0n;
        let escrowReleasedCents = 0n;
        let escrowForfeitedCents = 0n;
        let reversalsAndClawbacksCents = 0n;
        let otherAdjustmentsCents = 0n;
        let totalPositiveCents = 0n;
        let totalNegativeAbsCents = 0n;
        let netPeriodChangeCents = 0n;
        for (const item of periodItemsAll) {
            const amt = item.raw.amountCents;
            const cat = item.classified.category;
            netPeriodChangeCents += amt;
            if (amt >= 0n)
                totalPositiveCents += amt;
            else
                totalNegativeAbsCents += -amt;
            if (cat === 'EARNINGS_CREDITED') {
                creditsCents += amt;
            }
            else if (cat === 'PAYOUT_RESERVED' || cat === 'PAYOUT') {
                payoutDebitsCents += amt < 0n ? -amt : amt;
            }
            else if (cat === 'PAYOUT_REVERSAL') {
                payoutReversalsCents += amt;
            }
            else if (cat === 'ESCROW_HOLD') {
                escrowHeldCents += amt < 0n ? -amt : amt;
            }
            else if (cat === 'ESCROW_RELEASE') {
                escrowReleasedCents += amt;
            }
            else if (cat === 'ESCROW_FORFEIT') {
                const claimId = item.raw.referenceId.slice('escrow:forfeit:'.length);
                escrowForfeitedCents += holdAmountByClaim.get(claimId) ?? 0n;
            }
            else if (cat === 'CLAWBACK' || cat === 'REVERSAL') {
                reversalsAndClawbacksCents += amt;
            }
            else if (cat === 'REVENUE_ADJUSTMENT') {
                otherAdjustmentsCents += amt;
            }
        }
        const closingBalanceCents = openingBalanceCents + netPeriodChangeCents;
        let closingBalanceDeterminable = openingBalanceDeterminable && periodChainValid;
        if (periodItemsAll.length > 0) {
            const lastRecorded = periodItemsAll[periodItemsAll.length - 1].raw.balanceAfterCents;
            if (lastRecorded !== closingBalanceCents) {
                closingBalanceDeterminable = false;
                discrepancies.push({
                    code: 'CLOSING_BALANCE_CHAIN_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Period closing balance (${closingBalanceCents.toString()} ${targetCurrency}) does not match last ledger entry balanceAfterCents (${lastRecorded.toString()} ${targetCurrency}).`,
                    referenceId: periodItemsAll[periodItemsAll.length - 1].raw.referenceId,
                    expectedCents: closingBalanceCents.toString(),
                    actualCents: lastRecorded.toString(),
                });
            }
        }
        const ledgerByRef = new Map(allCurrencyEntries.map((e) => [e.referenceId, e]));
        const globalLedgerByRef = new Map(entries.map((e) => [e.referenceId, e]));
        // 1. Attribution <-> Ledger + Reconciliation revision cross-check (all currencies inspected for ref collisions)
        const allAttributionLines = await this.loadChannelAttributionLines(channel.id);
        const recIdsForPeriod = new Set();
        const periodAttributionLines = [];
        for (const line of allAttributionLines) {
            const lineCurr = (0, currencies_1.normalizeAndValidateCurrency)(line.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
            const lineTime = line.createdAt instanceof Date ? line.createdAt.getTime() : new Date(line.createdAt).getTime();
            const lineInPeriod = (!period.fromDate || lineTime >= period.fromDate.getTime())
                && (!period.toExclusiveDate || lineTime < period.toExclusiveDate.getTime());
            if (lineCurr !== targetCurrency) {
                if (line.ledgerReferenceId && ledgerByRef.has(line.ledgerReferenceId)) {
                    discrepancies.push({
                        code: 'ATTRIBUTION_LEDGER_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Attribution ${line.externalReportId} is recorded in ${lineCurr}, but ledger entry ${line.ledgerReferenceId} exists in ${targetCurrency}.`,
                        referenceId: line.ledgerReferenceId,
                    });
                }
                continue;
            }
            if (!lineInPeriod)
                continue;
            periodAttributionLines.push(line);
            if (line.reconciliationId)
                recIdsForPeriod.add(line.reconciliationId);
            if (line.status === 'VERIFIED_CREDITED' && BigInt(line.creatorAttributableCents ?? 0) > 0n) {
                const matchedTx = line.ledgerReferenceId ? ledgerByRef.get(line.ledgerReferenceId) : undefined;
                const globalMatch = !matchedTx && line.ledgerReferenceId
                    ? globalLedgerByRef.get(line.ledgerReferenceId)
                    : undefined;
                if (globalMatch) {
                    const globalCurr = (0, currencies_1.normalizeAndValidateCurrency)(globalMatch.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
                    discrepancies.push({
                        code: 'ATTRIBUTION_LEDGER_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Attribution ${line.externalReportId} currency (${lineCurr}) does not match ledger entry ${line.ledgerReferenceId} currency (${globalCurr}).`,
                        referenceId: line.ledgerReferenceId,
                    });
                }
                else if (!matchedTx) {
                    discrepancies.push({
                        code: 'UNCREDITED_ATTRIBUTION_LINE',
                        severity: 'CRITICAL',
                        message: `Verified attribution ${line.externalReportId} (${line.periodMonth}) lacks its corresponding wallet credit ${line.ledgerReferenceId || '(missing referenceId)'}.`,
                        referenceId: line.ledgerReferenceId || line.externalReportId,
                        expectedCents: BigInt(line.creatorAttributableCents).toString(),
                    });
                }
                else if (matchedTx.amountCents !== BigInt(line.creatorAttributableCents)) {
                    discrepancies.push({
                        code: 'ATTRIBUTION_LEDGER_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Attribution ${line.externalReportId} expected wallet credit ${BigInt(line.creatorAttributableCents).toString()} ${targetCurrency}, but ledger entry ${matchedTx.referenceId} recorded ${matchedTx.amountCents.toString()} ${targetCurrency}.`,
                        referenceId: matchedTx.referenceId,
                        expectedCents: BigInt(line.creatorAttributableCents).toString(),
                        actualCents: matchedTx.amountCents.toString(),
                    });
                }
            }
        }
        if (recIdsForPeriod.size > 0) {
            const { byId: recById, supersededById } = await this.loadReconciliationStates(Array.from(recIdsForPeriod), caps);
            for (const line of periodAttributionLines) {
                if (line.status !== 'VERIFIED_CREDITED' || !line.reconciliationId)
                    continue;
                const rec = recById.get(line.reconciliationId);
                if (rec && (rec.status === 'REJECTED' || rec.status === 'DRAFT')) {
                    discrepancies.push({
                        code: 'ATTRIBUTION_LEDGER_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Credited attribution ${line.externalReportId} belongs to reconciliation ${rec.id} with non-final status "${rec.status}".`,
                        referenceId: line.ledgerReferenceId || line.externalReportId,
                    });
                }
                const childRevs = supersededById.get(line.reconciliationId);
                if (childRevs && childRevs.length > 0) {
                    discrepancies.push({
                        code: 'RECONCILIATION_REVISION_WARNING',
                        severity: 'WARNING',
                        message: `Reconciliation ${line.reconciliationId} for period ${line.periodMonth} was superseded by revision ${childRevs[0]}; verify subsequent adjustment entries cover any net variance.`,
                        referenceId: line.ledgerReferenceId || line.reconciliationId,
                    });
                }
            }
        }
        // 2. Escrow ledger consistency + EscrowHold table cross-check
        const escrowService = new escrow_service_1.EscrowLifecycleService(this.prismaClient);
        const channelEscrows = await escrowService.listHoldsWithHistory({ channelId: channel.id, limit: null });
        const escrowByClaim = new Map(channelEscrows.map((h) => [h.claimId, h]));
        const allLedgerEscrowClaims = new Set([
            ...holdEntriesByClaim.keys(),
            ...releaseEntriesByClaim.keys(),
            ...forfeitEntriesByClaim.keys(),
        ]);
        for (const claimId of allLedgerEscrowClaims) {
            const holds = holdEntriesByClaim.get(claimId) ?? [];
            const releases = releaseEntriesByClaim.get(claimId) ?? [];
            const forfeits = forfeitEntriesByClaim.get(claimId) ?? [];
            if (holds.length > 1 || releases.length > 1 || forfeits.length > 1) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Duplicate escrow lifecycle ledger entries detected for claim ${claimId}.`,
                    referenceId: `escrow:hold:${claimId}`,
                });
            }
            if (releases.length > 0 && holds.length === 0) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Escrow release for claim ${claimId} has no matching escrow hold entry in ${targetCurrency}.`,
                    referenceId: `escrow:release:${claimId}`,
                });
            }
            if (forfeits.length > 0 && holds.length === 0) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Escrow forfeiture for claim ${claimId} has no matching escrow hold entry in ${targetCurrency}.`,
                    referenceId: `escrow:forfeit:${claimId}`,
                });
            }
            if (releases.length > 0 && forfeits.length > 0) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Contradictory escrow resolution entries (both release and forfeit) exist for claim ${claimId}.`,
                    referenceId: `escrow:hold:${claimId}`,
                });
            }
            if (holds.length === 1 && releases.length === 1) {
                const heldAmt = holds[0].amountCents < 0n ? -holds[0].amountCents : holds[0].amountCents;
                if (releases[0].amountCents !== heldAmt) {
                    discrepancies.push({
                        code: 'ESCROW_HOLD_SYNC_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Escrow release amount (${releases[0].amountCents.toString()} ${targetCurrency}) for claim ${claimId} does not match held amount (${heldAmt.toString()} ${targetCurrency}).`,
                        referenceId: `escrow:release:${claimId}`,
                        expectedCents: heldAmt.toString(),
                        actualCents: releases[0].amountCents.toString(),
                    });
                }
            }
            const tableHold = escrowByClaim.get(claimId);
            if (tableHold && tableHold.currency !== targetCurrency) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `EscrowHold record for claim ${claimId} uses currency ${tableHold.currency}, contradicting ${targetCurrency} ledger entry.`,
                    referenceId: `escrow:hold:${claimId}`,
                });
            }
        }
        for (const hold of channelEscrows) {
            if (hold.currency !== targetCurrency)
                continue;
            const holds = holdEntriesByClaim.get(hold.claimId) ?? [];
            const releases = releaseEntriesByClaim.get(hold.claimId) ?? [];
            const forfeits = forfeitEntriesByClaim.get(hold.claimId) ?? [];
            const hasAnyLedgerHold = holds.length > 0 || releases.length > 0 || forfeits.length > 0;
            if (!hasAnyLedgerHold) {
                // Withheld-before-credit attribution escrow holds live on EscrowHold + AdRevenueAttributionLine without a WalletTransaction HOLD
                continue;
            }
            const ledgerHoldAmt = holds.length > 0
                ? (holds[0].amountCents < 0n ? -holds[0].amountCents : holds[0].amountCents)
                : 0n;
            if (holds.length > 0 && hold.heldAmountCents !== ledgerHoldAmt) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `EscrowHold record amount (${hold.heldAmountCents.toString()} ${targetCurrency}) for claim ${hold.claimId} disagrees with ledger HOLD (${ledgerHoldAmt.toString()} ${targetCurrency}).`,
                    referenceId: `escrow:hold:${hold.claimId}`,
                    expectedCents: hold.heldAmountCents.toString(),
                    actualCents: ledgerHoldAmt.toString(),
                });
            }
            if (hold.status === 'HELD' && (releases.length > 0 || forfeits.length > 0)) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `EscrowHold ${hold.id} (claim ${hold.claimId}) is still HELD while ledger already resolved the claim.`,
                    referenceId: `escrow:hold:${hold.claimId}`,
                });
            }
            else if (hold.status === 'RELEASED_TO_CREATOR' && hold.heldAmountCents > 0n && releases.length === 0) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `EscrowHold ${hold.id} (claim ${hold.claimId}) is RELEASED_TO_CREATOR without a matching escrow:release ledger entry.`,
                    referenceId: `escrow:release:${hold.claimId}`,
                });
            }
            else if ((hold.status === 'TRANSFERRED_TO_CLAIMANT' || hold.status === 'REFUNDED')
                && hold.heldAmountCents > 0n
                && forfeits.length === 0) {
                discrepancies.push({
                    code: 'ESCROW_HOLD_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `EscrowHold ${hold.id} (claim ${hold.claimId}) is ${hold.status} without a matching escrow:forfeit ledger entry.`,
                    referenceId: `escrow:forfeit:${hold.claimId}`,
                });
            }
        }
        // 3. Untruncated PaymentTransaction <-> Ledger sync check
        for (const [payoutId] of payoutSettledEntries) {
            if (!payoutInitEntries.has(payoutId)) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Payout settlement marker payout:settled:${payoutId} lacks an initiating payout:init entry.`,
                    referenceId: `payout:settled:${payoutId}`,
                });
            }
        }
        for (const [payoutId] of payoutReversalEntries) {
            if (!payoutInitEntries.has(payoutId)) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Payout reversal payout:reversal:${payoutId} lacks an initiating payout:init entry.`,
                    referenceId: `payout:reversal:${payoutId}`,
                });
            }
        }
        const paymentTxs = await this.loadChannelPaymentTransactions(channel.id, undefined, null);
        for (const pt of paymentTxs) {
            if (pt.kind !== 'PAYOUT')
                continue;
            const ptCurrency = (0, currencies_1.normalizeAndValidateCurrency)(pt.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
            const initRef = `payout:init:${pt.transactionId}`;
            const matchedCurrInit = payoutInitEntries.get(pt.transactionId);
            if (ptCurrency !== targetCurrency) {
                if (matchedCurrInit) {
                    discrepancies.push({
                        code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Payout ${pt.transactionId} currency (${ptCurrency}) does not match ledger reservation currency (${targetCurrency}).`,
                        referenceId: initRef,
                    });
                }
                continue;
            }
            if (!matchedCurrInit) {
                if (pt.status === 'PENDING' || pt.status === 'PROCESSING' || pt.status === 'PAID') {
                    discrepancies.push({
                        code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                        severity: 'CRITICAL',
                        message: `Payout ${pt.transactionId} (${pt.status}) lacks a matching payout:init ledger reservation entry.`,
                        referenceId: initRef,
                    });
                }
                continue;
            }
            const reservedAbs = matchedCurrInit.amountCents < 0n ? -matchedCurrInit.amountCents : matchedCurrInit.amountCents;
            const ptAmt = BigInt(pt.amountCents ?? 0);
            if (ptAmt !== reservedAbs) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Payout ${pt.transactionId} amount (${ptAmt.toString()} ${targetCurrency}) disagrees with ledger reservation (${reservedAbs.toString()} ${targetCurrency}).`,
                    referenceId: initRef,
                    expectedCents: ptAmt.toString(),
                    actualCents: reservedAbs.toString(),
                });
            }
            if (pt.status === 'PAID' && !ledgerByRef.has(`payout:settled:${pt.transactionId}`)) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Completed payout ${pt.transactionId} lacks matching payout:settled ledger confirmation.`,
                    referenceId: `payout:settled:${pt.transactionId}`,
                });
            }
            if ((pt.status === 'FAILED' || pt.status === 'REVERSED') && !ledgerByRef.has(`payout:reversal:${pt.transactionId}`)) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Failed/reversed payout ${pt.transactionId} lacks matching payout:reversal restoration entry.`,
                    referenceId: `payout:reversal:${pt.transactionId}`,
                });
            }
            if (pt.reconciliationRequired === true
                && (pt.status === 'PAID' || pt.status === 'FAILED' || pt.status === 'REVERSED')) {
                discrepancies.push({
                    code: 'PAYMENT_LEDGER_SYNC_MISMATCH',
                    severity: 'CRITICAL',
                    message: `Finalized payout ${pt.transactionId} (${pt.status}) still flags reconciliationRequired.`,
                    referenceId: initRef,
                });
            }
        }
        const escrowPoolBalanced = openingPoolState.restrictedEscrowCents
            + escrowHeldCents
            - escrowReleasedCents
            - escrowForfeitedCents
            === closingPoolState.restrictedEscrowCents;
        const availableBalanceBalanced = closingBalanceDeterminable && (openingBalanceCents + netPeriodChangeCents === closingBalanceCents);
        const closingTotalLedgerPositionCents = closingBalanceCents
            + closingPoolState.restrictedEscrowCents
            + closingPoolState.pendingPayoutReservedCents;
        const hasCriticalDiscrepancy = discrepancies.some((d) => d.severity === 'CRITICAL');
        const reconciled = !hasCriticalDiscrepancy && openingBalanceDeterminable && closingBalanceDeterminable;
        const searchNeedle = query.search?.trim().toLowerCase() || '';
        const filteredItemsAll = periodItemsAll
            .filter((x) => {
            if (query.transactionType && x.classified.transactionType !== query.transactionType)
                return false;
            if (query.category && x.classified.category !== query.category)
                return false;
            if (query.status && x.classified.status !== query.status)
                return false;
            if (searchNeedle) {
                const haystack = `${x.classified.referenceId} ${x.classified.categoryLabel} ${x.classified.explanation}`.toLowerCase();
                if (!haystack.includes(searchNeedle))
                    return false;
            }
            return true;
        })
            .map((x) => x.classified)
            .reverse();
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
            },
            currency: targetCurrency,
            currencyMetadata: toSafeMetadata(targetCurrency),
            period: {
                mode: period.mode,
                label: period.label,
                from: period.fromIso,
                to: period.toInclusiveIso,
            },
            filtersApplied: {
                transactionType: query.transactionType ?? null,
                category: query.category ?? null,
                status: query.status ?? null,
                search: query.search?.trim() || null,
            },
            reconciled,
            hasWarnings: discrepancies.some((d) => d.severity === 'WARNING'),
            openingBalanceDeterminable,
            closingBalanceDeterminable,
            discrepancies,
            schemaCapabilities: schemaSummary.capabilities,
            schemaLimitations: schemaSummary.limitations,
            summary: {
                currency: targetCurrency,
                openingBalanceCents: openingBalanceCents.toString(),
                openingAvailableBalanceCents: openingBalanceCents.toString(),
                openingRestrictedEscrowCents: openingPoolState.restrictedEscrowCents.toString(),
                openingPendingPayoutReservedCents: openingPoolState.pendingPayoutReservedCents.toString(),
                creditsCents: creditsCents.toString(),
                payoutDebitsCents: payoutDebitsCents.toString(),
                payoutReversalsCents: payoutReversalsCents.toString(),
                escrowHeldCents: escrowHeldCents.toString(),
                escrowReleasedCents: escrowReleasedCents.toString(),
                escrowForfeitedCents: escrowForfeitedCents.toString(),
                reversalsAndClawbacksCents: reversalsAndClawbacksCents.toString(),
                otherAdjustmentsCents: otherAdjustmentsCents.toString(),
                debitsTotalCents: totalNegativeAbsCents.toString(),
                creditsTotalCents: totalPositiveCents.toString(),
                netChangeCents: netPeriodChangeCents.toString(),
                closingBalanceCents: closingBalanceCents.toString(),
                closingAvailableBalanceCents: closingBalanceCents.toString(),
                closingRestrictedEscrowCents: closingPoolState.restrictedEscrowCents.toString(),
                closingPendingPayoutReservedCents: closingPoolState.pendingPayoutReservedCents.toString(),
                closingTotalLedgerPositionCents: closingTotalLedgerPositionCents.toString(),
                escrowPoolBalanced,
                availableBalanceBalanced,
                periodTransactionCount: periodItemsAll.length,
                filteredTransactionCount: filteredItemsAll.length,
            },
            filteredItemsAll,
        };
    }
    async getStatement(query) {
        const core = await this.computeStatementCore(query);
        if (!core)
            return null;
        const { filteredItemsAll, ...rest } = core;
        const page = Math.max(1, Math.trunc(query.page ?? 1));
        const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 25)));
        const total = filteredItemsAll.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const pagedItems = filteredItemsAll.slice((page - 1) * limit, page * limit);
        return {
            ...rest,
            pagination: {
                page,
                limit,
                total,
                totalPages,
            },
            items: pagedItems,
        };
    }
    async exportStatementCsv(query) {
        const mode = query.exportMode ?? 'statement';
        const core = await this.computeStatementCore(query);
        if (!core)
            return null;
        if (mode === 'statement' && !core.reconciled) {
            throw new UnreconciledStatementExportError({
                currency: core.currency,
                periodLabel: core.period.label,
                discrepancies: core.discrepancies,
            });
        }
        const totalRows = core.filteredItemsAll.length;
        const truncated = totalRows > MAX_STATEMENT_EXPORT_ROWS;
        const exportRows = core.filteredItemsAll.slice(0, MAX_STATEMENT_EXPORT_ROWS);
        const generatedAt = new Date().toISOString();
        const openingDisplay = core.reconciled && core.openingBalanceDeterminable
            ? (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.openingBalanceCents), core.currency)
            : 'Unavailable - review required';
        const closingDisplay = core.reconciled && core.closingBalanceDeterminable
            ? (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.closingBalanceCents), core.currency)
            : 'Unavailable - review required';
        const lines = [
            ['Statement Header', 'Value'].map((c) => escapeCsvCell(c)).join(','),
            ['Export Type', mode === 'transactions' ? 'Transaction history (not a statement)' : 'Statement']
                .map((c) => escapeCsvCell(c)).join(','),
            ['Channel', `${core.channel.name} (@${core.channel.handle})`].map((c) => escapeCsvCell(c)).join(','),
            ['Statement Period', core.period.label].map((c) => escapeCsvCell(c)).join(','),
            ['Currency', core.currency].map((c) => escapeCsvCell(c)).join(','),
            ['Opening Available Balance', openingDisplay].map((c) => escapeCsvCell(c)).join(','),
            ['Earnings Credited', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.creditsCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Payout Debits', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.payoutDebitsCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Escrow Held', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.escrowHeldCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Escrow Released', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.escrowReleasedCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Escrow Forfeited', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.escrowForfeitedCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Reversals & Clawbacks', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.reversalsAndClawbacksCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Other Adjustments', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.otherAdjustmentsCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Closing Available Balance', closingDisplay].map((c) => escapeCsvCell(c)).join(','),
            ['Closing Escrow Restricted', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.closingRestrictedEscrowCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Closing Pending Payout Reserved', (0, currencies_1.formatMonetaryAmount)(BigInt(core.summary.closingPendingPayoutReservedCents), core.currency)].map((c) => escapeCsvCell(c)).join(','),
            ['Statement Status', !core.reconciled
                    ? 'Review required'
                    : core.hasWarnings
                        ? 'Review recommended'
                        : 'Ready'].map((c) => escapeCsvCell(c)).join(','),
            ...(mode === 'transactions'
                ? [['Notice', 'Transaction history is not an authoritative statement.'].map((c) => escapeCsvCell(c)).join(',')]
                : []),
            ['Generated At (UTC)', generatedAt].map((c) => escapeCsvCell(c)).join(','),
            ['Total Matching Rows', String(totalRows)].map((c) => escapeCsvCell(c, false)).join(','),
            ['Exported Rows', String(exportRows.length)].map((c) => escapeCsvCell(c, false)).join(','),
            ...(truncated ? [['Truncation Notice', `Export capped at ${MAX_STATEMENT_EXPORT_ROWS} of ${totalRows} matching rows. Filter by month or date range to export remaining rows.`].map((c) => escapeCsvCell(c)).join(',')] : []),
            '',
            [
                'Date (UTC)',
                'Transaction ID',
                'Type',
                'Category',
                'Reference ID',
                'Currency',
                'Signed Minor Units',
                'Formatted Amount',
                'Balance After',
                'Status',
                'Explanation',
            ].map((c) => escapeCsvCell(c)).join(','),
        ];
        for (const row of exportRows) {
            lines.push([
                escapeCsvCell(row.createdAt, true),
                escapeCsvCell(row.id, true),
                escapeCsvCell(row.transactionType, true),
                escapeCsvCell(row.categoryLabel, true),
                escapeCsvCell(creatorFacingReference(row.referenceId), true),
                escapeCsvCell(row.currency, true),
                escapeCsvCell(row.amountCents, false),
                escapeCsvCell((0, currencies_1.formatMonetaryAmount)(BigInt(row.amountCents), row.currency), true),
                escapeCsvCell((0, currencies_1.formatMonetaryAmount)(BigInt(row.balanceAfterCents), row.currency), true),
                escapeCsvCell(row.status, true),
                escapeCsvCell(row.explanation, true),
            ].join(','));
        }
        const safeFilePeriod = core.period.label.replace(/[^a-zA-Z0-9_-]+/g, '_');
        const safeHandle = core.channel.handle.replace(/[^a-zA-Z0-9_-]/g, '');
        const prefix = mode === 'transactions' ? 'watchtube-transactions' : 'watchtube-statement';
        const filename = `${prefix}-${safeHandle}-${core.currency}-${safeFilePeriod}.csv`;
        return {
            filename,
            csv: `\uFEFF${lines.join('\r\n')}\r\n`,
            truncated,
            totalRows,
            rowCount: exportRows.length,
            reconciled: core.reconciled,
            mode,
        };
    }
    async getTransactionDetail(input) {
        if (!UUID_REGEX.test(input.transactionId)) {
            throw new ledger_service_1.LedgerValidationError('Invalid transactionId parameter.', 'INVALID_TRANSACTION_ID', 400);
        }
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const entries = await this.loadChannelWalletEntries(channel.id);
        const target = entries.find((e) => e.id === input.transactionId);
        if (!target)
            return null;
        const currency = (0, currencies_1.normalizeAndValidateCurrency)(target.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
        const sameCurrChrono = entries
            .filter((e) => (0, currencies_1.normalizeAndValidateCurrency)(e.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === currency)
            .sort(compareChronological);
        const targetIndex = sameCurrChrono.findIndex((e) => e.id === target.id);
        const balanceBeforeCents = targetIndex > 0
            ? sameCurrChrono[targetIndex - 1].balanceAfterCents
            : target.balanceAfterCents - target.amountCents;
        const meta = classifyLedgerEntry(target);
        const ref = target.referenceId;
        // Identify related correction / reversal / lifecycle entries on the creator's own ledger
        let lifecycleRoot = null;
        if (ref.startsWith('payout:init:'))
            lifecycleRoot = ref.slice('payout:init:'.length);
        else if (ref.startsWith('payout:settled:'))
            lifecycleRoot = ref.slice('payout:settled:'.length);
        else if (ref.startsWith('payout:failed:'))
            lifecycleRoot = ref.slice('payout:failed:'.length);
        else if (ref.startsWith('payout:reversal:'))
            lifecycleRoot = ref.slice('payout:reversal:'.length);
        else if (ref.startsWith('escrow:hold:'))
            lifecycleRoot = ref.slice('escrow:hold:'.length);
        else if (ref.startsWith('escrow:release:'))
            lifecycleRoot = ref.slice('escrow:release:'.length);
        else if (ref.startsWith('escrow:forfeit:'))
            lifecycleRoot = ref.slice('escrow:forfeit:'.length);
        const relatedEntries = lifecycleRoot
            ? sameCurrChrono
                .filter((e) => e.id !== target.id
                && (e.referenceId.endsWith(`:${lifecycleRoot}`) || e.referenceId.includes(lifecycleRoot)))
                .map((e) => {
                const c = classifyLedgerEntry(e);
                return {
                    id: e.id,
                    transactionType: e.transactionType,
                    category: c.category,
                    categoryLabel: c.categoryLabel,
                    amountCents: e.amountCents.toString(),
                    balanceAfterCents: e.balanceAfterCents.toString(),
                    status: e.status,
                    referenceId: e.referenceId,
                    createdAt: e.createdAt.toISOString(),
                };
            })
            : [];
        // Safe attribution breakdown when applicable (strictly scoped to owned channel)
        let attributionExplanation = null;
        if (target.transactionType === 'REVENUE_CREDIT' || ref.startsWith('adrev:') || ref.startsWith('clawback:')) {
            const lines = await this.loadChannelAttributionLines(channel.id, currency);
            const matchedLine = lines.find((l) => l.ledgerReferenceId === ref)
                || (ref.startsWith('clawback:')
                    ? lines.find((l) => {
                        const hash = node_crypto_1.default
                            .createHash('sha256')
                            .update(`${l.provider}:${l.periodMonth}:${l.externalReportId}`)
                            .digest('hex')
                            .slice(0, 24);
                        return ref === `clawback:${channel.id}:${hash}`;
                    })
                    : undefined);
            if (matchedLine) {
                attributionExplanation = {
                    attributionId: matchedLine.id,
                    provider: matchedLine.provider,
                    periodMonth: matchedLine.periodMonth,
                    externalReportId: matchedLine.externalReportId,
                    video: matchedLine.video ?? { id: matchedLine.videoId, title: null },
                    isShort: Boolean(matchedLine.isShort),
                    reconciliationId: matchedLine.reconciliationId,
                    reportedGrossRevenueCents: BigInt(matchedLine.reportedGrossRevenueCents ?? 0).toString(),
                    providerFeeCents: BigInt(matchedLine.providerFeeCents ?? 0).toString(),
                    invalidTrafficDeductionCents: BigInt(matchedLine.invalidTrafficDeductionCents ?? 0).toString(),
                    verifiedNetRevenueCents: BigInt(matchedLine.verifiedNetRevenueCents ?? 0).toString(),
                    appliedCreatorShareBps: matchedLine.appliedCreatorShareBps,
                    appliedShortsRateBps: matchedLine.appliedShortsRateBps ?? null,
                    standardCreatorShareCents: BigInt(matchedLine.standardCreatorShareCents ?? 0).toString(),
                    creatorAttributableCents: BigInt(matchedLine.creatorAttributableCents ?? 0).toString(),
                    platformAttributableCents: BigInt(matchedLine.platformAttributableCents ?? 0).toString(),
                    escrowWithheldCents: BigInt(matchedLine.escrowWithheldCents ?? 0).toString(),
                    originalCurrency: matchedLine.originalCurrency ?? null,
                    originalGrossRevenue: matchedLine.originalGrossRevenue !== null && matchedLine.originalGrossRevenue !== undefined
                        ? BigInt(matchedLine.originalGrossRevenue).toString()
                        : null,
                    originalNetRevenue: matchedLine.originalNetRevenue !== null && matchedLine.originalNetRevenue !== undefined
                        ? BigInt(matchedLine.originalNetRevenue).toString()
                        : null,
                    status: matchedLine.status,
                };
            }
        }
        // Safe escrow timeline when applicable (omitting staff actor IDs)
        let escrowDetail = null;
        if (lifecycleRoot
            && (ref.startsWith('escrow:hold:') || ref.startsWith('escrow:release:') || ref.startsWith('escrow:forfeit:'))) {
            const escrowService = new escrow_service_1.EscrowLifecycleService(this.prismaClient);
            const matchedEscrow = await escrowService.getHoldByClaimIdWithHistory({
                claimId: lifecycleRoot,
                channelId: channel.id,
            });
            if (matchedEscrow) {
                escrowDetail = {
                    id: matchedEscrow.id,
                    claimId: matchedEscrow.claimId,
                    videoId: matchedEscrow.videoId,
                    videoTitle: matchedEscrow.videoTitle ?? null,
                    heldAmountCents: matchedEscrow.heldAmountCents.toString(),
                    currency: matchedEscrow.currency,
                    status: matchedEscrow.status,
                    createdAt: matchedEscrow.createdAt.toISOString(),
                    resolvedAt: matchedEscrow.resolvedAt?.toISOString() ?? null,
                    events: matchedEscrow.events.map((ev) => ({
                        id: ev.id,
                        eventType: ev.eventType,
                        previousStatus: ev.previousStatus,
                        newStatus: ev.newStatus,
                        amountDeltaCents: ev.amountDeltaCents.toString(),
                        heldAfterCents: ev.heldAfterCents.toString(),
                        currency: ev.currency,
                        reason: ev.reason ?? null,
                        createdAt: ev.createdAt.toISOString(),
                    })),
                };
            }
        }
        // Safe payment summary when applicable (never exposes msisdnHash or internal webhooks)
        let payoutDetail = null;
        if (lifecycleRoot && ref.startsWith('payout:')) {
            const payments = await this.loadChannelPaymentTransactions(channel.id, undefined, null);
            const matchedPayment = payments.find((pt) => pt.transactionId === lifecycleRoot);
            if (matchedPayment) {
                payoutDetail = {
                    transactionId: matchedPayment.transactionId,
                    kind: matchedPayment.kind,
                    provider: matchedPayment.provider,
                    amountCents: BigInt(matchedPayment.amountCents ?? 0).toString(),
                    currency: (0, currencies_1.normalizeAndValidateCurrency)(matchedPayment.currency || currencies_1.DEFAULT_LEGACY_CURRENCY),
                    maskedPhone: matchedPayment.maskedPhone,
                    providerReference: matchedPayment.providerReference ?? null,
                    status: matchedPayment.status,
                    reconciliationRequired: Boolean(matchedPayment.reconciliationRequired),
                    failureReason: matchedPayment.failureReason ?? null,
                    createdAt: matchedPayment.createdAt instanceof Date
                        ? matchedPayment.createdAt.toISOString()
                        : matchedPayment.createdAt,
                    finalizedAt: matchedPayment.finalizedAt
                        ? (matchedPayment.finalizedAt instanceof Date
                            ? matchedPayment.finalizedAt.toISOString()
                            : matchedPayment.finalizedAt)
                        : null,
                };
            }
        }
        return {
            transaction: {
                id: target.id,
                channelId: target.channelId,
                transactionType: target.transactionType,
                category: meta.category,
                categoryLabel: meta.categoryLabel,
                referenceId: target.referenceId,
                createdAt: target.createdAt.toISOString(),
                currency,
                currencyMetadata: toSafeMetadata(currency),
                amountCents: target.amountCents.toString(),
                balanceImpactCents: target.amountCents.toString(),
                balanceBeforeCents: balanceBeforeCents.toString(),
                balanceAfterCents: target.balanceAfterCents.toString(),
                status: target.status,
                source: meta.source,
                explanation: meta.explanation,
            },
            relatedEntries,
            attributionExplanation,
            escrowDetail,
            payoutDetail,
            calculationNote: attributionExplanation
                ? 'Calculation derived from persisted provider settlement attribution snapshot.'
                : target.transactionType === 'REVENUE_CREDIT'
                    ? 'Detailed provider breakdown snapshot is unavailable for this credit record.'
                    : null,
        };
    }
    async getEarningsBreakdown(input) {
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const period = resolveStatementPeriodWindow({
            month: input.month,
            from: input.from,
            to: input.to,
        });
        const entries = await this.loadChannelWalletEntries(channel.id);
        const requestedCurr = input.currency ? (0, currencies_1.normalizeAndValidateCurrency)(input.currency) : undefined;
        const allLines = await this.loadChannelAttributionLines(channel.id, requestedCurr, period.mode === 'MONTH' ? period.label : undefined);
        const periodLines = allLines.filter((line) => {
            if (period.mode === 'CUSTOM_RANGE' && period.fromDate && period.toExclusiveDate) {
                const lineTime = line.createdAt instanceof Date ? line.createdAt.getTime() : new Date(line.createdAt).getTime();
                if (lineTime < period.fromDate.getTime() || lineTime >= period.toExclusiveDate.getTime()) {
                    return false;
                }
            }
            return true;
        });
        const verifiedLines = periodLines.filter((line) => line.status === 'VERIFIED_CREDITED' || line.status === 'VERIFIED_ESCROW_HELD');
        const summaryByCurrency = new Map();
        for (const line of verifiedLines) {
            const curr = (0, currencies_1.normalizeAndValidateCurrency)(line.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
            const bucket = summaryByCurrency.get(curr) ?? {
                currency: curr,
                reportedGrossRevenueCents: 0n,
                providerFeeCents: 0n,
                invalidTrafficDeductionCents: 0n,
                verifiedNetRevenueCents: 0n,
                creatorAttributableCents: 0n,
                escrowWithheldCents: 0n,
                platformAttributableCents: 0n,
                creditedLineCount: 0,
                escrowedLineCount: 0,
            };
            bucket.reportedGrossRevenueCents += BigInt(line.reportedGrossRevenueCents ?? 0);
            bucket.providerFeeCents += BigInt(line.providerFeeCents ?? 0);
            bucket.invalidTrafficDeductionCents += BigInt(line.invalidTrafficDeductionCents ?? 0);
            bucket.verifiedNetRevenueCents += BigInt(line.verifiedNetRevenueCents ?? 0);
            bucket.creatorAttributableCents += BigInt(line.creatorAttributableCents ?? 0);
            bucket.escrowWithheldCents += BigInt(line.escrowWithheldCents ?? 0);
            bucket.platformAttributableCents += BigInt(line.platformAttributableCents ?? 0);
            if (line.status === 'VERIFIED_CREDITED')
                bucket.creditedLineCount += 1;
            else if (line.status === 'VERIFIED_ESCROW_HELD')
                bucket.escrowedLineCount += 1;
            summaryByCurrency.set(curr, bucket);
        }
        const serializedSummaries = {};
        for (const [curr, b] of summaryByCurrency.entries()) {
            serializedSummaries[curr] = {
                currency: curr,
                currencyMetadata: toSafeMetadata(curr),
                reportedGrossRevenueCents: b.reportedGrossRevenueCents.toString(),
                providerFeeCents: b.providerFeeCents.toString(),
                invalidTrafficDeductionCents: b.invalidTrafficDeductionCents.toString(),
                verifiedNetRevenueCents: b.verifiedNetRevenueCents.toString(),
                creatorAttributableCents: b.creatorAttributableCents.toString(),
                escrowWithheldCents: b.escrowWithheldCents.toString(),
                platformAttributableCents: b.platformAttributableCents.toString(),
                creditedLineCount: b.creditedLineCount,
                escrowedLineCount: b.escrowedLineCount,
            };
        }
        const page = Math.max(1, Math.trunc(input.page ?? 1));
        const limit = Math.min(100, Math.max(1, Math.trunc(input.limit ?? 20)));
        const total = verifiedLines.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const pagedLines = verifiedLines.slice((page - 1) * limit, page * limit).map((line) => {
            const curr = (0, currencies_1.normalizeAndValidateCurrency)(line.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
            const net = BigInt(line.verifiedNetRevenueCents ?? 0);
            const gross = BigInt(line.reportedGrossRevenueCents ?? 0);
            const fees = BigInt(line.providerFeeCents ?? 0);
            const ivt = BigInt(line.invalidTrafficDeductionCents ?? 0);
            const creatorAmt = BigInt(line.creatorAttributableCents ?? 0);
            const escrowAmt = BigInt(line.escrowWithheldCents ?? 0);
            const shortsRate = line.appliedShortsRateBps !== null && line.appliedShortsRateBps !== undefined
                ? Number(line.appliedShortsRateBps)
                : null;
            return {
                id: line.id,
                provider: line.provider,
                periodMonth: line.periodMonth,
                externalReportId: line.externalReportId,
                videoId: line.videoId,
                videoTitle: line.video?.title ?? null,
                isShort: Boolean(line.isShort),
                currency: curr,
                currencyMetadata: toSafeMetadata(curr),
                reportedGrossRevenueCents: gross.toString(),
                providerFeeCents: fees.toString(),
                invalidTrafficDeductionCents: ivt.toString(),
                verifiedNetRevenueCents: net.toString(),
                appliedCreatorShareBps: Number(line.appliedCreatorShareBps),
                appliedShortsRateBps: shortsRate,
                standardCreatorShareCents: BigInt(line.standardCreatorShareCents ?? 0).toString(),
                creatorAttributableCents: creatorAmt.toString(),
                platformAttributableCents: BigInt(line.platformAttributableCents ?? 0).toString(),
                escrowWithheldCents: escrowAmt.toString(),
                ledgerReferenceId: line.ledgerReferenceId ?? null,
                status: line.status,
                rejectionReason: line.rejectionReason ?? null,
                createdAt: line.createdAt instanceof Date ? line.createdAt.toISOString() : line.createdAt,
                formulaSummary: `${(0, currencies_1.formatMonetaryAmount)(gross, curr)} gross - ${(0, currencies_1.formatMonetaryAmount)(fees, curr)} provider adjustments - ${(0, currencies_1.formatMonetaryAmount)(ivt, curr)} traffic deductions = ${(0, currencies_1.formatMonetaryAmount)(net, curr)} eligible revenue`,
            };
        });
        // Check if there are direct REVENUE_CREDIT entries lacking attribution rows
        const creditsWithoutSnapshotCount = entries.filter((e) => e.transactionType === 'REVENUE_CREDIT'
            && (!requestedCurr || (0, currencies_1.normalizeAndValidateCurrency)(e.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === requestedCurr)
            && !allLines.some((l) => l.ledgerReferenceId === e.referenceId)).length;
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const schemaSummary = buildSchemaLimitationsSummary(caps);
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
            },
            period: {
                mode: period.mode,
                label: period.label,
                from: period.fromIso,
                to: period.toInclusiveIso,
            },
            requestedCurrency: requestedCurr ?? null,
            policyStatus: verifiedLines.length > 0
                ? 'DERIVED_FROM_RECORDED_SNAPSHOTS'
                : 'NO_VERIFIED_ATTRIBUTION_RECORDS',
            availabilityNote: verifiedLines.length === 0
                ? 'No verified earnings have been recorded for this channel and period. Estimates are not shown.'
                : creditsWithoutSnapshotCount > 0
                    ? 'Some recorded earnings do not have a detailed breakdown yet.'
                    : 'All amounts shown reflect verified earnings records.',
            schemaCapabilities: schemaSummary.capabilities,
            schemaLimitations: schemaSummary.limitations,
            summaryByCurrency: serializedSummaries,
            pagination: {
                page,
                limit,
                total,
                totalPages,
            },
            items: pagedLines,
        };
    }
    mapEscrowHoldToCreatorView(hold, claim) {
        const isRestricted = hold.status === 'HELD';
        const availabilityState = isRestricted
            ? 'RESTRICTED'
            : hold.status === 'RELEASED_TO_CREATOR'
                ? 'RELEASED_TO_AVAILABLE'
                : 'FORFEITED';
        const availabilityExplanation = hold.status === 'HELD'
            ? 'Funds are restricted under an active copyright escrow hold and are excluded from your withdrawable balance until administrative review concludes.'
            : hold.status === 'RELEASED_TO_CREATOR'
                ? 'Escrow hold was resolved in favor of your channel and released back into your available balance.'
                : hold.status === 'TRANSFERRED_TO_CLAIMANT'
                    ? 'Escrow hold was resolved as transferred to the copyright claimant and is no longer available in your balance.'
                    : 'Escrow hold was refunded and is no longer available in your balance.';
        return {
            id: hold.id,
            videoId: hold.videoId,
            videoTitle: hold.videoTitle ?? null,
            claimId: hold.claimId,
            claimStatus: claim?.status ?? null,
            heldAmountCents: hold.heldAmountCents.toString(),
            currency: hold.currency,
            currencyMetadata: toSafeMetadata(hold.currency),
            status: hold.status,
            availabilityState,
            availabilityExplanation,
            createdAt: hold.createdAt.toISOString(),
            resolvedAt: hold.resolvedAt?.toISOString() ?? null,
            events: (hold.events || []).map((ev) => ({
                id: ev.id,
                eventType: ev.eventType,
                previousStatus: ev.previousStatus,
                newStatus: ev.newStatus,
                amountDeltaCents: ev.amountDeltaCents.toString(),
                heldAfterCents: ev.heldAfterCents.toString(),
                currency: ev.currency,
                reason: ev.reason ?? null,
                createdAt: ev.createdAt.toISOString(),
            })),
        };
    }
    async getEscrows(input) {
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const schemaSummary = buildSchemaLimitationsSummary(caps);
        const requestedCurrency = input.currency ? (0, currencies_1.normalizeAndValidateCurrency)(input.currency) : undefined;
        const escrowService = new escrow_service_1.EscrowLifecycleService(this.prismaClient);
        const allChannelHolds = await escrowService.listHoldsWithHistory({
            channelId: channel.id,
            status: input.status,
            currency: requestedCurrency,
            limit: null,
        });
        const claimIds = allChannelHolds.map((h) => h.claimId);
        const claims = claimIds.length > 0 && this.prismaClient?.copyrightClaim?.findMany
            ? await this.prismaClient.copyrightClaim.findMany({
                where: { id: { in: claimIds }, video: { channelId: channel.id } },
                select: {
                    id: true,
                    status: true,
                    createdAt: true,
                    reviewedAt: true,
                    resolvedAt: true,
                },
            })
            : [];
        const claimById = new Map((claims || []).map((c) => [c.id, c]));
        const summaryByCurrency = new Map();
        for (const hold of allChannelHolds) {
            const bucket = summaryByCurrency.get(hold.currency) ?? {
                currency: hold.currency,
                activeCount: 0,
                releasedCount: 0,
                forfeitedCount: 0,
                activeHeldCents: 0n,
                releasedTotalCents: 0n,
                forfeitedTotalCents: 0n,
            };
            if (hold.status === 'HELD') {
                bucket.activeCount += 1;
                bucket.activeHeldCents += hold.heldAmountCents;
            }
            else if (hold.status === 'RELEASED_TO_CREATOR') {
                bucket.releasedCount += 1;
                bucket.releasedTotalCents += hold.heldAmountCents;
            }
            else {
                bucket.forfeitedCount += 1;
                bucket.forfeitedTotalCents += hold.heldAmountCents;
            }
            summaryByCurrency.set(hold.currency, bucket);
        }
        const serializedSummary = {};
        for (const [curr, b] of summaryByCurrency.entries()) {
            serializedSummary[curr] = {
                currency: curr,
                currencyMetadata: toSafeMetadata(curr),
                activeCount: b.activeCount,
                releasedCount: b.releasedCount,
                forfeitedCount: b.forfeitedCount,
                activeHeldCents: b.activeHeldCents.toString(),
                releasedTotalCents: b.releasedTotalCents.toString(),
                forfeitedTotalCents: b.forfeitedTotalCents.toString(),
            };
        }
        const page = Math.max(1, Math.trunc(input.page ?? 1));
        const limit = Math.min(100, Math.max(1, Math.trunc(input.limit ?? 20)));
        const total = allChannelHolds.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const pagedHolds = allChannelHolds.slice((page - 1) * limit, page * limit);
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
            },
            canCreatorModifyOrResolve: false,
            governanceNotice: 'Copyright escrow holds and releases require authorized administrative resolution. Creators may inspect hold records and event history but cannot release or alter escrow holds directly.',
            schemaCapabilities: schemaSummary.capabilities,
            schemaLimitations: schemaSummary.limitations,
            summaryByCurrency: serializedSummary,
            pagination: {
                page,
                limit,
                total,
                totalPages,
            },
            items: pagedHolds.map((hold) => this.mapEscrowHoldToCreatorView(hold, claimById.get(hold.claimId))),
        };
    }
    async getEscrowDetail(input) {
        if (!UUID_REGEX.test(input.escrowHoldId)) {
            throw new ledger_service_1.LedgerValidationError('Invalid escrowHoldId parameter.', 'INVALID_ESCROW_ID', 400);
        }
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const escrowService = new escrow_service_1.EscrowLifecycleService(this.prismaClient);
        const hold = await escrowService.getHoldByIdWithHistory({
            escrowHoldId: input.escrowHoldId,
            channelId: channel.id,
        });
        if (!hold)
            return null;
        const claims = this.prismaClient?.copyrightClaim?.findMany
            ? await this.prismaClient.copyrightClaim.findMany({
                where: { id: { in: [hold.claimId] }, video: { channelId: channel.id } },
                select: { id: true, status: true, createdAt: true, reviewedAt: true, resolvedAt: true },
            })
            : [];
        const claim = (claims || [])[0];
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
            },
            canCreatorModifyOrResolve: false,
            governanceNotice: 'Copyright escrow holds and releases require authorized administrative resolution. Creators may inspect hold records and event history but cannot release or alter escrow holds directly.',
            escrow: this.mapEscrowHoldToCreatorView(hold, claim),
        };
    }
    async getWithdrawalReadiness(input, policyConfig = {}) {
        const channel = await this.resolveOwnedChannel(input.userId, input.channelId);
        if (!channel)
            return null;
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const schemaSummary = buildSchemaLimitationsSummary(caps);
        const entries = await this.loadChannelWalletEntries(channel.id);
        const targetCurrency = this.resolveTargetCurrency(input.currency, channel, entries);
        // Inspect standing: User status, active monetization strikes, WTPP status
        const [userRecord, wtppApp, activeEscrows, paymentTxs] = await Promise.all([
            this.prismaClient.user.findUnique({
                where: { id: input.userId },
                select: {
                    id: true,
                    status: true,
                    strikes: {
                        where: {
                            expiresAt: { gt: new Date() },
                            strikeType: { in: ['MONETIZATION_HOLD', 'SUSPENSION'] },
                        },
                        select: { id: true, strikeType: true, expiresAt: true },
                    },
                },
            }),
            this.prismaClient.wtppApplication?.findUnique
                ? this.prismaClient.wtppApplication.findUnique({
                    where: { channelId: channel.id },
                    select: { status: true, reviewedAt: true },
                })
                : Promise.resolve(null),
            this.prismaClient.escrowHold?.findMany
                ? this.prismaClient.escrowHold.findMany({
                    where: { video: { channelId: channel.id }, status: 'HELD' },
                    select: caps.hasEscrowCurrency
                        ? { id: true, heldAmountCents: true, currency: true }
                        : schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
                })
                : Promise.resolve([]),
            this.loadChannelPaymentTransactions(channel.id, undefined, null),
        ]);
        const designatedWalletCurrency = channel.earningsCurrency || currencies_1.DEFAULT_CREATOR_CURRENCY;
        const allBalances = (0, ledger_service_1.deriveAllChannelBalancesFromEntries)(channel.id, entries);
        const ensureCurrencies = new Set([designatedWalletCurrency, targetCurrency]);
        for (const esc of activeEscrows || []) {
            ensureCurrencies.add((0, currencies_1.normalizeAndValidateCurrency)(esc.currency || currencies_1.DEFAULT_LEGACY_CURRENCY));
        }
        for (const pt of paymentTxs || []) {
            ensureCurrencies.add((0, currencies_1.normalizeAndValidateCurrency)(pt.currency || currencies_1.DEFAULT_LEGACY_CURRENCY));
        }
        for (const curr of ensureCurrencies) {
            if (!allBalances[curr]) {
                allBalances[curr] = (0, ledger_service_1.deriveChannelBalanceFromEntries)(channel.id, entries, curr);
            }
        }
        const providers = (policyConfig.getProvidersStatus ?? getDefaultProvidersStatus)();
        const anyProviderConfigured = providers.some((p) => p.configured && p.capabilities.disbursements);
        const attributionPolicyConfigured = Boolean(policyConfig.attributionPolicyConfigured);
        const minimumThreshold = policyConfig.minimumPayoutThresholdCents ?? null;
        const thresholdConfigured = minimumThreshold !== null && minimumThreshold !== undefined;
        const accountStatus = userRecord?.status ?? 'UNKNOWN';
        const activeBlockingStrikes = Array.isArray(userRecord?.strikes) ? userRecord.strikes : [];
        const accountRestricted = accountStatus === 'RESTRICTED'
            || accountStatus === 'SUSPENDED'
            || activeBlockingStrikes.length > 0;
        const unconfiguredPolicies = [];
        if (!attributionPolicyConfigured)
            unconfiguredPolicies.push('CREATOR_REVENUE_ALLOCATION_POLICY');
        if (!thresholdConfigured)
            unconfiguredPolicies.push('MINIMUM_WITHDRAWAL_THRESHOLD');
        unconfiguredPolicies.push('PAYOUT_SCHEDULE');
        unconfiguredPolicies.push('WITHDRAWAL_FEE_RULE');
        unconfiguredPolicies.push('TAX_WITHHOLDING_RULE');
        unconfiguredPolicies.push('OPTIONAL_USD_TO_RWF_WALLET_CONVERSION');
        const currencyReadiness = {};
        for (const [curr, b] of Object.entries(allBalances)) {
            const stmtCore = await this.computeStatementCore({
                userId: input.userId,
                channelId: channel.id,
                currency: curr,
            });
            const statementReconciled = Boolean(stmtCore?.reconciled);
            const criticalDiscrepancies = (stmtCore?.discrepancies ?? []).filter((d) => d.severity === 'CRITICAL');
            const escrowActiveForCurr = (activeEscrows || []).filter((esc) => (0, currencies_1.normalizeAndValidateCurrency)(esc.currency || currencies_1.DEFAULT_LEGACY_CURRENCY) === curr);
            const escrowHeldTotal = escrowActiveForCurr.reduce((sum, esc) => sum + BigInt(esc.heldAmountCents ?? 0), 0n);
            const effectiveEscrowHeld = b.heldEscrowCents > 0n ? b.heldEscrowCents : escrowHeldTotal;
            // Mobile money adapters currently support LEDGER_CURRENCY (RWF) only.
            const currencySupportedByPayoutRails = curr === ledger_service_1.LEDGER_CURRENCY;
            const blockers = [];
            let status;
            if (!b.integrityVerified || !statementReconciled) {
                status = 'BLOCKED_LEDGER_DISCREPANCY';
                if (!b.integrityVerified) {
                    blockers.push('Wallet ledger integrity verification detected a balance chain discrepancy requiring administrative audit.');
                }
                for (const d of criticalDiscrepancies.slice(0, 3)) {
                    blockers.push(`[${d.code}] ${d.message}`);
                }
            }
            else if (!channel.isMonetized) {
                status = 'UNAVAILABLE_CHANNEL_NOT_MONETIZED';
                blockers.push('Channel must be approved in the WatchTube Partner Program (WTPP) before requesting withdrawals.');
            }
            else if (accountRestricted) {
                status = 'RESTRICTED_ACCOUNT_OR_STRIKE';
                if (accountStatus === 'RESTRICTED' || accountStatus === 'SUSPENDED') {
                    blockers.push(`Account status "${accountStatus}" restricts withdrawals.`);
                }
                if (activeBlockingStrikes.length > 0) {
                    blockers.push(`Active monetization hold or suspension strike (${activeBlockingStrikes.length}) restricts withdrawals.`);
                }
            }
            else if (!anyProviderConfigured || !attributionPolicyConfigured || !thresholdConfigured) {
                status = 'UNAVAILABLE_PROVIDER_AND_POLICY_NOT_CONFIGURED';
                if (!anyProviderConfigured) {
                    blockers.push('Payment provider disbursement rails (MTN Mobile Money / Airtel Money) are not yet configured for live payouts.');
                }
                if (!attributionPolicyConfigured) {
                    blockers.push('Commercial creator revenue allocation and withdrawal policies are awaiting Founder configuration.');
                }
                if (!thresholdConfigured) {
                    blockers.push('Minimum withdrawal threshold, schedule, fee, and tax rules are not yet configured.');
                }
                if (!currencySupportedByPayoutRails) {
                    blockers.push(`Current Mobile Money disbursement foundation supports ${ledger_service_1.LEDGER_CURRENCY} only; ${curr} withdrawals and optional USD-to-RWF wallet conversion are not yet enabled.`);
                }
            }
            else if (!currencySupportedByPayoutRails) {
                status = 'UNAVAILABLE_UNSUPPORTED_PAYOUT_CURRENCY';
                blockers.push(`No verified disbursement rail is enabled for ${curr}, and WatchTube does not automatically convert ${curr} balances to ${ledger_service_1.LEDGER_CURRENCY}.`);
            }
            else if (b.availableBalanceCents <= 0n || (thresholdConfigured && b.availableBalanceCents < minimumThreshold)) {
                status = 'INSUFFICIENT_AVAILABLE_BALANCE';
                blockers.push(`Available ${curr} balance is insufficient for withdrawal.`);
            }
            else {
                status = 'READY_FOR_WITHDRAWAL_REQUEST';
            }
            const policyConfigured = attributionPolicyConfigured && thresholdConfigured;
            const withdrawalRequestEligible = status === 'READY_FOR_WITHDRAWAL_REQUEST';
            currencyReadiness[curr] = {
                currency: curr,
                currencyMetadata: toSafeMetadata(curr),
                status,
                canRequestWithdrawal: withdrawalRequestEligible,
                availableBalanceCents: b.availableBalanceCents.toString(),
                restrictedEscrowCents: effectiveEscrowHeld.toString(),
                pendingPayoutReservedCents: b.pendingPayoutCents.toString(),
                pendingPayoutCents: b.pendingPayoutCents.toString(),
                heldEscrowCents: effectiveEscrowHeld.toString(),
                activeEscrowCount: escrowActiveForCurr.length,
                hasAvailableBalance: b.availableBalanceCents > 0n,
                hasRestrictedEscrow: effectiveEscrowHeld > 0n,
                hasPendingPayoutReservation: b.pendingPayoutCents > 0n,
                accountEligible: !accountRestricted,
                monetizationEligible: channel.isMonetized,
                payoutMethodAvailable: false,
                policyConfigured,
                withdrawalRequestEligible,
                paymentProcessingConfigured: anyProviderConfigured,
                paymentProcessingAvailable: anyProviderConfigured && currencySupportedByPayoutRails,
                paymentExecutionAvailable: false,
                founderApprovalRequired: !attributionPolicyConfigured || !thresholdConfigured,
                currencySupportedByCurrentRails: currencySupportedByPayoutRails,
                ledgerIntegrityVerified: b.integrityVerified && statementReconciled,
                statementReconciled,
                statementDiscrepancyCount: criticalDiscrepancies.length,
                blockers,
            };
        }
        const sanitizedPayments = paymentTxs.map((pt) => ({
            transactionId: pt.transactionId,
            kind: pt.kind,
            provider: pt.provider,
            amountCents: BigInt(pt.amountCents ?? 0).toString(),
            currency: (0, currencies_1.normalizeAndValidateCurrency)(pt.currency || currencies_1.DEFAULT_LEGACY_CURRENCY),
            maskedPhone: pt.maskedPhone,
            providerReference: pt.providerReference || null,
            status: pt.status,
            reconciliationRequired: Boolean(pt.reconciliationRequired),
            failureReason: pt.failureReason ?? null,
            createdAt: pt.createdAt instanceof Date ? pt.createdAt.toISOString() : pt.createdAt,
            finalizedAt: pt.finalizedAt
                ? (pt.finalizedAt instanceof Date ? pt.finalizedAt.toISOString() : pt.finalizedAt)
                : null,
        }));
        const paymentSummaryByStatus = {
            pendingOrProcessing: sanitizedPayments.filter((p) => p.status === 'PENDING' || p.status === 'PROCESSING').length,
            paid: sanitizedPayments.filter((p) => p.status === 'PAID').length,
            failed: sanitizedPayments.filter((p) => p.status === 'FAILED' || p.status === 'EXPIRED').length,
            reversedOrRefunded: sanitizedPayments.filter((p) => p.status === 'REVERSED' || p.status === 'REFUNDED').length,
        };
        const selectedReadiness = currencyReadiness[targetCurrency];
        return {
            channel: {
                id: channel.id,
                name: channel.name,
                handle: channel.handle,
                isMonetized: channel.isMonetized,
            },
            selectedCurrency: targetCurrency,
            designatedWalletCurrency,
            readiness: selectedReadiness,
            readinessByCurrency: currencyReadiness,
            schemaCapabilities: schemaSummary.capabilities,
            schemaLimitations: schemaSummary.limitations,
            accountChecks: {
                wtppApproved: channel.isMonetized,
                wtppApplicationStatus: wtppApp?.status ?? (channel.isMonetized ? 'APPROVED' : 'NOT_APPLIED'),
                wtppReviewedAt: wtppApp?.reviewedAt ? wtppApp.reviewedAt.toISOString() : null,
                userStanding: accountStatus,
                activeBlockingStrikesCount: activeBlockingStrikes.length,
                paymentMethodSetupStatus: 'NOT_COLLECTED_UPFRONT_RAIL_UNCONFIGURED',
                payoutMethodAvailable: false,
                paymentMethodSetupNote: 'No saved mobile money payout profile is stored upfront; disbursement destination details are only accepted when a verified payment provider rail is configured and enabled.',
            },
            policies: {
                minimumThresholdConfigured: thresholdConfigured,
                minimumThresholdCents: thresholdConfigured ? minimumThreshold.toString() : null,
                attributionPolicyConfigured,
                payoutScheduleConfigured: false,
                withdrawalFeeRuleConfigured: false,
                taxWithholdingRuleConfigured: false,
                automaticCurrencyConversionEnabled: false,
                futureUsdToRwfConverterStatus: 'NOT_IMPLEMENTED_FUTURE_FEATURE',
                unconfiguredPolicies,
                founderApprovalRequired: !attributionPolicyConfigured || !thresholdConfigured,
                policyNotice: 'Unconfigured withdrawal thresholds, fee schedules, tax withholding rules, commercial split rates, and USD-to-RWF wallet conversion are never invented or assumed. Review your position while live withdrawals await configuration.',
            },
            providers,
            paymentHistoryTotalCount: sanitizedPayments.length,
            paymentHistoryTruncated: sanitizedPayments.length > 100,
            paymentHistory: sanitizedPayments.slice(0, 100),
            paymentSummaryByStatus,
        };
    }
}
exports.CreatorFinancialStatementService = CreatorFinancialStatementService;
