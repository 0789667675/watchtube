import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

async function withVite(run) {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    const { createApiClient, resolveApiBaseUrl } = await vite.ssrLoadModule('/src/api/apiClient.ts');
    await run({ createApiClient, resolveApiBaseUrl });
  } finally {
    await vite.close();
  }
}

test('API base URL accepts a hostname or origin and normalizes to its origin', async () => {
  await withVite(({ resolveApiBaseUrl }) => {
    assert.deepEqual(resolveApiBaseUrl('api.example.com', true), { baseURL: 'https://api.example.com' });
    assert.deepEqual(resolveApiBaseUrl('https://api.example.com', true), { baseURL: 'https://api.example.com' });
  });
});

test('API base URL strips an optional /api/v1 suffix and trailing slashes', async () => {
  await withVite(({ resolveApiBaseUrl }) => {
    assert.deepEqual(resolveApiBaseUrl('https://api.example.com/api/v1', true), {
      baseURL: 'https://api.example.com',
    });
    assert.deepEqual(resolveApiBaseUrl('https://api.example.com/api/v1///', true), {
      baseURL: 'https://api.example.com',
    });
    assert.deepEqual(resolveApiBaseUrl('https://api.example.com///', true), {
      baseURL: 'https://api.example.com',
    });
  });
});

test('API request paths keep a single /api/v1 prefix and preserve query parameters', async () => {
  await withVite(({ createApiClient, resolveApiBaseUrl }) => {
    const client = createApiClient(resolveApiBaseUrl('https://api.example.com/api/v1/', true));

    assert.equal(
      client.getUri({ url: '/api/v1/videos', params: { page: 2, search: 'creator studio' } }),
      'https://api.example.com/api/v1/videos?page=2&search=creator+studio',
    );
    assert.equal(
      client.getUri({ url: '/api/v1/auth/me' }),
      'https://api.example.com/api/v1/auth/me',
    );
    assert.equal(client.defaults.withCredentials, true);
  });
});

test('invalid API base URLs are rejected and missing production configuration is explicit', async () => {
  await withVite(({ createApiClient, resolveApiBaseUrl }) => {
    assert.match(
      resolveApiBaseUrl(undefined, true).configurationError,
      /VITE_API_BASE_URL is required in production/,
    );
    assert.match(
      resolveApiBaseUrl('https://api.example.com/unexpected/path', true).configurationError,
      /must be an HTTP\(S\) API origin/,
    );
    assert.match(
      resolveApiBaseUrl('javascript:alert(1)', true).configurationError,
      /must be an HTTP\(S\) API origin/,
    );
    assert.deepEqual(resolveApiBaseUrl(undefined, false), {});

    const client = createApiClient(resolveApiBaseUrl(undefined, true));
    let adapterCalled = false;
    client.defaults.adapter = async () => {
      adapterCalled = true;
      throw new Error('The adapter should not be reached.');
    };
    return assert.rejects(
      client.get('/api/v1/health'),
      /VITE_API_BASE_URL is required in production/,
    ).then(() => assert.equal(adapterCalled, false));
  });
});
