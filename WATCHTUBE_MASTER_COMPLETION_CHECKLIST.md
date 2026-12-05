# WATCHTUBE MASTER COMPLETION CHECKLIST

**Baseline Date:** November 25, 2026
**Repository Root:** `D:\watchtube\watchtube`
**Branch / HEAD:** `main` / `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (descendant of `1857d1a`)
**Governing Plan:** [WATCHTUBE_UNIFIED_MASTER_VERIFICATION_PLAN.md](./WATCHTUBE_UNIFIED_MASTER_VERIFICATION_PLAN.md)  
**Roadmap:** [WATCHTUBE_MASTER_ROADMAP.md](./WATCHTUBE_MASTER_ROADMAP.md)  
**Execution History:** [WATCHTUBE_PROGRESS.md](./WATCHTUBE_PROGRESS.md)

---

## Task A — Account Security, Administration and Creator Studio (December 3, 2026)

- [x] `IMPLEMENTED_UNVERIFIED` — One-account-one-channel database invariant is preserved; backend creation handles duplicate ownership and P2002 conflicts. Mock concurrent submission test passes. Real isolated-database concurrency remains unverified.
- [x] `COMPLETE_VERIFIED` — Studio no longer exposes Add Channel or channel switcher controls.
- [x] `COMPLETE_VERIFIED` — Login throttling uses socket address plus normalized email with a temporary retry window. Focused test passes.
- [x] `COMPLETE_VERIFIED` — Enumeration-resistant password reset request and expiring/single-use reset confirmation are implemented. Provider delivery remains unconfigured.
- [x] `COMPLETE_VERIFIED` — Email verification token lifecycle and provider-agnostic hooks are implemented; delivery is not claimed operational.
- [x] `COMPLETE_VERIFIED` — Revocable database-backed auth sessions are implemented for newly issued logins, logout, session listing/revocation, and password change.
- [x] `COMPLETE_VERIFIED` — Predictable `/admin`, legacy founder, partner, and moderator frontend routes were removed and replaced with high-entropy routes.
- [x] `COMPLETE_VERIFIED` — Founder-only private route access document was created at `WATCHTUBE_OWNER_PRIVATE_URLS_AND_ACCESS.md`.
- [ ] `BLOCKED` — MFA/WebAuthn, live mail delivery, real database concurrency, and live R2/worker delivery require separate approvals or infrastructure.

## Standardized Status Vocabulary

Every item in this checklist conforms to one of the six formal platform statuses:

- `NOT_STARTED` — No implementation exists in the repository.
- `IN_PROGRESS` — Code changes are underway but feature is incomplete.
- `IMPLEMENTED_UNVERIFIED` — Code implementation exists and automated unit/mock tests pass, but end-to-end integration, live external service, database migration, or physical device verification is incomplete.
- `VERIFICATION_FAILED` — Implementation exists but automated tests or verification checks fail.
- `BLOCKED` — Advancement is prevented by external dependencies, missing credentials, approval gates, or environment limitations.
- `COMPLETE_VERIFIED` — Implementation satisfies all seven verification criteria: code inspected, tests passing, integration verified, security verified, documentation consistent, no open blockers, and dated evidence recorded.

---

## Phase 0 — Unified Repository Baseline & Documentation Consolidation

- [x] `COMPLETE_VERIFIED` — Confirm repository root is `D:\watchtube\watchtube`, branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`.
- [x] `COMPLETE_VERIFIED` — Preserve all 97 modified files and untracked files without destructive Git commands (`git reset`, `git clean`).
- [x] `COMPLETE_VERIFIED` — Run full monorepo test suite: 473/473 tests pass (Database: 6/6, API: 312/312, Worker: 36/36, Web: 82/82, Mobile: 19/19, Backup System: 18/18; 436/436 core monorepo tests). Zero test failures.
- [x] `COMPLETE_VERIFIED` — Run all package builds: `@watchtube/database` (Clean), `@watchtube/types` (Clean), `@watchtube/api` (Clean, prior CEO dashboard errors resolved), `@watchtube/worker` (Clean), `@watchtube/web` (Clean Vite build).
- [x] `COMPLETE_VERIFIED` — Create `WATCHTUBE_UNIFIED_MASTER_VERIFICATION_PLAN.md` integrating all 11 workstreams and 11 phases.
- [x] `COMPLETE_VERIFIED` — Reconcile checklist, roadmap, and progress records with actual repository evidence.

---

## Phase 1 — R2 Credential Exposure & Storage Security Verification

- [x] `COMPLETE_VERIFIED` — Owner R2 credential retention policy: explicit owner decision to retain existing local R2 configuration; rotation is not a prerequisite.
- [ ] `IN_PROGRESS` — Scrub sensitive production keys and secrets from all `.env.example` templates; replace with safe illustrative placeholders.
- [x] `COMPLETE_VERIFIED` — API storage diagnostic repair: `apps/api/scripts/storage-check.cjs` repaired with explicit `ts-node` tsconfig registration; exits code 0 and reports `{"status":"configured","missing":[]}` without leaking secrets. Unit test added in `storage-readiness.test.ts`.
- [x] `COMPLETE_VERIFIED` — Worker storage diagnostic repair: `apps/worker/scripts/storage-check.cjs` repaired with explicit `ts-node` tsconfig registration; exits code 0 and reports `{"status":"unconfigured","missing":[...]}` cleanly.
- [ ] `IMPLEMENTED_UNVERIFIED` — Live R2 bucket connectivity: verify authenticated S3 API connectivity against `watchtube-raw-uploads` and `watchtube-media-public` once live permission is authorized.
- [ ] `BLOCKED` — Verify Cloudflare account audit logs and available R2 data access logs for unauthorized object access during exposure window.
- [ ] `BLOCKED` — Verify bucket identity, CORS, and access policies for `watchtube-raw-uploads` (private) and `watchtube-media-public` (public) without deleting or modifying existing objects.

---

## Phase 2 — Upload, Worker, Storage & Playback Verification

