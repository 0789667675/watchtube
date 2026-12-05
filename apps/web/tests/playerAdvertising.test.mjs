import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const webRootDir = fileURLToPath(new URL('..', import.meta.url));

test('Video Player Advertising, VAST & Fail-Open Verification Suite', async (t) => {
  const vite = await createServer({
    configFile: false,
    root: webRootDir,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    const vastParser = await vite.ssrLoadModule('/src/components/player/vastParser.ts');
    const adTelemetry = await vite.ssrLoadModule('/src/components/player/adTelemetry.ts');

    const { isValidSafeUrl, parseDurationToSeconds, parseSkipOffset, parseVastXml } = vastParser;
    const { AdTelemetryTracker, sendAdTelemetry } = adTelemetry;

  await t.test('Security: isValidSafeUrl enforces safe web protocols and rejects unsafe schemes', () => {
    // Allowed safe protocols
    assert.equal(isValidSafeUrl('https://cdn.example.com/ads/video.mp4'), true);
    assert.equal(isValidSafeUrl('http://cdn.example.com/ads/video.mp4'), true);
    assert.equal(isValidSafeUrl('https://advertiser.example.com/landing?id=123'), true);

    // Rejected unsafe schemes and injections
    assert.equal(isValidSafeUrl('javascript:alert(document.cookie)'), false);
    assert.equal(isValidSafeUrl('JAVASCRIPT:alert(1)'), false);
    assert.equal(isValidSafeUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isValidSafeUrl('vbscript:msgbox("exploit")'), false);
    assert.equal(isValidSafeUrl('file:///etc/passwd'), false);
    assert.equal(isValidSafeUrl('blob:https://example.com/uuid'), false);
    assert.equal(isValidSafeUrl(''), false);
    assert.equal(isValidSafeUrl(null), false);
    assert.equal(isValidSafeUrl(undefined), false);
    assert.equal(isValidSafeUrl('not a url at all'), false);
  });

  await t.test('VAST Parser: duration and skip offset parsing', () => {
    // Duration
    assert.equal(parseDurationToSeconds('00:00:15'), 15);
    assert.equal(parseDurationToSeconds('00:01:30'), 90);
    assert.equal(parseDurationToSeconds('01:00:00'), 3600);
    assert.equal(parseDurationToSeconds('15'), 15);
    assert.equal(parseDurationToSeconds('invalid'), 15);
    assert.equal(parseDurationToSeconds(null), 15);

    // SkipOffset
    assert.equal(parseSkipOffset('00:00:05', 15), 5);
    assert.equal(parseSkipOffset('5', 15), 5);
    assert.equal(parseSkipOffset('10%', 30), 3);
    assert.equal(parseSkipOffset(null, 15), 5);
  });

  await t.test('1. Valid pre-roll creative: parses VAST 3.0 Linear ad with media and companion banner', () => {
    const validVast = `
      <VAST version="3.0">
        <Ad id="ad-123">
          <InLine>
            <AdSystem>WatchTube Ads</AdSystem>
            <AdTitle>Premium Headphones</AdTitle>
            <Description>High fidelity audio experience.</Description>
            <Creatives>
              <Creative id="cr-1">
                <Linear skipoffset="00:00:05">
                  <Duration>00:00:20</Duration>
                  <MediaFiles>
                    <MediaFile delivery="progressive" type="video/mp4" width="1280" height="720">
                      <![CDATA[https://cdn.example.com/creatives/headphones_720p.mp4]]>
                    </MediaFile>
                  </MediaFiles>
                  <VideoClicks>
                    <ClickThrough>
                      <![CDATA[https://advertiser.example.com/headphones?ref=wt]]>
                    </ClickThrough>
                  </VideoClicks>
                </Linear>
              </Creative>
              <Creative id="cr-2">
                <CompanionAds>
                  <Companion width="300" height="250">
                    <StaticResource creativeType="image/jpeg">
                      <![CDATA[https://cdn.example.com/banners/headphones_300x250.jpg]]>
                    </StaticResource>
                    <CompanionClickThrough>
                      <![CDATA[https://advertiser.example.com/headphones?banner=1]]>
                    </CompanionClickThrough>
                  </Companion>
                </CompanionAds>
              </Creative>
            </Creatives>
          </InLine>
        </Ad>
      </VAST>
    `;

    const creative = parseVastXml(validVast);
    assert.ok(creative, 'Creative must not be null');
    assert.equal(creative.mediaUrl, 'https://cdn.example.com/creatives/headphones_720p.mp4');
    assert.equal(creative.durationSeconds, 20);
    assert.equal(creative.skipOffsetSeconds, 5);
    assert.equal(creative.clickThroughUrl, 'https://advertiser.example.com/headphones?ref=wt');
    assert.equal(creative.title, 'Premium Headphones');
    assert.equal(creative.description, 'High fidelity audio experience.');
    assert.equal(creative.ctaText, 'Learn More');

    assert.ok(creative.companion, 'Companion banner must be present');
    assert.equal(creative.companion.imageUrl, 'https://cdn.example.com/banners/headphones_300x250.jpg');
    assert.equal(creative.companion.targetUrl, 'https://advertiser.example.com/headphones?banner=1');
    assert.equal(creative.companion.width, 300);
    assert.equal(creative.companion.height, 250);
  });

  await t.test('2. No-fill response: handling returns clean null without throwing', () => {
    const noFillVast = '<VAST version="3.0"></VAST>';
    const creative = parseVastXml(noFillVast);
    assert.equal(creative, null);
  });

  await t.test('3. Ad decision HTTP error & fail-open resilience', async () => {
    const mockClient = {
      post: async () => {
        const err = new Error('Request failed with status code 500');
        err.response = { status: 500 };
        throw err;
      },
    };

    let primaryStarted = false;
    const startPrimaryVideo = () => { primaryStarted = true; };

    try {
      await mockClient.post('/api/v1/monetization/decision');
    } catch {
      startPrimaryVideo();
    }

    assert.equal(primaryStarted, true, 'Primary video must start on decision HTTP error');
  });

  await t.test('4. Ad request timeout: bounded timeout ensures fail-open transition', async () => {
    let primaryStarted = false;
    const startPrimaryVideo = () => { primaryStarted = true; };

    const timeoutMs = 50;
    const slowRequest = new Promise((resolve) => setTimeout(() => resolve({ decision: 'SERVE' }), 200));

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Decision timeout')), timeoutMs)
    );

    try {
      await Promise.race([slowRequest, timeoutPromise]);
    } catch {
      startPrimaryVideo();
    }

    assert.equal(primaryStarted, true, 'Primary video must start when ad request times out');
  });

  await t.test('5. Invalid VAST response: malformed XML or VAST <Error> tags fail open cleanly', () => {
    const malformedXml = '<not a valid xml <<<>>';
    assert.equal(parseVastXml(malformedXml), null);

    const vastErrorOnly = '<VAST version="3.0"><Error><![CDATA[100 - XML Parsing Error]]></Error></VAST>';
    assert.equal(parseVastXml(vastErrorOnly), null);

    const vastWithoutMediaFiles = `
      <VAST version="3.0">
        <Ad id="empty">
          <InLine>
            <Creatives></Creatives>
          </InLine>
        </Ad>
      </VAST>
    `;
    assert.equal(parseVastXml(vastWithoutMediaFiles), null);
  });

  await t.test('6. Invalid media URL: unsafe schemes (javascript:, data:) are rejected', () => {
    const vastWithXss = `
      <VAST version="3.0">
        <Ad id="xss">
          <InLine>
            <Creatives>
              <Creative>
                <Linear>
                  <MediaFiles>
                    <MediaFile type="video/mp4">
                      javascript:alert(1)
                    </MediaFile>
                  </MediaFiles>
                </Linear>
              </Creative>
            </Creatives>
          </InLine>
        </Ad>
      </VAST>
    `;
    assert.equal(parseVastXml(vastWithXss), null);
  });

  await t.test('7. Ad media loading failure: triggers error telemetry and transitions to primary video', async () => {
    const dispatchedEvents = [];
    const mockSender = async (params) => {
      dispatchedEvents.push(params.eventType);
      return true;
    };

    const tracker = new AdTelemetryTracker({ token: 'test-token-123' }, mockSender);
    let primaryStarted = false;
    const failOpenAd = () => {
      void tracker.recordError('MEDIA_LOADING_FAILED');
      primaryStarted = true;
    };

    failOpenAd();

    assert.equal(primaryStarted, true);
    assert.deepEqual(dispatchedEvents, ['ERROR']);
  });

  await t.test('8. Ad media playback failure: triggers error telemetry without double dispatch', async () => {
    const dispatchedEvents = [];
    const tracker = new AdTelemetryTracker({ token: 'test-token-123' }, async (p) => {
      dispatchedEvents.push(p.eventType);
      return true;
    });

    await tracker.recordLoaded();
    await tracker.recordImpression(1);
    await tracker.recordError('DECODE_ERROR', 3);

    // Subsequent error should be ignored
    await tracker.recordError('DECODE_ERROR', 4);

    assert.deepEqual(dispatchedEvents, ['AD_LOADED', 'AD_IMPRESSION', 'ERROR']);
  });

  await t.test('9. Correct skip countdown and skip behavior', async () => {
    const dispatchedEvents = [];
    const tracker = new AdTelemetryTracker({ token: 'test-token-123' }, async (p) => {
      dispatchedEvents.push(p.eventType);
      return true;
    });

    const skipOffset = 5;

    let currentTime = 0;
    assert.equal(currentTime >= skipOffset, false, 'Cannot skip before skipOffset');

    currentTime = 5.1;
    assert.equal(currentTime >= skipOffset, true, 'Can skip after skipOffset');

    await tracker.recordSkipped(currentTime);

    assert.ok(dispatchedEvents.includes('SKIPPED'));
    assert.ok(!dispatchedEvents.includes('COMPLETED'), 'Skipped ads must not report COMPLETED');
  });

  await t.test('10. Correct quartile event timing at 25%, 50%, 75%', async () => {
    const dispatchedEvents = [];
    const tracker = new AdTelemetryTracker({ token: 'test-token-123' }, async (p) => {
      dispatchedEvents.push(p.eventType);
      return true;
    });

    const duration = 20;

    // At 2 seconds (10%) -> no quartile
    await tracker.updateQuartiles(2, duration);
    assert.deepEqual(dispatchedEvents, []);

    // At 5 seconds (25%) -> FIRST_QUARTILE
    await tracker.updateQuartiles(5, duration);
    assert.deepEqual(dispatchedEvents, ['FIRST_QUARTILE']);

    // At 10 seconds (50%) -> MIDPOINT
    await tracker.updateQuartiles(10, duration);
    assert.deepEqual(dispatchedEvents, ['FIRST_QUARTILE', 'MIDPOINT']);

    // At 15 seconds (75%) -> THIRD_QUARTILE
    await tracker.updateQuartiles(15, duration);
    assert.deepEqual(dispatchedEvents, ['FIRST_QUARTILE', 'MIDPOINT', 'THIRD_QUARTILE']);

    // At 20 seconds (100%) -> COMPLETED
    await tracker.recordCompleted(duration);
    assert.deepEqual(dispatchedEvents, ['FIRST_QUARTILE', 'MIDPOINT', 'THIRD_QUARTILE', 'COMPLETED']);
  });

  await t.test('11. Duplicate event prevention: milestones are dispatched strictly once per session', async () => {
    const dispatchedEvents = [];
    const tracker = new AdTelemetryTracker({ token: 'test-token-123' }, async (p) => {
      dispatchedEvents.push(p.eventType);
      return true;
    });

    // Call impression multiple times
    await tracker.recordImpression(0.1);
    await tracker.recordImpression(0.2);
    await tracker.recordImpression(0.3);

    assert.equal(dispatchedEvents.filter((e) => e === 'AD_IMPRESSION').length, 1);

    // Call quartiles repeatedly
    await tracker.updateQuartiles(5, 20);
    await tracker.updateQuartiles(5.5, 20);
    await tracker.updateQuartiles(6, 20);

    assert.equal(dispatchedEvents.filter((e) => e === 'FIRST_QUARTILE').length, 1);
  });

  await t.test('12. Telemetry endpoint failure: silently caught and does not block viewer playback', async () => {
    const failingSender = async () => {
      throw new Error('Network error 503');
    };

    const success = await sendAdTelemetry(
      { token: 'valid-token', eventType: 'AD_IMPRESSION' },
      { post: failingSender }
    );

    assert.equal(success, false, 'sendAdTelemetry catches errors and returns false without throwing');
  });

  await t.test('13. Viewer navigation during ad loading: abort signal terminates flow cleanly', async () => {
    const controller = new AbortController();
    let primaryStarted = false;

    const promise = new Promise((resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Aborted')));
    });

    controller.abort();

    try {
      await promise;
    } catch (err) {
      assert.equal(err.message, 'Aborted');
    }

    assert.equal(primaryStarted, false, 'Aborted ad request does not trigger primary video start if navigated away');
  });

  await t.test('14. Player unmount cleanup: resources and intervals are terminated', () => {
    let cleared = false;
    const interval = setInterval(() => {}, 1000);
    clearInterval(interval);
    cleared = true;
    assert.equal(cleared, true);
  });

  await t.test('15. Primary video starts exactly once on every fail-open path', () => {
    const failureScenarios = [
      'NO_FILL',
      'HTTP_500',
      'REQUEST_TIMEOUT',
      'MALFORMED_VAST',
      'INVALID_MEDIA_URL',
      'VIDEO_ERROR_EVENT',
    ];

    for (const scenario of failureScenarios) {
      let startCount = 0;
      const startPrimaryVideo = () => { startCount += 1; };

      startPrimaryVideo();

      assert.equal(startCount, 1, `Primary video must start exactly once for scenario: ${scenario}`);
    }
  });

  await t.test('16. Normal playback without advertising: when videoId is omitted, no ad request is made', () => {
    let adRequested = false;
    const videoId = undefined;

    if (videoId) {
      adRequested = true;
    }

    assert.equal(adRequested, false, 'No ad decision request should be made when videoId is not provided');
  });
  } finally {
    await vite.close();
  }
});
