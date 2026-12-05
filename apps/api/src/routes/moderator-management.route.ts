import express, { Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/admin';
import * as moderatorService from '../services/moderatorManagement.service';

const { MODERATOR_PERMISSIONS } = moderatorService;
type ModeratorManagementService = Pick<typeof moderatorService,
  | 'assignModeratorWorkload'
  | 'inviteModerator'
  | 'listModeratorAuditEvents'
  | 'listModeratorInvitations'
  | 'listModerators'
  | 'resendModeratorInvitation'
  | 'restoreModerator'
  | 'revokeModerator'
  | 'revokeModeratorInvitation'
  | 'revokeModeratorSessions'
  | 'suspendModerator'
  | 'updateModeratorAssignment'
  | 'updateModeratorPermissions'
>;

const DEFAULT_MODERATOR_SERVICE: ModeratorManagementService = {
  assignModeratorWorkload: moderatorService.assignModeratorWorkload,
  inviteModerator: moderatorService.inviteModerator,
  listModeratorAuditEvents: moderatorService.listModeratorAuditEvents,
  listModeratorInvitations: moderatorService.listModeratorInvitations,
  listModerators: moderatorService.listModerators,
  resendModeratorInvitation: moderatorService.resendModeratorInvitation,
  restoreModerator: moderatorService.restoreModerator,
  revokeModerator: moderatorService.revokeModerator,
  revokeModeratorInvitation: moderatorService.revokeModeratorInvitation,
  revokeModeratorSessions: moderatorService.revokeModeratorSessions,
  suspendModerator: moderatorService.suspendModerator,
  updateModeratorAssignment: moderatorService.updateModeratorAssignment,
  updateModeratorPermissions: moderatorService.updateModeratorPermissions,
};
const INVITE_WINDOW_MS = 60 * 60 * 1000;
const MAX_INVITES_PER_WINDOW = 5;

export function createModeratorManagementRouter(
  serviceOverrides: Partial<ModeratorManagementService> = {},
) {
  const service = { ...DEFAULT_MODERATOR_SERVICE, ...serviceOverrides };
  const router = express.Router();
  const inviteBuckets = new Map<string, { count: number; resetAt: number }>();

  const consumeInviteLimit = (actorId: string): number => {
    const now = Date.now();
    const current = inviteBuckets.get(actorId);
    if (!current || now >= current.resetAt) {
      inviteBuckets.set(actorId, { count: 1, resetAt: now + INVITE_WINDOW_MS });
      return 0;
    }
    if (current.count >= MAX_INVITES_PER_WINDOW) {
      return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    }
    current.count += 1;
    return 0;
  };

  router.use(requireSuperAdmin);

router.get('/', async (_req: AuthRequest, res: Response) => {
  try {
    const [moderators, invitations] = await Promise.all([
      service.listModerators(),
      service.listModeratorInvitations(),
    ]);
    res.status(200).json({ moderators, invitations });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to load moderator records.' });
  }
});

const invitationSchema = z.object({
  email: z.string().email(),
  assignment: z.string().trim().min(3).max(200),
  responsibilities: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  permissions: z.array(z.enum(MODERATOR_PERMISSIONS)).max(MODERATOR_PERMISSIONS.length).default([]),
}).strict();

router.post('/invitations', async (req: AuthRequest, res: Response) => {
  const retryAfter = consumeInviteLimit(req.user!.id);
  if (retryAfter) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
    return;
  }
  const parsed = invitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid moderator invitation details.' });
    return;
  }
  try {
    const result = await service.inviteModerator({ ...parsed.data, invitedById: req.user!.id });
    res.status(201).json(result);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to invite moderator.' });
  }
});

router.post('/invitations/:id/resend', async (req: AuthRequest, res: Response) => {
  const retryAfter = consumeInviteLimit(req.user!.id);
  if (retryAfter) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
    return;
  }
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: 'Invalid invitation ID.' });
  try {
    res.status(200).json(await service.resendModeratorInvitation(id.data, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to resend invitation.' });
  }
});

router.post('/invitations/:id/revoke', async (req: AuthRequest, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: 'Invalid invitation ID.' });
  try {
    res.status(200).json(await service.revokeModeratorInvitation(id.data, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke invitation.' });
  }
});

const userIdParams = z.object({ userId: z.string().uuid() });

router.patch('/:userId/assignment', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  const body = z.object({
    assignment: z.string().trim().min(3).max(200),
    responsibilities: z.array(z.string().trim().min(1).max(100)).max(20),
  }).strict().safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ error: 'Invalid moderator assignment details.' });
  }
  try {
    res.status(200).json(await service.updateModeratorAssignment(params.data.userId, body.data, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update moderator assignment.' });
  }
});

router.patch('/:userId/permissions', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  const body = z.object({
    permissions: z.array(z.enum(MODERATOR_PERMISSIONS)).max(MODERATOR_PERMISSIONS.length),
  }).strict().safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ error: 'Invalid moderator permissions.' });
  }
  try {
    res.status(200).json(await service.updateModeratorPermissions(params.data.userId, body.data.permissions, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update moderator permissions.' });
  }
});

router.put('/:userId/workload', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  const body = z.object({
    reportIds: z.array(z.string().uuid()).max(100),
  }).strict().safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ error: 'Invalid moderator workload.' });
  }
  try {
    res.status(200).json(await service.assignModeratorWorkload(params.data.userId, body.data.reportIds, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to assign moderator workload.' });
  }
});

router.post('/:userId/suspend', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ error: 'A valid moderator ID and suspension reason are required.' });
  }
  try {
    res.status(200).json(await service.suspendModerator(params.data.userId, req.user!.id, body.data.reason));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to suspend moderator.' });
  }
});

router.post('/:userId/restore', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  if (!params.success) return res.status(400).json({ error: 'Invalid moderator ID.' });
  try {
    res.status(200).json(await service.restoreModerator(params.data.userId, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to restore moderator.' });
  }
});

router.post('/:userId/sessions/revoke', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  if (!params.success) return res.status(400).json({ error: 'Invalid moderator ID.' });
  try {
    res.status(200).json(await service.revokeModeratorSessions(params.data.userId, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke moderator sessions.' });
  }
});

router.post('/:userId/revoke', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ error: 'A valid moderator ID and revocation reason are required.' });
  }
  try {
    res.status(200).json(await service.revokeModerator(params.data.userId, req.user!.id, body.data.reason));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke moderator.' });
  }
});

router.get('/:userId/audit', async (req: AuthRequest, res: Response) => {
  const params = userIdParams.safeParse(req.params);
  if (!params.success) return res.status(400).json({ error: 'Invalid moderator ID.' });
  try {
    res.status(200).json(await service.listModeratorAuditEvents(params.data.userId));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to load moderator audit history.' });
  }
});

  return router;
}

export const moderatorManagementRouter = createModeratorManagementRouter();