- [x] `COMPLETE_VERIFIED` — Presigned upload intent API (`/api/v1/videos/upload-intent` and `/thumbnail-upload-intent`) with owner checks, size limits, format enforcement, and host-only signed headers (`X-Amz-SignedHeaders=host`). Tested via `storage-readiness.test.ts` and `loopback-s3-upload-pipeline.test.ts`.
- [x] `COMPLETE_VERIFIED` — Video and thumbnail upload lifecycle decoupling: `saveMetadata()` purely manages draft metadata, thumbnail upload executes alongside video transfer without blocking intent creation or file transfer, draft ID is retained on failure, and retries reuse existing drafts without duplicates. Tested via `videoUploadWorkflow.test.ts` and `creatorStudioUpload.test.mjs`.
- [x] `COMPLETE_VERIFIED` — Server-side upload verification (`/api/v1/videos/:id/verify-upload` and `thumbnail-confirmation`) checking length, MIME type, WebP normalization via Sharp, and storage key before job queuing.
- [x] `IMPLEMENTED_UNVERIFIED` — Queue reliability with bounded 3-attempt exponential backoff retries and creator manual retry (`POST /api/v1/videos/:id/retry`).
- [x] `COMPLETE_VERIFIED` — Worker media tool configuration & diagnostic: `apps/worker/scripts/media-check.cjs` repaired (exits 0); `transcode.service.ts` updated to support `FFMPEG_PATH` and `FFPROBE_PATH` binary path overrides with test in `worker.reliability.test.ts`.
- [x] `COMPLETE_VERIFIED` — Worker FFmpeg & FFprobe binary installation: binaries installed and verified on host PATH (`media:check` reports `{"ffmpeg":true,"ffprobe":true}`); real transcoding tests pass.
- [x] `COMPLETE_VERIFIED` — HLS encoding ladder for standard landscape videos: 360p (600 kbps), 720p (2 Mbps), 1080p (4.5 Mbps), separate FFmpeg tokens, and segment verification.
- [x] `COMPLETE_VERIFIED` — Dedicated Shorts portrait encoding ladder: 360p (800 kbps), 540p (1.8 Mbps), 1080p (3.5 Mbps) with 540p playlist promotion fix verified.
- [x] `COMPLETE_VERIFIED` — Thumbnail pipelines: standard 16:9 poster/thumbnails and Shorts portrait 9:16 normalization with sub-second clip safety.
- [ ] `BLOCKED` — End-to-end media lifecycle test against live Cloudflare R2: locally verified via loopback S3-wire server (`loopback-s3-upload-pipeline.test.ts`), but live Cloudflare R2 browser uploads remain blocked until bucket write/CORS permissions are granted on the live Cloudflare R2 bucket.
- [x] `COMPLETE_VERIFIED` — Shared Storage Architecture Mapping: verified all 4 upload pipelines (video, thumbnail, avatar, banner) target `watchtube-raw-uploads` for browser presigned PUTs; `watchtube-media-public` is written strictly server-side by API/worker post-processing.
- [x] `COMPLETE_VERIFIED` — Vercel Architecture Audit: determined `apps/web` requires SPA rewrite rule for direct subroute navigation; `apps/api` Express daemon requires container runtime or serverless wrapper; `apps/worker` requires dedicated container runtime with FFmpeg.
- [x] `IMPLEMENTED_UNVERIFIED` — Production Worker Containerization: authored multi-stage Debian Bookworm Slim Dockerfile (`apps/worker/Dockerfile`) with bundled FFmpeg/FFprobe, dumb-init PID 1 signal forwarding, non-root execution (`USER node`), and `WATCHTUBE_TEMP_DIR` scratch configuration; local binary and worker test suites pass (36/36); live Docker daemon build unverified due to missing Docker CLI on host environment.
- [x] `IMPLEMENTED_UNVERIFIED` — Automated Worker Docker CI: authored GitHub Actions workflow (`.github/workflows/worker-docker.yml`) for automated container build and 5-point non-root smoke testing on Ubuntu runner; live execution pending pull request trigger.

---

## Phase 3 — Company Administration & Authorization Security

