import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { apiClient } from '../../api/apiClient';
import { AdTelemetryTracker } from '../player/adTelemetry';
import type { AdDecisionPayload, AdDecisionResponse } from '../player/adTypes';
import { isValidSafeUrl } from '../player/vastParser';

export interface DisplayAdSidebarProps {
  videoId?: string;
  channelId?: string;
  className?: string;
  decisionFetcher?: (params: { placement: string; videoId?: string }) => Promise<AdDecisionResponse>;
  trackerFactory?: (context: {
    token: string;
    decisionId?: string;
    sessionId?: string;
    videoId?: string;
    placement?: string;
  }) => AdTelemetryTracker;
}

interface ActiveDisplayState {
  payload: AdDecisionPayload;
  tracker: AdTelemetryTracker;
  token?: string;
}

export function DisplayAdSidebar({
  videoId,
  className,
  decisionFetcher,
  trackerFactory,
}: DisplayAdSidebarProps) {
  const [adState, setAdState] = useState<ActiveDisplayState | null>(null);
  const [hasError, setHasError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const containerRef = useRef<HTMLElement | null>(null);
  const trackerRef = useRef<AdTelemetryTracker | null>(null);
  const impressionSentRef = useRef(false);

  useEffect(() => {
    // Reset state on video change
    setAdState(null);
    setHasError(false);
    setIsLoaded(false);
    impressionSentRef.current = false;
    trackerRef.current = null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, 2000);

    const fetchAd = async () => {
      try {
        let response: AdDecisionResponse;

        if (decisionFetcher) {
          response = await decisionFetcher({
            placement: 'DISPLAY_SIDEBAR',
            videoId,
          });
        } else {
          const res = await apiClient.post<AdDecisionResponse>(
            '/api/v1/monetization/decision',
            {
              placement: 'DISPLAY_SIDEBAR',
              videoId,
            },
            { signal: controller.signal }
          );
          response = res.data;
        }

        if (response?.decision !== 'SERVE' || !response.payload) {
          return;
        }

        const payload = response.payload;
        const imageUrl = payload.imageUrl;
        const targetUrl = payload.targetUrl;

        // Security: validate image and target URLs
        if (!isValidSafeUrl(imageUrl) || !isValidSafeUrl(targetUrl)) {
          return;
        }

        const token = response.trackingToken || response.adToken;
        let tracker: AdTelemetryTracker;

        if (trackerFactory && token) {
          tracker = trackerFactory({
            token,
            decisionId: response.decisionId,
            sessionId: response.sessionId,
            videoId,
            placement: 'DISPLAY_SIDEBAR',
          });
        } else if (token) {
          tracker = new AdTelemetryTracker({
            token,
            decisionId: response.decisionId,
            sessionId: response.sessionId,
            videoId,
            placement: 'DISPLAY_SIDEBAR',
          });
        } else {
          // If no token, create a mock tracker
          tracker = new AdTelemetryTracker({
            token: 'no-token',
            placement: 'DISPLAY_SIDEBAR',
          });
        }

        trackerRef.current = tracker;
        void tracker.recordLoaded();

        setAdState({
          payload,
          tracker,
          token,
        });
        setIsLoaded(true);
      } catch {
        // Fail-open: network error, timeout, or abort cleanly collapses
      } finally {
        clearTimeout(timeoutId);
      }
    };

    void fetchAd();

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [videoId, decisionFetcher, trackerFactory]);

  // Viewport / Impression Observer
  useEffect(() => {
    if (!adState || !isLoaded || impressionSentRef.current) return;

    const tracker = trackerRef.current;
    if (!tracker) return;

    if (typeof IntersectionObserver !== 'undefined' && containerRef.current) {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && !impressionSentRef.current) {
              impressionSentRef.current = true;
              void tracker.recordImpression();
              observer.disconnect();
              break;
            }
          }
        },
        { threshold: 0.2 }
      );

      observer.observe(containerRef.current);

      return () => {
        observer.disconnect();
      };
    } else {
      // In SSR or non-IntersectionObserver environments, record impression upon active rendering
      impressionSentRef.current = true;
      void tracker.recordImpression();
    }
  }, [adState, isLoaded]);

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    // Prevent event from bubbling up to video player or layout controls
    e.stopPropagation();

    const tracker = trackerRef.current;
    if (tracker) {
      void tracker.recordClick();
    }
  };

  const handleImageError = () => {
    setHasError(true);
    const tracker = trackerRef.current;
    if (tracker) {
      void tracker.recordError('IMAGE_LOAD_FAILED');
    }
  };

  // If no ad was filled, an error occurred, or the image failed to load, collapse completely (0px)
  if (hasError || !adState || !adState.payload) {
    return null;
  }

  const { payload } = adState;
  const title = payload.title || 'Sponsored Advertisement';
  const description = payload.description;
  const ctaText = payload.ctaText || 'Learn More';
  const targetUrl = payload.targetUrl!;
  const imageUrl = payload.imageUrl!;

  return (
    <aside
      ref={containerRef}
      aria-label="Advertisement"
      role="complementary"
      className={`mb-6 overflow-hidden rounded-card border border-border/60 bg-surface-subtle p-3.5 transition hover:border-border ${className || ''}`}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="rounded bg-brand-light/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand-dark">
          Sponsored
        </span>
        <span className="text-[11px] text-text-muted">Ad</span>
      </div>

      <a
        href={targetUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={`Sponsored advertisement: ${title}. Opens in a new tab.`}
        className="group block"
      >
        <div className="relative aspect-video w-full overflow-hidden rounded-md bg-surface-raised">
          <img
            src={imageUrl}
            alt={title}
            loading="lazy"
            onError={handleImageError}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
          />
        </div>

        <h3 className="mt-2.5 line-clamp-2 text-sm font-semibold leading-snug text-text-primary group-hover:text-brand-dark">
          {title}
        </h3>

        {description && (
          <p className="mt-1 line-clamp-2 text-xs text-text-muted">
            {description}
          </p>
        )}

        <div className="mt-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-action px-3 py-1.5 text-xs font-semibold text-brand-foreground transition hover:bg-brand-action-hover">
            <span>{ctaText}</span>
            <ExternalLink className="h-3 w-3" />
          </span>
        </div>
      </a>
    </aside>
  );
}
