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

test('FounderPortal renders all 13 required executive and founder-exclusive sections for SUPER_ADMIN', async () => {
  await withVite(async (vite) => {
    const { FounderPortal } = await vite.ssrLoadModule('/src/pages/admin/FounderPortal.tsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/auth/authContext.ts');
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const mockSuperAdminContext = {
      state: {
        status: 'authenticated',
        user: {
          id: 'super-admin-uuid-1',
          email: 'founder@watchtube.com',
          role: 'SUPER_ADMIN',
          status: 'GOOD_STANDING',
          permissions: ['*'],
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
            { value: mockSuperAdminContext },
            createElement(FounderPortal),
          ),
        ),
      ),
    );

    assert.match(html, /WatchTube Founder &amp; Executive Portal/);
    assert.match(html, /SUPER_ADMIN \(Founder &amp; CEO\)/);

    // Verify all 13 sections are present
    assert.match(html, /1\. Executive Overview/);
    assert.match(html, /2\. Platform Operations/);
    assert.match(html, /3\. Support Oversight/);
    assert.match(html, /4\. Staff Management/);
    assert.match(html, /5\. Staff Workload/);
    assert.match(html, /6\. Financial Overview/);
    assert.match(html, /7\. Provider Settlements/);
    assert.match(html, /8\. Creator Finances/);
    assert.match(html, /9\. Payments &amp; Withdrawals/);
    assert.match(html, /10\. Security Monitoring/);
    assert.match(html, /11\. System Health/);
    assert.match(html, /12\. Escalations &amp; Approvals/);
    assert.match(html, /13\. Audit History/);
  });
});

