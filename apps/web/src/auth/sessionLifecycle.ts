import axios from 'axios';

export function shouldRefreshSessionOnVisibilityChange(
  previousVisibility: string | null | undefined,
  nextVisibility: string,
): boolean {
  return previousVisibility === 'hidden' && nextVisibility === 'visible';
}

export function shouldClearLocalSessionAfterLogout(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response !== undefined;
}
