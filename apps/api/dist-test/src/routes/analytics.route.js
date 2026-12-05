"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyticsRouter = void 0;
exports.createAnalyticsRouter = createAnalyticsRouter;
const crypto_1 = require("crypto");
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const database_1 = require("@watchtube/database");
const auth_1 = require("../middleware/auth");
const databaseErrors_1 = require("../config/databaseErrors");
const publicContent_1 = require("../security/publicContent");
const defaultAnalyticsRepository = {
    findPublicVideo: (videoId) => database_1.db.video.findFirst({
        where: { id: videoId, ...(0, publicContent_1.publicVideoAccessWhere)() },
        select: { id: true, duration: true },
    }),
    getWatchHistory: (userId, videoId) => database_1.db.watchHistory.findUnique({
        where: {
            userId_videoId: { userId, videoId },
        },
        select: { lastPositionSeconds: true, completed: true },
    }),
    findRecentValidView: (videoId, sessionId, userId) => {
        const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
        return database_1.db.videoViewEvent.findFirst({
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
        await database_1.db.video.update({
            where: { id: videoId },
            data: { viewsCount: { increment: 1 } },
        });
    },
    createViewEvent: async (input) => {
        await database_1.db.videoViewEvent.create({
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
        await database_1.db.watchHistory.upsert({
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
const telemetrySchema = zod_1.z.object({
    videoId: zod_1.z.string().uuid(),
    sessionId: zod_1.z.string().trim().min(1).max(128),
    currentPosition: zod_1.z.number().finite().nonnegative().max(86400),
    durationWatched: zod_1.z.number().finite().nonnegative().max(86400),
    completed: zod_1.z.boolean(),
});
function createAnalyticsRouter(authenticateMiddleware = auth_1.authenticate, repository = defaultAnalyticsRepository) {
    const router = express_1.default.Router();
    router.get('/history/:videoId', authenticateMiddleware, async (req, res) => {
        try {
            const parsed = zod_1.z.object({ videoId: zod_1.z.string().uuid() }).safeParse(req.params);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid video id' });
                return;
            }
            const video = await repository.findPublicVideo(parsed.data.videoId);
            if (!video) {
                res.status(404).json({ error: 'Video not found or not available' });
                return;
            }
            const history = await repository.getWatchHistory(req.user.id, parsed.data.videoId);
            res.status(200).json(history ?? { lastPositionSeconds: 0, completed: false });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Watch history is temporarily unavailable.');
        }
    });
    router.post('/telemetry', authenticateMiddleware, async (req, res) => {
        try {
            const userId = req.user?.id;
            const { videoId, sessionId, currentPosition, durationWatched, completed } = telemetrySchema.parse(req.body);
            const ipHash = (0, crypto_1.createHash)('sha256').update(req.ip || 'unknown').digest('hex');
            const video = await repository.findPublicVideo(videoId);
            if (!video)
                return res.status(404).json({ error: 'Video not found' });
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
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid request' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Playback activity is temporarily unavailable because the database is unavailable.');
        }
    });
    return router;
}
const analyticsRouter = createAnalyticsRouter();
exports.analyticsRouter = analyticsRouter;
