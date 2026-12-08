type AuthPost = <T>(path: string, body?: unknown) => Promise<T>;
type AuthGet = <T>(path: string) => Promise<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSuccess(value: unknown, action: string): void {
  if (!isRecord(value) || value.success !== true) {
    throw new Error(`The API did not confirm ${action}.`);
  }
}

function assertAuthSuccess(value: unknown, action: 'sign-in' | 'sign-out' | 'register'): void {
  if (
    !isRecord(value)
    || (action === 'register'
      ? typeof value.id !== 'string' || typeof value.email !== 'string'
      : value.success !== true)
  ) {
    throw new Error(`The API did not confirm ${action}.`);
  }
}

export function createMobileAuthApi(post: AuthPost, get: AuthGet) {
  return {
    async register(email: string, password: string) {
      const response = await post<unknown>('/auth/register', { email, password });
      assertAuthSuccess(response, 'register');
      return response;
    },
    async signIn(email: string, password: string) {
      const response = await post<unknown>('/auth/login', { email, password });
      assertAuthSuccess(response, 'sign-in');
    },
    async signOut() {
      const response = await post<unknown>('/auth/logout');
      assertAuthSuccess(response, 'sign-out');
    },
    currentUser() {
      return get<unknown>('/auth/me');
    },
    async requestPasswordReset(email: string) {
      const response = await post<unknown>('/auth/password-reset/request', { email });
      assertSuccess(response, 'password reset request');
    },
    async confirmPasswordReset(token: string, password: string) {
      const response = await post<unknown>('/auth/password-reset/confirm', { token, password });
      assertSuccess(response, 'password reset');
    },
    async requestEmailVerification() {
      const response = await post<unknown>('/auth/email-verification/request');
      assertSuccess(response, 'email verification request');
      if (
        !isRecord(response)
        || (response.alreadyVerified !== undefined && typeof response.alreadyVerified !== 'boolean')
        || (response.message !== undefined && typeof response.message !== 'string')
      ) {
        throw new Error('The API returned an invalid email verification response.');
      }
      return {
        alreadyVerified: response.alreadyVerified === true,
        message: typeof response.message === 'string' ? response.message : undefined,
      };
    },
    async confirmEmailVerification(token: string) {
      const response = await post<unknown>('/auth/email-verification/confirm', { token });
      assertSuccess(response, 'email verification');
    },
  };
}
