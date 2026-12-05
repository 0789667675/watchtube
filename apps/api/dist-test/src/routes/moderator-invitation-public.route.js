"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderatorInvitationPublicRouter = void 0;
exports.createModeratorInvitationPublicRouter = createModeratorInvitationPublicRouter;
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const moderatorManagement_service_1 = require("../services/moderatorManagement.service");
const TOKEN_SCHEMA = zod_1.z.string().regex(/^[a-f0-9]{64}$/i);
const ACCEPT_SCHEMA = zod_1.z.object({
    token: TOKEN_SCHEMA,
    password: zod_1.z.string().min(8).max(256),
}).strict();
const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 20;
function createModeratorInvitationPublicRouter(service = {
    verifyModeratorInvitation: moderatorManagement_service_1.verifyModeratorInvitation,
    acceptModeratorInvitation: moderatorManagement_service_1.acceptModeratorInvitation,
}) {
    const router = express_1.default.Router();
    const requestBuckets = new Map();
    const consumeRateLimit = (req) => {
        const key = req.socket.remoteAddress || 'unknown';
        const now = Date.now();
        const current = requestBuckets.get(key);
        if (!current || now >= current.resetAt) {
            requestBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
            return 0;
        }
        if (current.count >= MAX_REQUESTS_PER_WINDOW) {
            return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
        }
        current.count += 1;
        return 0;
    };
    const throttled = (req, res) => {
        const retryAfter = consumeRateLimit(req);
        if (!retryAfter)
            return false;
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
        return true;
    };
    router.get('/verify/:token', async (req, res) => {
        if (throttled(req, res))
            return;
        const token = TOKEN_SCHEMA.safeParse(req.params.token);
        if (!token.success)
            return res.status(400).json({ error: 'Invalid or unknown invitation token.' });
        try {
            const result = await service.verifyModeratorInvitation(token.data);
            if (!result.valid)
                return res.status(400).json({ error: result.error });
            return res.status(200).json(result.invitation);
        }
        catch (error) {
            console.error('[ModeratorInvitation] Verification failed.');
            return res.status(503).json({ error: 'Moderator invitation verification is temporarily unavailable.' });
        }
    });
    router.post('/accept', async (req, res) => {
        if (throttled(req, res))
            return;
        const parsed = ACCEPT_SCHEMA.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: 'A valid invitation token and password of at least 8 characters are required.' });
        }
        try {
            const result = await service.acceptModeratorInvitation(parsed.data);
            return res.status(201).json({
                success: true,
                message: 'Moderator account activated. You may now sign in.',
                account: { userId: result.userId, email: result.email, role: 'MODERATOR' },
            });
        }
        catch (error) {
            if (error instanceof Error && /invalid|expired|already|exists/i.test(error.message)) {
                return res.status(400).json({ error: error.message });
            }
            console.error('[ModeratorInvitation] Acceptance failed.');
            return res.status(503).json({ error: 'Moderator invitation acceptance is temporarily unavailable.' });
        }
    });
    return router;
}
exports.moderatorInvitationPublicRouter = createModeratorInvitationPublicRouter();
