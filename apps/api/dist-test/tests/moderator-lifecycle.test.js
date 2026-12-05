"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const express_1 = __importDefault(require("express"));
const node_http_1 = require("node:http");
const node_test_1 = require("node:test");
const moderator_management_route_1 = require("../src/routes/moderator-management.route");
const moderator_invitation_public_route_1 = require("../src/routes/moderator-invitation-public.route");
const permissions_1 = require("../src/security/permissions");
const moderatorModeration_service_1 = require("../src/services/moderatorModeration.service");
const moderatorManagement_service_1 = require("../src/services/moderatorManagement.service");
const activeServers = [];
(0, node_test_1.afterEach)(async () => {
    while (activeServers.length) {
        const server = activeServers.pop();
        if (server)
            await new Promise((resolve) => server.close(() => resolve()));
    }
});
function mockAuth(user) {
    return (req, res, next) => {
        if (!user)
            return res.status(401).json({ error: 'Unauthorized' });
        req.user = user;
        return next();
    };
}
async function listen(app) {
    const server = (0, node_http_1.createServer)(app);
    activeServers.push(server);
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            resolve(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
        });
    });
}
(0, node_test_1.describe)('Founder-only Moderator lifecycle', () => {
    (0, node_test_1.it)('requires an authenticated Founder for every Moderator management operation', async () => {
        const managementRequests = [
            { method: 'GET', path: '/' },
            { method: 'POST', path: '/invitations', body: { email: 'mod@example.com', assignment: 'Report review' } },
            { method: 'POST', path: '/invitations/11111111-1111-4111-8111-111111111111/resend' },
            { method: 'POST', path: '/invitations/11111111-1111-4111-8111-111111111111/revoke' },
            { method: 'PATCH', path: '/22222222-2222-4222-8222-222222222222/assignment', body: {} },
            { method: 'PATCH', path: '/22222222-2222-4222-8222-222222222222/permissions', body: {} },
            { method: 'PUT', path: '/22222222-2222-4222-8222-222222222222/workload', body: {} },
            { method: 'POST', path: '/22222222-2222-4222-8222-222222222222/suspend', body: {} },
            { method: 'POST', path: '/22222222-2222-4222-8222-222222222222/restore' },
            { method: 'POST', path: '/22222222-2222-4222-8222-222222222222/sessions/revoke' },
            { method: 'POST', path: '/22222222-2222-4222-8222-222222222222/revoke', body: {} },
            { method: 'GET', path: '/22222222-2222-4222-8222-222222222222/audit' },
        ];
        for (const role of ['ADMIN', 'MODERATOR']) {
            const app = (0, express_1.default)();
            app.use(express_1.default.json());
            const admin = express_1.default.Router();
            admin.use(mockAuth({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role }));
            admin.use('/management/moderators', (0, moderator_management_route_1.createModeratorManagementRouter)());
            app.use('/api/v1/admin', admin);
            const baseUrl = await listen(app);
            for (const request of managementRequests) {
                const response = await fetch(`${baseUrl}/api/v1/admin/management/moderators${request.path}`, {
                    method: request.method,
                    headers: { 'Content-Type': 'application/json' },
                    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
                });
                strict_1.default.equal(response.status, 403, `${role} must be denied ${request.method} ${request.path}`);
            }
        }
        const app = (0, express_1.default)();
        app.use('/api/v1/admin/management/moderators', (0, moderator_management_route_1.createModeratorManagementRouter)());
        const baseUrl = await listen(app);
        const unauthenticated = await fetch(`${baseUrl}/api/v1/admin/management/moderators`);
        strict_1.default.equal(unauthenticated.status, 401);
    });
    (0, node_test_1.it)('allows the Founder to invite a moderator and update scoped permissions', async () => {
        const calls = [];
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        const admin = express_1.default.Router();
        admin.use(mockAuth({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'SUPER_ADMIN' }));
        admin.use('/management/moderators', (0, moderator_management_route_1.createModeratorManagementRouter)({
            listModerators: async () => [],
            listModeratorInvitations: async () => [],
            inviteModerator: async (input) => {
                calls.push(`invite:${input.invitedById}:${input.email}`);
                return {
                    invitation: {
                        id: 'invitation-id',
                        email: input.email,
                        status: 'PENDING',
                        createdAt: new Date(),
                        expiresAt: new Date(Date.now() + 60_000),
                        assignment: input.assignment,
                        permissions: input.permissions,
                        responsibilities: input.responsibilities,
                    },
                    inviteToken: 'one-time-token',
                };
            },
            updateModeratorPermissions: async (userId, permissions, actorId) => {
                calls.push(`permissions:${actorId}:${userId}:${permissions.join(',')}`);
                return {
                    id: 'profile-id',
                    userId,
                    permissions,
                    assignment: 'Community report review',
                    responsibilities: ['Review abuse reports'],
                    status: 'ACTIVE',
                };
            },
        }));
        app.use('/api/v1/admin', admin);
        const baseUrl = await listen(app);
        const list = await fetch(`${baseUrl}/api/v1/admin/management/moderators`);
        strict_1.default.equal(list.status, 200);
        strict_1.default.deepEqual(await list.json(), { moderators: [], invitations: [] });
        const invite = await fetch(`${baseUrl}/api/v1/admin/management/moderators/invitations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: 'mod@example.com',
                assignment: 'Community report review',
                responsibilities: ['Review abuse reports'],
                permissions: ['moderation.reports.view'],
            }),
        });
        strict_1.default.equal(invite.status, 201);
        strict_1.default.equal((await invite.json()).inviteToken, 'one-time-token');
        const permissions = await fetch(`${baseUrl}/api/v1/admin/management/moderators/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/permissions`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ permissions: ['moderation.reports.view', 'moderation.reports.resolve'] }),
        });
        strict_1.default.equal(permissions.status, 200);
        strict_1.default.deepEqual(calls, [
            'invite:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:mod@example.com',
            'permissions:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:moderation.reports.view,moderation.reports.resolve',
        ]);
    });
    (0, node_test_1.it)('grants only active moderators their explicit permissions and no inherited roles', () => {
        const active = {
            role: 'MODERATOR',
            status: 'GOOD_STANDING',
            moderatorStatus: 'ACTIVE',
            permissions: ['moderation.reports.view'],
        };
        strict_1.default.equal((0, permissions_1.hasPermission)(active, 'moderation.reports.view'), true);
        strict_1.default.equal((0, permissions_1.hasPermission)(active, 'moderation.reports.resolve'), false);
        strict_1.default.equal((0, permissions_1.hasPermission)(active, 'creator_support.view'), false);
        strict_1.default.equal((0, permissions_1.hasPermission)(active, 'finance.manage_payouts'), false);
        strict_1.default.equal((0, permissions_1.hasPermission)({ ...active, moderatorStatus: 'SUSPENDED' }, 'moderation.reports.view'), false);
        strict_1.default.equal((0, permissions_1.hasPermission)({ ...active, moderatorStatus: undefined }, 'moderation.reports.view'), false);
    });
    (0, node_test_1.it)('allows report resolution only for an active, authorized moderator assigned to an open report', () => {
        const assigned = {
            moderatorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            role: 'MODERATOR',
            userStatus: 'GOOD_STANDING',
            profileStatus: 'ACTIVE',
            permissions: ['moderation.reports.resolve'],
            assignedModeratorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            reportStatus: 'OPEN',
        };
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)(assigned), true);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, assignedModeratorId: null }), false);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, assignedModeratorId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }), false);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, profileStatus: 'SUSPENDED' }), false);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, permissions: ['moderation.reports.view'] }), false);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, reportStatus: 'DISMISSED' }), false);
        strict_1.default.equal((0, moderatorModeration_service_1.canModeratorResolveReport)({ ...assigned, role: 'ADMIN' }), false);
    });
    (0, node_test_1.it)('suspends, restores, revokes sessions, and permanently revokes moderator access with audit events', async () => {
        let profileStatus = 'ACTIVE';
        let role = 'MODERATOR';
        let userStatus = 'GOOD_STANDING';
        let activeSessions = 3;
        const auditActions = [];
        const repository = {
            async findProfile(userId) {
                return { id: 'profile-1', userId, status: profileStatus, assignment: 'Report review' };
            },
            async suspend() {
                profileStatus = 'SUSPENDED';
                userStatus = 'SUSPENDED';
                const revokedSessionCount = activeSessions;
                activeSessions = 0;
                return { email: 'mod@example.com', revokedSessionCount, unassignedReportCount: 2 };
            },
            async restore() {
                profileStatus = 'ACTIVE';
                userStatus = 'GOOD_STANDING';
            },
            async revokeSessions() {
                const revokedSessionCount = activeSessions;
                activeSessions = 0;
                return revokedSessionCount;
            },
            async revoke() {
                profileStatus = 'REVOKED';
                role = 'USER';
                userStatus = 'GOOD_STANDING';
                const revokedSessionCount = activeSessions;
                activeSessions = 0;
                return { email: 'mod@example.com', revokedSessionCount, unassignedReportCount: 1 };
            },
        };
        const dependencies = {
            repository,
            audit: async (event) => { auditActions.push(event.action); },
        };
        const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const suspended = await (0, moderatorManagement_service_1.suspendModerator)(userId, 'founder-id', 'Policy breach', dependencies);
        strict_1.default.equal(suspended.status, 'SUSPENDED');
        strict_1.default.equal(suspended.revokedSessionCount, 3);
        strict_1.default.equal(profileStatus, 'SUSPENDED');
        strict_1.default.equal(userStatus, 'SUSPENDED');
        await (0, moderatorManagement_service_1.restoreModerator)(userId, 'founder-id', dependencies);
        strict_1.default.equal(profileStatus, 'ACTIVE');
        strict_1.default.equal(userStatus, 'GOOD_STANDING');
        activeSessions = 2;
        const sessions = await (0, moderatorManagement_service_1.revokeModeratorSessions)(userId, 'founder-id', dependencies);
        strict_1.default.equal(sessions.revokedSessionCount, 2);
        strict_1.default.equal(activeSessions, 0);
        const revoked = await (0, moderatorManagement_service_1.revokeModerator)(userId, 'founder-id', 'Access ended', dependencies);
        strict_1.default.equal(revoked.status, 'REVOKED');
        strict_1.default.equal(profileStatus, 'REVOKED');
        strict_1.default.equal(role, 'USER');
        strict_1.default.equal(userStatus, 'GOOD_STANDING');
        strict_1.default.deepEqual(auditActions, [
            'MODERATOR_SUSPENDED',
            'MODERATOR_RESTORED',
            'MODERATOR_SESSIONS_REVOKED',
            'MODERATOR_REVOKED',
        ]);
    });
    (0, node_test_1.it)('defines an audit action for each moderator lifecycle and moderation transition', () => {
        strict_1.default.deepEqual(Object.values(moderatorManagement_service_1.MODERATOR_AUDIT_ACTIONS), [
            'MODERATOR_INVITATION_CREATED',
            'MODERATOR_INVITATION_ACCEPTED',
            'MODERATOR_CREATED',
            'MODERATOR_INVITATION_REVOKED',
            'MODERATOR_INVITATION_RESENT',
            'MODERATOR_ASSIGNMENT_UPDATED',
            'MODERATOR_PERMISSIONS_UPDATED',
            'MODERATOR_WORKLOAD_ASSIGNED',
            'MODERATOR_SUSPENDED',
            'MODERATOR_RESTORED',
            'MODERATOR_SESSIONS_REVOKED',
            'MODERATOR_REVOKED',
            'MODERATOR_REPORT_RESOLVED',
        ]);
    });
    (0, node_test_1.it)('verifies and accepts public moderator invitations only with a valid token shape', async () => {
        const calls = [];
        const router = (0, moderator_invitation_public_route_1.createModeratorInvitationPublicRouter)({
            async verifyModeratorInvitation(token) {
                calls.push(`verify:${token}`);
                return { valid: true, invitation: { email: 'mod@example.com', assignment: 'Report review' } };
            },
            async acceptModeratorInvitation(input) {
                calls.push(`accept:${input.token}`);
                return { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'mod@example.com' };
            },
        });
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        app.use('/api/v1/admin/moderator-invitations', router);
        const baseUrl = await listen(app);
        const token = 'a'.repeat(64);
        const verify = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/${token}`);
        strict_1.default.equal(verify.status, 200);
        const accept = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/accept`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, password: 'secure-password-1' }),
        });
        strict_1.default.equal(accept.status, 201);
        strict_1.default.deepEqual(calls, [`verify:${token}`, `accept:${token}`]);
        const invalid = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/not-a-token`);
        strict_1.default.equal(invalid.status, 400);
    });
    (0, node_test_1.it)('uses single-window expiry boundaries and throttles public invitation verification', async () => {
        const now = new Date('2026-12-05T12:00:00.000Z');
        strict_1.default.equal((0, moderatorManagement_service_1.isModeratorInvitationValid)('PENDING', new Date(now.getTime() + 1), now), true);
        strict_1.default.equal((0, moderatorManagement_service_1.isModeratorInvitationValid)('PENDING', now, now), false);
        strict_1.default.equal((0, moderatorManagement_service_1.isModeratorInvitationValid)('ACCEPTED', new Date(now.getTime() + 1000), now), false);
        const router = (0, moderator_invitation_public_route_1.createModeratorInvitationPublicRouter)({
            async verifyModeratorInvitation() {
                return { valid: true, invitation: { email: 'mod@example.com' } };
            },
            async acceptModeratorInvitation() {
                return { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'mod@example.com' };
            },
        });
        const app = (0, express_1.default)();
        app.use('/api/v1/admin/moderator-invitations', router);
        const baseUrl = await listen(app);
        const token = 'b'.repeat(64);
        let responseStatus = 0;
        for (let count = 0; count < 21; count += 1) {
            const response = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/${token}`);
            responseStatus = response.status;
        }
        strict_1.default.equal(responseStatus, 429);
    });
});
