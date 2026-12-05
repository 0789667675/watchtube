"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EscrowLifecycleService = exports.EscrowLifecycleError = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const database_1 = require("@watchtube/database");
const currencies_1 = require("./currencies");
const ledger_service_1 = require("./ledger.service");
const schemaCapabilities_1 = require("./schemaCapabilities");
class EscrowLifecycleError extends Error {
    code;
    statusCode;
    constructor(message, code = 'ESCROW_LIFECYCLE_ERROR', statusCode = 400) {
        super(message);
        this.name = 'EscrowLifecycleError';
        this.code = code;
        this.statusCode = statusCode;
    }
}
exports.EscrowLifecycleError = EscrowLifecycleError;
function mapEscrowHoldRow(row, hasCurrencyColumn = true) {
    return {
        id: row.id,
        videoId: row.videoId,
        claimId: row.claimId,
        heldAmountCents: BigInt(row.heldAmountCents ?? 0),
        currency: hasCurrencyColumn
            ? (0, currencies_1.normalizeAndValidateCurrency)(row.currency || currencies_1.DEFAULT_LEGACY_CURRENCY)
            : currencies_1.DEFAULT_LEGACY_CURRENCY,
        status: row.status,
        createdAt: row.createdAt,
        resolvedAt: row.resolvedAt ?? null,
    };
}
function mapEscrowEventRow(row) {
    return {
        id: row.id,
        escrowHoldId: row.escrowHoldId,
        eventType: row.eventType,
        previousStatus: row.previousStatus ?? null,
        newStatus: row.newStatus,
        amountDeltaCents: BigInt(row.amountDeltaCents ?? 0),
        heldAfterCents: BigInt(row.heldAfterCents ?? 0),
        currency: (0, currencies_1.normalizeAndValidateCurrency)(row.currency || currencies_1.DEFAULT_LEGACY_CURRENCY),
        actorId: row.actorId ?? null,
        actorRole: row.actorRole ?? null,
        referenceId: row.referenceId ?? null,
        reason: row.reason ?? null,
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
    };
}
/**
 * Persistent, transaction-safe EscrowHold lifecycle manager with append-only
 * `EscrowHoldEvent` audit logging and legacy unmigrated DB compatibility.
 */
