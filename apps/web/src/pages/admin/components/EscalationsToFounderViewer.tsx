import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import {
  AlertTriangle,
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  Plus,
  ArrowUpRight,
} from 'lucide-react';

interface EscalatedCase {
  id: string;
  caseReference: string;
  title: string;
  status: string;
  priority: string;
  category: string;
  escalatedAt: string | null;
  escalationReason: string | null;
  createdAt: string;
}

interface ApprovalRequest {
  id: string;
  title: string;
  description: string;
  type: string;
  status: string;
  reviewerNotes: string | null;
  createdAt: string;
}

export const EscalationsToFounderViewer: React.FC = () => {
  const [escalatedCases, setEscalatedCases] = useState<EscalatedCase[]>([]);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  // New escalation modal
  const [showNewEscalation, setShowNewEscalation] = useState(false);
  const [type, setType] = useState('OTHER');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    const fetchEscalations = async () => {
      setIsLoading(true);
      setError('');
      try {
        const [casesRes, approvalsRes] = await Promise.all([
          apiClient.get<{ cases: EscalatedCase[] }>('/api/v1/admin/cases', {
            params: { status: 'ESCALATED' },
          }),
          apiClient.get<ApprovalRequest[]>('/api/v1/admin/approvals'),
        ]);

        if (isCurrent) {
          setEscalatedCases(casesRes.data.cases || []);
          setApprovalRequests(approvalsRes.data || []);
        }
      } catch {
        if (isCurrent) setError('Unable to load escalated cases and approval requests.');
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchEscalations();
    return () => {
      isCurrent = false;
    };
  }, [refreshKey]);

  const handleSubmitApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;

    setIsSubmitting(true);
    try {
      await apiClient.post('/api/v1/admin/approvals', {
        type,
        title: title.trim(),
        description: description.trim(),
      });
      setShowNewEscalation(false);
      setTitle('');
      setDescription('');
      setRefreshKey((k) => k + 1);
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Failed to submit escalation.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Escalations &amp; Approval Requests to Founder</h2>
            <span className="flex items-center gap-1 rounded-full bg-purple-500/10 px-2.5 py-0.5 text-xs font-semibold text-purple-600 dark:text-purple-400 border border-purple-500/20">
              <AlertTriangle className="w-3 h-3 text-purple-500" /> Executive Triage
            </span>
          </div>
          <p className="text-sm text-text-muted mt-1">
            Matters requiring CEO decision, financial reconciliation, or high-risk policy exceptions escalated by partner administrators.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowNewEscalation(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control bg-brand-primary text-white hover:opacity-90 transition-opacity"
          >
            <Plus className="w-3.5 h-3.5" /> Submit New Escalation
          </button>
          <button
            onClick={() => setRefreshKey((k) => k + 1)}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* New Escalation Form Modal */}
      {showNewEscalation && (
        <form
          onSubmit={handleSubmitApproval}
          className="p-5 rounded-card border border-purple-500/30 bg-purple-500/5 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-border-light dark:border-border-dark pb-2">
            <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
              <ArrowUpRight className="w-4 h-4 text-purple-500" /> New Formal Escalation to Founder
            </h3>
            <button
              type="button"
              onClick={() => setShowNewEscalation(false)}
              className="text-xs text-text-muted hover:text-text-primary"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-text-secondary block mb-1">
                Escalation Type
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="w-full text-xs rounded border border-border-light dark:border-border-dark bg-surface-raised p-2 text-text-primary"
              >
                <option value="FINANCIAL_ADJUSTMENT">Financial / Payment Discrepancy</option>
                <option value="GLOBAL_MONETIZATION_CHANGE">Monetization &amp; WTPP Exception</option>
                <option value="SECURITY_POLICY_CHANGE">Security / Account Restriction Appeal</option>
                <option value="PLATFORM_CONFIG_CHANGE">Operational Platform Issue</option>
                <option value="OTHER">Other Operational Escalation</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-text-secondary block mb-1">
                Escalation Subject
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Brief summary of the issue..."
                className="w-full text-xs rounded border border-border-light dark:border-border-dark bg-surface-raised p-2 text-text-primary"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-text-secondary block mb-1">
              Detailed Case Explanation &amp; Evidence
            </label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide background, affected channel handle, payment reference numbers, and reason founder resolution is needed..."
              className="w-full text-xs rounded border border-border-light dark:border-border-dark bg-surface-raised p-2.5 text-text-primary"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowNewEscalation(false)}
              className="px-3 py-1.5 text-xs rounded border border-border-light dark:border-border-dark bg-surface-raised text-text-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-1.5 text-xs font-semibold rounded bg-purple-600 text-white hover:bg-purple-700 transition-colors disabled:opacity-50"
            >
              {isSubmitting ? 'Submitting…' : 'Submit to Founder'}
            </button>
          </div>
        </form>
      )}

      {/* Escalated Support Cases Table */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider">
          Support Cases Currently Escalated to Founder ({escalatedCases.length})
        </h3>

        <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Case Reference</th>
                <th className="px-4 py-3">Title &amp; Category</th>
                <th className="px-4 py-3">Escalation Reason</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Escalated Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    Loading escalations…
                  </td>
                </tr>
              )}

              {!isLoading && escalatedCases.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted italic">
                    No active support cases are currently escalated to the Founder.
                  </td>
                </tr>
              )}

              {escalatedCases.map((c) => (
                <tr key={c.id} className="hover:bg-surface-subtle/50 transition-colors">
                  <td className="px-4 py-3 font-mono text-xs font-medium text-text-primary">
                    {c.caseReference}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-text-primary">{c.title}</div>
                    <div className="text-xs text-text-muted">{c.category}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted max-w-xs">
                    {c.escalationReason || 'Pending founder investigation'}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                      <Clock className="w-3 h-3" /> ESCALATED
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    {c.escalatedAt ? new Date(c.escalatedAt).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Formal Approval Requests Submitted */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider">
          Formal Approval Requests Submitted by Staff ({approvalRequests.length})
        </h3>

        <div className="overflow-hidden rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle border-b border-border-light dark:border-border-dark text-xs font-semibold text-text-secondary uppercase">
              <tr>
                <th className="px-4 py-3">Request Title</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Founder Decision</th>
                <th className="px-4 py-3">Reviewer Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light dark:divide-border-dark">
              {isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    Loading approval requests…
                  </td>
                </tr>
              )}

              {!isLoading && approvalRequests.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted italic">
                    No approval requests submitted yet.
                  </td>
                </tr>
              )}

              {approvalRequests.map((req) => (
                <tr key={req.id} className="hover:bg-surface-subtle/50 transition-colors">
                  <td className="px-4 py-3 font-semibold text-text-primary">
                    {req.title}
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted font-mono">
                    {req.type}
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted max-w-xs">
                    {req.description}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        req.status === 'APPROVED'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : req.status === 'REJECTED'
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                      }`}
                    >
                      {req.status === 'APPROVED' && <CheckCircle2 className="w-3 h-3" />}
                      {req.status === 'REJECTED' && <XCircle className="w-3 h-3" />}
                      {req.status === 'PENDING' && <Clock className="w-3 h-3" />}
                      {req.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    {req.reviewerNotes || '—'}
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