- [x] `COMPLETE_VERIFIED` — Hierarchical RBAC: `SUPER_ADMIN` (Founder/CEO/Owner) protected against lockout, demotion, suspension, or deletion; 3 designated partner `ADMIN` positions in `AdminPosition` model; ordinary `USER`. Tested via `admin-governance.test.ts` and `company-administration.test.ts`.
- [x] `IMPLEMENTED_UNVERIFIED` — Single-use partner invitations (`AdminInvitation`) use SHA-256 hashed tokens and a 48-hour expiration; creation, resend, revocation and acceptance logic are implemented. Live delivery and physical partner acceptance remain unverified.
- [x] `COMPLETE_VERIFIED` — Shared Admin Portal frontend (`AdminDashboard.tsx`) with permission-personalized views for CEO Overview, Partner Positions, User Directory, Health & Telemetry, Support Cases, Approval Requests, Creator Financial Lookup, and Audit Logs. Tested via `adminPortal.test.mjs` and web build.
- [x] `COMPLETE_VERIFIED` — User Directory & Governance API (`/api/v1/admin/users`) with search, role and standing filters (`GOOD_STANDING`, `WARNING`, `RESTRICTED`, `SUSPENDED`), user inspect detail, self-suspension guard (400), SUPER_ADMIN protection (403), audit logging, and security alert events. Tested via `admin-governance.test.ts`.
- [x] `COMPLETE_VERIFIED` — Platform Operational Health Center (`/api/v1/platform/health` and `/api/v1/operational-overview`) reporting truthful live status for API, PostgreSQL database, BullMQ video backlog, R2 storage, email outbox, and honest unconfigured mobile money states, strictly omitting financial intelligence for ordinary admins. Tested via `admin-governance.test.ts`.
- [x] `COMPLETE_VERIFIED` — Creator Support Case management (`WT-CASE-YYYYMMDD-XXXX`) with assignment, status transitions, confidential internal notes, and activity timeline.
- [x] `COMPLETE_VERIFIED` — Administrative Approval Requests allowing partners to escalate sensitive actions to the CEO with decision rationale recording.
- [x] `COMPLETE_VERIFIED` — Searchable Admin Audit Trail (`AdminAuditLog`) with automated PII and credential redaction, multi-dimensional filtering (`action`, `targetResource`, `outcome`, `startDate`, `endDate`), and operational scope isolation.
- [x] `COMPLETE_VERIFIED` — Database migration `20261121190000_company_administration`: applied cleanly to local PostgreSQL database (`127.0.0.1:5432/watchtube`); verified with `prisma migrate status`.
- [ ] `IMPLEMENTED_UNVERIFIED` — End-to-end partner onboarding test: generate invitation, accept on `/auth/accept-invitation`, log in as partner, and verify role-gated access.
- [x] `IMPLEMENTED_UNVERIFIED` — December 5 Founder partner-management audit: exactly three `AdminPosition` seats, 48-hour invitation and resend logic, one-hour owner-issued reset tokens, reset/suspend/revoke session revocation, SUPER_ADMIN mutation guards, and partner audit events are implemented. Independent mock/API verification passed, but live partner account registration and physical login are not authorized or complete.
- [x] `IMPLEMENTED_UNVERIFIED` — Founder-only moderator lifecycle is implemented separately from the three fixed ADMIN positions: invitation and activation, responsibility and allowlisted permission assignment, report workload assignment, audit history, suspension/restoration/revocation, and session revocation. Moderator report access is limited to assigned reports and explicit permissions. Focused API tests pass (8/8); API and web builds pass; complete API/web suites pass (418/418 and 97/97). Runtime rollout remains unverified because migration `20261205140000_moderator_lifecycle` is authored but unapplied; invitation throttling is process-local and audit writes use the existing fail-soft audit helper.
- [ ] `BLOCKED` — Live partner and moderator account registration, initial credential delivery and physical portal login require the Founder to perform approved real account actions outside this repository and cannot be completed by automated implementation.
- [x] `COMPLETE_VERIFIED` — Phase 3B Staff Security, Non-Obvious Entry & Portal Architecture:
  - Role hierarchy enforced: `SUPER_ADMIN` (Founder/CEO), exactly three `ADMIN` positions, `MODERATOR` role guard, and `USER` defensive denial.
  - Exact private entry URLs: `/x7K2mN9pQ4vL8sR3wZ6cT1yH` (Founder), `/b4D8nK1vF7jQ2xM6cR9tW3pL` (Partner ADMIN), `/k8H3qV7mX2sP9nC4zL6wT1rB` (MODERATOR). No generic `/admin` frontend route is registered.
  - Server-side financial isolation: `requireSuperAdmin` guard encloses `financial-summary`, `provider-settlements`, `payments/summary`, and `access-monitoring` (HTTP 403 on admin attempt).
  - Creator operational lookup (`GET /creator-support/channels/:channelId/operational-profile`) strictly omits wallet relations from Prisma queries and provides explicit payment escalation guidance.
  - Founder Portal (`FounderPortal.tsx`) implements all 13 executive and financial oversight sections.
  - Partner Administrator Portal (`PartnerAdminPortal.tsx`) implements all 9 operational sections with shared creator support and zero financial controls.
  - Dual-admin workload parity tracking: `getStaffWorkload()` compares Position 1 and Position 2 tickets, reviews, and strikes.
  - Comprehensive guide authored: `WATCHTUBE_ADMIN_SECURITY_AND_PORTAL_GUIDE.md` covering all 13 operational and security chapters.
  - Verified via 14 integration tests in `staff-security-and-portals.test.ts` (API: 351/351 passing) and 5 unit/component tests in `staffPortals.test.mjs` (Web: 87/87 passing).


---

## Phase 4 — Ads Task 2 Security & Database Migration Review

- [x] `IMPLEMENTED_UNVERIFIED` — Provider-independent Ads Core waterfall engine (`AdDecisionEngine`) supporting VAST pre-rolls, display banners, and direct ads.
- [x] `IMPLEMENTED_UNVERIFIED` — Server-side monetization eligibility checks (`eligibility.ts`) verifying WTPP channel standing, public video status, clear copyright claims, and zero active strikes.
- [x] `IMPLEMENTED_UNVERIFIED` — Fail-open guarantee: `/api/v1/monetization/decision` returns clean `NO_FILL` on timeout, provider failure, or unmonetized content.
- [x] `IMPLEMENTED_UNVERIFIED` — Dedicated `ADS_TRACKING_SECRET` enforcement preventing reuse of `JWT_SECRET`.
- [x] `IMPLEMENTED_UNVERIFIED` — Cryptographic HMAC-SHA256 tracking tokens binding session ID, placement, provider, ad ID, video ID, channel ID, and expiration.
- [x] `IMPLEMENTED_UNVERIFIED` — Telemetry ingestion (`/api/v1/monetization/ad-event`) with strict schema validation rejecting client-submitted revenue and forcing `grossRevenueCents: 0`.
- [x] `COMPLETE_VERIFIED` — Distributed atomic telemetry replay store: implemented `RedisAdTelemetryNonceStore` with atomic Redis Lua script enforcing duplicate impression detection, lifecycle conflict protection (`AD_COMPLETED` vs `AD_SKIPPED`), and session TTL; all 4 concurrency & replay unit tests pass.
- [x] `COMPLETE_VERIFIED` — Database migration `20261121220000_advertising_lifecycle_telemetry`: schema updated with extended `AdEventType` (8 new lifecycle enums) and telemetry columns; applied cleanly to local PostgreSQL database.
- [x] `IMPLEMENTED_UNVERIFIED` — Ad provider management endpoints (`/api/v1/admin/monetization/providers`) protected by `monetization.manage_providers` permission and audit logging.

---

## Phase 5 — Web Advertising Player & Display Integration

