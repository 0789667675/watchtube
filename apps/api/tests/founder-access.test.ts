import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { createFounderRouter } from '../src/routes/founder.route';
import { createAuthRouter } from '../src/routes/auth.route';
import type { AuditEventInput } from '../src/services/audit.service';

const activeServers: Server[] = [];
const SETUP_KEY = 'test-founder-setup-key-with-enough-entropy-123456';
const FOUNDER_PASSWORD = 'FounderPassword123!';

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

interface MockUser {
  id: string;
  email: string;
  passwordHash: string;
  role: string;
  status: string;
}

interface MockSession {
  id: string;
  userId: string;
  tokenHash: string;
  ipHash: string;
  userAgent: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
}

function createMockDatabase(seed: MockUser[] = []) {
  const users: MockUser[] = [...seed];
  const sessions: MockSession[] = [];

  const db: any = {
    user: {
      async count(args: any) {
        const role = args?.where?.role;
        return users.filter((user) => !role || user.role === role).length;
      },
      async findFirst(args: any) {
        const role = args?.where?.role;
        return users.find((user) => !role || user.role === role) ?? null;
      },
      async findUnique(args: any) {
        if (args?.where?.email) {
          return users.find((user) => user.email === args.where.email) ?? null;
        }
        return users.find((user) => user.id === args?.where?.id) ?? null;
      },
      async create(args: any) {
        const user: MockUser = {
          id: randomUUID(),
          createdAt: new Date(),
          ...args.data,
        } as MockUser;
        users.push(user);
        return user;
      },
    },
    authSession: {
      async create(args: any) {
        sessions.push({ ...args.data, revokedAt: null });
        return args.data;
      },
      async updateMany(args: any) {
        let count = 0;
        for (const session of sessions) {
          const matchesId = !args?.where?.id || session.id === args.where.id;
          const matchesUser = !args?.where?.userId || session.userId === args.where.userId;
          const matchesOpen = args?.where?.revokedAt !== null || session.revokedAt === null;
          if (matchesId && matchesUser && matchesOpen) {
            Object.assign(session, args.data);
            count += 1;
          }
        }
        return { count };
      },
    },
    async $transaction(callback: (transaction: any) => Promise<unknown>) {
      return callback(db);
    },
    async $executeRawUnsafe() {
      return undefined;
    },
  };

  return { db, users, sessions };
}

async function startServer(app: express.Express): Promise<string> {
  const server = createServer(app);
  activeServers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

async function startFounderApp(
  db: any,
  options: { setupKey?: string; audit?: AuditEventInput[] } = {},
): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/founder', createFounderRouter({
    prismaClient: db,
    setupKey: options.setupKey ?? SETUP_KEY,
    auditEvent: async (event) => {
      options.audit?.push(event);
    },
  }));
  return startServer(app);
}

async function startOrdinaryAuthApp(db: any): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', createAuthRouter({ prismaClient: db }));
  return startServer(app);
}

function founderUser(): MockUser {
  return {
    id: randomUUID(),
    email: 'founder@watchtube.test',
    passwordHash: bcrypt.hashSync(FOUNDER_PASSWORD, 4),
    role: 'SUPER_ADMIN',
    status: 'GOOD_STANDING',
  };
}

