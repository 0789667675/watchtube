"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LoginThrottle = void 0;
exports.hashAuthToken = hashAuthToken;
exports.createAuthToken = createAuthToken;
const crypto_1 = require("crypto");
function hashAuthToken(token) {
    return (0, crypto_1.createHash)('sha256').update(token).digest('hex');
}
function createAuthToken(bytes = 32) {
    return (0, crypto_1.randomBytes)(bytes).toString('base64url');
}
class LoginThrottle {
    failures = new Map();
    maxFailures;
    windowMs;
    now;
    constructor(options = {}) {
        this.maxFailures = options.maxFailures ?? 5;
        this.windowMs = options.windowMs ?? 15 * 60 * 1000;
        this.now = options.now ?? Date.now;
    }
    key(address, email) {
        return `${address}:${email.trim().toLowerCase()}`;
    }
    getRetryAfterSeconds(address, email) {
        const key = this.key(address, email);
        const state = this.failures.get(key);
        if (!state)
            return 0;
        const remaining = state.blockedUntil - this.now();
        if (remaining <= 0) {
            this.failures.delete(key);
            return 0;
        }
        return Math.ceil(remaining / 1000);
    }
    recordFailure(address, email) {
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
    recordSuccess(address, email) {
        this.failures.delete(this.key(address, email));
    }
}
exports.LoginThrottle = LoginThrottle;