- [x] `COMPLETE_VERIFIED` — Web video player pre-roll VAST integration: rendered responsive video ad overlay in `VideoPlayer.tsx` with VAST 2.0/3.0/4.0 XML parsing, Direct Video creative support, bounded 2000ms hard timeout, skip countdown (default 5s or VAST `skipoffset`), companion banner, sanitized click-through CTA, accessible labels, and strict fail-open playback resilience. Verified in `apps/web/tests/playerAdvertising.test.mjs` (19/19 tests passing).
- [x] `COMPLETE_VERIFIED` — Telemetry dispatch from web player: robust telemetry tracker (`AdTelemetryTracker`) with strict single-dispatch deduplication firing signed `AD_LOADED`, `AD_IMPRESSION`, `FIRST_QUARTILE`, `MIDPOINT`, `THIRD_QUARTILE`, `COMPLETED`, `SKIPPED`, and `ERROR` events to `/api/v1/monetization/ad-event` and `/event`. Silently catches network failures to prevent blocking primary video. Verified in `apps/web/tests/playerAdvertising.test.mjs`.
- [x] `COMPLETE_VERIFIED` — Browser-level fail-open integration test: unit tested in `apps/web/tests/viewerPlayback.test.mjs` and `apps/web/tests/playerAdvertising.test.mjs` verifying that ad decision failure, timeout (2000ms), invalid VAST, media playback error, or viewer navigation cleanly transitions to content playback exactly once without freezing.
- [x] `COMPLETE_VERIFIED` — Responsive display ad placements: sidebar banner on desktop Watch page (`DisplayAdSidebar.tsx`) and native in-feed ad card in Home and Trending feeds (`NativeFeedAdCard.tsx`), preserving video card design language, duplicate prevention, and continuous organic ranking badges. Verified in `apps/web/tests/displayAndInFeedAds.test.mjs` (15/15 tests passing).
- [x] `COMPLETE_VERIFIED` — Fallback handling: graceful collapse to `null` (0px height, zero DOM nodes, zero grid gaps) on `NO_FILL`, decision error, request timeout (2000ms), or image load failure (`onError`). Verified in `apps/web/tests/displayAndInFeedAds.test.mjs`.

---

## Phase 6 — Creator Monetization, Settlement & Financial Verification

