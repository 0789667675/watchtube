"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.interactionRouter = void 0;
exports.createSubscriptionFeedRouter = createSubscriptionFeedRouter;
exports.createInteractionRouter = createInteractionRouter;
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const database_1 = require("@watchtube/database");
const auth_1 = require("../middleware/auth");
const publicContent_1 = require("../security/publicContent");
const databaseErrors_1 = require("../config/databaseErrors");
const uuidSchema = zod_1.z.string().uuid();
const subscriptionPageQuerySchema = zod_1.z.object({
    page: zod_1.z.coerce.number().int().min(1).max(1000).default(1),
    limit: zod_1.z.coerce.number().int().min(1).max(50).default(12),
});
function isUniqueConstraintError(error) {
    return typeof error === 'object'
        && error !== null
        && 'code' in error
        && error.code === 'P2002';
}
const defaultInteractionRepository = {
    findPublicVideo: (videoId) => database_1.db.video.findFirst({
        where: (0, publicContent_1.publicVideoWhere)(videoId),
        select: { id: true },
    }),
    findReaction: (userId, videoId) => database_1.db.videoLike.findUnique({
        where: { userId_videoId: { userId, videoId } },
        select: { id: true, isDislike: true },
    }),
    toggleReaction: async (userId, videoId, isDislike) => {
        const existingLike = await database_1.db.videoLike.findUnique({
            where: { userId_videoId: { userId, videoId } },
        });
        if (existingLike) {
            if (existingLike.isDislike === isDislike) {
                await database_1.db.videoLike.delete({ where: { id: existingLike.id } });
            }
            else {
                await database_1.db.videoLike.update({
                    where: { id: existingLike.id },
                    data: { isDislike },
                });
            }
        }
        else {
            try {
                await database_1.db.videoLike.create({
                    data: { userId, videoId, isDislike },
                });
            }
            catch (error) {
                if (!isUniqueConstraintError(error))
                    throw error;
                await database_1.db.videoLike.update({
                    where: { userId_videoId: { userId, videoId } },
                    data: { isDislike },
                });
            }
        }
        const updatedLike = await database_1.db.videoLike.findUnique({
            where: { userId_videoId: { userId, videoId } },
            select: { isDislike: true },
        });
        return {
            isLiked: updatedLike ? !updatedLike.isDislike : false,
            isDisliked: updatedLike?.isDislike ?? false,
        };
    },
    findPublicChannelForSubscription: (channelId) => database_1.db.channel.findFirst({
        where: {
            id: channelId,
            user: { status: { notIn: ['RESTRICTED', 'SUSPENDED'] } },
        },
        select: { id: true, userId: true },
    }),
    findSubscription: (userId, channelId) => database_1.db.subscription.findUnique({
        where: { subscriberId_channelId: { subscriberId: userId, channelId } },
        select: { id: true },
    }),
    toggleSubscription: async (userId, channelId) => {
        const existingSub = await database_1.db.subscription.findUnique({
            where: { subscriberId_channelId: { subscriberId: userId, channelId } },
        });
        if (existingSub) {
            await database_1.db.$transaction([
                database_1.db.subscription.delete({ where: { id: existingSub.id } }),
                database_1.db.channel.updateMany({
                    where: { id: channelId, subscriberCount: { gt: 0 } },
                    data: { subscriberCount: { decrement: 1 } },
                }),
            ]);
            return { isSubscribed: false };
        }
        await database_1.db.$transaction([
            database_1.db.subscription.create({ data: { subscriberId: userId, channelId } }),
            database_1.db.channel.update({ where: { id: channelId }, data: { subscriberCount: { increment: 1 } } }),
        ]);
        return { isSubscribed: true };
    },
    listComments: (videoId, cursor, limit) => database_1.db.comment.findMany({
        where: (0, publicContent_1.publicTopLevelCommentsWhere)(videoId),
        take: limit + 1,
        cursor: cursor ? { id: cursor } : undefined,
        orderBy: { createdAt: 'desc' },
        include: {
            user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
            _count: { select: { replies: true } },
        },
    }),
    listReplies: (parentId) => database_1.db.comment.findMany({
        where: (0, publicContent_1.publicRepliesWhere)(parentId),
        orderBy: { createdAt: 'asc' },
        include: {
            user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
        },
    }),
    findTopLevelComment: (parentId, videoId) => database_1.db.comment.findFirst({
        where: { id: parentId, videoId, parentId: null },
        select: { id: true },
    }),
    createComment: ({ videoId, userId, content, parentId }) => database_1.db.comment.create({
        data: { videoId, userId, content, parentId },
        include: {
            user: { select: { channels: { select: { avatarUrl: true, handle: true, name: true } } } },
            _count: { select: { replies: true } },
        },
    }),
};
function createSubscriptionFeedRouter(authenticateMiddleware, repository = {
    findChannelIds: async (userId) => database_1.db.subscription.findMany({
        where: { subscriberId: userId },
        select: { channelId: true },
    }),
    findVideos: (query) => database_1.db.video.findMany(query),
}) {
    const router = express_1.default.Router();
    router.get('/feed/subscriptions', authenticateMiddleware, async (req, res) => {
        try {
            const parsed = subscriptionPageQuerySchema.safeParse(req.query);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid pagination parameters' });
                return;
            }
            const { page, limit } = parsed.data;
            const skip = (page - 1) * limit;
            const userId = req.user.id;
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
                select: publicContent_1.publicVideoSelect,
            });
            res.status(200).json({
                videos: matches.slice(0, limit),
                pagination: { page, limit, hasMore: matches.length > limit },
            });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Subscriptions are temporarily unavailable because the database is unavailable.');
        }
    });
    return router;
}
function createInteractionRouter(authenticateMiddleware = auth_1.authenticate, repository = defaultInteractionRepository) {
    const router = express_1.default.Router();
    router.get('/videos/:id/like-status', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid video identifier' });
                return;
            }
            const videoId = parsedId.data;
            const video = await repository.findPublicVideo(videoId);
            if (!video)
                return res.status(404).json({ error: 'Video not found or not available' });
            const like = await repository.findReaction(req.user.id, videoId);
            res.status(200).json({
                isLiked: like ? !like.isDislike : false,
                isDisliked: like?.isDislike ?? false,
            });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Video reaction status is temporarily unavailable.');
        }
    });
    router.post('/videos/:id/like', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid video identifier' });
                return;
            }
            const videoId = parsedId.data;
            const userId = req.user.id;
            const { isDislike } = zod_1.z.object({ isDislike: zod_1.z.boolean() }).parse(req.body);
            const video = await repository.findPublicVideo(videoId);
            if (!video)
                return res.status(404).json({ error: 'Video not found or not available' });
            const updated = await repository.toggleReaction(userId, videoId, isDislike);
            res.status(200).json({
                success: true,
                isLiked: updated.isLiked,
                isDisliked: updated.isDisliked,
            });
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid request' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Video interaction is temporarily unavailable because the database is unavailable.');
        }
    });
    router.post('/videos/:id/not-interested', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid video identifier' });
                return;
            }
            const { action } = zod_1.z.object({ action: zod_1.z.enum(['set', 'remove']) }).parse(req.body);
            const videoId = parsedId.data;
            const userId = req.user.id;
            const video = await repository.findPublicVideo(videoId);
            if (!video)
                return res.status(404).json({ error: 'Video not found or not available' });
            const existing = await repository.findReaction(userId, videoId);
            if (action === 'remove') {
                if (existing?.isDislike) {
                    await repository.toggleReaction(userId, videoId, true);
                }
            }
            else if (!existing?.isDislike) {
                await repository.toggleReaction(userId, videoId, true);
            }
            const updated = await repository.findReaction(userId, videoId);
            res.status(200).json({
                success: true,
                isNotInterested: updated?.isDislike ?? false,
            });
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid feedback action' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Not interested feedback is temporarily unavailable.');
        }
    });
    router.post('/channels/:id/subscribe', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid channel identifier' });
                return;
            }
            const channelId = parsedId.data;
            const userId = req.user.id;
            const channel = await repository.findPublicChannelForSubscription(channelId);
            if (!channel)
                return res.status(404).json({ error: 'Channel not found' });
            if (channel.userId === userId)
                return res.status(400).json({ error: 'Cannot subscribe to own channel' });
            const result = await repository.toggleSubscription(userId, channelId);
            res.status(200).json(result);
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Subscription changes are temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/channels/:id/subscription-status', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid channel identifier' });
                return;
            }
            const channelId = parsedId.data;
            const userId = req.user.id;
            const existingSub = await repository.findSubscription(userId, channelId);
            res.status(200).json({ isSubscribed: Boolean(existingSub) });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Subscription status is temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/videos/:id/comments', async (req, res) => {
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
            let nextCursor;
            if (comments.length > limit) {
                const nextItem = comments.pop();
                nextCursor = nextItem.id;
            }
            res.status(200).json({ comments, nextCursor });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Comments are temporarily unavailable because the database is unavailable.');
        }
    });
    router.get('/comments/:id/replies', async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid comment identifier' });
                return;
            }
            const replies = await repository.listReplies(parsedId.data);
            res.status(200).json(replies);
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Replies are temporarily unavailable because the database is unavailable.');
        }
    });
    router.post('/videos/:id/comments', authenticateMiddleware, async (req, res) => {
        try {
            const parsedId = uuidSchema.safeParse(req.params.id);
            if (!parsedId.success) {
                res.status(400).json({ error: 'Invalid video identifier' });
                return;
            }
            const videoId = parsedId.data;
            const userId = req.user.id;
            const { content, parentId } = zod_1.z.object({
                content: zod_1.z.string().trim().min(1).max(1000),
                parentId: zod_1.z.string().uuid().optional().nullable(),
            }).parse(req.body);
            const video = await repository.findPublicVideo(videoId);
            if (!video)
                return res.status(404).json({ error: 'Video not found or not available' });
            if (parentId) {
                const parent = await repository.findTopLevelComment(parentId, videoId);
                if (!parent)
                    return res.status(404).json({ error: 'Parent comment not found' });
            }
            const comment = await repository.createComment({ videoId, userId, content, parentId });
            res.status(201).json(comment);
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid request' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Comment submission is temporarily unavailable because the database is unavailable.');
        }
    });
    return router;
}
const interactionRouter = createInteractionRouter();
exports.interactionRouter = interactionRouter;
interactionRouter.use(createSubscriptionFeedRouter(auth_1.authenticate));
