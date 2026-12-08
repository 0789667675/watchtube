import { isAxiosError } from 'axios';

export function shouldRefreshSessionOnForeground(
  previousState: string | null | undefined,
  nextState: string,
): boolean {
  return previousState !== null
    && previousState !== undefined
    && previousState !== 'active'
    && nextState === 'active';
}

export function shouldClearLocalSessionAfterLogout(error: unknown): boolean {
  return isAxiosError(error) && error.response !== undefined;
}