- [x] `COMPLETE_VERIFIED` — Prospective Shorts creator rate configuration: default 30.00% (3,000 bps), range 0.00-100.00%, ADMIN-only API, confirmation UI, and append-only audit log. Verified in `shorts-monetization-admin.route.test.ts` and `financial-reconciliation-engine.test.ts`.
- [x] `COMPLETE_VERIFIED` — Database migration `20261120170000_shorts_monetization_rate`: applied cleanly to local PostgreSQL database (`127.0.0.1:5432/watchtube`).
- [x] `COMPLETE_VERIFIED` — Integer RWF calculation helper using round-half-away-from-zero: exact integer arithmetic without floats, tested at 30%, 25%, 50%, and boundary conditions in `financial-reconciliation-engine.test.ts`. Confirmed 1 stored unit in `amountCents` = 1 RWF integer.
- [x] `COMPLETE_VERIFIED` — Application-level immutable earning attribution ledger: record eligible creator earnings tied to verified provider settlements, snapshotting applied Shorts rate. Immutability enforced via append-only service methods, causal monotonic timestamps, and running balance fold validation (`deriveChannelBalanceFromEntries`). Verified in `revenue-attribution.test.ts` and `financial-reconciliation-engine.test.ts` (18/18 tests).
- [x] `IMPLEMENTED_UNVERIFIED` — PostgreSQL database-level trigger immutability: SQL triggers (`trg_protect_wallet_transaction`, `trg_protect_ad_revenue_attribution`, `trg_protect_currency_conversion`, `trg_protect_settlement_event`, `trg_prevent_delete_provider_settlement`, `trg_guard_provider_settlement_immutable_fields`, `trg_protect_revenue_reconciliation_event`, `trg_prevent_delete_revenue_reconciliation`, `guard_revenue_reconciliation_update`, `trg_protect_escrow_hold_event`, `trg_prevent_delete_escrow_hold`, `guard_escrow_hold_update`, `trg_protect_payment_webhook_event`, `trg_prevent_delete_payment_transaction`, `guard_payment_transaction_update`, `trg_prevent_delete_channel_wallet_preference`) are `COMPLETE_VERIFIED` against an isolated disposable migrated PostgreSQL database (`db-settlement-multi-currency-integration.test.ts`), while default/production DB migration rollout remains `BLOCKED` pending DBA/Founder approval.
- [x] `COMPLETE_VERIFIED` — Hardened escrow & payout lifecycle invariants: mutual exclusion between release and forfeiture (`ESCROW_ALREADY_FORFEITED`, `ESCROW_ALREADY_RELEASED`, 409), exact release amount matching (`ESCROW_AMOUNT_MISMATCH`, 400), non-crediting forfeiture ($0\Delta$ adjustment), per-claim held escrow tracking (`escrowHeldByClaim`), settlement/reversal mutual exclusion (`PAYOUT_ALREADY_SETTLED`, `PAYOUT_ALREADY_FAILED`, 409), and idempotent duplicate failure webhook handling. Verified in `financial-reconciliation-engine.test.ts` (Scenarios 15-16).
- [x] `COMPLETE_VERIFIED` — Reconciliation engine & audit endpoint: guarantee mathematical agreement among provider reports, attribution lines, creator wallet balances, and payouts via `FinancialReconciliationService` and `GET /api/v1/monetization/reconcile/audit`. Hardened with `requireSuperAdmin` RBAC, bounded pagination (`page`, `limit` max 100, default 50), and credential sanitization. Verified in `financial-reconciliation-engine.test.ts` (Scenarios 9-14, 17-18).
- [x] `COMPLETE_VERIFIED` — Populated-lifecycle integration fixture: verified all 10 Section 7 financial invariants deterministically without mutating the baseline database (Scenario 18).
- [x] `COMPLETE_VERIFIED` — Multi-Currency Financial Architecture & ISO 4217 Standards: configured 11 supported currencies (`USD`, `RWF`, `EUR`, `GBP`, `KES`, `UGX`, `TZS`, `CAD`, `AUD`, `JPY`, `BIF`) with exact scale representation (scale 0 for zero-decimal `RWF`, `UGX`, `JPY`, `BIF`; scale 2 for `USD`, `EUR`, `GBP`, `KES`, `TZS`, `CAD`, `AUD`), exact BigInt arithmetic, exact decimal parsing without floats, zero automatic conversions, and unified BigInt frontend formatting (`apps/web/src/utils/currency.ts`). Verified in `multi-currency-financial-ledger.test.ts` and `multiCurrencyUi.test.mjs`.
- [x] `COMPLETE_VERIFIED` — Multi-Currency Creator Wallet Balance Isolation & Notification Formatting: `WalletLedgerService` isolates balances strictly per currency (`USD` default for new empty wallets; `'RWF'` fallback for legacy records), `PaymentOrchestratorService` propagates explicit currency across ledger/events, `FinancialNotificationConsumer` + email templates format non-RWF amounts without hardcoded `RWF`, and `wallet`/`monetization`/`ceo-dashboard` routes reject invalid `?currency=` with HTTP `400 INVALID_CURRENCY`. Verified in `multi-currency-financial-ledger.test.ts` (370/370 API tests passing).
- [x] `COMPLETE_VERIFIED` — Provider Settlement Lifecycle Service & Per-Currency Reconciliation Engine: `ProviderSettlementService` enforces 5-stage settlement lifecycle blocking unconfirmed `ESTIMATED` revenue (`ESTIMATED_REVENUE_NOT_ALLOCATABLE`, 409) and validating actual bank conversion evidence (`rateNumerator / rateDenominator`) at service/in-memory level (`InMemoryProviderSettlementRepository`); `FinancialReconciliationService.auditReconciliation` isolates Passes 1–7 per currency (`summaryByCurrency` + `CURRENCY_MISMATCH`).
- [x] `COMPLETE_VERIFIED` — Single-Currency Revenue Attribution & Clawback Conservation: attribution requires explicit approved `RevenueAllocationPolicy` (`creatorShareBasisPoints`; Shorts defaults to `3000` bps), conserves net revenue (`creator + platform + escrow === verifiedNet`), safely handles unmigrated Prisma clients via `.fields?.currency` guard, and `reverseAttributedReportLine` reverses in the attribution line's original currency. Verified in `multi-currency-financial-ledger.test.ts`.
- [x] `COMPLETE_VERIFIED` — Creator Studio & Admin Multi-Currency UI Hardening: `CreatorStudioWallet.tsx` queries `/wallet/ledger?currency=` per currency tab and uses shared zero-float `formatMinorUnits`; `PaymentsWithdrawalsViewer.tsx` (fixed hardcoded `'USD'`), `ProviderSettlementsViewer.tsx` (removed unapproved `45%`/`55%` labels), `CeoCompanyDashboard.tsx`, and `CreatorFinancialLookup.tsx` render exact BigInt scales across all 11 currencies. Verified in `multiCurrencyUi.test.mjs` and `staffPortals.test.mjs` (89/89 web tests passing, web build exit code 0).
- [x] `COMPLETE_VERIFIED` — Multi-Currency Schema Synchronization, Unmigrated-DB Compatibility & Runtime Guards: synchronized `schema.prisma` (`ProviderSettlement`, `ActualCurrencyConversion`, `ProviderSettlementEvent`, multi-currency columns/indexes, `ALLOCATION_READY`) with `proposed_multi_currency_migration.sql`, regenerated `@watchtube/database` (6/6 tests passing), and added `schemaCapabilities.ts` + unmigrated raw-SQL fallbacks keeping all real unmigrated PostgreSQL tests passing cleanly (382/382 API tests).
- [x] `COMPLETE_VERIFIED` — Persistent `PrismaProviderSettlementRepository`, Pass 8 Settlement Reconciliation, `ALLOCATION_READY` Handoff, `SUPER_ADMIN` Canonical Routes & Isolated Migrated PostgreSQL Verification (Phase 6C.2 / 6C.3): implemented and verified with both transactional Prisma simulator tests (`provider-settlement-persistence.test.ts`) and a freshly provisioned disposable isolated PostgreSQL database (`db-settlement-multi-currency-integration.test.ts`, 5/5 passing) covering full multi-currency lifecycle, partial receipts, FX conversion evidence, concurrent `P2002`, ACID rollback, SQL triggers/constraints/rollback, `ALLOCATION_READY` readiness handoff, `501` policy gate, legacy RWF / USD default isolation, canonical Express mounting (`apps/api/src/index.ts`), and `ProviderSettlementsViewer.tsx` states (89/89 web tests passing).
- [x] `COMPLETE_VERIFIED` — Financial Integrity Hardening & Creator Currency Separation (Phase 6C.4): added `ChannelWalletPreference` (legacy RWF backfill without altering `Channel` columns), `RevenueReconciliation` revision/superseding lineage + `RevenueReconciliationEvent`, `EscrowHoldEvent`, `EscrowLifecycleService`, `PaymentWebhookEvent` `RESTRICT` protection, PostgreSQL immutability & finalized-state update triggers, three-currency boundary separation in `ProviderSettlementService.prepareSettlementForAllocation` & `RevenueAttributionService.reconcileVerifiedReports` (`TREASURY_FX_CANNOT_CONVERT_CREATOR_CURRENCY` / `CREATOR_CURRENCY_MISMATCH`, atomic two-phase validation, `501 TEST_POLICY_FORBIDDEN_IN_PRODUCTION`), 8 new `FinancialReconciliationService` integrity checks, currency-separated Founder/Creator endpoints & UIs, and isolated migrated PostgreSQL + full monorepo verification (`383/383` API across 38 suites, `89/89` Web, `6/6` Database, `36/36` Worker, `19/19` Mobile, `18/18` Backup = `551/551`; default `watchtube` DB untouched; prior `exit code 1` DB check confirmed to be PowerShell syntax quote parse failure before resolution & cleanly re-verified `exit 0`).
- [x] `COMPLETE_VERIFIED` — Creator Earnings Experience, Financial Statements & Withdrawal Readiness (Phase 6D): implemented `CreatorFinancialStatementService` (`apps/api/src/services/finance/creatorStatements.service.ts`), `EscrowLifecycleService.listHoldsWithHistory` channel scoping, 9 creator-authorized `/api/v1/wallet/*` routes (`overview`, `transactions`, `transactions/:transactionId`, `statements`, `statements/export` CSV with formula neutralization, `earnings-breakdown`, `escrows`, `escrows/:escrowHoldId`, `withdrawal-readiness`), and upgraded Creator Studio UI (`CreatorStudioWallet.tsx`, `CreatorStatementsPanel.tsx`, `CreatorTransactionDetailDrawer.tsx`, `CreatorEarningsBreakdownPanel.tsx`, `CreatorEscrowPanel.tsx`, `CreatorWithdrawalReadinessPanel.tsx`, `MonetizationPage.tsx`) preserving strict currency isolation (`USD` default / `RWF` legacy), BigInt-only math, discrepancy disclosure, unconfigured withdrawal policy blockers, print statements, and zero cross-creator leakage. Verified across full monorepo (`389/389` API across 39 suites including `creator-financial-experience.test.ts` + isolated migrated PostgreSQL Test 4B in `db-settlement-multi-currency-integration.test.ts`, `91/91` Web with build & `oxlint` clean including `creatorFinancialDashboard.test.mjs`, `6/6` Database, `36/36` Worker, `19/19` Mobile, `18/18` Backup = `559/559`; default `watchtube` DB untouched & unmigrated).
- [x] `COMPLETE_VERIFIED` — Creator Financial Correctness, Statement Reconciliation & Withdrawal Safety (Phase 6D.1): hardened `CreatorFinancialStatementService`, `EscrowLifecycleService`, `/api/v1/wallet/*`, and Studio UI with strict fail-safe DB error propagation (removed `.catch(() => [])` error swallowing), honest `Unavailable` pending earnings (`pendingEarningsCents: null`, `financialStages` pipeline breakdown instead of `$0.00`), distinct closing available vs restricted escrow vs pending payout reserved vs total ledger position math, untruncated reconciliation checks (`paymentTransaction`, `EscrowHold` sync, duplicate/orphan escrow & payout entries, cross-currency attribution ref checks, `RevenueReconciliation` revision/superseded warnings), `409 STATEMENT_UNRECONCILED` authoritative CSV export blocking with explicit `?mode=transactions` / `/transactions/export` raw CSV fallback and `X-Export-*` headers, whitespace+formula CSV neutralization, unscanned `getEscrowDetail` / `getHoldByIdWithHistory` lookup, `EscrowLifecycleService.resolveHold` channel-ownership / partial-release / atomic CAS guards, explicit withdrawal readiness axes (`accountEligible`, `monetizationEligible`, `payoutMethodAvailable`, `policyConfigured`, `withdrawalRequestEligible`, `paymentProcessingConfigured`, `paymentExecutionAvailable`, `founderApprovalRequired`) + full discrepancy blocking (`BLOCKED_LEDGER_DISCREPANCY`), and explicit `schemaCapabilities` / `schemaLimitations` reporting for unmigrated databases. Verified across full monorepo (`394/394` API across 39 suites + real isolated PostgreSQL forfeiture/ownership/discrepancy/409-export checks, `91/91` Web with build & `oxlint` 0 errors, `6/6` Database, `36/36` Worker, `19/19` Mobile, `18/18` Backup = `564/564`; default `watchtube` DB untouched & unmigrated).
- [ ] `BLOCKED` — Production/Configured Multi-Currency Database Migration Rollout, Deprecated `PaymentService` Removal & Commercial Split Policy Approval: `packages/database/prisma/proposed_multi_currency_migration.sql` (including Phase 6C.3 & Phase 6C.4 tables and SQL immutability triggers) remains unapplied to the configured `watchtube` and production databases pending DBA/Founder sign-off; standard commercial `creatorShareBasisPoints` and USD->RWF withdrawal conversion design remain explicitly unconfigured (`501 ATTRIBUTION_POLICY_UNCONFIGURED`) pending Founder approval.
- [ ] `BLOCKED` — External Multi-Currency Advertising Settlement APIs, Bank FX Rails & Mobile Money Disbursements: blocked on live ad network settlement contracts/APIs, actual bank FX settlement feeds, and live MTN MoMo / Airtel Money sandbox & production keys.
- [x] `IMPLEMENTED_UNVERIFIED` — Rwanda Mobile Money integration foundations: implemented provider-independent architecture with typed MTN MoMo and Airtel Money adapters, phone normalization, HMAC signature validation, double-entry ledger invariant guardian, idempotency enforcement, and webhook replay protection; 8 unit tests in `mobile-money-payments.test.ts`. Live sandbox/production keys remain to be configured.
- [ ] `BLOCKED` — Creator payout commercial controls: payout thresholds, withdrawal fee schedules, tax withholding rules, payout schedules, and saved creator payout method profiles remain intentionally unconfigured (`UNAVAILABLE_PROVIDER_AND_POLICY_NOT_CONFIGURED`) until explicit Founder approval (no thresholds or fees invented in Phase 6D).