describe('Private Founder initialization and authentication isolation', () => {
  it('initializes exactly one SUPER_ADMIN and permanently closes public setup', async () => {
    const { db, users } = createMockDatabase();
    const audit: AuditEventInput[] = [];
    const baseUrl = await startFounderApp(db, { audit });

    const initialStatus = await fetch(`${baseUrl}/api/v1/founder/auth/status`);
    assert.equal(initialStatus.status, 200);
    const initialBody = await initialStatus.json() as Record<string, unknown>;
    assert.equal(initialBody.initialized, false);
    assert.equal(initialBody.setupKeyConfigured, true);
    assert.equal(initialBody.setupAvailable, true);

    const wrongKey = await fetch(`${baseUrl}/api/v1/founder/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: 'wrong-founder-setup-key',
        email: 'founder@watchtube.test',
        password: FOUNDER_PASSWORD,
      }),
    });
    assert.equal(wrongKey.status, 403);
    assert.equal(users.length, 0);

    const shortPassword = await fetch(`${baseUrl}/api/v1/founder/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: SETUP_KEY,
        email: 'founder@watchtube.test',
        password: 'short',
      }),
    });
    assert.equal(shortPassword.status, 400);
    assert.equal(users.length, 0);

    const created = await fetch(`${baseUrl}/api/v1/founder/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: SETUP_KEY,
        email: 'founder@watchtube.test',
        password: FOUNDER_PASSWORD,
      }),
    });
    assert.equal(created.status, 201);
    assert.equal(users.length, 1);
    assert.equal(users[0].role, 'SUPER_ADMIN');
    assert.equal(users[0].email, 'founder@watchtube.test');
    assert.equal(audit.some((event) => event.action === 'FOUNDER_INITIALIZED'), true);

    const secondAttempt = await fetch(`${baseUrl}/api/v1/founder/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: SETUP_KEY,
        email: 'second-founder@watchtube.test',
        password: FOUNDER_PASSWORD,
      }),
    });
    assert.equal(secondAttempt.status, 409);
    assert.equal(users.length, 1);

    const finalStatus = await fetch(`${baseUrl}/api/v1/founder/auth/status`);
    const finalBody = await finalStatus.json() as Record<string, unknown>;
    assert.equal(finalBody.initialized, true);
    assert.equal(finalBody.setupAvailable, false);
    assert.equal(finalBody.loginAvailable, true);
  });

  it('refuses initialization when no strong setup key is configured', async () => {
    const { db, users } = createMockDatabase();
    const baseUrl = await startFounderApp(db, { setupKey: '' });

    const status = await fetch(`${baseUrl}/api/v1/founder/auth/status`);
    const statusBody = await status.json() as Record<string, unknown>;
    assert.equal(statusBody.setupKeyConfigured, false);
    assert.equal(statusBody.setupAvailable, false);

    const attempt = await fetch(`${baseUrl}/api/v1/founder/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: SETUP_KEY,
        email: 'founder@watchtube.test',
        password: FOUNDER_PASSWORD,
      }),
    });
    assert.equal(attempt.status, 503);
    assert.equal(users.length, 0);
  });

  it('isolates Founder login, denies non-founders, and revokes the session on logout', async () => {
    const founder = founderUser();
    const partner: MockUser = {
      id: randomUUID(),
      email: 'partner@watchtube.test',
      passwordHash: bcrypt.hashSync(FOUNDER_PASSWORD, 4),
      role: 'ADMIN',
      status: 'GOOD_STANDING',
    };
    const { db, sessions } = createMockDatabase([founder, partner]);
    const audit: AuditEventInput[] = [];
    const founderUrl = await startFounderApp(db, { audit });
    const ordinaryUrl = await startOrdinaryAuthApp(db);

    const partnerAttempt = await fetch(`${founderUrl}/api/v1/founder/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: partner.email, password: FOUNDER_PASSWORD }),
    });
    assert.equal(partnerAttempt.status, 401);
    assert.equal(sessions.length, 0);
    assert.equal(
      audit.some((event) => event.action === 'FOUNDER_LOGIN_DENIED' && event.outcome === 'DENIED'),
      true,
    );

    const ordinaryFounderAttempt = await fetch(`${ordinaryUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: founder.email, password: FOUNDER_PASSWORD }),
    });
    assert.equal(ordinaryFounderAttempt.status, 401);
    assert.equal(sessions.length, 0);

    const founderLogin = await fetch(`${founderUrl}/api/v1/founder/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: founder.email, password: FOUNDER_PASSWORD }),
    });
    assert.equal(founderLogin.status, 200);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].userId, founder.id);
    const setCookie = founderLogin.headers.get('set-cookie');
    assert.ok(setCookie);
    assert.match(setCookie, /token=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.equal(
      audit.some((event) => event.action === 'FOUNDER_LOGIN_SUCCEEDED' && event.outcome === 'SUCCESS'),
      true,
    );

    const logout = await fetch(`${founderUrl}/api/v1/founder/auth/logout`, {
      method: 'POST',
      headers: { Cookie: setCookie.split(';')[0] },
    });
    assert.equal(logout.status, 200);
    assert.ok(sessions[0].revokedAt instanceof Date);
  });

  it('denies suspended Founder accounts and rate-limits repeated setup attempts', async () => {
    const suspended = founderUser();
    suspended.status = 'SUSPENDED';
    const suspendedDb = createMockDatabase([suspended]);
    const suspendedUrl = await startFounderApp(suspendedDb.db);

    const denied = await fetch(`${suspendedUrl}/api/v1/founder/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: suspended.email, password: FOUNDER_PASSWORD }),
    });
    assert.equal(denied.status, 403);
    assert.equal(suspendedDb.sessions.length, 0);

    const rateLimitedDb = createMockDatabase();
    const rateLimitedUrl = await startFounderApp(rateLimitedDb.db);
    let observed429 = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await fetch(`${rateLimitedUrl}/api/v1/founder/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setupKey: 'wrong-founder-setup-key',
          email: `founder${attempt}@watchtube.test`,
          password: FOUNDER_PASSWORD,
        }),
      });
      if (response.status === 429) observed429 = true;
    }
    assert.equal(observed429, true);
    assert.equal(rateLimitedDb.users.length, 0);
  });
});
