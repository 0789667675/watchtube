import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import {
  ShieldAlert,
  ShieldCheck,
  RefreshCw,
  Lock,
  Key,
  CheckCircle2,
} from 'lucide-react';

interface SecurityData {
  activeSecurityPolicies: {
    singleUseInvitationTokens: boolean;
    tokenHashAlgorithm: string;
    tokenExpirationHours: number;
    bcryptRounds: number;
    enforceAccountSuspension: boolean;
    nonObviousAdminUrlsConfigured: boolean;
    mfaFoundationReady: boolean;
  };
  recentStaffAudits: Array<{
    id: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    targetResource: string;
    targetId: string | null;
    outcome: string;
    ipAddress: string | null;
    createdAt: string;
    metadata: any;
  }>;
  totalAuditRecords: number;
  timestamp: string;
}

export const SecurityAccessViewer: React.FC = () => {
  const [data, setData] = useState<SecurityData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    const fetchSecurity = async () => {
      setIsLoading(true);
      setError('');
      try {
        const res = await apiClient.get<SecurityData>('/api/v1/admin/security/access-monitoring');
        if (isCurrent) setData(res.data);
      } catch {
        if (isCurrent) setError('Unable to load security and access monitoring records.');
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchSecurity();
    return () => {
      isCurrent = false;
    };
  }, [refreshKey]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Platform Security & Access Monitoring</h2>
            <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
              <ShieldCheck className="w-3 h-3 text-brand-primary" /> Founder Exclusive
            </span>
          </div>
          <p className="text-sm text-text-muted mt-1">
            Real-time audit monitoring of administrative actions, credential protection, token hashing policies, and access security posture.
          </p>
        </div>
        <button
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Security State
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* Security Policies Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary uppercase">
            <Key className="w-4 h-4 text-brand-primary" /> Staff Invitation Hardening
          </div>
          <ul className="text-xs text-text-muted space-y-1.5 pt-1">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Single-use tokens with atomic acceptance
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Cryptographic SHA-256 token hashing
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Strict 48-hour expiration window
            </li>
          </ul>
        </div>

        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary uppercase">
            <Lock className="w-4 h-4 text-emerald-500" /> Authentication & Secrets
          </div>
          <ul className="text-xs text-text-muted space-y-1.5 pt-1">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Bcrypt (10 salt rounds) password hashing
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              HttpOnly Secure cookie token transport
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Instant suspension enforcement on active sessions
            </li>
          </ul>
        </div>

        <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary uppercase">
            <ShieldAlert className="w-4 h-4 text-blue-500" /> Defense-in-Depth
          </div>
          <ul className="text-xs text-text-muted space-y-1.5 pt-1">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Configurable non-obvious entry URLs
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Server-side deny-by-default RBAC verification
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Automatic PII & credential redaction in audit logs
            </li>
          </ul>
        </div>
      </div>

      {/* Staff Administrative Audit Log Table */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider">
            Recent Staff Administrative Events ({data?.totalAuditRecords ?? 0} total)
          </h3>
        </div>

        <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Staff Actor</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target Resource</th>
                <th className="px-4 py-3">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    Loading security audit events…
                  </td>
                </tr>
              )}

              {!isLoading && (!data || data.recentStaffAudits.length === 0) && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                    No administrative audit events recorded yet.
                  </td>
                </tr>
              )}

              {data?.recentStaffAudits.map((a) => (
                <tr key={a.id} className="hover:bg-surface-subtle/50 transition-colors">
                  <td className="px-4 py-3 text-xs text-text-muted whitespace-nowrap">
                    {new Date(a.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-medium text-text-primary font-mono text-xs">
                    {a.actorEmail}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="px-2 py-0.5 rounded bg-surface-subtle font-mono text-text-secondary">
                      {a.actorRole}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-text-primary text-xs">
                    {a.action}
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted font-mono">
                    {a.targetResource} {a.targetId ? `(${a.targetId.slice(0, 8)}…)` : ''}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        a.outcome === 'SUCCESS'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                      }`}
                    >
                      {a.outcome}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