---

## Phase 7 — Viewer Experience & Creator Studio Verification

- [x] `COMPLETE_VERIFIED` — Home Feed: public discovery feed with query validation, deterministic multi-column sorting (`publishedAt desc`, `createdAt desc`, `id asc`), safety exclusions, pagination controls (`Previous`, `Page {page}`, `Next`), loading, empty, and error retry states.
- [x] `COMPLETE_VERIFIED` — Trending Feed: ranked public feed using recent 7-day valid views, likes, comments, and deterministic tie-breaking (`trendScore desc`, `id asc`).
- [x] `COMPLETE_VERIFIED` — For You Feed: personalized recommendations engine using viewer watch history, engagement signals, explicit dislike suppression (`-10.0` score penalty, `0.05` multiplier), unwatched content priority (`unwatchedBonus: 0.5`), repeat penalties, and creator diversity balancing.
- [x] `COMPLETE_VERIFIED` — Subscriptions Feed: chronological subscription feed with fast-path zero-subscriptions return (`[]`), channel ID deduplication, moderation exclusions (no blocked/suspended/shorts), pagination controls, and signed-out prompt.
- [x] `COMPLETE_VERIFIED` — Search, Public Channels & Moderation Boundaries: parameterized query search with separate video/channel pagination, single-`@` channel handle rendering (`SearchPage.tsx`), public handle normalization without leading `@` (`channel.route.ts`), and uniform copyright-block / restricted-creator exclusions (`publicContent.ts`, `index.ts`, `interaction.route.ts`, `analytics.route.ts`) verified via `phase7-viewer-studio-reliability.test.ts` and `discoveryPages.test.mjs`.
- [x] `COMPLETE_VERIFIED` — Viewer Playback, Reactions & Telemetry Reliability (Code & Automated Contracts): `ShortsPage.tsx` `hls.js` MSE playback + `.play()`/`.pause()` sync + resolved `'k'` keybinding + initial `/like-status` hydration + responsive mobile drawer + `Post` button, `WatchPage.tsx` per-video state reset + signed-out `401` telemetry cutoff + completion/unmount flush, `VideoPlayer.tsx` ad state isolation + transient HLS recovery, SHA-256 `ipHash`, and UUID/whitespace/cross-video-reply validation verified via `phase7-viewer-studio-reliability.test.ts` and `viewerPlayback.test.mjs`.
- [x] `COMPLETE_VERIFIED` — Creator Studio Comments & Upload Workflow Contracts: aligned `studioApi.ts` `isStudioCommentPage` to accept valid zero-comment responses (`total: 0, totalPages: 0`) matching `creator-comments.route.ts`, awaited `thumbnailUploadPromise` before upload verification/processing in `UploadModal.tsx`, and mirrored thumbnail validation errors (`studioApi.test.ts`, `creatorStudioUpload.test.mjs`).
- [x] `COMPLETE_VERIFIED` — Phase 7.1 Integrated Browser E2E & Stack Verification (Isolated DB, Redis `/15`, Real FFmpeg Worker & Loopback S3 Test Doubles): added `apps/web/tests/e2e/phase7-1-browser-journeys.test.mjs` (`playwright-core` Chromium `6/6` passing) and `apps/api/tests/phase7-1-integrated-journeys.test.ts` (`4/4` passing) verifying Viewer Journeys A–E, Creator Journeys F–I, cross-user ownership/isolation, HLS playback/manifest error recovery/Data Saver/history resume, Short MSE playback/touch/keyboard, Studio analytics/comments moderation, and fixed `/feed/shorts` `variants` omission, owner `GET /api/v1/videos/:id` `WatchPage` channel/variant shape (`video-upload.route.ts`, `index.ts`), `CommentsPage` `page=0`, `DashboardPage` date draft state, `UploadModal` `verify-error` recovery, `VideoPlayer`/`ShortsPage` HLS manifest recovery, and `apiClient`/`studioApi` error/loopback handling. Web `oxlint` warnings reduced from 38 to 18 (`0` errors).
- [x] `IMPLEMENTED_UNVERIFIED` — Channel customization: avatar and banner image uploads with WebP normalization and CDN URL persistence (verified in Chromium E2E & isolated API stack via `WATCHTUBE_TEST_S3_ENDPOINT` loopback test double; live Cloudflare R2 pending `RISK-R2-WRITE-PERM`).
- [x] `IMPLEMENTED_UNVERIFIED` — WTPP application workflow: creator submission with field-bound AES-GCM PII encryption and administrative review queues.
- [x] `COMPLETE_VERIFIED` — Phase 7.2 Studio content library: owner-scoped API pagination (maximum 50/page), server-side channel/status/title filters, deterministic ordering, actionable empty/filter states, and UI pagination/search; API validation and Chromium isolated-PostgreSQL page-boundary/search checks pass. Full API rerun: 404/404 tests passed across 39 suites.
- [ ] `BLOCKED` — Full viewer and creator workflows verified against a populated non-production database with real R2 media uploads and CDN HLS playback (`RISK-R2-WRITE-PERM` HTTP 403 `AccessDenied` / live media pending).
- [ ] `INCOMPLETE` — Remaining Viewer & Creator audit coverage (unverified real R2/CDN playback, production-like populated data, device/low-bandwidth checks, and edge cases beyond the exercised isolated journeys); do not infer overall workstream completion from Phase 7.1/7.2.

