import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, getApiErrorMessage } from '../api/apiClient';
import { NativeFeedAdCard } from '../components/advertising/NativeFeedAdCard';
import { VideoCard } from '../components/video/VideoCard';
import { EmptyState, ErrorState, LoadingState } from '../components/video/ViewerState';
import type { ViewerVideo } from '../components/video/videoTypes';

export interface HomeContentProps {
  page: number;
  videos: ViewerVideo[];
  hasMore: boolean;
  error: string | null;
  isLoading: boolean;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  adSlot?: React.ReactNode;
}

export function HomeContent({
  page,
  videos,
  hasMore,
  error,
  isLoading,
  onRetry,
  onPageChange,
  adSlot,
}: HomeContentProps) {
  return (
    <section className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Discover</h1>
        </div>
      </header>

      {isLoading ? (
        <LoadingState label="Loading videos…" layout="grid" />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : videos.length === 0 ? (
        <div className="space-y-4">
          <EmptyState title="No videos yet" />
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
            {videos.slice(0, 3).map((video) => <VideoCard key={video.id} video={video} />)}
            {videos.length >= 3 && (adSlot !== undefined ? adSlot : <NativeFeedAdCard />)}
            {videos.slice(3).map((video) => <VideoCard key={video.id} video={video} />)}
          </div>
          {(page > 1 || hasMore) && (
            <nav aria-label="Home pages" className="flex items-center justify-center gap-3">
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
          )}
        </div>
      )}
    </section>
  );
}

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = Number(searchParams.get('page') ?? '1');
  const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= 1000 ? parsedPage : 1;
  const [requestNumber, setRequestNumber] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    videos: ViewerVideo[];
    hasMore: boolean;
    error: string | null;
  }>();
  const requestKey = `${page}:${requestNumber}`;
  const resultIsCurrent = result?.key === requestKey;
  const videos = resultIsCurrent ? result.videos : [];
  const hasMore = resultIsCurrent && result.hasMore;
  const error = resultIsCurrent ? result.error : null;
  const isLoading = !resultIsCurrent;

  useEffect(() => {
    const controller = new AbortController();
    const key = `${page}:${requestNumber}`;

    const PAGE_SIZE = 12;

    apiClient.get<ViewerVideo[] | { videos: ViewerVideo[]; pagination?: { hasMore?: boolean } }>('/api/v1/videos', {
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
            error: null,
          });
        } else {
          const items = Array.isArray(data) ? data : [];
          const hasMore = items.length > PAGE_SIZE;
          setResult({
            key,
            videos: hasMore ? items.slice(0, PAGE_SIZE) : items,
            hasMore,
            error: null,
          });
        }
      })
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
    <HomeContent
      page={page}
      videos={videos}
      hasMore={hasMore}
      error={error}
      isLoading={isLoading}
      onRetry={() => setRequestNumber((number) => number + 1)}
      onPageChange={goToPage}
    />
  );
}
