import assert from 'node:assert/strict';
import { test, describe, before, after } from 'node:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';

describe('Vercel Serverless Function Entrypoint & Routing Parity', () => {
  let indexModule: any;

  before(() => {
    process.env.VERCEL = '1';
    process.env.WATCHTUBE_LOCAL_ONLY = '1';
    process.env.API_PORT = '3099';
  });

  after(async () => {
    if (indexModule && typeof indexModule.shutdown === 'function') {
      await indexModule.shutdown();
    }
  });

  test('apps/api/vercel.json is valid and contains standard API rewrite', () => {
    const vercelJsonPath = path.resolve(__dirname, '../../vercel.json');
    assert.ok(fs.existsSync(vercelJsonPath), 'apps/api/vercel.json must exist');

    const content = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));
    assert.ok(Array.isArray(content.rewrites), 'vercel.json must contain rewrites array');
    
    const apiRewrite = content.rewrites.find((r: any) => r.destination === '/api');
    assert.ok(apiRewrite, 'Rewrites must route incoming requests to /api function');
    assert.equal(apiRewrite.source, '/(.*)');
  });

  test('api/index.ts entrypoint exists and imports from src/index', () => {
    const apiIndexTsPath = path.resolve(__dirname, '../../api/index.ts');
    assert.ok(fs.existsSync(apiIndexTsPath), 'apps/api/api/index.ts must exist as Vercel function entrypoint');

    const fileContent = fs.readFileSync(apiIndexTsPath, 'utf8');
    assert.match(fileContent, /import\s+app\s+from\s+['"]\.\.\/src\/index['"]/);
    assert.match(fileContent, /export\s+default\s+app/);
  });

  test('compiled API exports application and avoids listening socket when VERCEL=1', () => {
    const distIndexPath = path.resolve(__dirname, '../../dist/index.js');
    assert.ok(fs.existsSync(distIndexPath), 'Compiled dist/index.js must exist (run build first)');

    indexModule = require('../../dist/index.js');
    assert.ok(indexModule.default, 'Default export must exist on index.js');
    assert.equal(typeof indexModule.default, 'function', 'Exported app must be an Express request handler');
    assert.equal(indexModule.server, null, 'Server instance must remain null under VERCEL=1 without binding port');
  });

  test('exported application handles health and API routes', async () => {
    if (!indexModule) {
      indexModule = require('../../dist/index.js');
    }
    const app = indexModule.default;

    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(healthRes.status, 200);
      const healthData = await healthRes.json() as any;
      assert.equal(healthData.status, 'ok');

      const apiV1Res = await fetch(`http://127.0.0.1:${port}/api/v1`);
      assert.equal(apiV1Res.status, 200);
      const apiV1Data = await apiV1Res.json() as any;
      assert.ok(apiV1Data.status || apiV1Data.message || apiV1Data.version !== undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
