"use strict";
/**
 * Centralized Administrative Entry URL Configuration
 *
 * Configures distinct, non-obvious entry paths for SUPER_ADMIN, ADMIN, and future MODERATORS.
 *
 * Security Rationale:
 * While obscurity alone is never a substitute for real authentication and authorization,
 * non-obvious entry URLs significantly reduce automated credential stuffing, brute force scans,
 * and malicious reconnaissance targeting predictable paths like /admin.
 *
 * When coupled with real server-side JWT authentication, explicit RBAC permission checks,
 * atomic session revocation, and audit logging, configurable entry paths provide robust defense-in-depth.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ADMIN_URL_CONFIG = void 0;
exports.ADMIN_URL_CONFIG = {
    // Founder / CEO Portal: Full executive, platform operations, and exclusive financial oversight
    FOUNDER_PORTAL_PATH: process.env.FOUNDER_PORTAL_PATH || '/x7K2mN9pQ4vL8sR3wZ6cT1yH',
    // Partner Administrators Portal: Shared creator support, WTP reviews, community operations, tasks
    ADMIN_PORTAL_PATH: process.env.ADMIN_PORTAL_PATH || '/b4D8nK1vF7jQ2xM6cR9tW3pL',
    // Future Operational Moderator Portal: Scoped content queues, report reviews
    MODERATOR_PORTAL_PATH: process.env.MODERATOR_PORTAL_PATH || '/k8H3qV7mX2sP9nC4zL6wT1rB',
    // No generic administrative entry point is registered.
    GENERIC_ADMIN_PATH: '/auth/login',
};