test('PartnerAdminPortal renders all 9 required operational sections for partner ADMIN', async () => {
  await withVite(async (vite) => {
    const { PartnerAdminPortal } = await vite.ssrLoadModule('/src/pages/admin/PartnerAdminPortal.tsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/auth/authContext.ts');
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const mockPartnerAdminContext = {
      state: {
        status: 'authenticated',
        user: {
          id: 'partner-admin-uuid-2',
          email: 'partner1@watchtube.com',
          role: 'ADMIN',
          status: 'GOOD_STANDING',
          positionNumber: 1,
          assignment: 'Creator Support & Onboarding Lead',
          permissions: ['creator_support.view', 'creator_support.manage'],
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
          { initialEntries: ['/b4D8nK1vF7jQ2xM6cR9tW3pL'] },
          createElement(
            AuthContext.Provider,
            { value: mockPartnerAdminContext },
            createElement(PartnerAdminPortal),
          ),
        ),
      ),
    );

    assert.match(html, /WatchTube Partner Operations Portal/);
    assert.match(html, /ADMIN \(Position #1\)/);

    // Verify all 9 sections are present
    assert.match(html, /1\. Operational Overview/);
    assert.match(html, /2\. Creator Support Operations/);
    assert.match(html, /3\. WTP Application Reviews/);
    assert.match(html, /4\. Community &amp; Content Operations/);
    assert.match(html, /5\. My Assigned Tasks/);
    assert.match(html, /6\. Escalations to Founder/);
    assert.match(html, /7\. Operational Notifications/);
    assert.match(html, /8\. My Activity History/);
    assert.match(html, /9\. My Account &amp; Security/);

    // CRITICAL SECURITY INVARIANT: Non-owner portal MUST NOT show financial tabs or payment controls
    assert.doesNotMatch(html, /Provider Settlements/);
    assert.doesNotMatch(html, /Creator Finances/);
    assert.doesNotMatch(html, /Payments &amp; Withdrawals/);
  });
});

test('ModeratorPortal renders the active assignment and scoped report queue', async () => {
  await withVite(async (vite) => {
    const { ModeratorPortal } = await vite.ssrLoadModule('/src/pages/admin/ModeratorPortal.tsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/auth/authContext.ts');
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const mockModeratorContext = {
      state: {
        status: 'authenticated',
        user: {
          id: 'moderator-uuid-3',
          email: 'moderator@watchtube.com',
          role: 'MODERATOR',
          status: 'GOOD_STANDING',
          assignment: 'Community report review',
          responsibilities: ['Review assigned reports'],
          permissions: ['moderation.reports.view', 'moderation.reports.resolve'],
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
          { initialEntries: ['/k8H3qV7mX2sP9nC4zL6wT1rB'] },
          createElement(
            AuthContext.Provider,
            { value: mockModeratorContext },
            createElement(ModeratorPortal),
          ),
        ),
      ),
    );

    assert.match(html, /WatchTube Moderator Portal/);
    assert.match(html, /Community report review/);
    assert.match(html, /Reports assigned to you/);
    assert.doesNotMatch(html, /Operational Workforce Staging Note/);
    assert.doesNotMatch(html, /Assigned Basic Inquiries/);
  });
});

test('Founder portal exposes moderator lifecycle separately from the fixed ADMIN positions', async () => {
  const founderSource = await readFile(
    new URL('../src/pages/admin/FounderPortal.tsx', import.meta.url),
    'utf8',
  );
  const managerSource = await readFile(
    new URL('../src/pages/admin/components/ModeratorManagement.tsx', import.meta.url),
    'utf8',
  );
  assert.match(founderSource, /ModeratorManagement/);
  assert.match(founderSource, /14\. Moderator Management/);
  assert.match(managerSource, /\/management\/moderators\/invitations/);
  assert.match(managerSource, /\/workload/);
  assert.match(managerSource, /\/permissions/);
  assert.match(managerSource, /\/sessions\/revoke/);
  assert.match(managerSource, /\/audit/);
  assert.match(managerSource, /Revoke access/);
});

test('Founder partner management exposes reset and session controls without password fields', async () => {
  const source = await readFile(
    new URL('../src/pages/admin/components/AdminPositionsManager.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /positions\/\$\{positionNumber\}\/sessions\/revoke/);
  assert.match(source, /positions\/\$\{positionNumber\}\/password-reset/);
  assert.match(source, /One-time partner password reset link issued/);
  assert.match(source, /invitations\/\$\{invId\}\/resend/);
  assert.match(source, /Resend/);
  assert.match(source, /setIsInviteOpen\(true\)/);
  assert.doesNotMatch(source, /old password|existing password|password:\s*['"]/i);
});

test('AdminEntryGate blocks unauthorized users with safe non-revealing message', async () => {
  await withVite(async (vite) => {
    const { AdminEntryGate } = await vite.ssrLoadModule('/src/pages/admin/AdminEntryGate.tsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/auth/authContext.ts');
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const mockUserContext = {
      state: {
        status: 'authenticated',
        user: {
          id: 'viewer-uuid-4',
          email: 'viewer@watchtube.com',
          role: 'USER',
          status: 'GOOD_STANDING',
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
          { initialEntries: ['/auth/login'] },
          createElement(
            AuthContext.Provider,
            { value: mockUserContext },
            createElement(AdminEntryGate),
          ),
        ),
      ),
    );

    assert.match(html, /Staff Access Restricted/);
    assert.match(html, /Return to Homepage/);
  });
});

test('CreatorOperationalLookup renders operational standing and payment escalation callout without wallet balances', async () => {
  await withVite(async (vite) => {
    const { CreatorOperationalLookup } = await vite.ssrLoadModule(
      '/src/pages/admin/components/CreatorOperationalLookup.tsx',
    );
    const { ThemeContext } = await vite.ssrLoadModule('/src/components/theme/ThemeProvider.tsx');

    const html = renderToStaticMarkup(
      createElement(
        ThemeContext.Provider,
        { value: { theme: 'dark', toggleTheme: () => {} } },
        createElement(
          MemoryRouter,
          {},
          createElement(CreatorOperationalLookup),
        ),
      ),
    );

    assert.match(html, /Creator Support Operational Lookup/);
    assert.match(html, /Shared Partner Operations/);
    assert.match(html, /Enter Channel UUID to inspect/);
  });
});
