import express, { Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';
import {
  listAssignedModeratorReports,
  resolveAssignedModeratorReport,
} from '../services/moderatorModeration.service';

export interface ModeratorModerationService {
  listAssignedModeratorReports(userId: string): Promise<unknown[]>;
  resolveAssignedModeratorReport(input: {
    userId: string;
    reportId: string;
    status: 'ACTION_TAKEN' | 'DISMISSED';
    actorRole: string;
  }): Promise<unknown>;
}

export function createModeratorModerationRouter(
  service: ModeratorModerationService = {
    listAssignedModeratorReports,
    resolveAssignedModeratorReport,
  },
) {
  const router = express.Router();

  router.get('/reports', requirePermission('moderation.reports.view'), async (req: AuthRequest, res: Response) => {
    try {
      res.status(200).json(await service.listAssignedModeratorReports(req.user!.id));
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : 'Unable to load assigned reports.' });
    }
  });

  router.patch(
    '/reports/:reportId',
    requirePermission('moderation.reports.resolve'),
    async (req: AuthRequest, res: Response) => {
      const parsed = z.object({
        reportId: z.string().uuid(),
      }).safeParse(req.params);
      const body = z.object({ status: z.enum(['ACTION_TAKEN', 'DISMISSED']) }).strict().safeParse(req.body);
      if (!parsed.success || !body.success) {
        return res.status(400).json({ error: 'Invalid report moderation request.' });
      }
      try {
        const report = await service.resolveAssignedModeratorReport({
          userId: req.user!.id,
          reportId: parsed.data.reportId,
          status: body.data.status,
          actorRole: req.user!.role,
        });
        return res.status(200).json(report);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to moderate assigned report.';
        const status = /not assigned|no longer available|inactive|not allowed/i.test(message) ? 403 : 503;
        return res.status(status).json({ error: message });
      }
    },
  );
  return router;
}

export const moderatorModerationRouter = createModeratorModerationRouter();
