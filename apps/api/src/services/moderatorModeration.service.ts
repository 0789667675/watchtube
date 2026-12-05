import { db as prisma } from '@watchtube/database';
import { recordAuditEvent } from './audit.service';
import { MODERATOR_AUDIT_ACTIONS } from './moderatorManagement.service';

export function canModeratorResolveReport(input: {
  moderatorId: string;
  role: string;
  userStatus: string;
  profileStatus: string;
  permissions: string[];
  assignedModeratorId: string | null;
  reportStatus: string;
}): boolean {
  return input.role === 'MODERATOR'
    && input.userStatus !== 'RESTRICTED'
    && input.userStatus !== 'SUSPENDED'
    && input.profileStatus === 'ACTIVE'
    && input.permissions.includes('moderation.reports.resolve')
    && input.assignedModeratorId === input.moderatorId
    && (input.reportStatus === 'OPEN' || input.reportStatus === 'UNDER_REVIEW');
}

export async function listAssignedModeratorReports(userId: string) {
  return prisma.report.findMany({
    where: {
      assignedModeratorId: userId,
      status: { in: ['OPEN', 'UNDER_REVIEW'] },
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      targetType: true,
      targetId: true,
      reason: true,
      details: true,
      status: true,
      createdAt: true,
    },
  });
}

export async function resolveAssignedModeratorReport(
  input: { userId: string; reportId: string; status: 'ACTION_TAKEN' | 'DISMISSED'; actorRole: string },
) {
  const resolvedAt = new Date();
  const report = await prisma.$transaction(async (tx) => {
    const profile = await tx.moderatorProfile.findUnique({
      where: { userId: input.userId },
      select: { status: true, permissions: true },
    });
    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { role: true, status: true },
    });
    const assignedReport = await tx.report.findUnique({
      where: { id: input.reportId },
      select: { assignedModeratorId: true, status: true },
    });
    if (
      !profile
      || !user
      || !assignedReport
      || !canModeratorResolveReport({
        moderatorId: input.userId,
        role: user.role,
        userStatus: user.status,
        profileStatus: profile.status,
        permissions: profile.permissions,
        assignedModeratorId: assignedReport.assignedModeratorId,
        reportStatus: assignedReport.status,
      })
    ) {
      throw new Error('Moderator access is inactive or this action is not assigned.');
    }

    const updated = await tx.report.updateMany({
      where: {
        id: input.reportId,
        assignedModeratorId: input.userId,
        status: { in: ['OPEN', 'UNDER_REVIEW'] },
      },
      data: { status: input.status, resolvedAt },
    });
    if (updated.count !== 1) {
      throw new Error('This report is not assigned to you or is no longer available.');
    }
    return tx.report.findUnique({
      where: { id: input.reportId },
      select: {
        id: true,
        targetType: true,
        targetId: true,
        reason: true,
        status: true,
        resolvedAt: true,
      },
    });
  });
  if (!report) throw new Error('Moderated report could not be loaded.');

  await recordAuditEvent({
    actorId: input.userId,
    actorRole: input.actorRole,
    action: MODERATOR_AUDIT_ACTIONS.reportResolved,
    targetResource: 'REPORT',
    targetId: input.reportId,
    metadata: { status: input.status, targetType: report.targetType },
  });
  return report;
}
