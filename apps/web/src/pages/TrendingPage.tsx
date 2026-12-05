import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, getApiErrorMessage } from '../api/apiClient';
import { NativeFeedAdCard } from '../components/advertising/NativeFeedAdCard';
import { VideoCard } from '../components/video/VideoCard';
import { EmptyState, ErrorState, LoadingState } from '../components/video/ViewerState';
import type { ViewerVideo } from '../components/video/videoTypes';

interface TrendingResponse {
  videos: ViewerVideo[];
  window?: '24h' | '7d';
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export interface TrendingContentProps {
  page: number;
  window: '24h' | '7d';
  videos: ViewerVideo[];
  hasMore: boolean;
  error: string | null;
  isLoading: boolean;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  onWindowChange?: (window: '24h' | '7d') => void;
  adSlot?: React.ReactNode;
}

export function TrendingContent({
  page,
  window = '7d',
  videos,
  hasMore,
  error,
  isLoading,
  onRetry,
  onPageChange,
  onWindowChange = () => {},
  adSlot,
}: TrendingContentProps) {
  return (
    <section className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Trending</h1>
        <p className="mt-1 text-text-muted">
          Public videos ranked by valid views, positive reactions, and comments. Times use UTC.
        </p>
        <div className="mt-4 flex gap-2" aria-label="Trending time window">
          <button
            type="button"
            aria-pressed={window === '24h'}
            onClick={() => onWindowChange('24h')}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${window === '24h' ? 'bg-brand-light/20 text-brand-dark' : 'bg-surface-subtle hover:bg-surface-hover'}`}
          >
            Past 24 hours
          </button>
          <button
            type="button"
            aria-pressed={window === '7d'}
            onClick={() => onWindowChange('7d')}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${window === '7d' ? 'bg-brand-light/20 text-brand-dark' : 'bg-surface-subtle hover:bg-surface-hover'}`}
          >
            Past 7 days
          </button>
        </div>
      </header>

      {isLoading ? (
        <LoadingState label="Loading trending videos…" layout="grid" />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : videos.length === 0 ? (
        <div className="space-y-4">
          <EmptyState title="Nothing trending yet" message="No public videos have recorded valid views, positive reactions, or comments in this time window." />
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
            {videos.slice(0, 3).map((video, index) => (
              <div key={video.id} className="relative">
                <span className="absolute -left-2 -top-2 z-10 rounded-full border border-border bg-surface-raised px-2.5 py-1 text-xs font-bold text-brand-dark">
                  #{(page - 1) * 12 + index + 1}
                </span>
                <VideoCard video={video} />
              </div>
            ))}
            {videos.length >= 3 && (adSlot !== undefined ? adSlot : <NativeFeedAdCard />)}
            {videos.slice(3).map((video, index) => (
              <div key={video.id} className="relative">
                <span className="absolute -left-2 -top-2 z-10 rounded-full border border-border bg-surface-raised px-2.5 py-1 text-xs font-bold text-brand-dark">
                  #{(page - 1) * 12 + index + 4}
                </span>
                <VideoCard video={video} />
              </div>
            ))}
          </div>
          <nav aria-label="Trending pages" className="flex items-center justify-center gap-3">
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

export function TrendingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = Number(searchParams.get('page') ?? '1');
  const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= 1000 ? parsedPage : 1;
  const window = searchParams.get('window') === '24h' ? '24h' : '7d';
  const [requestNumber, setRequestNumber] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    videos: ViewerVideo[];
    hasMore: boolean;
    error: string | null;
  }>();
  const requestKey = `${page}:${window}:${requestNumber}`;
  const resultIsCurrent = result?.key === requestKey;
  const videos = resultIsCurrent ? result.videos : [];
  const hasMore = resultIsCurrent && result.hasMore;
  const error = resultIsCurrent ? result.error : null;
  const isLoading = !resultIsCurrent;

  useEffect(() => {
    const controller = new AbortController();
    const key = `${page}:${window}:${requestNumber}`;
    apiClient.get<TrendingResponse>('/api/v1/feed/trending', {
      params: { page, window },
      signal: controller.signal,
    })
      .then(({ data }) => setResult({
        key,
        videos: data.videos,
        hasMore: data.pagination.hasMore,
        error: null,
      }))
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            key,
            videos: [],
            hasMore: false,
            error: getApiErrorMessage(requestError, 'Please try again in a moment.'),
          });
        }
      });
    return () => controller.abort();
  }, [page, window, requestNumber]);

  const goToPage = (nextPage: number) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (nextPage === 1) next.delete('page');
      else next.set('page', String(nextPage));
      return next;
    });
  };

  const goToWindow = (nextWindow: '24h' | '7d') => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('page');
      if (nextWindow === '7d') next.delete('window');
      else next.set('window', '24h');
      return next;
    });
  };

  return (
    <TrendingContent
      page={page}
      window={window}
      videos={videos}
      hasMore={hasMore}
      error={error}
      isLoading={isLoading}
      onRetry={() => setRequestNumber((number) => number + 1)}
      onPageChange={goToPage}
      onWindowChange={goToWindow}
    />
  );
}
