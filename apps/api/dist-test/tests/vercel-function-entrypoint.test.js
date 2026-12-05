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
const node_test_1 = require("node:test");
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const node_http_1 = require("node:http");
(0, node_test_1.describe)('Vercel Serverless Function Entrypoint & Routing Parity', () => {
    let indexModule;
    (0, node_test_1.before)(() => {
        process.env.VERCEL = '1';
        process.env.WATCHTUBE_LOCAL_ONLY = '1';
        process.env.API_PORT = '3099';
    });
    (0, node_test_1.after)(async () => {
        if (indexModule && typeof indexModule.shutdown === 'function') {
            await indexModule.shutdown();
        }
    });
    (0, node_test_1.test)('apps/api/vercel.json is valid and contains standard API rewrite', () => {
        const vercelJsonPath = path.resolve(__dirname, '../../vercel.json');
        strict_1.default.ok(fs.existsSync(vercelJsonPath), 'apps/api/vercel.json must exist');
        const content = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));
        strict_1.default.ok(Array.isArray(content.rewrites), 'vercel.json must contain rewrites array');
        const apiRewrite = content.rewrites.find((r) => r.destination === '/api');
        strict_1.default.ok(apiRewrite, 'Rewrites must route incoming requests to /api function');
        strict_1.default.equal(apiRewrite.source, '/(.*)');
    });
    (0, node_test_1.test)('api/index.ts entrypoint exists and imports from src/index', () => {
        const apiIndexTsPath = path.resolve(__dirname, '../../api/index.ts');
        strict_1.default.ok(fs.existsSync(apiIndexTsPath), 'apps/api/api/index.ts must exist as Vercel function entrypoint');
        const fileContent = fs.readFileSync(apiIndexTsPath, 'utf8');
        strict_1.default.match(fileContent, /import\s+app\s+from\s+['"]\.\.\/src\/index['"]/);
        strict_1.default.match(fileContent, /export\s+default\s+app/);
    });
    (0, node_test_1.test)('compiled API exports application and avoids listening socket when VERCEL=1', () => {
        const distIndexPath = path.resolve(__dirname, '../../dist/index.js');
        strict_1.default.ok(fs.existsSync(distIndexPath), 'Compiled dist/index.js must exist (run build first)');
        indexModule = require('../../dist/index.js');
        strict_1.default.ok(indexModule.default, 'Default export must exist on index.js');
        strict_1.default.equal(typeof indexModule.default, 'function', 'Exported app must be an Express request handler');
        strict_1.default.equal(indexModule.server, null, 'Server instance must remain null under VERCEL=1 without binding port');
    });
    (0, node_test_1.test)('exported application handles health and API routes', async () => {
        if (!indexModule) {
            indexModule = require('../../dist/index.js');
        }
        const app = indexModule.default;
        const server = (0, node_http_1.createServer)(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        try {
            const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
            strict_1.default.equal(healthRes.status, 200);
            const healthData = await healthRes.json();
            strict_1.default.equal(healthData.status, 'ok');
            const apiV1Res = await fetch(`http://127.0.0.1:${port}/api/v1`);
            strict_1.default.equal(apiV1Res.status, 200);
            const apiV1Data = await apiV1Res.json();
            strict_1.default.ok(apiV1Data.status || apiV1Data.message || apiV1Data.version !== undefined);
        }
        finally {
            await new Promise((resolve) => server.close(() => resolve()));
        }
    });
});
