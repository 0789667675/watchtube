import express, { Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { requireSuperAdmin, requireAdministrator } from '../middleware/admin';
import {
  getAdminDirectory,
  getAdminPositions,
  issueAdminPasswordReset,
  inviteAdmin,
  listAdminInvitations,
  revokeInvitation,
  resendInvitation,
  suspendAdmin,
  restoreAdmin,
  revokeAdminPosition,
  revokeAdminSessions,
  updateAdminPermissions,
} from '../services/adminManagement.service';

type AdminManagementService = {
  getAdminDirectory: typeof getAdminDirectory;
  getAdminPositions: typeof getAdminPositions;
  issueAdminPasswordReset: typeof issueAdminPasswordReset;
  inviteAdmin: typeof inviteAdmin;
  listAdminInvitations: typeof listAdminInvitations;
  revokeInvitation: typeof revokeInvitation;
  resendInvitation: typeof resendInvitation;
  suspendAdmin: typeof suspendAdmin;
  restoreAdmin: typeof restoreAdmin;
  revokeAdminPosition: typeof revokeAdminPosition;
  revokeAdminSessions: typeof revokeAdminSessions;
  updateAdminPermissions: typeof updateAdminPermissions;
};

const DEFAULT_SERVICE: AdminManagementService = {
  getAdminDirectory,
  getAdminPositions,
  issueAdminPasswordReset,
  inviteAdmin,
  listAdminInvitations,
  revokeInvitation,
  resendInvitation,
  suspendAdmin,
  restoreAdmin,
  revokeAdminPosition,
  revokeAdminSessions,
  updateAdminPermissions,
};

export function createAdminManagementRouter(
  serviceOverrides: Partial<AdminManagementService> = {},
): express.Router {
  const router = express.Router();
  const service = { ...DEFAULT_SERVICE, ...serviceOverrides };
  const partnerResetBuckets = new Map<string, { count: number; resetAt: number }>();

  // Full staff roster with account identities: SUPER_ADMIN ONLY.
  router.get('/positions', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const positions = await service.getAdminPositions();
      res.status(200).json(positions);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  // Limited assignment directory for collaborative case routing: no emails or account state.
  router.get('/directory', requireAdministrator, async (_req: AuthRequest, res: Response) => {
    try {
      const positions = await service.getAdminDirectory();
      res.status(200).json(positions);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  const inviteSchema = z.object({
    email: z.string().email(),
    positionNumber: z.number().int().min(1).max(3),
    assignment: z.string().min(3),
    customPermissions: z.array(z.string()).optional(),
  });

  // Invite partner to an available position: SUPER_ADMIN ONLY
  router.post('/invitations', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = inviteSchema.parse(req.body);
      const result = await service.inviteAdmin({
        email: parsed.email,
        positionNumber: parsed.positionNumber,
        assignment: parsed.assignment,
        customPermissions: parsed.customPermissions,
        invitedById: req.user!.id,
      });
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid invitation request parameters.' });
        return;
      }
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to send invitation.' });
    }
  });

  // List all invitations: SUPER_ADMIN ONLY
  router.get('/invitations', requireSuperAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const invitations = await service.listAdminInvitations();
      res.status(200).json(invitations);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  // Revoke a pending invitation: SUPER_ADMIN ONLY
  router.post('/invitations/:id/revoke', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const updated = await service.revokeInvitation(req.params.id, req.user!.id);
      res.status(200).json(updated);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to revoke invitation.' });
    }
  });

  // Resend an invitation: SUPER_ADMIN ONLY
  router.post('/invitations/:id/resend', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const result = await service.resendInvitation(req.params.id, req.user!.id);
      res.status(200).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to resend invitation.' });
    }
  });

  // Suspend an admin position: SUPER_ADMIN ONLY
  router.post('/positions/:positionNumber/suspend', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = await service.suspendAdmin(positionNumber, req.user!.id, reason);
      res.status(200).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to suspend admin.' });
    }
  });

  // Restore a suspended admin position: SUPER_ADMIN ONLY
  router.post('/positions/:positionNumber/restore', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const result = await service.restoreAdmin(positionNumber, req.user!.id);
      res.status(200).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to restore admin.' });
    }
  });

  // Revoke an admin position: SUPER_ADMIN ONLY
  router.post('/positions/:positionNumber/revoke', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = await service.revokeAdminPosition(positionNumber, req.user!.id, reason);
      res.status(200).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to revoke admin.' });
    }
  });

  router.post('/positions/:positionNumber/sessions/revoke', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const result = await service.revokeAdminSessions(positionNumber, req.user!.id);
      res.status(200).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to revoke admin sessions.' });
    }
  });

  router.post('/positions/:positionNumber/password-reset', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const key = `${req.user!.id}:${positionNumber}`;
      const existing = partnerResetBuckets.get(key);
      const timestamp = Date.now();
      if (!existing || timestamp >= existing.resetAt) {
        partnerResetBuckets.set(key, { count: 1, resetAt: timestamp + 10 * 60_000 });
      } else {
        existing.count += 1;
        if (existing.count > 3) {
          res.setHeader('Retry-After', String(Math.ceil((existing.resetAt - timestamp) / 1000)));
          res.status(429).json({ error: 'Too many partner password reset requests. Try again later.' });
          return;
        }
      }
      const result = await service.issueAdminPasswordReset(positionNumber, req.user!.id);
      res.status(201).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to issue password reset.' });
    }
  });

  const permissionsUpdateSchema = z.object({
    assignment: z.string().min(2),
    permissions: z.array(z.string()),
  });

  // Update an admin's assignment and custom permissions: SUPER_ADMIN ONLY
  router.patch('/positions/:positionNumber/permissions', requireSuperAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const positionNumber = parseInt(req.params.positionNumber, 10);
      const parsed = permissionsUpdateSchema.parse(req.body);
      const updated = await service.updateAdminPermissions(
        positionNumber,
        parsed.assignment,
        parsed.permissions,
        req.user!.id,
      );
      res.status(200).json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid permissions update parameters.' });
        return;
      }
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to update permissions.' });
    }
  });

  return router;
}

export const adminManagementRouter = createAdminManagementRouter();
