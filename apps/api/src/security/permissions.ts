/**
 * WatchTube Platform Permissions Matrix
 *
 * Defines scoped, backend-enforced permissions for SUPER_ADMIN, ADMIN partners, and MODERATORS.
 *
 * Financial authority is exclusive to the SUPER_ADMIN. Partner ADMINs receive a closed
 * allowlist of operational permissions; they never inherit owner-only or financial scopes,
 * wildcard grants, or permissions from an inactive position.
 */

// Base permissions granted to all three ADMIN positions for everyday operational and creator-support work.
export const BASE_ADMIN_PERMISSIONS = [
  'creator_support.view',
  'creator_support.manage',
  'creator_support.assign',
  'creator_support.resolve',
  'creator_support.escalate',
  'creators.view',
  'creators.support',
  'users.view',
  'users.support',
  'content.review',
  'reports.view',
  'reports.resolve',
  'community.moderate',
  'platform.view_health',
  'audit.view_operational',
  'approvals.create',
  'tasks.view',
  'tasks.manage',
] as const;

// Additional permissions that may be individually granted to an ADMIN position by the SUPER_ADMIN.
// This is a closed allowlist. Financial intelligence, creator financial records, payout execution,
// payment secrets, provider credentials, and staff-management scopes are NEVER listable here.
export const CONFIGURABLE_ADMIN_PERMISSIONS = [
  'monetization.view',
  'subscriptions.view',
  'content.takedown',
  'community.manage_strikes',
  'users.suspend',
  'platform.manage_cache',
] as const;

// Owner-only permissions strictly reserved for the SUPER_ADMIN (CEO/Founder).
// These can NEVER be granted to or executed by ordinary ADMIN accounts under any circumstances.
export const OWNER_ONLY_PERMISSIONS = [
  'admins.manage',
  'admins.invite',
  'admins.revoke',
  'admins.suspend',
  'admins.assign_permissions',
  'company.view_overview',
  'company.manage_settings',
  'finance.view_company_revenue',
  'finance.view_expenses',
  'finance.manage_payouts',
  'finance.reconcile',
  'finance.settlements_manage',
  'finance.creator_financial_view',
  'finance.creator_support_view',
  'payments.execute',
  'payments.configure',
  'payments.secrets.manage',
  'monetization.manage_providers',
  'monetization.manage_provider_credentials',
  'monetization.configure_rates',
  'security.manage_policies',
  'audit.view_all',
  'approvals.review',
] as const;

export const ADMIN_GRANTABLE_PERMISSIONS = [
  ...BASE_ADMIN_PERMISSIONS,
  ...CONFIGURABLE_ADMIN_PERMISSIONS,
] as const;

export type Permission =
  | typeof BASE_ADMIN_PERMISSIONS[number]
  | typeof CONFIGURABLE_ADMIN_PERMISSIONS[number]
  | typeof OWNER_ONLY_PERMISSIONS[number]
  | string;

export interface PermissionCheckUser {
  role: string;
  status: string;
  permissions?: string[];
  positionStatus?: string;
  moderatorStatus?: string;
}

const OWNER_ONLY_SET = new Set<string>(OWNER_ONLY_PERMISSIONS);
const ADMIN_GRANTABLE_SET = new Set<string>(ADMIN_GRANTABLE_PERMISSIONS);
const FINANCE_NAMESPACE = 'finance.';
const PAYMENT_NAMESPACE = 'payments.';
const OWNER_NAMESPACES = ['admins.', 'company.', 'security.', 'audit.view_all'];

function targetsOwnerAuthority(permission: string): boolean {
  return OWNER_ONLY_SET.has(permission)
    || permission.startsWith(FINANCE_NAMESPACE)
    || permission.startsWith(PAYMENT_NAMESPACE)
    || OWNER_NAMESPACES.some((namespace) => (
      namespace.endsWith('.') ? permission.startsWith(namespace) : permission === namespace
    ))
    || permission === '*';
}

/**
 * Normalizes and validates the only permissions that may be stored for a partner ADMIN.
 * Owner-only, financial, payment, wildcard, and unknown values are rejected.
 */
export function sanitizeAdminPermissions(requested: readonly string[]): string[] {
  const permissions = [...new Set(requested.map((permission) => permission.trim()).filter(Boolean))];
  const rejected = permissions.filter((permission) => (
    !ADMIN_GRANTABLE_SET.has(permission) || targetsOwnerAuthority(permission)
  ));
  if (rejected.length > 0) {
    throw new Error(`Unsupported or owner-only ADMIN permissions requested: ${rejected.join(', ')}`);
  }
  return permissions;
}

/**
 * Validates whether an authenticated user has the required permission.
 * Strictly enforces owner protection and account/position standing.
 *
 * Partner ADMIN authorization is fail-closed: an occupied AdminPosition, an allowlisted
 * permission, and no owner/financial scope. Wildcards never grant access.
 */
export function hasPermission(
  user: PermissionCheckUser,
  requiredPermission: Permission,
): boolean {
  if (!user || !user.role) return false;

  // Suspended or restricted accounts cannot perform privileged operations
  if (user.status === 'SUSPENDED' || user.status === 'RESTRICTED') {
    return false;
  }

  // SUPER_ADMIN (CEO/Owner) has full, comprehensive authority across the entire platform
  if (user.role === 'SUPER_ADMIN') {
    return true;
  }

  // If the required permission is strictly owner-only, reject any non-SUPER_ADMIN
  if (targetsOwnerAuthority(requiredPermission)) {
    return false;
  }

  // ADMIN accounts receive base creator-support permissions and explicitly allowlisted permissions
  if (user.role === 'ADMIN') {
    // Missing, vacant, revoked, or suspended positions grant no administrative authority.
    if (user.positionStatus !== 'OCCUPIED') {
      return false;
    }

    if (!ADMIN_GRANTABLE_SET.has(requiredPermission)) {
      return false;
    }

    if ((BASE_ADMIN_PERMISSIONS as readonly string[]).includes(requiredPermission)) {
      return true;
    }

    return (user.permissions ?? []).includes(requiredPermission);
  }

  // MODERATORS: only explicit scoped permissions from an active profile
  if (user.role === 'MODERATOR') {
    if (user.moderatorStatus !== 'ACTIVE') {
      return false;
    }
    const assigned = user.permissions ?? [];
    return assigned.includes(requiredPermission);
  }

  return false;
}
