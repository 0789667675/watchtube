"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PrismaProviderSettlementRepository = exports.VALID_SETTLEMENT_TRANSITIONS = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const database_1 = require("@watchtube/database");
const currencies_1 = require("../finance/currencies");
const schemaCapabilities_1 = require("../finance/schemaCapabilities");
const providerSettlement_types_1 = require("./providerSettlement.types");
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
exports.VALID_SETTLEMENT_TRANSITIONS = {
    ESTIMATED: new Set(['CONFIRMED', 'PAYMENT_INITIATED', 'PARTIAL_RECEIVED', 'FUNDS_RECEIVED', 'CONVERTED', 'DISPUTED']),
    CONFIRMED: new Set(['PAYMENT_INITIATED', 'PARTIAL_RECEIVED', 'FUNDS_RECEIVED', 'CONVERTED', 'DISPUTED']),
    PAYMENT_INITIATED: new Set(['PARTIAL_RECEIVED', 'FUNDS_RECEIVED', 'CONVERTED', 'DISPUTED']),
    PARTIAL_RECEIVED: new Set(['PARTIAL_RECEIVED', 'FUNDS_RECEIVED', 'CONVERTED', 'DISPUTED']),
    FUNDS_RECEIVED: new Set(['ALLOCATION_READY', 'ALLOCATED', 'DISPUTED']),
    CONVERTED: new Set(['ALLOCATION_READY', 'ALLOCATED', 'DISPUTED']),
    ALLOCATION_READY: new Set(['ALLOCATED', 'DISPUTED']),
    DISPUTED: new Set(['CONFIRMED', 'FUNDS_RECEIVED', 'CONVERTED', 'ALLOCATION_READY']),
    ALLOCATED: new Set([]),
};
function sanitizeJsonValue(value) {
    if (typeof value === 'bigint')
        return value.toString();
    if (value instanceof Date)
        return value.toISOString();
    if (Array.isArray(value))
        return value.map(sanitizeJsonValue);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) {
                out[k] = sanitizeJsonValue(v);
            }
        }
        return out;
    }
    return value;
}
function mapConversionRow(row) {
    return {
        conversionId: row.id,
        sourceCurrency: row.sourceCurrency,
        sourceAmountUnits: BigInt(row.sourceAmountUnits),
        destinationCurrency: row.destinationCurrency,
        destinationAmountUnits: BigInt(row.destinationAmountUnits),
        actualExchangeRate: row.actualExchangeRate,
        rateNumerator: BigInt(row.rateNumerator),
        rateDenominator: BigInt(row.rateDenominator),
        rateDirection: row.rateDirection,
        conversionTimestamp: row.conversionTimestamp instanceof Date ? row.conversionTimestamp : new Date(row.conversionTimestamp),
        conversionSource: row.conversionSource,
        conversionFeeUnits: BigInt(row.conversionFeeUnits ?? 0),
        conversionFeeCurrency: row.conversionFeeCurrency,
        externalTransactionRef: row.externalTransactionRef,
        supportingEvidenceRef: row.supportingEvidenceRef,
        createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
    };
}
function mapSettlementRow(row) {
    const latestConv = Array.isArray(row.conversions) && row.conversions.length > 0
        ? mapConversionRow(row.conversions[0])
        : row.actualConversion;
    return {
        settlementId: row.id,
        provider: row.provider,
        providerAccountRef: row.providerAccountRef ?? '',
        providerSettlementRef: row.providerSettlementRef,
        periodMonth: row.periodMonth,
        originalSettlementCurrency: row.settlementCurrency ?? row.originalSettlementCurrency,
        reportedGrossRevenueUnits: BigInt(row.reportedGrossRevenueUnits),
        providerFeeUnits: BigInt(row.providerFeeUnits ?? 0),
        providerFeeCurrency: row.providerFeeCurrency ?? row.settlementCurrency ?? row.originalSettlementCurrency,
        invalidTrafficDeductionUnits: BigInt(row.invalidTrafficDeductionUnits ?? 0),
        otherDeductionUnits: BigInt(row.otherDeductionUnits ?? 0),
        netSettlementAmountUnits: BigInt(row.netSettlementAmountUnits),
        settlementStatus: row.settlementStatus,
        reconciliationStatus: (row.reconciliationStatus ?? 'UNRECONCILED'),
        conversionStatus: (row.conversionStatus ?? 'NOT_REQUIRED'),
        reportedAt: row.reportedAt ?? undefined,
        confirmedAt: row.confirmedAt ?? undefined,
        expectedPaymentDate: row.expectedPaymentDate ?? undefined,
        settlementDate: row.settlementDate ?? undefined,
        actualReceivedAmountUnits: row.actualReceivedAmountUnits !== undefined && row.actualReceivedAmountUnits !== null
            ? BigInt(row.actualReceivedAmountUnits)
            : undefined,
        actualReceivedCurrency: row.actualReceivedCurrency ?? undefined,
        actualReceivedAt: row.actualReceivedAt ?? undefined,
        bankReference: row.bankReference ?? undefined,
        actualConversion: latestConv,
        supportingEvidenceRef: row.supportingEvidenceRef ?? undefined,
        discrepancyAmountUnits: row.discrepancyAmountUnits !== undefined && row.discrepancyAmountUnits !== null
            ? BigInt(row.discrepancyAmountUnits)
            : 0n,
        discrepancyNotes: row.discrepancyNotes ?? undefined,
        importMetadata: row.importMetadata ?? undefined,
        notes: row.notes ?? undefined,
        createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
        updatedAt: row.updatedAt instanceof Date ? row.updatedAt : row.updatedAt ? new Date(row.updatedAt) : undefined,
    };
}
function isUniqueConstraintViolation(err) {
    return err?.code === 'P2002';
}
function isMissingRelationError(err) {
    return err?.code === 'P2021' || err?.code === 'P2022';
}
/**
 * Persistent PostgreSQL / Prisma repository for multi-currency advertising settlements,
 * actual currency conversions, and immutable settlement audit events.
 */
