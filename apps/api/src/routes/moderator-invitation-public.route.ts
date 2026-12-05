import express, { Request, Response } from 'express';
import { z } from 'zod';
import {
  acceptModeratorInvitation,
  verifyModeratorInvitation,
} from '../services/moderatorManagement.service';

const TOKEN_SCHEMA = z.string().regex(/^[a-f0-9]{64}$/i);
const ACCEPT_SCHEMA = z.object({
  token: TOKEN_SCHEMA,
  password: z.string().min(8).max(256),
}).strict();
const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 20;

export interface ModeratorInvitationPublicService {
  verifyModeratorInvitation(token: string): Promise<{ valid: boolean; error?: string; invitation?: unknown }>;
  acceptModeratorInvitation(input: { token: string; password: string }): Promise<{ userId: string; email: string }>;
}

export function createModeratorInvitationPublicRouter(
  service: ModeratorInvitationPublicService = {
    verifyModeratorInvitation,
    acceptModeratorInvitation,
  },
) {
  const router = express.Router();
  const requestBuckets = new Map<string, { count: number; resetAt: number }>();

  const consumeRateLimit = (req: Request): number => {
    const key = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const current = requestBuckets.get(key);
    if (!current || now >= current.resetAt) {
      requestBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
      return 0;
    }
    if (current.count >= MAX_REQUESTS_PER_WINDOW) {
      return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    }
    current.count += 1;
    return 0;
  };

  const throttled = (req: Request, res: Response): boolean => {
    const retryAfter = consumeRateLimit(req);
    if (!retryAfter) return false;
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
    return true;
  };

  router.get('/verify/:token', async (req: Request, res: Response) => {
    if (throttled(req, res)) return;
    const token = TOKEN_SCHEMA.safeParse(req.params.token);
    if (!token.success) return res.status(400).json({ error: 'Invalid or unknown invitation token.' });
    try {
      const result = await service.verifyModeratorInvitation(token.data);
      if (!result.valid) return res.status(400).json({ error: result.error });
      return res.status(200).json(result.invitation);
    } catch (error) {
      console.error('[ModeratorInvitation] Verification failed.');
      return res.status(503).json({ error: 'Moderator invitation verification is temporarily unavailable.' });
    }
  });

  router.post('/accept', async (req: Request, res: Response) => {
    if (throttled(req, res)) return;
    const parsed = ACCEPT_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A valid invitation token and password of at least 8 characters are required.' });
    }
    try {
      const result = await service.acceptModeratorInvitation(parsed.data);
      return res.status(201).json({
        success: true,
        message: 'Moderator account activated. You may now sign in.',
        account: { userId: result.userId, email: result.email, role: 'MODERATOR' },
      });
    } catch (error) {
      if (error instanceof Error && /invalid|expired|already|exists/i.test(error.message)) {
        return res.status(400).json({ error: error.message });
      }
      console.error('[ModeratorInvitation] Acceptance failed.');
      return res.status(503).json({ error: 'Moderator invitation acceptance is temporarily unavailable.' });
    }
  });

  return router;
}

export const moderatorInvitationPublicRouter = createModeratorInvitationPublicRouter();
