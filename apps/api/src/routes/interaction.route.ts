import express, { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { db as prisma, type Prisma } from '@watchtube/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { publicRepliesWhere, publicTopLevelCommentsWhere, publicVideoSelect, publicVideoWhere } from '../security/publicContent';
import { sendDatabaseErrorResponse } from '../config/databaseErrors';

const uuidSchema = z.string().uuid();

const subscriptionPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

interface SubscriptionFeedRepository {
  findChannelIds(userId: string): Promise<Array<{ channelId: string }>>;
  findVideos(query: Prisma.VideoFindManyArgs): Promise<unknown[]>;
}

export interface InteractionRepository {
  findPublicVideo(videoId: string): Promise<{ id: string } | null>;
  findReaction(userId: string, videoId: string): Promise<{ id: string; isDislike: boolean } | null>;
  toggleReaction(userId: string, videoId: string, isDislike: boolean): Promise<{ isLiked: boolean; isDisliked: boolean }>;
  findPublicChannelForSubscription(channelId: string): Promise<{ id: string; userId: string } | null>;
  findSubscription(userId: string, channelId: string): Promise<{ id: string } | null>;
  toggleSubscription(userId: string, channelId: string): Promise<{ isSubscribed: boolean }>;
  listComments(videoId: string, cursor: string | undefined, limit: number): Promise<Array<{ id: string } & Record<string, unknown>>>;
  listReplies(parentId: string): Promise<Array<Record<string, unknown>>>;
  findTopLevelComment(parentId: string, videoId: string): Promise<{ id: string } | null>;
  createComment(input: { videoId: string; userId: string; content: string; parentId?: string | null }): Promise<Record<string, unknown>>;
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: string }).code === 'P2002';
}

const defaultInteractionRepository: InteractionRepository = {
  findPublicVideo: (videoId) =>
    prisma.video.findFirst({
      where: publicVideoWhere(videoId),
      select: { id: true },
    }),
  findReaction: (userId, videoId) =>
    prisma.videoLike.findUnique({
      where: { userId_videoId: { userId, videoId } },
      select: { id: true, isDislike: true },
    }),
  toggleReaction: async (userId, videoId, isDislike) => {
    const existingLike = await prisma.videoLike.findUnique({
      where: { userId_videoId: { userId, videoId } },
    });

    if (existingLike) {
      if (existingLike.isDislike === isDislike) {
        await prisma.videoLike.delete({ where: { id: existingLike.id } });
      } else {
        await prisma.videoLike.update({
          where: { id: existingLike.id },
          data: { isDislike },
        });
      }
    } else {
      try {
        await prisma.videoLike.create({
          data: { userId, videoId, isDislike },
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        await prisma.videoLike.update({
          where: { userId_videoId: { userId, videoId } },
          data: { isDislike },
        });
      }
    }

    const updatedLike = await prisma.videoLike.findUnique({
      where: { userId_videoId: { userId, videoId } },
      select: { isDislike: true },
    });
    return {
      isLiked: updatedLike ? !updatedLike.isDislike : false,
      isDisliked: updatedLike?.isDislike ?? false,
    };
  },
  findPublicChannelForSubscription: (channelId) =>
    prisma.channel.findFirst({
      where: {
        id: channelId,
        user: { status: { notIn: ['RESTRICTED', 'SUSPENDED'] } },
      },
      select: { id: true, userId: true },
    }),
  findSubscription: (userId, channelId) =>
    prisma.subscription.findUnique({
      where: { subscriberId_channelId: { subscriberId: userId, channelId } },
      select: { id: true },
    }),
  toggleSubscription: async (userId, channelId) => {
    const existingSub = await prisma.subscription.findUnique({
      where: { subscriberId_channelId: { subscriberId: userId, channelId } },
    });

    if (existingSub) {
      await prisma.$transaction([
        prisma.subscription.delete({ where: { id: existingSub.id } }),
        prisma.channel.updateMany({
          where: { id: channelId, subscriberCount: { gt: 0 } },
          data: { subscriberCount: { decrement: 1 } },
        }),
      ]);
      return { isSubscribed: false };
    }

    await prisma.$transaction([
      prisma.subscription.create({ data: { subscriberId: userId, channelId } }),
      prisma.channel.update({ where: { id: channelId }, data: { subscriberCount: { increment: 1 } } }),
    ]);
    return { isSubscribed: true };
  },
  listComments: (videoId, cursor, limit) =>
    prisma.comment.findMany({
      where: publicTopLevelCommentsWhere(videoId),
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
        _count: { select: { replies: true } },
      },
    }),
  listReplies: (parentId) =>
    prisma.comment.findMany({
      where: publicRepliesWhere(parentId),
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
      },
    }),
  findTopLevelComment: (parentId, videoId) =>
    prisma.comment.findFirst({
      where: { id: parentId, videoId, parentId: null },
      select: { id: true },
    }),
  createComment: ({ videoId, userId, content, parentId }) =>
    prisma.comment.create({
      data: { videoId, userId, content, parentId },
      include: {
        user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
        _count: { select: { replies: true } },
      },
    }),
};