class PrismaProviderSettlementRepository {
    prismaClient;
    constructor(prismaClient = database_1.db) {
        this.prismaClient = prismaClient;
    }
    async ensureSchemaReady() {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        if (!caps.hasProviderSettlementTable || !caps.hasActualCurrencyConversionTable) {
            throw new providerSettlement_types_1.MigrationRequiredError();
        }
    }
    async hasEventTable() {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        return caps.hasProviderSettlementEventTable;
    }
    settlementsMatchFinancially(existing, incoming) {
        return (existing.originalSettlementCurrency === incoming.originalSettlementCurrency &&
            existing.reportedGrossRevenueUnits === incoming.reportedGrossRevenueUnits &&
            existing.providerFeeUnits === incoming.providerFeeUnits &&
            (existing.providerFeeCurrency || existing.originalSettlementCurrency) ===
                (incoming.providerFeeCurrency || incoming.originalSettlementCurrency) &&
            existing.invalidTrafficDeductionUnits === incoming.invalidTrafficDeductionUnits &&
            (existing.otherDeductionUnits ?? 0n) === (incoming.otherDeductionUnits ?? 0n));
    }
    async findSettlementById(id) {
        await this.ensureSchemaReady();
        if (!UUID_REGEX.test(id)) {
            return null;
        }
        try {
            const row = await this.prismaClient.providerSettlement.findUnique({
                where: { id },
                include: {
                    conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
                },
            });
            return row ? mapSettlementRow(row) : null;
        }
        catch (err) {
            if (isMissingRelationError(err))
                throw new providerSettlement_types_1.MigrationRequiredError();
            throw err;
        }
    }
    async findSettlementByRef(provider, periodMonth, providerSettlementRef, providerAccountRef = '') {
        await this.ensureSchemaReady();
        try {
            const row = await this.prismaClient.providerSettlement.findUnique({
                where: {
                    provider_providerAccountRef_periodMonth_providerSettlementRef: {
                        provider,
                        providerAccountRef: providerAccountRef || '',
                        periodMonth,
                        providerSettlementRef,
                    },
                },
                include: {
                    conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
                },
            });
            return row ? mapSettlementRow(row) : null;
        }
        catch (err) {
            if (isMissingRelationError(err))
                throw new providerSettlement_types_1.MigrationRequiredError();
            throw err;
        }
    }
    async saveSettlement(settlement, actor) {
        const res = await this.ingestSettlementIdempotent(settlement, actor);
        return res.settlement;
    }
    async ingestSettlementIdempotent(settlement, actor) {
        await this.ensureSchemaReady();
        const canLogEvent = await this.hasEventTable();
        const normCurr = (0, currencies_1.normalizeAndValidateCurrency)(settlement.originalSettlementCurrency);
        const normFeeCurr = (0, currencies_1.normalizeAndValidateCurrency)(settlement.providerFeeCurrency || normCurr);
        const normAcct = (settlement.providerAccountRef || '').trim();
        try {
            const created = await this.prismaClient.$transaction(async (tx) => {
                const persisted = await tx.providerSettlement.create({
                    data: {
                        id: UUID_REGEX.test(settlement.settlementId) ? settlement.settlementId : node_crypto_1.default.randomUUID(),
                        provider: settlement.provider,
                        providerAccountRef: normAcct,
                        providerSettlementRef: settlement.providerSettlementRef,
                        periodMonth: settlement.periodMonth,
                        settlementCurrency: normCurr,
                        reportedGrossRevenueUnits: settlement.reportedGrossRevenueUnits,
                        providerFeeUnits: settlement.providerFeeUnits,
                        providerFeeCurrency: normFeeCurr,
                        invalidTrafficDeductionUnits: settlement.invalidTrafficDeductionUnits,
                        otherDeductionUnits: settlement.otherDeductionUnits ?? 0n,
                        netSettlementAmountUnits: settlement.netSettlementAmountUnits,
                        settlementStatus: settlement.settlementStatus,
                        reconciliationStatus: settlement.reconciliationStatus ?? 'UNRECONCILED',
                        conversionStatus: settlement.conversionStatus ?? 'NOT_REQUIRED',
                        reportedAt: settlement.reportedAt ?? new Date(),
                        confirmedAt: settlement.confirmedAt ?? null,
                        expectedPaymentDate: settlement.expectedPaymentDate ?? null,
                        settlementDate: settlement.settlementDate ?? null,
                        actualReceivedAmountUnits: settlement.actualReceivedAmountUnits ?? null,
                        actualReceivedCurrency: settlement.actualReceivedCurrency ?? null,
                        actualReceivedAt: settlement.actualReceivedAt ?? null,
                        bankReference: settlement.bankReference ?? null,
                        supportingEvidenceRef: settlement.supportingEvidenceRef ?? null,
                        discrepancyAmountUnits: settlement.discrepancyAmountUnits ?? 0n,
                        discrepancyNotes: settlement.discrepancyNotes ?? null,
                        importMetadata: settlement.importMetadata ? sanitizeJsonValue(settlement.importMetadata) : null,
                        notes: settlement.notes ?? null,
                    },
                    include: {
                        conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
                    },
                });
                if (canLogEvent && tx.providerSettlementEvent) {
                    await tx.providerSettlementEvent.create({
                        data: {
                            settlementId: persisted.id,
                            eventType: 'IMPORTED',
                            previousStatus: null,
                            newStatus: persisted.settlementStatus,
                            actorId: actor?.actorId && UUID_REGEX.test(actor.actorId) ? actor.actorId : null,
                            actorRole: actor?.actorRole ?? null,
                            reason: 'Initial provider settlement report ingested',
                            payload: sanitizeJsonValue({
                                provider: persisted.provider,
                                providerAccountRef: normAcct,
                                providerSettlementRef: persisted.providerSettlementRef,
                                periodMonth: persisted.periodMonth,
                                settlementCurrency: normCurr,
                                reportedGrossRevenueUnits: persisted.reportedGrossRevenueUnits,
                                providerFeeUnits: persisted.providerFeeUnits,
                                invalidTrafficDeductionUnits: persisted.invalidTrafficDeductionUnits,
                                otherDeductionUnits: persisted.otherDeductionUnits,
                                netSettlementAmountUnits: persisted.netSettlementAmountUnits,
                            }),
                        },
                    });
                }
                return mapSettlementRow(persisted);
            });
            return { settlement: created, idempotentReplay: false };
        }
        catch (err) {
            if (isMissingRelationError(err)) {
                throw new providerSettlement_types_1.MigrationRequiredError();
            }
            if (!isUniqueConstraintViolation(err)) {
                throw err;
            }
            // Concurrent duplicate race cleanly resolved against authoritative DB record
            const existing = await this.findSettlementByRef(settlement.provider, settlement.periodMonth, settlement.providerSettlementRef, normAcct);
            if (!existing) {
                throw err;
            }
            if (!this.settlementsMatchFinancially(existing, settlement)) {
                if (canLogEvent) {
                    await this.appendSettlementEvent({
                        settlementId: existing.settlementId,
                        eventType: 'CONFLICT_REJECTED',
                        previousStatus: existing.settlementStatus,
                        newStatus: existing.settlementStatus,
                        actorId: actor?.actorId && UUID_REGEX.test(actor.actorId) ? actor.actorId : null,
                        actorRole: actor?.actorRole ?? null,
                        reason: `Conflicting duplicate settlement import for "${settlement.providerSettlementRef}" rejected without overwriting original financial data.`,
                        payload: sanitizeJsonValue({
                            incomingCurrency: normCurr,
                            incomingGrossUnits: settlement.reportedGrossRevenueUnits,
                            incomingFeeUnits: settlement.providerFeeUnits,
                            incomingIvtUnits: settlement.invalidTrafficDeductionUnits,
                            existingCurrency: existing.originalSettlementCurrency,
                            existingGrossUnits: existing.reportedGrossRevenueUnits,
                        }),
                    });
                }
                throw new providerSettlement_types_1.ProviderSettlementError(`Settlement "${settlement.providerSettlementRef}" already exists with different financial amounts.`, 'IDEMPOTENCY_CONFLICT', 409);
            }
            return { settlement: existing, idempotentReplay: true };
        }
    }
    async updateSettlementStatus(id, status, updates) {
        return this.applyLifecycleUpdate(id, {
            newStatus: status,
            updates,
            conversionRecord: updates?.actualConversion,
            eventType: status === 'ALLOCATED' ? 'ALLOCATED' : 'STATUS_TRANSITION',
        });
    }
    async applyLifecycleUpdate(id, params) {
        await this.ensureSchemaReady();
        if (!UUID_REGEX.test(id)) {
            throw new providerSettlement_types_1.ProviderSettlementError(`Settlement "${id}" not found.`, 'SETTLEMENT_NOT_FOUND', 404);
        }
        const canLogEvent = await this.hasEventTable();
        return this.prismaClient.$transaction(async (tx) => {
            if (typeof tx.$queryRaw === 'function') {
                await tx.$queryRaw `SELECT "id" FROM "ProviderSettlement" WHERE "id" = ${id}::uuid FOR UPDATE`;
            }
            const existingRow = await tx.providerSettlement.findUnique({
                where: { id },
                include: { conversions: { orderBy: { createdAt: 'desc' }, take: 1 } },
            });
            if (!existingRow) {
                throw new providerSettlement_types_1.ProviderSettlementError(`Settlement "${id}" not found.`, 'SETTLEMENT_NOT_FOUND', 404);
            }
            const currentStatus = existingRow.settlementStatus;
            if (params.fromStatuses && !params.fromStatuses.includes(currentStatus)) {
                throw new providerSettlement_types_1.ProviderSettlementError(`Settlement "${id}" transition from "${currentStatus}" to "${params.newStatus}" is not permitted from current state.`, 'INVALID_SETTLEMENT_TRANSITION', 409);
            }
            const allowedTargets = exports.VALID_SETTLEMENT_TRANSITIONS[currentStatus];
            if (params.newStatus !== currentStatus &&
                (!allowedTargets || !allowedTargets.has(params.newStatus))) {
                throw new providerSettlement_types_1.ProviderSettlementError(`Invalid settlement status transition from "${currentStatus}" to "${params.newStatus}".`, 'INVALID_SETTLEMENT_TRANSITION', 409);
            }
            const u = params.updates ?? {};
            const data = {
                settlementStatus: params.newStatus,
            };
            if (u.reportedGrossRevenueUnits !== undefined)
                data.reportedGrossRevenueUnits = u.reportedGrossRevenueUnits;
            if (u.providerFeeUnits !== undefined)
                data.providerFeeUnits = u.providerFeeUnits;
            if (u.invalidTrafficDeductionUnits !== undefined)
                data.invalidTrafficDeductionUnits = u.invalidTrafficDeductionUnits;
            if (u.otherDeductionUnits !== undefined)
                data.otherDeductionUnits = u.otherDeductionUnits;
            if (u.netSettlementAmountUnits !== undefined)
                data.netSettlementAmountUnits = u.netSettlementAmountUnits;
            if (u.reconciliationStatus !== undefined)
                data.reconciliationStatus = u.reconciliationStatus;
            if (u.conversionStatus !== undefined)
                data.conversionStatus = u.conversionStatus;
            if (u.confirmedAt !== undefined)
                data.confirmedAt = u.confirmedAt;
            if (u.expectedPaymentDate !== undefined)
                data.expectedPaymentDate = u.expectedPaymentDate;
            if (u.settlementDate !== undefined)
                data.settlementDate = u.settlementDate;
            if (u.actualReceivedAmountUnits !== undefined)
                data.actualReceivedAmountUnits = u.actualReceivedAmountUnits;
            if (u.actualReceivedCurrency !== undefined) {
                data.actualReceivedCurrency = (0, currencies_1.normalizeAndValidateCurrency)(u.actualReceivedCurrency);
            }
            if (u.actualReceivedAt !== undefined)
                data.actualReceivedAt = u.actualReceivedAt;
            if (u.bankReference !== undefined)
                data.bankReference = u.bankReference;
            if (u.supportingEvidenceRef !== undefined)
                data.supportingEvidenceRef = u.supportingEvidenceRef;
            if (u.discrepancyAmountUnits !== undefined)
                data.discrepancyAmountUnits = u.discrepancyAmountUnits;
            if (u.discrepancyNotes !== undefined)
                data.discrepancyNotes = u.discrepancyNotes;
            if (u.notes !== undefined)
                data.notes = u.notes;
            if (params.conversionRecord) {
                await tx.actualCurrencyConversion.create({
                    data: {
                        id: UUID_REGEX.test(params.conversionRecord.conversionId)
                            ? params.conversionRecord.conversionId
                            : node_crypto_1.default.randomUUID(),
                        settlementId: id,
                        sourceCurrency: (0, currencies_1.normalizeAndValidateCurrency)(params.conversionRecord.sourceCurrency),
                        sourceAmountUnits: params.conversionRecord.sourceAmountUnits,
                        destinationCurrency: (0, currencies_1.normalizeAndValidateCurrency)(params.conversionRecord.destinationCurrency),
                        destinationAmountUnits: params.conversionRecord.destinationAmountUnits,
                        actualExchangeRate: params.conversionRecord.actualExchangeRate,
                        rateNumerator: params.conversionRecord.rateNumerator,
                        rateDenominator: params.conversionRecord.rateDenominator,
                        rateDirection: params.conversionRecord.rateDirection,
                        conversionTimestamp: params.conversionRecord.conversionTimestamp,
                        conversionSource: params.conversionRecord.conversionSource,
                        conversionFeeUnits: params.conversionRecord.conversionFeeUnits,
                        conversionFeeCurrency: (0, currencies_1.normalizeAndValidateCurrency)(params.conversionRecord.conversionFeeCurrency),
                        externalTransactionRef: params.conversionRecord.externalTransactionRef,
                        supportingEvidenceRef: params.conversionRecord.supportingEvidenceRef,
                        verificationStatus: params.conversionRecord.verificationStatus ?? 'VERIFIED',
                        notes: params.conversionRecord.notes ?? null,
                    },
                });
            }
            const updatedRow = await tx.providerSettlement.update({
                where: { id },
                data,
                include: {
                    conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
                },
            });
            if (canLogEvent && tx.providerSettlementEvent) {
                await tx.providerSettlementEvent.create({
                    data: {
                        settlementId: id,
                        eventType: params.eventType,
                        previousStatus: currentStatus,
                        newStatus: params.newStatus,
                        actorId: params.actor?.actorId && UUID_REGEX.test(params.actor.actorId) ? params.actor.actorId : null,
                        actorRole: params.actor?.actorRole ?? null,
                        reason: params.reason ?? null,
                        payload: params.eventPayload ? sanitizeJsonValue(params.eventPayload) : null,
                    },
                });
            }
            return mapSettlementRow(updatedRow);
        });
    }
    async appendSettlementEvent(event) {
        await this.ensureSchemaReady();
        if (!(await this.hasEventTable())) {
            throw new providerSettlement_types_1.MigrationRequiredError('ProviderSettlementEvent table has not been migrated yet.');
        }
        const created = await this.prismaClient.providerSettlementEvent.create({
            data: {
                settlementId: event.settlementId,
                eventType: event.eventType,
                previousStatus: event.previousStatus,
                newStatus: event.newStatus,
                actorId: event.actorId,
                actorRole: event.actorRole,
                reason: event.reason,
                payload: event.payload ? sanitizeJsonValue(event.payload) : null,
            },
        });
        return {
            ...created,
            payload: created.payload ?? null,
        };
    }
    async listSettlementEvents(settlementId) {
        await this.ensureSchemaReady();
        if (!UUID_REGEX.test(settlementId) || !(await this.hasEventTable())) {
            return [];
        }
        const rows = await this.prismaClient.providerSettlementEvent.findMany({
            where: { settlementId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        return rows.map((row) => ({
            id: row.id,
            settlementId: row.settlementId,
            eventType: row.eventType,
            previousStatus: row.previousStatus ?? null,
            newStatus: row.newStatus ?? null,
            actorId: row.actorId ?? null,
            actorRole: row.actorRole ?? null,
            reason: row.reason ?? null,
            payload: row.payload ?? null,
            createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
        }));
    }
    buildWhereClause(filters) {
        const where = {};
        if (filters?.provider)
            where.provider = filters.provider;
        if (filters?.providerAccountRef !== undefined)
            where.providerAccountRef = filters.providerAccountRef;
        if (filters?.periodMonth)
            where.periodMonth = filters.periodMonth;
        if (filters?.settlementCurrency) {
            where.settlementCurrency = (0, currencies_1.normalizeAndValidateCurrency)(filters.settlementCurrency);
        }
        if (filters?.settlementStatus)
            where.settlementStatus = filters.settlementStatus;
        if (filters?.reconciliationStatus)
            where.reconciliationStatus = filters.reconciliationStatus;
        if (filters?.fromDate || filters?.toDate) {
            where.createdAt = {
                ...(filters.fromDate ? { gte: filters.fromDate } : {}),
                ...(filters.toDate ? { lte: filters.toDate } : {}),
            };
        }
        return where;
    }
    async listSettlements(filters) {
        await this.ensureSchemaReady();
        const where = this.buildWhereClause(filters);
        const take = Math.min(100, Math.max(1, Math.trunc(filters?.limit ?? 100)));
        const rows = await this.prismaClient.providerSettlement.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take,
            include: {
                conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
            },
        });
        return rows.map(mapSettlementRow);
    }
    async listSettlementsPaginated(filters = {}) {
        await this.ensureSchemaReady();
        const where = this.buildWhereClause(filters);
        const page = Math.max(1, Math.trunc(filters.page ?? 1));
        const limit = Math.min(100, Math.max(1, Math.trunc(filters.limit ?? 20)));
        const skip = (page - 1) * limit;
        const [total, rows] = await Promise.all([
            this.prismaClient.providerSettlement.count({ where }),
            this.prismaClient.providerSettlement.findMany({
                where,
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                skip,
                take: limit,
                include: {
                    conversions: { orderBy: { createdAt: 'desc' }, take: 1 },
                },
            }),
        ]);
        return {
            items: rows.map(mapSettlementRow),
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
}
exports.PrismaProviderSettlementRepository = PrismaProviderSettlementRepository;
