import crypto from 'node:crypto';
import { db as defaultPrisma } from '@watchtube/database';
import {
  assertMatchingCurrencies,
  DEFAULT_LEGACY_CURRENCY,
  normalizeAndValidateCurrency,
} from './currencies';
import {
  parsePositiveBigIntAmount,
  parseNonNegativeBigIntAmount,
  WalletLedgerService,
} from './ledger.service';
import {
  getFinancialSchemaCapabilities,
  LEGACY_ESCROW_HOLD_SELECT,
} from './schemaCapabilities';

export type EscrowStatusValue =
  | 'HELD'
  | 'RELEASED_TO_CREATOR'
  | 'TRANSFERRED_TO_CLAIMANT'
  | 'REFUNDED';

export interface EscrowHoldRecord {
  id: string;
  videoId: string;
  claimId: string;
  heldAmountCents: bigint;
  currency: string;
  status: EscrowStatusValue;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface EscrowHoldEventRecord {
  id: string;
  escrowHoldId: string;
  eventType: string;
  previousStatus: EscrowStatusValue | null;
  newStatus: EscrowStatusValue;
  amountDeltaCents: bigint;
  heldAfterCents: bigint;
  currency: string;
  actorId: string | null;
  actorRole: string | null;
  referenceId: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface EscrowActorContext {
  actorId?: string;
  actorRole?: string;
}

export class EscrowLifecycleError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code = 'ESCROW_LIFECYCLE_ERROR', statusCode = 400) {
    super(message);
    this.name = 'EscrowLifecycleError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function mapEscrowHoldRow(row: any, hasCurrencyColumn = true): EscrowHoldRecord {
  return {
    id: row.id,
    videoId: row.videoId,
    claimId: row.claimId,
    heldAmountCents: BigInt(row.heldAmountCents ?? 0),
    currency: hasCurrencyColumn
      ? normalizeAndValidateCurrency(row.currency || DEFAULT_LEGACY_CURRENCY)
      : DEFAULT_LEGACY_CURRENCY,
    status: row.status as EscrowStatusValue,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt ?? null,
  };
}

function mapEscrowEventRow(row: any): EscrowHoldEventRecord {
  return {
    id: row.id,
    escrowHoldId: row.escrowHoldId,
    eventType: row.eventType,
    previousStatus: (row.previousStatus as EscrowStatusValue | null) ?? null,
    newStatus: row.newStatus as EscrowStatusValue,
    amountDeltaCents: BigInt(row.amountDeltaCents ?? 0),
    heldAfterCents: BigInt(row.heldAfterCents ?? 0),
    currency: normalizeAndValidateCurrency(row.currency || DEFAULT_LEGACY_CURRENCY),
    actorId: row.actorId ?? null,
    actorRole: row.actorRole ?? null,
    referenceId: row.referenceId ?? null,
    reason: row.reason ?? null,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt,
  };
}

/**
 * Persistent, transaction-safe EscrowHold lifecycle manager with append-only
 * `EscrowHoldEvent` audit logging and legacy unmigrated DB compatibility.
 */
export class EscrowLifecycleService {
  constructor(
    private readonly prismaClient: any = defaultPrisma,
    private readonly ledger?: WalletLedgerService,
  ) {}

