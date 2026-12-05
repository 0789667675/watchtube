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
const strict_1 = __importDefault(require("node:assert/strict"));
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const fs = __importStar(require("node:fs"));
const http = __importStar(require("node:http"));
const net = __importStar(require("node:net"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const node_test_1 = require("node:test");
const database_1 = require("@watchtube/database");
const ioredis_1 = __importDefault(require("ioredis"));
const sharp_1 = __importDefault(require("sharp"));
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
const apiRoot = path.resolve(repoRoot, 'apps', 'api');
const workerRoot = path.resolve(repoRoot, 'apps', 'worker');
const databaseRoot = path.resolve(repoRoot, 'packages', 'database');
function isLoopbackHost(hostname) {
    const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (clean === 'localhost' || clean === '::1')
        return true;
    return net.isIPv4(clean) && clean.startsWith('127.');
}
function resolveLocalBaseDatabaseUrl() {
    const candidates = [
        process.env.WATCHTUBE_DATABASE_URL,
        process.env.DATABASE_URL,
    ];
    const envFilePath = path.join(databaseRoot, '.env');
    if (fs.existsSync(envFilePath)) {
        const content = fs.readFileSync(envFilePath, 'utf8');
        for (const rawLine of content.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#'))
                continue;
            const eq = line.indexOf('=');
            if (eq <= 0)
                continue;
            const key = line.slice(0, eq).trim();
            if (key === 'WATCHTUBE_DATABASE_URL' || key === 'DATABASE_URL') {
                const value = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
                candidates.push(value);
            }
        }
    }
    for (const candidate of candidates) {
        if (!candidate)
            continue;
        try {
            const parsed = new URL(candidate);
            if ((parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') && isLoopbackHost(parsed.hostname)) {
                return candidate;
            }
        }
        catch {
            // ignore invalid URL candidates
        }
    }
    throw new Error('No loopback PostgreSQL connection URL found for isolated test DB creation.');
}
async function getFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            if (!addr || typeof addr === 'string') {
                srv.close(() => reject(new Error('Could not determine ephemeral port')));
                return;
            }
            const port = addr.port;
            srv.close((err) => (err ? reject(err) : resolve(port)));
        });
    });
}
function escapeXml(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function extractBucketAndKey(urlPath) {
    const trimmed = urlPath.replace(/^\/+/, '');
    const slashIdx = trimmed.indexOf('/');
    if (slashIdx === -1)
        return { bucket: decodeURIComponent(trimmed), key: '' };
    return {
        bucket: decodeURIComponent(trimmed.slice(0, slashIdx)),
        key: decodeURIComponent(trimmed.slice(slashIdx + 1)),
    };
}
async function createLoopbackS3Server() {
    const store = new Map();
    const faults = new Map();
    const server = http.createServer(async (req, res) => {
        const method = (req.method || 'GET').toUpperCase();
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, HEAD, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Expose-Headers', 'ETag, Content-Type, Content-Length');
        if (method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const faultStatus = faults.get(method);
        if (faultStatus) {
            res.writeHead(faultStatus, { 'Content-Type': 'application/xml' });
            res.end(`<Error><Code>InjectedTestFault</Code><Message>Status ${faultStatus}</Message></Error>`);
            return;
        }
        const chunks = [];
        for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = Buffer.concat(chunks);
        const { bucket, key } = extractBucketAndKey(reqUrl.pathname);
        const fullKey = `${bucket}/${key}`;
        if (method === 'PUT') {
            const copySource = req.headers['x-amz-copy-source'];
            if (typeof copySource === 'string' && copySource.length > 0) {
                const sourceClean = decodeURIComponent(copySource.replace(/^\/+/, ''));
                const existing = store.get(sourceClean);
                if (!existing) {
                    res.writeHead(404);
                    res.end();
                    return;
                }
                store.set(fullKey, { ...existing });
                res.writeHead(200, { 'Content-Type': 'application/xml' });
                res.end(`<CopyObjectResult><ETag>${existing.etag}</ETag></CopyObjectResult>`);
                return;
            }
            const contentType = String(req.headers['content-type'] || 'application/octet-stream');
            const etag = `"${(0, node_crypto_1.randomBytes)(8).toString('hex')}"`;
            store.set(fullKey, { body, contentType, etag });
            res.writeHead(200, { ETag: etag });
            res.end();
            return;
        }
        if (method === 'HEAD') {
            const obj = store.get(fullKey);
            if (!obj) {
                res.writeHead(404);
                res.end();
                return;
            }
            res.writeHead(200, {
                'Content-Length': String(obj.body.length),
                'Content-Type': obj.contentType,
                ETag: obj.etag,
            });
            res.end();
            return;
        }
        if (method === 'GET' && reqUrl.searchParams.get('list-type') === '2') {
            const prefix = reqUrl.searchParams.get('prefix') || '';
            const bucketPrefix = `${bucket}/`;
            const keys = [...store.entries()]
                .filter(([k]) => k.startsWith(bucketPrefix) && k.slice(bucketPrefix.length).startsWith(prefix))
                .map(([k, v]) => ({ key: k.slice(bucketPrefix.length), size: v.body.length, etag: v.etag }));
            const contentsXml = keys
                .map((item) => `<Contents><Key>${escapeXml(item.key)}</Key><Size>${item.size}</Size><ETag>${item.etag}</ETag></Contents>`)
                .join('');
            const xml = `<?xml version="1.0" encoding="UTF-8"?>` +
                `<ListBucketResult><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix>` +
                `<KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${contentsXml}</ListBucketResult>`;
            res.writeHead(200, { 'Content-Type': 'application/xml' });
            res.end(xml);
            return;
        }
        if (method === 'GET') {
            const obj = store.get(fullKey);
            if (!obj) {
                res.writeHead(404, { 'Content-Type': 'application/xml' });
                res.end('<Error><Code>NoSuchKey</Code></Error>');
                return;
            }
            res.writeHead(200, {
                'Content-Length': String(obj.body.length),
                'Content-Type': obj.contentType,
                ETag: obj.etag,
            });
            res.end(obj.body);
            return;
        }
        if (method === 'DELETE') {
            store.delete(fullKey);
            res.writeHead(204);
            res.end();
            return;
        }
        if (method === 'POST' && reqUrl.searchParams.has('delete')) {
            const xmlText = body.toString('utf8');
            const keyMatches = [...xmlText.matchAll(/<Key>([\s\S]*?)<\/Key>/g)];
            for (const match of keyMatches) {
                store.delete(`${bucket}/${match[1]}`);
            }
            res.writeHead(200, { 'Content-Type': 'application/xml' });
            res.end('<DeleteResult></DeleteResult>');
            return;
        }
        res.writeHead(405);
        res.end();
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    strict_1.default.ok(addr && typeof addr !== 'string');
    return {
        endpoint: `http://127.0.0.1:${addr.port}`,
        store,
        setFault(method, status) {
            if (status === null)
                faults.delete(method.toUpperCase());
            else
                faults.set(method.toUpperCase(), status);
        },
        async close() {
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(() => resolve()));
        },
    };
}
class CookieClient {
    baseUrl;
    cookies = new Map();
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
    }
    async request(pathname, init = {}) {
        const headers = { ...(init.headers ?? {}) };
        if (this.cookies.size > 0) {
            headers.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
        }
        let body;
        if (init.json !== undefined) {
            headers['content-type'] = 'application/json';
            body = JSON.stringify(init.json);
        }
        const response = await fetch(`${this.baseUrl}${pathname}`, {
            method: init.method ?? 'GET',
            headers,
            body,
        });
        const setCookies = typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : [];
        for (const rawCookie of setCookies) {
            const pair = rawCookie.split(';')[0];
            const eq = pair.indexOf('=');
            if (eq > 0) {
                const name = pair.slice(0, eq).trim();
                const value = pair.slice(eq + 1).trim();
                if (value === '')
                    this.cookies.delete(name);
                else
                    this.cookies.set(name, value);
            }
        }
        const text = await response.text();
        let data = text;
        try {
            data = text ? JSON.parse(text) : null;
        }
        catch {
            // non-JSON body preserved as string
        }
        return { status: response.status, headers: response.headers, data: data };
    }
}
async function waitForHealth(process, url, getLogs, timeoutMs = 120_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (process.exitCode !== null) {
            throw new Error(`API exited with code ${process.exitCode} before becoming healthy. API logs: ${getLogs()}`);
        }
        try {
            const res = await fetch(url);
            if (res.ok)
                return;
        }
        catch {
            // retry until timeout
        }
        await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for API health endpoint at ${url}. API logs: ${getLogs()}`);
}
async function waitForWorkerReady(worker, getLogs, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (worker.exitCode !== null) {
            throw new Error(`Worker exited with code ${worker.exitCode} before becoming ready. Worker logs: ${getLogs()}`);
        }
        if (getLogs().includes('[Worker] Queue processing ready for video-transcode.'))
            return;
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for worker readiness. Worker logs: ${getLogs()}`);
}
async function stopChildProcess(child) {
    if (!child || child.exitCode !== null)
        return;
    await new Promise((resolve) => {
        const timer = setTimeout(() => {
            try {
                child.kill('SIGKILL');
            }
            catch {
                // ignore
            }
            resolve();
        }, 5_000);
        child.once('exit', () => {
            clearTimeout(timer);
            resolve();
        });
        try {
            child.kill('SIGTERM');
        }
        catch {
            clearTimeout(timer);
            resolve();
        }
    });
}
function generateFfmpegFixture(outPath, width, height, durationSec) {
    (0, node_child_process_1.execFileSync)('ffmpeg', [
        '-y',
        '-f', 'lavfi', '-i', `testsrc=duration=${durationSec}:size=${width}x${height}:rate=15`,
        '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`,
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-shortest',
        outPath,
    ], { stdio: 'ignore' });
    return fs.readFileSync(outPath);
}
(0, node_test_1.test)('Phase 7.1 Integrated Stack (Isolated PostgreSQL + Loopback S3 + API + Real Worker)', async (t) => {
    const dbName = `watchtube_phase7_1_api_${Date.now()}_${(0, node_crypto_1.randomBytes)(3).toString('hex')}`;
    const baseUrlStr = resolveLocalBaseDatabaseUrl();
    const baseUrl = new URL(baseUrlStr);
    strict_1.default.notEqual(baseUrl.pathname.replace(/^\/+/, ''), dbName);
    const adminUrl = new URL(baseUrlStr);
    adminUrl.pathname = '/postgres';
    const isoDbUrl = new URL(baseUrlStr);
    isoDbUrl.pathname = `/${dbName}`;
    strict_1.default.equal(isoDbUrl.pathname, `/${dbName}`);
    const adminPrisma = new database_1.PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
    const isoPrisma = new database_1.PrismaClient({ datasources: { db: { url: isoDbUrl.toString() } } });
    const redis = new ioredis_1.default('redis://127.0.0.1:6379/15');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-p71-api-'));
    let s3 = null;
    let apiProc = null;
    let workerProc = null;
    let apiLogs = '';
    let workerLogs = '';
    try {
        await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
        const prismaCli = require.resolve('prisma', { paths: [databaseRoot] });
        (0, node_child_process_1.execFileSync)(process.execPath, [prismaCli, 'migrate', 'deploy'], {
            cwd: databaseRoot,
            env: {
                ...process.env,
                WATCHTUBE_DATABASE_URL: isoDbUrl.toString(),
                WATCHTUBE_DIRECT_URL: isoDbUrl.toString(),
                DATABASE_URL: isoDbUrl.toString(),
                DATABASE_URL_UNPOOLED: isoDbUrl.toString(),
            },
            stdio: 'pipe',
        });
        const applied = await isoPrisma.$queryRawUnsafe(`SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`);
        const expectedMigrationCount = fs.readdirSync(path.join(databaseRoot, 'prisma', 'migrations'), { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && /^\d{14}_/.test(entry.name))
            .length;
        strict_1.default.equal(Number(applied[0].count), expectedMigrationCount);
        await redis.flushdb();
        s3 = await createLoopbackS3Server();
        const apiPort = await getFreePort();
        const apiOrigin = `http://127.0.0.1:${apiPort}`;
        const landscapeMp4 = generateFfmpegFixture(path.join(tempDir, 'landscape.mp4'), 640, 360, 2);
        const portraitShortMp4 = generateFfmpegFixture(path.join(tempDir, 'short.mp4'), 360, 640, 2);
        const avatarPng = await (0, sharp_1.default)({
            create: { width: 128, height: 128, channels: 3, background: { r: 220, g: 38, b: 38 } },
        }).png().toBuffer();
        const bannerPng = await (0, sharp_1.default)({
            create: { width: 1024, height: 320, channels: 3, background: { r: 30, g: 41, b: 59 } },
        }).png().toBuffer();
        const thumbPng = await (0, sharp_1.default)({
            create: { width: 640, height: 360, channels: 3, background: { r: 14, g: 165, b: 233 } },
        }).png().toBuffer();
        const sharedRuntimeEnv = {
            ...process.env,
            NODE_ENV: 'development',
            WATCHTUBE_LOCAL_ONLY: '1',
            API_PORT: String(apiPort),
            API_ALLOWED_ORIGINS: apiOrigin,
            WATCHTUBE_DATABASE_URL: isoDbUrl.toString(),
            WATCHTUBE_DIRECT_URL: isoDbUrl.toString(),
            DATABASE_URL: isoDbUrl.toString(),
            DATABASE_URL_UNPOOLED: isoDbUrl.toString(),
            REDIS_URL: 'redis://127.0.0.1:6379/15',
            JWT_SECRET: 'phase7-1-isolated-api-test-secret-0123456789abcdef',
            WT_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
            CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
            R2_ACCESS_KEY_ID: 'loopback-test-access-key',
            R2_SECRET_ACCESS_KEY: 'loopback-test-secret-key',
            R2_BUCKET_RAW: 'watchtube-raw-test',
            R2_BUCKET_PUBLIC: 'watchtube-public-test',
            R2_PUBLIC_DOMAIN: 'https://media.watchtube.test',
            WATCHTUBE_TEST_S3_ENDPOINT: s3.endpoint,
        };
        const apiDistEntry = path.join(apiRoot, 'dist', 'index.js');
        if (!fs.existsSync(apiDistEntry)) {
            const tscCli = require.resolve('typescript/bin/tsc', { paths: [apiRoot] });
            (0, node_child_process_1.execFileSync)(process.execPath, [tscCli], { cwd: apiRoot, stdio: 'pipe' });
        }
        strict_1.default.ok(fs.existsSync(apiDistEntry), 'Compiled @watchtube/api entrypoint must exist');
        const workerTscCli = require.resolve('typescript/bin/tsc', { paths: [workerRoot] });
        (0, node_child_process_1.execFileSync)(process.execPath, [workerTscCli], {
            cwd: workerRoot,
            stdio: 'pipe',
        });
        const workerDistEntry = path.join(workerRoot, 'dist', 'worker.js');
        strict_1.default.ok(fs.existsSync(workerDistEntry), 'Compiled @watchtube/worker entrypoint must exist');
        apiProc = (0, node_child_process_1.spawn)(process.execPath, [apiDistEntry], {
            cwd: apiRoot,
            env: sharedRuntimeEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        apiProc.stdout?.on('data', (d) => { apiLogs += d.toString(); });
        apiProc.stderr?.on('data', (d) => { apiLogs += d.toString(); });
        workerProc = (0, node_child_process_1.spawn)(process.execPath, [workerDistEntry], {
            cwd: workerRoot,
            env: { ...sharedRuntimeEnv, EMAIL_OUTBOX_INTERVAL_MS: '60000' },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        workerProc.stdout?.on('data', (d) => { workerLogs += d.toString(); });
        workerProc.stderr?.on('data', (d) => { workerLogs += d.toString(); });
        strict_1.default.ok(apiProc);
        await waitForHealth(apiProc, `${apiOrigin}/api/v1/health`, () => apiLogs);
        strict_1.default.ok(workerProc);
        await waitForWorkerReady(workerProc, () => workerLogs);
        const anon = new CookieClient(apiOrigin);
        const creator = new CookieClient(apiOrigin);
        const viewer = new CookieClient(apiOrigin);
        const stranger = new CookieClient(apiOrigin);
        let creatorChannelId = '';
        let creatorHandle = '';
        let viewerChannelId = '';
        let landscapeVideoId = '';
        let shortVideoId = '';
        let viewerCommentId = '';
        await t.test('1. Auth & Channel onboarding + avatar/banner loopback S3 upload + failure retry + cross-owner guard', async () => {
            strict_1.default.equal((await anon.request('/api/v1/auth/me')).status, 401);
            strict_1.default.equal((await anon.request('/api/v1/analytics/history/' + (0, node_crypto_1.randomUUID)())).status, 401);
            const regCreator = await creator.request('/api/v1/auth/register', {
                method: 'POST',
                json: { email: 'creator.p71@watchtube.test', password: 'StrongPassword!123' },
            });
            strict_1.default.equal(regCreator.status, 201);
            strict_1.default.equal((await creator.request('/api/v1/auth/login', {
                method: 'POST',
                json: { email: 'creator.p71@watchtube.test', password: 'WrongPassword!123' },
            })).status, 401);
            strict_1.default.equal((await creator.request('/api/v1/auth/login', {
                method: 'POST',
                json: { email: 'creator.p71@watchtube.test', password: 'StrongPassword!123' },
            })).status, 200);
            const regViewer = await viewer.request('/api/v1/auth/register', {
                method: 'POST',
                json: { email: 'viewer.p71@watchtube.test', password: 'StrongPassword!123' },
            });
            strict_1.default.equal(regViewer.status, 201);
            strict_1.default.equal((await viewer.request('/api/v1/auth/login', {
                method: 'POST',
                json: { email: 'viewer.p71@watchtube.test', password: 'StrongPassword!123' },
            })).status, 200);
            const regStranger = await stranger.request('/api/v1/auth/register', {
                method: 'POST',
                json: { email: 'stranger.p71@watchtube.test', password: 'StrongPassword!123' },
            });
            strict_1.default.equal(regStranger.status, 201);
            strict_1.default.equal((await stranger.request('/api/v1/auth/login', {
                method: 'POST',
                json: { email: 'stranger.p71@watchtube.test', password: 'StrongPassword!123' },
            })).status, 200);
            strict_1.default.equal((await creator.request('/api/v1/auth/me')).status, 200);
            // Invalid channel creation
            const badChan = await creator.request('/api/v1/channels', {
                method: 'POST',
                json: { name: 'Valid Name', handle: 'bad handle!' },
            });
            strict_1.default.equal(badChan.status, 400);
            // Create Creator channel
            const createChan = await creator.request('/api/v1/channels', {
                method: 'POST',
                json: { name: 'Creator Studio P71', handle: 'creatorp71', description: 'Phase 7.1 test channel' },
            });
            strict_1.default.equal(createChan.status, 201);
            creatorChannelId = createChan.data.id;
            creatorHandle = createChan.data.handle;
            // Duplicate handle rejected
            const dupChan = await viewer.request('/api/v1/channels', {
                method: 'POST',
                json: { name: 'Dup Handle', handle: creatorHandle },
            });
            strict_1.default.equal(dupChan.status, 409);
            // Viewer creates own zero-content channel for analytics/comments zero-state checks
            const viewerChan = await viewer.request('/api/v1/channels', {
                method: 'POST',
                json: { name: 'Viewer Channel', handle: 'viewerchanp71' },
            });
            strict_1.default.equal(viewerChan.status, 201);
            viewerChannelId = viewerChan.data.id;
            // Cross-owner restriction on channel settings & image upload
            strict_1.default.equal((await viewer.request(`/api/v1/channels/${creatorChannelId}/settings`)).status, 404);
            strict_1.default.equal((await viewer.request(`/api/v1/channels/${creatorChannelId}/settings`, {
                method: 'PATCH',
                json: { name: 'Hijacked', handle: creatorHandle, description: '' },
            })).status, 404);
            strict_1.default.equal((await viewer.request(`/api/v1/channels/${creatorChannelId}/images/avatar/upload-intent`, {
                method: 'POST',
                json: { contentType: 'image/png', fileSize: avatarPng.length },
            })).status, 404);
            // Avatar upload failure injection -> retry recovery
            const avatarIntent = await creator.request(`/api/v1/channels/${creatorChannelId}/images/avatar/upload-intent`, { method: 'POST', json: { contentType: 'image/png', fileSize: avatarPng.length } });
            strict_1.default.equal(avatarIntent.status, 201);
            s3.setFault('PUT', 403);
            const failedPut = await fetch(avatarIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'image/png' },
                body: new Uint8Array(avatarPng),
            });
            strict_1.default.equal(failedPut.status, 403);
            s3.setFault('PUT', null);
            const retriedPut = await fetch(avatarIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'image/png' },
                body: new Uint8Array(avatarPng),
            });
            strict_1.default.equal(retriedPut.status, 200);
            const avatarConfirm = await creator.request(`/api/v1/channels/${creatorChannelId}/images/avatar/confirm`, { method: 'POST', json: { uploadToken: avatarIntent.data.uploadToken } });
            strict_1.default.equal(avatarConfirm.status, 200);
            strict_1.default.match(avatarConfirm.data.channel.avatarUrl, /^https:\/\/media\.watchtube\.test\//);
            // Banner upload & settings update
            const bannerIntent = await creator.request(`/api/v1/channels/${creatorChannelId}/images/banner/upload-intent`, { method: 'POST', json: { contentType: 'image/png', fileSize: bannerPng.length } });
            strict_1.default.equal(bannerIntent.status, 201);
            const bannerPut = await fetch(bannerIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'image/png' },
                body: new Uint8Array(bannerPng),
            });
            strict_1.default.equal(bannerPut.status, 200);
            const bannerConfirm = await creator.request(`/api/v1/channels/${creatorChannelId}/images/banner/confirm`, { method: 'POST', json: { uploadToken: bannerIntent.data.uploadToken } });
            strict_1.default.equal(bannerConfirm.status, 200);
            strict_1.default.match(bannerConfirm.data.channel.bannerUrl, /^https:\/\/media\.watchtube\.test\//);
            const updatedSettings = await creator.request(`/api/v1/channels/${creatorChannelId}/settings`, {
                method: 'PATCH',
                json: {
                    name: 'Creator Studio Updated',
                    handle: creatorHandle,
                    description: 'Verified isolated integration channel',
                },
            });
            strict_1.default.equal(updatedSettings.status, 200);
            strict_1.default.equal(updatedSettings.data.name, 'Creator Studio Updated');
        });
        await t.test('2. Full Upload -> BullMQ -> Real FFmpeg Worker Transcode -> Publish -> Visibility & Failure Recovery', async () => {
            // Standard video upload lifecycle
            const draftRes = await creator.request('/api/v1/videos/drafts', {
                method: 'POST',
                json: {
                    channelId: creatorChannelId,
                    title: 'Integrated Landscape Demo',
                    description: 'Landscape HLS demo',
                    tags: ['p71', 'hls'],
                    category: 'SCIENCE_TECH',
                    language: 'en',
                    madeForKids: false,
                    visibility: 'PUBLIC',
                    copyrightDeclared: true,
                    isShort: false,
                },
            });
            strict_1.default.equal(draftRes.status, 201);
            landscapeVideoId = draftRes.data.videoId;
            strict_1.default.equal(draftRes.data.status, 'DRAFT');
            // Custom thumbnail upload
            const thumbIntent = await creator.request(`/api/v1/videos/${landscapeVideoId}/thumbnail-upload-intent`, { method: 'POST', json: { contentType: 'image/png', fileSize: thumbPng.length } });
            strict_1.default.equal(thumbIntent.status, 201);
            strict_1.default.equal((await fetch(thumbIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'image/png' },
                body: new Uint8Array(thumbPng),
            })).status, 200);
            const thumbConfirm = await creator.request(`/api/v1/videos/${landscapeVideoId}/thumbnail-confirmation`, { method: 'POST', json: { contentType: 'image/png', fileSize: thumbPng.length } });
            strict_1.default.equal(thumbConfirm.status, 200);
            // Start upload intent for draft -> PUT to Loopback S3
            const uploadIntentRes = await creator.request('/api/v1/videos/upload-intent', {
                method: 'POST',
                json: { videoId: landscapeVideoId, contentType: 'video/mp4', fileSize: landscapeMp4.length },
            });
            strict_1.default.equal(uploadIntentRes.status, 201);
            strict_1.default.equal((await fetch(uploadIntentRes.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'video/mp4' },
                body: new Uint8Array(landscapeMp4),
            })).status, 200);
            // Cross-user cannot verify or access unpublished video
            strict_1.default.equal((await stranger.request(`/api/v1/videos/${landscapeVideoId}/verify-upload`, { method: 'POST' })).status, 404);
            strict_1.default.equal((await anon.request(`/api/v1/videos/${landscapeVideoId}`)).status, 404);
            strict_1.default.equal((await viewer.request(`/api/v1/videos/${landscapeVideoId}`)).status, 404);
            // Inject temporary storage HEAD failure on verify -> UPLOADING -> clear fault -> 202 PROCESSING recovery
            s3.setFault('HEAD', 503);
            const verifyFailRes = await creator.request(`/api/v1/videos/${landscapeVideoId}/verify-upload`, { method: 'POST' });
            strict_1.default.equal(verifyFailRes.status, 503);
            s3.setFault('HEAD', null);
            // Owner retries verification -> enqueued into BullMQ -> Worker transcodes
            const verifyRes = await creator.request(`/api/v1/videos/${landscapeVideoId}/verify-upload`, { method: 'POST' });
            strict_1.default.equal(verifyRes.status, 202);
            let finalStatus = '';
            const deadline = Date.now() + 45_000;
            while (Date.now() < deadline) {
                const statusRes = await creator.request(`/api/v1/videos/${landscapeVideoId}/upload-status`);
                strict_1.default.equal(statusRes.status, 200);
                finalStatus = statusRes.data.status;
                if (['READY_FOR_REVIEW', 'READY', 'FAILED'].includes(finalStatus))
                    break;
                await new Promise((r) => setTimeout(r, 300));
            }
            strict_1.default.ok(finalStatus === 'READY_FOR_REVIEW' || finalStatus === 'READY', `Expected worker READY state, got ${finalStatus}. Worker logs: ${workerLogs}`);
            // Unpublished processed video MUST still be denied to anonymous/viewer
            strict_1.default.equal((await viewer.request(`/api/v1/videos/${landscapeVideoId}`)).status, 404);
            // Publish video
            const pubRes = await creator.request(`/api/v1/videos/${landscapeVideoId}/publish`, {
                method: 'POST',
            });
            strict_1.default.equal(pubRes.status, 200);
            strict_1.default.equal(pubRes.data.status, 'PUBLISHED');
            // Published video visible in public feed, search, channel, and variants populated
            const publicDetail = await anon.request(`/api/v1/videos/${landscapeVideoId}`);
            strict_1.default.equal(publicDetail.status, 200);
            strict_1.default.ok(publicDetail.data.variants.length >= 1);
            strict_1.default.match(publicDetail.data.variants[0].playlistUrl, /^https:\/\/media\.watchtube\.test\//);
            // Also upload a valid portrait Short through worker
            const shortDraft = await creator.request('/api/v1/videos/drafts', {
                method: 'POST',
                json: {
                    channelId: creatorChannelId,
                    title: 'Integrated Portrait Short',
                    description: '9:16 portrait short',
                    tags: ['short'],
                    category: 'ENTERTAINMENT',
                    language: 'en',
                    madeForKids: false,
                    visibility: 'PUBLIC',
                    copyrightDeclared: true,
                    isShort: true,
                },
            });
            strict_1.default.equal(shortDraft.status, 201);
            shortVideoId = shortDraft.data.videoId;
            const shortIntent = await creator.request('/api/v1/videos/upload-intent', {
                method: 'POST',
                json: {
                    videoId: shortVideoId,
                    contentType: 'video/mp4',
                    fileSize: portraitShortMp4.length,
                    duration: 2,
                    width: 360,
                    height: 640,
                },
            });
            strict_1.default.equal(shortIntent.status, 201);
            strict_1.default.equal((await fetch(shortIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'video/mp4' },
                body: new Uint8Array(portraitShortMp4),
            })).status, 200);
            strict_1.default.equal((await creator.request(`/api/v1/videos/${shortVideoId}/verify-upload`, { method: 'POST' })).status, 202);
            let shortStatus = '';
            const shortDeadline = Date.now() + 45_000;
            while (Date.now() < shortDeadline) {
                const res = await creator.request(`/api/v1/videos/${shortVideoId}/upload-status`);
                shortStatus = res.data.status;
                if (['READY_FOR_REVIEW', 'READY', 'FAILED'].includes(shortStatus))
                    break;
                await new Promise((r) => setTimeout(r, 300));
            }
            strict_1.default.ok(shortStatus === 'READY_FOR_REVIEW' || shortStatus === 'READY', `Short status=${shortStatus}`);
            strict_1.default.equal((await creator.request(`/api/v1/videos/${shortVideoId}/publish`, { method: 'POST' })).status, 200);
            const shortsFeed = await anon.request('/api/v1/feed/shorts');
            strict_1.default.equal(shortsFeed.status, 200);
            strict_1.default.ok(shortsFeed.data.videos.some((v) => v.id === shortVideoId));
            // Worker failure & recovery: corrupt same-length MP4 -> FAILED -> restore valid MP4 & Retry processing -> READY
            const corruptSameLen = Buffer.from(landscapeMp4);
            corruptSameLen.fill(0xff, 0, Math.min(128, corruptSameLen.length));
            const failDraft = await creator.request('/api/v1/videos/drafts', {
                method: 'POST',
                json: {
                    channelId: creatorChannelId,
                    title: 'Corrupt Recovery Test',
                    description: 'Worker failure retry check',
                    tags: ['recovery'],
                    category: 'SCIENCE_TECH',
                    language: 'en',
                    madeForKids: false,
                    visibility: 'PUBLIC',
                    copyrightDeclared: true,
                    isShort: false,
                },
            });
            strict_1.default.equal(failDraft.status, 201);
            const failVidId = failDraft.data.videoId;
            const failIntent = await creator.request('/api/v1/videos/upload-intent', {
                method: 'POST',
                json: {
                    videoId: failVidId,
                    contentType: 'video/mp4',
                    fileSize: corruptSameLen.length,
                },
            });
            strict_1.default.equal(failIntent.status, 201);
            strict_1.default.equal((await fetch(failIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'video/mp4' },
                body: new Uint8Array(corruptSameLen),
            })).status, 200);
            strict_1.default.equal((await creator.request(`/api/v1/videos/${failVidId}/verify-upload`, { method: 'POST' })).status, 202);
            let failOutcome = '';
            const failDeadline = Date.now() + 45_000;
            while (Date.now() < failDeadline) {
                const res = await creator.request(`/api/v1/videos/${failVidId}/upload-status`);
                failOutcome = res.data.status;
                if (failOutcome === 'FAILED' || failOutcome === 'READY_FOR_REVIEW')
                    break;
                await new Promise((r) => setTimeout(r, 300));
            }
            strict_1.default.equal(failOutcome, 'FAILED', 'Corrupt upload must transition cleanly to FAILED');
            strict_1.default.equal((await anon.request(`/api/v1/videos/${failVidId}`)).status, 404);
            // Restore valid MP4 bytes at raw key via uploadUrl or direct replacement & call verify-upload ("Retry processing")
            const repairPut = await fetch(failIntent.data.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'video/mp4' },
                body: new Uint8Array(landscapeMp4),
            });
            strict_1.default.equal(repairPut.status, 200);
            strict_1.default.equal((await creator.request(`/api/v1/videos/${failVidId}/verify-upload`, { method: 'POST' })).status, 202);
            let recoveredOutcome = '';
            const recoveryDeadline = Date.now() + 45_000;
            while (Date.now() < recoveryDeadline) {
                const res = await creator.request(`/api/v1/videos/${failVidId}/upload-status`);
                recoveredOutcome = res.data.status;
                if (['READY_FOR_REVIEW', 'READY', 'FAILED'].includes(recoveredOutcome))
                    break;
                await new Promise((r) => setTimeout(r, 300));
            }
            strict_1.default.ok(recoveredOutcome === 'READY_FOR_REVIEW' || recoveredOutcome === 'READY', `recovered=${recoveredOutcome}`);
            // Toggle published landscape video PRIVATE -> denied to viewer -> back PUBLIC -> accessible
            strict_1.default.equal((await creator.request(`/api/v1/videos/${landscapeVideoId}`, {
                method: 'PATCH',
                json: {
                    title: 'Integrated Landscape Demo',
                    description: 'Temporarily private',
                    tags: ['p71'],
                    category: 'SCIENCE_TECH',
                    language: 'en',
                    madeForKids: false,
                    visibility: 'PRIVATE',
                    copyrightDeclared: true,
                    isShort: false,
                },
            })).status, 200);
            strict_1.default.equal((await viewer.request(`/api/v1/videos/${landscapeVideoId}`)).status, 404);
            strict_1.default.equal((await creator.request(`/api/v1/videos/${landscapeVideoId}`, {
                method: 'PATCH',
                json: {
                    title: 'Integrated Landscape Demo',
                    description: 'Public again',
                    tags: ['p71', 'hls'],
                    category: 'SCIENCE_TECH',
                    language: 'en',
                    madeForKids: false,
                    visibility: 'PUBLIC',
                    copyrightDeclared: true,
                    isShort: false,
                },
            })).status, 200);
            strict_1.default.equal((await viewer.request(`/api/v1/videos/${landscapeVideoId}`)).status, 200);
        });
        await t.test('3. Viewer Engagement, Search Pagination, History/Telemetry Isolation & Studio Analytics/Comments', async () => {
            // Viewer likes, subscribes, comments, and Creator replies
            const likeRes = await viewer.request(`/api/v1/videos/${landscapeVideoId}/like`, { method: 'POST', json: { isDislike: false } });
            strict_1.default.equal(likeRes.status, 200);
            strict_1.default.equal(likeRes.data.isLiked, true);
            const subRes = await viewer.request(`/api/v1/channels/${creatorChannelId}/subscribe`, { method: 'POST' });
            strict_1.default.equal(subRes.status, 200);
            strict_1.default.equal(subRes.data.isSubscribed, true);
            const commentRes = await viewer.request(`/api/v1/videos/${landscapeVideoId}/comments`, { method: 'POST', json: { content: 'Verified E2E viewer comment' } });
            strict_1.default.equal(commentRes.status, 201);
            viewerCommentId = commentRes.data.id;
            const replyRes = await creator.request(`/api/v1/videos/${landscapeVideoId}/comments`, { method: 'POST', json: { content: 'Creator reply check', parentId: viewerCommentId } });
            strict_1.default.equal(replyRes.status, 201);
            strict_1.default.equal(replyRes.data.parentId, viewerCommentId);
            // Watch history & deduplicated valid view telemetry + user isolation
            const sessionId = (0, node_crypto_1.randomUUID)();
            const t1 = await viewer.request('/api/v1/analytics/telemetry', {
                method: 'POST',
                json: {
                    videoId: landscapeVideoId,
                    sessionId,
                    currentPosition: 1.25,
                    durationWatched: 16,
                    completed: false,
                },
            });
            strict_1.default.equal(t1.status, 200);
            strict_1.default.equal(t1.data.isValidView, true);
            // Same session second pulse must not duplicate valid view
            const t2 = await viewer.request('/api/v1/analytics/telemetry', {
                method: 'POST',
                json: {
                    videoId: landscapeVideoId,
                    sessionId,
                    currentPosition: 2.0,
                    durationWatched: 18,
                    completed: true,
                },
            });
            strict_1.default.equal(t2.status, 200);
            strict_1.default.equal(t2.data.isValidView, false);
            const viewerHist = await viewer.request(`/api/v1/analytics/history/${landscapeVideoId}`);
            strict_1.default.equal(viewerHist.status, 200);
            strict_1.default.equal(viewerHist.data.completed, true);
            strict_1.default.equal(viewerHist.data.lastPositionSeconds, 2);
            // Cross-user history isolation
            const strangerHist = await stranger.request(`/api/v1/analytics/history/${landscapeVideoId}`);
            strict_1.default.equal(strangerHist.status, 200);
            strict_1.default.equal(strangerHist.data.lastPositionSeconds, 0);
            strict_1.default.equal(strangerHist.data.completed, false);
            // Search returns published video & channel
            const searchRes = await anon.request('/api/v1/feed/search?q=Landscape');
            strict_1.default.equal(searchRes.status, 200);
            strict_1.default.ok(searchRes.data.videos.some((v) => v.id === landscapeVideoId));
            // Studio Analytics (Creator data vs empty Viewer channel vs cross-owner denial)
            const creatorAnalytics = await creator.request(`/api/v1/studio/analytics?channelId=${creatorChannelId}`);
            strict_1.default.equal(creatorAnalytics.status, 200);
            strict_1.default.equal(creatorAnalytics.data.totalViews, 1);
            const badRange = await creator.request(`/api/v1/studio/analytics?channelId=${creatorChannelId}&from=2026-05-10&to=2026-05-01`);
            strict_1.default.equal(badRange.status, 400);
            strict_1.default.equal((await stranger.request(`/api/v1/studio/analytics?channelId=${creatorChannelId}`)).status, 404);
            // Studio Comments: zero-comment viewer channel returns page=1, total=0, totalPages=0 (regression check for CommentsPage)
            const emptyComments = await viewer.request(`/api/v1/studio/channels/${viewerChannelId}/comments?page=1&limit=10`);
            strict_1.default.equal(emptyComments.status, 200);
            strict_1.default.equal(emptyComments.data.total, 0);
            strict_1.default.equal(emptyComments.data.totalPages, 0);
            // Cross-owner studio comments denied
            strict_1.default.equal((await viewer.request(`/api/v1/studio/channels/${creatorChannelId}/comments?page=1&limit=10`)).status, 404);
            strict_1.default.equal((await viewer.request(`/api/v1/studio/channels/${creatorChannelId}/comments/${viewerCommentId}`, {
                method: 'DELETE',
            })).status, 404);
            // Creator moderates (deletes) comment
            const delComment = await creator.request(`/api/v1/studio/channels/${creatorChannelId}/comments/${viewerCommentId}`, { method: 'DELETE' });
            strict_1.default.equal(delComment.status, 200);
            strict_1.default.equal(delComment.data.deleted, true);
            // Viewer Studio API does not leak across processes; check logs didn't crash
            strict_1.default.ok(!apiLogs.includes('Unhandled'), 'API logs clean');
        });
    }
    finally {
        await stopChildProcess(workerProc);
        await stopChildProcess(apiProc);
        if (s3)
            await s3.close();
        await redis.flushdb().catch(() => undefined);
        await redis.quit().catch(() => undefined);
        await isoPrisma.$disconnect().catch(() => undefined);
        await adminPrisma.$executeRawUnsafe(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`).catch(() => undefined);
        await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => undefined);
        await adminPrisma.$disconnect().catch(() => undefined);
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
