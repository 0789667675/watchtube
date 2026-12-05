import React, { useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import {
  Search,
  AlertTriangle,
  FileText,
  Tv,
  Users,
  Shield,
  LifeBuoy,
  Lock,
  ArrowUpRight,
} from 'lucide-react';

interface Strike {
  id: string;
  reason: string;
  strikeType: string;
  createdAt: string;
  expiresAt: string;
}

interface SupportCaseSummary {
  id: string;
  caseReference: string;
  title: string;
  status: string;
  priority: string;
  category: string;
  createdAt: string;
}

interface CreatorOperationalProfile {
  channelId: string;
  channelName: string;
  handle: string;
  avatarUrl: string | null;
  isMonetized: boolean;
  createdAt: string;
  totalSubscribers: number;
  totalVideos: number;
  userStatus: string;
  userEmail: string;
  wtppStatus: string;
  wtppApplication?: {
    id: string;
    status: string;
    submittedAt: string;
    reviewedAt: string | null;
    reviewerNotes: string | null;
  } | null;
  activeStrikesCount: number;
  activeStrikes: Strike[];
  recentCases: SupportCaseSummary[];
  financialNotice: string;
}

interface CreatorOperationalLookupProps {
  onEscalatePayment?: (channelId: string, channelName: string) => void;
}

export const CreatorOperationalLookup: React.FC<CreatorOperationalLookupProps> = ({
  onEscalatePayment,
}) => {
  const [channelIdInput, setChannelIdInput] = useState('');
  const [profile, setProfile] = useState<CreatorOperationalProfile | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = channelIdInput.trim();
    if (!id) return;

    setIsLoading(true);
    setError('');
    setProfile(null);

    try {
      const res = await apiClient.get<CreatorOperationalProfile>(
        `/api/v1/admin/creator-support/channels/${id}/operational-profile`,
      );
      setProfile(res.data);
    } catch (err: any) {
      if (err?.response?.status === 404) {
        setError('Creator channel not found. Please verify the channel UUID.');
      } else if (err?.response?.status === 403) {
        setError('Access denied: You do not have permissions to view creator profiles.');
      } else {
        setError('Failed to retrieve creator profile.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-text-primary">Creator Support Operational Lookup</h2>
          <span className="flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary border border-border-light dark:border-border-dark">
            <Users className="w-3 h-3 text-brand-primary" /> Shared Partner Operations
          </span>
        </div>
        <p className="text-sm text-text-muted mt-1">
          Inspect a creator’s account standing, WTP participation, community strikes, and past support cases to resolve operational inquiries.
        </p>
      </div>

      {/* Lookup Form */}
      <form onSubmit={handleLookup} className="flex gap-2 max-w-xl">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
          <input
            type="text"
            required
            value={channelIdInput}
            onChange={(e) => setChannelIdInput(e.target.value)}
            placeholder="Enter Channel UUID to inspect..."
            className="w-full rounded-control border border-border-light bg-canvas-light pl-9 pr-3 py-2 text-sm text-text-primary focus:border-brand-primary dark:border-border-dark dark:bg-canvas-obsidian"
          />
        </div>
        <button
          type="submit"
          disabled={isLoading}
          className="rounded-control bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50"
        >
          {isLoading ? 'Searching…' : 'Inspect Creator'}
        </button>
      </form>

      {error && (
        <div className="p-4 rounded-card bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {profile && (
        <div className="space-y-6 animate-fadeIn">
          {/* Strict Financial Privacy Callout Banner */}
          <div className="p-4 rounded-card border border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs space-y-2">
            <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
              <Lock className="w-4 h-4 text-amber-500" /> Payment &amp; Financial Dispute Policy
            </div>
            <p className="text-xs">
              {profile.financialNotice}
            </p>
            {onEscalatePayment && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onEscalatePayment(profile.channelId, profile.channelName)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-control bg-amber-600 text-white hover:bg-amber-700 transition-colors"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" /> Escalate Payment Inquiry to Founder
                </button>
              </div>
            )}
          </div>

          {/* Profile Overview Card */}
          <div className="p-5 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border-light dark:border-border-dark pb-4">
              <div className="flex items-center gap-3">
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.channelName}
                    className="w-12 h-12 rounded-full object-cover border border-border-light dark:border-border-dark"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-brand-primary/10 flex items-center justify-center text-brand-primary font-bold text-lg">
                    {profile.channelName[0]}
                  </div>
                )}
                <div>
                  <h3 className="text-base font-bold text-text-primary">{profile.channelName}</h3>
                  <div className="text-xs text-text-muted font-mono">{profile.handle} • {profile.channelId}</div>
                  <div className="text-xs text-text-muted mt-0.5">Owner: <span className="font-mono text-text-secondary">{profile.userEmail}</span></div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                    profile.isMonetized
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                      : 'bg-surface-subtle text-text-muted border border-border-light dark:border-border-dark'
                  }`}
                >
                  {profile.isMonetized ? '✓ WTPP Monetized' : 'Non-Monetized'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                    profile.userStatus === 'GOOD_STANDING'
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                  }`}
                >
                  Status: {profile.userStatus}
                </span>
              </div>
            </div>

            {/* Operational Metrics */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-3 rounded bg-surface-subtle">
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-brand-primary" /> Subscribers
                </div>
                <div className="text-lg font-bold text-text-primary mt-1">
                  {profile.totalSubscribers.toLocaleString()}
                </div>
              </div>

              <div className="p-3 rounded bg-surface-subtle">
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <Tv className="w-3.5 h-3.5 text-blue-500" /> Published Videos
                </div>
                <div className="text-lg font-bold text-text-primary mt-1">
                  {profile.totalVideos.toLocaleString()}
                </div>
              </div>

              <div className="p-3 rounded bg-surface-subtle">
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-amber-500" /> Active Strikes
                </div>
                <div
                  className={`text-lg font-bold mt-1 ${
                    profile.activeStrikesCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {profile.activeStrikesCount}
                </div>
              </div>

              <div className="p-3 rounded bg-surface-subtle">
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-purple-500" /> WTP Application
                </div>
                <div className="text-sm font-semibold text-text-primary mt-1 font-mono">
                  {profile.wtppStatus}
                </div>
              </div>
            </div>
          </div>

          {/* Active Strikes & Recent Support Cases */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Active Strikes */}
            <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-sm space-y-3">
              <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-red-500" /> Active Community Strikes
              </h4>
              {profile.activeStrikes.length === 0 ? (
                <div className="text-xs text-text-muted italic py-4 text-center">
                  Clean community standing. No active strikes on this channel.
                </div>
              ) : (
                <div className="space-y-2">
                  {profile.activeStrikes.map((strike) => (
                    <div key={strike.id} className="p-2.5 rounded bg-red-500/5 border border-red-500/20 text-xs space-y-1">
                      <div className="font-semibold text-red-600 dark:text-red-400">
                        {strike.strikeType}
                      </div>
                      <div className="text-text-muted">{strike.reason}</div>
                      <div className="text-[10px] text-text-muted">
                        Expires: {new Date(strike.expiresAt).toLocaleDateString()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Cases */}
            <div className="p-4 rounded-card border border-border-light dark:border-border-dark bg-surface-raised shadow-y-sm space-y-3">
              <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <LifeBuoy className="w-4 h-4 text-brand-primary" /> Support Inquiries &amp; Cases
              </h4>
              {profile.recentCases.length === 0 ? (
                <div className="text-xs text-text-muted italic py-4 text-center">
                  No prior support cases recorded for this channel.
                </div>
              ) : (
                <div className="space-y-2">
                  {profile.recentCases.map((c) => (
                    <div key={c.id} className="p-2.5 rounded bg-surface-subtle border border-border-light dark:border-border-dark text-xs flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-text-primary">{c.title}</div>
                        <div className="text-[10px] text-text-muted font-mono">{c.caseReference} • {c.category}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-surface-raised border border-border-light dark:border-border-dark text-text-secondary">
                        {c.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
