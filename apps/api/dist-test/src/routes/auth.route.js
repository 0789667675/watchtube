"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRouter = void 0;
exports.createAuthRouter = createAuthRouter;
const express_1 = __importDefault(require("express"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const zod_1 = require("zod");
const crypto_1 = require("crypto");
const database_1 = require("@watchtube/database");
const auth_1 = require("../middleware/auth");
const databaseErrors_1 = require("../config/databaseErrors");
const jwt_1 = require("../config/jwt");
const authSecurity_service_1 = require("../services/authSecurity.service");
const audit_service_1 = require("../services/audit.service");
const registerSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
});
const ADMIN_POSITION_ROLES = new Set(['SUPER_ADMIN', 'ADMIN']);
function createAuthRouter(options = {}) {
    const router = express_1.default.Router();
    const dbClient = options.prismaClient ?? database_1.db;
    const authMiddleware = options.authenticateMiddleware ?? auth_1.authenticate;
    const loginThrottle = options.loginThrottle ?? new authSecurity_service_1.LoginThrottle();
    const now = options.now ?? (() => new Date());
    const passwordResetBuckets = new Map();
    const consumePasswordResetRateLimit = (req, maxPerWindow, windowMs) => {
        const key = req.socket.remoteAddress || 'unknown';
        const timestamp = now().getTime();
        const existing = passwordResetBuckets.get(key);
        if (!existing || timestamp >= existing.resetAt) {
            passwordResetBuckets.set(key, { count: 1, resetAt: timestamp + windowMs });
            return true;
        }
        if (existing.count >= maxPerWindow)
            return false;
        existing.count += 1;
        return true;
    };
    router.post('/register', async (req, res) => {
        try {
            const { email, password } = registerSchema.parse(req.body);
            const existing = await dbClient.user.findUnique({ where: { email } });
            if (existing) {
                res.status(400).json({ error: 'Email in use' });
                return;
            }
            const passwordHash = await bcryptjs_1.default.hash(password, 10);
            const user = await dbClient.user.create({
                data: { email, passwordHash, status: 'GOOD_STANDING' }
            });
            res.status(201).json({ id: user.id, email: user.email });
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid request' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Registration is temporarily unavailable because the database is unavailable.');
        }
    });
    router.post('/login', async (req, res) => {
        try {
            const { email, password } = registerSchema.parse(req.body);
            const address = req.socket.remoteAddress || 'unknown';
            const retryAfter = loginThrottle.getRetryAfterSeconds(address, email);
            if (retryAfter > 0) {
                res.setHeader('Retry-After', String(retryAfter));
                res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
                return;
            }
            const user = await dbClient.user.findUnique({ where: { email } });
            if (!user || !(await bcryptjs_1.default.compare(password, user.passwordHash))) {
                const retryAfterFailure = loginThrottle.recordFailure(address, email);
                if (retryAfterFailure > 0)
                    res.setHeader('Retry-After', String(retryAfterFailure));
                res.status(401).json({ error: 'Invalid credentials' });
                return;
            }
            if (user.status === 'RESTRICTED' || user.status === 'SUSPENDED') {
                loginThrottle.recordFailure(address, email);
                res.status(403).json({ error: 'Account access is restricted' });
                return;
            }
            const sessionId = (0, crypto_1.randomUUID)();
            const sessionToken = (0, crypto_1.randomBytes)(32).toString('base64url');
            const expiresAt = new Date(now().getTime() + 7 * 24 * 60 * 60 * 1000);
            if (dbClient.authSession?.create) {
                await dbClient.authSession.create({
                    data: {
                        id: sessionId,
                        userId: user.id,
                        tokenHash: (0, crypto_1.createHash)('sha256').update(sessionToken).digest('hex'),
                        ipHash: (0, crypto_1.createHash)('sha256').update(address).digest('hex'),
                        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 500) || null,
                        expiresAt,
                    },
                });
            }
            loginThrottle.recordSuccess(address, email);
            const token = jsonwebtoken_1.default.sign({ id: user.id, sid: dbClient.authSession?.create ? sessionId : undefined }, jwt_1.JWT_SECRET, { expiresIn: '7d' });
            res.cookie('token', token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
                path: '/',
                maxAge: 7 * 24 * 60 * 60 * 1000
            });
            res.status(200).json({ success: true });
        }
        catch (error) {
            if (error instanceof zod_1.z.ZodError) {
                res.status(400).json({ error: 'Invalid request' });
                return;
            }
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Sign-in is temporarily unavailable because the database is unavailable.');
        }
    });
    router.post('/logout', async (req, res) => {
        const token = req.cookies?.token || (typeof req.headers.authorization === 'string'
            ? req.headers.authorization.split(' ')[1]
            : undefined);
        if (token) {
            try {
                const decoded = jsonwebtoken_1.default.verify(token, jwt_1.JWT_SECRET);
                if (typeof decoded !== 'string' && typeof decoded.sid === 'string' && dbClient.authSession?.updateMany) {
                    await dbClient.authSession.updateMany({
                        where: { id: decoded.sid, revokedAt: null },
                        data: { revokedAt: now() },
                    });
                }
            }
            catch {
                // Invalid tokens are already logged out.
            }
        }
        res.clearCookie('token', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
            path: '/',
        });
        res.status(200).json({ success: true });
    });
    router.get('/me', authMiddleware, async (req, res) => {
        try {
            const user = await dbClient.user.findUnique({
                where: { id: req.user.id },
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
            let adminPosition = null;
            let moderatorProfile = null;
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
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Account details are temporarily unavailable because the database is unavailable.');
        }
    });
    const emailSchema = zod_1.z.object({ email: zod_1.z.string().trim().email().max(254) }).strict();
    router.post('/password-reset/request', async (req, res) => {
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
                const token = (0, crypto_1.randomBytes)(32).toString('base64url');
                await dbClient.passwordResetToken.updateMany?.({
                    where: { userId: user.id, usedAt: null },
                    data: { usedAt: now() },
                });
                await dbClient.passwordResetToken.create({
                    data: {
                        id: (0, crypto_1.randomUUID)(),
                        userId: user.id,
                        tokenHash: (0, crypto_1.createHash)('sha256').update(token).digest('hex'),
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
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Password reset is temporarily unavailable.');
        }
    });
    const resetConfirmationSchema = zod_1.z.object({
        token: zod_1.z.string().trim().min(32).max(512),
        password: zod_1.z.string().min(8).max(128),
    }).strict();
    router.post('/password-reset/confirm', async (req, res) => {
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
            const tokenHash = (0, crypto_1.createHash)('sha256').update(parsed.data.token).digest('hex');
            const reset = await dbClient.passwordResetToken.findUnique({
                where: { tokenHash },
                include: { user: { select: { id: true, role: true, email: true } } },
            });
            if (!reset
                || reset.usedAt
                || !reset.expiresAt
                || reset.expiresAt <= now()) {
                res.status(400).json({ error: 'The password reset token is invalid or expired.' });
                return;
            }
            const passwordHash = await bcryptjs_1.default.hash(parsed.data.password, 10);
            await dbClient.user.update({
                where: { id: reset.userId },
                data: { passwordHash },
            });
            await dbClient.passwordResetToken.updateMany({
                where: { userId: reset.userId, usedAt: null },
                data: { usedAt: now() },
            });
            if (dbClient.authSession?.updateMany) {
                await dbClient.authSession.updateMany({
                    where: { userId: reset.userId, revokedAt: null },
                    data: { revokedAt: now() },
                });
            }
            await (0, audit_service_1.recordAuditEvent)({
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
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Password reset is temporarily unavailable.');
        }
    });
    router.post('/email-verification/request', authMiddleware, async (req, res) => {
        try {
            const user = await dbClient.user.findUnique({
                where: { id: req.user.id },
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
                const token = (0, crypto_1.randomBytes)(32).toString('base64url');
                await dbClient.emailVerificationToken.updateMany?.({
                    where: { userId: user.id, usedAt: null },
                    data: { usedAt: now() },
                });
                await dbClient.emailVerificationToken.create({
                    data: {
                        id: (0, crypto_1.randomUUID)(),
                        userId: user.id,
                        tokenHash: (0, crypto_1.createHash)('sha256').update(token).digest('hex'),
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
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Email verification is temporarily unavailable.');
        }
    });
    router.post('/email-verification/confirm', async (req, res) => {
        const parsed = zod_1.z.object({ token: zod_1.z.string().trim().min(32).max(512) }).strict().safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'The verification token is invalid.' });
            return;
        }
        try {
            const tokenHash = (0, crypto_1.createHash)('sha256').update(parsed.data.token).digest('hex');
            const verification = await dbClient.emailVerificationToken.findUnique({
                where: { tokenHash },
            });
            if (!verification
                || verification.usedAt
                || verification.expiresAt <= now()) {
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
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Email verification is temporarily unavailable.');
        }
    });
    router.get('/sessions', authMiddleware, async (req, res) => {
        try {
            if (!dbClient.authSession?.findMany) {
                res.status(200).json({ sessions: [] });
                return;
            }
            const sessions = await dbClient.authSession.findMany({
                where: { userId: req.user.id, revokedAt: null, expiresAt: { gt: now() } },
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
                sessions: sessions.map((session) => ({
                    id: session.id,
                    userAgent: session.userAgent,
                    lastUsedAt: session.lastUsedAt,
                    createdAt: session.createdAt,
                    expiresAt: session.expiresAt,
                    isCurrent: session.id === req.authSessionId,
                })),
            });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Session information is temporarily unavailable.');
        }
    });
    router.post('/sessions/:sessionId/revoke', authMiddleware, async (req, res) => {
        const parsed = zod_1.z.object({ sessionId: zod_1.z.string().uuid() }).safeParse(req.params);
        if (!parsed.success) {
            res.status(400).json({ error: 'Invalid session.' });
            return;
        }
        try {
            if (!dbClient.authSession?.updateMany) {
                res.status(404).json({ error: 'Session not found.' });
                return;
            }
            const result = await dbClient.authSession.updateMany({
                where: { id: parsed.data.sessionId, userId: req.user.id, revokedAt: null },
                data: { revokedAt: now() },
            });
            if (result.count !== 1) {
                res.status(404).json({ error: 'Session not found.' });
                return;
            }
            res.status(200).json({ success: true });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'The session could not be revoked.');
        }
    });
    const changePasswordSchema = zod_1.z.object({
        currentPassword: zod_1.z.string().min(1).max(128),
        newPassword: zod_1.z.string().min(8).max(128),
    }).strict();
    router.post('/change-password', authMiddleware, async (req, res) => {
        const parsed = changePasswordSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Current password and a valid new password are required.' });
            return;
        }
        try {
            const user = await dbClient.user.findUnique({
                where: { id: req.user.id },
                select: { id: true, passwordHash: true },
            });
            if (!user || !(await bcryptjs_1.default.compare(parsed.data.currentPassword, user.passwordHash))) {
                res.status(401).json({ error: 'Current password is incorrect.' });
                return;
            }
            const passwordHash = await bcryptjs_1.default.hash(parsed.data.newPassword, 10);
            await dbClient.user.update({
                where: { id: user.id },
                data: { passwordHash },
            });
            if (dbClient.authSession?.updateMany) {
                await dbClient.authSession.updateMany({
                    where: { userId: user.id, revokedAt: null },
                    data: { revokedAt: now() },
                });
            }
            res.status(200).json({ success: true, message: 'Password changed. Sign in again on all devices.' });
        }
        catch (error) {
            (0, databaseErrors_1.sendDatabaseErrorResponse)(res, error, 'Password change is temporarily unavailable.');
        }
    });
    return router;
}
const authRouter = createAuthRouter();
exports.authRouter = authRouter;
