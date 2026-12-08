import React, { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiClient, getApiErrorMessage } from '../../../api/apiClient';
import { useAuth } from '../../../auth/useAuth';
import {
  CheckCircle2,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface FounderSession {
  id: string;
  userAgent: string | null;
  lastUsedAt: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

interface FounderAccountSecurityProps {
  onLogout: () => void | Promise<void>;
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString();
}

export const FounderAccountSecurity: React.FC<FounderAccountSecurityProps> = ({ onLogout }) => {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const [sessions, setSessions] = useState<FounderSession[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const loadSessions = useCallback(async () => {
    setIsLoadingSessions(true);
    setSessionError('');
    try {
      const response = await apiClient.get<{ sessions: FounderSession[] }>('/api/v1/auth/sessions');
      setSessions(response.data.sessions);
    } catch (error) {
      setSessionError(getApiErrorMessage(error, 'Active sessions could not be loaded.'));
    } finally {
      setIsLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const revokeSession = async (sessionId: string) => {
    setPendingSessionId(sessionId);
    setSessionError('');
    setNotice('');
    try {
      await apiClient.post(`/api/v1/auth/sessions/${sessionId}/revoke`);
      setNotice('The selected Founder session was revoked.');
      await loadSessions();
    } catch (error) {
      setSessionError(getApiErrorMessage(error, 'The Founder session could not be revoked.'));
    } finally {
      setPendingSessionId(null);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError('');
    setNotice('');
    if (newPassword.length < 12) {
      setPasswordError('Use a new Founder password of at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new password confirmation does not match.');
      return;
    }
    setIsChangingPassword(true);
    try {
      await apiClient.post('/api/v1/auth/change-password', {
        currentPassword,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordChanged(true);
      setSessions([]);
    } catch (error) {
      setPasswordError(getApiErrorMessage(error, 'The Founder password could not be changed.'));
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-text-primary">
          <ShieldCheck className="h-5 w-5 text-brand-cyan" /> Founder Account &amp; Session Security
        </h2>
        <p className="mt-1 text-xs text-text-muted">
          The Founder identity is the only account authorized for this portal. Review active devices,
          revoke sessions, rotate the password, or sign out of this session.
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-control border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {notice}
        </div>
      )}

      <div className="rounded-card border border-border-dark bg-surface-subtle p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Signed in as</div>
            <div className="mt-1 text-sm font-bold text-text-primary">{user?.email || 'Founder account'}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <span className="rounded-full border border-brand-cyan/30 bg-brand-cyan/10 px-2 py-0.5 font-semibold text-brand-cyan">
                SUPER_ADMIN
              </span>
              <span>Status: {user?.status || 'unknown'}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center justify-center gap-2 rounded-control border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20"
          >
            <LogOut className="h-4 w-4" /> Sign out of Founder Portal
          </button>
        </div>
      </div>

      <div className="rounded-card border border-border-dark bg-surface-subtle p-5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <Laptop className="h-4 w-4 text-brand-cyan" /> Active sessions
          </h3>
          <button
            type="button"
            onClick={() => void loadSessions()}
            disabled={isLoadingSessions}
            className="inline-flex items-center gap-1.5 rounded-control border border-border-dark px-2.5 py-1.5 text-[11px] font-medium text-text-secondary transition hover:bg-surface-raised disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${isLoadingSessions ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        {sessionError && (
          <div role="alert" className="mt-3 rounded-control border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
            {sessionError}
          </div>
        )}

        <div className="mt-3 space-y-2">
          {isLoadingSessions && sessions.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-muted">Loading active sessions…</p>
          ) : sessions.length === 0 ? (
            <p className="py-6 text-center text-xs italic text-text-muted">No active sessions are recorded.</p>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-col gap-3 rounded-control border border-border-dark bg-surface-dark p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-xs font-semibold text-text-primary">
                      {session.userAgent || 'Unknown device'}
                    </span>
                    {session.isCurrent && (
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                        THIS SESSION
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-muted">
                    <span>Signed in {formatDate(session.createdAt)}</span>
                    <span>Last used {formatDate(session.lastUsedAt)}</span>
                    <span>Expires {formatDate(session.expiresAt)}</span>
                  </div>
                </div>
                {!session.isCurrent && (
                  <button
                    type="button"
                    onClick={() => void revokeSession(session.id)}
                    disabled={pendingSessionId !== null}
                    className="inline-flex items-center justify-center gap-1.5 rounded-control border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Revoke
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-card border border-border-dark bg-surface-subtle p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
          <KeyRound className="h-4 w-4 text-brand-cyan" /> Rotate Founder password
        </h3>
        <p className="mt-1 text-xs text-text-muted">
          Changing the Founder password revokes every active Founder session, including this one.
        </p>

        {passwordChanged ? (
          <div className="mt-4 space-y-3 rounded-control border border-emerald-500/30 bg-emerald-500/10 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Password changed and sessions revoked.
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="rounded-control bg-brand-action px-4 py-2 text-xs font-bold text-brand-foreground transition hover:bg-brand-action-hover"
            >
              Return to Founder sign-in
            </button>
          </div>
        ) : (
          <form onSubmit={changePassword} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block text-xs font-medium text-text-secondary">
              Current password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-surface-dark px-3 py-2 text-sm text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>
            <label className="block text-xs font-medium text-text-secondary">
              New password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-surface-dark px-3 py-2 text-sm text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>
            <label className="block text-xs font-medium text-text-secondary">
              Confirm new password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-surface-dark px-3 py-2 text-sm text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>
            {passwordError && (
              <div role="alert" className="rounded-control border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300 md:col-span-3">
                {passwordError}
              </div>
            )}
            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={isChangingPassword}
                className="inline-flex items-center gap-2 rounded-control bg-brand-action px-4 py-2 text-xs font-bold text-brand-foreground transition hover:bg-brand-action-hover disabled:opacity-60"
              >
                <KeyRound className="h-4 w-4" />
                {isChangingPassword ? 'Changing password…' : 'Change Founder password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
