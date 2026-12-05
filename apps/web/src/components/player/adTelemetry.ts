/**
 * WatchTube Ad Telemetry & Milestone Dispatcher
 *
 * Implements client-side telemetry reporting for ad playback milestones
 * (AD_LOADED, AD_IMPRESSION, FIRST_QUARTILE, MIDPOINT, THIRD_QUARTILE,
 * COMPLETED, SKIPPED, ERROR) with strict single-dispatch deduplication and fail-open resilience.
 */

import { apiClient } from '../../api/apiClient';
import type { PlayerAdEvent } from './adTypes';

export interface AdTelemetryParams {
  token: string;
  eventType: PlayerAdEvent;
  playbackTimeSeconds?: number;
  errorCode?: string;
  decisionId?: string;
  sessionId?: string;
  videoId?: string;
  placement?: string;
}

export type AdEventSender = (url: string, payload: unknown) => Promise<unknown>;

/**
 * Dispatches an ad telemetry event to the monetization backend.
 * Guaranteed to never throw: failures are caught silently to preserve viewer playback.
 */
export async function sendAdTelemetry(
  params: AdTelemetryParams,
  client: { post: (url: string, data: unknown) => Promise<unknown> } = apiClient
): Promise<boolean> {
  if (!params.token) return false;

  try {
    await client.post('/api/v1/monetization/ad-event', {
      token: params.token,
      eventType: params.eventType,
      playbackTimeSeconds: typeof params.playbackTimeSeconds === 'number' && Number.isFinite(params.playbackTimeSeconds)
        ? Math.max(0, Math.round(params.playbackTimeSeconds * 100) / 100)
        : undefined,
      errorCode: params.errorCode,
      decisionId: params.decisionId,
      sessionId: params.sessionId,
      videoId: params.videoId,
      placement: params.placement,
    });
    return true;
  } catch {
    // Fail-open: telemetry errors must never disrupt player lifecycle
    return false;
  }
}

/**
 * Dedicated tracker instance for a single ad playback session.
 * Enforces single-dispatch deduplication across all milestone events.
 */
export class AdTelemetryTracker {
  private readonly dispatched = new Set<PlayerAdEvent>();
  private isTerminated = false;

  private readonly context: {
    token: string;
    decisionId?: string;
    sessionId?: string;
    videoId?: string;
    placement?: string;
  };
  private readonly sender: (params: AdTelemetryParams) => Promise<boolean>;

  constructor(
    context: {
      token: string;
      decisionId?: string;
      sessionId?: string;
      videoId?: string;
      placement?: string;
    },
    sender: (params: AdTelemetryParams) => Promise<boolean> = sendAdTelemetry
  ) {
    this.context = context;
    this.sender = sender;
  }

  private async safeSend(params: AdTelemetryParams): Promise<boolean> {
    try {
      return await this.sender(params);
    } catch {
      return false;
    }
  }

  getDispatchedEvents(): ReadonlySet<PlayerAdEvent> {
    return this.dispatched;
  }

  hasDispatched(event: PlayerAdEvent): boolean {
    return this.dispatched.has(event);
  }

  async recordLoaded(): Promise<boolean> {
    if (this.dispatched.has('AD_LOADED') || this.isTerminated) return false;
    this.dispatched.add('AD_LOADED');
    return this.safeSend({
      ...this.context,
      eventType: 'AD_LOADED',
      playbackTimeSeconds: 0,
    });
  }

  async recordImpression(currentTime: number = 0): Promise<boolean> {
    if (this.dispatched.has('AD_IMPRESSION') || this.isTerminated) return false;
    this.dispatched.add('AD_IMPRESSION');
    return this.safeSend({
      ...this.context,
      eventType: 'AD_IMPRESSION',
      playbackTimeSeconds: currentTime,
    });
  }

  async recordClick(currentTime: number = 0): Promise<boolean> {
    if (
      this.dispatched.has('AD_CLICK') ||
      !this.dispatched.has('AD_IMPRESSION') ||
      this.dispatched.has('ERROR') ||
      this.isTerminated
    ) {
      return false;
    }
    this.dispatched.add('AD_CLICK');
    return this.safeSend({
      ...this.context,
      eventType: 'AD_CLICK',
      playbackTimeSeconds: currentTime,
    });
  }

  async updateQuartiles(currentTime: number, duration: number): Promise<void> {
    if (this.isTerminated || !Number.isFinite(duration) || duration <= 0) return;
    const progressRatio = currentTime / duration;

    if (progressRatio >= 0.25 && !this.dispatched.has('FIRST_QUARTILE')) {
      this.dispatched.add('FIRST_QUARTILE');
      void this.safeSend({
        ...this.context,
        eventType: 'FIRST_QUARTILE',
        playbackTimeSeconds: currentTime,
      });
    }

    if (progressRatio >= 0.50 && !this.dispatched.has('MIDPOINT')) {
      this.dispatched.add('MIDPOINT');
      void this.safeSend({
        ...this.context,
        eventType: 'MIDPOINT',
        playbackTimeSeconds: currentTime,
      });
    }

    if (progressRatio >= 0.75 && !this.dispatched.has('THIRD_QUARTILE')) {
      this.dispatched.add('THIRD_QUARTILE');
      void this.safeSend({
        ...this.context,
        eventType: 'THIRD_QUARTILE',
        playbackTimeSeconds: currentTime,
      });
    }
  }

  async recordCompleted(duration: number = 0): Promise<boolean> {
    if (
      this.dispatched.has('COMPLETED') ||
      this.dispatched.has('SKIPPED') ||
      this.dispatched.has('ERROR') ||
      this.isTerminated
    ) {
      return false;
    }
    this.isTerminated = true;
    this.dispatched.add('COMPLETED');
    return this.safeSend({
      ...this.context,
      eventType: 'COMPLETED',
      playbackTimeSeconds: duration,
    });
  }

  async recordSkipped(currentTime: number = 0): Promise<boolean> {
    if (
      this.dispatched.has('SKIPPED') ||
      this.dispatched.has('COMPLETED') ||
      this.dispatched.has('ERROR') ||
      this.isTerminated
    ) {
      return false;
    }
    this.isTerminated = true;
    this.dispatched.add('SKIPPED');
    return this.safeSend({
      ...this.context,
      eventType: 'SKIPPED',
      playbackTimeSeconds: currentTime,
    });
  }

  async recordError(errorCode: string = 'PLAYBACK_ERROR', currentTime: number = 0): Promise<boolean> {
    if (
      this.dispatched.has('ERROR') ||
      this.dispatched.has('COMPLETED') ||
      this.dispatched.has('SKIPPED') ||
      this.isTerminated
    ) {
      return false;
    }
    this.isTerminated = true;
    this.dispatched.add('ERROR');
    return this.safeSend({
      ...this.context,
      eventType: 'ERROR',
      errorCode,
      playbackTimeSeconds: currentTime,
    });
  }
}
