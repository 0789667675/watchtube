import assert from 'node:assert/strict';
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

test('formatMinorUnits formats all 11 supported ISO 4217 currencies with exact BigInt scaling', async () => {
  await withVite(async (vite) => {
    const {
      formatMinorUnits,
      SUPPORTED_CURRENCIES,
      isSupportedCurrency,
    } = await vite.ssrLoadModule('/src/utils/currency.ts');

    assert.equal(Object.keys(SUPPORTED_CURRENCIES).length, 11);

    // Zero-decimal currencies are NEVER divided by 100
    assert.equal(formatMinorUnits('5000', 'RWF'), '5,000 RWF');
    assert.equal(formatMinorUnits('5000', 'UGX'), '5,000 UGX');
    assert.equal(formatMinorUnits('5000', 'JPY'), '5,000 JPY');
    assert.equal(formatMinorUnits('5000', 'BIF'), '5,000 BIF');

    // Legacy CEO summary fallback maps cleanly to RWF without /100
    assert.equal(formatMinorUnits('12000', 'RWF / CENTS'), '12,000 RWF');

    // Two-decimal currencies use minor units (100 minor units = 1 major unit)
    assert.equal(formatMinorUnits('5000', 'USD'), '$50.00');
    assert.equal(formatMinorUnits('5000', 'EUR'), '€50.00');
    assert.equal(formatMinorUnits('5000', 'GBP'), '£50.00');
    assert.equal(formatMinorUnits('5000', 'KES'), 'KSh50.00');
    assert.equal(formatMinorUnits('5000', 'TZS'), 'TSh50.00');
    assert.equal(formatMinorUnits('5000', 'CAD'), 'CA$50.00');
    assert.equal(formatMinorUnits('5000', 'AUD'), 'A$50.00');

    // Negative amounts and precision beyond Number.MAX_SAFE_INTEGER remain exact
    assert.equal(formatMinorUnits('-1550', 'USD'), '-$15.50');
    assert.equal(
      formatMinorUnits('900719925474099312', 'USD'),
      '$9,007,199,254,740,993.12',
    );
    assert.equal(
      formatMinorUnits('900719925474099312', 'JPY'),
      '900,719,925,474,099,312 JPY',
    );

    // Unsupported currencies fail explicitly instead of silently formatting as USD or RWF
    assert.equal(isSupportedCurrency('XYZ'), false);
    assert.match(formatMinorUnits('1000', 'XYZ'), /unsupported/i);
  });
});

