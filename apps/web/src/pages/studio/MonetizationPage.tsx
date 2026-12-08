import { useEffect, useState } from 'react';
import axios from 'axios';
import { Link, useOutletContext } from 'react-router-dom';
import { CircleDollarSign } from 'lucide-react';
import { apiClient } from '../../api/apiClient';
import { isStudioMonetizationStatus } from './studioApi';
import { StudioChannelSelect } from './StudioChannelSelect';
import type { StudioMonetizationStatus, StudioOutletContext } from './studioApi';
import { formatMinorUnits, type CreatorFinancialOverviewResponse, type CreatorEarningsBreakdownResponse } from '../../components/studio/creatorFinanceTypes';

type StatusResult =
  | { state: 'loading' }
  | { state: 'ready'; value: StudioMonetizationStatus }
  | { state: 'no-channel' }
  | { state: 'error'; message: string };

function isPendingApplication(value: unknown): boolean {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && 'status' in value
    && value.status === 'PENDING';
}

export function MonetizationPage() {
  const { profile } = useOutletContext<StudioOutletContext>();
  const [attempt, setAttempt] = useState(0);
  const [selectedChannelId, setSelectedChannelId] = useState(profile.channels[0]?.id ?? '');
  const [result, setResult] = useState<StatusResult>({ state: 'loading' });
  const [isApplying, setIsApplying] = useState(false);
  const [applicationError, setApplicationError] = useState('');
  const [applicationNotice, setApplicationNotice] = useState('');
  const [verifiedEarnings, setVerifiedEarnings] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'unavailable';
    currency?: string;
    amountCents?: string;
  }>({ state: 'idle' });
  const activeChannelId = profile.channels.some((channel) => channel.id === selectedChannelId)
    ? selectedChannelId
    : profile.channels[0]?.id ?? '';

  useEffect(() => {
    if (!activeChannelId) return;
    const controller = new AbortController();
    apiClient.get<unknown>('/api/v1/wtpp/status', {
      signal: controller.signal,
      params: { channelId: activeChannelId },
    })
      .then(({ data }) => {
        if (isStudioMonetizationStatus(data) && data.channelId === activeChannelId) {
          setResult({ state: 'ready', value: data });
        } else {
          setResult({ state: 'error', message: 'Monetization status could not be verified.' });
        }
      })
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return;
        if (axios.isAxiosError(requestError) && requestError.response?.status === 404) {
          setResult({ state: 'no-channel' });
        } else {
          setResult({ state: 'error', message: 'Monetization status is unavailable right now. Please try again later.' });
        }
      });
    return () => controller.abort();
  }, [activeChannelId, attempt]);

  useEffect(() => {
    if (result.state !== 'ready' || !result.value.isMonetized) {
      setVerifiedEarnings({ state: 'idle' });
      return;
    }

    const controller = new AbortController();
    setVerifiedEarnings({ state: 'loading' });

    void (async () => {
      try {
        const [overviewResponse, earningsResponse] = await Promise.all([
          apiClient.get<CreatorFinancialOverviewResponse>('/api/v1/wallet/overview', {
            signal: controller.signal,
            params: { channelId: activeChannelId },
          }),
          apiClient.get<CreatorEarningsBreakdownResponse>('/api/v1/wallet/earnings-breakdown', {
            signal: controller.signal,
            params: { channelId: activeChannelId },
          }),
        ]);

        const currency = overviewResponse.data.designatedWalletCurrency;
        const earnings = earningsResponse.data.summaryByCurrency[currency];
        if (!earnings) {
          setVerifiedEarnings({ state: 'ready', currency });
          return;
        }

        setVerifiedEarnings({
          state: 'ready',
          currency,
          amountCents: earnings.creatorAttributableCents,
        });
      } catch (error) {
        if (axios.isAxiosError(error) && error.code === 'ERR_CANCELED') return;
        setVerifiedEarnings({ state: 'unavailable' });
      }
    })();

    return () => controller.abort();
  }, [activeChannelId, result]);

  const handleChannelChange = (channelId: string) => {
    setSelectedChannelId(channelId);
    setResult({ state: 'loading' });
    setApplicationError('');
    setApplicationNotice('');
    setVerifiedEarnings({ state: 'idle' });
  };

  const channelSelector = profile.channels.length > 0 ? (
    <StudioChannelSelect
      channels={profile.channels}
      value={activeChannelId}
      onChange={handleChannelChange}
    />
  ) : null;

  const handleApply = async () => {
    if (result.state !== 'ready' || result.value.channelId !== activeChannelId || !result.value.canApply || isApplying) return;

    setIsApplying(true);
    setApplicationError('');
    setApplicationNotice('');
    try {
      const { data } = await apiClient.post<unknown>('/api/v1/wtpp/apply', { channelId: activeChannelId });
      if (!isPendingApplication(data)) {
        throw new Error('The server did not confirm a pending application.');
      }
      setResult({
        state: 'ready',
        value: { ...result.value, applicationStatus: 'PENDING', canApply: false, reviewerNotes: null, reviewedAt: null },
      });
      setApplicationNotice('Your application was submitted and is pending administrator review.');
    } catch {
      setApplicationError('The application could not be confirmed. Please try again later.');
    } finally {
      setIsApplying(false);
    }
  };

  if (profile.channels.length === 0 || result.state === 'no-channel') {
    return (
      <section className="mx-auto max-w-3xl rounded-card border border-border bg-surface-light p-6 dark:bg-surface-dark sm:p-8">
        {channelSelector && <div className="mb-5">{channelSelector}</div>}
        <h1 className="text-xl font-bold">Create a channel to continue</h1>
        <p className="mt-2 text-sm text-text-muted">Create a channel to submit a monetization application.</p>
        <Link to="/studio/content" className="mt-5 inline-flex rounded-control bg-brand-action px-4 py-2 font-semibold text-brand-foreground hover:bg-brand-action-hover">
          Go to channel content
        </Link>
      </section>
    );
  }

  if (result.state === 'loading') {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {channelSelector}
        <p role="status" className="p-4 text-sm text-text-muted">Loading monetization status…</p>
      </div>
    );
  }

  if (result.state === 'error') {
    return (
      <section role="alert" className="mx-auto max-w-3xl rounded-card border border-border bg-surface-light p-6 dark:bg-surface-dark">
        {channelSelector && <div className="mb-5">{channelSelector}</div>}
        <h1 className="text-xl font-bold">Monetization status unavailable</h1>
        <p className="mt-2 text-sm text-text-muted">{result.message}</p>
        <button
          type="button"
          onClick={() => {
            setResult({ state: 'loading' });
            setAttempt((current) => current + 1);
          }}
          className="mt-4 rounded-control bg-surface-subtle px-4 py-2 text-sm font-semibold hover:bg-surface-hover"
        >
          Retry
        </button>
      </section>
    );
  }

  const status = result.value;

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">WatchTube Partner Program</h1>
          <p className="mt-1 text-sm text-text-muted">
            All creators may apply; administrators review applications manually. There are no subscriber or watch-hour thresholds.
          </p>
        </div>
        {channelSelector}
      </header>

      {applicationNotice && (
        <p role="status" className="rounded-control border border-border bg-surface-light p-4 text-sm dark:bg-surface-dark">
          {applicationNotice}
        </p>
      )}

      {status.isMonetized ? (
        <div className="space-y-6">
          <section className="rounded-card border border-green-300 bg-green-50 p-6 dark:border-green-800 dark:bg-green-950/30">
            <div className="flex items-start gap-4">
              <CircleDollarSign aria-hidden="true" className="h-8 w-8 shrink-0 text-green-700 dark:text-green-400" />
              <div>
                <h2 className="text-lg font-bold text-green-900 dark:text-green-300">Partner Program Approved</h2>
                <p className="mt-1 text-sm text-green-800 dark:text-green-200">
                  This channel is approved for the WatchTube Partner Program.
                </p>
              </div>
            </div>
          </section>
          <section className="rounded-card border border-border bg-surface-light p-5 dark:bg-surface-dark sm:p-6">
            <h2 className="font-semibold">Verified earnings</h2>
            {verifiedEarnings.state === 'loading' && (
              <p role="status" className="mt-2 text-sm text-text-muted">Checking recorded verified earnings…</p>
            )}
            {verifiedEarnings.state === 'unavailable' && (
              <p className="mt-2 text-sm text-text-muted">Verified earnings information is temporarily unavailable.</p>
            )}
            {verifiedEarnings.state === 'ready' && verifiedEarnings.currency && (
              <p className="mt-2 text-sm text-text-muted">
                {verifiedEarnings.amountCents
                  ? `Verified creator earnings: ${formatMinorUnits(verifiedEarnings.amountCents, verifiedEarnings.currency)}.`
                  : `No verified earnings have been recorded in ${verifiedEarnings.currency} yet.`}
              </p>
            )}
          </section>
        </div>
      ) : (
        <section className="rounded-card border border-border bg-surface-light p-5 dark:bg-surface-dark sm:p-6">
          <h2 className="text-lg font-semibold">Application status</h2>
          <p className="mt-1 text-sm text-text-muted">
            Creators may upload and publish videos regardless of monetization status. Applying does not guarantee approval.
          </p>

          <div className="mt-5 border-t border-divider pt-5">
            {status.applicationStatus === 'PENDING' && (
              <p role="status" className="font-semibold">Application pending administrator review.</p>
            )}
            {status.applicationStatus === 'NOT_APPLIED' && (
              <p>No application has been submitted for this channel.</p>
            )}
            {status.applicationStatus === 'APPROVED' && (
              <p role="status" className="font-semibold">
                Your application is approved. Monetization has not been enabled for this channel yet.
              </p>
            )}
            {status.applicationStatus === 'REJECTED' && (
              <div className="space-y-2">
                <p className="font-semibold text-status-warning">The previous application was rejected.</p>
                {status.reviewerNotes && (
                  <p className="rounded-control bg-surface-subtle p-3 text-sm">
                    Reviewer note: {status.reviewerNotes}
                  </p>
                )}
                <p className="text-sm text-text-muted">You may reapply immediately after addressing the reviewer’s feedback.</p>
              </div>
            )}
            {status.canApply && (
              <button
                type="button"
                onClick={handleApply}
                disabled={isApplying}
                className="mt-4 rounded-full bg-brand-action px-6 py-2.5 font-semibold text-brand-foreground transition hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isApplying ? 'Submitting…' : status.applicationStatus === 'REJECTED' ? 'Reapply to WTPP' : 'Apply to WTPP'}
              </button>
            )}
            {applicationError && <p role="alert" className="mt-3 text-sm text-status-warning">{applicationError}</p>}
          </div>
        </section>
      )}

      <section className="rounded-card border border-border bg-surface-light p-5 dark:bg-surface-dark sm:p-6">
        <h2 className="font-semibold">Program Information</h2>
        <p className="mt-2 text-sm text-text-muted">
          WatchTube Partner Program membership requires administrator approval; applying does not guarantee approval. Financial tools such as balance details and withdrawal requests are not available in Creator Studio at this time. No fees or payout schedule are provided here.
        </p>
      </section>
    </section>
  );
}
