"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const monetization_route_1 = require("../src/routes/monetization.route");
const express_1 = __importDefault(require("express"));
const node_http_1 = require("node:http");
(0, node_test_1.describe)('Monetization IP Rate Limiter - Redis & In-Memory Fallback', () => {
    (0, node_test_1.test)('in-memory rate limiter enforces limit and resets after window', () => {
        const store = new Map();
        const ip = '192.168.1.100';
        const limit = 5;
        for (let i = 0; i < limit; i++) {
            const limited = (0, monetization_route_1.isIpRateLimited)(store, ip, limit);
            strict_1.default.equal(limited, false, `Request ${i + 1} should be permitted`);
        }
        const limited = (0, monetization_route_1.isIpRateLimited)(store, ip, limit);
        strict_1.default.equal(limited, true, 'Request over limit should be rate-limited');
        // Simulate window expiry
        const entry = store.get(ip);
        strict_1.default.ok(entry);
        entry.resetAt = Date.now() - 1000;
        const resetLimited = (0, monetization_route_1.isIpRateLimited)(store, ip, limit);
        strict_1.default.equal(resetLimited, false, 'Request after reset should be permitted');
    });
    (0, node_test_1.test)('checkIpRateLimit uses Redis client atomically when available', async () => {
        let evalCalled = false;
        let evalArgs = [];
        let count = 0;
        const mockRedis = {
            async eval(script, numKeys, ...args) {
                evalCalled = true;
                evalArgs = args;
                count++;
                const limit = Number(args[2]);
                return count > limit ? 1 : 0;
            },
            async sismember() { return 0; },
            async del() { return 1; },
        };
        const fallbackStore = new Map();
        const ip = '10.0.0.1';
        const limit = 3;
        for (let i = 0; i < limit; i++) {
            const isLimited = await (0, monetization_route_1.checkIpRateLimit)(mockRedis, fallbackStore, 'decision', ip, limit);
            strict_1.default.equal(isLimited, false);
        }
        strict_1.default.equal(evalCalled, true);
        strict_1.default.equal(evalArgs[0], 'ratelimit:decision:10.0.0.1');
        strict_1.default.equal(evalArgs[1], 60); // 60-second TTL
        strict_1.default.equal(evalArgs[2], limit);
        const limited = await (0, monetization_route_1.checkIpRateLimit)(mockRedis, fallbackStore, 'decision', ip, limit);
        strict_1.default.equal(limited, true, '4th request should exceed limit');
    });
    (0, node_test_1.test)('checkIpRateLimit gracefully falls back to local memory on Redis failure', async () => {
        const failingRedis = {
            async eval() {
                throw new Error('ECONNREFUSED: Redis cluster unreachable');
            },
            async sismember() { return 0; },
            async del() { return 1; },
        };
        const fallbackStore = new Map();
        const ip = '10.0.0.2';
        const limit = 2;
        // Should not throw; falls back to in-memory store
        const req1 = await (0, monetization_route_1.checkIpRateLimit)(failingRedis, fallbackStore, 'decision', ip, limit);
        strict_1.default.equal(req1, false);
        const req2 = await (0, monetization_route_1.checkIpRateLimit)(failingRedis, fallbackStore, 'decision', ip, limit);
        strict_1.default.equal(req2, false);
        const req3 = await (0, monetization_route_1.checkIpRateLimit)(failingRedis, fallbackStore, 'decision', ip, limit);
        strict_1.default.equal(req3, true, 'Fallback in-memory store must still enforce limit even during Redis outage');
    });
    (0, node_test_1.test)('HTTP endpoints return 429 when rate limit is exceeded', async () => {
        const limitedRedis = {
            async eval() {
                return 1; // Always simulate rate-limited in Redis
            },
            async sismember() { return 0; },
            async del() { return 1; },
        };
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        app.use((0, monetization_route_1.createAdDecisionRouter)({ redisClient: limitedRedis }));
        app.use((0, monetization_route_1.createAdEventRouter)(() => { }, { redisClient: limitedRedis }));
        const server = (0, node_http_1.createServer)(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        try {
            const decisionRes = await fetch(`http://127.0.0.1:${port}/decision`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ placement: 'PRE_ROLL' }),
            });
            strict_1.default.equal(decisionRes.status, 429);
            const decisionBody = await decisionRes.json();
            strict_1.default.equal(decisionBody.error, 'Too many ad decision requests. Please try again shortly.');
            const adEventRes = await fetch(`http://127.0.0.1:${port}/ad-event`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ eventType: 'AD_IMPRESSION' }),
            });
            strict_1.default.equal(adEventRes.status, 429);
            const adEventBody = await adEventRes.json();
            strict_1.default.equal(adEventBody.error, 'Too many ad telemetry requests. Please try again shortly.');
        }
        finally {
            await new Promise((resolve) => server.close(() => resolve()));
        }
    });
});
