import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import express, { Request, RequestHandler } from 'express';
import { afterEach, beforeEach, test } from 'node:test';
import { createAnalyticsRouter, ViewerTelemetryRepository } from '../src/routes/analytics.route';
import { createInteractionRouter, InteractionRepository } from '../src/routes/interaction.route';
import { ChannelRepository, ChannelSettings, createChannelRouter } from '../src/routes/channel.route';
import { createPublicVideosHandler } from '../src/routes/feed.route';
import { publicDiscoveryVideoWhere, publicVideoAccessWhere } from '../src/security/publicContent';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const VIDEO_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_VIDEO_ID = '44444444-4444-4444-8444-444444444444';
const CHANNEL_ID = '55555555-5555-4555-8555-555555555555';
const COMMENT_ID = '66666666-6666-4666-8666-666666666666';

let activeServers: Server[] = [];

beforeEach(() => {
  activeServers = [];
});

afterEach(async () => {
  await Promise.all(
    activeServers.map(
      (server) => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
    ),
  );
});

async function startHttpServer(app: express.Express): Promise<string> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  activeServers.push(server);
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

const headerAuth: RequestHandler = (req, res, next) => {
  const userId = req.get('x-test-user');
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  (req as Request & { user?: { id: string; role: string } }).user = { id: userId, role: 'USER' };
  next();
};