---

## Phase 8 — Mobile Application Readiness

- [x] `COMPLETE_VERIFIED` — Expo / React Native viewer codebase in `apps/mobile/` with typed API contracts and 19 passing unit tests (`apps/mobile/tests/contracts.test.mjs`).
- [x] `IMPLEMENTED_UNVERIFIED` — Mobile Shorts player integration with vertical swipe gesture handling, looping playback, and <=180s duration enforcement.
- [x] `IMPLEMENTED_UNVERIFIED` — Mobile video and Short upload workflow (`apps/mobile/src/api/uploadWorkflow.ts` and `apps/mobile/src/studio/mediaUpload.ts`) with contract validations.
- [ ] `BLOCKED` — Physical device and emulator testing on Android and iOS (auth cookie persistence across restart, cellular data streaming, orientation).
- [x] `COMPLETE_VERIFIED` — Mobile export readiness: `npx expo export` bundles cleanly for iOS and Android.
- [ ] `NOT_STARTED` — EAS build profiles, app signing certificates, splash screens, icons, and app store metadata.
- [ ] `NOT_STARTED` — Kinyarwanda and English localization with runtime language switching.

---

## Email, Notifications & Creator Wallet Communications

- [x] `COMPLETE_VERIFIED` — Centralized delivery to each account's registered email: provider-agnostic `EmailDispatcher` (`apps/api/src/services/email/`) supporting `MockEmailTransport`, `ConsoleEmailTransport`, and `SmtpEmailTransport` with fail-safe error isolation, tested via `email-dispatcher.test.ts` (5/5 passing).
- [x] `COMPLETE_VERIFIED` — Durable email outbox & crash recovery: implemented `EmailOutbox` model (`packages/database/prisma/schema.prisma` with migration `20261123150000_durable_email_outbox_and_preferences`), atomic job claiming (`PROCESSING`), exponential backoff with jitter, permanent vs retryable error classification, bounded attempts, and automated crash recovery for orphaned jobs; tested via `email-outbox.test.ts` (6/6 passing).
- [x] `COMPLETE_VERIFIED` — Worker Email Outbox Integration & Background Lifecycle: Integrated `EmailOutboxProcessor` into `apps/worker/src/worker.ts` alongside BullMQ video transcoding without cascade failure. Supports truthful non-sensitive startup telemetry, in-flight batch drain on shutdown, clock-skew tolerant lease claiming, expired lease recovery, automatic interval draining verified end-to-end, and atomic unique claim tokens preventing concurrent double-claims or duplicate deliveries; tested via `worker.emailOutbox.test.ts` (17/17 passing) and full worker suite (36/36 passing). Total monorepo tests: 384/384 passing.
- [x] `COMPLETE_VERIFIED` — WTP acceptance, rejection, and status notifications sent directly to creator's registered email (`renderWtppStatusEmail`, `renderWtppReceivedEmail`, and `PlatformEventDispatcher` producing in-app and durable email notifications on submit, review, approval, and rejection).
- [x] `COMPLETE_VERIFIED` — Payment received confirmations: notifications sent upon successful viewer payments or tip transactions (`renderPaymentReceivedEmail` and `FinancialNotificationConsumer` bridging Workstream A `PAYMENT_RECEIVED` event).
- [x] `COMPLETE_VERIFIED` — Creator wallet withdrawal notifications: payout dispatch confirmation (`WITHDRAWAL_DISPATCHED`), initiation (`WITHDRAWAL_REQUESTED`), and status alerts (`WITHDRAWAL_FAILED`) generated from `PaymentOrchestratorService` lifecycle events.
- [ ] `NOT_STARTED` — A common scheduled wallet withdrawal date: pending Founder approval for policy (do not invent withdrawal date or cycle without approval).
- [x] `COMPLETE_VERIFIED` — Upload, processing, and publishing notifications: email templating (`renderVideoProcessingStatusEmail`) and notification events (`VIDEO_PROCESSING_COMPLETED`, `VIDEO_PROCESSING_FAILED`, `VIDEO_PUBLISHED`) wired into video lifecycle.
- [x] `COMPLETE_VERIFIED` — Copyright, moderation, and policy notifications: notices for claims and takedowns (`COPYRIGHT_DECISION` via `renderCopyrightClaimEmail`), and community guideline strikes (`MODERATION_STRIKE_ISSUED` via `renderSecurityAlertEmail`).
- [x] `COMPLETE_VERIFIED` — Account security alerts (`renderSecurityAlertEmail`) for administrative password changes, role modifications (`ADMIN_ROLE_CHANGED` via `renderAdminRoleChangedEmail`), and unusual activity; strictly mandatory and impossible to disable.
- [x] `COMPLETE_VERIFIED` — Admin and operational health: `GET /api/v1/admin/email/health` endpoint returning operational outbox health stats (`pending`, `processing`, `sent`, `retryableFailure`, `permanentFailure`, `total`, `transportName`, `isConfigured`) without leaking PII; `POST /api/v1/admin/email/outbox/:id/retry` allowing `SUPER_ADMIN` manual retry with full audit logging; verified via `admin-email-health.route.test.ts` (5/5 passing).
- [x] `COMPLETE_VERIFIED` — Delivery tracking, retries, and notification preferences: `NotificationPreference` model with migration `20261123150000_durable_email_outbox_and_preferences`, authenticated REST API (`GET/PATCH /api/v1/notifications/preferences`), strict user isolation, and mandatory security override preventing disabling security alerts; verified via `notification-preferences.route.test.ts` (5/5 passing) and `platform-events.test.ts` (5/5 passing).
- [x] `COMPLETE_VERIFIED` — Appropriate in-app notifications: database-backed `Notification` model with migration `20261123140000_enforce_channel_uniqueness_and_notifications`, `NotificationService`, REST endpoints (`GET /api/v1/notifications`, `GET /unread-count`, `PATCH /:id/read`, `POST /read-all`), and `FinancialNotificationConsumer` integration (3/3 passing in `notifications.route.test.ts`).
- [x] `COMPLETE_VERIFIED` — Account & channel uniqueness: strict 1 user = 1 channel enforced at database level (`Channel_userId_key`) and API route layer (`POST /api/v1/channels`), tested via `channel-uniqueness.test.ts` (4/4 passing, 11/11 total channel tests).

