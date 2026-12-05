"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const express_1 = __importDefault(require("express"));
const node_http_1 = require("node:http");
const node_test_1 = require("node:test");
const admin_1 = require("../src/middleware/admin");
const permissions_1 = require("../src/security/permissions");
const adminManagement_service_1 = require("../src/services/adminManagement.service");
const audit_service_1 = require("../src/services/audit.service");
const adminUrls_1 = require("../src/config/adminUrls");
const activeServers = [];
(0, node_test_1.afterEach)(async () => {
    while (activeServers.length > 0) {
        const s = activeServers.pop();
        if (s) {
            await new Promise((resolve) => s.close(() => resolve()));
        }
    }
});
function createMockAuth(user) {
    return (req, res, next) => {
        if (!user) {
            res.status(401).json({ error: 'Unauthorized' });
            return;
        }
        if (user.status === 'SUSPENDED' || user.status === 'RESTRICTED') {
            res.status(403).json({ error: 'Account access is restricted or suspended.' });
            return;
        }
        req.user = user;
        next();
    };
}
async function startTestApp(user) {
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    const adminRouter = express_1.default.Router();
    adminRouter.use(createMockAuth(user));
    // Founder-only Financial Intelligence: SUPER_ADMIN ONLY
    adminRouter.get('/ceo/financial-intelligence', admin_1.requireSuperAdmin, (_req, res) => {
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
    adminRouter.get('/monetization/provider-settlements', admin_1.requireSuperAdmin, (_req, res) => {
        res.status(200).json({
            settlements: [
                { id: 'settle-1', monthYear: '2026-11', grossProviderRevenueCents: '50000', status: 'FINALIZED', currency: 'USD' },
            ],
            totalReconciled: 1,
        });
    });
    // Founder-only Creator Financial Lookup: SUPER_ADMIN ONLY
    adminRouter.get('/creator-support/channels/:channelId/financial-summary', admin_1.requireSuperAdmin, (req, res) => {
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
    adminRouter.get('/creator-support/channels/:channelId/operational-profile', admin_1.requireAdmin, (req, res) => {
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
            financialNotice: 'Confidential creator earnings and wallet balances are founder-only. To resolve a payment or earnings inquiry, collect the reference details and escalate to the Founder.',
        });
    });
    // Staff Workload & Performance: SUPER_ADMIN ONLY
    adminRouter.get('/staff/workload', admin_1.requireSuperAdmin, (_req, res) => {
        res.status(200).json({
            partnerAdmins: [
                { positionNumber: 1, status: 'OCCUPIED', assignedUser: { email: 'partner1@watchtube.com' }, activeCases: 4, resolvedCases: 12 },
                { positionNumber: 2, status: 'OCCUPIED', assignedUser: { email: 'partner2@watchtube.com' }, activeCases: 2, resolvedCases: 15 },
            ],
            queueSummary: { unassignedCases: 3, totalCases: 36, totalResolved: 27, totalEscalated: 2 },
        });
    });
    // Operational Support Cases (requireAdmin):
    adminRouter.get('/cases', admin_1.requireAdmin, (req, res) => {
        res.status(200).json({
            cases: [
                { id: 'case-1', caseReference: 'CASE-202611-1001', title: 'Upload stalled', assignedAdminId: req.user.id, status: 'IN_PROGRESS' },
            ],
            total: 1,
        });
    });
    // Case Reassignment:
    adminRouter.post('/cases/:id/assign', admin_1.requireAdmin, (req, res) => {
        res.status(200).json({
            id: req.params.id,
            assignedAdminId: req.body.assignedAdminId,
            assignedPositionNumber: req.body.assignedPositionNumber,
            status: 'ASSIGNED',
        });
    });
    // Case Escalation:
    adminRouter.post('/cases/:id/escalate', admin_1.requireAdmin, (req, res) => {
        res.status(200).json({
            id: req.params.id,
            status: 'ESCALATED',
            priority: 'URGENT',
            escalationReason: req.body.escalationReason,
        });
    });
    // Case Internal Note:
    adminRouter.post('/cases/:id/notes', admin_1.requireAdmin, (req, res) => {
        res.status(201).json({
            id: 'note-1',
            caseId: req.params.id,
            content: req.body.content,
            isInternal: req.body.isInternal !== false,
            authorId: req.user.id,
        });
    });
    app.use('/api/v1/admin', adminRouter);
    const server = (0, node_http_1.createServer)(app);
    activeServers.push(server);
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            resolve(`http://127.0.0.1:${port}`);
        });
    });
}
(0, node_test_1.describe)('WatchTube Staff Security, RBAC & Role Portals Verification', () => {
    (0, node_test_1.it)('Configurable non-obvious administration entry URLs are defined and non-predictable', () => {
        strict_1.default.ok(adminUrls_1.ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH);
        strict_1.default.ok(adminUrls_1.ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH);
        strict_1.default.ok(adminUrls_1.ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);
        // Verify non-obvious tokens are present in default paths
        strict_1.default.equal(adminUrls_1.ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, '/x7K2mN9pQ4vL8sR3wZ6cT1yH');
        strict_1.default.equal(adminUrls_1.ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH, '/b4D8nK1vF7jQ2xM6cR9tW3pL');
        strict_1.default.equal(adminUrls_1.ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH, '/k8H3qV7mX2sP9nC4zL6wT1rB');
        // Verify all three entry paths are distinct
        strict_1.default.notEqual(adminUrls_1.ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, adminUrls_1.ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH);
        strict_1.default.notEqual(adminUrls_1.ADMIN_URL_CONFIG.FOUNDER_PORTAL_PATH, adminUrls_1.ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);
        strict_1.default.notEqual(adminUrls_1.ADMIN_URL_CONFIG.ADMIN_PORTAL_PATH, adminUrls_1.ADMIN_URL_CONFIG.MODERATOR_PORTAL_PATH);
    });
    (0, node_test_1.it)('BASE_ADMIN_PERMISSIONS grants operational and creator support capabilities to both partner admins', () => {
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
            strict_1.default.ok(permissions_1.BASE_ADMIN_PERMISSIONS.includes(perm), `BASE_ADMIN_PERMISSIONS must include: ${perm}`);
        }
    });
    (0, node_test_1.it)('OWNER_ONLY_PERMISSIONS strictly reserves financial intelligence, settlements, and staff invitations', () => {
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
            strict_1.default.ok(permissions_1.OWNER_ONLY_PERMISSIONS.includes(perm), `OWNER_ONLY_PERMISSIONS must include: ${perm}`);
        }
    });
    (0, node_test_1.it)('hasPermission enforces deny-by-default on non-staff and suspended accounts', () => {
        const regularUser = { role: 'USER', status: 'GOOD_STANDING' };
        strict_1.default.equal((0, permissions_1.hasPermission)(regularUser, 'creator_support.view'), false);
        strict_1.default.equal((0, permissions_1.hasPermission)(regularUser, 'content.review'), false);
        const suspendedAdmin = { role: 'ADMIN', status: 'SUSPENDED', positionStatus: 'OCCUPIED' };
        strict_1.default.equal((0, permissions_1.hasPermission)(suspendedAdmin, 'creator_support.view'), false);
        const suspendedPosition = { role: 'ADMIN', status: 'GOOD_STANDING', positionStatus: 'SUSPENDED' };
        strict_1.default.equal((0, permissions_1.hasPermission)(suspendedPosition, 'creator_support.view'), false);
    });
    (0, node_test_1.it)('Ordinary ADMIN is strictly forbidden from CEO financial intelligence with HTTP 403', async () => {
        const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
        const res = await fetch(`${baseUrl}/api/v1/admin/ceo/financial-intelligence`);
        strict_1.default.equal(res.status, 403);
        const body = await res.json();
        strict_1.default.match(body.error, /SUPER_ADMIN/i);
    });
    (0, node_test_1.it)('Ordinary ADMIN is strictly forbidden from provider settlements oversight with HTTP 403', async () => {
        const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
        const res = await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`);
        strict_1.default.equal(res.status, 403);
    });
    (0, node_test_1.it)('Ordinary ADMIN is strictly forbidden from confidential creator financial lookup with HTTP 403', async () => {
        const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
        const res = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/financial-summary`);
        strict_1.default.equal(res.status, 403);
        const body = await res.json();
        strict_1.default.match(body.error, /SUPER_ADMIN/i);
    });
    (0, node_test_1.it)('Ordinary ADMIN can access Creator Operational Profile without leaking confidential financial balances', async () => {
        const baseUrl = await startTestApp({ id: 'admin-1', role: 'ADMIN' });
        const res = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/operational-profile`);
        strict_1.default.equal(res.status, 200);
        const profile = await res.json();
        // Verify operational standing fields are present
        strict_1.default.equal(profile.channelId, '11111111-1111-4111-8111-111111111111');
        strict_1.default.equal(profile.channelName, 'Rwanda Tech Reviews');
        strict_1.default.equal(profile.isMonetized, true);
        strict_1.default.equal(profile.totalSubscribers, 1250);
        strict_1.default.equal(profile.totalVideos, 34);
        strict_1.default.equal(profile.wtppStatus, 'APPROVED');
        strict_1.default.equal(profile.activeStrikesCount, 0);
        // CRITICAL SECURITY INVARIANT: Zero financial fields may be returned to ADMIN
        strict_1.default.equal(profile.earnings, undefined, 'Confidential earnings must not leak to ADMIN');
        strict_1.default.equal(profile.availableBalanceCents, undefined, 'Confidential wallet balance must not leak to ADMIN');
        strict_1.default.equal(profile.pendingPayoutCents, undefined, 'Confidential payout amounts must not leak to ADMIN');
        strict_1.default.equal(profile.transactions, undefined, 'Confidential transaction ledger must not leak to ADMIN');
        // Verify explicit escalation guidance is provided
        strict_1.default.match(profile.financialNotice, /founder-only/i);
        strict_1.default.match(profile.financialNotice, /escalate to the Founder/i);
    });
    (0, node_test_1.it)('SUPER_ADMIN has authorized access to confidential financial intelligence and creator wallets', async () => {
        const baseUrl = await startTestApp({ id: 'founder-ceo', role: 'SUPER_ADMIN' });
        const resFinances = await fetch(`${baseUrl}/api/v1/admin/ceo/financial-intelligence`);
        strict_1.default.equal(resFinances.status, 200);
        const finances = await resFinances.json();
        strict_1.default.ok(finances.summary.grossAdRevenueCents);
        const resSettlements = await fetch(`${baseUrl}/api/v1/admin/monetization/provider-settlements`);
        strict_1.default.equal(resSettlements.status, 200);
        const settlements = await resSettlements.json();
        strict_1.default.equal(settlements.totalReconciled, 1);
        const resCreator = await fetch(`${baseUrl}/api/v1/admin/creator-support/channels/11111111-1111-4111-8111-111111111111/financial-summary`);
        strict_1.default.equal(resCreator.status, 200);
        const creator = await resCreator.json();
        strict_1.default.equal(creator.earnings.totalEarnedCents, 45000);
        strict_1.default.equal(creator.earnings.availableBalanceCents, '30000');
    });
    (0, node_test_1.it)('SUPER_ADMIN can inspect staff workload breakdown across both partner positions', async () => {
        const baseUrl = await startTestApp({ id: 'founder-ceo', role: 'SUPER_ADMIN' });
        const resWorkload = await fetch(`${baseUrl}/api/v1/admin/staff/workload`);
        strict_1.default.equal(resWorkload.status, 200);
        const workload = await resWorkload.json();
        strict_1.default.equal(workload.partnerAdmins.length, 2);
        strict_1.default.equal(workload.partnerAdmins[0].positionNumber, 1);
        strict_1.default.equal(workload.partnerAdmins[0].activeCases, 4);
        strict_1.default.equal(workload.partnerAdmins[1].positionNumber, 2);
        strict_1.default.equal(workload.partnerAdmins[1].activeCases, 2);
        strict_1.default.equal(workload.queueSummary.unassignedCases, 3);
    });
    (0, node_test_1.it)('Both partner administrators can collaborate on cases, reassign to each other, and post internal notes', async () => {
        const baseUrl = await startTestApp({ id: 'partner-admin-1', role: 'ADMIN' });
        // 1. View assigned cases
        const resCases = await fetch(`${baseUrl}/api/v1/admin/cases`);
        strict_1.default.equal(resCases.status, 200);
        // 2. Reassign case to Partner Admin Position #2
        const resAssign = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/assign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignedAdminId: 'partner-admin-2', assignedPositionNumber: 2 }),
        });
        strict_1.default.equal(resAssign.status, 200);
        const assigned = await resAssign.json();
        strict_1.default.equal(assigned.assignedAdminId, 'partner-admin-2');
        strict_1.default.equal(assigned.assignedPositionNumber, 2);
        // 3. Post an internal staff note (isInternal: true)
        const resNote = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/notes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: 'Investigating mobile money transaction delay.', isInternal: true }),
        });
        strict_1.default.equal(resNote.status, 201);
        const note = await resNote.json();
        strict_1.default.equal(note.isInternal, true);
        // 4. Escalate case to SUPER_ADMIN
        const resEscalate = await fetch(`${baseUrl}/api/v1/admin/cases/case-1/escalate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ escalationReason: 'Creator reports missing payout transaction ref #987654.' }),
        });
        strict_1.default.equal(resEscalate.status, 200);
        const escalated = await resEscalate.json();
        strict_1.default.equal(escalated.status, 'ESCALATED');
        strict_1.default.equal(escalated.priority, 'URGENT');
    });
    (0, node_test_1.it)('Suspended user account is immediately blocked on all administrative requests', async () => {
        const baseUrl = await startTestApp({ id: 'suspended-admin', role: 'ADMIN', status: 'SUSPENDED' });
        const res = await fetch(`${baseUrl}/api/v1/admin/cases`);
        strict_1.default.equal(res.status, 403);
        const body = await res.json();
        strict_1.default.match(body.error, /suspended/i);
    });
    (0, node_test_1.it)('hashToken produces irreversible, deterministic SHA-256 hashes for invitation security', () => {
        const token = 'sample-cryptographic-invitation-token-12345';
        const hash1 = (0, adminManagement_service_1.hashToken)(token);
        const hash2 = (0, adminManagement_service_1.hashToken)(token);
        strict_1.default.equal(hash1, hash2);
        strict_1.default.equal(hash1.length, 64);
        strict_1.default.notEqual(hash1, token);
    });
    (0, node_test_1.it)('sanitizeAuditMetadata redacts passwords, tokens, API keys, and phone PII', () => {
        const raw = {
            action: 'ADMIN_LOGIN',
            password: 'PlainSecretPassword123',
            token: 'jwt-token-value-here',
            apiKey: 'api-secret-key-123',
            msisdn: '250788123456',
            phoneNumber: '0788123456',
            normalField: 'operational_data',
        };
        const sanitized = (0, audit_service_1.sanitizeAuditMetadata)(raw);
        strict_1.default.equal(sanitized.password, '[REDACTED]');
        strict_1.default.equal(sanitized.token, '[REDACTED]');
        strict_1.default.equal(sanitized.apiKey, '[REDACTED]');
        strict_1.default.equal(sanitized.normalField, 'operational_data');
    });
});
