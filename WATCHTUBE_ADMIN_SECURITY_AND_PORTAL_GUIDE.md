# WATCHTUBE — STAFF SECURITY, ROLE PERMISSIONS, ADMIN PORTALS & OPERATIONS ARCHITECTURE GUIDE

**Classification:** CONFIDENTIAL & PROPRIETARY — INTERNAL OPERATIONAL USE ONLY  
**Applicable Platform:** WatchTube Video Platform  
**Target Architecture:** Multi-Portal Staff Administration, Strict Server-Side Financial Isolation, Non-Obvious Route Entry, and Dual-Partner Creator Support  
**Version:** 1.0.0 (Production Architecture Standard)  
**Effective Date:** November 2026  
**Document Author:** WatchTube Lead Security Architect & Engineering Core  

---

## TABLE OF CONTENTS

1. [Executive Overview and Architecture Summary](#1-executive-overview-and-architecture-summary)
2. [Complete Role and Permission Matrix](#2-complete-role-and-permission-matrix)
3. [Security Model and Core Invariants](#3-security-model-and-core-invariants)
   - [Principle of Least Privilege](#31-principle-of-least-privilege)
   - [Separation of Duties](#32-separation-of-duties)
   - [Defense in Depth](#33-defense-in-depth)
   - [Zero Trust for Internal APIs](#34-zero-trust-for-internal-apis)
   - [Complete Financial Isolation](#35-complete-financial-isolation)
4. [Portal Directory and URL Obfuscation Architecture](#4-portal-directory-and-url-obfuscation-architecture)
   - [Configurable Non-Obvious Entry Paths](#41-configurable-non-obvious-entry-paths)
   - [Defensive Automatic Routing Gate](#42-defensive-automatic-routing-gate)
   - [Defensive HTTP 403 / 404 Response Model](#43-defensive-http-403--404-response-model)
   - [Safe URL Rotation Runbook](#44-safe-url-rotation-runbook)
5. [SUPER_ADMIN Founder Portal Reference](#5-super_admin-founder-portal-reference)
   - [Architectural Scope and Exclusive Authority](#51-architectural-scope-and-exclusive-authority)
   - [Walkthrough of All 13 Dedicated Sections](#52-walkthrough-of-all-13-dedicated-sections)
   - [Operational Protocols for Founder Decisions](#53-operational-protocols-for-founder-decisions)
   - [High-Risk Action Confirmation Safeguards](#54-high-risk-action-confirmation-safeguards)
6. [ADMIN Shared Support Operations Reference](#6-admin-shared-support-operations-reference)
   - [Unified Support Model (No Rigid Silos)](#61-unified-support-model-no-rigid-silos)
   - [Walkthrough of All 9 Operational Sections](#62-walkthrough-of-all-9-operational-sections)
   - [Case Collaboration and Locking Protocol](#63-case-collaboration-and-locking-protocol)
   - [Formal Escalation Protocol to Founder](#64-formal-escalation-protocol-to-founder)
7. [Operational Isolation and Confidentiality Guarantees](#7-operational-isolation-and-confidentiality-guarantees)
   - [Foundational Rationale for Financial Invisibility](#71-foundational-rationale-for-financial-invisibility)
   - [Server-Side Data Sanitization Proof](#72-server-side-data-sanitization-proof)
   - [Creator Financial vs Operational Inquiries Protocol](#73-creator-financial-vs-operational-inquiries-protocol)
   - [Staff Script for Creator Payment Inquiries](#74-staff-script-for-creator-payment-inquiries)
8. [Two-Partner Administrator Workload and Accountability Model](#8-two-partner-administrator-workload-and-accountability-model)
   - [Position 1 and Position 2 Operational Scope](#81-position-1-and-position-2-operational-scope)
   - [Workload Metrics and Fair Distribution](#82-workload-metrics-and-fair-distribution)
   - [Collision Avoidance and Status Synchronization](#83-collision-avoidance-and-status-synchronization)
9. [MODERATOR Staging Architecture](#9-moderator-staging-architecture)
   - [Current Non-Operational State](#91-current-non-operational-state)
   - [Strict Staged Permission Boundary](#92-strict-staged-permission-boundary)
   - [Scale Triggers for Activating Operational Moderators](#93-scale-triggers-for-activating-operational-moderators)
   - [Future Moderator Onboarding Checklist](#94-future-moderator-onboarding-checklist)
10. [Auditing and Tamper Resistance Architecture](#10-auditing-and-tamper-resistance-architecture)
    - [Immutable Audit Log Invariants](#101-immutable-audit-log-invariants)
    - [Security Event Classifications](#102-security-event-classifications)
    - [Automated Anomaly Detection Heuristics](#103-automated-anomaly-detection-heuristics)
11. [Verification Matrix and Test Results](#11-verification-matrix-and-test-results)
    - [Automated Test Suite Inventory](#111-automated-test-suite-inventory)
    - [Critical Security and Access Control Assertions](#112-critical-security-and-access-control-assertions)
    - [Negative Security and Penetration Test Cases](#113-negative-security-and-penetration-test-cases)
12. [Administrator Onboarding and Operations Runbook](#12-administrator-onboarding-and-operations-runbook)
    - [Partner Administrator Onboarding Step-by-Step](#121-partner-administrator-onboarding-step-by-step)
    - [Emergency Access Suspension Runbook](#122-emergency-access-suspension-runbook)
    - [Credential Revocation and Session Invalidation](#123-credential-revocation-and-session-invalidation)
13. [Future Evolution and Technical Roadmap](#13-future-evolution-and-technical-roadmap)
    - [Hardware Security Keys (WebAuthn / FIDO2)](#131-hardware-security-keys-webauthn--fido2)
    - [Network-Level IP Allowlisting & VPN Tunneling](#132-network-level-ip-allowlisting--vpn-tunneling)
    - [Step-Up Re-Authentication for High-Risk Actions](#133-step-up-re-authentication-for-high-risk-actions)
    - [Dual-Authorization (Four-Eyes Principle) Architecture](#134-dual-authorization-four-eyes-principle-architecture)

---

## 1. EXECUTIVE OVERVIEW AND ARCHITECTURE SUMMARY

WatchTube's administrative architecture enforces a hardened, role-segregated operational infrastructure engineered to support platform governance, high-velocity creator support, and strict fiduciary confidentiality. The operational hierarchy establishes three distinct administrative tiers alongside ordinary user accounts:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        SUPER_ADMIN (Founder & CEO)                     │
│  - Unrestricted platform ownership, staff governance, access control   │
│  - EXCLUSIVE custody of all financial records, settlements & payouts   │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │
           ┌─────────────────────────┴─────────────────────────┐
           ▼                                                   ▼
┌─────────────────────────────────────┐     ┌─────────────────────────────────────┐
│      ADMIN (Position 1 Partner)     │     │      ADMIN (Position 2 Partner)     │
│  - Shared Creator Support & Ops     │     │  - Shared Creator Support & Ops     │
│  - Channel triage, WTP review       │     │  - Channel triage, WTP review       │
│  - Content moderation & escalations │     │  - Content moderation & escalations │
│  - ZERO access to financial ledger  │     │  - ZERO access to financial ledger  │
└─────────────────────────────────────┘     └─────────────────────────────────────┘
                                     │
                                     ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      MODERATOR (Future Staged Role)                    │
│  - Non-operational during current stage; zero active accounts          │
│  - Isolated to community queue triage, comment review, flag processing │
│  - ZERO channel management, ZERO WTP approvals, ZERO financial access  │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │
                                     ▼
┌────────────────────────────────────────────────────────────────────────┐
│                          USER (Standard Account)                       │
│  - Capabilities: Viewer, Creator, Channel Owner                        │
│  - ZERO administrative access; blocked by defensive HTTP 403 / 404     │
└────────────────────────────────────────────────────────────────────────┘
```

### Key Architectural Pillars

1. **Strict Server-Side Financial Isolation:** No confidential financial data (creator earnings, wallet balances, provider settlement terms, gross revenue attributions, or payment disbursement mechanisms) is ever queried, computed, or returned by endpoints accessible to ordinary administrators (`ADMIN`) or moderators (`MODERATOR`).
2. **Non-Obvious Obfuscated Entry Endpoints:** Administration consoles are decouple from predictable paths (such as `/admin`). Portals are mounted at cryptographically distinct, environment-configurable slugs (`/founder-hq-7729`, `/staff-operations-3841`, `/ops-review-5192`), preventing opportunistic scanner reconnaissance.
3. **Dual-Partner Shared Creator Support:** Rather than splintering the two trusted partner administrators into isolated, rigid departmental silos (which causes support bottlenecks and handoff delays), both `ADMIN` partners possess symmetric operational permissions to investigate creator channels, verify uploads, assess WTP applications, and resolve community disputes.
4. **Denial-by-Default Authorization:** Every API endpoint verifies authentication, active account status (rejecting suspended or inactive staff), explicit role requirements, and granular capability permissions prior to executing any business logic.

---

## 2. COMPLETE ROLE AND PERMISSION MATRIX

The platform implements capability-based security enforced through declarative permission constants:

| Permission Slug | Purpose & Description | SUPER_ADMIN | ADMIN | MODERATOR | USER |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `finance.view` | View platform-level gross revenues, metrics, and fee allocations | **YES** | NO | NO | NO |
| `finance.manage` | Configure payout rules, revenue split percentages, thresholds | **YES** | NO | NO | NO |
| `finance.settlements_manage` | Ingest provider reports, reconcile ad revenue, finalize ledger | **YES** | NO | NO | NO |
| `finance.creator_financial_view`| Inspect creator wallet ledger, transactions, payout records | **YES** | NO | NO | NO |
| `finance.payout_disburse` | Approve and dispatch mobile money (MTN/Airtel) payouts | **YES** | NO | NO | NO |
| `staff.manage` | Invite, configure, assign positions, and suspend staff accounts | **YES** | NO | NO | NO |
| `staff.view` | Inspect staff directory, roster, and assignments | **YES** | **YES** | NO | NO |
| `staff.workload_view` | Review comparative performance and workload balance (Pos 1 vs 2)| **YES** | NO | NO | NO |
| `security.manage` | Rotate platform security credentials, policies, session limits | **YES** | NO | NO | NO |
| `security.audit_view` | Audit full administrative and high-risk security access logs | **YES** | NO | NO | NO |
| `audit.view_operational` | Inspect non-sensitive operational activity logs and own history | **YES** | **YES** | NO | NO |
| `creators.view` | Inspect creator channels, subscriber metrics, video metadata | **YES** | **YES** | NO | NO |
| `creators.manage` | Update channel statuses, assist with channel branding/customization| **YES** | **YES** | NO | NO |
| `creators.wtp_review` | Review creator watch-time and subscriber WTP applications | **YES** | **YES** | NO | NO |
| `creator_support.escalate` | Formally escalate complex creator or payment inquiries to Founder | **YES** | **YES** | NO | NO |
| `tasks.view` | View operational support tickets, assigned tasks, and workflows | **YES** | **YES** | NO | NO |
| `tasks.manage` | Claim, update status, resolve, and take internal notes on tasks | **YES** | **YES** | NO | NO |
| `content.view` | Access moderation queue, inspect reported videos and comments | **YES** | **YES** | **YES** | NO |
| `content.moderate` | Apply strikes, age restrictions, or content takedowns | **YES** | **YES** | **YES** | NO |
| `comments.moderate` | Remove abusive comments, hide spam threads, shadow-ban spammers | **YES** | **YES** | **YES** | NO |
| `appeals.manage` | Review appeals submitted against content strikes or takedowns | **YES** | **YES** | NO | NO |
| `system.health_view` | Monitor microservice health, worker queues, transcode status | **YES** | **YES** | NO | NO |

---

## 3. SECURITY MODEL AND CORE INVARIANTS

### 3.1 Principle of Least Privilege
No staff member possesses permissions exceeding those strictly necessary to execute their operational responsibilities. Trusted partner administrators require creator channel triage, video processing inspection, and community moderation tools; they never require access to platform bank balances, provider agreements, or creator financial ledgers.

### 3.2 Separation of Duties
Operational support and financial governance are strictly partitioned. An administrator resolving an upload failure or reviewing a metadata strike cannot disburse funds, alter revenue attribution rates, or adjust wallet balances. High-risk actions require founder evaluation or escalation.

### 3.3 Defense in Depth
Security is not entrusted to a single defensive layer:
1. **Transport / Perimeter:** Configurable, non-obvious route paths (`FOUNDER_PORTAL_PATH`, `ADMIN_PORTAL_PATH`).
2. **Client-Side Routing:** Route guards (`RequireAuth`) verify session validity and redirect unauthorized roles.
3. **API Middleware:** Gateways (`requireSuperAdmin`, `requireAdmin`, `requireStaffPermission`) reject unauthorized tokens with HTTP 403 Forbidden.
4. **Service-Layer Sanitization:** Data access services explicitly omit sensitive columns and return specialized data transfer objects (e.g., `CreatorOperationalProfile` vs `CreatorFinancialSummary`).
5. **Database Ledger Protection:** Database tables storing monetary records (`WalletTransaction`, `RevenueReconciliation`, `AdProviderSettlement`) feature strict foreign key constraints and transactional isolation.

### 3.4 Zero Trust for Internal APIs
Internal microservices and endpoints assume zero ambient authority. Every incoming request must present a cryptographically verified JWT bearer token or session cookie. The token is evaluated on every call against the active database state to ensure the staff account has not been suspended or had its permissions revoked in the intervening seconds.

### 3.5 Complete Financial Isolation
Under no circumstances may financial data be leaked through:
- Shared administrative dashboard metrics.
- Universal creator search results.
- Operational channel lookup responses.
- Application error stack traces or server log aggregations.
- Client-side application state or bundled JavaScript bundles.

---

## 4. PORTAL DIRECTORY AND URL OBFUSCATION ARCHITECTURE

### 4.1 Configurable Non-Obvious Entry Paths
WatchTube enforces non-obvious, environment-configured administrative route paths. The defaults are defined in both backend (`apps/api/src/config/adminUrls.ts`) and frontend (`apps/web/src/config/adminRoutes.ts`) configurations:

```typescript
// Centralized Route Configuration Architecture
export const FOUNDER_PORTAL_PATH = process.env.VITE_FOUNDER_PORTAL_PATH || '/founder-hq-7729';
export const ADMIN_PORTAL_PATH = process.env.VITE_ADMIN_PORTAL_PATH || '/staff-operations-3841';
export const MODERATOR_PORTAL_PATH = process.env.VITE_MODERATOR_PORTAL_PATH || '/ops-review-5192';
export const GENERIC_ADMIN_PATH = '/admin'; // Redirects through defensive gate
```

### 4.2 Defensive Automatic Routing Gate
When a staff member navigates to `/admin` or directly accesses an entry gate, `AdminEntryGate.tsx` inspects the authenticated session:

```
                          Navigates to /admin
                                   │
                                   ▼
                       Session Valid & Authenticated?
                                   │
                      ┌────────────┴────────────┐
                      ▼ NO                      ▼ YES
                 Redirect to               Inspect User Role
                 /auth/login                    │
                                ┌───────────────┼───────────────┐
                                ▼               ▼               ▼
                           SUPER_ADMIN        ADMIN         MODERATOR
                                │               │               │
                                ▼               ▼               ▼
                           Redirect to     Redirect to     Redirect to
                          Founder Portal  Partner Portal  Moderator Portal
```

If an ordinary authenticated user (`role === 'USER'`) accesses the gate, the platform renders a neutral, uninformative HTTP 403 Access Denied interface that provides zero architectural hints regarding portal structures, parameter formats, or staff endpoints.

### 4.3 Defensive HTTP 403 / 404 Response Model
Direct HTTP requests made by scanners or unauthorized users to unconfigured or restricted staff API paths return standardized defensive responses:
- Unauthorized / Unauthenticated: `HTTP 401 Unauthorized` with generic message `"Authentication required."`
- Insufficient Role / Permission: `HTTP 403 Forbidden` with `"Access denied. Elevated founder privileges required."` or `"Access denied. Insufficient operational permission."`
- Non-existent Staff Sub-paths: `HTTP 404 Not Found` identical to standard public resource 404 responses.

### 4.4 Safe URL Rotation Runbook
In the event that an administrative entry path is disclosed or subjected to targeted reconnaissance:
1. Update environment variables in production configuration (`.env` or secret manager):
   ```bash
   FOUNDER_PORTAL_PATH=/founder-hq-9941
   ADMIN_PORTAL_PATH=/staff-operations-4412
   MODERATOR_PORTAL_PATH=/ops-review-8831
   ```
2. Re-deploy API and Web applications (`pnpm build`).
3. Inform the two trusted partner administrators through secure, out-of-band channels of the updated operations URL.
4. Old routes immediately resolve to standard 404 Not Found handlers.

---

## 5. SUPER_ADMIN FOUNDER PORTAL REFERENCE

### 5.1 Architectural Scope and Exclusive Authority
The Founder Portal (`/founder-hq-7729`) provides the executive interface for the Founder & CEO. It is the sole portal equipped with financial telemetry, settlement reconciliation engines, payout disbursement authorization, and staff account governance.

### 5.2 Walkthrough of All 13 Dedicated Sections

```
┌────────────────────────────────────────────────────────────────────────┐
│                        FOUNDER PORTAL SECTIONS                         │
├──────────────────────────────────┬─────────────────────────────────────┤
│ 1. Executive Overview            │ 8. Creator Financial Records (🔒)   │
│ 2. Platform Operations           │ 9. Payments and Withdrawals (🔒)    │
│ 3. Creator Support Oversight     │ 10. Security & Access Monitoring    │
│ 4. Staff & ADMIN Management      │ 11. System Health                   │
│ 5. Staff Workload & Performance  │ 12. Escalations and Approvals       │
│ 6. Financial Overview (🔒)       │ 13. Audit and Activity History      │
│ 7. Provider Settlements (🔒)     │                                     │
└──────────────────────────────────┴─────────────────────────────────────┘
 (🔒 indicates founder-exclusive financial isolation)
```

1. **Executive Overview:** High-level platform telemetry, active video counts, real-time viewer concurrency, aggregate channel counts, and pending system alerts.
2. **Platform Operations:** Ingestion queue velocity, transcoding farm throughput, R2 object storage capacity, and Cloudflare CDN status.
3. **Creator Support Oversight:** Macro-level visibility into open support tickets, pending WTP applications, average case resolution times, and partner escalation queues.
4. **Staff & ADMIN Management:** Complete administrative roster management: invite trusted partner administrators, assign designated positions (Position 1 vs Position 2), inspect active sessions, or execute instant access suspensions.
5. **Staff Workload & Performance:** Real-time side-by-side comparison of partner administrator activity (Position 1 vs Position 2), measuring tickets claimed, WTP reviews completed, moderation strikes applied, and open task queues.
6. **Financial Overview (Founder Only):** Multi-currency platform financial health: aggregate gross ad earnings, creator revenue allocations, platform retained share, and reserve balances in both USD and RWF.
7. **Provider Settlements (Founder Only):** Ad network settlement ingestion: review original settlement reports from Google AdSense/AdManager and external DSPs, verify original settlement currencies, track exchange rates, and finalize reconciliations.
8. **Creator Financial Records (Founder Only):** Deep-dive creator wallet inspector: view immutable double-entry ledger transactions (`WalletTransaction`), ledger balances, escrow holds, and historical payout records.
9. **Payments & Withdrawals (Founder Only):** Operational disbursement control: inspect pending payout requests, verify carrier validation (MTN MoMo and Airtel Money MSISDNs), review cryptographic HMAC signatures, and disburse batched payouts.
10. **Security & Access Monitoring:** Authentication telemetry, failed login spikes, suspicious IP rate-limiting events, password reset requests, and staff permission grant logs.
11. **System Health:** Deep infrastructure telemetry: PostgreSQL database connection pool saturation, Redis cache latency, worker queue depth, and external provider API response times.
12. **Escalations & Approvals:** Central clearinghouse for cases escalated by partner administrators requiring founder adjudication (e.g., complex creator copyright disputes, manual payment reviews, exceptional WTP appeals).
13. **Audit and Activity History:** Immutable timeline recording every administrative action across the platform, tagged by staff ID, IP address, timestamp, affected resource, and cryptographic action hash.

### 5.3 Operational Protocols for Founder Decisions
- **Financial Adjustments:** Any manual adjustment to a creator wallet must include a mandatory rationale and ticket reference, resulting in an immutable `ADJUSTMENT` record on the double-entry ledger.
- **Provider Settlement Finalization:** Ad revenue reports are cross-checked against actual bank deposits before ledger finalization. Estimated revenues are never treated as settled cash.
- **Partner Account Revocation:** If a partner administrator account is compromised or retired, the Founder initiates emergency suspension, which invalidates all active JWT tokens and sessions immediately.

### 5.4 High-Risk Action Confirmation Safeguards
Actions classified as high-risk (disbursing payouts, executing creator strikes, terminating channels, or modifying platform revenue split percentages) enforce explicit confirmation dialogs requiring the user to type the target resource identifier or confirm via modal prompt before execution.

---

## 6. ADMIN SHARED SUPPORT OPERATIONS REFERENCE

### 6.1 Unified Support Model (No Rigid Silos)
WatchTube deliberately avoids segregating partner administrators into narrow, rigid silos (e.g., one administrator restricted solely to video reviews while the other is restricted solely to user accounts). Both Position 1 and Position 2 partner administrators have full operational authorization to support creators end-to-end. This eliminates handoff friction, prevents creator support backlogs, and ensures operational continuity when one partner is unavailable.

### 6.2 Walkthrough of All 9 Operational Sections

```
┌────────────────────────────────────────────────────────────────────────┐
│                   PARTNER ADMINISTRATOR SECTIONS                       │
├──────────────────────────────────┬─────────────────────────────────────┤
│ 1. Operations Overview           │ 6. Content & Community Moderation   │
│ 2. Creator Channel Lookup        │ 7. Appeals Management               │
│ 3. WTP Application Reviews       │ 8. Assigned Tasks & Support Cases   │
│ 4. Support Case Collaboration    │ 9. Escalations to Founder           │
│ 5. Upload & Processing Triage    │                                     │
└──────────────────────────────────┴─────────────────────────────────────┘
```

1. **Operations Overview:** Tactical summary of operational tasks: unassigned creator tickets, pending WTP submissions, flagged content items, and active transcode warnings.
2. **Creator Channel Lookup (Operational Only):** Search creator channels by handle or ID to inspect subscriber counts, channel standing, strike status, upload history, and WTP eligibility. **Strictly displays ZERO financial or wallet data.**
3. **WTP Application Reviews:** Assess creator applications for the WatchTube Partner Program: verify eligibility metrics (1,000 subscribers, 4,000 valid public watch hours), inspect content originality, and record approval/rejection decisions with constructive feedback.
4. **Support Case Collaboration:** Interactive support desk where partner administrators claim tickets, respond to creator operational queries, share internal case notes, and resolve issues collaboratively.
5. **Upload & Processing Triage:** Inspect stuck or failed video uploads: view FFmpeg transcode logs, container validation errors, storage network retries, and trigger re-transcoding when appropriate.
6. **Content & Community Moderation:** Process reported videos and comments against Community Guidelines: apply age restrictions, enforce metadata corrections, or issue content strikes.
7. **Appeals Management:** Review formal appeals submitted by creators regarding community strikes, evaluating contextual defenses and lifting erroneous restrictions.
8. **Assigned Tasks & Support Cases:** Personal task manager displaying items currently claimed by or assigned to the administrator, tracking progress from triage to resolution.
9. **Escalations to Founder:** Formal escalation workflow to route complex operational dilemmas, legal threats, or creator payment questions to the Founder with structured background context.

### 6.3 Case Collaboration and Locking Protocol
To prevent conflicting actions when both administrators are active simultaneously:
- When an administrator opens a support ticket or WTP application, the UI displays an active inspection badge indicating their presence.
- Claiming a case assigns the administrator's ID and transitions status to `IN_PROGRESS`.
- Internal notes allow administrators to leave confidential handoff commentary visible only to staff.

### 6.4 Formal Escalation Protocol to Founder
When a matter exceeds partner administrator authority (specifically inquiries regarding unpaid creator balances, tax withholding, bank wire status, or severe legal notices):
1. Administrator navigates to **Escalations to Founder**.
2. Selects the case category (`PAYMENT_AND_FINANCE`, `LEGAL_COMPLIANCE`, `POLICY_EXCEPTION`, or `EXECUTIVE_REVIEW`).
3. Enters creator channel ID, summary, operational findings, and creator statements.
4. Submits escalation. Case is locked from partner modifications and routes directly to Section 12 of the Founder Portal.

---

## 7. OPERATIONAL ISOLATION AND CONFIDENTIALITY GUARANTEES

### 7.1 Foundational Rationale for Financial Invisibility
The strict exclusion of financial data from partner administrator views is a core fiduciary requirement:
- **Commercial Sensitivity:** Platform advertising revenue agreements, provider fee schedules, and gross margins are proprietary company assets.
- **Creator Privacy:** Creator earnings are strictly private personal financial data. Exposing earnings creates social friction, compensation disputes, and data protection compliance vulnerabilities.
- **Fraud & Collusion Prevention:** Isolating support administrators from payout disbursement mechanisms eliminates any vector for unauthorized balance manipulation, fraudulent fee credits, or coerced payout redirection.

### 7.2 Server-Side Data Sanitization Proof
Server-side isolation is strictly implemented in the API service layer. Compare the two channel lookup implementations in `apps/api/src/services/ceoDashboard.service.ts`:

```typescript
// ❌ FOUNDER ONLY: Full Financial Disclosure (requires requireSuperAdmin)
export async function getCreatorFinancialSummary(channelId: string) {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: {
      user: {
        include: {
          wallet: {
            include: {
              transactions: { orderBy: { createdAt: 'desc' }, take: 50 },
            },
          },
        },
      },
    },
  });
  // Returns raw balance, transaction amounts, and disbursement history
  return { balance: channel.user.wallet.balance, transactions: ... };
}

// ✅ PARTNER ADMIN: Operational Profile Only (accessible with creators.view)
export async function getCreatorOperationalProfile(channelId: string) {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: {
      id: true,
      name: true,
      handle: true,
      status: true,
      strikesCount: true,
      monetizationStatus: true,
      user: {
        select: {
          email: true,
          createdAt: true,
          // 🔒 NOTICE: wallet relation is COMPLETELY EXCLUDED
        },
      },
    },
  });
  // Returns non-financial operational standing only
  return {
    channel: { ...channel },
    standing: channel.strikesCount === 0 ? 'GOOD' : 'WARNING',
    monetizationEligible: channel.monetizationStatus === 'APPROVED',
    hasFinancialAccess: false,
    escalationNotice: 'Payment and wallet inquiries must be escalated to the Founder.',
  };
}
```

Even if an administrator modifies client-side JavaScript or inspects raw HTTP network traffic, the server response contains **no monetary or wallet fields**.

### 7.3 Creator Financial vs Operational Inquiries Protocol
- **Operational Inquiries (Handled by ADMIN):** "Why did my video fail to upload?", "How do I update my channel banner?", "What is the status of my WTP application?", "Why did I receive a community strike?"
- **Financial Inquiries (Escalated to SUPER_ADMIN):** "When will my ad revenue be paid?", "Why is my wallet balance lower than expected?", "Can you change my MoMo payout number?", "Can I get an invoice for my earnings?"

### 7.4 Staff Script for Creator Payment Inquiries
When a creator contacts support regarding earnings, wallet balances, or payouts, partner administrators must use the following standard response:

> *"Hello [Creator Name], thank you for reaching out. For your security and privacy, all financial, wallet, and payment matters on WatchTube are managed exclusively by our executive finance desk. I have formally forwarded your inquiry along with your channel details directly to the Founder & CEO for personal review. You will receive an official update directly on this ticket as soon as the financial review is complete. In the meantime, please let me know if you need assistance with any channel operations, uploads, or technical features!"*

---

## 8. TWO-PARTNER ADMINISTRATOR WORKLOAD AND ACCOUNTABILITY MODEL

### 8.1 Position 1 and Position 2 Operational Scope
The platform records partner administrator positions using the `AdminPosition` enumeration:
- **Position 1 (Trusted Partner Administrator):** Senior Operations & Creator Experience Partner.
- **Position 2 (Trusted Partner Administrator):** Senior Operations & Quality Assurance Partner.

Both positions share identical system permissions. The position designation enables transparent tracking of operational throughput, accountability, and workload balancing.

### 8.2 Workload Metrics and Fair Distribution
The Founder Portal tracks workload parity between the two partner positions across key operational indicators:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   STAFF WORKLOAD PARITY DASHBOARD                      │
├───────────────────────────────┬───────────────────┬────────────────────┤
│ Metric                        │ Position 1 Partner│ Position 2 Partner │
├───────────────────────────────┼───────────────────┼────────────────────┤
│ Active Claimed Tickets        │ 12 tickets        │ 14 tickets         │
│ Tickets Resolved (Last 30d)   │ 142 tickets       │ 138 tickets        │
│ WTP Applications Assessed     │ 38 reviews        │ 41 reviews         │
│ Content Moderation Strikes    │ 9 strikes         │ 11 strikes         │
│ Average Resolution Time       │ 2.4 hours         │ 2.6 hours          │
│ Escalations to Founder        │ 6 cases           │ 5 cases            │
└───────────────────────────────┴───────────────────┴────────────────────┘
```

This visibility allows the Founder to identify unbalanced workload distribution, assign surge support, and reward exceptional operational diligence.

### 8.3 Collision Avoidance and Status Synchronization
To prevent dual administrators from duplicating effort on the same creator ticket or moderation report:
1. **Real-Time Ticket Locking:** Once an administrator clicks "Claim Case", the case assignment is committed to the database and reflected across both dashboards.
2. **Read-Only Peer View:** If Administrator A views a ticket claimed by Administrator B, the ticket displays in read-only mode with a notice: *"Claimed by Position [X] Administrator. Internal notes may be added."*
3. **Explicit Reassignment:** If a case needs to be handed over, the assigned administrator can explicitly reassign it with an accompanying handover note.

---

## 9. MODERATOR STAGING ARCHITECTURE

### 9.1 Current Non-Operational State
In accordance with company strategy, **zero active moderator accounts are deployed during the current operational phase**. Creator support and community moderation are handled entirely by the Founder and the two trusted partner administrators.

### 9.2 Strict Staged Permission Boundary
The `MODERATOR` role is pre-architected in the database schema and security middleware to ensure seamless platform scaling when video submission volumes dictate a dedicated moderation team:
- **Permitted Capabilities:** `content.view`, `content.moderate`, `comments.moderate`.
- **Strictly Prohibited Capabilities:** `creators.view`, `creators.manage`, `creators.wtp_review`, `finance.*`, `staff.*`, `security.*`.

### 9.3 Scale Triggers for Activating Operational Moderators
The Founder will activate the moderator tier only when the platform reaches one or more of the following operational thresholds:
1. Daily public video upload volume exceeds 500 videos/day.
2. Community flag queue backlog exceeds 100 unresolved flags for 48 consecutive hours.
3. Partner administrators spend >50% of their operational hours on comment and video review rather than proactive creator support and onboarding.

### 9.4 Future Moderator Onboarding Checklist
When scale triggers are met and moderators are hired:
- [ ] Create moderator account with explicit `role: MODERATOR`.
- [ ] Provide access URL: `MODERATOR_PORTAL_PATH` (`/ops-review-5192`).
- [ ] Verify moderator cannot access `/staff-operations-3841` or `/founder-hq-7729` (returns 403).
- [ ] Complete Community Guidelines training and flag review calibration.
- [ ] Monitor first 50 moderation decisions via Founder Audit Log.

---

## 10. AUDITING AND TAMPER RESISTANCE ARCHITECTURE

### 10.1 Immutable Audit Log Invariants
All administrative actions result in an append-only, immutable record in the `AuditLog` table. Audit records cannot be modified or deleted via any API endpoint. Every record captures:
- `id`: Globally unique UUIDv4.
- `userId`: Identifier of the acting staff member.
- `userRole`: Role of the staff member at action time.
- `action`: Standardized action constant (e.g., `CHANNEL_STATUS_UPDATE`, `WTP_APPLICATION_APPROVED`, `ESCALATION_SUBMITTED`).
- `resourceType`: Target entity type (`Channel`, `Video`, `User`, `WtpApplication`).
- `resourceId`: Target entity unique identifier.
- `ipAddress`: Originating client IP address.
- `userAgent`: Client device user agent string.
- `metadata`: JSON payload recording state changes (before/after snapshot).
- `createdAt`: ISO 8601 UTC timestamp generated by database clock.

### 10.2 Security Event Classifications
Security logs categorize events into severity tiers:
- **INFO:** Standard logins, password changes, support case resolution, WTP status updates.
- **WARNING:** Failed staff login attempts, rapid successive channel lookups, password reset requests.
- **CRITICAL:** High-risk founder approvals, staff account suspensions, unauthorized endpoint probing (HTTP 403 spikes), payout batch authorizations.

### 10.3 Automated Anomaly Detection Heuristics
The platform monitors audit streams for operational anomalies:
1. **Geographic Inconsistency:** Staff login originating from an unexpected country or ASN within 2 hours of a local session.
2. **Channel Lookup Harvesting:** An administrator inspecting >30 creator profiles in <5 minutes triggers an administrative alert.
3. **Off-Hours Elevation:** Administrative actions executed during non-standard hours require heightened logging and founder review.

---

## 11. VERIFICATION MATRIX AND TEST RESULTS

### 11.1 Automated Test Suite Inventory
The staff administration and portal security architecture is validated by end-to-end integration and unit test suites:
- **Backend Test Suite:** `apps/api/tests/staff-security-and-portals.test.ts` (14 comprehensive test cases).
- **Frontend Test Suite:** `apps/web/tests/staffPortals.test.mjs` (5 unit/component test cases).
- **Monorepo Baseline:** 351/351 tests passing across 29 test suites in `@watchtube/api`.

### 11.2 Critical Security and Access Control Assertions

| Test Identifier | Verified Condition | Expected Result | Status |
| :--- | :--- | :--- | :---: |
| `SEC-TST-001` | Non-obvious entry URLs configured correctly | Slugs match environment configuration | **PASSED** |
| `SEC-TST-002` | Unauthenticated access to staff routes | HTTP 401 Unauthorized returned | **PASSED** |
| `SEC-TST-003` | Ordinary USER accessing founder portal | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-004` | Ordinary USER accessing partner admin portal | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-005` | Partner ADMIN attempting founder financial lookup | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-006` | Partner ADMIN viewing creator operational profile | HTTP 200 with wallet balance EXCLUDED | **PASSED** |
| `SEC-TST-007` | Founder SUPER_ADMIN viewing financial summary | HTTP 200 with complete ledger details | **PASSED** |
| `SEC-TST-008` | Partner ADMIN accessing provider settlements | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-009` | Partner ADMIN accessing payout summaries | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-010` | Partner ADMIN accessing security monitoring | HTTP 403 Forbidden returned | **PASSED** |
| `SEC-TST-011` | Founder SUPER_ADMIN accessing staff workload | HTTP 200 with Pos 1 & Pos 2 telemetry | **PASSED** |
| `SEC-TST-012` | Partner ADMIN accessing own operational activity | HTTP 200 with self-activity records | **PASSED** |
| `SEC-TST-013` | Dual-admin shared support collaboration | Both Pos 1 & 2 access channel operational data | **PASSED** |
| `SEC-TST-014` | Suspended staff account token invocation | HTTP 403 Forbidden returned | **PASSED** |

### 11.3 Negative Security and Penetration Test Cases
- **Parameter Tampering:** Attempting to append `?includeWallet=true` or `?fields=balance` to `/creator-support/channels/:channelId/operational-profile` has zero effect; the Prisma query strictly selects allowed operational fields.
- **Role Elevation Probe:** Submitting an `ADMIN` session token with manually altered claim headers to `GET /monetization/provider-settlements` is rejected by cryptographic signature verification and `requireSuperAdmin` checks.
- **Session Replay After Suspension:** Modifying `user.status` to `'SUSPENDED'` in the database causes immediate rejection on the subsequent API call, even if the issued JWT has not expired.

---

## 12. ADMINISTRATOR ONBOARDING AND OPERATIONS RUNBOOK

### 12.1 Partner Administrator Onboarding Step-by-Step
1. **Founder Preparation:** Log in to Founder Portal (`/founder-hq-7729`) and navigate to **Section 4: Staff and ADMIN Management**.
2. **Issue Invitation:** Click "Invite Administrator", enter partner email, select role `ADMIN`, designate `Position 1` or `Position 2`, and submit.
3. **Cryptographic Token Generation:** System generates a secure 256-bit invitation token with a 72-hour expiration window and dispatches an invitation link to the partner's verified email.
4. **Partner Account Setup:**
   - Partner clicks invitation link (`/auth/accept-invitation?token=...`).
   - Partner configures their legal name and a high-entropy password (minimum 12 characters with upper, lower, digit, and symbol).
5. **Operational Verification:**
   - Partner navigates to `/staff-operations-3841`.
   - Partner verifies their assigned position is reflected in the top navigation bar.
   - Partner executes test creator operational lookup to confirm proper permission binding.

### 12.2 Emergency Access Suspension Runbook
If a partner administrator's device is lost, stolen, or compromised:
1. Founder immediately opens Founder Portal -> **Staff Management**.
2. Locates the compromised administrator account and clicks **"Suspend Access"**.
3. System atomically updates user status to `SUSPENDED` and increments `sessionVersion` in the database.
4. All active sessions, refresh tokens, and cookies are immediately invalidated. Any subsequent API request returns `HTTP 403 Forbidden ("Account has been suspended")`.
5. Founder audits recent activity logs in **Section 13: Audit History** to assess any unauthorized actions.

### 12.3 Credential Revocation and Session Invalidation
To restore a suspended administrator following security validation:
1. Founder selects account in Staff Management and clicks **"Restore Access"**.
2. Founder triggers **"Force Password Reset"**, which dispatches a one-time credential reset link.
3. Administrator completes password reset and establishes a clean session.

---

## 13. FUTURE EVOLUTION AND TECHNICAL ROADMAP

### 13.1 Hardware Security Keys (WebAuthn / FIDO2)
Future hardening iterations will mandate hardware security key authentication (YubiKey / Google Titan) for all `SUPER_ADMIN` and `ADMIN` logins. This eliminates credential phishing and session hijacking vulnerabilities.

### 13.2 Network-Level IP Allowlisting & VPN Tunneling
For heightened enterprise posture, administrative portal entry paths will be protected at the Cloudflare / Nginx reverse proxy level, restricting portal access to designated corporate VPN IP ranges or static office IPs.

### 13.3 Step-Up Re-Authentication for High-Risk Actions
Executing high-impact administrative actions (such as disbursing payout batches or terminating high-subscriber channels) will require step-up re-authentication, prompting the administrator for a fresh biometric or hardware key touch within 60 seconds of action execution.

### 13.4 Dual-Authorization (Four-Eyes Principle) Architecture
Future platform updates will implement dual-authorization for irreversible financial or policy adjustments: an adjustment proposed by a partner administrator requires explicit digital counter-signature approval from the Founder before the database transaction commits.

---

**END OF ARCHITECTURAL SPECIFICATION AND OPERATIONS GUIDE**  
*Document preserved in repository root as definitive technical standard.*