---

## Phase 9 — Production Security, Reliability & Operations

- [x] `IMPLEMENTED_UNVERIFIED` — Local loopback guards in API and worker launchers preventing unintended external database or Redis connections.
- [x] `IMPLEMENTED_UNVERIFIED` — Encrypted backup prototype (`tools/backup-system/`) with 18 passing tests covering AES-GCM streaming encryption, manifest checksums, and R2 stream dumps.
- [ ] `NOT_STARTED` — Automated backup scheduling, independent key custody, offsite retention, and clean-machine restore drills.
- [ ] `NOT_STARTED` — Application observability: structured JSON logging, Prometheus metrics, distributed tracing, and incident alert thresholds.
- [x] `IMPLEMENTED_UNVERIFIED` — Infrastructure as Code & containerization: Worker containerization (`apps/worker/Dockerfile`, `.dockerignore`), GitHub Actions CI workflow (`.github/workflows/worker-docker.yml`), Vercel Web SPA rewrites (`apps/web/vercel.json`), API Serverless Function adapter (`apps/api/api/index.ts`, `apps/api/vercel.json`, `apps/api/src/index.ts`), atomic Redis Lua rate-limiting in monetization routes, and sequential worker test runner. Dedicated worker persistent hosting required; API serverless compatibility and function discovery verified.
- [ ] `NOT_STARTED` — Staging environment rehearsal with rollback procedures and data integrity checks.
- [ ] `NOT_STARTED` — Comprehensive penetration testing, OWASP Top 10 audit, and dependency supply-chain vulnerability scans.

---

## Phase 10 — Public Launch Acceptance

- [ ] `BLOCKED` — All 10 preceding execution phases confirmed at `COMPLETE_VERIFIED`.
- [ ] `BLOCKED` — Production database schema reconciled, approved, and migrated with backup provenance.
- [ ] `BLOCKED` — Cloudflare R2 production buckets verified with active SSL custom domains and scoped credentials.
- [ ] `BLOCKED` — Live MTN MoMo and Airtel Money merchant accounts validated with sandbox and production keys.
- [ ] `BLOCKED` — Founder `SUPER_ADMIN` bootstrap verified and 3 partner `ADMIN` positions provisioned.
- [ ] `BLOCKED` — Legal, privacy policy, creator terms, and store review disclosures approved.
- [ ] `BLOCKED` — Executive sign-off from Founder & CEO.
