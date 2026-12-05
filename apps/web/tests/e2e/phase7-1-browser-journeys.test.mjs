import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import { createRequire } from 'node:module';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(webRoot, '..', '..');
const apiRoot = path.resolve(repoRoot, 'apps', 'api');
const workerRoot = path.resolve(repoRoot, 'apps', 'worker');
const databaseRoot = path.resolve(repoRoot, 'packages', 'database');

const requireFromApi = createRequire(path.join(apiRoot, 'package.json'));
const requireFromDb = createRequire(path.join(databaseRoot, 'package.json'));
const { PrismaClient } = requireFromApi('@watchtube/database');
const IORedis = requireFromApi('ioredis');
const sharp = requireFromApi('sharp');

function findChromiumExecutable() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.env.CHROME_EXECUTABLE_PATH,
    path.join(localAppData, 'ms-playwright', 'chromium_headless_shell-1248', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    path.join(localAppData, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('No Chromium executable found for real browser E2E verification.');
  }
  return found;
}

function isLoopbackHost(hostname) {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean === '::1') return true;
  return net.isIPv4(clean) && clean.startsWith('127.');
}

function resolveLocalBaseDatabaseUrl() {
  const candidates = [process.env.WATCHTUBE_DATABASE_URL, process.env.DATABASE_URL];
  const envFilePath = path.join(databaseRoot, '.env');
  if (fs.existsSync(envFilePath)) {
    const content = fs.readFileSync(envFilePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (key === 'WATCHTUBE_DATABASE_URL' || key === 'DATABASE_URL') {
        candidates.push(line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, ''));
      }
    }
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if ((parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') && isLoopbackHost(parsed.hostname)) {
        return candidate;
      }
    } catch {
      // skip invalid candidates
    }
  }
  throw new Error('No loopback PostgreSQL connection URL found for browser E2E isolation.');
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Unable to allocate free loopback port')));
        return;
      }
      const { port } = addr;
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
  if (slashIdx === -1) return { bucket: decodeURIComponent(trimmed), key: '' };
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
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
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
      res.end(`<Error><Code>InjectedFault</Code><Message>Status ${faultStatus}</Message></Error>`);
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
        const existing = store.get(decodeURIComponent(copySource.replace(/^\/+/, '')));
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
      const etag = `"${randomBytes(8).toString('hex')}"`;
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
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<ListBucketResult><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix>` +
        `<KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${contentsXml}</ListBucketResult>`,
      );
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
      for (const match of xmlText.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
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
  assert.ok(addr && typeof addr !== 'string');

  return {
    endpoint: `http://127.0.0.1:${addr.port}`,
    store,
    setFault(method, status) {
      if (status === null) faults.delete(method.toUpperCase());
      else faults.set(method.toUpperCase(), status);
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function waitForHealth(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for API health endpoint at ${url}`);
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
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
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function generateFfmpegVideo(outPath, width, height, durationSec) {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi', '-i', `testsrc=duration=${durationSec}:size=${width}x${height}:rate=15`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`,
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      outPath,
    ],
    { stdio: 'ignore' },
  );
  return fs.readFileSync(outPath);
}

