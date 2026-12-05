"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ceoDashboardRouter = void 0;
const express_1 = __importDefault(require("express"));
const admin_1 = require("../middleware/admin");
const rbac_1 = require("../middleware/rbac");
const ceoDashboard_service_1 = require("../services/ceoDashboard.service");
const audit_service_1 = require("../services/audit.service");
const currencies_1 = require("../services/finance/currencies");
const settlements_route_1 = require("./settlements.route");
const router = express_1.default.Router();
// CEO Platform Overview: SUPER_ADMIN ONLY
router.get('/ceo/overview', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const overview = await (0, ceoDashboard_service_1.getCompanyOverview)();
        res.status(200).json(overview);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// CEO Admin Oversight: SUPER_ADMIN ONLY
router.get('/ceo/admin-oversight', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const oversight = await (0, ceoDashboard_service_1.getAdminOversight)();
        res.status(200).json(oversight);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// CEO Financial Intelligence: SUPER_ADMIN ONLY (Guarded against all non-owners)
router.get('/ceo/financial-intelligence', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const finances = await (0, ceoDashboard_service_1.getFinancialIntelligence)();
        res.status(200).json(finances);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Platform operational health: Admins with platform.view_health or SUPER_ADMIN
router.get('/platform/health', (0, rbac_1.requirePermission)('platform.view_health'), async (_req, res) => {
    try {
        const health = await (0, ceoDashboard_service_1.getPlatformHealthOverview)(true);
        res.status(200).json(health);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Platform operational overview: Admins with platform.view_health or SUPER_ADMIN
router.get('/operational-overview', (0, rbac_1.requirePermission)('platform.view_health'), async (_req, res) => {
    try {
        const overview = await (0, ceoDashboard_service_1.getOperationalOverview)();
        res.status(200).json(overview);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Creator Financial Records: SUPER_ADMIN ONLY
// Strictly restricted to Founder/CEO. Never exposed to ordinary ADMINs.
router.get('/creator-support/channels/:channelId/financial-summary', admin_1.requireSuperAdmin, async (req, res) => {
    try {
        const targetCurrency = typeof req.query.currency === 'string' && req.query.currency.trim()
            ? req.query.currency.trim().toUpperCase()
            : undefined;
        const summary = await (0, ceoDashboard_service_1.getCreatorFinancialSummary)(req.params.channelId, targetCurrency);
        res.status(200).json(summary);
    }
    catch (error) {
        if (error instanceof currencies_1.InvalidCurrencyError) {
            return res.status(error.statusCode).json({ error: error.message, code: error.code });
        }
        res.status(404).json({ error: error instanceof Error ? error.message : 'Channel financial details not found.' });
    }
});
// Creator Operational Profile Lookup: Accessible to Partner Admins (via creators.view)
// Returns operational standing, WTP status, subscriber count, video count, strike history, support cases.
// STRICT INVARIANT: Never returns wallet balance or payout ledger data.
router.get('/creator-support/channels/:channelId/operational-profile', (0, rbac_1.requirePermission)('creators.view'), async (req, res) => {
    try {
        const profile = await (0, ceoDashboard_service_1.getCreatorOperationalProfile)(req.params.channelId);
        res.status(200).json(profile);
    }
    catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Channel profile not found.' });
    }
});
// Staff Workload & Performance: SUPER_ADMIN ONLY
router.get('/staff/workload', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const workload = await (0, ceoDashboard_service_1.getStaffWorkload)();
        res.status(200).json(workload);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// My Operational Activity History: Accessible to Partner Admins
router.get('/staff/my-activity', (0, rbac_1.requirePermission)('audit.view_operational'), async (req, res) => {
    try {
        const result = await (0, audit_service_1.listAuditLogs)({
            skip: 0,
            limit: 100,
            operationalOnly: true,
        });
        const myLogs = result.logs.filter((log) => log.actorId === req.user.id);
        res.status(200).json({
            logs: myLogs,
            total: myLogs.length,
        });
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Advertising Provider Settlements Oversight & Persistent Lifecycle: SUPER_ADMIN ONLY
router.use('/monetization/provider-settlements', (0, settlements_route_1.createProviderSettlementsRouter)({
    includeLegacySummary: true,
    requireOwnerMiddleware: admin_1.requireSuperAdmin,
}));
// Payments & Mobile Money Provider Oversight: SUPER_ADMIN ONLY
router.get('/payments/summary', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const payments = await (0, ceoDashboard_service_1.getPaymentsSummary)();
        res.status(200).json(payments);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Security & Access Monitoring: SUPER_ADMIN ONLY
router.get('/security/access-monitoring', admin_1.requireSuperAdmin, async (_req, res) => {
    try {
        const security = await (0, ceoDashboard_service_1.getSecurityAccessMonitoring)();
        res.status(200).json(security);
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
// Audit logs:
// SUPER_ADMIN sees all; ordinary Admins with audit.view_operational see operational logs only.
router.get('/audit-logs', (0, rbac_1.requirePermission)('audit.view_operational'), async (req, res) => {
    try {
        const page = parseInt(req.query.page, 10) || 1;
        const limit = parseInt(req.query.limit, 10) || 50;
        const skip = (Math.max(1, page) - 1) * Math.min(limit, 100);
        const action = typeof req.query.action === 'string' ? req.query.action : undefined;
        const targetResource = typeof req.query.targetResource === 'string' ? req.query.targetResource : undefined;
        const outcome = typeof req.query.outcome === 'string' && ['SUCCESS', 'FAILED', 'DENIED'].includes(req.query.outcome)
            ? req.query.outcome
            : undefined;
        const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
        const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
        const isSuperAdmin = req.user.role === 'SUPER_ADMIN';
        const result = await (0, audit_service_1.listAuditLogs)({
            skip,
            limit,
            action,
            targetResource,
            outcome,
            startDate,
            endDate,
            operationalOnly: !isSuperAdmin,
        });
        res.status(200).json({
            ...result,
            page,
            limit,
            totalPages: Math.ceil(result.total / limit) || 1,
        });
    }
    catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
});
exports.ceoDashboardRouter = router;
