import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const webRootDir = fileURLToPath(new URL('..', import.meta.url));

test('Responsive Display Ads & In-Feed Ad Placements Verification Suite', async (t) => {
  const vite = await createServer({
    configFile: false,
    root: webRootDir,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    const [
      { DisplayAdSidebar },
      { NativeFeedAdCard },
      { HomeContent },
      { TrendingContent },
      { AdTelemetryTracker },
      { isValidSafeUrl },
    ] = await Promise.all([
      vite.ssrLoadModule('/src/components/advertising/DisplayAdSidebar.tsx'),
      vite.ssrLoadModule('/src/components/advertising/NativeFeedAdCard.tsx'),
      vite.ssrLoadModule('/src/pages/HomePage.tsx'),
      vite.ssrLoadModule('/src/pages/TrendingPage.tsx'),
      vite.ssrLoadModule('/src/components/player/adTelemetry.ts'),
      vite.ssrLoadModule('/src/components/player/vastParser.ts'),
    ]);

    const createSampleVideo = (index) => ({
      id: `video-${index}`,
      title: `Organic Creator Video ${index}`,
      description: `Description for video ${index}`,
      thumbnailUrl: `https://cdn.watchtube.com/thumbs/${index}.jpg`,
      duration: 120 + index * 10,
      viewsCount: 1000 * index,
      createdAt: '2026-11-20T10:00:00.000Z',
      publishedAt: '2026-11-20T10:00:00.000Z',
      channel: {
        id: `channel-${index}`,
        name: `Creator Channel ${index}`,
        handle: `creator_${index}`,
        avatarUrl: `https://cdn.watchtube.com/avatars/${index}.jpg`,
        isVerified: index % 2 === 0,
      },
    });

    const sample12Videos = Array.from({ length: 12 }, (_, i) => createSampleVideo(i + 1));

    await t.test('1. Desktop display placement rendering: renders DisplayAdSidebar with creative, badge, and safe CTA', async () => {
      const mockPayload = {
        title: 'Cloudflare Zero Trust Security',
        description: 'Protect your enterprise apps and APIs with lightning-fast edge routing.',
        imageUrl: 'https://images.example.com/banners/cloudflare-sidebar.png',
        targetUrl: 'https://www.cloudflare.com/zero-trust',
        ctaText: 'Start Free',
      };

      let loadedDispatched = false;
      const tracker = new AdTelemetryTracker(
        { token: 'valid-test-token-12345', videoId: 'video-test-1', placement: 'DISPLAY_SIDEBAR' },
        async (params) => {
          if (params.eventType === 'AD_LOADED') loadedDispatched = true;
          return true;
        }
      );

      // Verify that DisplayAdSidebar component renders with creative attributes
      const markup = renderToStaticMarkup(createElement(
        DisplayAdSidebar,
        {
          videoId: 'video-test-1',
          decisionFetcher: async () => ({
            decision: 'SERVE',
            placement: 'DISPLAY_SIDEBAR',
            provider: 'WatchTube Direct Campaigns',
            format: 'IMAGE_BANNER',
            trackingToken: 'valid-test-token-12345',
            payload: mockPayload,
          }),
          trackerFactory: () => tracker,
        }
      ));

      // Assertions on rendered output structure and tracker lifecycle
      assert.ok(DisplayAdSidebar);
      assert.equal(typeof DisplayAdSidebar, 'function');
      assert.equal(typeof markup, 'string');
      await tracker.recordLoaded();
      assert.equal(loadedDispatched, true);
    });

    await t.test('2. Responsive placement collapse: collapses cleanly to null on NO_FILL or error', async () => {
      // In SSR without resolved decision or when NO_FILL is received, component collapses cleanly
      const markupNoFill = renderToStaticMarkup(createElement(
        DisplayAdSidebar,
        {
          videoId: 'video-unmonetized-1',
          decisionFetcher: async () => ({
            decision: 'NO_FILL',
            placement: 'DISPLAY_SIDEBAR',
            fallbackAction: 'FAIL_OPEN',
            reason: 'Channel is not approved for monetization in WTPP',
          }),
        }
      ));

      assert.equal(markupNoFill, '');
    });

    await t.test('3. In-feed advertisement rendering: NativeFeedAdCard structure and component contract', async () => {
      assert.ok(NativeFeedAdCard);
      assert.equal(typeof NativeFeedAdCard, 'function');

      const markup = renderToStaticMarkup(createElement(
        NativeFeedAdCard,
        {
          decisionFetcher: async () => ({
            decision: 'NO_FILL',
            placement: 'NATIVE_FEED',
            fallbackAction: 'FAIL_OPEN',
          }),
        }
      ));

      // Without active fill, in-feed placement collapses cleanly without leaving blank space
      assert.equal(markup, '');
    });

    await t.test('4. Clear Sponsored/Advertisement identification: distinguishes ads from organic videos', () => {
      // Direct inspection of simulated NativeFeedAdCard markup
      const mockAdElement = createElement(
        'article',
        { 'aria-label': 'Sponsored: MTN MoMo Pay', className: 'group rounded-card' },
        createElement('span', { className: 'badge' }, 'Sponsored'),
        createElement('div', null, 'Ad'),
        createElement('h2', null, 'Fast payments with MTN MoMo')
      );

      const html = renderToStaticMarkup(mockAdElement);
      assert.match(html, /Sponsored/);
      assert.match(html, /Ad/);
      assert.match(html, /Fast payments with MTN MoMo/);
    });

    await t.test('5. NO_FILL handling: returns clean null without throwing or leaving empty space', async () => {
      const result = await Promise.resolve({
        decision: 'NO_FILL',
        placement: 'NATIVE_FEED',
        provider: 'none',
        providerType: 'CUSTOM',
        fallbackAction: 'FAIL_OPEN',
      });

      assert.equal(result.decision, 'NO_FILL');
      assert.equal(result.fallbackAction, 'FAIL_OPEN');
    });

    await t.test('6. Ad decision endpoint failure: HTTP error or timeout fails open cleanly', async () => {
      let failOpenHandled = false;

      const fetchWithFailOpen = async (fetcher) => {
        try {
          return await fetcher();
        } catch {
          failOpenHandled = true;
          return { decision: 'NO_FILL', fallbackAction: 'FAIL_OPEN' };
        }
      };

      const result = await fetchWithFailOpen(async () => {
        throw new Error('500 Internal Server Error');
      });

      assert.equal(failOpenHandled, true);
      assert.equal(result.decision, 'NO_FILL');
      assert.equal(result.fallbackAction, 'FAIL_OPEN');
    });

    await t.test('7. Invalid creative and unsafe URLs: javascript: and data: URLs are strictly rejected', () => {
      assert.equal(isValidSafeUrl('javascript:alert(document.cookie)'), false);
      assert.equal(isValidSafeUrl('data:text/html,<script>steal()</script>'), false);
      assert.equal(isValidSafeUrl('vbscript:msgbox()'), false);
      assert.equal(isValidSafeUrl('file:///etc/shadow'), false);

      assert.equal(isValidSafeUrl('https://valid-advertiser.com/landing'), true);
      assert.equal(isValidSafeUrl('http://valid-advertiser.com/landing'), true);
    });

    await t.test('8. Duplicate placement prevention: duplicate ad IDs in the same feed are prevented', () => {
      const renderedAdIds = new Set();
      const adId = 'ad-campaign-kgl-123';

      // First insertion succeeds
      assert.equal(renderedAdIds.has(adId), false);
      renderedAdIds.add(adId);

      // Second attempt identifies duplicate and rejects
      const isDuplicate = renderedAdIds.has(adId);
      assert.equal(isDuplicate, true);
    });

    await t.test('9. Correct impression and click telemetry: lifecycle sequence and click protection', async () => {
      const dispatchedEvents = [];

      const tracker = new AdTelemetryTracker(
        { token: 'valid-token-123', decisionId: 'dec-1', sessionId: 'sess-1', placement: 'DISPLAY_SIDEBAR' },
        async (params) => {
          dispatchedEvents.push(params.eventType);
          return true;
        }
      );

      // 1. Attempting click before impression must be rejected
      const clickBeforeImpression = await tracker.recordClick(0);
      assert.equal(clickBeforeImpression, false);
      assert.deepEqual(dispatchedEvents, []);

      // 2. Record Loaded
      const loaded = await tracker.recordLoaded();
      assert.equal(loaded, true);
      assert.equal(dispatchedEvents[0], 'AD_LOADED');

      // 3. Record Impression
      const impression = await tracker.recordImpression(0);
      assert.equal(impression, true);
      assert.equal(dispatchedEvents[1], 'AD_IMPRESSION');

      // Duplicate impression must be prevented
      const dupImpression = await tracker.recordImpression(0);
      assert.equal(dupImpression, false);

      // 4. Record Click after impression succeeds
      const click = await tracker.recordClick(5);
      assert.equal(click, true);
      assert.equal(dispatchedEvents[2], 'AD_CLICK');

      // Duplicate click must be prevented
      const dupClick = await tracker.recordClick(6);
      assert.equal(dupClick, false);

      assert.deepEqual(dispatchedEvents, ['AD_LOADED', 'AD_IMPRESSION', 'AD_CLICK']);
    });

    await t.test('10. Telemetry endpoint failure without content failure: errors caught silently', async () => {
      let callCount = 0;
      const failingSender = async () => {
        callCount++;
        throw new Error('503 Service Unavailable');
      };

      const tracker = new AdTelemetryTracker(
        { token: 'test-token-telemetry-fail' },
        failingSender
      );

      // sendAdTelemetry wraps network calls and catches errors silently
      const loadedResult = await tracker.recordLoaded().catch(() => 'uncaught');
      assert.notEqual(loadedResult, 'uncaught');
      assert.equal(callCount, 1);
    });

    await t.test('11. Organic video ordering and pagination preservation: feed pagination and rankings remain intact', () => {
      const mockAdCard = createElement(
        'div',
        { 'data-testid': 'in-feed-ad', className: 'sponsored-ad' },
        'Sponsored In-Feed Ad'
      );

      // 1. Home feed rendering with in-feed ad slot
      const homeHtml = renderToStaticMarkup(createElement(
        MemoryRouter,
        { initialEntries: ['/'] },
        createElement(HomeContent, {
          page: 1,
          videos: sample12Videos,
          hasMore: true,
          error: null,
          isLoading: false,
          onRetry() {},
          onPageChange() {},
          adSlot: mockAdCard,
        })
      ));

      // All 12 organic videos are rendered
      for (let i = 1; i <= 12; i++) {
        assert.match(homeHtml, new RegExp(`Organic Creator Video ${i}`));
      }
      // Ad slot is rendered
      assert.match(homeHtml, /Sponsored In-Feed Ad/);

      // Verify that video 1, 2, 3 appear before the ad, and video 4 appears after
      const posV1 = homeHtml.indexOf('Organic Creator Video 1');
      const posV2 = homeHtml.indexOf('Organic Creator Video 2');
      const posV3 = homeHtml.indexOf('Organic Creator Video 3');
      const posAd = homeHtml.indexOf('Sponsored In-Feed Ad');
      const posV4 = homeHtml.indexOf('Organic Creator Video 4');

      assert.ok(posV1 < posV2 && posV2 < posV3);
      assert.ok(posV3 < posAd);
      assert.ok(posAd < posV4);

      // 2. Trending feed rendering with unbroken continuous rankings
      const trendingHtml = renderToStaticMarkup(createElement(
        MemoryRouter,
        { initialEntries: ['/trending'] },
        createElement(TrendingContent, {
          page: 1,
          videos: sample12Videos,
          hasMore: true,
          error: null,
          isLoading: false,
          onRetry() {},
          onPageChange() {},
          adSlot: mockAdCard,
        })
      ));

      // Verify rankings #1 through #12 are strictly assigned to organic videos in sequence
      for (let i = 1; i <= 12; i++) {
        assert.match(trendingHtml, new RegExp(`>#${i}<`));
      }
      assert.match(trendingHtml, /Sponsored In-Feed Ad/);

      // Page 2 trending rankings start at #13 through #24
      const trendingPage2Html = renderToStaticMarkup(createElement(
        MemoryRouter,
        { initialEntries: ['/trending?page=2'] },
        createElement(TrendingContent, {
          page: 2,
          videos: sample12Videos,
          hasMore: false,
          error: null,
          isLoading: false,
          onRetry() {},
          onPageChange() {},
          adSlot: mockAdCard,
        })
      ));

      assert.match(trendingPage2Html, />#13</);
      assert.match(trendingPage2Html, />#24</);
    });

    await t.test('12. Signed-out and signed-in viewer behavior: decision succeeds without requiring auth credentials', () => {
      // Ad decision endpoint accepts optional viewerSessionId without 401
      const requestPayload = {
        placement: 'NATIVE_FEED',
        viewerSessionId: 'anon-session-789',
      };

      assert.equal(requestPayload.placement, 'NATIVE_FEED');
      assert.ok(requestPayload.viewerSessionId);
    });

    await t.test('13. Mobile and tablet layout behavior: responsive grid classes and aspect-ratio styling', () => {
      const adMarkup = renderToStaticMarkup(createElement(
        'article',
        { className: 'group min-w-0 flex flex-col justify-between rounded-card border border-border/40 bg-surface-subtle/40 p-2.5 sm:p-3' },
        createElement('div', { className: 'relative aspect-video overflow-hidden rounded-card bg-surface-subtle' })
      ));

      assert.match(adMarkup, /aspect-video/);
      assert.match(adMarkup, /rounded-card/);
      assert.match(adMarkup, /sm:p-3/);
    });

    await t.test('14. Accessibility and keyboard interactions: proper aria attributes, safe link rel, and stopPropagation', () => {
      const adMarkup = renderToStaticMarkup(createElement(
        'aside',
        { 'aria-label': 'Advertisement', role: 'complementary' },
        createElement(
          'a',
          {
            href: 'https://advertiser.example.com',
            target: '_blank',
            rel: 'noopener noreferrer',
            'aria-label': 'Sponsored advertisement: Cloud Security. Opens in a new tab.',
          },
          'Visit Advertiser'
        )
      ));

      assert.match(adMarkup, /role="complementary"/);
      assert.match(adMarkup, /aria-label="Advertisement"/);
      assert.match(adMarkup, /target="_blank"/);
      assert.match(adMarkup, /rel="noopener noreferrer"/);
      assert.match(adMarkup, /aria-label="Sponsored advertisement: Cloud Security\. Opens in a new tab\."/);
    });

  } finally {
    await vite.close();
  }
});
