import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import {
  checkIpRateLimit,
  isIpRateLimited,
  createAdDecisionRouter,
  createAdEventRouter,
} from '../src/routes/monetization.route';
import { IRedisClientLike } from '../src/services/advertising';
import express from 'express';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';

describe('Monetization IP Rate Limiter - Redis & In-Memory Fallback', () => {
  test('in-memory rate limiter enforces limit and resets after window', () => {
    const store = new Map<string, { count: number; resetAt: number }>();
    const ip = '192.168.1.100';
    const limit = 5;

    for (let i = 0; i < limit; i++) {
      const limited = isIpRateLimited(store, ip, limit);
      assert.equal(limited, false, `Request ${i + 1} should be permitted`);
    }

    const limited = isIpRateLimited(store, ip, limit);
    assert.equal(limited, true, 'Request over limit should be rate-limited');

    // Simulate window expiry
    const entry = store.get(ip);
    assert.ok(entry);
    entry.resetAt = Date.now() - 1000;

    const resetLimited = isIpRateLimited(store, ip, limit);
    assert.equal(resetLimited, false, 'Request after reset should be permitted');
  });

  test('checkIpRateLimit uses Redis client atomically when available', async () => {
    let evalCalled = false;
    let evalArgs: any[] = [];
    let count = 0;

    const mockRedis: IRedisClientLike = {
      async eval(script: string, numKeys: number, ...args: (string | number)[]) {
        evalCalled = true;
        evalArgs = args;
        count++;
        const limit = Number(args[2]);
        return count > limit ? 1 : 0;
      },
      async sismember() { return 0; },
      async del() { return 1; },
    };

    const fallbackStore = new Map<string, { count: number; resetAt: number }>();
    const ip = '10.0.0.1';
    const limit = 3;

    for (let i = 0; i < limit; i++) {
      const isLimited = await checkIpRateLimit(mockRedis, fallbackStore, 'decision', ip, limit);
      assert.equal(isLimited, false);
    }

    assert.equal(evalCalled, true);
    assert.equal(evalArgs[0], 'ratelimit:decision:10.0.0.1');
    assert.equal(evalArgs[1], 60); // 60-second TTL
    assert.equal(evalArgs[2], limit);

    const limited = await checkIpRateLimit(mockRedis, fallbackStore, 'decision', ip, limit);
    assert.equal(limited, true, '4th request should exceed limit');
  });

  test('checkIpRateLimit gracefully falls back to local memory on Redis failure', async () => {
    const failingRedis: IRedisClientLike = {
      async eval() {
        throw new Error('ECONNREFUSED: Redis cluster unreachable');
      },
      async sismember() { return 0; },
      async del() { return 1; },
    };

    const fallbackStore = new Map<string, { count: number; resetAt: number }>();
    const ip = '10.0.0.2';
    const limit = 2;

    // Should not throw; falls back to in-memory store
    const req1 = await checkIpRateLimit(failingRedis, fallbackStore, 'decision', ip, limit);
    assert.equal(req1, false);

    const req2 = await checkIpRateLimit(failingRedis, fallbackStore, 'decision', ip, limit);
    assert.equal(req2, false);

    const req3 = await checkIpRateLimit(failingRedis, fallbackStore, 'decision', ip, limit);
    assert.equal(req3, true, 'Fallback in-memory store must still enforce limit even during Redis outage');
  });

  test('HTTP endpoints return 429 when rate limit is exceeded', async () => {
    const limitedRedis: IRedisClientLike = {
      async eval() {
        return 1; // Always simulate rate-limited in Redis
      },
      async sismember() { return 0; },
      async del() { return 1; },
    };

    const app = express();
    app.use(express.json());
    app.use(createAdDecisionRouter({ redisClient: limitedRedis }));
    app.use(createAdEventRouter(() => {}, { redisClient: limitedRedis }));

    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const decisionRes = await fetch(`http://127.0.0.1:${port}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placement: 'PRE_ROLL' }),
      });
      assert.equal(decisionRes.status, 429);
      const decisionBody = await decisionRes.json() as any;
      assert.equal(decisionBody.error, 'Too many ad decision requests. Please try again shortly.');

      const adEventRes = await fetch(`http://127.0.0.1:${port}/ad-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType: 'AD_IMPRESSION' }),
      });
      assert.equal(adEventRes.status, 429);
      const adEventBody = await adEventRes.json() as any;
      assert.equal(adEventBody.error, 'Too many ad telemetry requests. Please try again shortly.');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