test('analytics telemetry hashes IPs with SHA-256, deduplicates valid views, and persists watch progress', async () => {
  const createdEvents: Array<{
    videoId: string;
    userId: string | undefined;
    sessionId: string;
    watchDurationSeconds: number;
    isValidView: boolean;
    ipHash: string;
  }> = [];
  const watchHistory = new Map<string, { lastPositionSeconds: number; completed: boolean }>();
  let viewIncrementCount = 0;
  let validViewRecorded = false;
  let publicVideoResult: { id: string; duration: number | null } | null = { id: VIDEO_ID, duration: 120 };

  const repository: ViewerTelemetryRepository = {
    findPublicVideo: async (videoId) => (videoId === VIDEO_ID ? publicVideoResult : null),
    getWatchHistory: async (userId, videoId) => watchHistory.get(`${userId}:${videoId}`) ?? null,
    findRecentValidView: async () => (validViewRecorded ? { id: 'recent-view-id' } : null),
    incrementViews: async () => {
      viewIncrementCount += 1;
    },
    createViewEvent: async (input) => {
      createdEvents.push(input);
      if (input.isValidView) validViewRecorded = true;
    },
    upsertWatchHistory: async (input) => {
      watchHistory.set(`${input.userId}:${input.videoId}`, {
        lastPositionSeconds: input.currentPosition,
        completed: input.completed,
      });
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/analytics', createAnalyticsRouter(headerAuth, repository));
  const baseUrl = await startHttpServer(app);

  // Unauthenticated caller must get 401
  const anonHistory = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`);
  assert.equal(anonHistory.status, 401);

  // Invalid UUID must return 400
  const invalidHistory = await fetch(`${baseUrl}/api/v1/analytics/history/not-a-uuid`, {
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(invalidHistory.status, 400);

  // Initial empty watch history returns 0 / false
  const initialHistoryRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(initialHistoryRes.status, 200);
  assert.deepEqual(await initialHistoryRes.json(), { lastPositionSeconds: 0, completed: false });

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
  assert.equal(shortWatchRes.status, 200);
  assert.deepEqual(await shortWatchRes.json(), { success: true, isValidView: false });
  assert.equal(viewIncrementCount, 0);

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
  assert.equal(validWatchRes.status, 200);
  assert.deepEqual(await validWatchRes.json(), { success: true, isValidView: true });
  assert.equal(viewIncrementCount, 1);

  // ipHash is SHA-256 hex digest rather than raw IP string
  const ipHash = createdEvents[1].ipHash;
  assert.match(ipHash, /^[a-f0-9]{64}$/);
  assert.notEqual(ipHash, '127.0.0.1');
  assert.notEqual(ipHash, '::ffff:127.0.0.1');
  assert.equal(
    ipHash === createHash('sha256').update('127.0.0.1').digest('hex')
      || ipHash === createHash('sha256').update('::ffff:127.0.0.1').digest('hex'),
    true,
  );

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
  assert.equal(duplicateWatchRes.status, 200);
  assert.deepEqual(await duplicateWatchRes.json(), { success: true, isValidView: false });
  assert.equal(viewIncrementCount, 1);

  // Updated watch history is returned on reload
  const updatedHistoryRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(updatedHistoryRes.status, 200);
  assert.deepEqual(await updatedHistoryRes.json(), { lastPositionSeconds: 120, completed: true });

  // Unavailable/blocked video returns 404
  publicVideoResult = null;
  const blockedRes = await fetch(`${baseUrl}/api/v1/analytics/history/${VIDEO_ID}`, {
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(blockedRes.status, 404);
});

test('viewer interaction routes validate UUIDs, reject blank comments, isolate cross-video replies, and enforce channel restrictions', async () => {
  let repoCalls = 0;
  let reaction: { id: string; isDislike: boolean } | null = null;
  let subscribed = false;
  let channelRestricted = false;
  const comments: Array<{
    id: string;
    videoId: string;
    userId: string;
    content: string;
    parentId: string | null;
    user: { channels: Array<{ avatarUrl: string | null; handle: string; name: string }> };
    _count: { replies: number };
  }> = [];

  const repository: InteractionRepository = {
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
      } else {
        reaction = { id: 'like-1', isDislike };
      }
      return {
        isLiked: Boolean(reaction && !reaction.isDislike),
        isDisliked: Boolean(reaction?.isDislike),
      };
    },
    findPublicChannelForSubscription: async (channelId) => {
      repoCalls += 1;
      if (channelRestricted || channelId !== CHANNEL_ID) return null;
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
      const found = comments.find(
        (comment) => comment.id === parentId && comment.videoId === videoId && comment.parentId === null,
      );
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

  const app = express();
  app.use(express.json());
  app.use('/api/v1', createInteractionRouter(headerAuth, repository));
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
    assert.equal(res.status, 400);
  }
  assert.equal(repoCalls, 0);

  // Reaction toggle cycle: none -> like -> dislike -> none
  const likeRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/like`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ isDislike: false }),
  });
  assert.equal(likeRes.status, 200);
  assert.deepEqual(await likeRes.json(), { success: true, isLiked: true, isDisliked: false });

  const dislikeRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/like`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ isDislike: true }),
  });
  assert.equal(dislikeRes.status, 200);
  assert.deepEqual(await dislikeRes.json(), { success: true, isLiked: false, isDisliked: true });

  const notInterestedRes = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/not-interested`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'set' }),
  });
  assert.equal(notInterestedRes.status, 200);
  assert.deepEqual(await notInterestedRes.json(), { success: true, isNotInterested: true });

  // Whitespace-only comment is rejected with 400
  const blankComment = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/comments`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ content: '    \t\n  ' }),
  });
  assert.equal(blankComment.status, 400);

  // Valid comment trims content and includes user channel metadata
  const validComment = await fetch(`${baseUrl}/api/v1/videos/${VIDEO_ID}/comments`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ content: '  Great upload!  ' }),
  });
  assert.equal(validComment.status, 201);
  const posted = await validComment.json() as {
    id: string;
    content: string;
    user: { channels: Array<{ handle: string; name: string }> };
  };
  assert.equal(posted.content, 'Great upload!');
  assert.equal(posted.user.channels[0].handle, '@viewer_creator');

  // Replying under a different video ID rejects mismatched parent comment with 404
  const crossVideoReply = await fetch(`${baseUrl}/api/v1/videos/${OTHER_VIDEO_ID}/comments`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ content: 'Reply on wrong video', parentId: posted.id }),
  });
  assert.equal(crossVideoReply.status, 404);

  // Self-subscription is blocked with 400; restricted channel returns 404
  const selfSubscribe = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
    method: 'POST',
    headers: { 'x-test-user': OTHER_USER_ID },
  });
  assert.equal(selfSubscribe.status, 400);

  const subRes = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(subRes.status, 200);
  assert.deepEqual(await subRes.json(), { isSubscribed: true });

  channelRestricted = true;
  const restrictedSub = await fetch(`${baseUrl}/api/v1/channels/${CHANNEL_ID}/subscribe`, {
    method: 'POST',
    headers: { 'x-test-user': USER_ID },
  });
  assert.equal(restrictedSub.status, 404);
});

test('public channel handle route normalizes missing @ prefix and blocks empty handles', async () => {
  const lookups: string[] = [];
  const sampleChannel: ChannelSettings = {
    id: CHANNEL_ID,
    name: 'Normalized Channel',
    handle: '@normalized_handle',
    description: null,
    avatarUrl: null,
    bannerUrl: null,
  };
  const repository: ChannelRepository = {
    createChannel: async () => sampleChannel,
    findPublicChannel: async (handle) => {
      lookups.push(handle);
      return handle === '@normalized_handle' ? { ...sampleChannel, subscriberCount: 3, isVerified: false, videos: [] } : null;
    },
    findOwnedChannel: async () => null,
    handleExists: async () => false,
    updateOwnedChannel: async () => null,
  };

  const app = express();
  app.use('/api/v1/channels', createChannelRouter({ authenticate: headerAuth, repository }));
  const baseUrl = await startHttpServer(app);

  const withoutAt = await fetch(`${baseUrl}/api/v1/channels/normalized_handle`);
  assert.equal(withoutAt.status, 200);
  assert.deepEqual(lookups, ['@normalized_handle']);

  const emptyAt = await fetch(`${baseUrl}/api/v1/channels/@`);
  assert.equal(emptyAt.status, 404);
  assert.equal(lookups.length, 1);
});

test('publicContent and home discovery enforce copyright block and creator account restrictions consistently', async () => {
  const accessFilter = publicVideoAccessWhere();
  assert.deepEqual(accessFilter.copyrightReviewStatus, { not: 'BLOCKED' });
  assert.deepEqual(accessFilter.channel, { user: { status: { notIn: ['RESTRICTED', 'SUSPENDED'] } } });
  assert.deepEqual(publicDiscoveryVideoWhere.copyrightReviewStatus, { not: 'BLOCKED' });

  let capturedIsShort: boolean | undefined;
  const app = express();
  app.get('/api/v1/videos', createPublicVideosHandler(async ({ where }) => {
    capturedIsShort = (where as { isShort?: boolean }).isShort;
    return [];
  }));
  const baseUrl = await startHttpServer(app);
  const res = await fetch(`${baseUrl}/api/v1/videos?page=1&limit=12`);
  assert.equal(res.status, 200);
  assert.equal(capturedIsShort, false);
});
