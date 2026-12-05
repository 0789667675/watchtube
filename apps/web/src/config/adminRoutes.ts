/**
 * WatchTube Administrative Entry Route Configuration
 *
 * Configures distinct, non-obvious entry paths for SUPER_ADMIN, ADMIN, and future MODERATORS.
 *
 * Security Rationale:
 * While obscurity alone is not security, non-obvious entry URLs reduce automated credential stuffing
 * and malicious reconnaissance targeting predictable paths like /admin.
 *
 * When paired with server-side authentication, role guards, and explicit RBAC permission checks,
 * non-obvious entry paths provide defense-in-depth across the platform.
 */

export const ADMIN_ROUTES = {
  // Founder / CEO Portal: Executive overview, platform operations, and exclusive financial oversight
  FOUNDER_PORTAL: (import.meta.env?.VITE_FOUNDER_PORTAL_PATH as string) || '/x7K2mN9pQ4vL8sR3wZ6cT1yH',

  // Partner Administrators Portal: Shared creator support, WTP reviews, community operations, task management
  PARTNER_ADMIN_PORTAL: (import.meta.env?.VITE_ADMIN_PORTAL_PATH as string) || '/b4D8nK1vF7jQ2xM6cR9tW3pL',

  // Future Operational Moderator Portal: Scoped content queues, report reviews
  MODERATOR_PORTAL: (import.meta.env?.VITE_MODERATOR_PORTAL_PATH as string) || '/k8H3qV7mX2sP9nC4zL6wT1rB',

  // No generic administrative entry point is registered.
  GENERIC_ADMIN: '/auth/login',
} as const;
