import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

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

const source = (relativePath) => readFile(new URL(relativePath, import.meta.url), 'utf8');

test('Founder private route uses the dedicated entry gate instead of ordinary RequireAuth', async () => {
  const appSource = await source('../src/App.tsx');
  assert.match(appSource, /FounderEntry/);
  assert.match(appSource, /ADMIN_ROUTES\.FOUNDER_PORTAL/);
  assert.match(appSource, /element=\{<FounderEntry \/>\}/);
  assert.doesNotMatch(appSource, /RequireAuth><FounderPortal/);
});

test('FounderEntry isolates dedicated setup and login from the ordinary auth API', async () => {
  const entrySource = await source('../src/pages/admin/FounderEntry.tsx');
  assert.match(entrySource, /\/api\/v1\/founder\/auth\/status/);
  assert.match(entrySource, /\/api\/v1\/founder\/auth\/login/);
  assert.match(entrySource, /\/api\/v1\/founder\/auth\/logout/);
  assert.match(entrySource, /\/api\/v1\/founder\/setup/);
  assert.doesNotMatch(entrySource, /api\/v1\/auth\/login/);
  assert.match(entrySource, /state\.user\.role === 'SUPER_ADMIN'/);
});

test('FounderEntry denies an authenticated non-founder before rendering the portal', async () => {
  await withVite(async (vite) => {
    const { FounderEntry } = await vite.ssrLoadModule('/src/pages/admin/FounderEntry.tsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/auth/authContext.ts');
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const partnerContext = {
      state: {
        status: 'authenticated',
        user: {
          id: 'partner-1',
          email: 'partner@watchtube.test',
          role: 'ADMIN',
          status: 'GOOD_STANDING',
          positionNumber: 1,
          permissions: [],
          channels: [],
        },
      },
      login: async () => {},
      logout: async () => {},
      refresh: async () => {},
      addChannel: () => {},
      updateChannel: () => {},
    };

    const html = renderToStaticMarkup(
      createElement(
        ThemeContext.Provider,
        { value: { theme: 'dark', toggleTheme: () => {} } },
        createElement(
          MemoryRouter,
          { initialEntries: ['/x7K2mN9pQ4vL8sR3wZ6cT1yH'] },
          createElement(
            AuthContext.Provider,
            { value: partnerContext },
            createElement(FounderEntry),
          ),
        ),
      ),
    );

    assert.match(html, /Founder Access Restricted/);
    assert.doesNotMatch(html, /WatchTube Founder &amp; Executive Portal/);
  });
});

test('Founder portal includes real WTP oversight, account security, and visible sign-out', async () => {
  const founderSource = await source('../src/pages/admin/FounderPortal.tsx');
  assert.match(founderSource, /WtppOversight/);
  assert.match(founderSource, /FounderAccountSecurity/);
  assert.match(founderSource, /WTP Oversight/);
  assert.match(founderSource, /Account Security/);
  assert.match(founderSource, /Sign out/);
  assert.match(founderSource, /ADMIN_ROUTES\.PARTNER_ADMIN_PORTAL/);
  assert.doesNotMatch(founderSource, /\/x7K2mN9pQ4vL8sR3wZ6cT1yH/);
  assert.doesNotMatch(founderSource, /\/b4D8nK1vF7jQ2xM6cR9tW3pL/);
});

test('WTP oversight uses the Founder decision endpoint and presence-only identity flags', async () => {
  const oversightSource = await source('../src/pages/admin/components/WtppOversight.tsx');
  assert.match(oversightSource, /\/api\/v1\/admin\/wtpp\/oversight/);
  assert.match(oversightSource, /\/decision/);
  assert.match(oversightSource, /Review remains manual/);
  assert.match(oversightSource, /hasTaxId/);
  assert.match(oversightSource, /hasNationalId/);
  assert.doesNotMatch(oversightSource, /app\.taxId|app\.nationalIdOrPassport/);
});

test('Partner operations use the supported WTP/report contracts and limited assignment directory', async () => {
  const partnerSource = await source('../src/pages/admin/PartnerAdminPortal.tsx');
  assert.match(partnerSource, /apiClient\.patch\(`\/api\/v1\/admin\/wtpp\/applications\/\$\{id\}`/);
  assert.match(partnerSource, /apiClient\.patch\(`\/api\/v1\/admin\/reports\/\$\{reportId\}`/);
  assert.doesNotMatch(partnerSource, /wtpp\/applications\/\$\{id\}\/review/);
  assert.doesNotMatch(partnerSource, /reports\/\$\{reportId\}\/(?:dismiss|action)/);
  assert.doesNotMatch(partnerSource, /Both partner administrators/);
  assert.doesNotMatch(partnerSource, /Creator Support & Onboarding Lead/);

  const casesSource = await source('../src/pages/admin/components/SupportCaseManager.tsx');
  assert.match(casesSource, /\/api\/v1\/admin\/management\/directory/);
  assert.doesNotMatch(casesSource, /\/api\/v1\/admin\/management\/positions/);
});

test('Partner position editor cannot offer financial permissions', async () => {
  const managerSource = await source('../src/pages/admin/components/AdminPositionsManager.tsx');
  assert.doesNotMatch(managerSource, /finance\.creator_support_view/);
  assert.match(managerSource, /users\.suspend/);
  assert.match(managerSource, /content\.takedown/);
});
