import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const source = (relativePath) => readFile(new URL(relativePath, import.meta.url), 'utf8');

async function withVite(run) {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    await run(vite);
  } finally {
    await vite.close();
  }
}

test('unknown routes render an honest 404 page with recovery links', async () => {
  await withVite(async (vite) => {
    const { NotFoundPage } = await vite.ssrLoadModule('/src/pages/NotFoundPage.tsx');
    const html = renderToStaticMarkup(createElement(
      MemoryRouter,
      { initialEntries: ['/does-not-exist'] },
      createElement(NotFoundPage),
    ));

    assert.match(html, /Page not found/);
    assert.match(html, /This page does not exist/);
    assert.match(html, /href="\/"/);
    assert.match(html, /href="\/search"/);
  });

  const appSource = await source('../src/App.tsx');
  assert.match(appSource, /path="\*" element=\{<NotFoundPage \/>\}/);
});

test('discovery pagination is hidden when only one page of results exists', async () => {
  await withVite(async (vite) => {
    const { HomeContent } = await vite.ssrLoadModule('/src/pages/HomePage.tsx');
    const sampleVideo = {
      id: 'public-video',
      title: 'Public video',
      viewsCount: 12,
      createdAt: '2026-11-18T12:00:00.000Z',
      publishedAt: '2026-11-18T12:00:00.000Z',
      channel: { name: 'Public channel', handle: 'public-channel', isVerified: false },
    };

    const singlePage = renderToStaticMarkup(createElement(
      MemoryRouter,
      { initialEntries: ['/'] },
      createElement(HomeContent, {
        page: 1,
        videos: [sampleVideo],
        hasMore: false,
        error: null,
        isLoading: false,
        onRetry() {},
        onPageChange() {},
      }),
    ));
    assert.doesNotMatch(singlePage, /Page 1/);
    assert.doesNotMatch(singlePage, />Previous</);
    assert.doesNotMatch(singlePage, />Next</);

    const multiplePages = renderToStaticMarkup(createElement(
      MemoryRouter,
      { initialEntries: ['/'] },
      createElement(HomeContent, {
        page: 2,
        videos: [sampleVideo],
        hasMore: true,
        error: null,
        isLoading: false,
        onRetry() {},
        onPageChange() {},
      }),
    ));
    assert.match(multiplePages, /Page 2/);
    assert.match(multiplePages, />Previous</);
    assert.match(multiplePages, />Next</);
  });
});

test('Creator Studio header opens the upload workflow for the active channel', async () => {
  const layoutSource = await source('../src/pages/studio/StudioLayout.tsx');
  assert.match(layoutSource, /to="\/studio\/content\?upload=video"/);
  assert.match(layoutSource, /No channels yet/);
  assert.match(layoutSource, /channels owned/);

  const contentSource = await source('../src/pages/studio/ContentPage.tsx');
  assert.match(contentSource, /useSearchParams/);
  assert.match(contentSource, /searchParams\.get\('upload'\)/);
  assert.match(contentSource, /requestedUpload === 'short'/);
  assert.match(contentSource, /StudioChannelSelect/);
  assert.match(contentSource, /setSearchParams\(/);

  for (const page of ['DashboardPage', 'MonetizationPage', 'SettingsPage', 'CommentsPage']) {
    const pageSource = await source(`../src/pages/studio/${page}.tsx`);
    assert.match(pageSource, /StudioChannelSelect/, `${page} should render a channel selector`);
    assert.match(pageSource, /setSelectedChannelId/, `${page} should allow switching channels`);
  }
});

test('Shorts wheel and keyboard navigation do not hijack comment scrolling', async () => {
  const shortsSource = await source('../src/pages/ShortsPage.tsx');
  assert.match(shortsSource, /data-shorts-scroll/);
  assert.match(shortsSource, /closest\('\[data-shorts-scroll\], input, textarea, select'\)/);
  assert.match(shortsSource, /if \(showComments\) return;/);
  assert.match(shortsSource, /addEventListener\('wheel', handleWheel, \{ passive: false \}\)/);
  assert.match(shortsSource, /Autoplay was paused by your browser/);
  assert.match(shortsSource, /onActiveVideoChange/);
  assert.match(shortsSource, /\/feed\/shorts\?v=/);
});

test('dark surfaces use neutral near-black tokens with blue/cyan accents', async () => {
  const css = await source('../src/index.css');
  assert.match(css, /--wt-canvas: 0 0 0;/);
  assert.match(css, /--wt-surface: 10 10 12;/);
  assert.match(css, /--wt-surface-raised: 27 27 31;/);
  assert.match(css, /--wt-text-secondary: 199 206 216;/);

  const tailwind = await source('../tailwind.config.ts');
  assert.match(tailwind, /secondary: 'rgb\(var\(--wt-text-secondary\)/);

  const mobileTheme = await source('../../mobile/src/theme.ts');
  assert.match(mobileTheme, /background: '#000000'/);
  assert.match(mobileTheme, /accent: '#38C9F5'/);
  assert.match(mobileTheme, /onAccent: '#00131C'/);
  assert.doesNotMatch(mobileTheme, /#FF4D5A|#0B0D12/);
});

test('staff portals provide confirmation, pending, and success feedback states', async () => {
  const partnerSource = await source('../src/pages/admin/PartnerAdminPortal.tsx');
  assert.match(partnerSource, /overviewState/);
  assert.match(partnerSource, /actionNotice/);
  assert.match(partnerSource, /window\.confirm/);
  assert.match(partnerSource, /Loading review queue/);
  assert.match(partnerSource, /Loading community reports/);

  const moderatorSource = await source('../src/pages/admin/ModeratorPortal.tsx');
  assert.match(moderatorSource, /pendingAction/);
  assert.match(moderatorSource, /Report marked as action taken/);
  assert.match(moderatorSource, /window\.confirm/);
  assert.match(moderatorSource, /Sign out/);
});
