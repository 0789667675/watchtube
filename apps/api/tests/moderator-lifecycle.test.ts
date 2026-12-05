import assert from 'node:assert/strict';
import express, { RequestHandler } from 'express';
import { createServer, Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { AuthRequest } from '../src/middleware/auth';
import { createModeratorManagementRouter } from '../src/routes/moderator-management.route';
import { createModeratorInvitationPublicRouter } from '../src/routes/moderator-invitation-public.route';
import { hasPermission } from '../src/security/permissions';
import { canModeratorResolveReport } from '../src/services/moderatorModeration.service';
import type { AuditEventInput } from '../src/services/audit.service';
import {
  isModeratorInvitationValid,
  MODERATOR_AUDIT_ACTIONS,
  ModeratorLifecycleRepository,
  restoreModerator,
  revokeModerator,
  revokeModeratorSessions,
  suspendModerator,
} from '../src/services/moderatorManagement.service';

const activeServers: Server[] = [];

afterEach(async () => {
  while (activeServers.length) {
    const server = activeServers.pop();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function mockAuth(user: { id: string; role: string } | null): RequestHandler {
  return (req, res, next) => {
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    (req as AuthRequest).user = user;
    return next();
  };
}

async function listen(app: express.Express): Promise<string> {
  const server = createServer(app);
  activeServers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
    });
  });
}

