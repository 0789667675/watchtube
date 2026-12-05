"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.canModeratorResolveReport = canModeratorResolveReport;
exports.listAssignedModeratorReports = listAssignedModeratorReports;
exports.resolveAssignedModeratorReport = resolveAssignedModeratorReport;
const database_1 = require("@watchtube/database");
const audit_service_1 = require("./audit.service");
const moderatorManagement_service_1 = require("./moderatorManagement.service");
function canModeratorResolveReport(input) {
    return input.role === 'MODERATOR'
        && input.userStatus !== 'RESTRICTED'
        && input.userStatus !== 'SUSPENDED'
        && input.profileStatus === 'ACTIVE'
        && input.permissions.includes('moderation.reports.resolve')
        && input.assignedModeratorId === input.moderatorId
        && (input.reportStatus === 'OPEN' || input.reportStatus === 'UNDER_REVIEW');
}
async function listAssignedModeratorReports(userId) {
    return database_1.db.report.findMany({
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
async function resolveAssignedModeratorReport(input) {
    const resolvedAt = new Date();
    const report = await database_1.db.$transaction(async (tx) => {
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
        if (!profile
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
            })) {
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
    if (!report)
        throw new Error('Moderated report could not be loaded.');
    await (0, audit_service_1.recordAuditEvent)({
        actorId: input.userId,
        actorRole: input.actorRole,
        action: moderatorManagement_service_1.MODERATOR_AUDIT_ACTIONS.reportResolved,
        targetResource: 'REPORT',
        targetId: input.reportId,
        metadata: { status: input.status, targetType: report.targetType },
    });
    return report;
}
