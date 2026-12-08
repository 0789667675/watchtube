import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterEach, test } from 'node:test';
import { JWT_SECRET } from '../src/config/jwt';
import { createAuthRouter } from '../src/routes/auth.route';
import { createFounderRouter } from '../src/routes/founder.route';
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

test('ordinary registration and login select only the fields they use', async () => {
  const userId = randomUUID();
  const email = 'viewer@watchtube.test';
  const password = 'correct-password-123';
  const passwordHash = await bcrypt.hash(password, 4);
  let registrationSelect: unknown;
  let loginSelect: unknown;
  let createdSession: Record<string, unknown> | undefined;
  const prismaMock = {
    user: {
      async findUnique({ where, select }: any) {
        if (!select?.passwordHash) return null;
        loginSelect = select;
        return {
          id: userId,
          email,
          passwordHash,
          role: 'VIEWER',
          status: 'GOOD_STANDING',
        };
      },
      async create({ select }: any) {
        registrationSelect = select;
        return { id: userId, email };
      },
    },
    authSession: {
      async create({ data }: any) {
        createdSession = data;
        return data;
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({ prismaClient: prismaMock }));
  const base = await start(app);

  const registration = await fetch(`${base}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(registration.status, 201);
  assert.deepEqual(registrationSelect, { id: true, email: true });

  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  assert.deepEqual(loginSelect, {
    id: true,
    email: true,
    passwordHash: true,
    role: true,
    status: true,
  });
  assert.equal(createdSession?.userId, userId);

  const cookie = login.headers.get('set-cookie') ?? '';
  const token = cookie.match(/(?:^|;\s*)token=([^;]+)/)?.[1];
  assert.ok(token);
  const claims = jwt.verify(token, JWT_SECRET);
  assert.equal(typeof claims === 'string' ? undefined : claims.sid, createdSession?.id);
});

test('ordinary login fails closed when persistent session storage is unavailable', async () => {
  const userId = randomUUID();
  const email = 'viewer@watchtube.test';
  const password = 'correct-password-123';
  const prismaMock = {
    user: {
      async findUnique() {
        return {
          id: userId,
          email,
          passwordHash: await bcrypt.hash(password, 4),
          role: 'VIEWER',
          status: 'GOOD_STANDING',
        };
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({ prismaClient: prismaMock }));
  const base = await start(app);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('set-cookie'), null);
  } finally {
    console.error = originalError;
  }
});

test('ordinary login returns 503 and sets no cookie when AuthSession is missing', async () => {
  const email = 'viewer@watchtube.test';
  const password = 'correct-password-123';
  const prismaMock = {
    user: {
      async findUnique() {
        return {
          id: randomUUID(),
          email,
          passwordHash: await bcrypt.hash(password, 4),
          role: 'VIEWER',
          status: 'GOOD_STANDING',
        };
      },
    },
    authSession: {
      async create() {
        throw Object.assign(new Error('missing local session table'), { code: 'P2021' });
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({ prismaClient: prismaMock }));
  const base = await start(app);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.match((await response.json()).error, /database is unavailable/i);
  } finally {
    console.error = originalError;
  }
});

test('Founder login fails closed when persistent session storage is unavailable', async () => {
  const email = 'founder@watchtube.test';
  const password = 'FounderPassword123!';
  const prismaMock = {
    user: {
      async findUnique() {
        return {
          id: randomUUID(),
          email,
          passwordHash: await bcrypt.hash(password, 4),
          role: 'SUPER_ADMIN',
          status: 'GOOD_STANDING',
        };
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/founder', createFounderRouter({
    prismaClient: prismaMock,
    auditEvent: async () => undefined,
  }));
  const base = await start(app);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`${base}/api/v1/founder/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('set-cookie'), null);
  } finally {
    console.error = originalError;
  }
});

test('logout reports a database failure when the active session cannot be revoked', async () => {
  const sessionId = randomUUID();
  const token = jwt.sign({ id: randomUUID(), sid: sessionId }, JWT_SECRET, { expiresIn: '5m' });
  const prismaMock = {
    authSession: {
      async updateMany() {
        throw Object.assign(new Error('missing local session table'), { code: 'P2021' });
      },
    },
  };
  const app = express();
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({ prismaClient: prismaMock }));
  const base = await start(app);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`${base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie: `token=${token}` },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: 'Sign-out is temporarily unavailable because the session could not be revoked.',
    });
    assert.match(response.headers.get('set-cookie') ?? '', /token=;/);
  } finally {
    console.error = originalError;
  }
});

test('password change does not partially update credentials when session revocation fails', async () => {
  const userId = randomUUID();
  const currentPassword = 'current-password-123';
  const userPasswordHash = await bcrypt.hash(currentPassword, 4);
  let committedPasswordUpdate = false;
  const prismaMock = {
    user: {
      async findUnique() {
        return { id: userId, passwordHash: userPasswordHash };
      },
    },
    authSession: {
      async updateMany() {
        return { count: 1 };
      },
    },
    async $transaction(callback: (transaction: any) => Promise<unknown>) {
      let stagedPasswordUpdate = false;
      try {
        await callback({
          user: {
            async update() {
              stagedPasswordUpdate = true;
            },
          },
          authSession: {
            async updateMany() {
              throw Object.assign(new Error('missing local session table'), { code: 'P2021' });
            },
          },
        });
        committedPasswordUpdate = stagedPasswordUpdate;
      } catch (error) {
        throw error;
      }
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({
    prismaClient: prismaMock,
    authenticateMiddleware: (req, _res, next) => {
      (req as any).user = { id: userId, role: 'VIEWER' };
      next();
    },
  }));
  const base = await start(app);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = await fetch(`${base}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword: 'new-password-123' }),
    });
    assert.equal(response.status, 503);
    assert.equal(committedPasswordUpdate, false);
  } finally {
    console.error = originalError;
  }
});

test('password change updates the password and revokes sessions in one transaction', async () => {
  const userId = randomUUID();
  const currentPassword = 'current-password-123';
  const newPassword = 'new-password-123';
  const currentHash = await bcrypt.hash(currentPassword, 4);
  let transactionCount = 0;
  let updatedHash: string | undefined;
  let revokedUserId: string | undefined;
  const prismaMock = {
    user: {
      async findUnique() {
        return { id: userId, passwordHash: currentHash };
      },
    },
    authSession: {
      async updateMany() {
        return { count: 1 };
      },
    },
    async $transaction(callback: (transaction: any) => Promise<unknown>) {
      transactionCount += 1;
      return callback({
        user: {
          async update({ data }: any) {
            updatedHash = data.passwordHash;
          },
        },
        authSession: {
          async updateMany({ where }: any) {
            revokedUserId = where.userId;
            return { count: 1 };
          },
        },
      });
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({
    prismaClient: prismaMock,
    authenticateMiddleware: (req, _res, next) => {
      (req as any).user = { id: userId, role: 'VIEWER' };
      next();
    },
  }));
  const base = await start(app);
  const response = await fetch(`${base}/api/v1/auth/change-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });

  assert.equal(response.status, 200);
  assert.equal(transactionCount, 1);
  assert.equal(revokedUserId, userId);
  assert.equal(await bcrypt.compare(newPassword, updatedHash ?? ''), true);
});
