import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { apiClient } from '../../api/apiClient';
import { AdTelemetryTracker } from '../player/adTelemetry';
import type { AdDecisionPayload, AdDecisionResponse } from '../player/adTypes';
import { isValidSafeUrl } from '../player/vastParser';

export interface NativeFeedAdCardProps {
  className?: string;
  renderedAdIds?: Set<string>;
  decisionFetcher?: () => Promise<AdDecisionResponse>;
  trackerFactory?: (context: {
    token: string;
    decisionId?: string;
    sessionId?: string;
    placement?: string;
  }) => AdTelemetryTracker;
}

interface ActiveNativeAdState {
  payload: AdDecisionPayload;
  tracker: AdTelemetryTracker;
  adId?: string;
  token?: string;
}

export function NativeFeedAdCard({
  className,
  renderedAdIds,
  decisionFetcher,
  trackerFactory,
}: NativeFeedAdCardProps) {
  const [adState, setAdState] = useState<ActiveNativeAdState | null>(null);
  const [hasError, setHasError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  const trackerRef = useRef<AdTelemetryTracker | null>(null);
  const impressionSentRef = useRef(false);

  useEffect(() => {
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
          response = await decisionFetcher();
        } else {
          const res = await apiClient.post<AdDecisionResponse>(
            '/api/v1/monetization/decision',
            {
              placement: 'NATIVE_FEED',
            },
            { signal: controller.signal }
          );
          response = res.data;
        }

        if (response?.decision !== 'SERVE' || !response.payload) {
          return;
        }

        const adId = response.adId || response.decisionId;

        // Duplicate prevention: do not display duplicate ads in the same feed response
        if (adId && renderedAdIds) {
          if (renderedAdIds.has(adId)) {
            return;
          }
          renderedAdIds.add(adId);
        }

        const payload = response.payload;
        const imageUrl = payload.imageUrl;
        const targetUrl = payload.targetUrl;

        // Validate media and target URLs for security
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
            placement: 'NATIVE_FEED',
          });
        } else if (token) {
          tracker = new AdTelemetryTracker({
            token,
            decisionId: response.decisionId,
            sessionId: response.sessionId,
            placement: 'NATIVE_FEED',
          });
        } else {
          tracker = new AdTelemetryTracker({
            token: 'no-token',
            placement: 'NATIVE_FEED',
          });
        }

        trackerRef.current = tracker;
        void tracker.recordLoaded();

        setAdState({
          payload,
          tracker,
          adId,
          token,
        });
        setIsLoaded(true);
      } catch {
        // Fail-open: errors silently collapse
      } finally {
        clearTimeout(timeoutId);
      }
    };

    void fetchAd();

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [decisionFetcher, trackerFactory, renderedAdIds]);

  // Viewport / Impression Observer
  useEffect(() => {
    if (!adState || !isLoaded || impressionSentRef.current) return;

    const tracker = trackerRef.current;
    if (!tracker) return;

    if (typeof IntersectionObserver !== 'undefined' && cardRef.current) {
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

      observer.observe(cardRef.current);

      return () => {
        observer.disconnect();
      };
    } else {
      // In SSR or non-IntersectionObserver test environments, record impression on active render
      impressionSentRef.current = true;
      void tracker.recordImpression();
    }
  }, [adState, isLoaded]);

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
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

  // If no fill, network failure, or image error, omit the placement without leaving a gap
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
    <article
      ref={cardRef}
      aria-label={`Sponsored: ${title}`}
      className={`group min-w-0 flex flex-col justify-between rounded-card border border-border/40 bg-surface-subtle/40 p-2.5 transition hover:border-border sm:p-3 ${className || ''}`}
    >
      <div>
        <a
          href={targetUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleClick}
          aria-label={`Sponsored: ${title}. Opens in a new tab.`}
          className="block"
        >
          <div className="relative aspect-video overflow-hidden rounded-card bg-surface-subtle">
            <span className="absolute left-2 top-2 z-10 rounded bg-black/85 px-2 py-0.5 text-[11px] font-bold tracking-wide text-brand-light">
              Sponsored
            </span>
            <img
              src={imageUrl}
              alt={title}
              loading="lazy"
              onError={handleImageError}
              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
            />
          </div>
        </a>

        <div className="mt-3 flex gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-light/20 text-xs font-bold text-brand-dark"
          >
            Ad
          </div>
          <div className="min-w-0 flex-1">
            <a
              href={targetUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleClick}
              className="block"
            >
              <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-text-primary transition group-hover:text-brand-dark">
                {title}
              </h2>
            </a>
            <p className="mt-1 line-clamp-1 text-xs text-text-muted">
              {description || 'Promoted'}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-3 pt-2 border-t border-border/20">
        <a
          href={targetUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-dark hover:underline"
        >
          <span>{ctaText}</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </article>
  );
}
