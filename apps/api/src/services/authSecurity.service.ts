import { createHash, randomBytes } from 'crypto';

export function hashAuthToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createAuthToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export interface LoginThrottleOptions {
  maxFailures?: number;
  windowMs?: number;
  now?: () => number;
}

interface FailureWindow {
  failures: number;
  blockedUntil: number;
  windowStartedAt: number;
}

export class LoginThrottle {
  private readonly failures = new Map<string, FailureWindow>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: LoginThrottleOptions = {}) {
    this.maxFailures = options.maxFailures ?? 5;
    this.windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  key(address: string, email: string): string {
    return `${address}:${email.trim().toLowerCase()}`;
  }

  getRetryAfterSeconds(address: string, email: string): number {
    const key = this.key(address, email);
    const state = this.failures.get(key);
    if (!state) return 0;
    const remaining = state.blockedUntil - this.now();
    if (remaining <= 0) {
      this.failures.delete(key);
      return 0;
    }
    return Math.ceil(remaining / 1000);
  }

  recordFailure(address: string, email: string): number {
    const key = this.key(address, email);
    const now = this.now();
    const current = this.failures.get(key);
    const state = current
      && (now - current.windowStartedAt < this.windowMs || current.blockedUntil > now)
      ? current
      : { failures: 0, blockedUntil: 0, windowStartedAt: now };
    state.failures += 1;
    if (state.failures >= this.maxFailures) {
      state.blockedUntil = now + this.windowMs;
    }
    this.failures.set(key, state);
    return state.failures >= this.maxFailures
      ? Math.ceil((state.blockedUntil - now) / 1000)
      : 0;
  }

  recordSuccess(address: string, email: string): void {
    this.failures.delete(this.key(address, email));
  }
}
