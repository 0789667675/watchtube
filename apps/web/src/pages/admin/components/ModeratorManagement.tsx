import React, { useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '../../../api/apiClient';

type ModeratorPermission = 'moderation.reports.view' | 'moderation.reports.resolve';

interface Moderator {
  id: string;
  userId: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  assignment: string;
  responsibilities: string[];
  permissions: ModeratorPermission[];
  createdAt: string;
  user: {
    id: string;
    email: string;
    status: string;
    _count: { assignedModeratorReports: number };
  };
}

interface ModeratorInvitation {
  id: string;
  email: string;
  assignment: string;
  responsibilities: string[];
  permissions: ModeratorPermission[];
  status: string;
  expiresAt: string;
}

interface ModeratorAuditEvent {
  action: string;
  createdAt: string;
  actor: { email: string };
  metadata: unknown;
}

const PERMISSIONS: { id: ModeratorPermission; label: string }[] = [
  { id: 'moderation.reports.view', label: 'View reports assigned to this moderator' },
  { id: 'moderation.reports.resolve', label: 'Resolve or dismiss assigned reports' },
];

export const ModeratorManagement: React.FC = () => {
  const [moderators, setModerators] = useState<Moderator[]>([]);
  const [invitations, setInvitations] = useState<ModeratorInvitation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [email, setEmail] = useState('');
  const [assignment, setAssignment] = useState('');
  const [responsibilitiesText, setResponsibilitiesText] = useState('');
  const [permissions, setPermissions] = useState<ModeratorPermission[]>(['moderation.reports.view']);
  const [inviteLink, setInviteLink] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [reportIdsText, setReportIdsText] = useState('');
  const [auditUserId, setAuditUserId] = useState('');
  const [auditEvents, setAuditEvents] = useState<ModeratorAuditEvent[]>([]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError('');
      try {
        const response = await apiClient.get<{ moderators: Moderator[]; invitations: ModeratorInvitation[] }>(
          '/api/v1/admin/management/moderators',
        );
        if (active) {
          setModerators(response.data.moderators);
          setInvitations(response.data.invitations);
        }
      } catch (requestError: any) {
        if (active) setError(requestError.response?.data?.error || 'Unable to load Moderator accounts.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [refreshKey]);

  const parseResponsibilities = (value: string) =>
    value.split(',').map((item) => item.trim()).filter(Boolean);

  const createInvitation = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      const response = await apiClient.post<{ inviteToken: string }>('/api/v1/admin/management/moderators/invitations', {
        email: email.trim(),
        assignment: assignment.trim(),
        responsibilities: parseResponsibilities(responsibilitiesText),
        permissions,
      });
      setInviteLink(`${window.location.origin}/auth/accept-moderator-invite?token=${encodeURIComponent(response.data.inviteToken)}`);
      setRefreshKey((key) => key + 1);
    } catch (requestError: any) {
      setError(requestError.response?.data?.error || 'Unable to create moderator invitation.');
    }
  };

  const submit = async (path: string, method: 'post' | 'patch' | 'put', data?: unknown) => {
    setError('');
    try {
      await apiClient[method](path, data);
      setRefreshKey((key) => key + 1);
    } catch (requestError: any) {
      setError(requestError.response?.data?.error || 'The Moderator management request failed.');
    }
  };

  const updateAssignment = (moderator: Moderator) => {
    const nextAssignment = window.prompt('Responsibility assignment', moderator.assignment);
    if (nextAssignment === null) return;
    const nextResponsibilities = window.prompt(
      'Comma-separated responsibilities',
      moderator.responsibilities.join(', '),
    );
    if (nextResponsibilities === null) return;
    void submit(`/api/v1/admin/management/moderators/${moderator.userId}/assignment`, 'patch', {
      assignment: nextAssignment,
      responsibilities: parseResponsibilities(nextResponsibilities),
    });
  };

  const updatePermissions = (moderator: Moderator) => {
    const selected = window.prompt(
      'Enter allowed permission IDs, comma-separated (available: moderation.reports.view, moderation.reports.resolve)',
      moderator.permissions.join(', '),
    );
    if (selected === null) return;
    void submit(`/api/v1/admin/management/moderators/${moderator.userId}/permissions`, 'patch', {
      permissions: parseResponsibilities(selected),
    });
  };

  const assignWorkload = async () => {
    if (!selectedUserId) return;
    const reportIds = parseResponsibilities(reportIdsText);
    await submit(`/api/v1/admin/management/moderators/${selectedUserId}/workload`, 'put', { reportIds });
  };

  const showAudit = async (userId: string) => {
    setAuditUserId(userId);
    setAuditEvents([]);
    setError('');
    try {
      const response = await apiClient.get<ModeratorAuditEvent[]>(
        `/api/v1/admin/management/moderators/${userId}/audit`,
      );
      setAuditEvents(response.data);
    } catch (requestError: any) {
      setError(requestError.response?.data?.error || 'Unable to load Moderator audit history.');
    }
  };

  if (isLoading) return <p className="py-8 text-center text-sm text-text-muted">Loading Moderator accounts…</p>;

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-xl font-bold">Founder-Only Moderator Management</h2>
        <p className="mt-1 text-xs text-text-muted">
          This lifecycle is separate from the three fixed ADMIN partner positions. Moderators can only access
          explicitly granted report actions and reports assigned to them.
        </p>
      </header>

      {error && <div role="alert" className="rounded border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">{error}</div>}

      {inviteLink && (
        <section className="space-y-2 rounded border border-amber-500/30 bg-amber-500/10 p-4">
          <h3 className="text-sm font-semibold">One-time moderator activation link</h3>
          <p className="text-xs text-text-muted">Provide privately. It expires in 48 hours and is not stored in audit records.</p>
          <input readOnly value={inviteLink} className="w-full rounded border border-border bg-surface-light p-2 font-mono text-xs dark:bg-surface-dark" />
          <button type="button" className="rounded border border-border px-3 py-1 text-xs" onClick={() => navigator.clipboard.writeText(inviteLink)}>
            Copy link
          </button>
        </section>
      )}

      <form onSubmit={createInvitation} className="grid gap-3 rounded border border-border p-4 md:grid-cols-2">
        <h3 className="text-base font-semibold md:col-span-2">Invite a Moderator</h3>
        <label className="space-y-1 text-xs">
          <span>Individual email</span>
          <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded border border-border bg-surface-light p-2 dark:bg-surface-dark" />
        </label>
        <label className="space-y-1 text-xs">
          <span>Responsibility assignment</span>
          <input required minLength={3} value={assignment} onChange={(event) => setAssignment(event.target.value)} className="w-full rounded border border-border bg-surface-light p-2 dark:bg-surface-dark" />
        </label>
        <label className="space-y-1 text-xs md:col-span-2">
          <span>Responsibilities (comma-separated)</span>
          <input value={responsibilitiesText} onChange={(event) => setResponsibilitiesText(event.target.value)} className="w-full rounded border border-border bg-surface-light p-2 dark:bg-surface-dark" />
        </label>
        <fieldset className="space-y-2 text-xs md:col-span-2">
          <legend className="mb-1 font-semibold">Explicit permissions</legend>
          {PERMISSIONS.map((permission) => (
            <label key={permission.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={permissions.includes(permission.id)}
                onChange={(event) => setPermissions((current) => event.target.checked
                  ? [...current, permission.id]
                  : current.filter((entry) => entry !== permission.id))}
              />
              {permission.label}
            </label>
          ))}
        </fieldset>
        <button type="submit" className="rounded bg-brand-action px-4 py-2 text-xs font-semibold text-brand-foreground md:col-span-2">
          Create invitation
        </button>
      </form>

      <section className="space-y-3">
        <h3 className="text-base font-semibold">Moderator Accounts</h3>
        {moderators.length === 0 ? <p className="text-xs text-text-muted">No moderator accounts have been activated.</p> : (
          <div className="space-y-3">
            {moderators.map((moderator) => (
              <article key={moderator.id} className="space-y-3 rounded border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{moderator.user.email}</div>
                    <div className="text-xs text-text-muted">{moderator.assignment} · {moderator.status}</div>
                    <div className="text-xs text-text-muted">Active assigned reports: {moderator.user._count.assignedModeratorReports}</div>
                    <div className="mt-1 text-xs">Responsibilities: {moderator.responsibilities.join(', ') || 'None specified'}</div>
                    <div className="mt-1 text-xs">Permissions: {moderator.permissions.join(', ') || 'None'}</div>
                  </div>
                  {moderator.status !== 'REVOKED' && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="rounded border border-border px-2 py-1 text-xs" onClick={() => updateAssignment(moderator)}>Edit assignment</button>
                      <button type="button" className="rounded border border-border px-2 py-1 text-xs" onClick={() => updatePermissions(moderator)}>Edit permissions</button>
                      <button type="button" className="rounded border border-border px-2 py-1 text-xs" onClick={() => { setSelectedUserId(moderator.userId); setReportIdsText(''); }}>Assign workload</button>
                      <button type="button" className="rounded border border-border px-2 py-1 text-xs" onClick={() => void showAudit(moderator.userId)}>Audit history</button>
                      {moderator.status === 'SUSPENDED'
                        ? <button type="button" className="rounded border border-green-500/40 px-2 py-1 text-xs text-green-700" onClick={() => void submit(`/api/v1/admin/management/moderators/${moderator.userId}/restore`, 'post')}>Restore</button>
                        : <button type="button" className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-700" onClick={() => { const reason = window.prompt('Reason for suspension'); if (reason) void submit(`/api/v1/admin/management/moderators/${moderator.userId}/suspend`, 'post', { reason }); }}>Suspend</button>}
                      <button type="button" className="rounded border border-border px-2 py-1 text-xs" onClick={() => void submit(`/api/v1/admin/management/moderators/${moderator.userId}/sessions/revoke`, 'post')}>Revoke sessions</button>
                      <button type="button" className="rounded border border-red-500/40 px-2 py-1 text-xs text-red-700" onClick={() => { const reason = window.prompt('Reason for permanent moderator access revocation'); if (reason) void submit(`/api/v1/admin/management/moderators/${moderator.userId}/revoke`, 'post', { reason }); }}>Revoke access</button>
                    </div>
                  )}
                </div>
                {selectedUserId === moderator.userId && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <label className="block text-xs">
                      Assigned open report IDs (comma-separated UUIDs; replaces this moderator’s current open workload)
                      <textarea value={reportIdsText} onChange={(event) => setReportIdsText(event.target.value)} rows={2} className="mt-1 w-full rounded border border-border bg-surface-light p-2 font-mono text-xs dark:bg-surface-dark" />
                    </label>
                    <button type="button" className="rounded bg-brand-action px-3 py-1.5 text-xs font-semibold text-brand-foreground" onClick={() => void assignWorkload()}>Save report workload</button>
                    <button type="button" className="ml-2 rounded border border-border px-3 py-1.5 text-xs" onClick={() => setSelectedUserId('')}>Cancel</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-base font-semibold">Moderator Invitations</h3>
        {invitations.length === 0 ? <p className="text-xs text-text-muted">No invitations have been issued.</p> : invitations.map((invitation) => (
          <div key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3 text-xs">
            <span>{invitation.email} · {invitation.assignment} · {invitation.status} · expires {new Date(invitation.expiresAt).toLocaleString()}</span>
            {invitation.status !== 'ACCEPTED' && invitation.status !== 'REVOKED' && (
              <div className="flex gap-2">
                <button type="button" className="rounded border border-border px-2 py-1" onClick={() => void (async () => {
                  try {
                    const response = await apiClient.post<{ inviteToken: string }>(`/api/v1/admin/management/moderators/invitations/${invitation.id}/resend`);
                    setInviteLink(`${window.location.origin}/auth/accept-moderator-invite?token=${encodeURIComponent(response.data.inviteToken)}`);
                    setRefreshKey((key) => key + 1);
                  } catch (requestError: any) {
                    setError(requestError.response?.data?.error || 'Unable to resend invitation.');
                  }
                })()}>Resend</button>
                <button type="button" className="rounded border border-red-500/40 px-2 py-1 text-red-700" onClick={() => void submit(`/api/v1/admin/management/moderators/invitations/${invitation.id}/revoke`, 'post')}>Revoke invitation</button>
              </div>
            )}
          </div>
        ))}
      </section>

      {auditUserId && (
        <section className="space-y-2 rounded border border-border p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Moderator Audit History</h3>
            <button type="button" className="text-xs underline" onClick={() => setAuditUserId('')}>Close</button>
          </div>
          {auditEvents.map((event, index) => (
            <div key={`${event.action}-${event.createdAt}-${index}`} className="border-t border-border py-2 text-xs">
              {new Date(event.createdAt).toLocaleString()} · {event.action} · by {event.actor.email}
            </div>
          ))}
          {auditEvents.length === 0 && <p className="text-xs text-text-muted">No moderator audit events returned.</p>}
        </section>
      )}
    </div>
  );
};
