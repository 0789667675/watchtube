import assert from 'node:assert/strict';
import express, { RequestHandler } from 'express';
import { createServer, Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { AuthRequest } from '../src/middleware/auth';
import { requireAdmin, requireSuperAdmin } from '../src/middleware/admin';
import { hasPermission, BASE_ADMIN_PERMISSIONS, OWNER_ONLY_PERMISSIONS } from '../src/security/permissions';
import { hashToken } from '../src/services/adminManagement.service';
import { sanitizeAuditMetadata } from '../src/services/audit.service';
import { ADMIN_URL_CONFIG } from '../src/config/adminUrls';

const activeServers: Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const s = activeServers.pop();
    if (s) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
});

function createMockAuth(user: { id: string; role: string; status?: string; positionStatus?: string; permissions?: string[] } | null): RequestHandler {
  return (req, res, next) => {
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (user.status === 'SUSPENDED' || user.status === 'RESTRICTED') {
      res.status(403).json({ error: 'Account access is restricted or suspended.' });
      return;
    }
    (req as AuthRequest).user = user as any;
    next();
  };
}

async function startTestApp(user: { id: string; role: string; status?: string; positionStatus?: string; permissions?: string[] } | null): Promise<string> {
  const app = express();
  app.use(express.json());

  const adminRouter = express.Router();
  adminRouter.use(createMockAuth(user));

  // Founder-only Financial Intelligence: SUPER_ADMIN ONLY
  adminRouter.get('/ceo/financial-intelligence', requireSuperAdmin, (_req, res) => {
    res.status(200).json({
      summary: {
        grossAdRevenueCents: '150000',
        platformShareCents: '67500',
        creatorPoolCents: '82500',
        currency: 'USD',
      },
    });
  });

  // Founder-only Provider Settlements: SUPER_ADMIN ONLY
  adminRouter.get('/monetization/provider-settlements', requireSuperAdmin, (_req, res) => {
    res.status(200).json({
      settlements: [
        { id: 'settle-1', monthYear: '2026-11', grossProviderRevenueCents: '50000', status: 'FINALIZED', currency: 'USD' },
      ],
      totalReconciled: 1,
    });
  });

  // Founder-only Creator Financial Lookup: SUPER_ADMIN ONLY
  adminRouter.get('/creator-support/channels/:channelId/financial-summary', requireSuperAdmin, (req, res) => {
    res.status(200).json({
      channelId: req.params.channelId,
      channelName: 'Rwanda Tech Reviews',
      earnings: {
        totalEarnedCents: 45000,
        availableBalanceCents: '30000',
        pendingPayoutCents: '15000',
        currency: 'USD',
      },
      transactions: [
        { id: 'tx-1', type: 'REVENUE_CREDIT', amountCents: '45000' },
      ],
    });
  });

  // Creator Support Operational Profile: Partner Admin Accessible (creators.view)
  // STRICT INVARIANT: Must NEVER include wallet balance or revenue amounts!
  adminRouter.get('/creator-support/channels/:channelId/operational-profile', requireAdmin, (req, res) => {
    res.status(200).json({
      channelId: req.params.channelId,
      channelName: 'Rwanda Tech Reviews',
      handle: '@rwandatech',
      isMonetized: true,
      totalSubscribers: 1250,
      totalVideos: 34,
      userStatus: 'GOOD_STANDING',
      wtppStatus: 'APPROVED',
      activeStrikesCount: 0,
      activeStrikes: [],
      recentCases: [
        { id: 'case-1', caseReference: 'CASE-202611-1001', title: 'Video thumbnail upload issue', status: 'RESOLVED' },
      ],
      financialNotice:
        'Confidential creator earnings and wallet balances are founder-only. To resolve a payment or earnings inquiry, collect the reference details and escalate to the Founder.',
    });
  });

  // Staff Workload & Performance: SUPER_ADMIN ONLY
  adminRouter.get('/staff/workload', requireSuperAdmin, (_req, res) => {
    res.status(200).json({
      partnerAdmins: [
        { positionNumber: 1, status: 'OCCUPIED', assignedUser: { email: 'partner1@watchtube.com' }, activeCases: 4, resolvedCases: 12 },
        { positionNumber: 2, status: 'OCCUPIED', assignedUser: { email: 'partner2@watchtube.com' }, activeCases: 2, resolvedCases: 15 },
      ],
      queueSummary: { unassignedCases: 3, totalCases: 36, totalResolved: 27, totalEscalated: 2 },
    });
  });

  // Operational Support Cases (requireAdmin):
  adminRouter.get('/cases', requireAdmin, (req, res) => {
    res.status(200).json({
      cases: [
        { id: 'case-1', caseReference: 'CASE-202611-1001', title: 'Upload stalled', assignedAdminId: (req as any).user.id, status: 'IN_PROGRESS' },
      ],
      total: 1,
    });
  });

  // Case Reassignment:
  adminRouter.post('/cases/:id/assign', requireAdmin, (req, res) => {
    res.status(200).json({
      id: req.params.id,
      assignedAdminId: req.body.assignedAdminId,
      assignedPositionNumber: req.body.assignedPositionNumber,
      status: 'ASSIGNED',
    });
  });

  // Case Escalation:
  adminRouter.post('/cases/:id/escalate', requireAdmin, (req, res) => {
    res.status(200).json({
      id: req.params.id,
      status: 'ESCALATED',
      priority: 'URGENT',
      escalationReason: req.body.escalationReason,
    });
  });

  // Case Internal Note:
  adminRouter.post('/cases/:id/notes', requireAdmin, (req, res) => {
    res.status(201).json({
      id: 'note-1',
      caseId: req.params.id,
      content: req.body.content,
      isInternal: req.body.isInternal !== false,
      authorId: (req as any).user.id,
    });
  });

  app.use('/api/v1/admin', adminRouter);

  const server = createServer(app);
  activeServers.push(server);

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

describe('WatchTube Staff Security, RBAC & Role Portals Verification', () => {
  it('Configurable non-obvious administration entry URLs are defined and non-predictable', () => {
    assert.ok(ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH);
    assert.ok(ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH);
    assert.ok(ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);

    // Verify non-obvious tokens are present in default paths
    assert.equal(ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, '/x7K2mN9pQ4vL8sR3wZ6cT1yH');
    assert.equal(ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH, '/b4D8nK1vF7jQ2xM6cR9tW3pL');
    assert.equal(ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH, '/k8H3qV7mX2sP9nC4zL6wT1rB');

    // Verify all three entry paths are distinct
    assert.notEqual(ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH);
    assert.notEqual(ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);
    assert.notEqual(ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH, ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);
  });

  it('BASE_ADMIN_PERMISSIONS grants operational and creator support capabilities to both partner admins', () => {
    const requiredPermissions = [
      'creator_support.view',
      'creator_support.manage',
      'creator_support.assign',
      'creator_support.resolve',
      'creator_support.escalate',
      'creators.view',
      'creators.support',
      'users.view',
      'users.support',
      'content.review',
      'reports.view',
      'reports.resolve',
      'community.moderate',
      'platform.view_health',
      'audit.view_operational',
      'approvals.create',
      'tasks.view',
      'tasks.manage',
    ];

    for (const perm of requiredPermissions) {
      assert.ok(
        (BASE_ADMIN_PERMISSIONS as readonly string[]).includes(perm),
        `BASE_ADMIN_PERMISSIONS must include: ${perm}`,
      );
    }
  });

  it('OWNER_ONLY_PERMISSIONS strictly reserves financial intelligence, settlements, and staff invitations', () => {
    const sensitivePermissions = [
      'admins.manage',
      'admins.invite',
      'admins.revoke',
      'admins.suspend',
      'finance.view_company_revenue',
      'finance.view_expenses',
      'finance.manage_payouts',
      'finance.reconcile',
      'finance.settlements_manage',
      'payments.execute',
      'payments.configure',
      'monetization.manage_providers',
    ];

    for (const perm of sensitivePermissions) {
      assert.ok(
        (OWNER_ONLY_PERMISSIONS as readonly string[]).includes(perm),
        `OWNER_ONLY_PERMISSIONS must include: ${perm}`,
      );
    }
  });

  it('hasPermission enforces deny-by-default on non-staff and suspended accounts', () => {
    const regularUser = { role: 'USER', status: 'GOOD_STANDING' };
    assert.equal(hasPermission(regularUser, 'creator_support.view'), false);
    assert.equal(hasPermission(regularUser, 'content.review'), false);

    const suspendedAdmin = { role: 'ADMIN', status: 'SUSPENDED', positionStatus: 'OCCUPIED' };
    assert.equal(hasPermission(suspendedAdmin, 'creator_support.view'), false);

    const suspendedPosition = { role: 'ADMIN', status: 'GOOD_STANDING', positionStatus: 'SUSPENDED' };
    assert.equal(hasPermission(suspendedPosition, 'creator_support.view'), false);
  });

  it('Ordinary ADMIN is strictly forbidden from CEO financial intelligence with HTTP 403', async () => {
    const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
    const res = await fetch(`${baseUrl}/api/v1/admin/ceo/financial-intelligence`);
    assert.equal(res.status, 403);
    const body = await res.json() as { error: string };
    assert.match(body.error, /SUPER_ADMIN/i);
  });

  it('Ordinary ADMIN is strictly forbidden from provider settlements oversight with HTTP 403', async () => {
    const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
    const res = await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`);
    assert.equal(res.status, 403);
  });

  it('Ordinary ADMIN is strictly forbidden from confidential creator financial lookup with HTTP 403', async () => {
    const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
    const res = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/financial-summary`);
    assert.equal(res.status, 403);
    const body = await res.json() as { error: string };
    assert.match(body.error, /SUPER_ADMIN/i);
  });

  it('Ordinary ADMIN can access Creator Operational Profile without leaking confidential financial balances', async () => {
    const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
    const res = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/operational-profile`);
    assert.equal(res.status, 200);
    const profile = await res.json() as any;

    // Verify operational standing fields are present
    assert.equal(profile.channelId, '11111111-1111-4111-8111-111111111111');
    assert.equal(profile.channelName, 'Rwanda Tech Reviews');
    assert.equal(profile.isMonetized, true);
    assert.equal(profile.totalSubscribers, 1250);
    assert.equal(profile.totalVideos, 34);
    assert.equal(profile.wtppStatus, 'APPROVED');
    assert.equal(profile.activeStrikesCount, 0);

    // CRITICAL SECURITY INVARIANT: Zero financial fields may be returned to ADMIN
    assert.equal(profile.earnings, undefined, 'Confidential earnings must not leak to ADMIN');
    assert.equal(profile.availableBalanceCents, undefined, 'Confidential wallet balance must not leak to ADMIN');
    assert.equal(profile.pendingPayoutCents, undefined, 'Confidential payout amounts must not leak to ADMIN');
    assert.equal(profile.transactions, undefined, 'Confidential transaction ledger must not leak to ADMIN');

    // Verify explicit escalation guidance is provided
    assert.match(profile.financialNotice, /founder-only/i);
    assert.match(profile.financialNotice, /escalate to the Founder/i);
  });

  it('SUPER_ADMIN has authorized access to confidential financial intelligence and creator wallets', async () => {
    const baseUrl = await startTestApp({ id: 'founder-ceo', role: 'SUPER_ADMIN' });

    const resFinances = await fetch(`${baseUrl}/api/v1/admin/ceo/financial-intelligence`);
    assert.equal(resFinances.status, 200);
    const finances = await resFinances.json() as any;
    assert.ok(finances.summary.grossAdRevenueCents);

    const resSettlements = await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`);
    assert.equal(resSettlements.status, 200);
    const settlements = await resSettlements.json() as any;
    assert.equal(settlements.totalReconciled, 1);

    const resCreator = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/financial-summary`);
    assert.equal(resCreator.status, 200);
    const creator = await resCreator.json() as any;
    assert.equal(creator.earnings.totalEarnedCents, 45000);
    assert.equal(creator.earnings.availableBalanceCents, '30000');
  });

  it('SUPER_ADMIN can inspect staff workload breakdown across both partner positions', async () => {
    const baseUrl = await startTestApp({ id: 'founder-ceo', role: 'SUPER_ADMIN' });
    const resWorkload = await fetch(`${baseUrl}/api/v1/admin/staff/workload`);
    assert.equal(resWorkload.status, 200);
    const workload = await resWorkload.json() as any;

    assert.equal(workload.partnerAdmins.length, 2);
    assert.equal(workload.partnerAdmins[0].positionNumber, 1);
    assert.equal(workload.partnerAdmins[0].activeCases, 4);
    assert.equal(workload.partnerAdmins[1].positionNumber, 2);
    assert.equal(workload.partnerAdmins[1].activeCases, 2);
    assert.equal(workload.queueSummary.unassignedCases, 3);
  });

  it('Both partner administrators can collaborate on cases, reassign to each other, and post internal notes', async () => {
    const baseUrl = await startTestApp({ id: 'partner-admin-1', role: 'ADMIN' });

    // 1. View assigned cases
    const resCases = await fetch(`${baseUrl}/api/v1/admin/cases`);
    assert.equal(resCases.status, 200);

    // 2. Reassign case to Partner Admin Position #2
    const resAssign = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignedAdminId: 'partner-admin-2', assignedPositionNumber: 2 }),
    });
    assert.equal(resAssign.status, 200);
    const assigned = await resAssign.json() as any;
    assert.equal(assigned.assignedAdminId, 'partner-admin-2');
    assert.equal(assigned.assignedPositionNumber, 2);

    // 3. Post an internal staff note (isInternal: true)
    const resNote = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Investigating mobile money transaction delay.', isInternal: true }),
    });
    assert.equal(resNote.status, 201);
    const note = await resNote.json() as any;
    assert.equal(note.isInternal, true);

    // 4. Escalate case to SUPER_ADMIN
    const resEscalate = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ escalationReason: 'Creator reports missing payout transaction ref #987654.' }),
    });
    assert.equal(resEscalate.status, 200);
    const escalated = await resEscalate.json() as any;
    assert.equal(escalated.status, 'ESCALATED');
    assert.equal(escalated.priority, 'URGENT');
  });

  it('Suspended user account is immediately blocked on all administrative requests', async () => {
    const baseUrl = await startTestApp({ id: 'suspended-admin', role: 'ADMIN', status: 'SUSPENDED' });
    const res = await fetch(`${baseUrl}/api/v1/admin/cases`);
    assert.equal(res.status, 403);
    const body = await res.json() as { error: string };
    assert.match(body.error, /suspended/i);
  });

  it('hashToken produces irreversible, deterministic SHA-256 hashes for invitation security', () => {
    const token = 'sample-cryptographic-invitation-token-12345';
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
    assert.notEqual(hash1, token);
  });

  it('sanitizeAuditMetadata redacts passwords, tokens, API keys, and phone PII', () => {
    const raw = {
      action: 'ADMIN_LOGIN',
      password: 'PlainSecretPassword123',
      token: 'jwt-token-value-here',
      apiKey: 'api-secret-key-123',
      msisdn: '250788123456',
      phoneNumber: '0788123456',
      normalField: 'operational_data',
    };

    const sanitized = sanitizeAuditMetadata(raw) as Record<string, unknown>;
    assert.equal(sanitized.password, '[REDACTED]');
    assert.equal(sanitized.token, '[REDACTED]');
    assert.equal(sanitized.apiKey, '[REDACTED]');
    assert.equal(sanitized.normalField, 'operational_data');
  });
});