class EscrowLifecycleService {
    prismaClient;
    ledger;
    constructor(prismaClient = database_1.db, ledger) {
        this.prismaClient = prismaClient;
        this.ledger = ledger;
    }
    async createHold(input) {
        const initialHeld = (0, ledger_service_1.parseNonNegativeBigIntAmount)(input.initialHeldAmountCents ?? 0n, 'initialHeldAmountCents');
        const currency = (0, currencies_1.normalizeAndValidateCurrency)(input.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        return this.prismaClient.$transaction(async (tx) => {
            const existing = await tx.escrowHold.findUnique({
                where: { claimId: input.claimId },
                ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
            });
            if (existing) {
                const mapped = mapEscrowHoldRow(existing, caps.hasEscrowCurrency);
                (0, currencies_1.assertMatchingCurrencies)(currency, mapped.currency, 'escrow creation');
                return { hold: mapped, duplicate: true };
            }
            const id = node_crypto_1.default.randomUUID();
            let created;
            if (!caps.hasEscrowCurrency && typeof tx.$executeRaw === 'function') {
                await tx.$executeRaw `
          INSERT INTO "EscrowHold" ("id", "videoId", "claimId", "heldAmountCents", "status", "createdAt")
          VALUES (${id}::uuid, ${input.videoId}::uuid, ${input.claimId}::uuid, ${initialHeld}, 'HELD'::"EscrowStatus", NOW())
        `;
                created = await tx.escrowHold.findUnique({
                    where: { id },
                    select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
                });
            }
            else {
                created = await tx.escrowHold.create({
                    data: {
                        id,
                        videoId: input.videoId,
                        claimId: input.claimId,
                        heldAmountCents: initialHeld,
                        currency,
                        status: 'HELD',
                    },
                });
            }
            if (caps.hasEscrowHoldEventTable && tx.escrowHoldEvent) {
                await tx.escrowHoldEvent.create({
                    data: {
                        escrowHoldId: created.id,
                        eventType: 'HOLD_CREATED',
                        previousStatus: null,
                        newStatus: 'HELD',
                        amountDeltaCents: initialHeld,
                        heldAfterCents: initialHeld,
                        currency,
                        actorId: input.actor?.actorId ?? null,
                        actorRole: input.actor?.actorRole ?? null,
                        referenceId: input.referenceId ?? `claim:${input.claimId}`,
                        reason: input.reason ?? 'Escrow hold initiated pending copyright dispute resolution.',
                        metadata: input.metadata ?? undefined,
                    },
                });
            }
            return { hold: mapEscrowHoldRow(created, caps.hasEscrowCurrency), duplicate: false };
        });
    }
    async accrueHoldAmount(input) {
        const delta = (0, ledger_service_1.parsePositiveBigIntAmount)(input.amountDeltaCents, 'amountDeltaCents');
        const currency = (0, currencies_1.normalizeAndValidateCurrency)(input.currency);
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        return this.prismaClient.$transaction(async (tx) => {
            const existing = await tx.escrowHold.findUnique({
                where: { claimId: input.claimId },
                ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
            });
            if (!existing) {
                throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" not found.`, 'ESCROW_HOLD_NOT_FOUND', 404);
            }
            const mapped = mapEscrowHoldRow(existing, caps.hasEscrowCurrency);
            if (mapped.status !== 'HELD') {
                throw new EscrowLifecycleError(`Cannot accrue escrow hold for claim "${input.claimId}" because hold is already ${mapped.status}.`, 'ESCROW_ALREADY_RESOLVED', 409);
            }
            (0, currencies_1.assertMatchingCurrencies)(currency, mapped.currency, 'escrow amount accrual');
            const nextHeld = mapped.heldAmountCents + delta;
            const updated = await tx.escrowHold.update({
                where: { id: mapped.id },
                data: { heldAmountCents: nextHeld },
                ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
            });
            if (caps.hasEscrowHoldEventTable && tx.escrowHoldEvent) {
                await tx.escrowHoldEvent.create({
                    data: {
                        escrowHoldId: mapped.id,
                        eventType: 'HOLD_AMOUNT_ADDED',
                        previousStatus: 'HELD',
                        newStatus: 'HELD',
                        amountDeltaCents: delta,
                        heldAfterCents: nextHeld,
                        currency: mapped.currency,
                        actorId: input.actor?.actorId ?? null,
                        actorRole: input.actor?.actorRole ?? null,
                        referenceId: input.referenceId ?? null,
                        reason: input.reason ?? 'Withheld verified revenue accrued to escrow hold.',
                        metadata: input.metadata ?? undefined,
                    },
                });
            }
            return mapEscrowHoldRow(updated, caps.hasEscrowCurrency);
        });
    }
    async resolveHold(input) {
        const reason = input.reason.trim();
        if (!reason) {
            throw new EscrowLifecycleError('Resolution reason is required.', 'INVALID_RESOLUTION_REASON', 400);
        }
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const preCheckSelect = {
            ...schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
            ...(caps.hasEscrowCurrency ? { currency: true } : {}),
            video: { select: { channelId: true } },
        };
        const existingPreCheck = await this.prismaClient.escrowHold.findUnique({
            where: { claimId: input.claimId },
            select: preCheckSelect,
        });
        if (!existingPreCheck) {
            throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" not found.`, 'ESCROW_HOLD_NOT_FOUND', 404);
        }
        const ownerChannelId = existingPreCheck.video?.channelId;
        if (input.channelId && ownerChannelId && ownerChannelId !== input.channelId) {
            throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" belongs to a different creator channel.`, 'ESCROW_CHANNEL_MISMATCH', 403);
        }
        const preMapped = mapEscrowHoldRow(existingPreCheck, caps.hasEscrowCurrency);
        if (preMapped.status !== 'HELD') {
            throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" is already resolved (${preMapped.status}).`, 'ESCROW_ALREADY_RESOLVED', 409);
        }
        if (input.expectedCurrency) {
            (0, currencies_1.assertMatchingCurrencies)(input.expectedCurrency, preMapped.currency, 'escrow resolution');
        }
        if (input.amountCents !== undefined) {
            const requestedAmount = (0, ledger_service_1.parsePositiveBigIntAmount)(input.amountCents, 'amountCents');
            if (requestedAmount !== preMapped.heldAmountCents) {
                throw new EscrowLifecycleError(`Partial escrow resolution is not supported (${requestedAmount.toString()} requested vs ${preMapped.heldAmountCents.toString()} held ${preMapped.currency}).`, 'ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED', 400);
            }
        }
        const effectiveChannelId = input.channelId ?? ownerChannelId;
        // Coordinate wallet ledger release/forfeit BEFORE marking DB escrow terminal if backed by a ledger HOLD
        if (this.ledger && effectiveChannelId && preMapped.heldAmountCents > 0n) {
            const holdRef = `escrow:hold:${input.claimId}`;
            const existingHoldTx = await this.prismaClient.walletTransaction.findUnique({
                where: { referenceId: holdRef },
                select: {
                    id: true,
                    channelId: true,
                    amountCents: true,
                    ...(caps.hasWalletCurrency ? { currency: true } : {}),
                },
            });
            if (existingHoldTx) {
                if (existingHoldTx.channelId && existingHoldTx.channelId !== effectiveChannelId) {
                    throw new EscrowLifecycleError(`Ledger hold "${holdRef}" belongs to a different creator channel.`, 'ESCROW_CHANNEL_MISMATCH', 403);
                }
                const holdTxCurrency = (0, currencies_1.normalizeAndValidateCurrency)(existingHoldTx.currency || currencies_1.DEFAULT_LEGACY_CURRENCY);
                (0, currencies_1.assertMatchingCurrencies)(holdTxCurrency, preMapped.currency, 'escrow ledger synchronization');
                if (existingHoldTx.amountCents !== undefined) {
                    const rawLedgerAmt = BigInt(existingHoldTx.amountCents);
                    const absLedgerAmt = rawLedgerAmt < 0n ? -rawLedgerAmt : rawLedgerAmt;
                    if (absLedgerAmt !== preMapped.heldAmountCents) {
                        throw new EscrowLifecycleError(`Escrow hold amount (${preMapped.heldAmountCents.toString()} ${preMapped.currency}) does not match ledger HOLD (${absLedgerAmt.toString()} ${holdTxCurrency}).`, 'ESCROW_AMOUNT_MISMATCH', 409);
                    }
                }
                if (input.decision === 'RELEASED_TO_CREATOR') {
                    await this.ledger.releaseEscrowHold({
                        channelId: effectiveChannelId,
                        claimId: input.claimId,
                        amountCents: preMapped.heldAmountCents,
                        currency: preMapped.currency,
                    });
                }
                else {
                    await this.ledger.forfeitEscrowHold({
                        channelId: effectiveChannelId,
                        claimId: input.claimId,
                        currency: preMapped.currency,
                    });
                }
            }
            else if (input.decision === 'RELEASED_TO_CREATOR'
                && input.requireVerifiedLedgerHoldForNonZeroRelease !== false) {
                throw new EscrowLifecycleError('Escrow settlement is unavailable until held amounts have a verified ledger hold or attribution release source.', 'UNVERIFIED_ESCROW_SOURCE', 501);
            }
        }
        else if (preMapped.heldAmountCents > 0n
            && input.decision === 'RELEASED_TO_CREATOR'
            && input.requireVerifiedLedgerHoldForNonZeroRelease !== false) {
            throw new EscrowLifecycleError('Escrow settlement is unavailable until held amounts have a verified ledger hold or attribution release source.', 'UNVERIFIED_ESCROW_SOURCE', 501);
        }
        return this.prismaClient.$transaction(async (tx) => {
            const current = await tx.escrowHold.findUnique({
                where: { claimId: input.claimId },
                ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
            });
            if (!current) {
                throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" not found.`, 'ESCROW_HOLD_NOT_FOUND', 404);
            }
            const mapped = mapEscrowHoldRow(current, caps.hasEscrowCurrency);
            if (mapped.status !== 'HELD') {
                throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" is already resolved (${mapped.status}).`, 'ESCROW_ALREADY_RESOLVED', 409);
            }
            const resolvedAt = new Date();
            let updated;
            if (typeof tx.escrowHold.updateMany === 'function') {
                const casResult = await tx.escrowHold.updateMany({
                    where: { id: mapped.id, status: 'HELD' },
                    data: {
                        status: input.decision,
                        resolvedAt,
                    },
                });
                if (!casResult || Number(casResult.count ?? 0) === 0) {
                    throw new EscrowLifecycleError(`Escrow hold for claim "${input.claimId}" was concurrently resolved.`, 'ESCROW_ALREADY_RESOLVED', 409);
                }
                updated = await tx.escrowHold.findUnique({
                    where: { id: mapped.id },
                    ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
                });
            }
            else {
                updated = await tx.escrowHold.update({
                    where: { id: mapped.id },
                    data: {
                        status: input.decision,
                        resolvedAt,
                    },
                    ...(caps.hasEscrowCurrency ? {} : { select: schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT }),
                });
            }
            if (caps.hasEscrowHoldEventTable && tx.escrowHoldEvent) {
                await tx.escrowHoldEvent.create({
                    data: {
                        escrowHoldId: mapped.id,
                        eventType: input.decision,
                        previousStatus: 'HELD',
                        newStatus: input.decision,
                        amountDeltaCents: -mapped.heldAmountCents,
                        heldAfterCents: 0n,
                        currency: mapped.currency,
                        actorId: input.actor.actorId ?? null,
                        actorRole: input.actor.actorRole ?? null,
                        referenceId: input.referenceId ?? `escrow:resolve:${input.claimId}`,
                        reason,
                        metadata: input.metadata ?? undefined,
                    },
                });
            }
            return mapEscrowHoldRow(updated, caps.hasEscrowCurrency);
        });
    }
    async attachHistoryEvents(rows, caps) {
        const holdIds = rows.map((r) => r.id);
        const eventsByHoldId = new Map();
        if (caps.hasEscrowHoldEventTable && this.prismaClient.escrowHoldEvent && holdIds.length > 0) {
            const eventRows = await this.prismaClient.escrowHoldEvent.findMany({
                where: { escrowHoldId: { in: holdIds } },
                orderBy: { createdAt: 'asc' },
            });
            for (const ev of eventRows) {
                const mapped = mapEscrowEventRow(ev);
                const list = eventsByHoldId.get(mapped.escrowHoldId) ?? [];
                list.push(mapped);
                eventsByHoldId.set(mapped.escrowHoldId, list);
            }
        }
        return rows.map((row) => {
            const mapped = mapEscrowHoldRow(row, caps.hasEscrowCurrency);
            return {
                ...mapped,
                videoTitle: row.video?.title ?? undefined,
                events: eventsByHoldId.get(mapped.id) ?? [],
            };
        });
    }
    async getHoldHistory(escrowHoldId) {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        if (!caps.hasEscrowHoldEventTable || !this.prismaClient.escrowHoldEvent) {
            return [];
        }
        const rows = await this.prismaClient.escrowHoldEvent.findMany({
            where: { escrowHoldId },
            orderBy: { createdAt: 'asc' },
        });
        return rows.map(mapEscrowEventRow);
    }
    async getHoldByIdWithHistory(input) {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const selectFields = {
            ...schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
            ...(caps.hasEscrowCurrency ? { currency: true } : {}),
            video: { select: { title: true, channelId: true } },
        };
        if (typeof this.prismaClient.escrowHold?.findFirst === 'function') {
            const row = await this.prismaClient.escrowHold.findFirst({
                where: {
                    id: input.escrowHoldId,
                    ...(input.channelId ? { video: { channelId: input.channelId } } : {}),
                },
                select: selectFields,
            });
            if (!row)
                return null;
            const [withEvents] = await this.attachHistoryEvents([row], caps);
            return withEvents ?? null;
        }
        const all = await this.listHoldsWithHistory({ channelId: input.channelId, limit: null });
        return all.find((h) => h.id === input.escrowHoldId) ?? null;
    }
    async getHoldByClaimIdWithHistory(input) {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const selectFields = {
            ...schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
            ...(caps.hasEscrowCurrency ? { currency: true } : {}),
            video: { select: { title: true, channelId: true } },
        };
        if (typeof this.prismaClient.escrowHold?.findFirst === 'function') {
            const row = await this.prismaClient.escrowHold.findFirst({
                where: {
                    claimId: input.claimId,
                    ...(input.channelId ? { video: { channelId: input.channelId } } : {}),
                },
                select: selectFields,
            });
            if (!row)
                return null;
            const [withEvents] = await this.attachHistoryEvents([row], caps);
            return withEvents ?? null;
        }
        const all = await this.listHoldsWithHistory({ channelId: input.channelId, limit: null });
        return all.find((h) => h.claimId === input.claimId) ?? null;
    }
    async listHoldsWithHistory(options = {}) {
        const caps = await (0, schemaCapabilities_1.getFinancialSchemaCapabilities)(this.prismaClient);
        const limit = options.limit === null
            ? undefined
            : Math.min(5000, Math.max(1, Math.trunc(options.limit ?? 50)));
        const where = {};
        if (options.status)
            where.status = options.status;
        if (options.channelId)
            where.video = { channelId: options.channelId };
        if (options.currency && caps.hasEscrowCurrency) {
            where.currency = (0, currencies_1.normalizeAndValidateCurrency)(options.currency);
        }
        const selectFields = {
            ...schemaCapabilities_1.LEGACY_ESCROW_HOLD_SELECT,
            ...(caps.hasEscrowCurrency ? { currency: true } : {}),
            video: { select: { title: true } },
        };
        const rows = await this.prismaClient.escrowHold.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            ...(limit !== undefined ? { take: limit } : {}),
            select: selectFields,
        });
        const out = await this.attachHistoryEvents(rows, caps);
        if (options.currency && !caps.hasEscrowCurrency) {
            const targetCurr = (0, currencies_1.normalizeAndValidateCurrency)(options.currency);
            return out.filter((item) => item.currency === targetCurr);
        }
        return out;
    }
}
exports.EscrowLifecycleService = EscrowLifecycleService;
