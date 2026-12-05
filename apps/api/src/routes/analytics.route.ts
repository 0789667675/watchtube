import { createHash } from 'crypto';
import express, { RequestHandler, Response } from 'express';
import { z } from 'zod';
import { db as prisma } from '@watchtube/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { sendDatabaseErrorResponse } from '../config/databaseErrors';
import { publicVideoAccessWhere } from '../security/publicContent';

export interface ViewerTelemetryRepository {
  findPublicVideo(videoId: string): Promise<{ id: string; duration: number | null } | null>;
  getWatchHistory(userId: string, videoId: string): Promise<{ lastPositionSeconds: number; completed: boolean } | null>;
  findRecentValidView(videoId: string, sessionId: string, userId: string | undefined): Promise<{ id: string } | null>;
  incrementViews(videoId: string): Promise<void>;
  createViewEvent(input: {
    videoId: string;
    userId: string | undefined;
    sessionId: string;
    watchDurationSeconds: number;
    isValidView: boolean;
    ipHash: string;
  }): Promise<void>;
  upsertWatchHistory(input: {
    userId: string;
    videoId: string;
    currentPosition: number;
    completed: boolean;
  }): Promise<void>;
}

const defaultAnalyticsRepository: ViewerTelemetryRepository = {
  findPublicVideo: (videoId) =>
    prisma.video.findFirst({
      where: { id: videoId, ...publicVideoAccessWhere() },
      select: { id: true, duration: true },
    }),
  getWatchHistory: (userId, videoId) =>
    prisma.watchHistory.findUnique({
      where: {
        userId_videoId: { userId, videoId },
      },
      select: { lastPositionSeconds: true, completed: true },
    }),
  findRecentValidView: (videoId, sessionId, userId) => {
    const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
    return prisma.videoViewEvent.findFirst({
      where: {
        videoId,
        OR: [
          { sessionId },
          ...(userId ? [{ userId }] : []),
        ],
        isValidView: true,
        createdAt: { gte: thirtyMinutesAgo },
      },
      select: { id: true },
    });
  },
  incrementViews: async (videoId) => {
    await prisma.video.update({
      where: { id: videoId },
      data: { viewsCount: { increment: 1 } },
    });
  },
  createViewEvent: async (input) => {
    await prisma.videoViewEvent.create({
      data: {
        videoId: input.videoId,
        userId: input.userId,
        sessionId: input.sessionId,
        watchDurationSeconds: input.watchDurationSeconds,
        isValidView: input.isValidView,
        ipHash: input.ipHash,
      },
    });
  },
  upsertWatchHistory: async (input) => {
    await prisma.watchHistory.upsert({
      where: { userId_videoId: { userId: input.userId, videoId: input.videoId } },
      update: { lastPositionSeconds: input.currentPosition, completed: input.completed },
      create: {
        userId: input.userId,
        videoId: input.videoId,
        lastPositionSeconds: input.currentPosition,
        completed: input.completed,
      },
    });
  },
};

const telemetrySchema = z.object({
  videoId: z.string().uuid(),
  sessionId: z.string().trim().min(1).max(128),
  currentPosition: z.number().finite().nonnegative().max(86400),
  durationWatched: z.number().finite().nonnegative().max(86400),
  completed: z.boolean(),
});

export function createAnalyticsRouter(
  authenticateMiddleware: RequestHandler = authenticate,
  repository: ViewerTelemetryRepository = defaultAnalyticsRepository,
) {
  const router = express.Router();

  router.get('/history/:videoId', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({ videoId: z.string().uuid() }).safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid video id' });
        return;
      }
      const video = await repository.findPublicVideo(parsed.data.videoId);
      if (!video) {
        res.status(404).json({ error: 'Video not found or not available' });
        return;
      }
      const history = await repository.getWatchHistory(req.user!.id, parsed.data.videoId);
      res.status(200).json(history ?? { lastPositionSeconds: 0, completed: false });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Watch history is temporarily unavailable.');
    }
  });

  router.post('/telemetry', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const userId = req.user?.id;
      const { videoId, sessionId, currentPosition, durationWatched, completed } = telemetrySchema.parse(req.body);
      const ipHash = createHash('sha256').update(req.ip || 'unknown').digest('hex');

      const video = await repository.findPublicVideo(videoId);
      if (!video) return res.status(404).json({ error: 'Video not found' });

      let isValidView = false;

      if (durationWatched >= 15 || (video.duration && video.duration > 0 && durationWatched >= video.duration * 0.5)) {
        const recentView = await repository.findRecentValidView(videoId, sessionId, userId);

        if (!recentView) {
          isValidView = true;
          await repository.incrementViews(videoId);
        }
      }

      await repository.createViewEvent({
        videoId,
        userId,
        sessionId,
        watchDurationSeconds: durationWatched,
        isValidView,
        ipHash,
      });

      if (userId) {
        await repository.upsertWatchHistory({
          userId,
          videoId,
          currentPosition,
          completed,
        });
      }

      res.status(200).json({ success: true, isValidView });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      sendDatabaseErrorResponse(res, error, 'Playback activity is temporarily unavailable because the database is unavailable.');
    }
  });

  return router;
}

const analyticsRouter = createAnalyticsRouter();

export { analyticsRouter };
