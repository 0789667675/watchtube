import type { AxiosInstance } from 'axios';
import { apiClient } from '../api/apiClient';

type AuthApiClient = Pick<AxiosInstance, 'get' | 'post'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSuccess(value: unknown, action: string): Record<string, unknown> {
  if (!isRecord(value) || value.success !== true) {
    throw new Error(`The API did not confirm ${action}.`);
  }
  return value;
}

export function createAuthApi(client: AuthApiClient = apiClient) {
  return {
    async register(email: string, password: string) {
      const { data } = await client.post<unknown>('/api/v1/auth/register', { email, password });
      if (!isRecord(data) || typeof data.id !== 'string' || typeof data.email !== 'string') {
        throw new Error('The API returned an invalid registration response.');
      }
      return { id: data.id, email: data.email };
    },
    async login(email: string, password: string) {
      const { data } = await client.post<unknown>('/api/v1/auth/login', { email, password });
      assertSuccess(data, 'sign-in');
    },
    async logout() {
      const { data } = await client.post<unknown>('/api/v1/auth/logout');
      assertSuccess(data, 'sign-out');
    },
    async currentUser(signal?: AbortSignal) {
      const { data } = await client.get<unknown>('/api/v1/auth/me', { signal });
      return data;
    },
    async requestPasswordReset(email: string) {
      const { data } = await client.post<unknown>('/api/v1/auth/password-reset/request', { email });
      assertSuccess(data, 'password reset request');
      return data;
    },
    async confirmPasswordReset(token: string, password: string) {
      const { data } = await client.post<unknown>('/api/v1/auth/password-reset/confirm', { token, password });
      assertSuccess(data, 'password reset');
    },
    async requestEmailVerification() {
      const { data } = await client.post<unknown>('/api/v1/auth/email-verification/request');
      const response = assertSuccess(data, 'email verification request');
      if (response.alreadyVerified !== undefined && typeof response.alreadyVerified !== 'boolean') {
        throw new Error('The API returned an invalid email verification response.');
      }
      if (response.message !== undefined && typeof response.message !== 'string') {
        throw new Error('The API returned an invalid email verification response.');
      }
      return {
        success: true as const,
        ...(typeof response.alreadyVerified === 'boolean' ? { alreadyVerified: response.alreadyVerified } : {}),
        ...(typeof response.message === 'string' ? { message: response.message } : {}),
      };
    },
    async confirmEmailVerification(token: string) {
      const { data } = await client.post<unknown>('/api/v1/auth/email-verification/confirm', { token });
      assertSuccess(data, 'email verification');
    },
  };
}

export const authApi = createAuthApi();