export function createSubscriptionFeedRouter(
  authenticateMiddleware: RequestHandler,
  repository: SubscriptionFeedRepository = {
    findChannelIds: async (userId) => prisma.subscription.findMany({
      where: { subscriberId: userId },
      select: { channelId: true },
    }),
    findVideos: (query) => prisma.video.findMany(query),
  },
) {
  const router = express.Router();

  router.get('/feed/subscriptions', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = subscriptionPageQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid pagination parameters' });
        return;
      }
      const { page, limit } = parsed.data;
      const skip = (page - 1) * limit;
      const userId = req.user!.id;
      const subscriptions = await repository.findChannelIds(userId);
      const channelIds = [...new Set(subscriptions.map((subscription) => subscription.channelId))];
      if (channelIds.length === 0) {
        res.status(200).json({
          videos: [],
          pagination: { page, limit, hasMore: false },
        });
        return;
      }
      const matches = await repository.findVideos({
        where: {
          channelId: { in: channelIds },
          status: { in: ['READY', 'PUBLISHED'] },
          visibility: 'PUBLIC',
          isShort: false,
          copyrightReviewStatus: { not: 'BLOCKED' },
          channel: { user: { status: { notIn: ['RESTRICTED', 'SUSPENDED'] } } },
        },
        skip,
        take: limit + 1,
        orderBy: [
          { publishedAt: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        select: publicVideoSelect,
      });
      res.status(200).json({
        videos: matches.slice(0, limit),
        pagination: { page, limit, hasMore: matches.length > limit },
      });
    } catch (error) {
      sendDatabaseErrorResponse(
        res,
        error,
        'Subscriptions are temporarily unavailable because the database is unavailable.',
      );
    }
  });

  return router;
}

