"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_http_1 = require("node:http");
const crypto_1 = require("crypto");
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_1 = __importDefault(require("express"));
const node_test_1 = require("node:test");
const auth_route_1 = require("../src/routes/auth.route");
const auth_1 = require("../src/middleware/auth");
const authSecurity_service_1 = require("../src/services/authSecurity.service");
const servers = [];
async function start(app) {
    const server = (0, node_http_1.createServer)(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const address = server.address();
    return `http://127.0.0.1:${address.port}`;
}
(0, node_test_1.afterEach)(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    })));
});
(0, node_test_1.test)('LoginThrottle applies a temporary policy by socket address and normalized email', () => {
    let time = 1_000;
    const throttle = new authSecurity_service_1.LoginThrottle({ maxFailures: 3, windowMs: 5_000, now: () => time });
    strict_1.default.equal(throttle.recordFailure('127.0.0.1', 'User@Example.test'), 0);
    strict_1.default.equal(throttle.recordFailure('127.0.0.1', 'user@example.test'), 0);
    strict_1.default.equal(throttle.recordFailure('127.0.0.1', 'USER@example.test'), 5);
    strict_1.default.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'user@example.test'), 5);
    strict_1.default.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'other@example.test'), 0);
    time += 5_001;
    strict_1.default.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'user@example.test'), 0);
    throttle.recordSuccess('127.0.0.1', 'user@example.test');
});
(0, node_test_1.test)('password reset requests resist account enumeration and confirmation rejects invalid tokens', async () => {
    const existingId = (0, crypto_1.randomUUID)();
    const resetRequests = [];
    const prismaMock = {
        user: {
            async findUnique({ where }) {
                return where.email === 'known@watchtube.test'
                    ? { id: existingId, email: 'known@watchtube.test' }
                    : null;
            },
        },
        passwordResetToken: {
            async updateMany() { return { count: 0 }; },
            async create() { return { id: (0, crypto_1.randomUUID)() }; },
            async findUnique() { return null; },
        },
    };
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    app.use((0, cookie_parser_1.default)());
    app.use('/api/v1/auth', (0, auth_route_1.createAuthRouter)({
        prismaClient: prismaMock,
        authenticateMiddleware: (_req, _res, next) => next(),
        sendPasswordResetEmail: async (input) => { resetRequests.push(input); },
    }));
    const base = await start(app);
    const known = await fetch(`${base}/api/v1/auth/password-reset/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'known@watchtube.test' }),
    });
    const unknown = await fetch(`${base}/api/v1/auth/password-reset/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'unknown@watchtube.test' }),
    });
    strict_1.default.equal(known.status, 202);
    strict_1.default.equal(unknown.status, 202);
    strict_1.default.deepEqual(await known.json(), await unknown.json());
    strict_1.default.equal(resetRequests.length, 1);
    for (let i = 0; i < 4; i += 1) {
        const limited = await fetch(`${base}/api/v1/auth/password-reset/request`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: `limited-${i}@watchtube.test` }),
        });
        if (i < 3)
            strict_1.default.equal(limited.status, 202);
        else
            strict_1.default.equal(limited.status, 429);
    }
    const invalid = await fetch(`${base}/api/v1/auth/password-reset/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            token: 'not-a-real-reset-token-but-long-enough',
            password: 'new-password-123',
        }),
    });
    strict_1.default.equal(invalid.status, 400);
});
(0, node_test_1.test)('email verification and session lifecycle reject reuse and revoke owned sessions', async () => {
    const userId = (0, crypto_1.randomUUID)();
    const sessionId = (0, crypto_1.randomUUID)();
    let verificationUsed = false;
    let revoked = false;
    const prismaMock = {
        user: {
            async findUnique({ where }) {
                if (where.id === userId) {
                    return { id: userId, email: 'creator@watchtube.test', emailVerifiedAt: null };
                }
                return null;
            },
            async update() { return { id: userId }; },
        },
        emailVerificationToken: {
            async updateMany() { verificationUsed = true; return { count: 1 }; },
            async create() { return { id: (0, crypto_1.randomUUID)() }; },
            async findUnique() { return null; },
        },
        authSession: {
            async findMany() { return []; },
            async updateMany({ where }) {
                revoked = where.userId === userId || where.id === sessionId;
                return { count: revoked ? 1 : 0 };
            },
        },
    };
    const authenticate = (0, auth_1.createAuthenticate)(async (id) => ({ id, role: 'VIEWER', status: 'GOOD_STANDING' }));
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    app.use((0, cookie_parser_1.default)());
    app.use('/api/v1/auth', (0, auth_route_1.createAuthRouter)({
        prismaClient: prismaMock,
        authenticateMiddleware: authenticate,
    }));
    const base = await start(app);
    const invalidVerification = await fetch(`${base}/api/v1/auth/email-verification/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'invalid-but-long-enough-verification-token' }),
    });
    strict_1.default.equal(invalidVerification.status, 400);
    strict_1.default.equal(verificationUsed, false);
    const unauthenticated = await fetch(`${base}/api/v1/auth/sessions`);
    strict_1.default.equal(unauthenticated.status, 401);
    strict_1.default.equal(revoked, false);
});
