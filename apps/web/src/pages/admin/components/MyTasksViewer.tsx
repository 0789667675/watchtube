import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { useAuth } from '../../../auth/useAuth';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Send,
  MessageSquare,
  ArrowUpRight,
} from 'lucide-react';

interface CaseNote {
  id: string;
  content: string;
  isInternal: boolean;
  createdAt: string;
  author: { email: string; role: string };
}

interface SupportCase {
  id: string;
  caseReference: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'WAITING_FOR_USER' | 'ESCALATED' | 'RESOLVED' | 'CLOSED';
  title: string;
  description: string;
  assignedAdminId: string | null;
  assignedPositionNumber: number | null;
  createdAt: string;
  channel?: { id: string; name: string; handle: string } | null;
  notes?: CaseNote[];
}

export const MyTasksViewer: React.FC = () => {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;

  const [cases, setCases] = useState<SupportCase[]>([]);
  const [selectedCase, setSelectedCase] = useState<SupportCase | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  // Note form
  const [newNote, setNewNote] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(true);
  const [isSubmittingNote, setIsSubmittingNote] = useState(false);

  // Status transition form
  const [statusUpdate, setStatusUpdate] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [isSubmittingStatus, setIsSubmittingStatus] = useState(false);

  // Escalation modal / form
  const [isEscalating, setIsEscalating] = useState(false);
  const [escalationReason, setEscalationReason] = useState('');
  const [isSubmittingEscalation, setIsSubmittingEscalation] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    const fetchMyTasks = async () => {
      if (!user?.id) return;
      setIsLoading(true);
      setError('');
      try {
        const res = await apiClient.get<{ cases: SupportCase[] }>('/api/v1/admin/cases', {
          params: { assignedAdminId: user.id },
        });
        if (isCurrent) {
          setCases(res.data.cases || []);
          if (res.data.cases?.length > 0 && !selectedCase) {
            setSelectedCase(res.data.cases[0]);
          }
        }
      } catch {
        if (isCurrent) setError('Unable to load your assigned operational tasks.');
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchMyTasks();
    return () => {
      isCurrent = false;
    };
  }, [user?.id, refreshKey]);

  // Load detailed case with notes when selection changes
  const selectCaseItem = async (c: SupportCase) => {
    setSelectedCase(c);
    try {
      const res = await apiClient.get<SupportCase>(`/api/v1/admin/cases/${c.id}`);
      setSelectedCase(res.data);
    } catch {
      // Keep basic data if detail fetch fails
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !newNote.trim()) return;

    setIsSubmittingNote(true);
    try {
      await apiClient.post(`/api/v1/admin/cases/${selectedCase.id}/notes`, {
        content: newNote.trim(),
        isInternal: isInternalNote,
      });
      setNewNote('');
      // Reload current case
      const res = await apiClient.get<SupportCase>(`/api/v1/admin/cases/${selectedCase.id}`);
      setSelectedCase(res.data);
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Failed to add note.');
    } finally {
      setIsSubmittingNote(false);
    }
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !statusUpdate) return;

    setIsSubmittingStatus(true);
    try {
      await apiClient.patch(`/api/v1/admin/cases/${selectedCase.id}/status`, {
        status: statusUpdate,
        resolutionNotes: resolutionNotes.trim() || undefined,
      });
      setStatusUpdate('');
      setResolutionNotes('');
      setRefreshKey((k) => k + 1);
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Failed to update case status.');
    } finally {
      setIsSubmittingStatus(false);
    }
  };

  const handleEscalateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !escalationReason.trim()) return;

    setIsSubmittingEscalation(true);
    try {
      await apiClient.post(`/api/v1/admin/cases/${selectedCase.id}/escalate`, {
        escalationReason: escalationReason.trim(),
      });
      setIsEscalating(false);
      setEscalationReason('');
      setRefreshKey((k) => k + 1);
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Failed to escalate case.');
    } finally {
      setIsSubmittingEscalation(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-text-primary">My Assigned Tasks &amp; Cases</h2>
          <p className="text-sm text-text-muted mt-1">
            Operational inquiries and creator assistance workflows assigned to your partner administrator profile.
          </p>
        </div>
        <button
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Tasks
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* Two Column Layout: Tasks List and Case Detail Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Task Queue List */}
        <div className="lg:col-span-1 rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-border-light dark:border-border-dark pb-2 text-xs font-semibold text-text-secondary uppercase">
            <span>My Active Queue ({cases.length})</span>
            <span className="text-[10px] text-text-muted">Click to inspect</span>
          </div>

          {isLoading && (
            <div className="py-8 text-center text-xs text-text-muted">Loading assigned tasks…</div>
          )}

          {!isLoading && cases.length === 0 && (
            <div className="py-8 text-center text-xs text-text-muted italic space-y-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto opacity-60" />
              <p>Your task queue is clear! No active cases assigned to you.</p>
            </div>
          )}

          <div className="space-y-2 max-h-[600px] overflow-y-auto">
            {cases.map((c) => (
              <div
                key={c.id}
                onClick={() => selectCaseItem(c)}
                className={`p-3 rounded-card border text-xs cursor-pointer transition-colors space-y-1.5 ${
                  selectedCase?.id === c.id
                    ? 'border-brand-primary bg-brand-primary/5'
                    : 'border-border-light dark:border-border-dark hover:bg-surface-subtle bg-surface-raised'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] text-text-muted">{c.caseReference}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      c.status === 'RESOLVED' || c.status === 'CLOSED'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : c.status === 'ESCALATED'
                        ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <div className="font-semibold text-text-primary line-clamp-1">{c.title}</div>
                <div className="text-[10px] text-text-muted flex items-center justify-between">
                  <span>{c.category}</span>
                  <span className="font-medium text-amber-600 dark:text-amber-400">{c.priority}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Case Workspace */}
        <div className="lg:col-span-2 rounded-card border border-border-light dark:border-border-dark bg-surface-raised p-5 space-y-5">
          {!selectedCase ? (
            <div className="py-16 text-center text-sm text-text-muted italic">
              Select a support case from your queue to inspect details and respond.
            </div>
          ) : (
            <>
              {/* Case Header */}
              <div className="border-b border-border-light dark:border-border-dark pb-4 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-surface-subtle text-text-secondary border border-border-light dark:border-border-dark">
                      {selectedCase.caseReference}
                    </span>
                    <span className="text-xs text-text-muted">• {selectedCase.category}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsEscalating(!isEscalating)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-control border border-purple-500/20 bg-purple-500/10 text-purple-600 dark:text-purple-400 hover:bg-purple-500/20 transition-colors"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" /> Escalate to Founder
                    </button>
                  </div>
                </div>

                <h3 className="text-base font-bold text-text-primary">{selectedCase.title}</h3>
                <p className="text-xs text-text-muted leading-relaxed whitespace-pre-wrap bg-surface-subtle p-3 rounded border border-border-light dark:border-border-dark">
                  {selectedCase.description}
                </p>
              </div>

              {/* Escalation Form Modal / Collapse */}
              {isEscalating && (
                <form
                  onSubmit={handleEscalateCase}
                  className="p-4 rounded-card border border-purple-500/30 bg-purple-500/5 space-y-3"
                >
                  <div className="text-xs font-bold text-purple-700 dark:text-purple-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-purple-500" /> Escalate to Founder (SUPER_ADMIN)
                  </div>
                  <p className="text-[11px] text-text-muted">
                    Provide a detailed explanation of why founder intervention or financial reconciliation is required.
                  </p>
                  <textarea
                    required
                    rows={3}
                    value={escalationReason}
                    onChange={(e) => setEscalationReason(e.target.value)}
                    placeholder="Describe reason for escalation (e.g. Creator reports missing mobile money payout ID, WTPP policy exception, or disputed strikes)..."
                    className="w-full text-xs rounded border border-border-light dark:border-border-dark bg-canvas-light dark:bg-canvas-obsidian p-2 text-text-primary focus:border-brand-primary"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEscalating(false)}
                      className="px-3 py-1 text-xs rounded border border-border-light dark:border-border-dark bg-surface-raised text-text-secondary"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmittingEscalation}
                      className="px-3 py-1 text-xs font-semibold rounded bg-purple-600 text-white hover:bg-purple-700 transition-colors disabled:opacity-50"
                    >
                      {isSubmittingEscalation ? 'Submitting…' : 'Submit Escalation'}
                    </button>
                  </div>
                </form>
              )}

              {/* Status Update Form */}
              <form
                onSubmit={handleUpdateStatus}
                className="p-3 rounded-card bg-surface-subtle border border-border-light dark:border-border-dark flex flex-col sm:flex-row sm:items-center gap-3 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-text-secondary whitespace-nowrap">Update Status:</span>
                  <select
                    value={statusUpdate}
                    onChange={(e) => setStatusUpdate(e.target.value)}
                    className="rounded border border-border-light dark:border-border-dark bg-surface-raised px-2.5 py-1 text-xs text-text-primary"
                  >
                    <option value="">Select status transition…</option>
                    <option value="IN_PROGRESS">IN_PROGRESS (Currently working)</option>
                    <option value="WAITING_FOR_USER">WAITING_FOR_USER (Awaiting creator reply)</option>
                    <option value="RESOLVED">RESOLVED (Issue resolved)</option>
                    <option value="CLOSED">CLOSED (Completed &amp; archived)</option>
                  </select>
                </div>

                {(statusUpdate === 'RESOLVED' || statusUpdate === 'CLOSED') && (
                  <input
                    type="text"
                    required
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Enter resolution notes (required to resolve)..."
                    className="flex-1 rounded border border-border-light dark:border-border-dark bg-surface-raised px-2.5 py-1 text-xs text-text-primary"
                  />
                )}

                <button
                  type="submit"
                  disabled={!statusUpdate || isSubmittingStatus}
                  className="px-3 py-1 rounded bg-brand-primary text-white font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmittingStatus ? 'Saving…' : 'Apply'}
                </button>
              </form>

              {/* Notes Feed */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-brand-primary" /> Case Notes &amp; Responses
                </h4>

                <div className="space-y-2 max-h-[300px] overflow-y-auto">
                  {selectedCase.notes && selectedCase.notes.length > 0 ? (
                    selectedCase.notes.map((n) => (
                      <div
                        key={n.id}
                        className={`p-3 rounded-card text-xs space-y-1 ${
                          n.isInternal
                            ? 'bg-amber-500/5 border border-amber-500/20'
                            : 'bg-surface-subtle border border-border-light dark:border-border-dark'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] text-text-muted">
                          <span className="font-semibold text-text-primary">
                            {n.author.email} ({n.author.role})
                          </span>
                          <span className="flex items-center gap-1">
                            {n.isInternal && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 font-semibold text-[9px]">
                                Internal Note
                              </span>
                            )}
                            {new Date(n.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-text-primary whitespace-pre-wrap leading-relaxed">{n.content}</p>
                      </div>
                    ))
                  ) : (
                    <div className="text-xs text-text-muted italic py-3 text-center">
                      No internal notes recorded yet.
                    </div>
                  )}
                </div>

                {/* Add Note Form */}
                <form onSubmit={handleAddNote} className="space-y-2 pt-2 border-t border-border-light dark:border-border-dark">
                  <textarea
                    required
                    rows={2}
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="Add an internal note or response to this case..."
                    className="w-full text-xs rounded border border-border-light dark:border-border-dark bg-canvas-light dark:bg-canvas-obsidian p-2.5 text-text-primary focus:border-brand-primary"
                  />
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs text-text-muted cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isInternalNote}
                        onChange={(e) => setIsInternalNote(e.target.checked)}
                        className="rounded border-border-light dark:border-border-dark text-brand-primary focus:ring-0"
                      />
                      <span>Internal staff note (hidden from creator)</span>
                    </label>
                    <button
                      type="submit"
                      disabled={isSubmittingNote || !newNote.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded bg-brand-primary text-white hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" /> {isSubmittingNote ? 'Saving…' : 'Post Note'}
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
