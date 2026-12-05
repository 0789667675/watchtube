import express, { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/admin';
import { requirePermission } from '../middleware/rbac';
import {
  getCompanyOverview,
  getAdminOversight,
  getPlatformHealthOverview,
  getOperationalOverview,
  getFinancialIntelligence,
  getCreatorFinancialSummary,
  getCreatorOperationalProfile,
  getStaffWorkload,
  getProviderSettlementsSummary,
  getPaymentsSummary,
  getSecurityAccessMonitoring,
} from '../services/ceoDashboard.service';
import { listAuditLogs } from '../services/audit.service';
import { InvalidCurrencyError } from '../services/finance/currencies';
import { createProviderSettlementsRouter } from './settlements.route';

const router = express.Router();

// CEO Platform Overview: SUPER_ADMIN ONLY
router.get('/ceo/overview', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const overview = await getCompanyOverview();
    res.status(200).json(overview);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// CEO Admin Oversight: SUPER_ADMIN ONLY
router.get('/ceo/admin-oversight', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const oversight = await getAdminOversight();
    res.status(200).json(oversight);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// CEO Financial Intelligence: SUPER_ADMIN ONLY (Guarded against all non-owners)
router.get('/ceo/financial-intelligence', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const finances = await getFinancialIntelligence();
    res.status(200).json(finances);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Platform operational health: Admins with platform.view_health or SUPER_ADMIN
router.get('/platform/health', requirePermission('platform.view_health'), async (_req: AuthRequest, res: Response) => {
  try {
    const health = await getPlatformHealthOverview(true);
    res.status(200).json(health);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Platform operational overview: Admins with platform.view_health or SUPER_ADMIN
router.get('/operational-overview', requirePermission('platform.view_health'), async (_req: AuthRequest, res: Response) => {
  try {
    const overview = await getOperationalOverview();
    res.status(200).json(overview);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Creator Financial Records: SUPER_ADMIN ONLY
// Strictly restricted to Founder/CEO. Never exposed to ordinary ADMINs.
router.get(
  '/creator-support/channels/:channelId/financial-summary',
  requireSuperAdmin,
  async (req: AuthRequest, res: Response) => {
    try {
      const targetCurrency =
        typeof req.query.currency === 'string' && req.query.currency.trim()
          ? req.query.currency.trim().toUpperCase()
          : undefined;
      const summary = await getCreatorFinancialSummary(req.params.channelId, targetCurrency);
      res.status(200).json(summary);
    } catch (error) {
      if (error instanceof InvalidCurrencyError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      res.status(404).json({ error: error instanceof Error ? error.message : 'Channel financial details not found.' });
    }
  },
);

// Creator Operational Profile Lookup: Accessible to Partner Admins (via creators.view)
// Returns operational standing, WTP status, subscriber count, video count, strike history, support cases.
// STRICT INVARIANT: Never returns wallet balance or payout ledger data.
router.get(
  '/creator-support/channels/:channelId/operational-profile',
  requirePermission('creators.view'),
  async (req: AuthRequest, res: Response) => {
    try {
      const profile = await getCreatorOperationalProfile(req.params.channelId);
      res.status(200).json(profile);
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : 'Channel profile not found.' });
    }
  },
);

// Staff Workload & Performance: SUPER_ADMIN ONLY
router.get('/staff/workload', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const workload = await getStaffWorkload();
    res.status(200).json(workload);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// My Operational Activity History: Accessible to Partner Admins
router.get('/staff/my-activity', requirePermission('audit.view_operational'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await listAuditLogs({
      skip: 0,
      limit: 100,
      operationalOnly: true,
    });
    const myLogs = result.logs.filter((log: any) => log.actorId === req.user!.id);
    res.status(200).json({
      logs: myLogs,
      total: myLogs.length,
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Advertising Provider Settlements Oversight & Persistent Lifecycle: SUPER_ADMIN ONLY
router.use(
  '/monetization/provider-settlements',
  createProviderSettlementsRouter({
    includeLegacySummary: true,
    requireOwnerMiddleware: requireSuperAdmin,
  })
);

// Payments & Mobile Money Provider Oversight: SUPER_ADMIN ONLY
router.get('/payments/summary', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const payments = await getPaymentsSummary();
    res.status(200).json(payments);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Security & Access Monitoring: SUPER_ADMIN ONLY
router.get('/security/access-monitoring', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const security = await getSecurityAccessMonitoring();
    res.status(200).json(security);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

// Audit logs:
// SUPER_ADMIN sees all; ordinary Admins with audit.view_operational see operational logs only.
router.get('/audit-logs', requirePermission('audit.view_operational'), async (req: AuthRequest, res: Response) => {
  try {
    const page = parseInt(req.query.page as string, 10) || 1;
    const limit = parseInt(req.query.limit as string, 10) || 50;
    const skip = (Math.max(1, page) - 1) * Math.min(limit, 100);
    const action = typeof req.query.action === 'string' ? req.query.action : undefined;
    const targetResource = typeof req.query.targetResource === 'string' ? req.query.targetResource : undefined;
    const outcome = typeof req.query.outcome === 'string' && ['SUCCESS', 'FAILED', 'DENIED'].includes(req.query.outcome)
      ? (req.query.outcome as 'SUCCESS' | 'FAILED' | 'DENIED')
      : undefined;
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const isSuperAdmin = req.user!.role === 'SUPER_ADMIN';

    const result = await listAuditLogs({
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
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
  }
});

export const ceoDashboardRouter = router;
