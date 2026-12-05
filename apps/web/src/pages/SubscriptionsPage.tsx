import { useEffect, useState } from 'react';
import axios from 'axios';
import { useSearchParams } from 'react-router-dom';
import { SignInLink } from '../components/account/SignInLink';
import { apiClient, getApiErrorMessage } from '../api/apiClient';
import { VideoCard } from '../components/video/VideoCard';
import { EmptyState, ErrorState, LoadingState } from '../components/video/ViewerState';
import type { ViewerVideo } from '../components/video/videoTypes';

export interface SubscriptionsContentProps {
  page: number;
  videos: ViewerVideo[];
  hasMore: boolean;
  isSignedOut: boolean;
  error: string | null;
  isLoading: boolean;
  onRetry: () => void;
  onPageChange: (page: number) => void;
}

export function SubscriptionsContent({
  page,
  videos,
  hasMore,
  isSignedOut,
  error,
  isLoading,
  onRetry,
  onPageChange,
}: SubscriptionsContentProps) {
  return (
    <section className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Subscriptions</h1>
        <p className="mt-1 text-text-muted">Recent videos from channels you follow.</p>
      </header>

      {isLoading ? (
        <LoadingState label="Loading subscriptions…" layout="grid" />
      ) : isSignedOut ? (
        <div className="mx-auto max-w-xl py-16 text-center">
          <h2 className="font-semibold">Sign in to see your subscriptions</h2>
          <p className="mt-2 text-sm text-text-muted">Your subscribed channels and their latest videos will appear here.</p>
          <SignInLink className="mt-5 inline-flex rounded-control bg-brand-action px-5 py-2.5 font-semibold text-brand-foreground hover:bg-brand-action-hover">
            Sign in
          </SignInLink>
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : videos.length === 0 ? (
        <div className="space-y-4">
          <EmptyState title="No videos in your feed yet" message="New public videos from channels you subscribe to will appear here." />
          {page > 1 && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => onPageChange(page - 1)}
                className="min-h-11 rounded-control border border-border px-4 py-2 text-sm font-semibold"
              >
                Previous page
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {videos.map((video) => <VideoCard key={video.id} video={video} />)}
          </div>
          <nav aria-label="Subscriptions pages" className="flex items-center justify-center gap-3">
            {page > 1 && (
              <button
                type="button"
                onClick={() => onPageChange(page - 1)}
                className="min-h-11 rounded-control border border-border px-4 py-2 text-sm font-semibold"
              >
                Previous
              </button>
            )}
            <span className="text-sm text-text-muted">Page {page}</span>
            {hasMore && (
              <button
                type="button"
                onClick={() => onPageChange(page + 1)}
                className="min-h-11 rounded-control border border-border px-4 py-2 text-sm font-semibold"
              >
                Next
              </button>
            )}
          </nav>
        </div>
      )}
    </section>
  );
}

export function SubscriptionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = Number(searchParams.get('page') ?? '1');
  const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= 1000 ? parsedPage : 1;
  const [requestNumber, setRequestNumber] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    videos: ViewerVideo[];
    hasMore: boolean;
    isSignedOut: boolean;
    error: string | null;
  }>();
  const requestKey = `${page}:${requestNumber}`;
  const resultIsCurrent = result?.key === requestKey;
  const videos = resultIsCurrent ? result.videos : [];
  const hasMore = resultIsCurrent && result.hasMore;
  const isSignedOut = resultIsCurrent && result.isSignedOut;
  const error = resultIsCurrent ? result.error : null;
  const isLoading = !resultIsCurrent;

  useEffect(() => {
    const controller = new AbortController();
    const key = `${page}:${requestNumber}`;

    const PAGE_SIZE = 12;

    apiClient.get<ViewerVideo[] | { videos: ViewerVideo[]; pagination?: { hasMore?: boolean } }>('/api/v1/feed/subscriptions', {
      params: { page, limit: PAGE_SIZE + 1 },
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray((data as { videos?: unknown }).videos)) {
          const envelope = data as { videos: ViewerVideo[]; pagination?: { hasMore?: boolean } };
          const items = envelope.videos;
          const hasMore = envelope.pagination?.hasMore ?? items.length > PAGE_SIZE;
          setResult({
            key,
            videos: items.slice(0, PAGE_SIZE),
            hasMore,
            isSignedOut: false,
            error: null,
          });
        } else {
          const items = Array.isArray(data) ? data : [];
          const hasMore = items.length > PAGE_SIZE;
          setResult({
            key,
            videos: hasMore ? items.slice(0, PAGE_SIZE) : items,
            hasMore,
            isSignedOut: false,
            error: null,
          });
        }
      })
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return;
        if (axios.isAxiosError(requestError) && requestError.response?.status === 401) {
          setResult({
            key,
            videos: [],
            hasMore: false,
            isSignedOut: true,
            error: null,
          });
        } else {
          setResult({
            key,
            videos: [],
            hasMore: false,
            isSignedOut: false,
            error: getApiErrorMessage(requestError, 'Please try again in a moment.'),
          });
        }
      });
    return () => controller.abort();
  }, [page, requestNumber]);

  const goToPage = (nextPage: number) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (nextPage === 1) next.delete('page');
      else next.set('page', String(nextPage));
      return next;
    });
  };

  return (
    <SubscriptionsContent
      page={page}
      videos={videos}
      hasMore={hasMore}
      isSignedOut={isSignedOut}
      error={error}
      isLoading={isLoading}
      onRetry={() => setRequestNumber((number) => number + 1)}
      onPageChange={goToPage}
    />
  );
}
