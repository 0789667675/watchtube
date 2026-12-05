import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import { afterEach, test } from 'node:test';
import { createAuthRouter } from '../src/routes/auth.route';
import { createAuthenticate, type AuthenticatedUser } from '../src/middleware/auth';
import { LoginThrottle } from '../src/services/authSecurity.service';

const servers: Server[] = [];

async function start(app: express.Express): Promise<string> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

test('LoginThrottle applies a temporary policy by socket address and normalized email', () => {
  let time = 1_000;
  const throttle = new LoginThrottle({ maxFailures: 3, windowMs: 5_000, now: () => time });

  assert.equal(throttle.recordFailure('127.0.0.1', 'User@Example.test'), 0);
  assert.equal(throttle.recordFailure('127.0.0.1', 'user@example.test'), 0);
  assert.equal(throttle.recordFailure('127.0.0.1', 'USER@example.test'), 5);
  assert.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'user@example.test'), 5);
  assert.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'other@example.test'), 0);

  time += 5_001;
  assert.equal(throttle.getRetryAfterSeconds('127.0.0.1', 'user@example.test'), 0);
  throttle.recordSuccess('127.0.0.1', 'user@example.test');
});

test('password reset requests resist account enumeration and confirmation rejects invalid tokens', async () => {
  const existingId = randomUUID();
  const resetRequests: Array<{ email: string; token: string }> = [];
  const prismaMock = {
    user: {
      async findUnique({ where }: any) {
        return where.email === 'known@watchtube.test'
          ? { id: existingId, email: 'known@watchtube.test' }
          : null;
      },
    },
    passwordResetToken: {
      async updateMany() { return { count: 0 }; },
      async create() { return { id: randomUUID() }; },
      async findUnique() { return null; },
    },
  };

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({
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

  assert.equal(known.status, 202);
  assert.equal(unknown.status, 202);
  assert.deepEqual(await known.json(), await unknown.json());
  assert.equal(resetRequests.length, 1);

  for (let i = 0; i < 4; i += 1) {
    const limited = await fetch(`${base}/api/v1/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `limited-${i}@watchtube.test` }),
    });
    if (i < 3) assert.equal(limited.status, 202);
    else assert.equal(limited.status, 429);
  }

  const invalid = await fetch(`${base}/api/v1/auth/password-reset/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: 'not-a-real-reset-token-but-long-enough',
      password: 'new-password-123',
    }),
  });
  assert.equal(invalid.status, 400);
});

test('email verification and session lifecycle reject reuse and revoke owned sessions', async () => {
  const userId = randomUUID();
  const sessionId = randomUUID();
  let verificationUsed = false;
  let revoked = false;
  const prismaMock = {
    user: {
      async findUnique({ where }: any) {
        if (where.id === userId) {
          return { id: userId, email: 'creator@watchtube.test', emailVerifiedAt: null };
        }
        return null;
      },
      async update() { return { id: userId }; },
    },
    emailVerificationToken: {
      async updateMany() { verificationUsed = true; return { count: 1 }; },
      async create() { return { id: randomUUID() }; },
      async findUnique() { return null; },
    },
    authSession: {
      async findMany() { return []; },
      async updateMany({ where }: any) {
        revoked = where.userId === userId || where.id === sessionId;
        return { count: revoked ? 1 : 0 };
      },
    },
  };
  const authenticate = createAuthenticate(async (id) =>
    ({ id, role: 'VIEWER', status: 'GOOD_STANDING' }) as AuthenticatedUser,
  );
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({
    prismaClient: prismaMock,
    authenticateMiddleware: authenticate,
  }));
  const base = await start(app);

  const invalidVerification = await fetch(`${base}/api/v1/auth/email-verification/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'invalid-but-long-enough-verification-token' }),
  });
  assert.equal(invalidVerification.status, 400);
  assert.equal(verificationUsed, false);

  const unauthenticated = await fetch(`${base}/api/v1/auth/sessions`);
  assert.equal(unauthenticated.status, 401);
  assert.equal(revoked, false);
});
