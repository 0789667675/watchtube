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
    await run(vite);
  } finally {
    await vite.close();
  }
}

test('current-user responses require a valid identity and channel profile', async () => {
  await withVite(async (vite) => {
    const { isAuthUser } = await vite.ssrLoadModule('/src/auth/authTypes.ts');
    const user = {
      id: 'user-1',
      email: 'creator@example.test',
      role: 'CREATOR',
      status: 'GOOD_STANDING',
      channels: [{
        id: 'channel-1',
        name: 'Creator',
        handle: 'creator',
        avatarUrl: 'https://cdn.example.test/avatar.webp',
        bannerUrl: null,
        description: null,
      }],
    };

    assert.equal(isAuthUser(user), true);
    assert.equal(
      isAuthUser({
        ...user,
        role: 'ADMIN',
        positionNumber: 1,
        assignment: 'Trust and Safety',
        permissions: ['trust.review'],
      }),
      true,
    );
    assert.equal(
      isAuthUser({
        ...user,
        role: 'VIEWER',
        positionNumber: null,
        assignment: null,
        permissions: [],
      }),
      true,
    );
    assert.equal(isAuthUser({ ...user, channels: [{ id: 'channel-1' }] }), false);
    assert.equal(isAuthUser({ ...user, role: 'UNKNOWN' }), false);
  });
});

test('API requests keep cookie credentials and notify shared auth when sessions expire', async () => {
  await withVite(async (vite) => {
    const { apiClient, subscribeToUnauthorized } = await vite.ssrLoadModule('/src/api/apiClient.ts');
    assert.equal(apiClient.defaults.withCredentials, true);

    let unauthorizedCount = 0;
    const unsubscribe = subscribeToUnauthorized(() => {
      unauthorizedCount += 1;
    });
    const previousAdapter = apiClient.defaults.adapter;
    apiClient.defaults.adapter = async (config) => {
      const error = new Error('Unauthorized');
      Object.assign(error, {
        isAxiosError: true,
        config,
        response: { status: 401, data: { error: 'Unauthorized' }, config },
      });
      throw error;
    };

    try {
      await assert.rejects(apiClient.get('/api/v1/feed/subscriptions'));
      assert.equal(unauthorizedCount, 1);
      await assert.rejects(apiClient.get('/api/v1/auth/me'));
      assert.equal(unauthorizedCount, 2);
      await assert.rejects(apiClient.post('/api/v1/auth/login', {}));
      assert.equal(unauthorizedCount, 2);
    } finally {
      apiClient.defaults.adapter = previousAdapter;
      unsubscribe();
    }
  });
});

test('authentication API calls match registration, session, reset, and verification contracts', async () => {
  await withVite(async (vite) => {
    const { createAuthApi } = await vite.ssrLoadModule('/src/auth/authApi.ts');
    const calls = [];
    const responses = {
      '/api/v1/auth/register': { id: 'user-1', email: 'person@example.test' },
      '/api/v1/auth/login': { success: true },
      '/api/v1/auth/logout': { success: true },
      '/api/v1/auth/me': { id: 'user-1', email: 'person@example.test', channels: [] },
      '/api/v1/auth/password-reset/request': { success: true, message: 'If an account exists, instructions may be sent.' },
      '/api/v1/auth/password-reset/confirm': { success: true },
      '/api/v1/auth/email-verification/request': { success: true, alreadyVerified: false, message: 'Verification requested.' },
      '/api/v1/auth/email-verification/confirm': { success: true },
    };
    const client = {
      get: async (url, config) => {
        calls.push({ method: 'get', url, config });
        return { data: responses[url] };
      },
      post: async (url, body) => {
        calls.push({ method: 'post', url, body });
        return { data: responses[url] };
      },
    };
    const auth = createAuthApi(client);

    assert.deepEqual(await auth.register('person@example.test', 'password-123'), {
      id: 'user-1',
      email: 'person@example.test',
    });
    await auth.login('person@example.test', 'password-123');
    assert.deepEqual(await auth.currentUser(), responses['/api/v1/auth/me']);
    await auth.logout();
    await auth.requestPasswordReset('person@example.test');
    await auth.confirmPasswordReset('a'.repeat(32), 'new-password-123');
    assert.deepEqual(await auth.requestEmailVerification(), {
      success: true,
      alreadyVerified: false,
      message: 'Verification requested.',
    });
    await auth.confirmEmailVerification('b'.repeat(32));

    assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
      ['post', '/api/v1/auth/register'],
      ['post', '/api/v1/auth/login'],
      ['get', '/api/v1/auth/me'],
      ['post', '/api/v1/auth/logout'],
      ['post', '/api/v1/auth/password-reset/request'],
      ['post', '/api/v1/auth/password-reset/confirm'],
      ['post', '/api/v1/auth/email-verification/request'],
      ['post', '/api/v1/auth/email-verification/confirm'],
    ]);
    assert.deepEqual(calls[4].body, { email: 'person@example.test' });
    assert.deepEqual(calls[5].body, { token: 'a'.repeat(32), password: 'new-password-123' });
    assert.deepEqual(calls[7].body, { token: 'b'.repeat(32) });
  });
});

test('authentication API rejects malformed acknowledgements and verification payloads', async () => {
  await withVite(async (vite) => {
    const { createAuthApi } = await vite.ssrLoadModule('/src/auth/authApi.ts');
    const client = {
      get: async () => ({ data: null }),
      post: async (url) => ({
        data: url.endsWith('/register')
          ? { id: 'user-1' }
          : url.endsWith('/email-verification/request')
            ? { success: true, alreadyVerified: 'yes' }
            : { success: false },
      }),
    };
    const auth = createAuthApi(client);
    await assert.rejects(() => auth.register('person@example.test', 'password-123'), /invalid registration response/);
    await assert.rejects(() => auth.login('person@example.test', 'password-123'), /did not confirm sign-in/);
    await assert.rejects(() => auth.requestEmailVerification(), /invalid email verification response/);
  });
});

test('web auth session lifecycle refreshes on foreground and clears local state after an API logout response', async () => {
  await withVite(async (vite) => {
    const {
      shouldClearLocalSessionAfterLogout,
      shouldRefreshSessionOnVisibilityChange,
    } = await vite.ssrLoadModule('/src/auth/sessionLifecycle.ts');
    const responseError = Object.assign(new Error('session store unavailable'), {
      isAxiosError: true,
      response: { status: 503 },
    });
    const networkError = Object.assign(new Error('network unavailable'), {
      isAxiosError: true,
      code: 'ERR_NETWORK',
    });

    assert.equal(shouldRefreshSessionOnVisibilityChange('hidden', 'visible'), true);
    assert.equal(shouldRefreshSessionOnVisibilityChange('visible', 'visible'), false);
    assert.equal(shouldClearLocalSessionAfterLogout(responseError), true);
    assert.equal(shouldClearLocalSessionAfterLogout(networkError), false);
  });
});
