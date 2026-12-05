import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  TrendingUp,
  RefreshCw,
  UserCheck,
  Shield,
} from 'lucide-react';

interface PartnerWorkload {
  positionNumber: number;
  status: string;
  assignment: string | null;
  assignedUser: { id: string; email: string; status: string } | null;
  activeCases: number;
  inProgressCases: number;
  resolvedCases: number;
  escalatedCases: number;
  notesAddedCount: number;
}

interface WorkloadData {
  partnerAdmins: PartnerWorkload[];
  queueSummary: {
    unassignedCases: number;
    totalCases: number;
    totalResolved: number;
    totalEscalated: number;
  };
  timestamp: string;
}

export const StaffWorkloadViewer: React.FC = () => {
  const [data, setData] = useState<WorkloadData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    const fetchWorkload = async () => {
      setIsLoading(true);
      setError('');
      try {
        const res = await apiClient.get<WorkloadData>('/api/v1/admin/staff/workload');
        if (isCurrent) setData(res.data);
      } catch {
        if (isCurrent) setError('Unable to load staff workload metrics.');
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    fetchWorkload();
    return () => {
      isCurrent = false;
    };
  }, [refreshKey]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Staff Workload & Performance Oversight</h2>
            <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
              <Shield className="w-3 h-3 text-brand-primary" /> Founder Exclusive
            </span>
          </div>
          <p className="text-sm text-text-muted mt-1">
            Real-time collaboration metrics and workload distribution across the two designated partner administrator positions.
          </p>
        </div>
        <button
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-control border border-border-light dark:border-border-dark bg-surface-raised hover:bg-surface-subtle text-text-primary transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh Metrics
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* Queue Summary Cards */}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle">
            <div className="flex items-center gap-2 text-text-muted text-xs font-medium">
              <Clock className="w-4 h-4 text-amber-500" /> Unassigned Queue
            </div>
            <div className="mt-2 text-2xl font-bold text-text-primary">
              {data.queueSummary.unassignedCases}
            </div>
            <div className="text-xs text-text-muted mt-1">Awaiting triage / assignment</div>
          </div>

          <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle">
            <div className="flex items-center gap-2 text-text-muted text-xs font-medium">
              <TrendingUp className="w-4 h-4 text-blue-500" /> Total Platform Cases
            </div>
            <div className="mt-2 text-2xl font-bold text-text-primary">
              {data.queueSummary.totalCases}
            </div>
            <div className="text-xs text-text-muted mt-1">All historical creator inquiries</div>
          </div>

          <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle">
            <div className="flex items-center gap-2 text-text-muted text-xs font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Successfully Resolved
            </div>
            <div className="mt-2 text-2xl font-bold text-text-primary">
              {data.queueSummary.totalResolved}
            </div>
            <div className="text-xs text-text-muted mt-1">Closed with resolution notes</div>
          </div>

          <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-subtle">
            <div className="flex items-center gap-2 text-text-muted text-xs font-medium">
              <AlertTriangle className="w-4 h-4 text-purple-500" /> Founder Escalations
            </div>
            <div className="mt-2 text-2xl font-bold text-text-primary">
              {data.queueSummary.totalEscalated}
            </div>
            <div className="text-xs text-text-muted mt-1">Escalated for CEO review</div>
          </div>
        </div>
      )}

      {/* Partner Admin Positions Breakdown */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider">
          Partner Administrator Positions (Positions 1 & 2)
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data?.partnerAdmins.map((pos) => {
            const isOccupied = pos.status === 'OCCUPIED' && pos.assignedUser;
            const isSuspended = pos.status === 'SUSPENDED';

            return (
              <div
                key={pos.positionNumber}
                className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-4"
              >
                <div className="flex items-center justify-between border-b border-border-light dark:border-border-dark pb-3">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-brand-primary" />
                    <span className="font-bold text-text-primary">Partner Admin Position #{pos.positionNumber}</span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      isOccupied
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                        : isSuspended
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                        : 'bg-surface-subtle text-text-muted border border-border-light dark:border-border-dark'
                    }`}
                  >
                    {pos.status}
                  </span>
                </div>

                <div className="space-y-2">
                  <div className="text-xs text-text-muted">
                    <span className="font-semibold text-text-secondary">Assignment Focus: </span>
                    {pos.assignment || 'General Creator Support & Operations'}
                  </div>
                  <div className="text-xs text-text-muted">
                    <span className="font-semibold text-text-secondary">Staff Email: </span>
                    {pos.assignedUser ? (
                      <span className="text-text-primary font-mono">{pos.assignedUser.email}</span>
                    ) : (
                      <span className="italic text-text-muted">Position Vacant</span>
                    )}
                  </div>
                </div>

                {isOccupied && (
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border-light dark:border-border-dark text-center">
                    <div className="p-2 rounded bg-surface-subtle">
                      <div className="text-xs text-text-muted">Active Cases</div>
                      <div className="text-lg font-bold text-text-primary mt-1">{pos.activeCases}</div>
                    </div>
                    <div className="p-2 rounded bg-surface-subtle">
                      <div className="text-xs text-text-muted">Resolved</div>
                      <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                        {pos.resolvedCases}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-surface-subtle">
                      <div className="text-xs text-text-muted">Internal Notes</div>
                      <div className="text-lg font-bold text-text-primary mt-1">{pos.notesAddedCount}</div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
