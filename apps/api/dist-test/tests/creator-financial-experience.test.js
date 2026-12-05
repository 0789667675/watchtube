"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_http_1 = require("node:http");
const express_1 = __importDefault(require("express"));
const node_test_1 = require("node:test");
const finance_1 = require("../src/services/finance");
const schemaCapabilities_1 = require("../src/services/finance/schemaCapabilities");
const wallet_route_1 = require("../src/routes/wallet.route");
function makeUuid(n) {
    return `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}
function createMockFinancePrisma(state) {
    const mockClient = {
        _mockCapabilities: state.legacySchema
            ? {
                hasWalletCurrency: false,
                hasChannelEarningsCurrency: false,
                hasChannelWalletPreferenceTable: false,
                hasReconciliationCurrency: false,
                hasReconciliationSettlementLink: false,
                hasReconciliationRevision: false,
                hasAttributionCurrency: false,
                hasAttributionSettlementLink: false,
                hasEscrowCurrency: false,
                hasProviderSettlementTable: false,
                hasProviderSettlementEventTable: false,
                hasActualCurrencyConversionTable: false,
                hasRevenueReconciliationEventTable: false,
                hasEscrowHoldEventTable: false,
            }
            : {
                hasWalletCurrency: true,
                hasChannelEarningsCurrency: true,
                hasChannelWalletPreferenceTable: true,
                hasReconciliationCurrency: true,
                hasReconciliationSettlementLink: true,
                hasReconciliationRevision: true,
                hasAttributionCurrency: true,
                hasAttributionSettlementLink: true,
                hasEscrowCurrency: true,
                hasProviderSettlementTable: true,
                hasProviderSettlementEventTable: true,
                hasActualCurrencyConversionTable: true,
                hasRevenueReconciliationEventTable: true,
                hasEscrowHoldEventTable: true,
            },
        user: {
            async findUnique({ where }) {
                return state.users.get(where.id) ?? null;
            },
        },
        channel: {
            async findFirst({ where, select }) {
                for (const ch of state.channels.values()) {
                    if (where.userId && ch.userId !== where.userId)
                        continue;
                    if (where.id && ch.id !== where.id)
                        continue;
                    return {
                        ...ch,
                        ...(select?.walletPreference && !state.legacySchema
                            ? { walletPreference: ch.walletPreference ?? null }
                            : {}),
                    };
                }
                return null;
            },
            async findUnique({ where }) {
                return state.channels.get(where.id) ?? null;
            },
        },
        walletTransaction: {
            async findMany({ where }) {
                return state.walletTransactions
                    .filter((tx) => (!where?.channelId || tx.channelId === where.channelId))
                    .map((tx) => ({
                    id: tx.id,
                    channelId: tx.channelId,
                    transactionType: tx.transactionType,
                    amountCents: tx.amountCents,
                    balanceAfterCents: tx.balanceAfterCents,
                    referenceId: tx.referenceId,
                    createdAt: tx.createdAt,
                    status: tx.status,
                    ...(state.legacySchema ? {} : { currency: tx.currency }),
                }));
            },
            async findUnique({ where }) {
                return state.walletTransactions.find((tx) => tx.referenceId === where.referenceId) ?? null;
            },
        },
        adRevenueAttributionLine: {
            async findMany({ where }) {
                return state.attributionLines
                    .filter((line) => {
                    if (where?.channelId && line.channelId !== where.channelId)
                        return false;
                    if (where?.periodMonth && line.periodMonth !== where.periodMonth)
                        return false;
                    if (where?.currency && line.currency !== where.currency)
                        return false;
                    return true;
                })
                    .map((line) => ({
                    ...line,
                    video: state.videos.get(line.videoId) ?? { id: line.videoId, title: 'Sample Video' },
                }));
            },
        },
        escrowHold: {
            async findMany({ where }) {
                return state.escrowHolds
                    .filter((hold) => {
                    if (where?.status && hold.status !== where.status)
                        return false;
                    if (where?.currency && hold.currency !== where.currency)
                        return false;
                    const vid = state.videos.get(hold.videoId);
                    if (where?.video?.channelId && (!vid || vid.channelId !== where.video.channelId))
                        return false;
                    return true;
                })
                    .map((hold) => ({
                    ...hold,
                    video: state.videos.get(hold.videoId) ?? { id: hold.videoId, title: 'Disputed Video' },
                }));
            },
        },
        escrowHoldEvent: state.legacySchema
            ? undefined
            : {
                async findMany({ where }) {
                    const ids = where?.escrowHoldId?.in ? new Set(where.escrowHoldId.in) : null;
                    return state.escrowHoldEvents.filter((ev) => (!ids || ids.has(ev.escrowHoldId)));
                },
            },
        copyrightClaim: {
            async findMany({ where }) {
                const ids = where?.id?.in ? new Set(where.id.in) : null;
                return Array.from(state.copyrightClaims.values()).filter((claim) => {
                    if (ids && !ids.has(claim.id))
                        return false;
                    const vid = state.videos.get(claim.videoId);
                    if (where?.video?.channelId && (!vid || vid.channelId !== where.video.channelId))
                        return false;
                    return true;
                });
            },
        },
        paymentTransaction: {
            async findMany({ where }) {
                return state.paymentTransactions.filter((pt) => {
                    if (where?.channelId && pt.channelId !== where.channelId)
                        return false;
                    if (where?.currency && pt.currency !== where.currency)
                        return false;
                    return true;
                });
            },
        },
        wtppApplication: {
            async findUnique({ where }) {
                return state.wtppApplications.get(where.channelId) ?? null;
            },
        },
        revenueReconciliation: {
            async findMany({ where }) {
                const rows = state.reconciliations ?? [];
                if (where?.id?.in) {
                    const idSet = new Set(where.id.in);
                    return rows.filter((r) => idSet.has(r.id));
                }
                if (where?.supersedesReconciliationId?.in) {
                    const parentSet = new Set(where.supersedesReconciliationId.in);
                    return rows.filter((r) => r.supersedesReconciliationId && parentSet.has(r.supersedesReconciliationId));
                }
                return rows;
            },
        },
    };
    return mockClient;
}
(0, node_test_1.describe)('Creator Financial Experience, Statements, Escrows & Withdrawal Readiness (Phase 6D)', () => {
    const activeServers = [];
    (0, node_test_1.afterEach)(async () => {
        await Promise.all(activeServers.map((srv) => new Promise((resolve, reject) => {
            srv.close((err) => (err ? reject(err) : resolve()));
        })));
        activeServers.length = 0;
    });
    function buildRichCreatorState(legacySchema = false) {
        const user1Id = makeUuid(1);
        const user2Id = makeUuid(2);
        const ch1Id = makeUuid(101);
        const ch2Id = makeUuid(102);
        const video1Id = makeUuid(201);
        const video2Id = makeUuid(202);
        const claim1Id = makeUuid(301);
        const hold1Id = makeUuid(401);
        const recon1Id = makeUuid(501);
        const payout1Id = makeUuid(601);
        const txJanCreditId = makeUuid(1001);
        const txFebCreditId = makeUuid(1002);
        const txFebHoldId = makeUuid(1003);
        const txFebReleaseId = makeUuid(1004);
        const txFebClawbackId = makeUuid(1005);
        const txFebPayoutInitId = makeUuid(1006);
        const txFebPayoutSettledId = makeUuid(1007);
        const txRwfCreditId = makeUuid(1008);
        const txOtherCreatorId = makeUuid(2001);
        const refCreditJan = 'adrev:GOOGLE_ADSENSE:2026-01:rep-jan-1';
        const refCreditFeb = 'adrev:GOOGLE_ADSENSE:2026-02:rep-feb-1';
        const repFebClawbackSource = `${'GOOGLE_ADSENSE'}:2026-02:rep-feb-1`;
        const clawbackHash = node_crypto_1.default.createHash('sha256').update(repFebClawbackSource).digest('hex').slice(0, 24);
        const refClawback = `clawback:${ch1Id}:${clawbackHash}`;
        return {
            legacySchema,
            users: new Map([
                [user1Id, { id: user1Id, status: 'GOOD_STANDING', strikes: [] }],
                [user2Id, { id: user2Id, status: 'RESTRICTED', strikes: [{ id: makeUuid(99), strikeType: 'MONETIZATION_HOLD', expiresAt: new Date('2099-01-01T00:00:00.000Z') }] }],
            ]),
            channels: new Map([
                [
                    ch1Id,
                    {
                        id: ch1Id,
                        userId: user1Id,
                        name: 'Creator One Studio',
                        handle: 'creatorone',
                        isMonetized: true,
                        walletPreference: { earningsCurrency: 'USD' },
                    },
                ],
                [
                    ch2Id,
                    {
                        id: ch2Id,
                        userId: user2Id,
                        name: 'Creator Two Confidential',
                        handle: 'creatortwo',
                        isMonetized: false,
                        walletPreference: { earningsCurrency: 'RWF' },
                    },
                ],
            ]),
            videos: new Map([
                [video1Id, { id: video1Id, channelId: ch1Id, title: 'Kigali Tech Documentary' }],
                [video2Id, { id: video2Id, channelId: ch2Id, title: 'Creator Two Secret Video' }],
            ]),
            walletTransactions: [
                // Channel 1 USD entries across Jan & Feb 2026
                {
                    id: txJanCreditId,
                    channelId: ch1Id,
                    transactionType: 'REVENUE_CREDIT',
                    amountCents: 10000n, // $100.00
                    balanceAfterCents: 10000n,
                    referenceId: refCreditJan,
                    createdAt: new Date('2026-01-20T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'USD',
                },
                {
                    id: txFebCreditId,
                    channelId: ch1Id,
                    transactionType: 'REVENUE_CREDIT',
                    amountCents: 5000n, // +$50.00 -> $150.00
                    balanceAfterCents: 15000n,
                    referenceId: refCreditFeb,
                    createdAt: new Date('2026-02-05T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'USD',
                },
                {
                    id: txFebHoldId,
                    channelId: ch1Id,
                    transactionType: 'HOLD',
                    amountCents: -2000n, // -$20.00 -> $130.00
                    balanceAfterCents: 13000n,
                    referenceId: `escrow:hold:${claim1Id}`,
                    createdAt: new Date('2026-02-10T10:00:00.000Z'),
                    status: 'PENDING',
                    currency: 'USD',
                },
                {
                    id: txFebReleaseId,
                    channelId: ch1Id,
                    transactionType: 'ADJUSTMENT',
                    amountCents: 2000n, // +$20.00 -> $150.00
                    balanceAfterCents: 15000n,
                    referenceId: `escrow:release:${claim1Id}`,
                    createdAt: new Date('2026-02-12T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'USD',
                },
                {
                    id: txFebClawbackId,
                    channelId: ch1Id,
                    transactionType: 'ADJUSTMENT',
                    amountCents: -500n, // -$5.00 -> $145.00
                    balanceAfterCents: 14500n,
                    referenceId: refClawback,
                    createdAt: new Date('2026-02-15T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'USD',
                },
                {
                    id: txFebPayoutInitId,
                    channelId: ch1Id,
                    transactionType: 'PAYOUT',
                    amountCents: -4000n, // -$40.00 -> $105.00
                    balanceAfterCents: 10500n,
                    referenceId: `payout:init:${payout1Id}`,
                    createdAt: new Date('2026-02-20T10:00:00.000Z'),
                    status: 'PENDING',
                    currency: 'USD',
                },
                {
                    id: txFebPayoutSettledId,
                    channelId: ch1Id,
                    transactionType: 'PAYOUT',
                    amountCents: 0n,
                    balanceAfterCents: 10500n,
                    referenceId: `payout:settled:${payout1Id}`,
                    createdAt: new Date('2026-02-21T10:00:00.000Z'),
                    status: 'PAID',
                    currency: 'USD',
                },
                // Channel 1 isolated legacy RWF balance (5,000 RWF, never combined with USD)
                {
                    id: txRwfCreditId,
                    channelId: ch1Id,
                    transactionType: 'REVENUE_CREDIT',
                    amountCents: 5000n,
                    balanceAfterCents: 5000n,
                    referenceId: 'adrev:GOOGLE_ADSENSE:2026-02:rep-rwf-legacy',
                    createdAt: new Date('2026-02-22T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'RWF',
                },
                // Channel 2 confidential transaction (must NEVER be visible to User 1)
                {
                    id: txOtherCreatorId,
                    channelId: ch2Id,
                    transactionType: 'REVENUE_CREDIT',
                    amountCents: 99999n,
                    balanceAfterCents: 99999n,
                    referenceId: 'adrev:CONFIDENTIAL:creator-two',
                    createdAt: new Date('2026-02-10T10:00:00.000Z'),
                    status: 'AVAILABLE',
                    currency: 'RWF',
                },
            ],
            attributionLines: [
                {
                    id: makeUuid(701),
                    reconciliationId: recon1Id,
                    providerSettlementId: makeUuid(801),
                    provider: 'GOOGLE_ADSENSE',
                    periodMonth: '2026-01',
                    externalReportId: 'rep-jan-1',
                    videoId: video1Id,
                    channelId: ch1Id,
                    isShort: false,
                    reportedGrossRevenueCents: 20000n,
                    providerFeeCents: 1000n,
                    invalidTrafficDeductionCents: 500n,
                    verifiedNetRevenueCents: 18500n,
                    currency: 'USD',
                    originalCurrency: 'USD',
                    originalGrossRevenue: 20000n,
                    originalNetRevenue: 18500n,
                    appliedCreatorShareBps: 5405,
                    appliedShortsRateBps: null,
                    standardCreatorShareCents: 10000n,
                    creatorAttributableCents: 10000n,
                    platformAttributableCents: 8500n,
                    escrowWithheldCents: 0n,
                    ledgerReferenceId: refCreditJan,
                    status: 'VERIFIED_CREDITED',
                    rejectionReason: null,
                    createdAt: new Date('2026-01-20T10:00:00.000Z'),
                },
                {
                    id: makeUuid(702),
                    reconciliationId: recon1Id,
                    providerSettlementId: makeUuid(801),
                    provider: 'GOOGLE_ADSENSE',
                    periodMonth: '2026-02',
                    externalReportId: 'rep-feb-1',
                    videoId: video1Id,
                    channelId: ch1Id,
                    isShort: true,
                    reportedGrossRevenueCents: 10000n,
                    providerFeeCents: 0n,
                    invalidTrafficDeductionCents: 0n,
                    verifiedNetRevenueCents: 10000n,
                    currency: 'USD',
                    originalCurrency: 'USD',
                    originalGrossRevenue: 10000n,
                    originalNetRevenue: 10000n,
                    appliedCreatorShareBps: 5000,
                    appliedShortsRateBps: 3000,
                    standardCreatorShareCents: 5000n,
                    creatorAttributableCents: 5000n,
                    platformAttributableCents: 5000n,
                    escrowWithheldCents: 0n,
                    ledgerReferenceId: refCreditFeb,
                    status: 'VERIFIED_CREDITED',
                    rejectionReason: null,
                    createdAt: new Date('2026-02-05T10:00:00.000Z'),
                },
            ],
            escrowHolds: [
                {
                    id: hold1Id,
                    videoId: video1Id,
                    claimId: claim1Id,
                    heldAmountCents: 2000n,
                    currency: 'USD',
                    status: 'RELEASED_TO_CREATOR',
                    createdAt: new Date('2026-02-10T10:00:00.000Z'),
                    resolvedAt: new Date('2026-02-12T10:00:00.000Z'),
                },
                {
                    id: makeUuid(402),
                    videoId: video2Id,
                    claimId: makeUuid(302),
                    heldAmountCents: 7500n,
                    currency: 'RWF',
                    status: 'HELD',
                    createdAt: new Date('2026-02-11T10:00:00.000Z'),
                    resolvedAt: null,
                },
            ],
            escrowHoldEvents: [
                {
                    id: makeUuid(901),
                    escrowHoldId: hold1Id,
                    eventType: 'HOLD_CREATED',
                    previousStatus: null,
                    newStatus: 'HELD',
                    amountDeltaCents: 2000n,
                    heldAfterCents: 2000n,
                    currency: 'USD',
                    actorId: makeUuid(9999), // sensitive staff actor ID must NEVER leak to creator API
                    actorRole: 'SUPER_ADMIN',
                    referenceId: `claim:${claim1Id}`,
                    reason: 'Automated dispute hold pending copyright claim investigation.',
                    metadata: null,
                    createdAt: new Date('2026-02-10T10:00:00.000Z'),
                },
                {
                    id: makeUuid(902),
                    escrowHoldId: hold1Id,
                    eventType: 'HOLD_RESOLVED_RELEASE',
                    previousStatus: 'HELD',
                    newStatus: 'RELEASED_TO_CREATOR',
                    amountDeltaCents: -2000n,
                    heldAfterCents: 0n,
                    currency: 'USD',
                    actorId: makeUuid(9999),
                    actorRole: 'SUPER_ADMIN',
                    referenceId: `escrow:release:${claim1Id}`,
                    reason: 'Claim dismissed; funds released to creator wallet.',
                    metadata: null,
                    createdAt: new Date('2026-02-12T10:00:00.000Z'),
                },
            ],
            copyrightClaims: new Map([
                [claim1Id, { id: claim1Id, videoId: video1Id, status: 'REJECTED', createdAt: new Date('2026-02-09T00:00:00.000Z'), reviewedAt: new Date('2026-02-12T00:00:00.000Z'), resolvedAt: new Date('2026-02-12T00:00:00.000Z') }],
            ]),
            paymentTransactions: [
                {
                    transactionId: payout1Id,
                    kind: 'PAYOUT',
                    provider: 'MTN_MOMO',
                    channelId: ch1Id,
                    amountCents: 4000n,
                    currency: 'USD',
                    msisdnHash: 'SECRET_HASH_MUST_NOT_LEAK',
                    maskedPhone: '25078***123',
                    providerReference: 'MOMO-USD-REF-1',
                    providerTransactionId: 'MOMO-TX-1',
                    status: 'PAID',
                    reconciliationRequired: false,
                    failureReason: null,
                    parentTransactionId: null,
                    createdAt: new Date('2026-02-20T10:00:00.000Z'),
                    updatedAt: new Date('2026-02-21T10:00:00.000Z'),
                    finalizedAt: new Date('2026-02-21T10:00:00.000Z'),
                },
            ],
            wtppApplications: new Map([
                [ch1Id, { status: 'APPROVED', reviewedAt: new Date('2026-01-01T00:00:00.000Z') }],
                [ch2Id, { status: 'PENDING', reviewedAt: null }],
            ]),
        };
    }
    async function startWalletTestServer(prismaClient, routerOptions = {}) {
        const app = (0, express_1.default)();
        app.use(express_1.default.json());
        const authMiddleware = (req, res, next) => {
            const userId = req.headers['x-user-id'];
            if (!userId || typeof userId !== 'string') {
                res.status(401).json({ error: 'Unauthorized' });
                return;
            }
            req.user = { id: userId, role: req.headers['x-role'] || 'CREATOR' };
            next();
        };
        app.use('/api/v1/wallet', (0, wallet_route_1.createWalletRouter)({
            prismaClient,
            authenticateMiddleware: authMiddleware,
            ...routerOptions,
        }));
        const srv = (0, node_http_1.createServer)(app);
        activeServers.push(srv);
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
        return `http://127.0.0.1:${srv.address().port}`;
    }
    (0, node_test_1.test)('1. Enforces strict 401 unauthenticated rejection and cross-creator ownership isolation across all Phase 6D routes', async () => {
        const state = buildRichCreatorState(false);
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma);
        const user1Id = makeUuid(1);
        const user2Id = makeUuid(2);
        const ch2Id = makeUuid(102);
        const txOtherCreatorId = makeUuid(2001);
        const tx1Id = makeUuid(1001);
        const hold1Id = makeUuid(401);
        const holdOtherId = makeUuid(402);
        // 401 when unauthenticated
        for (const ep of [
            '/overview',
            '/transactions',
            `/transactions/${tx1Id}`,
            '/statements',
            '/statements/export',
            '/earnings-breakdown',
            '/escrows',
            `/escrows/${hold1Id}`,
            '/withdrawal-readiness',
        ]) {
            strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet${ep}`)).status, 401, `${ep} must require authentication`);
        }
        // Creator 1 CANNOT access Creator 2 channelId, transactionId, or escrowHoldId (returns 404)
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/overview?channelId=${ch2Id}`, { headers: { 'x-user-id': user1Id } })).status, 404);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/transactions/${txOtherCreatorId}`, { headers: { 'x-user-id': user1Id } })).status, 404);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/escrows/${holdOtherId}`, { headers: { 'x-user-id': user1Id } })).status, 404);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/statements/export?channelId=${ch2Id}`, { headers: { 'x-user-id': user1Id } })).status, 404);
        // Creator 2 CANNOT access Creator 1 transaction or escrow hold
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/transactions/${tx1Id}`, { headers: { 'x-user-id': user2Id } })).status, 404);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/escrows/${hold1Id}`, { headers: { 'x-user-id': user2Id } })).status, 404);
        // Creator has ZERO endpoints to mutate/resolve escrow holds
        const forbiddenEscrowWrite = await fetch(`${baseUrl}/api/v1/wallet/escrows/${hold1Id}/resolve`, {
            method: 'POST',
            headers: { 'x-user-id': user1Id, 'content-type': 'application/json' },
            body: JSON.stringify({ decision: 'RELEASE_TO_CREATOR' }),
        });
        strict_1.default.equal(forbiddenEscrowWrite.status, 404);
    });
    (0, node_test_1.test)('2. Computes exact BigInt opening/movement/closing statements per currency and prevents cross-currency aggregation', async () => {
        const state = buildRichCreatorState(false);
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma);
        const user1Id = makeUuid(1);
        // Overview separates USD and RWF balances without ever combining them
        const overviewRes = await fetch(`${baseUrl}/api/v1/wallet/overview`, { headers: { 'x-user-id': user1Id } });
        strict_1.default.equal(overviewRes.status, 200);
        const overview = await overviewRes.json();
        strict_1.default.equal(overview.designatedWalletCurrency, 'USD');
        strict_1.default.equal(overview.noCrossCurrencyAggregation, undefined);
        strict_1.default.equal(overview.currencyPolicyNotice, undefined);
        strict_1.default.equal(overview.balancesByCurrency.USD.availableBalanceCents, '10500');
        strict_1.default.equal(overview.balancesByCurrency.USD.withdrawnTotalCents, '4000');
        strict_1.default.equal(overview.balancesByCurrency.USD.heldEscrowCents, '0'); // held $20 then released $20
        strict_1.default.equal(overview.balancesByCurrency.USD.totalEarnedCents, '14500'); // 10000 + 5000 - 500 clawback
        strict_1.default.equal(overview.balancesByCurrency.RWF.availableBalanceCents, '5000');
        strict_1.default.equal(overview.balancesByCurrency.RWF.currencyMetadata.decimals, 0);
        // Monthly USD statement for 2026-02 carries $100.00 opening balance from 2026-01
        const febStmtRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD&month=2026-02`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(febStmtRes.status, 200);
        const febStmt = await febStmtRes.json();
        strict_1.default.equal(febStmt.reconciled, true);
        strict_1.default.equal(febStmt.openingBalanceDeterminable, true);
        strict_1.default.equal(febStmt.closingBalanceDeterminable, true);
        strict_1.default.equal(febStmt.summary.openingBalanceCents, '10000');
        strict_1.default.equal(febStmt.summary.creditsCents, '5000');
        strict_1.default.equal(febStmt.summary.escrowHeldCents, '2000');
        strict_1.default.equal(febStmt.summary.escrowReleasedCents, '2000');
        strict_1.default.equal(febStmt.summary.reversalsAndClawbacksCents, '-500');
        strict_1.default.equal(febStmt.summary.payoutDebitsCents, '4000');
        strict_1.default.equal(febStmt.summary.closingBalanceCents, '10500');
        strict_1.default.equal(febStmt.summary.periodTransactionCount, 6);
        // Pagination + filter preserves accurate period opening/closing totals
        const filteredRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD&month=2026-02&type=PAYOUT&page=1&limit=1`, { headers: { 'x-user-id': user1Id } });
        strict_1.default.equal(filteredRes.status, 200);
        const filtered = await filteredRes.json();
        strict_1.default.equal(filtered.pagination.total, 2);
        strict_1.default.equal(filtered.pagination.totalPages, 2);
        strict_1.default.equal(filtered.items.length, 1);
        strict_1.default.equal(filtered.summary.openingBalanceCents, '10000');
        strict_1.default.equal(filtered.summary.closingBalanceCents, '10500');
        // Custom date range & invalid calendar date rejection
        const rangeRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD&from=2026-02-01&to=2026-02-15`, { headers: { 'x-user-id': user1Id } });
        strict_1.default.equal(rangeRes.status, 200);
        const rangeStmt = await rangeRes.json();
        strict_1.default.equal(rangeStmt.summary.openingBalanceCents, '10000');
        strict_1.default.equal(rangeStmt.summary.closingBalanceCents, '14500');
        const badDateRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=USD&from=2026-02-30&to=2026-03-01`, { headers: { 'x-user-id': user1Id } });
        strict_1.default.equal(badDateRes.status, 400);
    });
    (0, node_test_1.test)('3. Exposes transaction details, earnings explanations, escrow history, and omits ALL confidential/PII fields', async () => {
        const state = buildRichCreatorState(false);
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma);
        const user1Id = makeUuid(1);
        // Transaction detail for payout links init + settled + maskedPhone, omitting msisdnHash
        const txPayoutRes = await fetch(`${baseUrl}/api/v1/wallet/transactions/${makeUuid(1006)}`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(txPayoutRes.status, 200);
        const txPayoutText = await txPayoutRes.text();
        strict_1.default.doesNotMatch(txPayoutText, /SECRET_HASH_MUST_NOT_LEAK/);
        const txPayout = JSON.parse(txPayoutText);
        strict_1.default.equal(txPayout.transaction.balanceBeforeCents, '14500');
        strict_1.default.equal(txPayout.transaction.balanceAfterCents, '10500');
        strict_1.default.equal(txPayout.payoutDetail.maskedPhone, '25078***123');
        strict_1.default.equal(txPayout.relatedEntries.length, 1);
        // Transaction detail for REVENUE_CREDIT shows persisted attribution breakdown
        const txCreditRes = await fetch(`${baseUrl}/api/v1/wallet/transactions/${makeUuid(1002)}`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(txCreditRes.status, 200);
        const txCreditText = await txCreditRes.text();
        const txCredit = JSON.parse(txCreditText);
        strict_1.default.equal(txCredit.attributionExplanation.isShort, true);
        strict_1.default.equal(txCredit.attributionExplanation.appliedCreatorShareBps, 5000);
        strict_1.default.equal(txCredit.attributionExplanation.appliedShortsRateBps, 3000);
        strict_1.default.doesNotMatch(txCreditText, /reconciliationId|providerSettlementId|externalReportId|rep-feb-1/i);
        // Escrows endpoint strips internal staff actorId UUIDs while showing event history
        const escrowRes = await fetch(`${baseUrl}/api/v1/wallet/escrows`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(escrowRes.status, 200);
        const escrowText = await escrowRes.text();
        strict_1.default.doesNotMatch(escrowText, new RegExp(makeUuid(9999), 'i'));
        strict_1.default.doesNotMatch(escrowText, /Creator Two Confidential/);
        const escrows = JSON.parse(escrowText);
        strict_1.default.equal(escrows.canCreatorModifyOrResolve, false);
        strict_1.default.equal(escrows.items.length, 1);
        strict_1.default.equal(escrows.items[0].events.length, 2);
        // Earnings breakdown only includes verified amounts; rejected rows cannot appear as earnings.
        state.attributionLines.push({
            id: makeUuid(703),
            reconciliationId: makeUuid(599),
            providerSettlementId: makeUuid(802),
            provider: 'GOOGLE_ADSENSE',
            periodMonth: '2026-02',
            externalReportId: 'rejected-report-must-not-leak',
            videoId: makeUuid(201),
            channelId: makeUuid(101),
            isShort: false,
            reportedGrossRevenueCents: 999999n,
            providerFeeCents: 0n,
            invalidTrafficDeductionCents: 0n,
            verifiedNetRevenueCents: 999999n,
            currency: 'USD',
            appliedCreatorShareBps: 10000,
            appliedShortsRateBps: null,
            standardCreatorShareCents: 999999n,
            creatorAttributableCents: 999999n,
            platformAttributableCents: 0n,
            escrowWithheldCents: 0n,
            ledgerReferenceId: 'unverified:must-not-leak',
            status: 'REJECTED_INVALID_REPORT',
            rejectionReason: 'internal rejection detail',
            createdAt: new Date('2026-02-08T10:00:00.000Z'),
        });
        const usdBreakdownRes = await fetch(`${baseUrl}/api/v1/wallet/earnings-breakdown?currency=USD`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(usdBreakdownRes.status, 200);
        const usdBreakdownText = await usdBreakdownRes.text();
        strict_1.default.doesNotMatch(usdBreakdownText, /999999|REJECTED_|rejected-report-must-not-leak|internal rejection detail/i);
        const usdBreakdown = JSON.parse(usdBreakdownText);
        strict_1.default.equal(usdBreakdown.pagination.total, 2);
        strict_1.default.equal(usdBreakdown.summaryByCurrency.USD.creatorAttributableCents, '15000');
        strict_1.default.ok(usdBreakdown.items.every((line) => line.status === 'VERIFIED_CREDITED' || line.status === 'VERIFIED_ESCROW_HELD'));
        // Zero verified rows explain unavailability without inventing percentages
        const rwfBreakdownRes = await fetch(`${baseUrl}/api/v1/wallet/earnings-breakdown?currency=EUR`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(rwfBreakdownRes.status, 200);
        const rwfBreakdown = await rwfBreakdownRes.json();
        strict_1.default.equal(rwfBreakdown.policyStatus, undefined);
        strict_1.default.match(rwfBreakdown.availabilityNote, /No verified earnings/i);
        strict_1.default.doesNotMatch(JSON.stringify(rwfBreakdown), /schema|migration|provider.*snapshot|NO_VERIFIED_ATTRIBUTION_RECORDS/i);
    });
    (0, node_test_1.test)('4. Detects statement discrepancies, blocks authoritative export (409), and sanitizes raw transaction export', async () => {
        const state = buildRichCreatorState(false);
        // Inject missing history on RWF opening entry + formula injection attempt in referenceId
        const ch1Id = makeUuid(101);
        const user1Id = makeUuid(1);
        state.walletTransactions = state.walletTransactions.filter((t) => t.currency !== 'RWF');
        state.walletTransactions.push({
            id: makeUuid(3001),
            channelId: ch1Id,
            transactionType: 'ADJUSTMENT',
            amountCents: 2500n,
            balanceAfterCents: 12500n, // Expected 2500n from 0 -> 10000 RWF historical entries missing!
            referenceId: '=CMD|calc!A0',
            createdAt: new Date('2026-02-02T00:00:00.000Z'),
            status: 'AVAILABLE',
            currency: 'RWF',
        });
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma);
        const stmtRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=RWF`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(stmtRes.status, 200);
        const stmt = await stmtRes.json();
        strict_1.default.equal(stmt.reconciled, false);
        strict_1.default.equal(stmt.openingBalanceDeterminable, false);
        strict_1.default.ok(stmt.discrepancyCount > 0);
        strict_1.default.equal(stmt.discrepancies, undefined);
        strict_1.default.doesNotMatch(JSON.stringify(stmt), /schemaCapabilities|migrationStatus|MISSING_HISTORICAL_RECORDS|reconciliationRevision/i);
        // Authoritative statement CSV export is blocked (409 STATEMENT_UNRECONCILED) so creators never mistake broken balances for a reconciled statement
        const blockedCsvRes = await fetch(`${baseUrl}/api/v1/wallet/statements/export?currency=RWF`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(blockedCsvRes.status, 409);
        const blockedBody = await blockedCsvRes.json();
        strict_1.default.match(blockedBody.error, /being reviewed/i);
        strict_1.default.doesNotMatch(JSON.stringify(blockedBody), /MISSING_HISTORICAL_RECORDS|reconciliation|schema/i);
        // Transaction history export stays understandable without exposing internal reconciliation diagnostics.
        for (const rawPath of [
            '/api/v1/wallet/statements/export?currency=RWF&mode=transactions',
            '/api/v1/wallet/transactions/export?currency=RWF',
        ]) {
            const csvRes = await fetch(`${baseUrl}${rawPath}`, {
                headers: { 'x-user-id': user1Id },
            });
            strict_1.default.equal(csvRes.status, 200);
            strict_1.default.match(csvRes.headers.get('content-type') || '', /text\/csv/);
            strict_1.default.equal(csvRes.headers.get('x-statement-reconciled'), null);
            strict_1.default.equal(csvRes.headers.get('x-export-mode'), null);
            strict_1.default.equal(csvRes.headers.get('x-export-truncated'), 'false');
            strict_1.default.equal(csvRes.headers.get('x-export-total-rows'), '1');
            const csvText = await csvRes.text();
            strict_1.default.match(csvText, /Transaction history \(not a statement\)/);
            strict_1.default.match(csvText, /Review required/);
            strict_1.default.doesNotMatch(csvText, /MISSING_HISTORICAL_RECORDS|DISCREPANCY_DETECTED|UNRECONCILED_DO_NOT_RELY_ON_TOTAL/i);
            strict_1.default.match(csvText, /'=CMD\|calc!A0/);
        }
        strict_1.default.equal((0, finance_1.escapeCsvCell)('=1+1', true), "'=1+1");
        strict_1.default.equal((0, finance_1.escapeCsvCell)(' =CMD()', true), "' =CMD()");
        strict_1.default.equal((0, finance_1.escapeCsvCell)('\t+SUM(A1)', true), "'\t+SUM(A1)");
        strict_1.default.equal((0, finance_1.escapeCsvCell)('-500', false), '-500');
    });
    (0, node_test_1.test)('5. Enforces BigInt precision above Number.MAX_SAFE_INTEGER, explicit unavailable pending earnings, withdrawal readiness blockers, and legacy schema capability limitations', async () => {
        const state = buildRichCreatorState(true); // legacy unmigrated DB mode
        const ch1Id = makeUuid(101);
        const user1Id = makeUuid(1);
        const user2Id = makeUuid(2);
        // Keep test 5's unmigrated channel ledger coherent with no orphaned USD attribution/escrow/payment fixtures
        state.attributionLines = [];
        state.escrowHolds = [];
        state.paymentTransactions = [];
        // Test BigInt > MAX_SAFE_INTEGER arithmetic exactness
        state.walletTransactions = [
            {
                id: makeUuid(4001),
                channelId: ch1Id,
                transactionType: 'REVENUE_CREDIT',
                amountCents: 900719925474099312n,
                balanceAfterCents: 900719925474099312n,
                referenceId: 'adrev:BIGINT:1',
                createdAt: new Date('2026-02-01T00:00:00.000Z'),
                status: 'AVAILABLE',
                currency: 'RWF',
            },
            {
                id: makeUuid(4002),
                channelId: ch1Id,
                transactionType: 'ADJUSTMENT',
                amountCents: -12n,
                balanceAfterCents: 900719925474099300n,
                referenceId: 'reversal:BIGINT:1',
                createdAt: new Date('2026-02-02T00:00:00.000Z'),
                status: 'AVAILABLE',
                currency: 'RWF',
            },
        ];
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma);
        const ovRes = await fetch(`${baseUrl}/api/v1/wallet/overview`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(ovRes.status, 200);
        const ov = await ovRes.json();
        strict_1.default.equal(ov.balancesByCurrency.RWF.pendingEarningsCents, null);
        strict_1.default.equal(ov.balancesByCurrency.RWF.pendingEarningsSupported, false);
        strict_1.default.equal(ov.balancesByCurrency.RWF.balanceReviewNeeded, false);
        strict_1.default.equal(ov.migrationStatus, undefined);
        strict_1.default.equal(ov.schemaCapabilities, undefined);
        strict_1.default.equal(ov.schemaLimitations, undefined);
        strict_1.default.equal(ov.balancesByCurrency.RWF.ledgerPositionCents, undefined);
        strict_1.default.equal(ov.balancesByCurrency.RWF.integrityVerified, undefined);
        strict_1.default.equal(ov.balancesByCurrency.RWF.totalEarnedCents, '900719925474099300');
        const stmtRes = await fetch(`${baseUrl}/api/v1/wallet/statements?currency=RWF`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(stmtRes.status, 200);
        const stmt = await stmtRes.json();
        strict_1.default.equal(stmt.reconciled, true);
        strict_1.default.equal(stmt.summary.closingBalanceCents, '900719925474099300');
        strict_1.default.equal(stmt.schemaLimitations, undefined);
        strict_1.default.equal(stmt.schemaCapabilities, undefined);
        strict_1.default.equal(stmt.discrepancyCount, 0);
        // Withdrawal readiness defaults honestly to UNAVAILABLE_PROVIDER_AND_POLICY_NOT_CONFIGURED
        const readinessRes = await fetch(`${baseUrl}/api/v1/wallet/withdrawal-readiness?currency=USD`, {
            headers: { 'x-user-id': user1Id },
        });
        strict_1.default.equal(readinessRes.status, 200);
        const readiness = await readinessRes.json();
        strict_1.default.match(readiness.readiness.availabilityMessage, /Withdrawals are not available yet/);
        strict_1.default.match(readiness.readiness.availabilityMessage, /supported payment services are enabled/);
        strict_1.default.equal(readiness.readiness.status, undefined);
        strict_1.default.equal(readiness.readiness.canRequestWithdrawal, false);
        strict_1.default.equal(readiness.readiness.payoutMethodAvailable, false);
        strict_1.default.equal(readiness.readiness.paymentExecutionAvailable, undefined);
        strict_1.default.equal(readiness.readiness.founderApprovalRequired, undefined);
        strict_1.default.equal(readiness.policies.minimumThresholdConfigured, false);
        strict_1.default.equal(readiness.policies.automaticCurrencyConversionEnabled, undefined);
        strict_1.default.equal(readiness.policies.futureUsdToRwfConverterStatus, undefined);
        strict_1.default.equal(readiness.providers, undefined);
        strict_1.default.equal(readiness.readinessByCurrency, undefined);
        strict_1.default.doesNotMatch(JSON.stringify({ ov, stmt, readiness }), /schemaLimitations|migrationStatus|Verified .* API transport|signature verification|settlement persistence/i);
        // Non-monetized user 2 receives UNAVAILABLE_CHANNEL_NOT_MONETIZED
        const unmonetizedRes = await fetch(`${baseUrl}/api/v1/wallet/withdrawal-readiness`, {
            headers: { 'x-user-id': user2Id },
        });
        strict_1.default.equal(unmonetizedRes.status, 200);
        const unmonetized = await unmonetizedRes.json();
        strict_1.default.match(unmonetized.readiness.availabilityMessage, /must be approved for the WatchTube Partner Program/);
        // When configured mock rail + policies exist, RWF is ready whereas USD remains unsupported without FX/USD rail
        const service = new finance_1.CreatorFinancialStatementService(mockPrisma);
        const configuredRwf = await service.getWithdrawalReadiness({ userId: user1Id, currency: 'RWF' }, {
            attributionPolicyConfigured: true,
            minimumPayoutThresholdCents: 1000n,
            getProvidersStatus: () => [
                {
                    provider: 'MTN_MOMO',
                    displayName: 'MTN Mobile Money',
                    configured: true,
                    mode: 'MOCK_SANDBOX',
                    readinessStatus: 'MOCK_SANDBOX',
                    blockers: [],
                    capabilities: {
                        collections: true,
                        disbursements: true,
                        statusLookup: true,
                        webhooks: true,
                        refunds: false,
                        reversals: false,
                    },
                },
            ],
        });
        strict_1.default.equal(configuredRwf?.readiness.status, 'READY_FOR_WITHDRAWAL_REQUEST');
        strict_1.default.equal(configuredRwf?.readinessByCurrency.USD.status, 'UNAVAILABLE_UNSUPPORTED_PAYOUT_CURRENCY');
    });
    (0, node_test_1.test)('6. Enforces exact available vs restricted escrow vs pending payout pool accounting across holds and forfeitures', async () => {
        const state = buildRichCreatorState(false);
        const ch1Id = makeUuid(101);
        const user1Id = makeUuid(1);
        const claimForfeitId = makeUuid(350);
        const claimActiveId = makeUuid(351);
        const payoutPendingId = makeUuid(650);
        // Clear default USD entries and construct exact Jan -> Feb -> Mar timeline with active hold, forfeit, and pending payout
        state.attributionLines = [];
        state.escrowHolds = [];
        state.paymentTransactions = [
            {
                transactionId: payoutPendingId,
                kind: 'PAYOUT',
                provider: 'MTN_MOMO',
                channelId: ch1Id,
                amountCents: 2500n,
                currency: 'USD',
                maskedPhone: '25078***123',
                providerReference: 'PENDING-REF-1',
                providerTransactionId: null,
                status: 'PENDING',
                reconciliationRequired: true,
                failureReason: null,
                parentTransactionId: null,
                createdAt: new Date('2026-03-10T10:00:00.000Z'),
                updatedAt: new Date('2026-03-10T10:00:00.000Z'),
                finalizedAt: null,
            },
        ];
        state.walletTransactions = [
            // Jan: +$100.00 credit, -$40.00 hold -> $60.00 available, $40.00 restricted
            {
                id: makeUuid(5001),
                channelId: ch1Id,
                transactionType: 'REVENUE_CREDIT',
                amountCents: 10000n,
                balanceAfterCents: 10000n,
                referenceId: 'adrev:P6D1:1',
                createdAt: new Date('2026-01-15T00:00:00.000Z'),
                status: 'AVAILABLE',
                currency: 'USD',
            },
            {
                id: makeUuid(5002),
                channelId: ch1Id,
                transactionType: 'HOLD',
                amountCents: -4000n,
                balanceAfterCents: 6000n,
                referenceId: `escrow:hold:${claimForfeitId}`,
                createdAt: new Date('2026-01-20T00:00:00.000Z'),
                status: 'PENDING',
                currency: 'USD',
            },
            // Feb: forfeit claim ($0 available change, restricted pool drops $40 -> $0) + new hold $15 ($45 available, $15 restricted)
            {
                id: makeUuid(5003),
                channelId: ch1Id,
                transactionType: 'ADJUSTMENT',
                amountCents: 0n,
                balanceAfterCents: 6000n,
                referenceId: `escrow:forfeit:${claimForfeitId}`,
                createdAt: new Date('2026-02-05T00:00:00.000Z'),
                status: 'AVAILABLE',
                currency: 'USD',
            },
            {
                id: makeUuid(5004),
                channelId: ch1Id,
                transactionType: 'HOLD',
                amountCents: -1500n,
                balanceAfterCents: 4500n,
                referenceId: `escrow:hold:${claimActiveId}`,
                createdAt: new Date('2026-02-12T00:00:00.000Z'),
                status: 'PENDING',
                currency: 'USD',
            },
            // Mar: pending payout reserve -$25 ($20 available, $15 restricted escrow, $25 pending payout reserve = $60 total ledger position)
            {
                id: makeUuid(5005),
                channelId: ch1Id,
                transactionType: 'PAYOUT',
                amountCents: -2500n,
                balanceAfterCents: 2000n,
                referenceId: `payout:init:${payoutPendingId}`,
                createdAt: new Date('2026-03-10T10:00:00.000Z'),
                status: 'PENDING',
                currency: 'USD',
            },
        ];
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const service = new finance_1.CreatorFinancialStatementService(mockPrisma);
        // Overview shows distinct available ($20), restricted escrow ($15), pending payout reserve ($25), total ledger position ($60)
        // AND confirms a pending payout with reconciliationRequired=true does NOT corrupt integrity
        const ov = await service.getOverview({ userId: user1Id });
        strict_1.default.ok(ov);
        strict_1.default.equal(ov.balancesByCurrency.USD.availableBalanceCents, '2000');
        strict_1.default.equal(ov.balancesByCurrency.USD.restrictedEscrowCents, '1500');
        strict_1.default.equal(ov.balancesByCurrency.USD.pendingPayoutReservedCents, '2500');
        strict_1.default.equal(ov.balancesByCurrency.USD.ledgerPositionCents, '6000');
        strict_1.default.equal(ov.balancesByCurrency.USD.pendingEarningsCents, null);
        strict_1.default.equal(ov.balancesByCurrency.USD.pendingEarningsStatus, 'UNAVAILABLE');
        strict_1.default.equal(ov.balancesByCurrency.USD.integrityVerified, true);
        // Feb statement: opens at $60 available / $40 restricted, closes at $45 available / $15 restricted ($40 forfeited, $15 held)
        const feb = await service.getStatement({ userId: user1Id, currency: 'USD', month: '2026-02' });
        strict_1.default.ok(feb);
        strict_1.default.equal(feb.reconciled, true);
        strict_1.default.equal(feb.summary.openingAvailableBalanceCents, '6000');
        strict_1.default.equal(feb.summary.openingRestrictedEscrowCents, '4000');
        strict_1.default.equal(feb.summary.escrowForfeitedCents, '4000');
        strict_1.default.equal(feb.summary.escrowHeldCents, '1500');
        strict_1.default.equal(feb.summary.closingAvailableBalanceCents, '4500');
        strict_1.default.equal(feb.summary.closingRestrictedEscrowCents, '1500');
        strict_1.default.equal(feb.summary.escrowPoolBalanced, true);
        strict_1.default.equal(feb.summary.availableBalanceBalanced, true);
        // Mar statement: closes at $20 available, $15 restricted, $25 pending payout reserved = $60 total position
        const mar = await service.getStatement({ userId: user1Id, currency: 'USD', month: '2026-03' });
        strict_1.default.ok(mar);
        strict_1.default.equal(mar.reconciled, true);
        strict_1.default.equal(mar.summary.closingBalanceCents, '2000');
        strict_1.default.equal(mar.summary.closingRestrictedEscrowCents, '1500');
        strict_1.default.equal(mar.summary.closingPendingPayoutReservedCents, '2500');
        strict_1.default.equal(mar.summary.closingTotalLedgerPositionCents, '6000');
    });
    (0, node_test_1.test)('7. Detects escrow sync mismatches, cross-currency attribution collisions, orphan payout settlements, and superseded reconciliation revisions', async () => {
        const state = buildRichCreatorState(false);
        const ch1Id = makeUuid(101);
        const user1Id = makeUuid(1);
        const badClaimId = makeUuid(399);
        const badPayoutId = makeUuid(699);
        const recon1Id = makeUuid(501);
        const recon2Id = makeUuid(502);
        // 1) Orphan escrow release without hold + orphan payout settled without init
        state.walletTransactions.push({
            id: makeUuid(7001),
            channelId: ch1Id,
            transactionType: 'ADJUSTMENT',
            amountCents: 1000n,
            balanceAfterCents: 11500n,
            referenceId: `escrow:release:${badClaimId}`,
            createdAt: new Date('2026-02-23T00:00:00.000Z'),
            status: 'AVAILABLE',
            currency: 'USD',
        });
        state.walletTransactions.push({
            id: makeUuid(7002),
            channelId: ch1Id,
            transactionType: 'PAYOUT',
            amountCents: 0n,
            balanceAfterCents: 11500n,
            referenceId: `payout:settled:${badPayoutId}`,
            createdAt: new Date('2026-02-24T00:00:00.000Z'),
            status: 'PAID',
            currency: 'USD',
        });
        // 2) Cross-currency attribution mismatch: RWF attribution row pointing at USD credit reference
        state.attributionLines.push({
            id: makeUuid(703),
            reconciliationId: recon1Id,
            providerSettlementId: makeUuid(801),
            provider: 'GOOGLE_ADSENSE',
            periodMonth: '2026-02',
            externalReportId: 'rep-cross-curr',
            videoId: makeUuid(201),
            channelId: ch1Id,
            isShort: false,
            reportedGrossRevenueCents: 5000n,
            providerFeeCents: 0n,
            invalidTrafficDeductionCents: 0n,
            verifiedNetRevenueCents: 5000n,
            currency: 'RWF',
            originalCurrency: 'RWF',
            originalGrossRevenue: 5000n,
            originalNetRevenue: 5000n,
            appliedCreatorShareBps: 5000,
            appliedShortsRateBps: null,
            standardCreatorShareCents: 2500n,
            creatorAttributableCents: 2500n,
            platformAttributableCents: 2500n,
            escrowWithheldCents: 0n,
            ledgerReferenceId: 'adrev:GOOGLE_ADSENSE:2026-02:rep-feb-1',
            status: 'VERIFIED_CREDITED',
            rejectionReason: null,
            createdAt: new Date('2026-02-05T12:00:00.000Z'),
        });
        // 3) Superseding reconciliation revision
        state.reconciliations = [
            { id: recon1Id, monthYear: '2026-02', status: 'FINALIZED', revisionNumber: 1, supersedesReconciliationId: null },
            { id: recon2Id, monthYear: '2026-02', status: 'FINALIZED', revisionNumber: 2, supersedesReconciliationId: recon1Id },
        ];
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const service = new finance_1.CreatorFinancialStatementService(mockPrisma);
        const stmt = await service.getStatement({ userId: user1Id, currency: 'USD', month: '2026-02' });
        strict_1.default.ok(stmt);
        strict_1.default.equal(stmt.reconciled, false);
        strict_1.default.equal(stmt.hasWarnings, true);
        strict_1.default.ok(stmt.discrepancies.some((d) => d.code === 'ESCROW_HOLD_SYNC_MISMATCH'));
        strict_1.default.ok(stmt.discrepancies.some((d) => d.code === 'PAYMENT_LEDGER_SYNC_MISMATCH'));
        strict_1.default.ok(stmt.discrepancies.some((d) => d.code === 'ATTRIBUTION_LEDGER_MISMATCH'));
        strict_1.default.ok(stmt.discrepancies.some((d) => d.code === 'RECONCILIATION_REVISION_WARNING'));
        // Withdrawal readiness MUST block because statement has critical discrepancies!
        const readiness = await service.getWithdrawalReadiness({ userId: user1Id, currency: 'USD' });
        strict_1.default.ok(readiness);
        strict_1.default.equal(readiness.readiness.status, 'BLOCKED_LEDGER_DISCREPANCY');
        strict_1.default.equal(readiness.readiness.canRequestWithdrawal, false);
        strict_1.default.equal(readiness.readiness.statementReconciled, false);
        strict_1.default.ok((readiness.readiness.statementDiscrepancyCount ?? 0) >= 3);
    });
    (0, node_test_1.test)('8. Enforces EscrowLifecycleService creator ownership, partial resolution block, duplicate resolution block, and unscanned detail lookup (>200 holds)', async () => {
        const chAId = makeUuid(101);
        const chBId = makeUuid(102);
        const claimAId = makeUuid(311);
        const holdAId = makeUuid(411);
        const videoAId = makeUuid(211);
        const ledgerRepo = new finance_1.InMemoryWalletLedgerRepository();
        const ledger = new finance_1.WalletLedgerService(ledgerRepo);
        await ledger.creditRevenue({ channelId: chAId, amountCents: 10000n, referenceId: 'adrev:test8:1', currency: 'USD' });
        await ledger.placeEscrowHold({ channelId: chAId, claimId: claimAId, amountCents: 3000n, currency: 'USD' });
        const holdsStore = [
            {
                id: holdAId,
                videoId: videoAId,
                claimId: claimAId,
                heldAmountCents: 3000n,
                currency: 'USD',
                status: 'HELD',
                createdAt: new Date('2026-02-01T00:00:00.000Z'),
                resolvedAt: null,
                video: { channelId: chAId, title: 'Owned Video' },
            },
        ];
        const holdEventsStore = [];
        const escrowPrisma = {
            _mockCapabilities: {
                hasWalletCurrency: true,
                hasEscrowCurrency: true,
                hasEscrowHoldEventTable: true,
            },
            walletTransaction: {
                async findUnique({ where }) {
                    return (await ledgerRepo.withChannelLock(chAId, async (ctx) => ctx.findByReferenceId(where.referenceId))) ?? null;
                },
            },
            escrowHold: {
                async findUnique({ where }) {
                    return holdsStore.find((h) => h.claimId === where.claimId || h.id === where.id) ?? null;
                },
                async updateMany({ where, data }) {
                    const hit = holdsStore.find((h) => h.id === where.id && (!where.status || h.status === where.status));
                    if (!hit)
                        return { count: 0 };
                    Object.assign(hit, data);
                    return { count: 1 };
                },
            },
            escrowHoldEvent: {
                async create({ data }) {
                    const ev = { id: makeUuid(8000 + holdEventsStore.length), createdAt: new Date(), ...data };
                    holdEventsStore.push(ev);
                    return ev;
                },
            },
            async $transaction(fn) {
                return fn(escrowPrisma);
            },
        };
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(escrowPrisma);
        const escrowService = new finance_1.EscrowLifecycleService(escrowPrisma, ledger);
        // Wrong creator channelId MUST reject (403 ESCROW_CHANNEL_MISMATCH) before crediting wrong wallet!
        await strict_1.default.rejects(() => escrowService.resolveHold({
            claimId: claimAId,
            decision: 'RELEASED_TO_CREATOR',
            channelId: chBId,
            actor: { actorId: makeUuid(9), actorRole: 'SUPER_ADMIN' },
            reason: 'Should fail cross-channel check',
        }), (err) => err instanceof finance_1.EscrowLifecycleError && err.code === 'ESCROW_CHANNEL_MISMATCH' && err.statusCode === 403);
        // Partial resolution MUST be rejected cleanly (400 ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED)
        await strict_1.default.rejects(() => escrowService.resolveHold({
            claimId: claimAId,
            decision: 'RELEASED_TO_CREATOR',
            channelId: chAId,
            amountCents: 1500n,
            actor: { actorId: makeUuid(9), actorRole: 'SUPER_ADMIN' },
            reason: 'Partial attempt',
        }), (err) => err instanceof finance_1.EscrowLifecycleError && err.code === 'ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED');
        // Valid full forfeit resolves cleanly and records 0n forfeit entry in ledger
        const forfeited = await escrowService.resolveHold({
            claimId: claimAId,
            decision: 'TRANSFERRED_TO_CLAIMANT',
            channelId: chAId,
            expectedCurrency: 'USD',
            actor: { actorId: makeUuid(9), actorRole: 'SUPER_ADMIN' },
            reason: 'Claim upheld; escrowed balance transferred to claimant',
        });
        strict_1.default.equal(forfeited.status, 'TRANSFERRED_TO_CLAIMANT');
        // Duplicate resolution MUST fail with 409 ESCROW_ALREADY_RESOLVED
        await strict_1.default.rejects(() => escrowService.resolveHold({
            claimId: claimAId,
            decision: 'RELEASED_TO_CREATOR',
            channelId: chAId,
            actor: { actorId: makeUuid(9), actorRole: 'SUPER_ADMIN' },
            reason: 'Double resolution attempt',
        }), (err) => err instanceof finance_1.EscrowLifecycleError && err.code === 'ESCROW_ALREADY_RESOLVED' && err.statusCode === 409);
        // getEscrowDetail finds hold #205 even when total holds exceed 200 (no silent page-1 200 limit!)
        const state = buildRichCreatorState(false);
        const hold205Id = makeUuid(9205);
        const claim205Id = makeUuid(9305);
        for (let i = 0; i < 205; i += 1) {
            state.escrowHolds.push({
                id: i === 204 ? hold205Id : makeUuid(8100 + i),
                videoId: makeUuid(201),
                claimId: i === 204 ? claim205Id : makeUuid(8500 + i),
                heldAmountCents: 100n,
                currency: 'USD',
                status: 'HELD',
                createdAt: new Date(Date.UTC(2025, 0, 1, 0, i)),
                resolvedAt: null,
            });
        }
        const bigPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(bigPrisma);
        const bigService = new finance_1.CreatorFinancialStatementService(bigPrisma);
        const hold205 = await bigService.getEscrowDetail({ userId: makeUuid(1), escrowHoldId: hold205Id });
        strict_1.default.ok(hold205, 'Must locate hold beyond row 200 without silent truncation');
        strict_1.default.equal(hold205.escrow.claimId, claim205Id);
    });
    (0, node_test_1.test)('9. Inspects all payment transactions beyond 100 rows for reconciliation and fails safely (503) when database throws', async () => {
        const state = buildRichCreatorState(false);
        const ch1Id = makeUuid(101);
        const user1Id = makeUuid(1);
        // Add 105 dummy settled payouts at the top so the broken payout #106 would be missed if a take: 100 limit were still present!
        for (let i = 0; i < 105; i += 1) {
            const pid = makeUuid(9400 + i);
            state.paymentTransactions.unshift({
                transactionId: pid,
                kind: 'PAYOUT',
                provider: 'MTN_MOMO',
                channelId: ch1Id,
                amountCents: 100n,
                currency: 'USD',
                maskedPhone: '25078***123',
                providerReference: `OK-${i}`,
                providerTransactionId: null,
                status: 'PAID',
                reconciliationRequired: false,
                failureReason: null,
                parentTransactionId: null,
                createdAt: new Date('2026-02-20T00:00:00.000Z'),
                updatedAt: new Date('2026-02-20T00:00:00.000Z'),
                finalizedAt: new Date('2026-02-20T00:00:00.000Z'),
            });
            // Exclude payout #104 (oldest in index >= 101) from settled marker to verify untruncated reconciliation check catches it!
            state.walletTransactions.push({
                id: makeUuid(9600 + i * 2),
                channelId: ch1Id,
                transactionType: 'REVENUE_CREDIT',
                amountCents: 100n,
                balanceAfterCents: 10500n + 100n,
                referenceId: `adrev:fill:${i}`,
                createdAt: new Date(Date.UTC(2026, 1, 22, 0, i * 2)),
                status: 'AVAILABLE',
                currency: 'USD',
            }, {
                id: makeUuid(9601 + i * 2),
                channelId: ch1Id,
                transactionType: 'PAYOUT',
                amountCents: -100n,
                balanceAfterCents: 10500n,
                referenceId: `payout:init:${pid}`,
                createdAt: new Date(Date.UTC(2026, 1, 22, 0, i * 2 + 1)),
                status: 'PENDING',
                currency: 'USD',
            });
            if (i !== 104) {
                state.walletTransactions.push({
                    id: makeUuid(9900 + i),
                    channelId: ch1Id,
                    transactionType: 'PAYOUT',
                    amountCents: 0n,
                    balanceAfterCents: 10500n,
                    referenceId: `payout:settled:${pid}`,
                    createdAt: new Date(Date.UTC(2026, 1, 22, 1, i)),
                    status: 'PAID',
                    currency: 'USD',
                });
            }
        }
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const service = new finance_1.CreatorFinancialStatementService(mockPrisma);
        const stmt = await service.getStatement({ userId: user1Id, currency: 'USD' });
        strict_1.default.ok(stmt);
        strict_1.default.equal(stmt.reconciled, false, 'Untruncated check must catch payout #106 missing payout:settled marker');
        strict_1.default.ok(stmt.discrepancies.some((d) => d.code === 'PAYMENT_LEDGER_SYNC_MISMATCH' && d.referenceId?.includes(makeUuid(9504))));
        // Database error in escrow query MUST fail safely with HTTP 503 rather than silently returning 0 escrows!
        const failingPrisma = createMockFinancePrisma(buildRichCreatorState(false));
        failingPrisma.escrowHold.findMany = async () => {
            const err = new Error('P1001: Can\'t reach database server');
            err.code = 'P1001';
            throw err;
        };
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(failingPrisma);
        const failUrl = await startWalletTestServer(failingPrisma);
        for (const ep of ['/overview', '/statements?currency=USD', '/escrows', '/withdrawal-readiness?currency=USD']) {
            const res = await fetch(`${failUrl}/api/v1/wallet${ep}`, { headers: { 'x-user-id': user1Id } });
            strict_1.default.equal(res.status, 503, `${ep} must fail safely with 503 instead of swallowing DB errors`);
        }
    });
    (0, node_test_1.test)('10. Rejects invalid date/UUID/currency inputs and enforces rate limiting on financial endpoints', async () => {
        const state = buildRichCreatorState(false);
        const mockPrisma = createMockFinancePrisma(state);
        (0, schemaCapabilities_1.resetFinancialSchemaCapabilitiesCache)(mockPrisma);
        const baseUrl = await startWalletTestServer(mockPrisma, { rateLimitMaxPerMinute: 4, exportRateLimitMaxPerMinute: 2 });
        const user1Id = makeUuid(1);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/statements?from=2026-02-30&to=2026-03-01`, { headers: { 'x-user-id': user1Id } })).status, 400);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/statements?from=2026-03-10&to=2026-03-01`, { headers: { 'x-user-id': user1Id } })).status, 400);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/transactions/not-a-uuid`, { headers: { 'x-user-id': user1Id } })).status, 400);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/overview?currency=USD`, { headers: { 'x-user-id': user1Id } })).status, 400);
        strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/transactions/export`)).status, 401);
        // Rate limiting kicks in after max per minute
        for (let i = 0; i < 3; i += 1) {
            strict_1.default.equal((await fetch(`${baseUrl}/api/v1/wallet/overview`, { headers: { 'x-user-id': user1Id } })).status, 200);
        }
        const rateLimited = await fetch(`${baseUrl}/api/v1/wallet/overview`, { headers: { 'x-user-id': user1Id } });
        strict_1.default.equal(rateLimited.status, 429);
    });
});
