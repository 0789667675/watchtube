import express, { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { db as prisma } from '@watchtube/database';
import { sendDatabaseErrorResponse } from '../config/databaseErrors';
import { JWT_SECRET } from '../config/jwt';
import { LoginThrottle } from '../services/authSecurity.service';
import { recordAuditEvent, type AuditEventInput } from '../services/audit.service';

const FOUNDER_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FOUNDER_SETUP_LOCK_ID = 72819431;
const MIN_SETUP_KEY_LENGTH = 32;
const SETUP_WINDOW_MS = 15 * 60 * 1000;
const MAX_SETUP_ATTEMPTS = 5;

const setupSchema = z.object({
  setupKey: z.string().min(1).max(512),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
}).strict();

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
}).strict();

export interface FounderRouterOptions {
  prismaClient?: any;
  loginThrottle?: LoginThrottle;
  now?: () => Date;
  setupKey?: string;
  auditEvent?: (input: AuditEventInput) => Promise<void>;
}

function configuredSetupKey(options: FounderRouterOptions): string {
  return (options.setupKey ?? process.env.FOUNDER_SETUP_KEY ?? '').trim();
}

function setupKeyIsConfigured(key: string): boolean {
  return key.length >= MIN_SETUP_KEY_LENGTH;
}

function secureSetupKeyMatches(candidate: string, expected: string): boolean {
  const candidateHash = createHash('sha256').update(candidate).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(candidateHash, expectedHash);
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie('token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/',
    maxAge: FOUNDER_COOKIE_MAX_AGE_MS,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/',
  });
}