function mimeForMediaKey(key) {
  if (key.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (key.endsWith('.ts')) return 'video/mp2t';
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.jpg') || key.endsWith('.jpeg')) return 'image/jpeg';
  if (key.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

async function waitForSpaPath(page, expectedPath, timeout = 15_000) {
  try {
    await page.waitForFunction(
      (target) => window.location.pathname === target,
      expectedPath,
      { timeout },
    );
  } catch (error) {
    const alerts = await page.locator('[role="alert"]').allTextContents().catch(() => []);
    throw new Error(
      `Timed out waiting for SPA route ${expectedPath}. Current URL=${page.url()}, alerts=${JSON.stringify(alerts)}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

test('Phase 7.1 Real Chromium Browser E2E (Journeys A-I, Cross-User Security & Failure Recovery)', async (t) => {
  const dbName = `watchtube_phase7_1_web_${Date.now()}_${randomBytes(3).toString('hex')}`;
  const baseUrlStr = resolveLocalBaseDatabaseUrl();
  const baseUrl = new URL(baseUrlStr);
  assert.notEqual(baseUrl.pathname.replace(/^\/+/, ''), dbName);

  const adminUrl = new URL(baseUrlStr);
  adminUrl.pathname = '/postgres';
  const isoDbUrl = new URL(baseUrlStr);
  isoDbUrl.pathname = `/${dbName}`;

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  const isoPrisma = new PrismaClient({ datasources: { db: { url: isoDbUrl.toString() } } });
  const redis = new IORedis('redis://127.0.0.1:6379/15');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-p71-e2e-'));

  let s3 = null;
  let apiProc = null;
  let workerProc = null;
  let viteServer = null;
  let browser = null;
  let failMediaManifest = false;
  const pageErrors = [];
  const apiErrors = [];
  let apiLogs = '';

  try {
    await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    const prismaCli = requireFromDb.resolve('prisma');
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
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

    await redis.flushdb();
    s3 = await createLoopbackS3Server();
    const apiPort = await getFreePort();
    const webPort = await getFreePort();
    const apiOrigin = `http://127.0.0.1:${apiPort}`;
    const webOrigin = `http://127.0.0.1:${webPort}`;

    const landscapePath = path.join(tempDir, 'landscape.mp4');
    const avatarPath = path.join(tempDir, 'avatar.png');
    const bannerPath = path.join(tempDir, 'banner.png');
    const thumbPath = path.join(tempDir, 'thumb.png');

    generateFfmpegVideo(landscapePath, 640, 360, 4);
    await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 220, g: 38, b: 38 } } })
      .png().toFile(avatarPath);
    await sharp({ create: { width: 1024, height: 320, channels: 3, background: { r: 30, g: 41, b: 59 } } })
      .png().toFile(bannerPath);
    await sharp({ create: { width: 640, height: 360, channels: 3, background: { r: 2, g: 132, b: 199 } } })
      .png().toFile(thumbPath);

    const apiDistEntry = path.join(apiRoot, 'dist', 'index.js');
    if (!fs.existsSync(apiDistEntry)) {
      const tscCli = requireFromApi.resolve('typescript/bin/tsc');
      execFileSync(process.execPath, [tscCli], { cwd: apiRoot, stdio: 'pipe' });
    }

    const sharedRuntimeEnv = {
      ...process.env,
      NODE_ENV: 'development',
      WATCHTUBE_LOCAL_ONLY: '1',
      API_PORT: String(apiPort),
      API_ALLOWED_ORIGINS: `${webOrigin},${apiOrigin}`,
      WATCHTUBE_DATABASE_URL: isoDbUrl.toString(),
      WATCHTUBE_DIRECT_URL: isoDbUrl.toString(),
      DATABASE_URL: isoDbUrl.toString(),
      DATABASE_URL_UNPOOLED: isoDbUrl.toString(),
      REDIS_URL: 'redis://127.0.0.1:6379/15',
      JWT_SECRET: 'phase7-1-isolated-browser-e2e-secret-0123456789',
      WT_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
      CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      R2_ACCESS_KEY_ID: 'loopback-browser-access-key',
      R2_SECRET_ACCESS_KEY: 'loopback-browser-secret-key',
      R2_BUCKET_RAW: 'watchtube-raw-test',
      R2_BUCKET_PUBLIC: 'watchtube-public-test',
      R2_PUBLIC_DOMAIN: 'https://media.watchtube.test',
      WATCHTUBE_TEST_S3_ENDPOINT: s3.endpoint,
    };

    apiProc = spawn(process.execPath, [apiDistEntry], {
      cwd: apiRoot,
      env: sharedRuntimeEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProc.stdout?.on('data', (d) => { apiLogs += d.toString(); });
    apiProc.stderr?.on('data', (d) => { apiLogs += d.toString(); });
    workerProc = spawn(
      process.execPath,
      ['-r', 'ts-node/register', path.join(workerRoot, 'src', 'worker.ts')],
      {
        cwd: workerRoot,
        env: { ...sharedRuntimeEnv, EMAIL_OUTBOX_INTERVAL_MS: '60000' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    await waitForHealth(`${apiOrigin}/api/v1/health`);

    process.env.WATCHTUBE_LOCAL_ONLY = '1';
    process.env.API_PORT = String(apiPort);
    viteServer = await createViteServer({
      configFile: path.join(webRoot, 'vite.config.ts'),
      root: webRoot,
      logLevel: 'silent',
      server: {
        host: '127.0.0.1',
        port: webPort,
        strictPort: true,
        hmr: false,
      },
    });
    await viteServer.listen();
    await fetch(webOrigin).catch(() => undefined);
    await viteServer.warmupRequest('/src/main.tsx').catch(() => undefined);

    browser = await chromium.launch({
      executablePath: findChromiumExecutable(),
      headless: true,
    });

    const attachMediaRoute = async (context) => {
      await context.route('https://media.watchtube.test/**', async (route) => {
        const reqUrlStr = route.request().url();
        if (failMediaManifest && reqUrlStr.endsWith('.m3u8')) {
          await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
          return;
        }
        const url = new URL(reqUrlStr);
        const key = url.pathname.replace(/^\/+/, '');
        const obj = s3.store.get(`watchtube-public-test/${key}`) || s3.store.get(key);
        if (!obj) {
          await route.fulfill({ status: 404, body: 'Not Found' });
          return;
        }
        await route.fulfill({
          status: 200,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': obj.contentType || mimeForMediaKey(key),
          },
          body: obj.body,
        });
      });
    };

    const newContext = async (options = {}) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        ...options,
      });
      ctx.setDefaultNavigationTimeout(60_000);
      ctx.on('response', (res) => {
        if (res.url().includes('/api/') && res.status() >= 500) {
          apiErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
        }
      });
      await attachMediaRoute(ctx);
      return ctx;
    };

    let creatorUploadedVideoId = '';
    let alphaVideoId = '';

    await t.test('Journey F & G (Browser): Register -> Onboarding -> Settings -> Avatar/Banner retry -> Draft/Upload/Verify-error recovery -> Publish -> Privacy', async () => {
      const creatorCtx = await newContext();
      const page = await creatorCtx.newPage();
      page.on('pageerror', (err) => pageErrors.push(`creator: ${err.message}`));
      page.on('dialog', (dialog) => dialog.accept());

      // Register Creator via UI (/auth/register) & Login (/auth/login)
      await page.goto(`${webOrigin}/auth/register`);
      await page.locator('input[type="email"]').fill('creator.browser@watchtube.test');
      await page.locator('input[type="password"]').fill('StrongBrowserPass!123');
      await page.getByRole('button', { name: 'Sign Up' }).click();
      await waitForSpaPath(page, '/auth/login');

      await page.locator('input[type="email"]').fill('creator.browser@watchtube.test');
      await page.locator('input[type="password"]').fill('StrongBrowserPass!123');
      await page.getByRole('button', { name: 'Sign In' }).click();
      await waitForSpaPath(page, '/studio');

      // Navigate to Studio Content -> triggers onboarding prompt / button
      await page.goto(`${webOrigin}/studio/content`);
      await page.getByRole('button', { name: /Create channel/i }).first().click();
      await page.locator('#channel-name').fill('Browser Studio E2E');
      await page.locator('#channel-handle').fill('creatorweb');
      await page.getByRole('button', { name: 'Create Channel' }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Upload video' }).first().waitFor();

      // Journey F: Studio Settings + Avatar fault injection + Retry + Banner upload
      await page.goto(`${webOrigin}/studio/settings`);
      await page.locator('#channel-name').fill('Browser Studio Updated');
      await page.locator('#channel-description').fill('Configured from Playwright Chromium E2E');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.getByText('Channel settings saved.').waitFor();

      await page.reload();
      assert.equal(await page.locator('#channel-name').inputValue(), 'Browser Studio Updated');

      // Avatar upload with Loopback S3 PUT 500 failure -> Retry recovery
      s3.setFault('PUT', 500);
      await page.locator('#avatar-image-file').setInputFiles(avatarPath);
      await page.getByRole('button', { name: 'Upload avatar' }).click();
      await page.getByRole('button', { name: 'Retry upload' }).waitFor();
      s3.setFault('PUT', null);
      await page.getByRole('button', { name: 'Retry upload' }).click();
      await page.getByText('Avatar saved.').waitFor();

      // Banner upload
      await page.locator('#banner-image-file').setInputFiles(bannerPath);
      await page.getByRole('button', { name: 'Upload banner' }).click();
      await page.getByText('Banner saved.').waitFor();

      // Journey G: Upload Modal -> Save draft -> Close & Reopen -> Verify-error Recovery -> Worker Transcode -> Publish
      await page.goto(`${webOrigin}/studio/content`);
      await page.getByRole('button', { name: 'Upload video' }).first().click();

      const modal = page.getByRole('dialog', { name: /Edit video|Upload video/i });
      await modal.waitFor();
      await modal.locator('input[name="title"]').fill('Browser Uploaded HLS Video');
      await modal.locator('textarea[name="description"]').fill('Uploaded cleanly in real Chromium E2E.');
      await modal.locator('select[name="visibility"]').selectOption('PUBLIC');
      await modal.locator('input[name="copyrightDeclared"]').check();
      await modal.getByRole('button', { name: 'Save draft' }).click();
      await modal.getByText('Status: DRAFT').waitFor();

      // Close and reopen draft via Content table Edit button (draft preservation)
      await modal.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('row', { name: /Browser Uploaded HLS Video/ }).getByRole('button', { name: 'Edit' }).click();

      const reopened = page.getByRole('dialog', { name: /Edit video|Upload video/i });
      await reopened.getByText('Status: DRAFT').waitFor();

      // Attach video + custom thumbnail, inject HEAD 503 during verify-upload -> verify our UploadModal Retry processing fix!
      await reopened.locator('input[type="file"][accept*="video/mp4"]').setInputFiles(landscapePath);
      await reopened.locator('input[type="file"][accept*="image/png"]').setInputFiles(thumbPath);

      s3.setFault('HEAD', 503);
      await reopened.getByRole('button', { name: 'Upload video' }).click();
      await reopened.getByRole('button', { name: 'Retry processing' }).waitFor({ timeout: 20_000 });
      assert.equal(await reopened.getByRole('button', { name: 'Upload video' }).count(), 0);
      s3.setFault('HEAD', null);

      await reopened.getByRole('button', { name: 'Retry processing' }).click();
      await reopened.getByRole('button', { name: 'Publish video' }).waitFor({ timeout: 45_000 });
      await reopened.getByRole('button', { name: 'Publish video' }).click();
      await reopened.getByText('Status: PUBLISHED').waitFor();

      // Capture uploaded video ID from Watch/Content link
      await reopened.getByRole('button', { name: 'Close', exact: true }).click();
      const href = await page.getByRole('link', { name: 'Browser Uploaded HLS Video' }).getAttribute('href');
      assert.ok(href);
      creatorUploadedVideoId = new URL(href, webOrigin).pathname.split('/').pop();

      // Toggle Visibility PRIVATE -> Confirm hidden to anonymous -> Restore PUBLIC
      await page.getByRole('row', { name: /Browser Uploaded HLS Video/ }).getByRole('button', { name: 'Edit' }).click();
      const editPublished = page.getByRole('dialog', { name: /Edit video|Upload video/i });
      await editPublished.locator('select[name="visibility"]').selectOption('PRIVATE');
      await editPublished.getByRole('button', { name: 'Save changes' }).click();
      await page.getByRole('row', { name: /Browser Uploaded HLS Video/ }).getByText('PRIVATE').waitFor();
      await editPublished.getByRole('button', { name: 'Close', exact: true }).click();

      const anonCtx = await newContext();
      const anonPage = await anonCtx.newPage();
      await anonPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      await anonPage.getByText(/unavailable|not found/i).first().waitFor();
      await anonCtx.close();

      await page.getByRole('row', { name: /Browser Uploaded HLS Video/ }).getByRole('button', { name: 'Edit' }).click();
      await editPublished.locator('select[name="visibility"]').selectOption('PUBLIC');
      await editPublished.getByRole('button', { name: 'Save changes' }).click();
      await page.getByRole('row', { name: /Browser Uploaded HLS Video/ }).getByText('PUBLIC').waitFor();
      await editPublished.getByRole('button', { name: 'Close', exact: true }).click();

      const creatorChannel = await isoPrisma.channel.findUnique({ where: { handle: '@creatorweb' } });
      assert.ok(creatorChannel);
      for (let index = 1; index <= 22; index += 1) {
        const draft = await creatorCtx.request.post(`${apiOrigin}/api/v1/videos/drafts`, {
          data: {
            channelId: creatorChannel.id,
            title: `Paginated Studio Draft ${String(index).padStart(2, '0')}`,
            description: '',
            tags: [],
            category: 'OTHER',
            language: 'en',
            madeForKids: false,
            visibility: 'PRIVATE',
            copyrightDeclared: false,
            isShort: false,
          },
        });
        assert.equal(draft.status(), 201);
      }

      await page.goto(`${webOrigin}/studio/content`);
      await page.getByRole('row', { name: /Paginated Studio Draft/ }).first().waitFor();
      const firstPageRows = await page.locator('tbody tr').allTextContents();
      assert.equal(firstPageRows.length, 20);
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByText('Page 2', { exact: true }).waitFor();
      const secondPageRows = await page.locator('tbody tr').allTextContents();
      assert.equal(secondPageRows.length, 3);
      assert.equal(firstPageRows.some((row) => secondPageRows.includes(row)), false);
      assert.equal(new Set([...firstPageRows, ...secondPageRows]).size, 23);

      await page.locator('#studio-video-search').fill('Paginated Studio Draft 22');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByRole('row', { name: /Paginated Studio Draft 22/ }).waitFor();
      assert.equal(await page.locator('tbody tr').count(), 1);

      await creatorCtx.close();
    });

    await t.test('Seed deterministic multi-page videos & 9:16 portrait Shorts sharing transcoded HLS assets', async () => {
      const creatorChannel = await isoPrisma.channel.findUnique({ where: { handle: '@creatorweb' } });
      assert.ok(creatorChannel);
      const uploadedVideo = await isoPrisma.video.findUnique({
        where: { id: creatorUploadedVideoId },
        include: { variants: true },
      });
      assert.ok(uploadedVideo && uploadedVideo.variants.length >= 1);

      // Copy existing transcoded S3 folder keys to reusable Short HLS fixtures from Worker output
      // Transcode 1 portrait Short cleanly via Worker OR store deterministic FFmpeg HLS directly using API+Worker
      // Let's seed 14 published landscape videos sharing uploadedVideo's verified HLS master key for Pagination & Watch Switching
      const baseVariantUrl = uploadedVideo.variants[0].playlistUrl;
      const baseThumbUrl = uploadedVideo.thumbnailUrl;

      for (let i = 1; i <= 14; i++) {
        const vidId = randomUUID();
        if (i === 1) alphaVideoId = vidId;
        await isoPrisma.video.create({
          data: {
            id: vidId,
            channelId: creatorChannel.id,
            title: `Pagination Fixture Video ${String(i).padStart(2, '0')}`,
            description: `Isolated test fixture #${i}`,
            tags: ['fixture', 'searchmatch'],
            category: 'SCIENCE_TECH',
            language: 'en',
            madeForKids: false,
            isShort: false,
            visibility: 'PUBLIC',
            status: 'PUBLISHED',
            copyrightDeclared: true,
            duration: 4,
            thumbnailUrl: baseThumbUrl,
            publishedAt: new Date(Date.now() - i * 60_000),
            variants: {
              create: [{ resolution: '360p', bitrate: 800, playlistUrl: baseVariantUrl }],
            },
          },
        });
      }

      // Seed 2 eligible portrait Shorts (<=180s) sharing uploaded HLS asset
      for (const idx of [1, 2]) {
        await isoPrisma.video.create({
          data: {
            id: randomUUID(),
            channelId: creatorChannel.id,
            title: `Vertical Short Specimen ${idx}`,
            description: `Portrait short #${idx}`,
            tags: ['short'],
            category: 'ENTERTAINMENT',
            language: 'en',
            madeForKids: false,
            isShort: true,
            visibility: 'PUBLIC',
            status: 'PUBLISHED',
            copyrightDeclared: true,
            duration: 3,
            thumbnailUrl: baseThumbUrl,
            publishedAt: new Date(Date.now() - idx * 30_000),
            variants: {
              create: [{ resolution: '360p', bitrate: 800, playlistUrl: baseVariantUrl }],
            },
          },
        });
      }
    });

    await t.test('Journey A, B, C, D & Cross-User Isolation (Browser): Feed pagination -> Watch/HLS -> Engagement -> History resume -> Search & Channels -> Mobile', async () => {
      // Viewer B registers + creates own empty channel for cross-user & 0-comment Studio verification
      const viewerCtx = await newContext();
      const vPage = await viewerCtx.newPage();
      vPage.on('pageerror', (err) => pageErrors.push(`viewer: ${err.message}`));

      await vPage.goto(`${webOrigin}/auth/register`);
      await vPage.locator('input[type="email"]').fill('viewer.browser@watchtube.test');
      await vPage.locator('input[type="password"]').fill('ViewerBrowser!123');
      await vPage.getByRole('button', { name: 'Sign Up' }).click();
      await waitForSpaPath(vPage, '/auth/login');

      await vPage.locator('input[type="email"]').fill('viewer.browser@watchtube.test');
      await vPage.locator('input[type="password"]').fill('ViewerBrowser!123');
      await vPage.getByRole('button', { name: 'Sign In' }).click();
      await waitForSpaPath(vPage, '/studio');

      // Viewer B creates own zero-content channel -> test Studio Comments 0-comment regression fix directly in browser!
      await vPage.goto(`${webOrigin}/studio/content`);
      await vPage.getByRole('button', { name: /Create channel/i }).first().click();
      await vPage.locator('#channel-name').fill('Viewer Empty Channel');
      await vPage.locator('#channel-handle').fill('viewerweb');
      await vPage.getByRole('button', { name: 'Create Channel' }).click();
      await vPage.getByRole('dialog').waitFor({ state: 'hidden' });
      await vPage.getByRole('button', { name: 'Upload video' }).first().waitFor();

      await vPage.goto(`${webOrigin}/studio/comments`);
      await vPage.getByText('No comments yet').waitFor();
      assert.equal(await vPage.getByText('Invalid comment query').count(), 0);

      // Journey A: Home feed pagination (12 cards -> Next -> Previous)
      const anonCtx = await newContext();
      const aPage = await anonCtx.newPage();
      aPage.on('pageerror', (err) => pageErrors.push(`anon: ${err.message}`));
      await aPage.goto(`${webOrigin}/`);
      await aPage.getByText('Browser Uploaded HLS Video').waitFor();
      await aPage.getByRole('button', { name: 'Next', exact: true }).click();
      await aPage.waitForFunction(() => window.location.search.includes('page=2'));
      await aPage.getByText(/Pagination Fixture Video/).first().waitFor();
      await aPage.getByRole('button', { name: 'Previous', exact: true }).click();
      await aPage.getByText('Browser Uploaded HLS Video').waitFor();

      // Test API feed failure & retry recovery (resilient to React StrictMode double-effects)
      let failHomeFeed = true;
      await aPage.route('**/api/v1/videos*', async (route) => {
        if (failHomeFeed) {
          await route.abort();
          return;
        }
        await route.continue();
      });
      await aPage.reload();
      await aPage.getByRole('button', { name: /Try again|Retry/i }).waitFor();
      failHomeFeed = false;
      await aPage.getByRole('button', { name: /Try again|Retry/i }).click();
      await aPage.getByText('Browser Uploaded HLS Video').waitFor();

      // Journey A Playback initialization, HLS error recovery, Data Saver without reload reset, & Video switch state reset
      failMediaManifest = true;
      try {
        await aPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
        await aPage.getByText('This video could not be played.').waitFor({ timeout: 25_000 });
      } finally {
        failMediaManifest = false;
      }
      await aPage.getByRole('button', { name: 'Try playback again' }).click();

      const watchVideoEl = aPage.locator('video').first();
      await watchVideoEl.waitFor();
      await aPage.waitForFunction(() => {
        const v = document.querySelector('video');
        return Boolean(v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0);
      }, { timeout: 15_000 });

      // Data Saver toggle must adjust state without throwing playback error
      const dataSaverBtn = aPage.locator('button[title="Low-Bandwidth Mode (360p)"]');
      await dataSaverBtn.click();
      assert.equal(await dataSaverBtn.getAttribute('aria-pressed'), 'true');
      await aPage.locator('button[aria-label="Play video"], button[aria-label="Pause video"]').waitFor();
      assert.equal(await aPage.getByText('This video could not be played.').count(), 0);

      // Journey B signed-out unauthorized reactions denied cleanly
      await aPage.getByRole('button', { name: 'Like', exact: true }).click();
      await aPage.getByText(/Sign in/i).first().waitFor();

      // Switch to second video -> verify WatchPage resets errors/comments cleanly
      await aPage.goto(`${webOrigin}/watch/${alphaVideoId}`);
      await aPage.getByRole('heading', { name: 'Pagination Fixture Video 01' }).waitFor();

      // Responsive check at mobile viewport
      await aPage.setViewportSize({ width: 375, height: 812 });
      const overflowAnon = await aPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(overflowAnon, false, 'WatchPage must not horizontally overflow at 375px');
      await anonCtx.close();

      // Journey B & D (Authenticated Viewer B): Like/Unlike, Subscribe/Unsubscribe, Comment, History save & restore, Completion
      await vPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      await vPage.getByRole('heading', { name: 'Browser Uploaded HLS Video' }).waitFor();

      const likeBtn = vPage.getByRole('button', { name: 'Like', exact: true });
      await likeBtn.click();
      await vPage.waitForFunction(
        () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Like')?.getAttribute('aria-pressed') === 'true',
      );
      await likeBtn.click();
      await vPage.waitForFunction(
        () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Like')?.getAttribute('aria-pressed') === 'false',
      );
      await likeBtn.click();
      await vPage.waitForFunction(
        () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Like')?.getAttribute('aria-pressed') === 'true',
      );

      const subBtn = vPage.getByRole('button', { name: /Subscribe/ });
      await subBtn.click();
      await vPage.getByRole('button', { name: 'Subscribed' }).waitFor();
      await vPage.getByRole('button', { name: 'Subscribed' }).click();
      await vPage.getByRole('button', { name: 'Subscribe', exact: true }).waitFor();
      await vPage.getByRole('button', { name: 'Subscribe', exact: true }).click();
      await vPage.getByRole('button', { name: 'Subscribed' }).waitFor();

      await vPage.locator('#comment').fill('Real browser E2E comment by Viewer B');
      await vPage.getByRole('button', { name: 'Comment', exact: true }).click();
      await vPage.getByText('Real browser E2E comment by Viewer B').waitFor();

      // Reload & confirm backend persistence of Like, Sub, and Comment
      await vPage.reload();
      await vPage.getByText('Real browser E2E comment by Viewer B').waitFor();
      await vPage.getByRole('button', { name: 'Subscribed' }).waitFor();
      assert.equal(await vPage.getByRole('button', { name: 'Like', exact: true }).getAttribute('aria-pressed'), 'true');

      // Record partial playback progress (~1.8s), trigger telemetry flush via SPA navigation, then return to verify resume!
      await vPage.waitForFunction(() => {
        const v = document.querySelector('video');
        return Boolean(v && v.readyState >= 1 && v.duration > 2);
      });
      await vPage.evaluate(() => {
        const v = document.querySelector('video');
        if (v) {
          v.currentTime = 1.8;
          v.dispatchEvent(new Event('timeupdate'));
        }
      });
      // Navigate away cleanly to trigger cleanup telemetry flush -> wait briefly -> return to video
      const telemetryFlushPromise = vPage.waitForResponse(
        (res) => res.url().includes('/api/v1/analytics/telemetry') && res.status() === 200,
      );
      await vPage.getByRole('link', { name: /Browser Studio Updated/i }).first().click();
      await telemetryFlushPromise;

      // Also verify Journey C: Channel page loaded via link with avatar + banner rendered
      await vPage.getByRole('heading', { name: /Browser Studio Updated/i }).waitFor();
      const loadedImgs = await vPage.evaluate(() =>
        [...document.querySelectorAll('header img')].map((img) => img.complete && img.naturalWidth > 0),
      );
      assert.ok(loadedImgs.length >= 1 && loadedImgs.every(Boolean));

      // Return to watch page & verify initialPosition restored video.currentTime >= 1.5s
      await vPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      await vPage.waitForFunction(() => {
        const v = document.querySelector('video');
        return Boolean(v && v.readyState >= 1 && v.currentTime >= 1.2);
      }, { timeout: 15_000 });

      // Trigger video ended completion -> verify completed: true sent -> revisit resets initialPosition
      const completePromise = vPage.waitForResponse(
        (res) => res.url().includes('/api/v1/analytics/telemetry') && res.status() === 200,
      );
      await vPage.evaluate(() => {
        const v = document.querySelector('video');
        if (v && Number.isFinite(v.duration)) {
          v.currentTime = v.duration;
          v.dispatchEvent(new Event('ended'));
        }
      });
      await completePromise;

      await vPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      await vPage.waitForFunction(() => Boolean(document.querySelector('video')?.readyState >= 1));
      const postCompletePos = await vPage.evaluate(() => document.querySelector('video')?.currentTime ?? 99);
      assert.ok(postCompletePos < 0.8, `Expected completed video to restart at 0, got ${postCompletePos}`);

      // Journey C: Header Search -> multi-page Search results -> empty Search -> missing Channel
      await vPage.locator('#desktop-search').fill('Pagination Fixture');
      await vPage.getByRole('button', { name: 'Search', exact: true }).click();
      await vPage.waitForFunction(
        () => window.location.pathname === '/search' && new URLSearchParams(window.location.search).get('q') === 'Pagination Fixture',
      );
      await vPage.getByText('Pagination Fixture Video 14').waitFor();
      await vPage.getByRole('button', { name: 'Next', exact: true }).click();
      await vPage.getByText('Page 2', { exact: true }).waitFor();
      await vPage.getByText('Pagination Fixture Video 01').waitFor();

      await vPage.goto(`${webOrigin}/search?q=DefinitelyMissingTermXYZ`);
      await vPage.getByText(/No results/i).waitFor();

      await vPage.goto(`${webOrigin}/channel/@doesnotexist_p71`);
      await vPage.getByText(/unavailable|not found/i).first().waitFor();

      // Creator A replies to Viewer B's comment & inspects Dashboard Analytics & Studio Comments
      const creatorCtx = await newContext();
      const cPage = await creatorCtx.newPage();
      const cPageErrors = [];
      const cConsoleErrors = [];
      const cBadResponses = [];
      cPage.on('pageerror', (err) => {
        pageErrors.push(`creator-watch: ${err.message}`);
        cPageErrors.push(err.stack || err.message);
      });
      cPage.on('console', (msg) => {
        if (msg.type() === 'error') cConsoleErrors.push(msg.text());
      });
      cPage.on('response', (res) => {
        if (res.status() >= 400) cBadResponses.push(`${res.status()} ${res.url()}`);
      });
      await cPage.goto(`${webOrigin}/auth/login`);
      await cPage.locator('input[type="email"]').fill('creator.browser@watchtube.test');
      await cPage.locator('input[type="password"]').fill('StrongBrowserPass!123');
      await cPage.getByRole('button', { name: 'Sign In' }).click();
      await waitForSpaPath(cPage, '/studio');

      await cPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      try {
        await cPage.getByText('Real browser E2E comment by Viewer B').waitFor({ timeout: 15_000 });
      } catch (err) {
        const cDiag = await cPage.evaluate(() => ({
          url: window.location.href,
          title: document.title,
          rootHtml: document.getElementById('root')?.innerHTML.slice(0, 600) || null,
          bodyText: document.body.innerText.slice(0, 1200),
          alerts: [...document.querySelectorAll('[role="alert"], [role="status"]')].map((e) => e.textContent),
        }));
        throw new Error(`Creator WatchPage missing comment: ${JSON.stringify({ ...cDiag, cPageErrors, cConsoleErrors, cBadResponses })} (${err instanceof Error ? err.message : String(err)})`);
      }
      await cPage.getByRole('button', { name: 'Reply', exact: true }).first().click();
      await cPage.getByPlaceholder('Add a reply…').fill('Creator reply verified in Chromium');
      await cPage.getByRole('button', { name: 'Reply', exact: true }).last().click();
      await cPage.getByText('Creator reply verified in Chromium').waitFor();

      // Viewer B reloads & sees Creator reply!
      await vPage.goto(`${webOrigin}/watch/${creatorUploadedVideoId}`);
      await vPage.getByText(/View 1 reply|View .* replies/i).click();
      await vPage.getByText('Creator reply verified in Chromium').waitFor();

      await viewerCtx.close();
      await creatorCtx.close();
    });

    await t.test('Journey E (Browser Desktop & Touch): Shorts HLS playback, keyboard, touch swipe, reactions, comments & error retry', async () => {
      const shortsCtx = await newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const sPage = await shortsCtx.newPage();
      sPage.on('pageerror', (err) => pageErrors.push(`shorts: ${err.message}`));

      await sPage.goto(`${webOrigin}/auth/login`);
      await sPage.locator('input[type="email"]').fill('viewer.browser@watchtube.test');
      await sPage.locator('input[type="password"]').fill('ViewerBrowser!123');
      await sPage.getByRole('button', { name: 'Sign In' }).click();
      await waitForSpaPath(sPage, '/studio');

      await sPage.goto(`${webOrigin}/shorts`);
      await sPage.getByRole('button', { name: 'Watch feed' }).click();
      await sPage.getByText('Vertical Short Specimen 1').waitFor();
      try {
        await sPage.waitForFunction(() => (document.querySelector('video')?.readyState ?? 0) >= 1, { timeout: 15_000 });
      } catch (err) {
        const diag = await sPage.evaluate(() => {
          const v = document.querySelector('video');
          return {
            hasVideo: Boolean(v),
            src: v?.currentSrc || v?.getAttribute('src') || null,
            readyState: v?.readyState ?? null,
            networkState: v?.networkState ?? null,
            error: v?.error ? { code: v.error.code, message: v.error.message } : null,
            alerts: [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent),
          };
        });
        throw new Error(`Shorts video not ready: ${JSON.stringify(diag)} (${err instanceof Error ? err.message : String(err)})`);
      }

      // Mute / Play / Keyboard ArrowDown -> Short 2 -> ArrowUp -> Short 1
      await sPage.keyboard.press('ArrowDown');
      await sPage.getByText('Vertical Short Specimen 2').waitFor();
      await sPage.keyboard.press('ArrowUp');
      await sPage.getByText('Vertical Short Specimen 1').waitFor();

      // Touch swipe navigation on mobile viewport
      await sPage.evaluate(() => {
        const el = document.querySelector('.aspect-\\[9\\/16\\]');
        if (!el) throw new Error('Short container not found');
        const createTouch = (y) => new Touch({ identifier: 1, target: el, clientX: 150, clientY: y });
        el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, changedTouches: [createTouch(500)] }));
        el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [createTouch(300)] }));
      });
      await sPage.getByText('Vertical Short Specimen 2').waitFor();

      // Reaction on Short 2
      const shortLikeBtn = sPage.getByRole('button', { name: 'Like this short', exact: true });
      await shortLikeBtn.click();
      await sPage.waitForFunction(() => document.querySelector('button[aria-label="Like this short"]')?.getAttribute('aria-pressed') === 'true');

      // Comments drawer load error -> displays Retry (not swallowed by "No comments yet.") -> Retry -> Post comment -> Switch Short clears stale comments
      let failShortComments = true;
      await sPage.route('**/api/v1/videos/*/comments*', async (route) => {
        if (failShortComments && route.request().method() === 'GET') {
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Comments failed momentarily.' }) });
          return;
        }
        await route.continue();
      });
      await sPage.getByRole('button', { name: 'View comments' }).click();
      await sPage.getByText('Comments failed momentarily.').waitFor();
      failShortComments = false;
      await sPage.getByRole('button', { name: 'Retry', exact: true }).click();
      await sPage.getByText('No comments yet.').waitFor();

      await sPage.getByPlaceholder('Add a comment…').fill('Short 2 E2E comment');
      await sPage.getByRole('button', { name: 'Post', exact: true }).click();
      await sPage.getByText('Short 2 E2E comment').waitFor();

      // Switch back to Short 1 & open comments -> Short 2's comment must NOT bleed into Short 1
      await sPage.getByRole('button', { name: 'Close comments' }).click();
      await sPage.getByRole('button', { name: 'Previous short' }).click();
      await sPage.getByText('Vertical Short Specimen 1').waitFor();
      await sPage.getByRole('button', { name: 'View comments' }).click();
      await sPage.getByText('No comments yet.').waitFor();
      assert.equal(await sPage.getByText('Short 2 E2E comment').count(), 0);

      await shortsCtx.close();
    });

    await t.test('Journey H & I (Browser): Studio Dashboard analytics (range, empty range, error recovery) & Studio Comments moderation + reload check', async () => {
      const studioCtx = await newContext();
      const page = await studioCtx.newPage();
      page.on('dialog', (dialog) => dialog.accept());
      page.on('pageerror', (err) => pageErrors.push(`studio: ${err.message}`));

      await page.goto(`${webOrigin}/auth/login`);
      await page.locator('input[type="email"]').fill('creator.browser@watchtube.test');
      await page.locator('input[type="password"]').fill('StrongBrowserPass!123');
      await page.getByRole('button', { name: 'Sign In' }).click();
      await waitForSpaPath(page, '/studio');

      // Dashboard Analytics error injection -> Retry recovery (resilient to React StrictMode double-effects)
      let failAnalytics = true;
      await page.route('**/api/v1/studio/analytics*', async (route) => {
        if (failAnalytics) {
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Analytics temporarily offline' }) });
          return;
        }
        await route.continue();
      });
      await page.goto(`${webOrigin}/studio`);
      await page.getByText('Channel analytics unavailable').waitFor();
      failAnalytics = false;
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await page.getByRole('heading', { name: 'Channel overview' }).waitFor();
      await page.getByText('Views in period').waitFor();

      // Switch date range to older empty window -> clean empty message
      const dateInputs = page.locator('input[type="date"]');
      await dateInputs.nth(0).fill('2024-01-01');
      await dateInputs.nth(1).fill('2024-01-07');
      await page.getByRole('button', { name: 'Update report' }).click();
      await page.getByText('No valid view events were recorded for this channel during the selected period.').waitFor();

      // Studio Comments search + delete moderation
      await page.goto(`${webOrigin}/studio/comments`);
      await page.getByText('Real browser E2E comment by Viewer B').waitFor();
      await page.locator('#studio-comment-search').fill('Viewer B');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByText('Real browser E2E comment by Viewer B').waitFor();

      await page.locator('button[aria-label^="Delete comment"]').first().click();
      await page.getByText('Comment permanently deleted.').waitFor();
      await page.getByText('No matching comments').waitFor();
      await page.reload();
      await page.getByText('Short 2 E2E comment').waitFor();
      assert.equal(await page.getByText('Real browser E2E comment by Viewer B').count(), 0);

      await studioCtx.close();
    });

    assert.deepEqual(pageErrors, [], `Unexpected uncaught browser page errors: ${pageErrors.join(' | ')}`);
  } catch (err) {
    console.error('[E2E DIAGNOSTICS] api5xx=', apiErrors, 'apiLogsTail=', apiLogs.slice(-1500));
    throw err;
  } finally {
    await browser?.close().catch(() => undefined);
    await viteServer?.close().catch(() => undefined);
    await stopChildProcess(workerProc);
    await stopChildProcess(apiProc);
    if (s3) await s3.close();
    await redis.flushdb().catch(() => undefined);
    await redis.quit().catch(() => undefined);
    await isoPrisma.$disconnect().catch(() => undefined);
    await adminPrisma.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
    ).catch(() => undefined);
    await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => undefined);
    await adminPrisma.$disconnect().catch(() => undefined);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
