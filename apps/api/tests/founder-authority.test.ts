import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { AuthRequest } from '../src/middleware/auth';
import { requireSuperAdmin } from '../src/middleware/admin';
import { createAdminManagementRouter } from '../src/routes/admin-management.route';
import { createWtppOversightRouter, type WtppOversightRepository } from '../src/routes/wtpp-oversight.route';
import { isCaseLockedForActor } from '../src/services/supportCase.service';
import { hasPermission } from '../src/security/permissions';

const activeServers: Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

interface TestActor {
  id: string;
  role: string;
  status: string;
  positionStatus?: string;
  permissions?: string[];
}

function mockAuth(actor: TestActor): RequestHandler {
  return (req, _res, next) => {
    (req as AuthRequest).user = actor;
    next();
  };
}

async function startAuthorityApp(actor: TestActor, oversight: WtppOversightRepository): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use(mockAuth(actor));

  app.use('/api/v1/admin/management', createAdminManagementRouter({
    async getAdminPositions() {
      return [
        { positionNumber: 1, status: 'OCCUPIED', userId: 'partner-1', assignment: 'Creator Support' },
        { positionNumber: 2, status: 'VACANT', userId: null, assignment: null },
        { positionNumber: 3, status: 'VACANT', userId: null, assignment: null },
      ] as any;
    },
    async getAdminDirectory() {
      return [
        { positionNumber: 1, userId: 'partner-1', assignment: 'Creator Support' },
      ] as any;
    },
  }));

  app.use('/api/v1/admin/wtpp/oversight', requireSuperAdmin, createWtppOversightRouter(oversight));

  app.get('/api/v1/admin/owner-finance', requireSuperAdmin, (_req, res) => {
    res.status(200).json({ summary: 'owner-only' });
  });

  const server = createServer(app);
  activeServers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

function oversightRepository(): WtppOversightRepository & { decisions: unknown[] } {
  const decisions: unknown[] = [];
  return {
    decisions,
    async list() {
      return {
        counts: { NOT_APPLIED: 0, PENDING: 1, APPROVED: 1, REJECTED: 0 },
        applications: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            status: 'PENDING',
            channelWatchHours: 4000,
            subscriberCount: 1200,
            submittedAt: new Date('2026-12-01T00:00:00.000Z'),
            reviewedAt: null,
            reviewerNotes: null,
            hasTaxId: true,
            hasNationalId: false,
            channel: {
              id: 'channel-1',
              name: 'Test Channel',
              handle: 'testchannel',
              userId: 'creator-1',
              isMonetized: false,
            },
            history: [],
          },
        ],
      };
    },
    async decide(input) {
      decisions.push(input);
      return {
        id: input.applicationId,
        status: input.status,
        reviewerNotes: input.reviewerNotes,
        reviewedAt: new Date(),
        channelId: 'channel-1',
        channelName: 'Test Channel',
        creatorUserId: 'creator-1',
      };
    },
  };
}

const partnerAdmin: TestActor = {
  id: 'admin-1',
  role: 'ADMIN',
  status: 'GOOD_STANDING',
  positionStatus: 'OCCUPIED',
  permissions: [],
};

const founder: TestActor = {
  id: 'founder-1',
  role: 'SUPER_ADMIN',
  status: 'GOOD_STANDING',
};