export function createInteractionRouter(
  authenticateMiddleware: RequestHandler = authenticate,
  repository: InteractionRepository = defaultInteractionRepository,
) {
  const router = express.Router();

  router.get('/videos/:id/like-status', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid video identifier' });
        return;
      }
      const videoId = parsedId.data;
      const video = await repository.findPublicVideo(videoId);
      if (!video) return res.status(404).json({ error: 'Video not found or not available' });
      const like = await repository.findReaction(req.user!.id, videoId);
      res.status(200).json({
        isLiked: like ? !like.isDislike : false,
        isDisliked: like?.isDislike ?? false,
      });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Video reaction status is temporarily unavailable.');
    }
  });

  router.post('/videos/:id/like', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid video identifier' });
        return;
      }
      const videoId = parsedId.data;
      const userId = req.user!.id;
      const { isDislike } = z.object({ isDislike: z.boolean() }).parse(req.body);
      const video = await repository.findPublicVideo(videoId);
      if (!video) return res.status(404).json({ error: 'Video not found or not available' });

      const updated = await repository.toggleReaction(userId, videoId, isDislike);
      res.status(200).json({
        success: true,
        isLiked: updated.isLiked,
        isDisliked: updated.isDisliked,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      sendDatabaseErrorResponse(res, error, 'Video interaction is temporarily unavailable because the database is unavailable.');
    }
  });

  router.post('/videos/:id/not-interested', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid video identifier' });
        return;
      }
      const { action } = z.object({ action: z.enum(['set', 'remove']) }).parse(req.body);
      const videoId = parsedId.data;
      const userId = req.user!.id;
      const video = await repository.findPublicVideo(videoId);
      if (!video) return res.status(404).json({ error: 'Video not found or not available' });

      const existing = await repository.findReaction(userId, videoId);
      if (action === 'remove') {
        if (existing?.isDislike) {
          await repository.toggleReaction(userId, videoId, true);
        }
      } else if (!existing?.isDislike) {
        await repository.toggleReaction(userId, videoId, true);
      }

      const updated = await repository.findReaction(userId, videoId);
      res.status(200).json({
        success: true,
        isNotInterested: updated?.isDislike ?? false,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid feedback action' });
        return;
      }
      sendDatabaseErrorResponse(res, error, 'Not interested feedback is temporarily unavailable.');
    }
  });

  router.post('/channels/:id/subscribe', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid channel identifier' });
        return;
      }
      const channelId = parsedId.data;
      const userId = req.user!.id;

      const channel = await repository.findPublicChannelForSubscription(channelId);
      if (!channel) return res.status(404).json({ error: 'Channel not found' });
      if (channel.userId === userId) return res.status(400).json({ error: 'Cannot subscribe to own channel' });

      const result = await repository.toggleSubscription(userId, channelId);
      res.status(200).json(result);
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Subscription changes are temporarily unavailable because the database is unavailable.');
    }
  });

  router.get('/channels/:id/subscription-status', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid channel identifier' });
        return;
      }
      const channelId = parsedId.data;
      const userId = req.user!.id;
      const existingSub = await repository.findSubscription(userId, channelId);
      res.status(200).json({ isSubscribed: Boolean(existingSub) });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Subscription status is temporarily unavailable because the database is unavailable.');
    }
  });

  router.get('/videos/:id/comments', async (req: Request, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid video identifier' });
        return;
      }
      const cursorRaw = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : undefined;
      if (cursorRaw !== undefined && !uuidSchema.safeParse(cursorRaw).success) {
        res.status(400).json({ error: 'Invalid comments cursor' });
        return;
      }
      const videoId = parsedId.data;
      const limit = 20;

      const comments = await repository.listComments(videoId, cursorRaw, limit);

      let nextCursor: string | undefined;
      if (comments.length > limit) {
        const nextItem = comments.pop();
        nextCursor = nextItem!.id;
      }

      res.status(200).json({ comments, nextCursor });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Comments are temporarily unavailable because the database is unavailable.');
    }
  });

  router.get('/comments/:id/replies', async (req: Request, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid comment identifier' });
        return;
      }
      const replies = await repository.listReplies(parsedId.data);
      res.status(200).json(replies);
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Replies are temporarily unavailable because the database is unavailable.');
    }
  });

  router.post('/videos/:id/comments', authenticateMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid video identifier' });
        return;
      }
      const videoId = parsedId.data;
      const userId = req.user!.id;
      const { content, parentId } = z.object({
        content: z.string().trim().min(1).max(1000),
        parentId: z.string().uuid().optional().nullable(),
      }).parse(req.body);
      const video = await repository.findPublicVideo(videoId);
      if (!video) return res.status(404).json({ error: 'Video not found or not available' });
      if (parentId) {
        const parent = await repository.findTopLevelComment(parentId, videoId);
        if (!parent) return res.status(404).json({ error: 'Parent comment not found' });
      }

      const comment = await repository.createComment({ videoId, userId, content, parentId });

      res.status(201).json(comment);
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      sendDatabaseErrorResponse(res, error, 'Comment submission is temporarily unavailable because the database is unavailable.');
    }
  });

  return router;
}

const interactionRouter = createInteractionRouter();
interactionRouter.use(createSubscriptionFeedRouter(authenticate));

export { interactionRouter };
