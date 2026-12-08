import { apiGet, apiPost } from '@/api/client';
import { createMobileAuthApi } from './authApi';

export const mobileAuthApi = createMobileAuthApi(apiPost, apiGet);
