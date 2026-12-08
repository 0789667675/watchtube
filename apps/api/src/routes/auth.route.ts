import express, { Request, RequestHandler, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { db as prisma } from '@watchtube/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { sendDatabaseErrorResponse } from '../config/databaseErrors';
import { JWT_SECRET } from '../config/jwt';
import { LoginThrottle } from '../services/authSecurity.service';
import { recordAuditEvent } from '../services/audit.service';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const ADMIN_POSITION_ROLES = new Set(['SUPER_ADMIN', 'ADMIN']);

export interface AuthRouterOptions {
  prismaClient?: any;
  authenticateMiddleware?: RequestHandler;
  loginThrottle?: LoginThrottle;
  now?: () => Date;
  sendPasswordResetEmail?: (input: { email: string; token: string }) => Promise<void>;
  sendEmailVerificationEmail?: (input: { email: string; token: string }) => Promise<void>;
}

export function createAuthRouter(options: AuthRouterOptions = {}): express.Router {
  const router = express.Router();
  const dbClient = options.prismaClient ?? prisma;
  const authMiddleware = options.authenticateMiddleware ?? authenticate;
  const loginThrottle = options.loginThrottle ?? new LoginThrottle();
  const now = options.now ?? (() => new Date());
  const passwordResetBuckets = new Map<string, { count: number; resetAt: number }>();

  const consumePasswordResetRateLimit = (req: Request, maxPerWindow: number, windowMs: number): boolean => {
    const key = req.socket.remoteAddress || 'unknown';
    const timestamp = now().getTime();
    const existing = passwordResetBuckets.get(key);
    if (!existing || timestamp >= existing.resetAt) {
      passwordResetBuckets.set(key, { count: 1, resetAt: timestamp + windowMs });
      return true;
    }
    if (existing.count >= maxPerWindow) return false;
    existing.count += 1;
    return true;
  };

  router.post('/register', async (req: Request, res: Response) => {
    try {
      const { email, password } = registerSchema.parse(req.body);

      const existing = await dbClient.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existing) {
        res.status(400).json({ error: 'Email in use' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const user = await dbClient.user.create({
        data: { email, passwordHash, status: 'GOOD_STANDING' },
        select: { id: true, email: true },
      });

      res.status(201).json({ id: user.id, email: user.email });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      sendDatabaseErrorResponse(
        res,
        error,
        'Registration is temporarily unavailable because the database is unavailable.',
      );
    }
  });

  router.post('/login', async (req: Request, res: Response) => {
    try {
      const { email, password } = registerSchema.parse(req.body);
      const address = req.socket.remoteAddress || 'unknown';
      const retryAfter = loginThrottle.getRetryAfterSeconds(address, email);
      if (retryAfter > 0) {
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
        return;
      }
      const user = await dbClient.user.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          passwordHash: true,
          role: true,
          status: true,
        },
      });

      if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
        const retryAfterFailure = loginThrottle.recordFailure(address, email);
        if (retryAfterFailure > 0) res.setHeader('Retry-After', String(retryAfterFailure));
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      // The Founder account is isolated to the dedicated private Founder authentication endpoint.
      if (user.role === 'SUPER_ADMIN') {
        loginThrottle.recordFailure(address, email);
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      if (user.status === 'RESTRICTED' || user.status === 'SUSPENDED') {
        loginThrottle.recordFailure(address, email);
        res.status(403).json({ error: 'Account access is restricted' });
        return;
      }

      if (typeof dbClient.authSession?.create !== 'function') {
        console.error('[API] Sign-in unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'Sign-in is temporarily unavailable.' });
        return;
      }

      const sessionId = randomUUID();
      const sessionToken = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now().getTime() + 7 * 24 * 60 * 60 * 1000);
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

      res.cookie('token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000
      });

      res.status(200).json({ success: true });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      sendDatabaseErrorResponse(
        res,
        error,
        'Sign-in is temporarily unavailable because the database is unavailable.',
      );
    }
  });

  router.post('/logout', async (req: Request, res: Response) => {
    const token = req.cookies?.token || (typeof req.headers.authorization === 'string'
      ? req.headers.authorization.split(' ')[1]
      : undefined);
    const clearSessionCookie = () => res.clearCookie('token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
    });

    if (token) {
      let decoded: string | jwt.JwtPayload | undefined;
      try {
        decoded = jwt.verify(token, JWT_SECRET);
      } catch {
        decoded = undefined;
      }

      if (decoded && typeof decoded !== 'string' && typeof decoded.sid === 'string') {
        if (typeof dbClient.authSession?.updateMany !== 'function') {
          console.error('[API] Sign-out unavailable: persistent session storage is not available.');
          clearSessionCookie();
          res.status(503).json({ error: 'Sign-out is temporarily unavailable.' });
          return;
        }
        try {
          await dbClient.authSession.updateMany({
            where: { id: decoded.sid, revokedAt: null },
            data: { revokedAt: now() },
          });
        } catch (error) {
          clearSessionCookie();
          sendDatabaseErrorResponse(
            res,
            error,
            'Sign-out is temporarily unavailable because the session could not be revoked.',
          );
          return;
        }
      }
    }
    clearSessionCookie();
    res.status(200).json({ success: true });
  });

  router.get('/me', authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const user = await dbClient.user.findUnique({
        where: { id: req.user!.id },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          channels: {
            select: {
              id: true,
              name: true,
              handle: true,
              description: true,
              avatarUrl: true,
              bannerUrl: true,
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
        },
      });
      if (!user) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      let adminPosition: {
        positionNumber: number;
        assignment: string | null;
        permissions: string[];
        status: string;
      } | null = null;
      let moderatorProfile: {
        assignment: string;
        responsibilities: string[];
        permissions: string[];
        status: string;
      } | null = null;

      if (ADMIN_POSITION_ROLES.has(user.role) && typeof dbClient.adminPosition?.findUnique === 'function') {
        adminPosition = await dbClient.adminPosition.findUnique({
          where: { userId: user.id },
          select: {
            positionNumber: true,
            assignment: true,
            permissions: true,
            status: true,
          },
        });
      }
      if (user.role === 'MODERATOR' && typeof dbClient.moderatorProfile?.findUnique === 'function') {
        moderatorProfile = await dbClient.moderatorProfile.findUnique({
          where: { userId: user.id },
          select: {
            assignment: true,
            responsibilities: true,
            permissions: true,
            status: true,
          },
        });
      }

      const responseData = {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
        channels: user.channels,
        positionNumber: adminPosition?.positionNumber ?? null,
        assignment: moderatorProfile?.assignment ?? adminPosition?.assignment ?? null,
        responsibilities: moderatorProfile?.responsibilities ?? [],
        permissions: user.role === 'SUPER_ADMIN'
          ? ['*']
          : moderatorProfile
            ? moderatorProfile.status === 'ACTIVE' ? moderatorProfile.permissions : []
            : adminPosition?.status === 'OCCUPIED' ? adminPosition.permissions ?? [] : [],
      };
      res.status(200).json(responseData);
    } catch (error) {
      sendDatabaseErrorResponse(
        res,
        error,
        'Account details are temporarily unavailable because the database is unavailable.',
      );
    }
  });

  const emailSchema = z.object({ email: z.string().trim().email().max(254) }).strict();

  router.post('/password-reset/request', async (req: Request, res: Response) => {
    const parsed = emailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!consumePasswordResetRateLimit(req, 5, 10 * 60_000)) {
      res.setHeader('Retry-After', '600');
      res.status(429).json({ error: 'Too many password reset requests. Try again later.' });
      return;
    }

    try {
      const user = await dbClient.user.findUnique({
        where: { email: parsed.data.email },
        select: { id: true, email: true },
      });
      if (user && dbClient.passwordResetToken?.create) {
        const token = randomBytes(32).toString('base64url');
        await dbClient.passwordResetToken.updateMany?.({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: now() },
        });
        await dbClient.passwordResetToken.create({
          data: {
            id: randomUUID(),
            userId: user.id,
            tokenHash: createHash('sha256').update(token).digest('hex'),
            expiresAt: new Date(now().getTime() + 60 * 60 * 1000),
          },
        });
        if (options.sendPasswordResetEmail) {
          await options.sendPasswordResetEmail({ email: user.email, token });
        }
      }
      res.status(202).json({
        success: true,
        message: 'If an account exists for that email, password reset instructions may be sent.',
      });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Password reset is temporarily unavailable.');
    }
  });

  const resetConfirmationSchema = z.object({
    token: z.string().trim().min(32).max(512),
    password: z.string().min(8).max(128),
  }).strict();

  router.post('/password-reset/confirm', async (req: Request, res: Response) => {
    const parsed = resetConfirmationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'The reset token or password is invalid.' });
      return;
    }
    if (!consumePasswordResetRateLimit(req, 10, 10 * 60_000)) {
      res.setHeader('Retry-After', '600');
      res.status(429).json({ error: 'Too many password reset attempts. Try again later.' });
      return;
    }

    try {
      const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex');
      const reset = await dbClient.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { select: { id: true, role: true, email: true } } },
      });
      if (
        !reset
        || reset.usedAt
        || !reset.expiresAt
        || reset.expiresAt <= now()
      ) {
        res.status(400).json({ error: 'The password reset token is invalid or expired.' });
        return;
      }

      if (typeof dbClient.authSession?.updateMany !== 'function') {
        console.error('[API] Password reset unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'Password reset is temporarily unavailable.' });
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      await dbClient.$transaction(async (transaction: any) => {
        await transaction.user.update({
          where: { id: reset.userId },
          data: { passwordHash },
        });
        await transaction.passwordResetToken.updateMany({
          where: { userId: reset.userId, usedAt: null },
          data: { usedAt: now() },
        });
        await transaction.authSession.updateMany({
          where: { userId: reset.userId, revokedAt: null },
          data: { revokedAt: now() },
        });
      });
      await recordAuditEvent({
        actorId: reset.user.id,
        actorRole: reset.user.role,
        action: 'PASSWORD_RESET_COMPLETED',
        targetResource: 'SECURITY',
        targetId: reset.user.id,
        outcome: 'SUCCESS',
        metadata: {
          targetEmail: reset.user.email,
          activeSessionsRevoked: true,
        },
        req,
      });
      res.status(200).json({ success: true, message: 'Password updated. Sign in again on your devices.' });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Password reset is temporarily unavailable.');
    }
  });

  router.post('/email-verification/request', authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const user = await dbClient.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, email: true, emailVerifiedAt: true },
      });
      if (!user) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      if (user.emailVerifiedAt) {
        res.status(200).json({ success: true, alreadyVerified: true });
        return;
      }
      if (dbClient.emailVerificationToken?.create) {
        const token = randomBytes(32).toString('base64url');
        await dbClient.emailVerificationToken.updateMany?.({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: now() },
        });
        await dbClient.emailVerificationToken.create({
          data: {
            id: randomUUID(),
            userId: user.id,
            tokenHash: createHash('sha256').update(token).digest('hex'),
            expiresAt: new Date(now().getTime() + 24 * 60 * 60 * 1000),
          },
        });
        if (options.sendEmailVerificationEmail) {
          await options.sendEmailVerificationEmail({ email: user.email, token });
        }
      }
      res.status(202).json({
        success: true,
        message: 'Verification has been requested. Delivery is provider-dependent.',
      });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Email verification is temporarily unavailable.');
    }
  });

  router.post('/email-verification/confirm', async (req: Request, res: Response) => {
    const parsed = z.object({ token: z.string().trim().min(32).max(512) }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'The verification token is invalid.' });
      return;
    }
    try {
      const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex');
      const verification = await dbClient.emailVerificationToken.findUnique({
        where: { tokenHash },
      });
      if (
        !verification
        || verification.usedAt
        || verification.expiresAt <= now()
      ) {
        res.status(400).json({ error: 'The verification token is invalid or expired.' });
        return;
      }
      await dbClient.user.update({
        where: { id: verification.userId },
        data: { emailVerifiedAt: now() },
      });
      await dbClient.emailVerificationToken.updateMany({
        where: { userId: verification.userId, usedAt: null },
        data: { usedAt: now() },
      });
      res.status(200).json({ success: true, message: 'Email verified.' });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Email verification is temporarily unavailable.');
    }
  });

  router.get('/sessions', authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      if (!dbClient.authSession?.findMany) {
        console.error('[API] Session listing unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'Session information is temporarily unavailable.' });
        return;
      }
      const sessions = await dbClient.authSession.findMany({
        where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: now() } },
        orderBy: { lastUsedAt: 'desc' },
        select: {
          id: true,
          userAgent: true,
          lastUsedAt: true,
          createdAt: true,
          expiresAt: true,
        },
      });
      res.status(200).json({
        sessions: sessions.map((session: any) => ({
          id: session.id,
          userAgent: session.userAgent,
          lastUsedAt: session.lastUsedAt,
          createdAt: session.createdAt,
          expiresAt: session.expiresAt,
          isCurrent: session.id === req.authSessionId,
        })),
      });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Session information is temporarily unavailable.');
    }
  });

  router.post('/sessions/:sessionId/revoke', authMiddleware, async (req: AuthRequest, res: Response) => {
    const parsed = z.object({ sessionId: z.string().uuid() }).safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session.' });
      return;
    }
    try {
      if (!dbClient.authSession?.updateMany) {
        console.error('[API] Session revocation unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'The session could not be revoked.' });
        return;
      }
      const result = await dbClient.authSession.updateMany({
        where: { id: parsed.data.sessionId, userId: req.user!.id, revokedAt: null },
        data: { revokedAt: now() },
      });
      if (result.count !== 1) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      res.status(200).json({ success: true });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'The session could not be revoked.');
    }
  });

  const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
  }).strict();

  router.post('/change-password', authMiddleware, async (req: AuthRequest, res: Response) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Current password and a valid new password are required.' });
      return;
    }
    try {
      const user = await dbClient.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, passwordHash: true },
      });
      if (!user || !(await bcrypt.compare(parsed.data.currentPassword, user.passwordHash))) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (typeof dbClient.authSession?.updateMany !== 'function') {
        console.error('[API] Password change unavailable: persistent session storage is not available.');
        res.status(503).json({ error: 'Password change is temporarily unavailable.' });
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
      await dbClient.$transaction(async (transaction: any) => {
        await transaction.user.update({
          where: { id: user.id },
          data: { passwordHash },
        });
        await transaction.authSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now() },
        });
      });
      res.status(200).json({ success: true, message: 'Password changed. Sign in again on all devices.' });
    } catch (error) {
      sendDatabaseErrorResponse(res, error, 'Password change is temporarily unavailable.');
    }
  });

  return router;
}

const authRouter = createAuthRouter();

export { authRouter };