test('Multi-currency UI components render without hardcoded policy percentages or currency leaks', async () => {
  await withVite(async (vite) => {
    const { CreatorStudioWallet } = await vite.ssrLoadModule('/src/components/studio/CreatorStudioWallet.tsx');
    const { ProviderSettlementsViewer } = await vite.ssrLoadModule('/src/pages/admin/components/ProviderSettlementsViewer.tsx');
    const { PaymentsWithdrawalsViewer } = await vite.ssrLoadModule('/src/pages/admin/components/PaymentsWithdrawalsViewer.tsx');
    const { CeoCompanyDashboard } = await vite.ssrLoadModule('/src/pages/admin/components/CeoCompanyDashboard.tsx');

    const walletHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(CreatorStudioWallet)),
    );
    assert.match(walletHtml, /Creator Wallet/);
    assert.match(walletHtml, /Designated Earnings Currency: USD/);
    assert.match(walletHtml, /Unavailable/);
    assert.doesNotMatch(walletHtml, /\$0\.00|0 RWF/);

    const settlementsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(ProviderSettlementsViewer)),
    );
    assert.match(settlementsHtml, /Advertising Provider Settlements Oversight/);
    assert.match(settlementsHtml, /Persistent Provider Settlements/);
    assert.match(settlementsHtml, /Allocation Policy Gate/);
    assert.doesNotMatch(settlementsHtml, /Platform Share \(45%\)/);
    assert.doesNotMatch(settlementsHtml, /Creator Pool \(55%\)/);

    const settlementsUnmigratedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ProviderSettlementsViewer, {
          initialData: {
            migrationApplied: false,
            providerSettlements: [],
            settlements: [],
            totalReconciled: 0,
            totalProviderSettlements: 0,
            timestamp: '2026-11-27T00:00:00.000Z',
          },
        }),
      ),
    );
    assert.match(settlementsUnmigratedHtml, /PostgreSQL Multi-Currency Migration Pending/);

    const settlementsFxHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ProviderSettlementsViewer, {
          initialData: {
            migrationApplied: true,
            totalReconciled: 0,
            totalProviderSettlements: 1,
            timestamp: '2026-11-27T00:00:00.000Z',
            settlements: [],
            providerSettlements: [
              {
                id: 'stl-ui-1',
                provider: 'GOOGLE_ADSENSE',
                providerAccountRef: 'pub-01',
                providerSettlementRef: 'REF-UI-1',
                periodMonth: '2026-11',
                settlementCurrency: 'USD',
                reportedGrossRevenueUnits: '50000',
                providerFeeUnits: '0',
                providerFeeCurrency: 'USD',
                invalidTrafficDeductionUnits: '0',
                otherDeductionUnits: '0',
                netSettlementAmountUnits: '50000',
                settlementStatus: 'CONVERTED',
                reconciliationStatus: 'RECONCILED',
                conversionStatus: 'VERIFIED',
                actualReceivedAmountUnits: '675000',
                actualReceivedCurrency: 'RWF',
                discrepancyAmountUnits: '0',
                discrepancyNotes: null,
                bankReference: 'BK-UI-1',
                supportingEvidenceRef: 'bk-doc-1',
                expectedPaymentDate: null,
                actualReceivedAt: '2026-11-27T00:00:00.000Z',
                settlementDate: null,
                actualConversion: {
                  sourceCurrency: 'USD',
                  destinationCurrency: 'RWF',
                  sourceAmountUnits: '50000',
                  destinationAmountUnits: '675000',
                  actualExchangeRate: '1350.00',
                  rateNumerator: '675000',
                  rateDenominator: '50000',
                  conversionSource: 'Bank of Kigali',
                  conversionFeeUnits: '0',
                  conversionFeeCurrency: 'RWF',
                },
                createdAt: '2026-11-27T00:00:00.000Z',
              },
            ],
          },
        }),
      ),
    );
    assert.match(settlementsFxHtml, /\$500\.00/);
    assert.match(settlementsFxHtml, /675,000 RWF/);
    assert.match(settlementsFxHtml, /Bank of Kigali/);
    assert.match(settlementsFxHtml, /CONVERTED/);
    assert.match(settlementsFxHtml, /Mark Ready/);
    assert.match(settlementsFxHtml, /Treasury receipt only — creator earnings retain USD/);

    const settlementsReadyHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ProviderSettlementsViewer, {
          initialData: {
            migrationApplied: true,
            totalReconciled: 0,
            totalProviderSettlements: 1,
            timestamp: '2026-11-27T00:00:00.000Z',
            settlements: [],
            providerSettlements: [
              {
                id: 'stl-ui-ready',
                provider: 'GOOGLE_ADSENSE',
                providerAccountRef: 'pub-02',
                providerSettlementRef: 'REF-UI-READY',
                periodMonth: '2026-11',
                settlementCurrency: 'EUR',
                reportedGrossRevenueUnits: '30000',
                providerFeeUnits: '0',
                providerFeeCurrency: 'EUR',
                invalidTrafficDeductionUnits: '0',
                otherDeductionUnits: '0',
                netSettlementAmountUnits: '30000',
                settlementStatus: 'ALLOCATION_READY',
                reconciliationStatus: 'RECONCILED',
                conversionStatus: 'NOT_REQUIRED',
                actualReceivedAmountUnits: '30000',
                actualReceivedCurrency: 'EUR',
                discrepancyAmountUnits: '0',
                discrepancyNotes: null,
                bankReference: 'EUR-SEPA-1',
                supportingEvidenceRef: 'eur-doc-1',
                expectedPaymentDate: null,
                actualReceivedAt: '2026-11-27T00:00:00.000Z',
                settlementDate: null,
                actualConversion: null,
                createdAt: '2026-11-27T00:00:00.000Z',
              },
            ],
          },
        }),
      ),
    );
    assert.match(settlementsReadyHtml, /ALLOCATION_READY/);
    assert.match(settlementsReadyHtml, /Blocked by Missing Founder Policy/);
    assert.match(settlementsReadyHtml, /Allocate \(Policy Gate\)/);

    const settlementsDeniedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ProviderSettlementsViewer, {
          initialPermissionDenied: true,
        }),
      ),
    );
    assert.match(settlementsDeniedHtml, /Permission Denied — Founder Access Required/);

    const settlementsErrorHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ProviderSettlementsViewer, {
          initialError: 'Unable to load advertising provider settlements.',
        }),
      ),
    );
    assert.match(settlementsErrorHtml, /Unable to load advertising provider settlements/);

    const paymentsHtml = renderToStaticMarkup(
      createElement(MemoryRouter, {}, createElement(PaymentsWithdrawalsViewer)),
    );
    assert.match(paymentsHtml, /Payments, Gateways &amp; Creator Withdrawals/);

    const paymentsMultiHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(PaymentsWithdrawalsViewer, {
          initialData: {
            providers: {
              mtnMoMo: { configured: false, environment: 'sandbox', webhookConfigured: false },
              airtelMoney: { configured: false, environment: 'sandbox', webhookConfigured: false },
            },
            pendingPayouts: { count: 1, totalAmountCents: '10000', currency: 'RWF' },
            pendingPayoutsByCurrency: {
              RWF: { count: 1, totalAmountCents: '10000', currency: 'RWF' },
              USD: { count: 1, totalAmountCents: '2500', currency: 'USD' },
            },
            recentPayouts: [],
            recentPaymentTransactions: [
              {
                transactionId: 'tx-rwf-1',
                kind: 'PAYOUT',
                provider: 'MTN_MOMO',
                channelId: 'ch-1',
                amountCents: '10000',
                currency: 'RWF',
                maskedPhone: '25078***123',
                providerReference: 'MOMO-REF-1',
                status: 'PAID',
                reconciliationRequired: false,
                failureReason: null,
                parentTransactionId: null,
                createdAt: '2026-11-28T00:00:00.000Z',
                finalizedAt: '2026-11-28T00:01:00.000Z',
              },
            ],
            recentWebhookEvents: [
              {
                id: 'wh-1',
                provider: 'MTN_MOMO',
                webhookEventId: 'evt-1',
                providerReference: 'MOMO-REF-1',
                reportedStatus: 'PAID',
                signatureVerified: true,
                processedAt: '2026-11-28T00:01:00.000Z',
              },
            ],
            timestamp: '2026-11-28T00:01:00.000Z',
          },
        }),
      ),
    );
    assert.match(paymentsMultiHtml, /10,000 RWF/);
    assert.match(paymentsMultiHtml, /\$25\.00/);
    assert.match(paymentsMultiHtml, /Payment Gateway Transactions/);
    assert.match(paymentsMultiHtml, /Immutable Webhook Events/);

    const paymentsDeniedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(PaymentsWithdrawalsViewer, { initialPermissionDenied: true }),
      ),
    );
    assert.match(paymentsDeniedHtml, /Permission Denied/);

    const ceoHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(CeoCompanyDashboard, {
          initialOverview: {
            users: { total: 11, activeLast30Days: 4, newLast7Days: 1, newLast30Days: 3 },
            creators: { totalChannels: 8, verifiedChannels: 2, monetizedChannels: 1 },
            content: { totalVideos: 8, publishedVideos: 6, shortsCount: 2, standardVideosCount: 4, totalViews: 100 },
            engagement: { totalSubscriptions: 5 },
          },
          initialFinances: {
            migrationStatus: {
              multiCurrencySchema: false,
              reconciliationEventLog: false,
              escrowEventLog: false,
              channelCurrencyDesignation: false,
            },
            summary: {
              grossAdRevenueCents: '10000',
              platformShareCents: '4500',
              creatorPoolCents: '5500',
              totalPayoutsCents: '0',
              activeEscrowHeldCents: '500',
              currency: 'USD',
            },
            summaryByCurrency: {
              USD: {
                grossAdRevenueCents: '10000',
                platformShareCents: '4500',
                creatorPoolCents: '5500',
                totalPayoutsCents: '0',
                activeEscrowHeldCents: '500',
                currency: 'USD',
              },
              RWF: {
                grossAdRevenueCents: '50000',
                platformShareCents: '22500',
                creatorPoolCents: '27500',
                totalPayoutsCents: '10000',
                activeEscrowHeldCents: '0',
                currency: 'RWF',
              },
            },
            reconciliationStatus: {
              isConfigured: false,
              message: 'Settlement pending approval.',
            },
            recentEscrowHolds: [
              {
                id: 'esc-1',
                videoTitle: 'Disputed Clip',
                claimId: 'claim-1',
                heldAmountCents: '500',
                currency: 'USD',
                status: 'HELD',
                createdAt: '2026-11-28T00:00:00.000Z',
                resolvedAt: null,
                events: [{ id: 'ev-1', eventType: 'HOLD_CREATED', newStatus: 'HELD', heldAfterCents: '500', createdAt: '2026-11-28T00:00:00.000Z' }],
              },
            ],
            recentTransactions: [],
          },
          initialHealth: {
            apiHealth: 'OK',
            database: 'CONNECTED',
            storage: { status: 'CONFIGURED', missing: [] },
            redisQueue: { status: 'ONLINE' },
            timestamp: '2026-11-28T00:00:00.000Z',
          },
        }),
      ),
    );
    assert.match(ceoHtml, /Currency Bucket: USD/);
    assert.match(ceoHtml, /Currency Bucket: RWF/);
    assert.match(ceoHtml, /\$100\.00/);
    assert.match(ceoHtml, /50,000 RWF/);
    assert.match(ceoHtml, /Copyright Escrow Holds &amp; Event History/);
    assert.match(ceoHtml, /Disputed Clip/);
    assert.match(ceoHtml, /Multi-currency audit migration/);
  });
});
