import crypto from 'node:crypto';
import type { Request } from 'express';
import { db as prisma } from '@watchtube/database';
import { recordAuditEvent } from './audit.service';
import { emitPlatformEvent } from './notifications';

export type WtppDecision = 'APPROVED' | 'REJECTED';
export type WtppStatus = 'NOT_APPLIED' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface WtppReviewOutcome {
  id: string;
  status: WtppDecision;
  reviewerNotes: string | null;
  reviewedAt: Date | null;
  channelId: string;
  channelName?: string;
  creatorUserId?: string;
}

/**
 * Applies a manual WTP decision only while the application is still PENDING.
 * Eligibility remains a reviewer decision; there is no automatic threshold gate.
 */
export async function reviewWtppApplication(input: {
  applicationId: string;
  status: WtppDecision;
  reviewerNotes: string | null;
  reviewerId?: string;
  reviewerRole?: string;
  req?: Request;
}): Promise<WtppReviewOutcome | null> {
  const outcome = await prisma.$transaction(async (transaction) => {
    const reviewedAt = new Date();
    const updated = await transaction.wtppApplication.updateMany({
      where: { id: input.applicationId, status: 'PENDING' },
      data: { status: input.status, reviewerNotes: input.reviewerNotes, reviewedAt },
    });
    if (updated.count !== 1) return null;

    const application = await transaction.wtppApplication.findUnique({
      where: { id: input.applicationId },
      select: {
        id: true,
        channelId: true,
        reviewerNotes: true,
        reviewedAt: true,
        channel: { select: { userId: true, name: true } },
      },
    });
    if (!application) return null;

    await transaction.channel.update({
      where: { id: application.channelId },
      data: { isMonetized: input.status === 'APPROVED' },
    });

    return {
      id: application.id,
      status: input.status,
      reviewerNotes: application.reviewerNotes,
      reviewedAt: application.reviewedAt,
      channelId: application.channelId,
      channelName: application.channel?.name,
      creatorUserId: application.channel?.userId,
    } satisfies WtppReviewOutcome;
  });

  if (!outcome) return null;

  if (outcome.creatorUserId) {
    void emitPlatformEvent({
      eventId: crypto.randomUUID(),
      eventType: input.status === 'APPROVED' ? 'WTPP_APPLICATION_APPROVED' : 'WTPP_APPLICATION_REJECTED',
      userId: outcome.creatorUserId,
      channelId: outcome.channelId,
      channelName: outcome.channelName || 'Your Channel',
      applicationId: outcome.id,
      reviewerNotes: outcome.reviewerNotes,
      timestamp: new Date(),
    });
  }

  if (input.reviewerId) {
    await recordAuditEvent({
      actorId: input.reviewerId,
      actorRole: input.reviewerRole || 'ADMIN',
      action: input.status === 'APPROVED' ? 'WTPP_APPLICATION_APPROVED' : 'WTPP_APPLICATION_REJECTED',
      targetResource: 'WTPP_APPLICATION',
      targetId: outcome.id,
      outcome: 'SUCCESS',
      metadata: {
        status: input.status,
        reviewerNotes: outcome.reviewerNotes,
        channelId: outcome.channelId,
        channelName: outcome.channelName,
      },
      req: input.req,
    });
  }

  return outcome;
}

export interface WtppOversightApplication {
  id: string;
  status: WtppStatus;
  channelWatchHours: number;
  subscriberCount: number;
  submittedAt: Date;
  reviewedAt: Date | null;
  reviewerNotes: string | null;
  hasTaxId: boolean;
  hasNationalId: boolean;
  channel: {
    id: string;
    name: string;
    handle: string;
    userId: string;
    isMonetized: boolean;
  };
  history: Array<{
    id: string;
    action: string;
    actorRole: string;
    actorEmail: string | null;
    outcome: string;
    metadata: unknown;
    createdAt: Date;
  }>;
}

export interface WtppOversightResult {
  applications: WtppOversightApplication[];
  counts: Record<WtppStatus, number>;
}

const STATUS_ORDER: WtppStatus[] = ['NOT_APPLIED', 'PENDING', 'APPROVED', 'REJECTED'];

/**
 * Founder-only global WTP oversight: every status plus immutable decision history.
 * Sensitive tax/national identifiers are reduced to presence flags.
 */
export async function listWtppOversight(status?: string): Promise<WtppOversightResult> {
  const selectedStatus = STATUS_ORDER.includes(status as WtppStatus)
    ? status as WtppStatus
    : undefined;

  const [applications, grouped] = await Promise.all([
    prisma.wtppApplication.findMany({
      where: selectedStatus ? { status: selectedStatus } : undefined,
      orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
      include: {
        channel: {
          select: {
            id: true,
            name: true,
            handle: true,
            userId: true,
            isMonetized: true,
          },
        },
      },
    }),
    prisma.wtppApplication.groupBy({
      by: ['status'],
      _count: { _all: true },
    }),
  ]);

  const counts = Object.fromEntries(STATUS_ORDER.map((key) => [key, 0])) as Record<WtppStatus, number>;
  for (const row of grouped as Array<{ status: WtppStatus; _count: { _all: number } }>) {
    counts[row.status] = row._count._all;
  }

  const applicationIds = applications.map((application) => application.id);
  const auditRows = applicationIds.length === 0
    ? []
    : await prisma.adminAuditLog.findMany({
      where: {
        targetResource: 'WTPP_APPLICATION',
        targetId: { in: applicationIds },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
      include: { actor: { select: { email: true } } },
    });

  const historyByApplication = new Map<string, WtppOversightApplication['history']>();
  for (const row of auditRows) {
    if (!row.targetId) continue;
    const entries = historyByApplication.get(row.targetId) ?? [];
    entries.push({
      id: row.id,
      action: row.action,
      actorRole: row.actorRole,
      actorEmail: row.actor?.email ?? null,
      outcome: row.outcome,
      metadata: row.metadata,
      createdAt: row.createdAt,
    });
    historyByApplication.set(row.targetId, entries);
  }

  return {
    counts,
    applications: applications.map((application) => ({
      id: application.id,
      status: application.status,
      channelWatchHours: application.channelWatchHours,
      subscriberCount: application.subscriberCount,
      submittedAt: application.submittedAt,
      reviewedAt: application.reviewedAt,
      reviewerNotes: application.reviewerNotes,
      hasTaxId: Boolean(application.taxId),
      hasNationalId: Boolean(application.nationalIdOrPassport),
      channel: application.channel,
      history: historyByApplication.get(application.id) ?? [],
    })),
  };
}
