"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderatorManagementRouter = void 0;
exports.createModeratorManagementRouter = createModeratorManagementRouter;
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const admin_1 = require("../middleware/admin");
const moderatorService = __importStar(require("../services/moderatorManagement.service"));
const { MODERATOR_PERMISSIONS } = moderatorService;
const DEFAULT_MODERATOR_SERVICE = {
    assignModeratorWorkload: moderatorService.assignModeratorWorkload,
    inviteModerator: moderatorService.inviteModerator,
    listModeratorAuditEvents: moderatorService.listModeratorAuditEvents,
    listModeratorInvitations: moderatorService.listModeratorInvitations,
    listModerators: moderatorService.listModerators,
    resendModeratorInvitation: moderatorService.resendModeratorInvitation,
    restoreModerator: moderatorService.restoreModerator,
    revokeModerator: moderatorService.revokeModerator,
    revokeModeratorInvitation: moderatorService.revokeModeratorInvitation,
    revokeModeratorSessions: moderatorService.revokeModeratorSessions,
    suspendModerator: moderatorService.suspendModerator,
    updateModeratorAssignment: moderatorService.updateModeratorAssignment,
    updateModeratorPermissions: moderatorService.updateModeratorPermissions,
};
const INVITE_WINDOW_MS = 60 * 60 * 1000;
const MAX_INVITES_PER_WINDOW = 5;
function createModeratorManagementRouter(serviceOverrides = {}) {
    const service = { ...DEFAULT_MODERATOR_SERVICE, ...serviceOverrides };
    const router = express_1.default.Router();
    const inviteBuckets = new Map();
    const consumeInviteLimit = (actorId) => {
        const now = Date.now();
        const current = inviteBuckets.get(actorId);
        if (!current || now >= current.resetAt) {
            inviteBuckets.set(actorId, { count: 1, resetAt: now + INVITE_WINDOW_MS });
            return 0;
        }
        if (current.count >= MAX_INVITES_PER_WINDOW) {
            return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
        }
        current.count += 1;
        return 0;
    };
    router.use(admin_1.requireSuperAdmin);
    router.get('/', async (_req, res) => {
        try {
            const [moderators, invitations] = await Promise.all([
                service.listModerators(),
                service.listModeratorInvitations(),
            ]);
            res.status(200).json({ moderators, invitations });
        }
        catch (error) {
            res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to load moderator records.' });
        }
    });
    const invitationSchema = zod_1.z.object({
        email: zod_1.z.string().email(),
        assignment: zod_1.z.string().trim().min(3).max(200),
        responsibilities: zod_1.z.array(zod_1.z.string().trim().min(1).max(100)).max(20).default([]),
        permissions: zod_1.z.array(zod_1.z.enum(MODERATOR_PERMISSIONS)).max(MODERATOR_PERMISSIONS.length).default([]),
    }).strict();
    router.post('/invitations', async (req, res) => {
        const retryAfter = consumeInviteLimit(req.user.id);
        if (retryAfter) {
            res.setHeader('Retry-After', String(retryAfter));
            res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
            return;
        }
        const parsed = invitationSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Invalid moderator invitation details.' });
            return;
        }
        try {
            const result = await service.inviteModerator({ ...parsed.data, invitedById: req.user.id });
            res.status(201).json(result);
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to invite moderator.' });
        }
    });
    router.post('/invitations/:id/resend', async (req, res) => {
        const retryAfter = consumeInviteLimit(req.user.id);
        if (retryAfter) {
            res.setHeader('Retry-After', String(retryAfter));
            res.status(429).json({ error: 'Too many moderator invitation requests. Try again later.' });
            return;
        }
        const id = zod_1.z.string().uuid().safeParse(req.params.id);
        if (!id.success)
            return res.status(400).json({ error: 'Invalid invitation ID.' });
        try {
            res.status(200).json(await service.resendModeratorInvitation(id.data, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to resend invitation.' });
        }
    });
    router.post('/invitations/:id/revoke', async (req, res) => {
        const id = zod_1.z.string().uuid().safeParse(req.params.id);
        if (!id.success)
            return res.status(400).json({ error: 'Invalid invitation ID.' });
        try {
            res.status(200).json(await service.revokeModeratorInvitation(id.data, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke invitation.' });
        }
    });
    const userIdParams = zod_1.z.object({ userId: zod_1.z.string().uuid() });
    router.patch('/:userId/assignment', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        const body = zod_1.z.object({
            assignment: zod_1.z.string().trim().min(3).max(200),
            responsibilities: zod_1.z.array(zod_1.z.string().trim().min(1).max(100)).max(20),
        }).strict().safeParse(req.body);
        if (!params.success || !body.success) {
            return res.status(400).json({ error: 'Invalid moderator assignment details.' });
        }
        try {
            res.status(200).json(await service.updateModeratorAssignment(params.data.userId, body.data, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update moderator assignment.' });
        }
    });
    router.patch('/:userId/permissions', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        const body = zod_1.z.object({
            permissions: zod_1.z.array(zod_1.z.enum(MODERATOR_PERMISSIONS)).max(MODERATOR_PERMISSIONS.length),
        }).strict().safeParse(req.body);
        if (!params.success || !body.success) {
            return res.status(400).json({ error: 'Invalid moderator permissions.' });
        }
        try {
            res.status(200).json(await service.updateModeratorPermissions(params.data.userId, body.data.permissions, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update moderator permissions.' });
        }
    });
    router.put('/:userId/workload', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        const body = zod_1.z.object({
            reportIds: zod_1.z.array(zod_1.z.string().uuid()).max(100),
        }).strict().safeParse(req.body);
        if (!params.success || !body.success) {
            return res.status(400).json({ error: 'Invalid moderator workload.' });
        }
        try {
            res.status(200).json(await service.assignModeratorWorkload(params.data.userId, body.data.reportIds, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to assign moderator workload.' });
        }
    });
    router.post('/:userId/suspend', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        const body = zod_1.z.object({ reason: zod_1.z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
        if (!params.success || !body.success) {
            return res.status(400).json({ error: 'A valid moderator ID and suspension reason are required.' });
        }
        try {
            res.status(200).json(await service.suspendModerator(params.data.userId, req.user.id, body.data.reason));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to suspend moderator.' });
        }
    });
    router.post('/:userId/restore', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        if (!params.success)
            return res.status(400).json({ error: 'Invalid moderator ID.' });
        try {
            res.status(200).json(await service.restoreModerator(params.data.userId, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to restore moderator.' });
        }
    });
    router.post('/:userId/sessions/revoke', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        if (!params.success)
            return res.status(400).json({ error: 'Invalid moderator ID.' });
        try {
            res.status(200).json(await service.revokeModeratorSessions(params.data.userId, req.user.id));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke moderator sessions.' });
        }
    });
    router.post('/:userId/revoke', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        const body = zod_1.z.object({ reason: zod_1.z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
        if (!params.success || !body.success) {
            return res.status(400).json({ error: 'A valid moderator ID and revocation reason are required.' });
        }
        try {
            res.status(200).json(await service.revokeModerator(params.data.userId, req.user.id, body.data.reason));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to revoke moderator.' });
        }
    });
    router.get('/:userId/audit', async (req, res) => {
        const params = userIdParams.safeParse(req.params);
        if (!params.success)
            return res.status(400).json({ error: 'Invalid moderator ID.' });
        try {
            res.status(200).json(await service.listModeratorAuditEvents(params.data.userId));
        }
        catch (error) {
            res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to load moderator audit history.' });
        }
    });
    return router;
}
exports.moderatorManagementRouter = createModeratorManagementRouter();
