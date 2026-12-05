import React from 'react';
import { useAuth } from '../../../auth/useAuth';
import {
  UserCheck,
  Lock,
  Key,
  Shield,
  CheckCircle2,
} from 'lucide-react';

export const MyAccountSecurity: React.FC = () => {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-text-primary">Staff Account &amp; Security Profile</h2>
        <p className="text-sm text-text-muted mt-1">
          Review your assigned administrative position, operational permissions matrix, and account authentication posture.
        </p>
      </div>

      {/* Position Identity Card */}
      <div className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border-light dark:border-border-dark pb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-brand-primary/10 flex items-center justify-center text-brand-primary font-bold text-lg">
              <UserCheck className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-text-primary">
                Partner Administrator Position #{user?.positionNumber ?? '—'}
              </h3>
              <div className="text-xs text-text-muted font-mono">{user?.email}</div>
              <div className="text-xs text-text-secondary font-medium mt-0.5">
                Assignment: {user?.assignment || 'Creator Support & Platform Operations'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
              Role: {user?.role || 'ADMIN'}
            </span>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              Standing: {user?.status || 'GOOD_STANDING'}
            </span>
          </div>
        </div>

        {/* Granted Permissions List */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
            <Key className="w-4 h-4 text-brand-primary" /> Active Operational Permissions
          </h4>
          <p className="text-xs text-text-muted">
            The following capabilities are granted to your position for everyday creator support and operational maintenance:
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {(user?.permissions && user.permissions.length > 0 ? user.permissions : [
              'creator_support.view',
              'creator_support.manage',
              'creator_support.assign',
              'creator_support.resolve',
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
            ]).map((perm) => (
              <span
                key={perm}
                className="px-2.5 py-1 rounded text-xs font-mono bg-surface-subtle text-text-primary border border-border-light dark:border-border-dark flex items-center gap-1"
              >
                <CheckCircle2 className="w-3 h-3 text-emerald-500" /> {perm}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Security Policies & Responsibilities */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-2">
          <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-emerald-500" /> Operational Security Protocols
          </h4>
          <ul className="text-xs text-text-muted space-y-2 pt-1">
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
              <span>
                <strong>Never share credentials:</strong> Each administrator has a unique account bound to their assigned position.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
              <span>
                <strong>Audited Actions:</strong> Every status update, note, reassignment, and review is permanently recorded in the audit log.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
              <span>
                <strong>Session Protection:</strong> Inactive sessions time out automatically. Suspension of a position immediately blocks access.
              </span>
            </li>
          </ul>
        </div>

        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-2">
          <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-amber-500" /> Financial Separation of Duties
          </h4>
          <ul className="text-xs text-text-muted space-y-2 pt-1">
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
              <span>
                <strong>Founder Financial Oversight:</strong> Creator wallet balances, provider settlements, and disbursement approvals are strictly founder-managed.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
              <span>
                <strong>Creator Payment Inquiries:</strong> When assisting creators with payment inquiries, collect evidence and escalate to SUPER_ADMIN.
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
