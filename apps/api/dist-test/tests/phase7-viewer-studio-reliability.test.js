"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_crypto_1 = require("node:crypto");
const node_http_1 = require("node:http");
const express_1 = __importDefault(require("express"));
const node_test_1 = require("node:test");
const analytics_route_1 = require("../src/routes/analytics.route");
const interaction_route_1 = require("../src/routes/interaction.route");
const channel_route_1 = require("../src/routes/channel.route");
const feed_route_1 = require("../src/routes/feed.route");
const publicContent_1 = require("../src/security/publicContent");
const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const VIDEO_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_VIDEO_ID = '44444444-4444-4444-8444-444444444444';
const CHANNEL_ID = '55555555-5555-4555-8555-555555555555';
const COMMENT_ID = '66666666-6666-4666-8666-666666666666';
let activeServers = [];
(0, node_test_1.beforeEach)(() => {
    activeServers = [];
});
(0, node_test_1.afterEach)(async () => {
    await Promise.all(activeServers.map((server) => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))));
});
async function startHttpServer(app) {
    const server = (0, node_http_1.createServer)(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    activeServers.push(server);
    const address = server.address();
    return `http://127.0.0.1:${address.port}`;
}
const headerAuth = (req, res, next) => {
    const userId = req.get('x-test-user');
    if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
    }
    req.user = { id: userId, role: 'USER' };
    next();
};
(0, node_test_1.test)('analytics telemetry hashes IPs with SHA-256, deduplicates valid views, and persists watch progress', async () => {
    const createdEvents = [];
    const watchHistory = new Map();
    let viewIncrementCount = 0;
    let validViewRecorded = false;
    let publicVideoResult = { id: VIDEO_ID, duration: 120 };
    const repository = {
        findPublicVideo: async (videoId) => (videoId === VIDEO_ID ? publicVideoResult : null),
        getWatchHistory: async (userId, videoId) => watchHistory.get(`${userId}:${videoId}`) ?? null,
        findRecentValidView: async () => (validViewRecorded ? { id: 'recent-view-id' } : null),
        incrementViews: async () => {
            viewIncrementCount += 1;
        },
        createViewEvent: async (input) => {
            createdEvents.push(input);
            if (input.isValidView)
                validViewRecorded = true;
        },
        upsertWatchHistory: async (input) => {
            watchHistory.set(`${input.userId}:${input.videoId}`, {
                lastPositionSeconds: input.currentPosition,
                completed: input.completed,
            });
        },
    };
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    app.use('/api/v1/analytics', (0, analytics_route_1.createAnalyticsRouter)(headerAuth, repository));
    const baseUrl = await startHttpServer(app);
    // Unauthenticated caller must get 401
    const anonHistory = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`);
    strict_1.default.equal(anonHistory.status, 401);
    // Invalid UUID must return 400
    const invalidHistory = await fetch(`${baseUrl}/api/v1/analytics/history/not-a-uuid`, {
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(invalidHistory.status, 400);
    // Initial empty watch history returns 0 / false
    const initialHistoryRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(initialHistoryRes.status, 200);
    strict_1.default.deepEqual(await initialHistoryRes.json(), { lastPositionSeconds: 0, completed: false });
    // Sub-threshold watch time saves progress without counting as a valid view
    const shortWatchRes = await fetch(`${baseUrl}/api/v1/analytics/telemetry`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({
            videoId: VIDEO_ID,
            sessionId: 'session-abc',
            currentPosition: 8,
            durationWatched: 8,
            completed: false,
        }),
    });
    strict_1.default.equal(shortWatchRes.status, 200);
    strict_1.default.deepEqual(await shortWatchRes.json(), { success: true, isValidView: false });
    strict_1.default.equal(viewIncrementCount, 0);
    // Valid watch (>= 15s) hashes IP via SHA-256 and increments view count once
    const validWatchRes = await fetch(`${baseUrl}/api/v1/analytics/telemetry`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({
            videoId: VIDEO_ID,
            sessionId: 'session-abc',
            currentPosition: 20,
            durationWatched: 20,
            completed: false,
        }),
    });
    strict_1.default.equal(validWatchRes.status, 200);
    strict_1.default.deepEqual(await validWatchRes.json(), { success: true, isValidView: true });
    strict_1.default.equal(viewIncrementCount, 1);
    // ipHash is SHA-256 hex digest rather than raw IP string
    const ipHash = createdEvents[1].ipHash;
    strict_1.default.match(ipHash, /^[a-f0-9]{64}$/);
    strict_1.default.notEqual(ipHash, '127.0.0.1');
    strict_1.default.notEqual(ipHash, '::ffff:127.0.0.1');
    strict_1.default.equal(ipHash === (0, node_crypto_1.createHash)('sha256').update('127.0.0.1').digest('hex')
        || ipHash === (0, node_crypto_1.createHash)('sha256').update('::ffff:127.0.0.1').digest('hex'), true);
    // Repeat valid threshold in same session deduplicates increment
    const duplicateWatchRes = await fetch(`${baseUrl}/api/v1/analytics/telemetry`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({
            videoId: VIDEO_ID,
            sessionId: 'session-abc',
            currentPosition: 120,
            durationWatched: 120,
            completed: true,
        }),
    });
    strict_1.default.equal(duplicateWatchRes.status, 200);
    strict_1.default.deepEqual(await duplicateWatchRes.json(), { success: true, isValidView: false });
    strict_1.default.equal(viewIncrementCount, 1);
    // Updated watch history is returned on reload
    const updatedHistoryRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(updatedHistoryRes.status, 200);
    strict_1.default.deepEqual(await updatedHistoryRes.json(), { lastPositionSeconds: 120, completed: true });
    // Unavailable/blocked video returns 404
    publicVideoResult = null;
    const blockedRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(blockedRes.status, 404);
});
(0, node_test_1.test)('viewer interaction routes validate UUIDs, reject blank comments, isolate cross-video replies, and enforce channel restrictions', async () => {
    let repoCalls = 0;
    let reaction = null;
    let subscribed = false;
    let channelRestricted = false;
    const comments = [];
    const repository = {
        findPublicVideo: async (videoId) => {
            repoCalls += 1;
            return videoId === VIDEO_ID ? { id: VIDEO_ID } : null;
        },
        findReaction: async () => {
            repoCalls += 1;
            return reaction;
        },
        toggleReaction: async (_userId, _videoId, isDislike) => {
            repoCalls += 1;
            if (reaction && reaction.isDislike === isDislike) {
                reaction = null;
            }
            else {
                reaction = { id: 'like-1', isDislike };
            }
            return {
                isLiked: Boolean(reaction && !reaction.isDislike),
                isDisliked: Boolean(reaction?.isDislike),
            };
        },
        findPublicChannelForSubscription: async (channelId) => {
            repoCalls += 1;
            if (channelRestricted || channelId !== CHANNEL_ID)
                return null;
            return { id: CHANNEL_ID, userId: OTHER_USER_ID };
        },
        findSubscription: async () => {
            repoCalls += 1;
            return subscribed ? { id: 'sub-1' } : null;
        },
        toggleSubscription: async () => {
            repoCalls += 1;
            subscribed = !subscribed;
            return { isSubscribed: subscribed };
        },
        listComments: async (videoId) => {
            repoCalls += 1;
            return comments.filter((comment) => comment.videoId === videoId && comment.parentId === null);
        },
        listReplies: async (parentId) => {
            repoCalls += 1;
            return comments.filter((comment) => comment.parentId === parentId);
        },
        findTopLevelComment: async (parentId, videoId) => {
            repoCalls += 1;
            const found = comments.find((comment) => comment.id === parentId && comment.videoId === videoId && comment.parentId === null);
            return found ? { id: found.id } : null;
        },
        createComment: async ({ videoId, userId, content, parentId = null }) => {
            repoCalls += 1;
            const record = {
                id: COMMENT_ID,
                videoId,
                userId,
                content,
                parentId: parentId ?? null,
                createdAt: '2026-11-29T12:00:00.000Z',
                user: {
                    channels: [{ avatarUrl: null, handle: '@viewer_creator', name: 'Viewer Creator' }],
                },
                _count: { replies: 0 },
            };
            comments.push(record);
            return record;
        },
    };
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    app.use('/api/v1', (0, interaction_route_1.createInteractionRouter)(headerAuth, repository));
    const baseUrl = await startHttpServer(app);
    // Malformed UUIDs are rejected with 400 before repository queries run
    const badEndpoints = [
        { path: '/api/v1/videos/not-a-uuid/like-status', method: 'GET', user: USER_ID },
        { path: `/api/v1/videos/${VIDEO_ID}/comments?cursor=not-a-uuid`, method: 'GET' },
        { path: '/api/v1/comments/not-a-uuid/replies', method: 'GET' },
        { path: '/api/v1/channels/not-a-uuid/subscribe', method: 'POST', user: USER_ID },
        { path: '/api/v1/channels/not-a-uuid/subscription-status', method: 'GET', user: USER_ID },
    ];
    for (const reqSpec of badEndpoints) {
        const res = await fetch(`${baseUrl}${reqSpec.path}`, {
            method: reqSpec.method,
            headers: reqSpec.user ? { 'x-test-user': reqSpec.user } : undefined,
        });
        strict_1.default.equal(res.status, 400);
    }
    strict_1.default.equal(repoCalls, 0);
    // Reaction toggle cycle: none -> like -> dislike -> none
    const likeRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/like`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ isDislike: false }),
    });
    strict_1.default.equal(likeRes.status, 200);
    strict_1.default.deepEqual(await likeRes.json(), { success: true, isLiked: true, isDisliked: false });
    const dislikeRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/like`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ isDislike: true }),
    });
    strict_1.default.equal(dislikeRes.status, 200);
    strict_1.default.deepEqual(await dislikeRes.json(), { success: true, isLiked: false, isDisliked: true });
    const notInterestedRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/not-interested`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set' }),
    });
    strict_1.default.equal(notInterestedRes.status, 200);
    strict_1.default.deepEqual(await notInterestedRes.json(), { success: true, isNotInterested: true });
    // Whitespace-only comment is rejected with 400
    const blankComment = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/comments`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ content: '    \t\n  ' }),
    });
    strict_1.default.equal(blankComment.status, 400);
    // Valid comment trims content and includes user channel metadata
    const validComment = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/comments`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ content: '  Great upload!  ' }),
    });
    strict_1.default.equal(validComment.status, 201);
    const posted = await validComment.json();
    strict_1.default.equal(posted.content, 'Great upload!');
    strict_1.default.equal(posted.user.channels[0].handle, '@viewer_creator');
    // Replying under a different video ID rejects mismatched parent comment with 404
    const crossVideoReply = await fetch(`${baseUrl}/api/v1/videos/${OTHER_VIDEO_ID}/comments`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Reply on wrong video', parentId: posted.id }),
    });
    strict_1.default.equal(crossVideoReply.status, 404);
    // Self-subscription is blocked with 400; restricted channel returns 404
    const selfSubscribe = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
        method: 'POST',
        headers: { 'x-test-user': OTHER_USER_ID },
    });
    strict_1.default.equal(selfSubscribe.status, 400);
    const subRes = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(subRes.status, 200);
    strict_1.default.deepEqual(await subRes.json(), { isSubscribed: true });
    channelRestricted = true;
    const restrictedSub = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
        method: 'POST',
        headers: { 'x-test-user': USER_ID },
    });
    strict_1.default.equal(restrictedSub.status, 404);
});
(0, node_test_1.test)('public channel handle route normalizes missing @ prefix and blocks empty handles', async () => {
    const lookups = [];
    const sampleChannel = {
        id: CHANNEL_ID,
        name: 'Normalized Channel',
        handle: '@normalized_handle',
        description: null,
        avatarUrl: null,
        bannerUrl: null,
    };
    const repository = {
        createChannel: async () => sampleChannel,
        findPublicChannel: async (handle) => {
            lookups.push(handle);
            return handle === '@normalized_handle' ? { ...sampleChannel, subscriberCount: 3, isVerified: false, videos: [] } : null;
        },
        findOwnedChannel: async () => null,
        handleExists: async () => false,
        updateOwnedChannel: async () => null,
    };
    const app = (0, express_1.default)();
    app.use('/api/v1/channels', (0, channel_route_1.createChannelRouter)({ authenticate: headerAuth, repository }));
    const baseUrl = await startHttpServer(app);
    const withoutAt = await fetch(`${baseUrl}/api/v1/channels/normalized_handle`);
    strict_1.default.equal(withoutAt.status, 200);
    strict_1.default.deepEqual(lookups, ['@normalized_handle']);
    const emptyAt = await fetch(`${baseUrl}/api/v1/channels/@`);
    strict_1.default.equal(emptyAt.status, 404);
    strict_1.default.equal(lookups.length, 1);
});
(0, node_test_1.test)('publicContent and home discovery enforce copyright block and creator account restrictions consistently', async () => {
    const accessFilter = (0, publicContent_1.publicVideoAccessWhere)();
    strict_1.default.deepEqual(accessFilter.copyrightReviewStatus, { not: 'BLOCKED' });
    strict_1.default.deepEqual(accessFilter.channel, { user: { status: { notIn: ['RESTRICTED', 'SUSPENDED'] } } });
    strict_1.default.deepEqual(publicContent_1.publicDiscoveryVideoWhere.copyrightReviewStatus, { not: 'BLOCKED' });
    let capturedIsShort;
    const app = (0, express_1.default)();
    app.get('/api/v1/videos', (0, feed_route_1.createPublicVideosHandler)(async ({ where }) => {
        capturedIsShort = where.isShort;
        return [];
    }));
    const baseUrl = await startHttpServer(app);
    const res = await fetch(`${baseUrl}/api/v1/videos?page=1&limit=12`);
    strict_1.default.equal(res.status, 200);
    strict_1.default.equal(capturedIsShort, false);
});