describe('Founder-only Moderator lifecycle', () => {
  it('requires an authenticated Founder for every Moderator management operation', async () => {
    const managementRequests: { method: string; path: string; body?: object }[] = [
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
      const app = express();
      app.use(express.json());
      const admin = express.Router();
      admin.use(mockAuth({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role }));
      admin.use('/management/moderators', createModeratorManagementRouter());
      app.use('/api/v1/admin', admin);
      const baseUrl = await listen(app);

      for (const request of managementRequests) {
        const response = await fetch(`${baseUrl}/api/v1/admin/management/moderators${request.path}`, {
          method: request.method,
          headers: { 'Content-Type': 'application/json' },
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        });
        assert.equal(response.status, 403, `${role} must be denied ${request.method} ${request.path}`);
      }
    }

    const app = express();
    app.use('/api/v1/admin/management/moderators', createModeratorManagementRouter());
    const baseUrl = await listen(app);
    const unauthenticated = await fetch(`${baseUrl}/api/v1/admin/management/moderators`);
    assert.equal(unauthenticated.status, 401);
  });

  it('allows the Founder to invite a moderator and update scoped permissions', async () => {
    const calls: string[] = [];
    const app = express();
    app.use(express.json());
    const admin = express.Router();
    admin.use(mockAuth({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'SUPER_ADMIN' }));
    admin.use('/management/moderators', createModeratorManagementRouter({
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
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), { moderators: [], invitations: [] });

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
    assert.equal(invite.status, 201);
    assert.equal((await invite.json() as { inviteToken: string }).inviteToken, 'one-time-token');

    const permissions = await fetch(`${baseUrl}/api/v1/admin/management/moderators/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/permissions`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissions: ['moderation.reports.view', 'moderation.reports.resolve'] }),
    });
    assert.equal(permissions.status, 200);
    assert.deepEqual(calls, [
      'invite:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:mod@example.com',
      'permissions:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:moderation.reports.view,moderation.reports.resolve',
    ]);
  });

  it('grants only active moderators their explicit permissions and no inherited roles', () => {
    const active = {
      role: 'MODERATOR',
      status: 'GOOD_STANDING',
      moderatorStatus: 'ACTIVE',
      permissions: ['moderation.reports.view'],
    };
    assert.equal(hasPermission(active, 'moderation.reports.view'), true);
    assert.equal(hasPermission(active, 'moderation.reports.resolve'), false);
    assert.equal(hasPermission(active, 'creator_support.view'), false);
    assert.equal(hasPermission(active, 'finance.manage_payouts'), false);
    assert.equal(hasPermission({ ...active, moderatorStatus: 'SUSPENDED' }, 'moderation.reports.view'), false);
    assert.equal(hasPermission({ ...active, moderatorStatus: undefined }, 'moderation.reports.view'), false);
  });

  it('allows report resolution only for an active, authorized moderator assigned to an open report', () => {
    const assigned = {
      moderatorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      role: 'MODERATOR',
      userStatus: 'GOOD_STANDING',
      profileStatus: 'ACTIVE',
      permissions: ['moderation.reports.resolve'],
      assignedModeratorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      reportStatus: 'OPEN',
    };
    assert.equal(canModeratorResolveReport(assigned), true);
    assert.equal(canModeratorResolveReport({ ...assigned, assignedModeratorId: null }), false);
    assert.equal(canModeratorResolveReport({ ...assigned, assignedModeratorId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }), false);
    assert.equal(canModeratorResolveReport({ ...assigned, profileStatus: 'SUSPENDED' }), false);
    assert.equal(canModeratorResolveReport({ ...assigned, permissions: ['moderation.reports.view'] }), false);
    assert.equal(canModeratorResolveReport({ ...assigned, reportStatus: 'DISMISSED' }), false);
    assert.equal(canModeratorResolveReport({ ...assigned, role: 'ADMIN' }), false);
  });

  it('suspends, restores, revokes sessions, and permanently revokes moderator access with audit events', async () => {
    let profileStatus: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' = 'ACTIVE';
    let role = 'MODERATOR';
    let userStatus = 'GOOD_STANDING';
    let activeSessions = 3;
    const auditActions: string[] = [];
    const repository: ModeratorLifecycleRepository = {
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
      audit: async (event: AuditEventInput) => { auditActions.push(event.action); },
    };
    const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const suspended = await suspendModerator(userId, 'founder-id', 'Policy breach', dependencies);
    assert.equal(suspended.status, 'SUSPENDED');
    assert.equal(suspended.revokedSessionCount, 3);
    assert.equal(profileStatus, 'SUSPENDED');
    assert.equal(userStatus, 'SUSPENDED');

    await restoreModerator(userId, 'founder-id', dependencies);
    assert.equal(profileStatus, 'ACTIVE');
    assert.equal(userStatus, 'GOOD_STANDING');

    activeSessions = 2;
    const sessions = await revokeModeratorSessions(userId, 'founder-id', dependencies);
    assert.equal(sessions.revokedSessionCount, 2);
    assert.equal(activeSessions, 0);

    const revoked = await revokeModerator(userId, 'founder-id', 'Access ended', dependencies);
    assert.equal(revoked.status, 'REVOKED');
    assert.equal(profileStatus, 'REVOKED');
    assert.equal(role, 'USER');
    assert.equal(userStatus, 'GOOD_STANDING');
    assert.deepEqual(auditActions, [
      'MODERATOR_SUSPENDED',
      'MODERATOR_RESTORED',
      'MODERATOR_SESSIONS_REVOKED',
      'MODERATOR_REVOKED',
    ]);
  });

  it('defines an audit action for each moderator lifecycle and moderation transition', () => {
    assert.deepEqual(Object.values(MODERATOR_AUDIT_ACTIONS), [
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

  it('verifies and accepts public moderator invitations only with a valid token shape', async () => {
    const calls: string[] = [];
    const router = createModeratorInvitationPublicRouter({
      async verifyModeratorInvitation(token) {
        calls.push(`verify:${token}`);
        return { valid: true, invitation: { email: 'mod@example.com', assignment: 'Report review' } };
      },
      async acceptModeratorInvitation(input) {
        calls.push(`accept:${input.token}`);
        return { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'mod@example.com' };
      },
    });
    const app = express();
    app.use(express.json());
    app.use('/api/v1/admin/moderator-invitations', router);
    const baseUrl = await listen(app);
    const token = 'a'.repeat(64);

    const verify = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/${token}`);
    assert.equal(verify.status, 200);
    const accept = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password: 'secure-password-1' }),
    });
    assert.equal(accept.status, 201);
    assert.deepEqual(calls, [`verify:${token}`, `accept:${token}`]);

    const invalid = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/not-a-token`);
    assert.equal(invalid.status, 400);
  });

  it('uses single-window expiry boundaries and throttles public invitation verification', async () => {
    const now = new Date('2026-12-05T12:00:00.000Z');
    assert.equal(isModeratorInvitationValid('PENDING', new Date(now.getTime() + 1), now), true);
    assert.equal(isModeratorInvitationValid('PENDING', now, now), false);
    assert.equal(isModeratorInvitationValid('ACCEPTED', new Date(now.getTime() + 1000), now), false);

    const router = createModeratorInvitationPublicRouter({
      async verifyModeratorInvitation() {
        return { valid: true, invitation: { email: 'mod@example.com' } };
      },
      async acceptModeratorInvitation() {
        return { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'mod@example.com' };
      },
    });
    const app = express();
    app.use('/api/v1/admin/moderator-invitations', router);
    const baseUrl = await listen(app);
    const token = 'b'.repeat(64);
    let responseStatus = 0;
    for (let count = 0; count < 21; count += 1) {
      const response = await fetch(`${baseUrl}/api/v1/admin/moderator-invitations/verify/${token}`);
      responseStatus = response.status;
    }
    assert.equal(responseStatus, 429);
  });
});