export function createFounderRouter(options: FounderRouterOptions = {}): express.Router {
  const router = express.Router();
  const dbClient = options.prismaClient ?? prisma;
  const loginThrottle = options.loginThrottle ?? new LoginThrottle();
  const now = options.now ?? (() => new Date());
  const auditEvent = options.auditEvent ?? recordAuditEvent;
  const setupBuckets = new Map<string, { count: number; resetAt: number }>();

  const consumeSetupAttempt = (req: Request): number => {
    const key = req.socket.remoteAddress || 'unknown';
    const timestamp = now().getTime();
    const current = setupBuckets.get(key);
    if (!current || timestamp >= current.resetAt) {
      setupBuckets.set(key, { count: 1, resetAt: timestamp + SETUP_WINDOW_MS });
      return 0;
    }
    if (current.count >= MAX_SETUP_ATTEMPTS) {
      return Math.max(1, Math.ceil((current.resetAt - timestamp) / 1000));
    }
    current.count += 1;
    return 0;
  };

  router.get('/auth/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const founderCount = await dbClient.user.count({
        where: { role: 'SUPER_ADMIN' },
      });
      const setupKeyConfigured = setupKeyIsConfigured(configuredSetupKey(options));
      const initialized = founderCount > 0;
      res.status(200).json({
        initialized,
        setupKeyConfigured,
        setupAvailable: !initialized && setupKeyConfigured,
        loginAvailable: initialized,
      });
    } catch (error) {
      sendDatabaseErrorResponse(
        res,
        error,
        'Founder authentication status is temporarily unavailable because the database is unavailable.',
      );
    }
  });

  router.post('/setup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const setupKey = configuredSetupKey(options);
    if (!setupKeyIsConfigured(setupKey)) {
      res.status(503).json({ error: 'Founder initialization is not configured on this server.' });
      return;
    }

    const retryAfter = consumeSetupAttempt(req);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Too many Founder initialization attempts. Try again later.' });
      return;
    }

    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'A valid setup key, email address, and password of at least 12 characters are required.',
      });
      return;
    }

    if (!secureSetupKeyMatches(parsed.data.setupKey, setupKey)) {
      res.status(403).json({ error: 'Founder initialization is not authorized.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    try {
      const result = await dbClient.$transaction(async (transaction: any) => {
        // Serializes concurrent initialization attempts across API instances.
        if (typeof transaction.$executeRawUnsafe === 'function') {
          await transaction.$executeRawUnsafe(
            `SELECT pg_advisory_xact_lock(${FOUNDER_SETUP_LOCK_ID})`,
          );
        }

        const existingFounder = await transaction.user.findFirst({
          where: { role: 'SUPER_ADMIN' },
          select: { id: true },
        });
        if (existingFounder) {
          return { status: 'already_initialized' as const };
        }

        const existingEmail = await transaction.user.findUnique({
          where: { email },
          select: { id: true },
        });
        if (existingEmail) {
          return { status: 'email_in_use' as const };
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        const user = await transaction.user.create({
          data: {
            email,
            passwordHash,
            role: 'SUPER_ADMIN',
            status: 'GOOD_STANDING',
          },
          select: { id: true, email: true },
        });
        return { status: 'created' as const, user };
      });

      if (result.status === 'already_initialized') {
        res.status(409).json({ error: 'Founder initialization has already been completed.' });
        return;
      }
      if (result.status === 'email_in_use') {
        res.status(409).json({ error: 'That email address is already registered to another account.' });
        return;
      }

      await auditEvent({
        actorId: result.user.id,
        actorRole: 'SUPER_ADMIN',
        action: 'FOUNDER_INITIALIZED',
        targetResource: 'SECURITY',
        targetId: result.user.id,
        outcome: 'SUCCESS',
        metadata: { email: result.user.email, initialization: 'one_time' },
        req,
      });

      res.status(201).json({
        success: true,
        message: 'Founder account initialized. Sign in through the private Founder portal.',
      });
    } catch (error) {
      sendDatabaseErrorResponse(
        res,
        error,
        'Founder initialization is temporarily unavailable because the database is unavailable.',
      );
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const address = req.socket.remoteAddress || 'unknown';
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request' });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    const retryAfter = loginThrottle.getRetryAfterSeconds(address, email);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Too many Founder sign-in attempts. Try again later.' });
      return;
    }

    try {
      const user = await dbClient.user.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          passwordHash: true,
        },
      });

      const passwordMatches = user
        ? await bcrypt.compare(parsed.data.password, user.passwordHash)
        : false;

      if (!user || !passwordMatches) {
        const retryAfterFailure = loginThrottle.recordFailure(address, email);
        if (retryAfterFailure > 0) res.setHeader('Retry-After', String(retryAfterFailure));
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      if (user.role !== 'SUPER_ADMIN') {
        loginThrottle.recordFailure(address, email);
        await auditEvent({
          actorId: user.id,
          actorRole: user.role,
          action: 'FOUNDER_LOGIN_DENIED',
          targetResource: 'SECURITY',
          targetId: user.id,
          outcome: 'DENIED',
          metadata: { reason: 'Non-founder account attempted dedicated Founder login.' },
          req,
        });
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      if (user.status === 'RESTRICTED' || user.status === 'SUSPENDED') {
        loginThrottle.recordFailure(address, email);
        res.status(403).json({ error: 'Account access is restricted' });
        return;
      }

      if (typeof dbClient.authSession?.create !== 'function') {
        console.error('[API] Founder sign-in unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'Founder sign-in is temporarily unavailable.' });
        return;
      }

      const sessionId = randomUUID();
      const sessionToken = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now().getTime() + FOUNDER_COOKIE_MAX_AGE_MS);
      await dbClient.authSession.create({
        data: {
          id: sessionId,
          userId: user.id,
          tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
          ipHash: createHash('sha256').update(address).digest('hex'),
          userAgent: String(req.headers['user-agent'] ?? '').slice(0, 500) || null,
          expiresAt,
        },
      });

      loginThrottle.recordSuccess(address, email);
      const token = jwt.sign(
        { id: user.id, sid: sessionId },
        JWT_SECRET,
        { expiresIn: '7d' },
      );
      setSessionCookie(res, token);

      await auditEvent({
        actorId: user.id,
        actorRole: 'SUPER_ADMIN',
        action: 'FOUNDER_LOGIN_SUCCEEDED',
        targetResource: 'SECURITY',
        targetId: user.id,
        outcome: 'SUCCESS',
        metadata: { portal: 'FOUNDER_PRIVATE' },
        req,
      });

      res.status(200).json({ success: true });
    } catch (error) {
      sendDatabaseErrorResponse(
        res,
        error,
        'Founder sign-in is temporarily unavailable because the database is unavailable.',
      );
    }
  });

  router.post('/auth/logout', async (req: Request, res: Response) => {
    const token = req.cookies?.token || (typeof req.headers.authorization === 'string'
      ? req.headers.authorization.split(' ')[1]
      : undefined);
    const clearCookie = () => clearSessionCookie(res);

    if (token) {
      let decoded: string | jwt.JwtPayload | undefined;
      try {
        decoded = jwt.verify(token, JWT_SECRET);
      } catch {
        decoded = undefined;
      }

      if (decoded && typeof decoded !== 'string' && typeof decoded.sid === 'string') {
        if (typeof dbClient.authSession?.updateMany !== 'function') {
          console.error('[API] Founder sign-out unavailable: persistent session storage is not available.');
          clearCookie();
          res.status(503).json({ error: 'Founder sign-out is temporarily unavailable.' });
          return;
        }
        try {
          await dbClient.authSession.updateMany({
            where: { id: decoded.sid, revokedAt: null },
            data: { revokedAt: now() },
          });
        } catch (error) {
          clearCookie();
          sendDatabaseErrorResponse(
            res,
            error,
            'Founder sign-out is temporarily unavailable because the session could not be revoked.',
          );
          return;
        }
      }
    }
    clearCookie();
    res.status(200).json({ success: true });
  });

  return router;
}

export const founderRouter = createFounderRouter();