  async createHold(input: {
    videoId: string;
    claimId: string;
    initialHeldAmountCents?: bigint;
    currency?: string;
    actor?: EscrowActorContext;
    referenceId?: string;
    reason?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ hold: EscrowHoldRecord; duplicate: boolean }> {
    const initialHeld = parseNonNegativeBigIntAmount(
      input.initialHeldAmountCents ?? 0n,
      'initialHeldAmountCents',
    );
    const currency = normalizeAndValidateCurrency(input.currency || DEFAULT_LEGACY_CURRENCY);
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);

    return this.prismaClient.$transaction(async (tx: any) => {
      const existing = await tx.escrowHold.findUnique({
        where: { claimId: input.claimId },
        ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
      });

      if (existing) {
        const mapped = mapEscrowHoldRow(existing, caps.hasEscrowCurrency);
        assertMatchingCurrencies(currency, mapped.currency, 'escrow creation');
        return { hold: mapped, duplicate: true };
      }

      const id = crypto.randomUUID();
      let created: any;

      if (!caps.hasEscrowCurrency && typeof tx.$executeRaw === 'function') {
        await tx.$executeRaw`
          INSERT INTO "EscrowHold" ("id", "videoId", "claimId", "heldAmountCents", "status", "createdAt")
          VALUES (${id}::uuid, ${input.videoId}::uuid, ${input.claimId}::uuid, ${initialHeld}, 'HELD'::"EscrowStatus", NOW())
        `;
        created = await tx.escrowHold.findUnique({
          where: { id },
          select: LEGACY_ESCROW_HOLD_SELECT,
        });
      } else {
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

  async accrueHoldAmount(input: {
    claimId: string;
    amountDeltaCents: bigint;
    currency: string;
    actor?: EscrowActorContext;
    referenceId?: string;
    reason?: string;
    metadata?: Record<string, unknown>;
  }): Promise<EscrowHoldRecord> {
    const delta = parsePositiveBigIntAmount(input.amountDeltaCents, 'amountDeltaCents');
    const currency = normalizeAndValidateCurrency(input.currency);
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);

    return this.prismaClient.$transaction(async (tx: any) => {
      const existing = await tx.escrowHold.findUnique({
        where: { claimId: input.claimId },
        ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
      });

      if (!existing) {
        throw new EscrowLifecycleError(
          `Escrow hold for claim "${input.claimId}" not found.`,
          'ESCROW_HOLD_NOT_FOUND',
          404,
        );
      }

      const mapped = mapEscrowHoldRow(existing, caps.hasEscrowCurrency);
      if (mapped.status !== 'HELD') {
        throw new EscrowLifecycleError(
          `Cannot accrue escrow hold for claim "${input.claimId}" because hold is already ${mapped.status}.`,
          'ESCROW_ALREADY_RESOLVED',
          409,
        );
      }

      assertMatchingCurrencies(currency, mapped.currency, 'escrow amount accrual');
      const nextHeld = mapped.heldAmountCents + delta;

      const updated = await tx.escrowHold.update({
        where: { id: mapped.id },
        data: { heldAmountCents: nextHeld },
        ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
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

  async resolveHold(input: {
    claimId: string;
    decision: 'RELEASED_TO_CREATOR' | 'TRANSFERRED_TO_CLAIMANT' | 'REFUNDED';
    channelId?: string;
    amountCents?: bigint;
    expectedCurrency?: string;
    actor: EscrowActorContext;
    reason: string;
    referenceId?: string;
    metadata?: Record<string, unknown>;
    /**
     * When true (default), resolving a non-zero release to creator requires
     * a verified escrow:hold ledger entry or explicit verified allocation source.
     */
    requireVerifiedLedgerHoldForNonZeroRelease?: boolean;
  }): Promise<EscrowHoldRecord> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new EscrowLifecycleError('Resolution reason is required.', 'INVALID_RESOLUTION_REASON', 400);
    }

    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const preCheckSelect = {
      ...LEGACY_ESCROW_HOLD_SELECT,
      ...(caps.hasEscrowCurrency ? { currency: true } : {}),
      video: { select: { channelId: true } },
    };
    const existingPreCheck = await this.prismaClient.escrowHold.findUnique({
      where: { claimId: input.claimId },
      select: preCheckSelect,
    });
    if (!existingPreCheck) {
      throw new EscrowLifecycleError(
        `Escrow hold for claim "${input.claimId}" not found.`,
        'ESCROW_HOLD_NOT_FOUND',
        404,
      );
    }

    const ownerChannelId = (existingPreCheck as any).video?.channelId as string | undefined;
    if (input.channelId && ownerChannelId && ownerChannelId !== input.channelId) {
      throw new EscrowLifecycleError(
        `Escrow hold for claim "${input.claimId}" belongs to a different creator channel.`,
        'ESCROW_CHANNEL_MISMATCH',
        403,
      );
    }

    const preMapped = mapEscrowHoldRow(existingPreCheck, caps.hasEscrowCurrency);
    if (preMapped.status !== 'HELD') {
      throw new EscrowLifecycleError(
        `Escrow hold for claim "${input.claimId}" is already resolved (${preMapped.status}).`,
        'ESCROW_ALREADY_RESOLVED',
        409,
      );
    }

    if (input.expectedCurrency) {
      assertMatchingCurrencies(input.expectedCurrency, preMapped.currency, 'escrow resolution');
    }

    if (input.amountCents !== undefined) {
      const requestedAmount = parsePositiveBigIntAmount(input.amountCents, 'amountCents');
      if (requestedAmount !== preMapped.heldAmountCents) {
        throw new EscrowLifecycleError(
          `Partial escrow resolution is not supported (${requestedAmount.toString()} requested vs ${preMapped.heldAmountCents.toString()} held ${preMapped.currency}).`,
          'ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED',
          400,
        );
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
        if ((existingHoldTx as any).channelId && (existingHoldTx as any).channelId !== effectiveChannelId) {
          throw new EscrowLifecycleError(
            `Ledger hold "${holdRef}" belongs to a different creator channel.`,
            'ESCROW_CHANNEL_MISMATCH',
            403,
          );
        }
        const holdTxCurrency = normalizeAndValidateCurrency((existingHoldTx as any).currency || DEFAULT_LEGACY_CURRENCY);
        assertMatchingCurrencies(holdTxCurrency, preMapped.currency, 'escrow ledger synchronization');

        if ((existingHoldTx as any).amountCents !== undefined) {
          const rawLedgerAmt = BigInt((existingHoldTx as any).amountCents);
          const absLedgerAmt = rawLedgerAmt < 0n ? -rawLedgerAmt : rawLedgerAmt;
          if (absLedgerAmt !== preMapped.heldAmountCents) {
            throw new EscrowLifecycleError(
              `Escrow hold amount (${preMapped.heldAmountCents.toString()} ${preMapped.currency}) does not match ledger HOLD (${absLedgerAmt.toString()} ${holdTxCurrency}).`,
              'ESCROW_AMOUNT_MISMATCH',
              409,
            );
          }
        }

        if (input.decision === 'RELEASED_TO_CREATOR') {
          await this.ledger.releaseEscrowHold({
            channelId: effectiveChannelId,
            claimId: input.claimId,
            amountCents: preMapped.heldAmountCents,
            currency: preMapped.currency,
          });
        } else {
          await this.ledger.forfeitEscrowHold({
            channelId: effectiveChannelId,
            claimId: input.claimId,
            currency: preMapped.currency,
          });
        }
      } else if (
        input.decision === 'RELEASED_TO_CREATOR'
        && input.requireVerifiedLedgerHoldForNonZeroRelease !== false
      ) {
        throw new EscrowLifecycleError(
          'Escrow settlement is unavailable until held amounts have a verified ledger hold or attribution release source.',
          'UNVERIFIED_ESCROW_SOURCE',
          501,
        );
      }
    } else if (
      preMapped.heldAmountCents > 0n
      && input.decision === 'RELEASED_TO_CREATOR'
      && input.requireVerifiedLedgerHoldForNonZeroRelease !== false
    ) {
      throw new EscrowLifecycleError(
        'Escrow settlement is unavailable until held amounts have a verified ledger hold or attribution release source.',
        'UNVERIFIED_ESCROW_SOURCE',
        501,
      );
    }

    return this.prismaClient.$transaction(async (tx: any) => {
      const current = await tx.escrowHold.findUnique({
        where: { claimId: input.claimId },
        ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
      });
      if (!current) {
        throw new EscrowLifecycleError(
          `Escrow hold for claim "${input.claimId}" not found.`,
          'ESCROW_HOLD_NOT_FOUND',
          404,
        );
      }
      const mapped = mapEscrowHoldRow(current, caps.hasEscrowCurrency);
      if (mapped.status !== 'HELD') {
        throw new EscrowLifecycleError(
          `Escrow hold for claim "${input.claimId}" is already resolved (${mapped.status}).`,
          'ESCROW_ALREADY_RESOLVED',
          409,
        );
      }

      const resolvedAt = new Date();
      let updated: any;
      if (typeof tx.escrowHold.updateMany === 'function') {
        const casResult = await tx.escrowHold.updateMany({
          where: { id: mapped.id, status: 'HELD' },
          data: {
            status: input.decision,
            resolvedAt,
          },
        });
        if (!casResult || Number(casResult.count ?? 0) === 0) {
          throw new EscrowLifecycleError(
            `Escrow hold for claim "${input.claimId}" was concurrently resolved.`,
            'ESCROW_ALREADY_RESOLVED',
            409,
          );
        }
        updated = await tx.escrowHold.findUnique({
          where: { id: mapped.id },
          ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
        });
      } else {
        updated = await tx.escrowHold.update({
          where: { id: mapped.id },
          data: {
            status: input.decision,
            resolvedAt,
          },
          ...(caps.hasEscrowCurrency ? {} : { select: LEGACY_ESCROW_HOLD_SELECT }),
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

  private async attachHistoryEvents(rows: any[], caps: Awaited<ReturnType<typeof getFinancialSchemaCapabilities>>) {
    const holdIds = rows.map((r: any) => r.id);
    const eventsByHoldId = new Map<string, EscrowHoldEventRecord[]>();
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

    return rows.map((row: any) => {
      const mapped = mapEscrowHoldRow(row, caps.hasEscrowCurrency);
      return {
        ...mapped,
        videoTitle: row.video?.title ?? undefined,
        events: eventsByHoldId.get(mapped.id) ?? [],
      };
    });
  }

  async getHoldHistory(escrowHoldId: string): Promise<EscrowHoldEventRecord[]> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    if (!caps.hasEscrowHoldEventTable || !this.prismaClient.escrowHoldEvent) {
      return [];
    }
    const rows = await this.prismaClient.escrowHoldEvent.findMany({
      where: { escrowHoldId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapEscrowEventRow);
  }

  async getHoldByIdWithHistory(input: {
    escrowHoldId: string;
    channelId?: string;
  }): Promise<(EscrowHoldRecord & { videoTitle?: string; events: EscrowHoldEventRecord[] }) | null> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const selectFields: Record<string, unknown> = {
      ...LEGACY_ESCROW_HOLD_SELECT,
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
      if (!row) return null;
      const [withEvents] = await this.attachHistoryEvents([row], caps);
      return withEvents ?? null;
    }

    const all = await this.listHoldsWithHistory({ channelId: input.channelId, limit: null });
    return all.find((h) => h.id === input.escrowHoldId) ?? null;
  }

  async getHoldByClaimIdWithHistory(input: {
    claimId: string;
    channelId?: string;
  }): Promise<(EscrowHoldRecord & { videoTitle?: string; events: EscrowHoldEventRecord[] }) | null> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const selectFields: Record<string, unknown> = {
      ...LEGACY_ESCROW_HOLD_SELECT,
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
      if (!row) return null;
      const [withEvents] = await this.attachHistoryEvents([row], caps);
      return withEvents ?? null;
    }

    const all = await this.listHoldsWithHistory({ channelId: input.channelId, limit: null });
    return all.find((h) => h.claimId === input.claimId) ?? null;
  }

  async listHoldsWithHistory(options: {
    status?: EscrowStatusValue;
    currency?: string;
    channelId?: string;
    limit?: number | null;
  } = {}): Promise<Array<EscrowHoldRecord & { videoTitle?: string; events: EscrowHoldEventRecord[] }>> {
    const caps = await getFinancialSchemaCapabilities(this.prismaClient);
    const limit = options.limit === null
      ? undefined
      : Math.min(5000, Math.max(1, Math.trunc(options.limit ?? 50)));

    const where: Record<string, unknown> = {};
    if (options.status) where.status = options.status;
    if (options.channelId) where.video = { channelId: options.channelId };
    if (options.currency && caps.hasEscrowCurrency) {
      where.currency = normalizeAndValidateCurrency(options.currency);
    }

    const selectFields: Record<string, unknown> = {
      ...LEGACY_ESCROW_HOLD_SELECT,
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
      const targetCurr = normalizeAndValidateCurrency(options.currency);
      return out.filter((item: EscrowHoldRecord) => item.currency === targetCurr);
    }
    return out;
  }
}
