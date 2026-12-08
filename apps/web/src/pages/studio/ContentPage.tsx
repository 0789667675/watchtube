import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import axios from 'axios';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { UploadModal } from '../../components/studio/UploadModal';
import { ChannelOnboardingModal } from '../../components/studio/ChannelOnboardingModal';
import { SignInLink } from '../../components/account/SignInLink';
import { apiClient, getApiErrorMessage } from '../../api/apiClient';
import { StudioChannelSelect } from './StudioChannelSelect';
import type { StudioChannel, StudioOutletContext } from './studioApi';

interface OwnedVideo {
  id: string;
  isShort?: boolean;
  channelId: string;
  title: string;
  status: string;
  visibility: string;
  thumbnailUrl: string | null;
  viewsCount: number;
  createdAt: string;
}

interface VideoListResult {
  key: string;
  status: 'loading' | 'ready' | 'error';
  videos: OwnedVideo[];
  pagination: { page: number; limit: number; hasMore: boolean };
  error: string;
  unauthorized: boolean;
}

export function ContentPage() {
  const { profile, addChannel } = useOutletContext<StudioOutletContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedChannelId, setSelectedChannelId] = useState(profile.channels[0]?.id ?? '');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [videoListResult, setVideoListResult] = useState<VideoListResult>({
    key: '',
    status: 'loading',
    videos: [],
    pagination: { page: 1, limit: 20, hasMore: false },
    error: '',
    unauthorized: false,
  });
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadIsShort, setUploadIsShort] = useState(false);
  const [videoToEdit, setVideoToEdit] = useState<string | null>(null);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(profile.channels.length === 0);
  const activeChannelId = profile.channels.some((channel) => channel.id === selectedChannelId)
    ? selectedChannelId
    : profile.channels[0]?.id ?? '';
  const requestedUpload = searchParams.get('upload');

  useEffect(() => {
    if (requestedUpload !== 'video' && requestedUpload !== 'short') return;
    if (profile.channels.length > 0) {
      setVideoToEdit(null);
      setUploadIsShort(requestedUpload === 'short');
      setIsUploadOpen(true);
    }
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('upload');
      return next;
    }, { replace: true });
  }, [profile.channels.length, requestedUpload, setSearchParams]);

  const requestKey = JSON.stringify([refreshKey, page, activeChannelId, selectedStatus, search]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (activeChannelId) params.set('channelId', activeChannelId);
    if (selectedStatus) params.set('status', selectedStatus);
    if (search) params.set('q', search);
    apiClient.get<{
      videos: OwnedVideo[];
      pagination: VideoListResult['pagination'];
    }>(`/api/v1/videos/mine?${params.toString()}`, { signal: controller.signal })
      .then(({ data }) => setVideoListResult({
        key: requestKey,
        status: 'ready',
        videos: data.videos,
        pagination: data.pagination,
        error: '',
        unauthorized: false,
      }))
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return;
        setVideoListResult({
          key: requestKey,
          status: 'error',
          videos: [],
          pagination: { page, limit: 20, hasMore: false },
          error: getApiErrorMessage(requestError, 'Your videos could not be loaded.'),
          unauthorized: axios.isAxiosError(requestError) && requestError.response?.status === 401,
        });
      });
    return () => controller.abort();
  }, [refreshKey, page, activeChannelId, selectedStatus, search, requestKey]);

  const isLoadingVideos = videoListResult.key !== requestKey || videoListResult.status === 'loading';
  const videos = videoListResult.key === requestKey ? videoListResult.videos : [];
  const contentError = videoListResult.key === requestKey ? videoListResult.error : '';
  const isUnauthorized = videoListResult.key === requestKey && videoListResult.unauthorized;
  const pagination = videoListResult.key === requestKey
    ? videoListResult.pagination
    : { page, limit: 20, hasMore: false };
  const refreshVideos = () => setRefreshKey((current) => current + 1);
  const applySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setSearch(searchDraft.trim());
  };
  const hasFilters = Boolean(
    search
    || selectedStatus
    || false,
  );

  const onChannelCreated = (channel: StudioChannel) => {
    addChannel(channel);
    setSelectedChannelId(channel.id);
    setPage(1);
  };

  return (
    <section className="mx-auto max-w-[1500px] space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Videos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => { setVideoToEdit(null); setUploadIsShort(false); setIsUploadOpen(true); }}
            disabled={!activeChannelId}
            className="rounded-control bg-brand-action px-4 py-2 text-sm font-semibold text-brand-foreground transition hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Upload video
          </button>
          <button
            type="button"
            onClick={() => { setVideoToEdit(null); setUploadIsShort(true); setIsUploadOpen(true); }}
            disabled={!activeChannelId}
            className="rounded-control border border-border px-4 py-2 text-sm font-semibold transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Upload Short
          </button>
        </div>
      </header>

      {contentError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface-light p-4 text-sm dark:bg-surface-dark">
          <span>{contentError}</span>
          {isUnauthorized ? (
            <SignInLink className="font-semibold text-brand-dark hover:underline">Sign in again</SignInLink>
          ) : (
            <button type="button" onClick={refreshVideos} className="font-semibold text-brand-dark hover:underline">
              Retry
            </button>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-card border border-border bg-surface-light dark:bg-surface-dark">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-divider px-4 py-4 sm:px-5">
          <h2 className="font-semibold">Videos</h2>
          {!isLoadingVideos && !contentError && (
            <span className="text-sm text-text-muted">{videos.length} {videos.length === 1 ? 'video' : 'videos'} on this page</span>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3 border-b border-divider px-4 py-4 sm:px-5">
          <StudioChannelSelect
            channels={profile.channels}
            value={activeChannelId}
            onChange={(channelId) => {
              setSelectedChannelId(channelId);
              setPage(1);
            }}
          />
          <form onSubmit={applySearch} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
            <label htmlFor="studio-video-search" className="sr-only">Search video titles</label>
            <input
              id="studio-video-search"
              type="search"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              maxLength={100}
              placeholder="Search video titles"
              className="min-w-48 flex-1 rounded-control border border-border bg-surface-light px-3 py-2 text-sm dark:bg-surface-dark"
            />
            <button type="submit" className="rounded-control border border-border px-3 py-2 text-sm font-medium hover:bg-surface-hover">
              Search
            </button>
          </form>
          <label className="flex items-center gap-2 text-sm font-medium">
            Status
            <select
              value={selectedStatus}
              onChange={(event) => { setSelectedStatus(event.target.value); setPage(1); }}
              className="rounded-control border border-border bg-surface-light px-3 py-2 dark:bg-surface-dark"
            >
              <option value="">All statuses</option>
              {['DRAFT', 'UPLOADING', 'UPLOADED', 'PROCESSING', 'READY_FOR_REVIEW', 'PUBLISHED', 'FAILED', 'BLOCKED', 'READY', 'REJECTED'].map((status) => (
                <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedChannelId(profile.channels[0]?.id ?? '');
                setSelectedStatus('');
                setSearchDraft('');
                setSearch('');
                setPage(1);
              }}
              className="rounded-control px-2 py-2 text-sm font-medium text-brand-dark hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
        {isLoadingVideos ? (
          <p role="status" className="p-8 text-center text-sm text-text-muted">Loading your videos…</p>
        ) : videos.length === 0 ? (
          <div className="p-8 text-center">
            {contentError ? (
              <p role="status" className="text-sm text-text-muted">Your video library is unavailable right now.</p>
            ) : (
              <>
                <h3 className="font-semibold">{hasFilters ? 'No matching videos' : 'No videos yet'}</h3>
                <p className="mt-1 text-sm text-text-muted">
                  {hasFilters
                    ? 'Try a different search or status, or clear the filters.'
                    : 'Upload a video to a channel you own to start building your library.'}
                </p>
                {!hasFilters && (
                  <button
                    type="button"
                    onClick={() => { setVideoToEdit(null); setUploadIsShort(false); setIsUploadOpen(true); }}
                    disabled={!activeChannelId}
                    className="mt-4 rounded-control bg-brand-action px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-action-hover disabled:opacity-50"
                  >
                    Upload video
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-surface-subtle text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium sm:px-5">Video</th>
                  <th scope="col" className="px-4 py-3 font-medium">Channel</th>
                  <th scope="col" className="px-4 py-3 font-medium">Visibility</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                  <th scope="col" className="px-4 py-3 font-medium">Uploaded</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Views</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {videos.map((video) => {
                  const channel = profile.channels.find((item) => item.id === video.channelId);
                  const isPlayable = ['PUBLISHED', 'READY'].includes(video.status)
                    && video.visibility !== 'PRIVATE';
                  return (
                    <tr key={video.id} className="hover:bg-surface-hover">
                      <td className="max-w-sm px-4 py-4 sm:px-5">
                        <div className="flex min-w-56 items-center gap-3">
                          {video.thumbnailUrl
                            ? <img src={video.thumbnailUrl} alt="" loading="lazy" className="aspect-video w-24 shrink-0 rounded-control object-cover" />
                            : <div aria-hidden="true" className="aspect-video w-24 shrink-0 rounded-control bg-surface-subtle" />}
                          {isPlayable ? (
                            <Link
                              to={`/watch/${encodeURIComponent(video.id)}?from=studio`}
                              className="line-clamp-2 font-medium hover:text-brand-dark hover:underline"
                            >
                              {video.title}
                            </Link>
                          ) : (
                            <span className="line-clamp-2 font-medium">{video.title}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4">{channel?.name ?? 'Channel unavailable'}</td>
                      <td className="px-4 py-4">{video.visibility}</td>
                      <td className="px-4 py-4">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                          ['PUBLISHED', 'READY'].includes(video.status)
                            ? 'bg-status-success/15 text-status-success'
                            : ['FAILED', 'BLOCKED', 'REJECTED'].includes(video.status)
                              ? 'bg-status-warning/15 text-status-warning'
                              : 'bg-surface-subtle text-text-muted'
                        }`}>
                          {video.isShort ? 'SHORT · ' : ''}{video.status.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => { setVideoToEdit(video.id); setUploadIsShort(Boolean(video.isShort)); setIsUploadOpen(true); }}
                          className="font-semibold text-brand-dark hover:underline"
                        >
                          Edit
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-text-muted">{new Date(video.createdAt).toLocaleDateString()}</td>
                      <td className="px-4 py-4 text-right tabular-nums">{new Intl.NumberFormat().format(video.viewsCount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!isLoadingVideos && !contentError && (videos.length > 0 || page > 1) && (
          <nav aria-label="Video pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-4 py-4 sm:px-5">
            <span className="text-sm text-text-muted">Page {pagination.page}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1}
                className="rounded-control border border-border px-3 py-2 text-sm font-medium hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => current + 1)}
                disabled={!pagination.hasMore}
                className="rounded-control border border-border px-3 py-2 text-sm font-medium hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </nav>
        )}
      </div>

      <UploadModal
        isOpen={isUploadOpen}
        channelId={activeChannelId}
        initialVideoId={videoToEdit}
        initialIsShort={uploadIsShort}
        onClose={() => { setIsUploadOpen(false); setVideoToEdit(null); }}
        onUploaded={refreshVideos}
      />
      <ChannelOnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        onCreated={onChannelCreated}
      />
    </section>
  );
}
