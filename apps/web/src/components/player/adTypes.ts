/**
 * WatchTube Video Player Advertising Types & Contracts
 */

export type AdPlacement =
  | 'PRE_ROLL'
  | 'MID_ROLL'
  | 'POST_ROLL'
  | 'DISPLAY_BANNER'
  | 'DISPLAY_SIDEBAR'
  | 'NATIVE_FEED';

export type AdFormat =
  | 'VAST_URL'
  | 'DIRECT_VIDEO'
  | 'IMAGE_BANNER'
  | 'HTML_SNIPPET';

export type PlayerAdEvent =
  | 'AD_REQUEST'
  | 'AD_LOADED'
  | 'AD_IMPRESSION'
  | 'AD_VIEWABLE'
  | 'AD_CLICK'
  | 'FIRST_QUARTILE'
  | 'MIDPOINT'
  | 'THIRD_QUARTILE'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'ERROR';

export interface VastCompanionCreative {
  imageUrl: string;
  targetUrl?: string;
  width?: number;
  height?: number;
  altText?: string;
}

export interface ParsedVastCreative {
  mediaUrl: string;
  durationSeconds: number;
  skipOffsetSeconds: number;
  clickThroughUrl?: string;
  title?: string;
  description?: string;
  ctaText?: string;
  companion?: VastCompanionCreative;
}

export interface AdDecisionPayload {
  vastTagUrl?: string;
  videoUrl?: string;
  imageUrl?: string;
  targetUrl?: string;
  title?: string;
  description?: string;
  ctaText?: string;
  skipOffsetSeconds?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
  advertiserName?: string;
}

export interface AdDecisionResponse {
  decision: 'SERVE' | 'NO_FILL' | 'ERROR';
  placement?: AdPlacement;
  provider?: string;
  providerId?: string;
  providerType?: string;
  format?: AdFormat;
  adId?: string;
  decisionId?: string;
  sessionId?: string;
  trackingToken?: string;
  adToken?: string; // legacy alias
  payload?: AdDecisionPayload;
  // Direct fields (legacy compatibility)
  adMediaUrl?: string;
  adDurationSeconds?: number;
  skipOffsetSeconds?: number;
  fallbackAction?: 'FAIL_OPEN' | 'TRY_NEXT_PROVIDER';
  reason?: string;
}

export interface ActiveAdState {
  isServing: boolean;
  adMediaUrl: string;
  adDurationSeconds: number;
  remainingSeconds: number;
  canSkip: boolean;
  skipOffsetSeconds: number;
  adToken?: string;
  sessionId?: string;
  decisionId?: string;
  provider?: string;
  title?: string;
  description?: string;
  targetUrl?: string;
  ctaText?: string;
  companion?: VastCompanionCreative;
}
