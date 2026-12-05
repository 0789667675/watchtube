import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const vercelJsonPath = fileURLToPath(new URL('../vercel.json', import.meta.url));

test('apps/web/vercel.json specifies valid schema and SPA rewrite rules', () => {
  const content = readFileSync(vercelJsonPath, 'utf8');
  const parsed = JSON.parse(content);

  assert.ok(Array.isArray(parsed.rewrites), 'rewrites must be an array');
  assert.equal(parsed.rewrites.length, 2);

  // First rule: preserve /api requests without rewriting to index.html
  const apiRule = parsed.rewrites[0];
  assert.equal(apiRule.source, '/api/(.*)');
  assert.equal(apiRule.destination, '/api/$1');

  // Second rule: fallback all other routes to index.html for client-side routing
  const spaRule = parsed.rewrites[1];
  assert.equal(spaRule.source, '/(.*)');
  assert.equal(spaRule.destination, '/index.html');
});

test('vercel.json routing rules match client routes and preserve api routes', () => {
  const { rewrites } = JSON.parse(readFileSync(vercelJsonPath, 'utf8'));

  function resolveDestination(path) {
    for (const rule of rewrites) {
      const regex = new RegExp(`^${rule.source}$`);
      const match = path.match(regex);
      if (match) {
        let dest = rule.destination;
        for (let i = 1; i < match.length; i++) {
          dest = dest.replace(`$${i}`, match[i]);
        }
        return dest;
      }
    }
    return null;
  }

  // Representative React client routes MUST rewrite to /index.html
  assert.equal(resolveDestination('/watch/example'), '/index.html');
  assert.equal(resolveDestination('/feed/trending'), '/index.html');
  assert.equal(resolveDestination('/feed/shorts'), '/index.html');
  assert.equal(resolveDestination('/studio'), '/index.html');
  assert.equal(resolveDestination('/channel/@watchtube'), '/index.html');
  assert.equal(resolveDestination('/profile'), '/index.html');

  // API routes MUST be preserved and NOT rewritten to /index.html
  assert.equal(resolveDestination('/api/v1/health'), '/api/v1/health');
  assert.equal(resolveDestination('/api/v1/ready'), '/api/v1/ready');
  assert.equal(resolveDestination('/api/v1/videos'), '/api/v1/videos');
  assert.equal(resolveDestination('/api/v1/studio/videos'), '/api/v1/studio/videos');
});
