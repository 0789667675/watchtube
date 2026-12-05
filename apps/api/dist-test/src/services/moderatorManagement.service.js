"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODERATOR_AUDIT_ACTIONS = exports.MODERATOR_PERMISSIONS = void 0;
exports.isModeratorInvitationValid = isModeratorInvitationValid;
exports.inviteModerator = inviteModerator;
exports.listModerators = listModerators;
exports.listModeratorInvitations = listModeratorInvitations;
exports.verifyModeratorInvitation = verifyModeratorInvitation;
exports.acceptModeratorInvitation = acceptModeratorInvitation;
exports.revokeModeratorInvitation = revokeModeratorInvitation;
exports.resendModeratorInvitation = resendModeratorInvitation;
exports.updateModeratorAssignment = updateModeratorAssignment;
exports.updateModeratorPermissions = updateModeratorPermissions;
exports.assignModeratorWorkload = assignModeratorWorkload;
exports.suspendModerator = suspendModerator;
exports.restoreModerator = restoreModerator;
exports.revokeModeratorSessions = revokeModeratorSessions;
exports.revokeModerator = revokeModerator;
exports.listModeratorAuditEvents = listModeratorAuditEvents;
const node_crypto_1 = __importDefault(require("node:crypto"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const database_1 = require("@watchtube/database");
const audit_service_1 = require("./audit.service");
const adminManagement_service_1 = require("./adminManagement.service");
exports.MODERATOR_PERMISSIONS = [
    'moderation.reports.view',
    'moderation.reports.resolve',
];
exports.MODERATOR_AUDIT_ACTIONS = {
    invitationCreated: 'MODERATOR_INVITATION_CREATED',
    invitationAccepted: 'MODERATOR_INVITATION_ACCEPTED',
    created: 'MODERATOR_CREATED',
    invitationRevoked: 'MODERATOR_INVITATION_REVOKED',
    invitationResent: 'MODERATOR_INVITATION_RESENT',
    assignmentUpdated: 'MODERATOR_ASSIGNMENT_UPDATED',
    permissionsUpdated: 'MODERATOR_PERMISSIONS_UPDATED',
    workloadAssigned: 'MODERATOR_WORKLOAD_ASSIGNED',
    suspended: 'MODERATOR_SUSPENDED',
    restored: 'MODERATOR_RESTORED',
    sessionsRevoked: 'MODERATOR_SESSIONS_REVOKED',
    revoked: 'MODERATOR_REVOKED',
    reportResolved: 'MODERATOR_REPORT_RESOLVED',
};
const INVITATION_LIFETIME_MS = 48 * 60 * 60 * 1000;
function normalizedEmail(email) {
    return email.trim().toLowerCase();
}
function validateAssignment(assignment) {
    const normalized = assignment.trim();
    if (normalized.length < 3 || normalized.length > 200) {
        throw new Error('Assignment must be between 3 and 200 characters.');
    }
    return normalized;
}
function validateList(values, label) {
    const normalized = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
    if (normalized.length > 20 || normalized.some((value) => value.length > 100)) {
        throw new Error(`${label} must contain at most 20 entries of 100 characters or fewer.`);
    }
    return normalized;
}
function validatePermissions(permissions) {
    const normalized = validateList(permissions, 'Permissions');
    if (normalized.some((permission) => !exports.MODERATOR_PERMISSIONS.includes(permission))) {
        throw new Error('One or more requested moderator permissions are not allowed.');
    }
    return normalized;
}
function invitationExpiry() {
    return new Date(Date.now() + INVITATION_LIFETIME_MS);
}
function createRawToken() {
    return node_crypto_1.default.randomBytes(32).toString('hex');
}
function isModeratorInvitationValid(status, expiresAt, now = new Date()) {
    return status === 'PENDING' && expiresAt > now;
}
async function inviteModerator(input) {
    const email = normalizedEmail(input.email);
    const assignment = validateAssignment(input.assignment);
    const responsibilities = validateList(input.responsibilities, 'Responsibilities');
    const permissions = validatePermissions(input.permissions);
    if (await database_1.db.user.findUnique({ where: { email }, select: { id: true } })) {
        throw new Error('An account already exists for this email. Use a new individual email for a moderator invitation.');
    }
    const pendingInvitation = await database_1.db.moderatorInvitation.findFirst({
        where: { email, status: 'PENDING', expiresAt: { gt: new Date() } },
        select: { id: true },
    });
    if (pendingInvitation) {
        throw new Error('An active moderator invitation already exists for this email.');
    }
    const rawToken = createRawToken();
    const expiresAt = invitationExpiry();
    const invitation = await database_1.db.moderatorInvitation.create({
        data: {
            email,
            assignment,
            responsibilities,
            permissions,
            tokenHash: (0, adminManagement_service_1.hashToken)(rawToken),
            invitedById: input.invitedById,
            expiresAt,
        },
        select: {
            id: true,
            email: true,
            assignment: true,
            responsibilities: true,
            permissions: true,
            status: true,
            expiresAt: true,
            createdAt: true,
        },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId: input.invitedById,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.invitationCreated,
        targetResource: 'MODERATOR_INVITATION',
        targetId: invitation.id,
        metadata: {
            email,
            assignment,
            responsibilities,
            permissions,
            expiresAt: expiresAt.toISOString(),
        },
    });
    return { invitation, inviteToken: rawToken };
}
async function listModerators() {
    const profiles = await database_1.db.moderatorProfile.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
            id: true,
            userId: true,
            status: true,
            assignment: true,
            responsibilities: true,
            permissions: true,
            createdAt: true,
            updatedAt: true,
            user: {
                select: {
                    id: true,
                    email: true,
                    status: true,
                    createdAt: true,
                },
            },
        },
    });
    return Promise.all(profiles.map(async (profile) => ({
        ...profile,
        user: {
            ...profile.user,
            _count: {
                assignedModeratorReports: await database_1.db.report.count({
                    where: {
                        assignedModeratorId: profile.userId,
                        status: { in: ['OPEN', 'UNDER_REVIEW'] },
                    },
                }),
            },
        },
    })));
}
async function listModeratorInvitations() {
    return database_1.db.moderatorInvitation.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
            id: true,
            email: true,
            assignment: true,
            responsibilities: true,
            permissions: true,
            status: true,
            expiresAt: true,
            createdAt: true,
            invitedBy: { select: { id: true, email: true } },
            acceptedBy: { select: { id: true, email: true } },
        },
    });
}
async function verifyModeratorInvitation(token) {
    const invitation = await database_1.db.moderatorInvitation.findUnique({
        where: { tokenHash: (0, adminManagement_service_1.hashToken)(token) },
        select: {
            id: true,
            email: true,
            assignment: true,
            responsibilities: true,
            status: true,
            expiresAt: true,
            invitedBy: { select: { email: true } },
        },
    });
    if (!invitation)
        return { valid: false, error: 'Invalid or unknown invitation token.' };
    if (!isModeratorInvitationValid(invitation.status, invitation.expiresAt)) {
        if (invitation.status !== 'PENDING') {
            return { valid: false, error: `This invitation has already been ${invitation.status.toLowerCase()}.` };
        }
        return { valid: false, error: 'This invitation has expired. Ask the Founder to issue a fresh invitation.' };
    }
    return {
        valid: true,
        invitation: {
            id: invitation.id,
            email: invitation.email,
            assignment: invitation.assignment,
            responsibilities: invitation.responsibilities,
            invitedByEmail: invitation.invitedBy.email,
            expiresAt: invitation.expiresAt,
        },
    };
}
async function acceptModeratorInvitation(input) {
    if (!input.token || input.password.length < 8) {
        throw new Error('A valid invitation token and password of at least 8 characters are required.');
    }
    const tokenHash = (0, adminManagement_service_1.hashToken)(input.token);
    const passwordHash = await bcryptjs_1.default.hash(input.password, 10);
    const acceptedAt = new Date();
    const result = await database_1.db.$transaction(async (tx) => {
        const invitation = await tx.moderatorInvitation.findUnique({ where: { tokenHash } });
        if (!invitation || !isModeratorInvitationValid(invitation.status, invitation.expiresAt, acceptedAt)) {
            throw new Error('This moderator invitation is invalid, expired, or already used.');
        }
        const user = await tx.user.create({
            data: {
                email: invitation.email,
                passwordHash,
                role: 'MODERATOR',
                status: 'GOOD_STANDING',
            },
            select: { id: true, email: true, role: true },
        });
        const profile = await tx.moderatorProfile.create({
            data: {
                userId: user.id,
                status: 'ACTIVE',
                assignment: invitation.assignment,
                responsibilities: invitation.responsibilities,
                permissions: invitation.permissions,
            },
            select: { id: true },
        });
        const updatedInvitation = await tx.moderatorInvitation.updateMany({
            where: {
                id: invitation.id,
                status: 'PENDING',
                expiresAt: { gt: acceptedAt },
            },
            data: { status: 'ACCEPTED', acceptedById: user.id },
        });
        if (updatedInvitation.count !== 1) {
            throw new Error('This moderator invitation has already been accepted or expired.');
        }
        return { user, profile, invitation };
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId: result.user.id,
        actorRole: 'MODERATOR',
        action: exports.MODERATOR_AUDIT_ACTIONS.invitationAccepted,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: result.user.id,
        metadata: {
            email: result.user.email,
            assignment: result.invitation.assignment,
            responsibilities: result.invitation.responsibilities,
        },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId: result.user.id,
        actorRole: 'MODERATOR',
        action: exports.MODERATOR_AUDIT_ACTIONS.created,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: result.user.id,
        metadata: { profileId: result.profile.id, email: result.user.email },
    });
    return { userId: result.user.id, email: result.user.email, role: result.user.role };
}
async function revokeModeratorInvitation(invitationId, actorId) {
    const invitation = await database_1.db.moderatorInvitation.findUnique({ where: { id: invitationId } });
    if (!invitation || invitation.status !== 'PENDING') {
        throw new Error('A pending moderator invitation was not found.');
    }
    const updated = await database_1.db.moderatorInvitation.update({
        where: { id: invitationId },
        data: { status: 'REVOKED' },
        select: { id: true, email: true, status: true },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.invitationRevoked,
        targetResource: 'MODERATOR_INVITATION',
        targetId: invitationId,
        metadata: { email: invitation.email },
    });
    return updated;
}
async function resendModeratorInvitation(invitationId, actorId) {
    const invitation = await database_1.db.moderatorInvitation.findUnique({ where: { id: invitationId } });
    if (!invitation || invitation.status === 'ACCEPTED' || invitation.status === 'REVOKED') {
        throw new Error('This moderator invitation cannot be resent.');
    }
    const rawToken = createRawToken();
    const updated = await database_1.db.moderatorInvitation.update({
        where: { id: invitationId },
        data: {
            tokenHash: (0, adminManagement_service_1.hashToken)(rawToken),
            status: 'PENDING',
            expiresAt: invitationExpiry(),
        },
        select: {
            id: true,
            email: true,
            assignment: true,
            status: true,
            expiresAt: true,
        },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.invitationResent,
        targetResource: 'MODERATOR_INVITATION',
        targetId: invitationId,
        metadata: { email: invitation.email },
    });
    return { invitation: updated, inviteToken: rawToken };
}
async function findManageableModerator(userId) {
    const profile = await database_1.db.moderatorProfile.findUnique({
        where: { userId },
        select: { id: true, userId: true, status: true, assignment: true, responsibilities: true, permissions: true },
    });
    if (!profile || profile.status === 'REVOKED') {
        throw new Error('Active moderator account not found.');
    }
    return profile;
}
const prismaLifecycleRepository = {
    async findProfile(userId) {
        return database_1.db.moderatorProfile.findUnique({
            where: { userId },
            select: { id: true, userId: true, status: true, assignment: true },
        });
    },
    async suspend(userId, revokedAt) {
        return database_1.db.$transaction(async (tx) => {
            const user = await tx.user.update({
                where: { id: userId },
                data: { status: 'SUSPENDED' },
                select: { email: true },
            });
            await tx.moderatorProfile.update({
                where: { userId },
                data: { status: 'SUSPENDED' },
            });
            const sessions = await tx.authSession.updateMany({
                where: { userId, revokedAt: null },
                data: { revokedAt },
            });
            const reports = await tx.report.updateMany({
                where: { assignedModeratorId: userId, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
                data: { assignedModeratorId: null },
            });
            return { email: user.email, revokedSessionCount: sessions.count, unassignedReportCount: reports.count };
        });
    },
    async restore(userId) {
        await database_1.db.$transaction(async (tx) => {
            await tx.user.update({ where: { id: userId }, data: { status: 'GOOD_STANDING' } });
            await tx.moderatorProfile.update({
                where: { userId },
                data: { status: 'ACTIVE' },
            });
        });
    },
    async revokeSessions(userId, revokedAt) {
        const result = await database_1.db.authSession.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt },
        });
        return result.count;
    },
    async revoke(userId, revokedAt) {
        return database_1.db.$transaction(async (tx) => {
            const user = await tx.user.update({
                where: { id: userId },
                data: { role: 'USER', status: 'GOOD_STANDING' },
                select: { email: true },
            });
            await tx.moderatorProfile.update({
                where: { userId },
                data: { status: 'REVOKED', permissions: [], responsibilities: [] },
            });
            const sessions = await tx.authSession.updateMany({
                where: { userId, revokedAt: null },
                data: { revokedAt },
            });
            const reports = await tx.report.updateMany({
                where: { assignedModeratorId: userId },
                data: { assignedModeratorId: null },
            });
            return { email: user.email, revokedSessionCount: sessions.count, unassignedReportCount: reports.count };
        });
    },
};
async function findLifecycleModerator(userId, repository) {
    const profile = await repository.findProfile(userId);
    if (!profile || profile.status === 'REVOKED') {
        throw new Error('Active moderator account not found.');
    }
    return profile;
}
async function updateModeratorAssignment(userId, input, actorId) {
    const current = await findManageableModerator(userId);
    const assignment = validateAssignment(input.assignment);
    const responsibilities = validateList(input.responsibilities, 'Responsibilities');
    const updated = await database_1.db.moderatorProfile.update({
        where: { userId },
        data: { assignment, responsibilities },
        select: { id: true, userId: true, assignment: true, responsibilities: true, permissions: true, status: true },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.assignmentUpdated,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: {
            previousAssignment: current.assignment,
            assignment,
            previousResponsibilities: current.responsibilities,
            responsibilities,
        },
    });
    return updated;
}
async function updateModeratorPermissions(userId, permissions, actorId) {
    const current = await findManageableModerator(userId);
    const safePermissions = validatePermissions(permissions);
    const updated = await database_1.db.moderatorProfile.update({
        where: { userId },
        data: { permissions: safePermissions },
        select: { id: true, userId: true, assignment: true, responsibilities: true, permissions: true, status: true },
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.permissionsUpdated,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: { previousPermissions: current.permissions, permissions: safePermissions },
    });
    return updated;
}
async function assignModeratorWorkload(userId, reportIds, actorId) {
    const profile = await findManageableModerator(userId);
    if (profile.status !== 'ACTIVE') {
        throw new Error('Only active moderators can receive workload assignments.');
    }
    const uniqueReportIds = [...new Set(reportIds)];
    if (uniqueReportIds.length > 100)
        throw new Error('A moderator workload may contain at most 100 reports.');
    const assignedCount = await database_1.db.$transaction(async (tx) => {
        const currentReports = uniqueReportIds.length
            ? await tx.report.findMany({
                where: { id: { in: uniqueReportIds } },
                select: { id: true, status: true },
            })
            : [];
        if (currentReports.length !== uniqueReportIds.length
            || currentReports.some((report) => report.status !== 'OPEN' && report.status !== 'UNDER_REVIEW')) {
            throw new Error('Only existing open or under-review reports can be assigned.');
        }
        await tx.report.updateMany({
            where: {
                assignedModeratorId: userId,
                ...(uniqueReportIds.length ? { id: { notIn: uniqueReportIds } } : {}),
            },
            data: { assignedModeratorId: null },
        });
        if (!uniqueReportIds.length)
            return 0;
        const assigned = await tx.report.updateMany({
            where: {
                id: { in: uniqueReportIds },
                status: { in: ['OPEN', 'UNDER_REVIEW'] },
            },
            data: { assignedModeratorId: userId },
        });
        if (assigned.count !== uniqueReportIds.length) {
            throw new Error('The requested workload changed while it was being assigned. Retry the update.');
        }
        return assigned.count;
    });
    await (0, audit_service_1.recordAuditEvent)({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.workloadAssigned,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: { profileId: profile.id, reportIds: uniqueReportIds, assignedCount },
    });
    return { userId, reportIds: uniqueReportIds, assignedCount };
}
async function suspendModerator(userId, actorId, reason, dependencies = {}) {
    const repository = dependencies.repository ?? prismaLifecycleRepository;
    const audit = dependencies.audit ?? audit_service_1.recordAuditEvent;
    const profile = await findLifecycleModerator(userId, repository);
    if (profile.status === 'SUSPENDED')
        throw new Error('Moderator is already suspended.');
    const outcome = await repository.suspend(userId, new Date());
    await audit({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.suspended,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: { email: outcome.email, reason, revokedSessionCount: outcome.revokedSessionCount, unassignedReportCount: outcome.unassignedReportCount },
    });
    return { userId, status: 'SUSPENDED', ...outcome };
}
async function restoreModerator(userId, actorId, dependencies = {}) {
    const repository = dependencies.repository ?? prismaLifecycleRepository;
    const audit = dependencies.audit ?? audit_service_1.recordAuditEvent;
    const profile = await findLifecycleModerator(userId, repository);
    if (profile.status !== 'SUSPENDED')
        throw new Error('Moderator is not suspended.');
    await repository.restore(userId);
    const updated = { userId, status: 'ACTIVE' };
    await audit({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.restored,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: { previousStatus: 'SUSPENDED' },
    });
    return updated;
}
async function revokeModeratorSessions(userId, actorId, dependencies = {}) {
    const repository = dependencies.repository ?? prismaLifecycleRepository;
    const audit = dependencies.audit ?? audit_service_1.recordAuditEvent;
    const profile = await findLifecycleModerator(userId, repository);
    const revokedSessionCount = await repository.revokeSessions(userId, new Date());
    await audit({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.sessionsRevoked,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: { profileId: profile.id, revokedSessionCount },
    });
    return { userId, revokedSessionCount };
}
async function revokeModerator(userId, actorId, reason, dependencies = {}) {
    const repository = dependencies.repository ?? prismaLifecycleRepository;
    const audit = dependencies.audit ?? audit_service_1.recordAuditEvent;
    const profile = await findLifecycleModerator(userId, repository);
    const outcome = await repository.revoke(userId, new Date());
    await audit({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: exports.MODERATOR_AUDIT_ACTIONS.revoked,
        targetResource: 'MODERATOR_ACCOUNT',
        targetId: userId,
        metadata: {
            email: outcome.email,
            reason,
            previousAssignment: profile.assignment,
            revokedSessionCount: outcome.revokedSessionCount,
            unassignedReportCount: outcome.unassignedReportCount,
        },
    });
    return { userId, status: 'REVOKED', ...outcome };
}
async function listModeratorAuditEvents(userId) {
    return database_1.db.adminAuditLog.findMany({
        where: { targetResource: 'MODERATOR_ACCOUNT', targetId: userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
            action: true,
            outcome: true,
            metadata: true,
            createdAt: true,
            actor: { select: { id: true, email: true } },
        },
    });
}