describe('Founder-only management, WTP oversight, and partner containment', () => {
  it('limits partner ADMIN to the assignment directory and denies staff management', async () => {
    const baseUrl = await startAuthorityApp(partnerAdmin, oversightRepository());

    const directory = await fetch(`${baseUrl}/api/v1/admin/management/directory`);
    assert.equal(directory.status, 200);
    const directoryBody = await directory.json() as Array<Record<string, unknown>>;
    assert.deepEqual(Object.keys(directoryBody[0]).sort(), ['assignment', 'positionNumber', 'userId']);
    assert.equal('email' in directoryBody[0], false);

    const positions = await fetch(`${baseUrl}/api/v1/admin/management/positions`);
    assert.equal(positions.status, 403);

    for (const request of [
      fetch(`${baseUrl}/api/v1/admin/management/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'new@partner.test', positionNumber: 2, assignment: 'Support' }),
      }),
      fetch(`${baseUrl}/api/v1/admin/management/positions/1/permissions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment: 'Support', permissions: ['finance.view_company_revenue'] }),
      }),
      fetch(`${baseUrl}/api/v1/admin/management/positions/1/suspend`, { method: 'POST' }),
      fetch(`${baseUrl}/api/v1/admin/management/positions/1/sessions/revoke`, { method: 'POST' }),
      fetch(`${baseUrl}/api/v1/admin/wtpp/oversight`),
      fetch(`${baseUrl}/api/v1/admin/owner-finance`),
    ]) {
      const response = await request;
      assert.equal(response.status, 403);
    }
  });

  it('grants the Founder full staff management and audited WTP decision authority', async () => {
    const repository = oversightRepository();
    const baseUrl = await startAuthorityApp(founder, repository);

    const positions = await fetch(`${baseUrl}/api/v1/admin/management/positions`);
    assert.equal(positions.status, 200);

    const oversight = await fetch(`${baseUrl}/api/v1/admin/wtpp/oversight`);
    assert.equal(oversight.status, 200);
    const oversightBody = await oversight.json() as { counts: Record<string, number> };
    assert.equal(oversightBody.counts.PENDING, 1);

    const decision = await fetch(
      `${baseUrl}/api/v1/admin/wtpp/oversight/11111111-1111-4111-8111-111111111111/decision`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'APPROVED', reviewerNotes: 'Eligible after manual review.' }),
      },
    );
    assert.equal(decision.status, 200);
    assert.equal(repository.decisions.length, 1);
    const recorded = repository.decisions[0] as { reviewerId: string; reviewerRole: string };
    assert.equal(recorded.reviewerId, founder.id);
    assert.equal(recorded.reviewerRole, 'SUPER_ADMIN');
  });

  it('requires a rejection note and blocks non-founders from WTP decisions', async () => {
    const repository = oversightRepository();
    const founderUrl = await startAuthorityApp(founder, repository);
    const missingNote = await fetch(
      `${founderUrl}/api/v1/admin/wtpp/oversight/11111111-1111-4111-8111-111111111111/decision`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'REJECTED' }),
      },
    );
    assert.equal(missingNote.status, 400);
    assert.equal(repository.decisions.length, 0);

    const partnerUrl = await startAuthorityApp(partnerAdmin, oversightRepository());
    const partnerDecision = await fetch(
      `${partnerUrl}/api/v1/admin/wtpp/oversight/11111111-1111-4111-8111-111111111111/decision`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'APPROVED' }),
      },
    );
    assert.equal(partnerDecision.status, 403);
  });
});

describe('Case locks and permission separation invariants', () => {
  it('locks escalated, resolved, and closed cases to the SUPER_ADMIN', () => {
    assert.equal(isCaseLockedForActor('ESCALATED', 'ADMIN'), true);
    assert.equal(isCaseLockedForActor('RESOLVED', 'ADMIN'), true);
    assert.equal(isCaseLockedForActor('CLOSED', 'ADMIN'), true);
    assert.equal(isCaseLockedForActor('OPEN', 'ADMIN'), false);
    assert.equal(isCaseLockedForActor('ASSIGNED', 'MODERATOR'), false);
    assert.equal(isCaseLockedForActor('ESCALATED', 'SUPER_ADMIN'), false);
  });

  it('denies partner ADMIN financial and wildcard access even with forged stored permissions', () => {
    const forgedPartner = {
      role: 'ADMIN',
      status: 'GOOD_STANDING',
      positionStatus: 'OCCUPIED',
      permissions: [
        '*',
        'finance.view_company_revenue',
        'finance.creator_support_view',
        'finance.manage_payouts',
        'payments.execute',
        'payments.configure',
        'monetization.manage_provider_credentials',
      ],
    };

    for (const permission of [
      'finance.view_company_revenue',
      'finance.creator_support_view',
      'finance.manage_payouts',
      'payments.execute',
      'payments.configure',
      'monetization.manage_providers',
      'monetization.manage_provider_credentials',
      'admins.manage',
    ]) {
      assert.equal(hasPermission(forgedPartner, permission), false, permission);
    }
    assert.equal(hasPermission({ role: 'SUPER_ADMIN', status: 'GOOD_STANDING' }, 'finance.manage_payouts'), true);
  });

  it('grants moderators only explicit permissions from an active profile', () => {
    const activeModerator = {
      role: 'MODERATOR',
      status: 'GOOD_STANDING',
      moderatorStatus: 'ACTIVE',
      permissions: ['reports.view', 'reports.resolve'],
    };
    const inactiveModerator = {
      role: 'MODERATOR',
      status: 'GOOD_STANDING',
      moderatorStatus: 'SUSPENDED',
      permissions: ['reports.view', 'reports.resolve'],
    };

    assert.equal(hasPermission(activeModerator, 'reports.view'), true);
    assert.equal(hasPermission(activeModerator, 'reports.resolve'), true);
    assert.equal(hasPermission(activeModerator, 'users.suspend'), false);
    assert.equal(hasPermission(activeModerator, 'finance.view_company_revenue'), false);
    assert.equal(hasPermission(inactiveModerator, 'reports.view'), false);
  });
});
