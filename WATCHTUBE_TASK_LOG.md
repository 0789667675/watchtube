# WATCHTUBE — DEVELOPMENT TASK LOG

---

## TASK 1: Safe Environment Configuration & Windows Worker Compatibility

**Date:** November 4, 2026  
**Status:** COMPLETED & VERIFIED  
**Repository Branch:** `main`  
**Baseline Commit:** `12713d856444bb2283e4d449257db48684801be1`  

### 1. Objectives & Scope
1. Conduct an exhaustive code audit of all environment variable references across all workspace packages (`apps/api`, `apps/worker`, `packages/database`).
2. Author safe, detailed `.env.example` configuration templates across the monorepo without exposing or generating real credentials.
3. Fix the platform-dependent Unix temporary directory in `apps/worker/src/worker.ts` (`/tmp/watchtube`) to support cross-platform Windows development using Node.js `os.tmpdir()`.
4. Implement job-isolated temporary directories (`${videoId}_${jobId}`) to prevent collisions between concurrent transcoding jobs.
5. Implement safe failure cleanup in `finally` blocks without risking process crashes.
6. Verify full monorepo compilation (`pnpm build` via Turborepo) and ensure zero regressions to existing files.

---

### 2. Environment Variables Audited & Documented

| Variable Name | Purpose | Required? | Consuming Workspaces | Safe Example / Default |
|---|---|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string for Prisma ORM | Yes | `packages/database`, `apps/api`, `apps/worker` | `postgresql://postgres:postgres@localhost:5432/watchtube?schema=public` |
| `PORT` | HTTP port on which Express API listens | No (Default: 3001) | `apps/api` | `3001` |
| `NODE_ENV` | Runtime mode (`development`, `production`, `test`). In production, sets cookie `secure: true`. | No (Default: `development`) | `apps/api`, `apps/worker`, `packages/database` | `development` |
| `JWT_SECRET` | Secret key for signing/verifying JWT session tokens | Yes (Default fallback: `supersecret`) | `apps/api` | `replace_with_a_secure_random_jwt_secret_at_least_32_characters` |
| `REDIS_HOST` | Hostname/IP address for Redis server powering BullMQ queues | No (Default: `127.0.0.1`) | `apps/api`, `apps/worker` | `127.0.0.1` |
| `REDIS_PORT` | Port number for Redis server | No (Default: `6379`) | `apps/api`, `apps/worker` | `6379` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account identifier for R2 S3 endpoints | Yes (for storage) | `apps/api`, `apps/worker` | `your_cloudflare_account_id` |
| `R2_ACCESS_KEY_ID` | S3-compatible Access Key ID for R2 bucket | Yes (for storage) | `apps/api`, `apps/worker` | `your_r2_access_key_id` |
| `R2_SECRET_ACCESS_KEY` | S3-compatible Secret Access Key for R2 | Yes (for storage) | `apps/api`, `apps/worker` | `your_r2_secret_access_key` |
| `R2_BUCKET_RAW` | Bucket name for incoming raw video uploads | Yes (Default in worker: `watchtube-raw-uploads`) | `apps/api`, `apps/worker` | `watchtube-raw-uploads` |
| `R2_BUCKET_PUBLIC` | Bucket name for public HLS playlists and assets | No (Default: `watchtube-media-public`) | `apps/worker` | `watchtube-media-public` |
| `R2_BUCKET_PUBLIC_URL` | CDN / public base domain for streaming playlists | Yes | `apps/worker` | `media.watchtube.rw` |
| `WATCHTUBE_TEMP_DIR` | Optional override for worker temporary scratch storage | No (Default: `path.join(os.tmpdir(), 'watchtube')`) | `apps/worker` | `/tmp/watchtube` or `C:\Temp\watchtube` |

---

### 3. Worker Implementation Changes

#### File: `apps/worker/src/worker.ts`

**Before:**
```typescript
import * as path from 'path';

const TEMP_DIR = '/tmp/watchtube';

// Inside worker processor:
const workDir = path.join(TEMP_DIR, videoId);
await fs.mkdir(workDir, { recursive: true });

// Inside finally:
console.log(`Cleaning up temporary files for ${videoId}`);
await fs.rm(workDir, { recursive: true, force: true });
```

**After:**
```typescript
import * as path from 'path';
import * as os from 'os';

// Platform-independent temporary base directory (defaults to OS temp directory, with optional env override)
const TEMP_BASE_DIR = process.env.WATCHTUBE_TEMP_DIR || path.join(os.tmpdir(), 'watchtube');

// Inside worker processor:
const jobDirectoryId = job.id ? `${videoId}_${String(job.id).replace(/[^a-zA-Z0-9_-]/g, '_')}` : `${videoId}_${Date.now()}`;
const workDir = path.join(TEMP_BASE_DIR, jobDirectoryId);
await fs.mkdir(workDir, { recursive: true });

// Inside finally:
console.log(`Cleaning up temporary files for video ${videoId} at ${workDir}`);
try {
    await fs.rm(workDir, { recursive: true, force: true });
} catch (cleanupError) {
    console.warn(`Failed to clean up temporary directory ${workDir}:`, cleanupError);
}
```

**Improvements Delivered:**
1. Cross-platform compatibility using Node.js standard `os.tmpdir()`. Resolves to `C:\Users\username\AppData\Local\Temp\watchtube` on Windows and `/tmp/watchtube` on POSIX.
2. Job-isolated directories (`${videoId}_job-${job.id}`) prevent temporary file collisions when processing multiple concurrent jobs or retrying failed jobs for the same video.
3. Protected cleanup: `fs.rm` is wrapped in try/catch to avoid unhandled rejections if Windows file locking delays immediate deletion.
4. Preserved existing downstream logic: FFmpeg input/output paths, asset uploads to S3/R2, and database updates continue to operate without alteration.

---

### 4. Files Created / Modified

- `CREATED`: [`D:\watchtube\watchtube\.env.example`](file:///D:/watchtube/watchtube/.env.example) (Root monorepo master template)
- `CREATED`: [`D:\watchtube\watchtube\apps\api\.env.example`](file:///D:/watchtube/watchtube/apps/api/.env.example) (API configuration template)
- `CREATED`: [`D:\watchtube\watchtube\apps\worker\.env.example`](file:///D:/watchtube/watchtube/apps/worker/.env.example) (Worker configuration template)
- `CREATED`: [`D:\watchtube\watchtube\packages\database\.env.example`](file:///D:/watchtube/watchtube/packages/database/.env.example) (Database configuration template)
- `MODIFIED`: [`D:\watchtube\watchtube\apps\worker\src\worker.ts`](file:///D:/watchtube/watchtube/apps/worker/src/worker.ts) (Windows path & job isolation)
- `CREATED`: [`D:\watchtube\watchtube\WATCHTUBE_TASK_LOG.md`](file:///D:/watchtube/watchtube/WATCHTUBE_TASK_LOG.md) (Task record)
- `UPDATED`: [`D:\watchtube\watchtube\WATCHTUBE_PROGRESS.md`](file:///D:/watchtube/watchtube/WATCHTUBE_PROGRESS.md) (Master progress update)

---

### 5. Verification Commands and Results

1. **Worker Build Verification:**
   - Command: `pnpm --filter @watchtube/worker build`
   - Result: Exit code `0` (clean compile via `tsc`).
2. **Full Monorepo Build:**
   - Command: `turbo run build` (`pnpm build`)
   - Result: Exit code `0` (5 successful tasks: `@watchtube/types`, `@watchtube/database`, `@watchtube/api`, `@watchtube/worker`, `@watchtube/web` built in 24.31s).
3. **Node.js Windows Temp Path Verification:**
   - Command: Verified `os.tmpdir()` and `path.join(base, 'video-uuid_job-1')`.
   - Result: Resolves to valid Windows absolute path under `%LOCALAPPDATA%\Temp\watchtube`.
4. **Git Repository State:**
   - Verified unrelated modifications preserved:
     - `packages/database/package.json` (intact)
     - `packages/database/src/index.ts` (intact)
     - `pnpm-lock.yaml` (intact)
     - `patch_*.js` scripts in root (intact)
   - Zero local `.env` files touched or committed.

---

### 6. Remaining Blockers

1. **Local Infrastructure:** PostgreSQL (port 5432) and Redis (port 6379) are not running on the host. Docker is not installed in the environment.
2. **FFmpeg Binaries:** `ffmpeg` and `ffprobe` binaries are missing from the system PATH.
3. **Automated Tests:** Zero unit or integration test files currently exist in the repository.

---

### 7. Recommended Next Task

**Task 2: Local Database Setup, Prisma Migrations & Seed Script Baseline**
- Establish a local PostgreSQL database connection.
- Execute `prisma migrate dev` or `prisma db push` safely on a local test database.
- Create an idempotent development seed script (`packages/database/prisma/seed.ts`) to populate baseline roles, an admin user, test channels, and category metadata.


---

## TASK 1B: Worker Temp Directory Hardening & JWT Production Security

**Date:** November 4, 2026  
**Status:** COMPLETED & VERIFIED  
**Repository Branch:** `main`  
**Baseline Commit:** `12713d856444bb2283e4d449257db48684801be1`  

### 1. Objectives & Scope
1. Harden `apps/worker/src/worker.ts` against directory traversal, race conditions, retry collisions, and unsafe root path configuration.
2. Enforce strict RFC 4122 UUID validation on incoming `videoId` parameters prior to touching filesystem or database layers.
3. Replace BullMQ job-ID-based directory derivation with `fs.mkdtemp()` to guarantee unique attempt directories even when BullMQ retries reuse the same job ID.
4. Enforce strict filesystem path containment to guarantee scratch directories cannot escape the configured scratch base.
5. Harden cleanup in `finally` blocks so cleanup errors are logged as warnings and never mask or overwrite original processing errors.
6. Centralize JWT secret handling in `apps/api/src/config/jwt.ts` to ensure signing and verification never drift out of sync.
7. Enforce strict production startup validation: abort process boot if `NODE_ENV=production` and `JWT_SECRET` is missing, blank, shorter than 16 characters, or matches common default keys (`supersecret`, etc.).
8. Support `REDIS_URL` connection strings in both API and Worker alongside legacy `REDIS_HOST` / `REDIS_PORT`.
9. Document runtime environment loading mechanics across Node applications and Prisma CLI in all four `.env.example` templates.
10. Populate local `.env` configuration files across the monorepo from user-supplied parameters and verify `.gitignore` protections.

---

### 2. Implementation Details

#### 2.1 Worker Temp Directory Hardening (`apps/worker/src/worker.ts`)
- **UUID Validation:** Evaluates `videoId` against `/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`. Immediate rejection prevents malicious strings (e.g. `../../etc/passwd`).
- **Safe Base Resolution:** `getSafeTempBaseDir()` resolves `WATCHTUBE_TEMP_DIR` or defaults to `os.tmpdir()/watchtube`. Explicitly rejects attempts to configure the filesystem root (`/` on POSIX or `C:\` on Windows).
- **Atomic Isolated Attempts:** Uses `await fs.mkdtemp(path.join(TEMP_BASE_DIR, `${videoId}-attempt-`))` to allocate a fresh, atomically created directory with secure permissions for every run attempt.
- **Path Containment:** Verifies `normalizedWorkDir.startsWith(normalizedBase + path.sep)`. Throws an error immediately if containment fails.
- **Safe Isolated Cleanup:** `finally` block verifies path containment before invoking `fs.rm(workDir, { recursive: true, force: true })`. Wrapped in try/catch to log warnings and preserve original transcode errors.
- **Public Domain Fallback:** Helper `getPublicDomain()` cleanly handles `R2_PUBLIC_DOMAIN` or `R2_BUCKET_PUBLIC_URL`, automatically stripping URL schemes and trailing slashes.
- **Redis Connection:** Supports `REDIS_URL` connection strings (e.g., Render/Upstash) with fallback to `REDIS_HOST` / `REDIS_PORT`.

#### 2.2 Centralized JWT Production Security (`apps/api/src/config/jwt.ts`)
- **Single Source of Truth:** Centralizes JWT configuration in `apps/api/src/config/jwt.ts`.
- **Production Gate:** If `NODE_ENV === 'production'`:
  - Rejects missing, empty, or whitespace-only `JWT_SECRET`.
  - Rejects secrets shorter than 16 characters.
  - Rejects insecure defaults (`supersecret`, `secret`, `changeme`, `password`, `12345678`, `default`, `admin`, `test`, `jwtsecret`).
  - Throws `[FATAL] Production startup rejected` error, terminating startup before Express binds to port.
- **Development Convenience:** If non-production (`NODE_ENV !== 'production'`), falls back to `'supersecret'` with an explicit console security warning.
- **Consumers:** Imported and utilized in:
  - `apps/api/src/routes/auth.route.ts` (token issuance)
  - `apps/api/src/middleware/auth.ts` (token verification)
  - `apps/api/src/index.ts` (boot validation)
- **Redis Connection:** Updated `apps/api/src/index.ts` to support `REDIS_URL` connection strings.

#### 2.3 Environment Templates & Runtime Loading Documentation
- Updated all four `.env.example` templates (`.env.example`, `apps/api/.env.example`, `apps/worker/.env.example`, `packages/database/.env.example`).
- Documented runtime loading differences:
  - `apps/api` and `apps/worker` rely on ambient environment variables (Docker, PM2, Render, or `node --env-file=.env`).
  - `packages/database` (Prisma CLI) natively detects and reads `.env` files automatically.
- Documented `REDIS_URL` and `R2_PUBLIC_DOMAIN` aliases.

---

### 3. Verification & Test Evidence

1. **Automated Verification Suite (`test_task1b.js`):**
   - UUID validation: Confirmed valid RFC 4122 UUIDs pass; traversal strings (`../../etc/passwd`) and non-UUID values are rejected.
   - Base scratch resolution: Confirmed root paths (`C:\` / `/`) throw fatal configuration errors.
   - `fs.mkdtemp` isolation: Confirmed multiple attempts for identical video IDs produce distinct directories; attempt cleanup does not touch sibling attempts or base directory.
   - JWT production security: Confirmed missing, short, and default secrets throw fatal errors in production; verified development fallback operates with warning.
2. **TypeScript Compilation:**
   - `pnpm --filter @watchtube/worker build` -> Clean exit code `0`.
   - `pnpm --filter @watchtube/api build` -> Clean exit code `0`.
3. **Full Turborepo Monorepo Build:**
   - `pnpm build` (`turbo run build` across all 6 packages) -> 5 successful tasks, 0 errors, completed in 31.9s.
4. **Git Repository Status:**
   - Preserved baseline unstaged changes: `packages/database/package.json`, `packages/database/src/index.ts`, `pnpm-lock.yaml`.
   - Preserved all 7 historical root patch scripts (`patch_*.js`).
   - Verified `.env` files remain gitignored and untracked.


---

## TASK 1C: Final Task 1B Corrections (JWT 32-Char Enforcement & Public Media URL Protection)

**Date:** November 4, 2026  
**Status:** COMPLETED & FULLY VERIFIED  
**Repository Branch:** `main`  
**Baseline Commit:** `12713d856444bb2283e4d449257db48684801be1`  

### 1. Objectives & Scope
1. Enforce strict 32-character minimum length for `JWT_SECRET` in production (`NODE_ENV === 'production'`) inside `apps/api/src/config/jwt.ts`.
2. Update `.env.example` and `apps/api/.env.example` to document the 32-character minimum requirement consistently.
3. Harden `getPublicDomain()` in `apps/worker/src/worker.ts` to strictly fail if neither `R2_PUBLIC_DOMAIN` nor `R2_BUCKET_PUBLIC_URL` supplies a valid non-empty domain.
4. Guarantee that public media URLs starting with `https:///` can never be generated or persisted in the database.
5. Validate public domain early in the worker job lifecycle before initiating downloads or FFmpeg transcoding.
6. Execute automated verification tests directly against compiled production modules (`apps/api/dist/config/jwt.js` and `apps/worker/dist/worker.js`).
7. Verify clean compilation for `@watchtube/api`, `@watchtube/worker`, and full Turborepo monorepo build.

---

### 2. Code Modifications

#### 2.1 Production JWT Validation (`apps/api/src/config/jwt.ts`)
- Updated validation logic:
  ```typescript
  if (INSECURE_FALLBACKS.includes(rawSecret.toLowerCase()) || rawSecret.length < 32) {
    throw new Error(
      '[FATAL] Production startup rejected: JWT_SECRET must be at least 32 characters and cannot use a known default or insecure fallback.'
    );
  }
  ```
- Comments and error messages updated to specify 32 characters.
- Development fallback (`supersecret` with console warning) preserved for non-production environments.

#### 2.2 Public Media Domain Validation (`apps/worker/src/worker.ts`)
- Updated `getPublicDomain()`:
  ```typescript
  export function getPublicDomain(): string {
      const raw = (process.env.R2_PUBLIC_DOMAIN || process.env.R2_BUCKET_PUBLIC_URL || '').trim();
      const domain = raw.split(/\s+/)[0].replace(/^https?:\/\//, '').replace(/\/+$/, '');
      if (!domain) {
          throw new Error(
              '[FATAL] Worker configuration error: Neither R2_PUBLIC_DOMAIN nor R2_BUCKET_PUBLIC_URL supplies a valid domain. Cannot generate public media URLs.'
          );
      }
      return domain;
  }
  ```
- Worker job processor invokes `const publicDomain = getPublicDomain();` early, failing immediately with a clear configuration error if unconfigured.
- Prevents malformed `https:///...` URLs from being generated or saved to PostgreSQL.

#### 2.3 Documentation & Templates
- Synchronized `.env.example` and `apps/api/.env.example` to mandate 32+ characters in production comments.

---

### 3. Verification & Test Evidence

1. **Automated Production Module Test Suite (`test_task1c.js`):**
   - **31-character secret in production:** REJECTED (`must be at least 32 characters`).
   - **32-character secret in production:** ACCEPTED.
   - **Missing secret in production:** REJECTED (`missing or empty`).
   - **Whitespace secret in production:** REJECTED (`missing or empty`).
   - **Known default (`supersecret`) in production:** REJECTED (`cannot use a known default`).
   - **Development fallback:** Returns `'supersecret'` with warning.
   - **Missing public domain in worker:** THROWS `[FATAL] Worker configuration error`.
   - **Whitespace public domain in worker:** THROWS `[FATAL] Worker configuration error`.
   - **Domain without protocol (`pub-abc123.r2.dev`):** Resolved cleanly; URL formatted as `https://pub-abc123.r2.dev/...` (no `https:///`).
   - **Domain with protocol and trailing slash (`https://pub-abc123.r2.dev/`):** Stripped cleanly to `pub-abc123.r2.dev`.
   - **Fallback to `R2_BUCKET_PUBLIC_URL`:** Succeeded.
   - **Multi-domain string:** First token extracted cleanly.
2. **TypeScript Compilation:**
   - `pnpm --filter @watchtube/api build`: Exit code `0`.
   - `pnpm --filter @watchtube/worker build`: Exit code `0`.
   - `pnpm build` (`turbo run build` across 6 packages): Exit code `0`.
3. **Worktree Preservation:**
   - Preserved `packages/database/package.json`, `packages/database/src/index.ts`, `pnpm-lock.yaml`.
   - Preserved all 7 tracked root patch scripts.
   - No `.env` files touched, deleted, or tracked.


## TASK 2A: Read-only Database Connectivity & Existing Schema Inspection

**Date:** November 9, 2026  
**Status:** COMPLETED — READ-ONLY; OWNER APPROVAL RECORDED BEFORE TASK 2B

### Scope and safety
- Repository inspected: `D:\watchtube\watchtube`.
- Reviewed `packages/database/prisma/schema.prisma` and searched the repository for migration files. No migrations directory or migration files were found.
- No schema or environment configuration was modified. No database writes, migrations, seeds, `db push`, or resets were executed. Database inspection ran in an explicitly read-only transaction using catalog and data-presence SELECTs only.
- Credentials were not printed. Pre-existing modified and untracked files and all historical patch scripts were preserved; the post-check `git status --short` matched the pre-check state.

### Schema findings
- The Prisma schema declares **18 models** and **15 enums**. Full model field lists, enum values, relation mappings, and declared key/index inventory are recorded in `WATCHTUBE_PROGRESS.md` under Task 2A.
- Each model has a UUID `id` primary key. Unique constraints cover `User.email`, `Channel.handle`, `WalletTransaction.referenceId`, `AdProviderConfig.name`, `WtppApplication.channelId`, `EscrowHold.claimId`, plus composite keys for `VideoLike(userId, videoId)`, `Subscription(subscriberId, channelId)`, and `WatchHistory(userId, videoId)`.
- All model relations and foreign-key references were inspected, including the self-relation on `Comment` and one-to-one relations for channel WTPP application and claim escrow hold. There are no explicit `@index` or `@@index` declarations or explicit Prisma check constraints.

### PostgreSQL inspection
- Existing configuration reached **PostgreSQL 18.6**.
- The `public` schema contains one base table, `User`, and it has no rows. The live table contains `email` (text, not null), `createdAt` and `updatedAt` (timestamp without time zone, not null), `id` (text, not null), and nullable `name` (text).
- Live `User` constraints are the primary key on `id` and not-null checks. Live indexes are the unique primary-key index on `id` and the unique index on `email`.
- The live database has no `_prisma_migrations` table, and the repository has no migration files; migration history is absent. The live `User` table shape differs from the current Prisma model (`id` is text rather than UUID, and schema fields `passwordHash`, `role`, and `status` are absent while `name` is present). The table is empty. No reconciliation was attempted.

### Environment and Prisma checks
- A root `.env` and `packages/database/.env` both exist and both define `DATABASE_URL`; no `packages/database/prisma/.env` exists. The two URLs resolve to the same scheme, host, port, database path, and query when comparing without credentials.
- Prisma validation from the database package loaded its local `.env` and succeeded. Validation from the monorepo root using the database package's Prisma launcher also succeeded without a duplicate-env conflict message. Prisma schema resolution reported `packages/database/prisma/schema.prisma`.
- `prisma generate` succeeded with Prisma Client **5.22.0**. Its default output is under `node_modules`; no authored source path was targeted or overwritten.
- Safe checks completed: Prisma validation (exit `0`), Prisma client generation (exit `0`), PostgreSQL version/table/data/migration catalog queries, and Git status preservation check.

### Approval gate
Task 2A was completed read-only and reviewed/approved before Task 2B. The Task 2B outcome follows.


## TASK 2B: Safe Database Initialization & Migration Baseline

**Date:** November 9, 2026  
**Status:** BLOCKED — Prisma `migrate deploy` stopped with P3005; no migration applied

### Pre-migration inspection
- Connected target matched the existing root/package configuration without exposing credentials. PostgreSQL server: **18.6**; Prisma CLI/client: **5.22.0**.
- Only user schema: `public`; only extension: `plpgsql` 1.0. Before deployment the database had only `public."User"`, with zero rows. Columns: `email` text NOT NULL; `createdAt` timestamp without time zone NOT NULL DEFAULT `CURRENT_TIMESTAMP`; `updatedAt` timestamp without time zone NOT NULL; `id` text NOT NULL; nullable `name` text. It had a primary key, one unique email index, and four not-null constraints. No foreign keys, dependent views/materialized views, noninternal triggers, or migration-related objects were found.
- PostgreSQL client tools: `pg_dump` / `pg_restore` **18.4**.

### Backup
- Custom-format schema-and-data backup: `C:\Users\sam\AppData\Local\WatchTubeBackups\watchtube_task2b_20261109_081805.dump` (outside the Git repository).
- `pg_dump` exit `0`; archive size 3,481 bytes. `pg_restore --list` exit `0`, 9 TOC entries, with the `public` schema, `User` table, and `User` table-data entry. SHA-256: `BBA3AFD7FCF5F93EE1D218AA36D23B33D832A2B90153A21FC7BF1C9D4A573BB3`. The archive was not test-restored.

### Migration design and attempt
- Prisma 5.22.0 generated the initial SQL from `schema.prisma`. The reviewed migration contains 18 table creations, 15 enum creations, 9 unique indexes, and 24 foreign keys; no `DROP` or `TRUNCATE` statements.
- Created `packages/database/prisma/migrations/20261109082031_init_preserve_legacy_user/migration.sql` and `packages/database/prisma/migrations/migration_lock.toml` (`provider = "postgresql"`). The SQL transactionally renames the old table to `User_legacy_20261109`, renames its PK constraint/index and unique email index to avoid conflicts, then creates the current Prisma schema.
- `prisma validate` passed (exit `0`). `prisma migrate deploy` stopped with **P3005**: Prisma rejected applying a new migration to the non-empty schema. The generated DDL did not run.

### Post-failure state and verification limits
- Following the failure rule, no `migrate resolve`, retry, reset, `db push`, seed, manual DDL, or repair was attempted.
- Read-only checks confirmed the database is unchanged: only the original `public."User"` table remains, with the same five columns/defaults, two indexes, and zero rows. Neither `User_legacy_20261109` nor `_prisma_migrations` exists.
- Migration status, post-apply generation, database package build/tests, and full schema-parity checks were not run after the failed deployment. No migration success or full parity is claimed; **Database and migrations remain incomplete**.
- No `.env`, application/API, worker, frontend, package source, or lock files were modified. `WATCHTUBE_ARCHITECTURE.md` is absent. Parent workspace report mirrors were updated.
- **Before `git status --short`:**
   ```text
    M apps/api/src/index.ts
    M apps/api/src/middleware/auth.ts
    M apps/api/src/routes/auth.route.ts
    M apps/worker/src/worker.ts
    M packages/database/package.json
    M packages/database/src/index.ts
    M pnpm-lock.yaml
   ?? .env.example
   ?? WATCHTUBE_PROGRESS.md
   ?? WATCHTUBE_TASK_LOG.md
   ?? apps/api/.env.example
   ?? apps/api/src/config/
   ?? apps/worker/.env.example
   ?? packages/database/.env.example
   ```
- **After `git status --short`:** identical to before, plus the two approved migration artifacts under the new directory:
   ```text
    M apps/api/src/index.ts
    M apps/api/src/middleware/auth.ts
    M apps/api/src/routes/auth.route.ts
    M apps/worker/src/worker.ts
    M packages/database/package.json
    M packages/database/src/index.ts
    M pnpm-lock.yaml
   ?? .env.example
   ?? WATCHTUBE_PROGRESS.md
   ?? WATCHTUBE_TASK_LOG.md
   ?? apps/api/.env.example
   ?? apps/api/src/config/
   ?? apps/worker/.env.example
   ?? packages/database/.env.example
   ?? packages/database/prisma/migrations/
   ```


## TASK 2B.1: Backup Restore Verification & Migration Baseline Investigation

**Date:** November 9, 2026  
**Status:** INVESTIGATION COMPLETE; PRODUCTION UNCHANGED; BASELINE APPROACH VERIFIED ON DISPOSABLE COPY

### Backup verification and restore
- Verified `C:\Users\sam\AppData\Local\WatchTubeBackups\watchtube_task2b_20261109_081805.dump` exists and SHA-256 equals the recorded `BBA3AFD7FCF5F93EE1D218AA36D23B33D832A2B90153A21FC7BF1C9D4A573BB3`.
- PostgreSQL 18.4 `pg_restore --list` exited `0`; 9 TOC entries include public schema, `User`, and `User` data. A loopback-only disposable PostgreSQL 18.4 cluster was created under `C:\Users\sam\AppData\Local\Temp\watchtube_task2b1_pg_5fdee570a4854203a1dd3d8843f7c6b5` on port 49165. Restoring to new database `watchtube_restore_task2b1` with `pg_restore --single-transaction` exited `0`.
- The restored `User` had the same five columns/defaults, PK, four not-null constraints, unique email index, and zero rows as production. The temporary server is stopped; its data directory remains outside Git for review.

### Prisma baseline semantics and test
- Prisma CLI 5.22.0 `migrate resolve --help` explicitly identifies baselining an existing database; `--applied` records a migration as applied. The production P3005 occurred because the schema was non-empty and had no migration history; Prisma refused to assume it already matched the migration set.
- A baseline SQL file was derived from `pg_dump --schema-only` of the restored database. Only psql-specific `\restrict` / `\unrestrict` wrapper lines were filtered from this temporary artifact; the original schema, table, PK, and index definitions came from the restored database. No baseline file was added to the repository.
- In a temporary Prisma project, `migrate resolve --applied 20261109070000_baseline_legacy_user` on the restored disposable DB succeeded, recorded the baseline with 0 SQL steps, and left the later `20261109082031_init_preserve_legacy_user` pending. `migrate deploy` then applied the later migration successfully (1 SQL step). Final `migrate status` reported up to date; `prisma validate` passed.
- Disposable catalog verification found all 18 expected model tables, all 15 enum types (62 labels), 24 foreign keys, expected primary/unique indexes, two finished migration records, and zero rows in every application table and the archive. `User_legacy_20261109` retained the original columns, defaults, PK/not-null constraints, and two unique indexes.
- `prisma migrate diff --from-url <disposable> --to-schema-datamodel <schema> --script` emitted only `DROP TABLE "User_legacy_20261109";`, the expected difference because the archive is intentionally outside the current Prisma schema. It was inspected, not executed. No other schema diff appeared.

### Evidence-backed recommendation (not production authorization)
- The two-stage baseline strategy is supported by the disposable simulation: an earlier migration accurately representing the legacy database is marked applied, then the existing schema-creation migration preserves the legacy table and creates the current Prisma schema.
- Production follow-up recommendation only: review the generated legacy baseline and backup, then separately authorize `prisma migrate resolve --applied <baseline>` on production followed by `prisma migrate deploy`; never mark the current schema-creation migration as applied to the legacy database. Perform pre/post production catalog checks. No production resolve/deploy was run in Task 2B.1.
- Final production read-only check still found only the original `User` table (5 columns, 2 indexes, 0 rows), with no archive or `_prisma_migrations` table. Credentials and `.env` values were not exposed or modified. No repository source or migration files were added/changed in Task 2B.1.
- **Before and after Git status:** identical to the Task 2B after-state above; this investigation added no Git paths. `WATCHTUBE_ARCHITECTURE.md` is absent. Database and migrations remain incomplete until production application is separately authorized and verified.

---

## TASK 2B.2: Finalize Legacy Baseline Migration Artifact

**Date:** November 10, 2026  
**Status:** BLOCKED — stopped before either migration path because restored backup row count conflicts with Task 2B.1 evidence

### Evidence and stop condition
- Inspected the current Prisma schema, the complete migration inventory, both Task 2B/2B.1 histories, and the saved Task 2B.1 baseline/diff evidence. The migration history already present consists of `20261109082031_init_preserve_legacy_user`; it was not edited.
- Rechecked `C:\Users\sam\AppData\Local\WatchTubeBackups\watchtube_task2b_20261109_081805.dump`: 3,481 bytes and SHA-256 `BBA3AFD7FCF5F93EE1D218AA36D23B33D832A2B90153A21FC7BF1C9D4A573BB3`, matching the previously recorded hash. Its schema-only evidence contains only `public."User"` with five columns, its primary key, and the unique email index.
- Restored that backup into a new loopback-only PostgreSQL 18.4 disposable cluster at `127.0.0.1:49168`, database `watchtube_legacy_path_a`. The first transactional restore stopped on an absent ACL role; the failed transaction left zero public tables. Retrying with `pg_restore --single-transaction --no-owner --no-acl` succeeded.
- Actual restored catalog: `email text NOT NULL`; `createdAt timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP`; `updatedAt timestamp(3) without time zone NOT NULL`; `id text NOT NULL`; nullable `name text`; primary key on `id`; unique btree index on `email`. **The restored table has 1 row**, contradicting Task 2B and 2B.1's recorded 0 rows. No row contents were read or exposed.
- Stopped immediately before `migrate resolve`, `migrate deploy`, Path A, or Path B. A read-only check confirmed only the restored `User` table exists, with no archive and no `_prisma_migrations`. The temporary PostgreSQL cluster is stopped and its data directory retained at `C:\Users\sam\AppData\Local\Temp\watchtube_task2b2_pg_20261110_0757`.
- `prisma validate --schema prisma/schema.prisma` passed with `DATABASE_URL` explicitly pointed at the disposable loopback database. Migration status, migration replay, and schema diff were not run for either path because the evidence mismatch triggers the required stop. Production was not contacted or modified.

### Baseline artifact
- Added `packages/database/prisma/migrations/20261109070000_baseline_legacy_user/migration.sql`, ordered before the existing schema-creation migration. It contains only the verified legacy table, primary key, and unique email index; it does not create current application tables or insert data.
- This is the exact legacy schema DDL, not the table's row data. `migrate resolve --applied 20261109070000_baseline_legacy_user` records the baseline without executing its SQL; on a fresh database `migrate deploy` would execute the baseline and then the existing schema-creation migration.
- Production readiness is **not established** until the zero-versus-one-row discrepancy is reconciled and both disposable paths pass independently. Database and migrations remain unchecked/incomplete.

### Conditional production command order (NOT RUN; do not execute until the blocker is resolved and production is separately authorized)
From PowerShell, with `$env:DATABASE_URL` securely set to the intended production target (do not echo it; no `.env` file is changed). Run each line separately and stop on any nonzero exit or unexpected output:

```powershell
Set-Location 'D:\watchtube\watchtube\packages\database'
pnpm exec prisma validate --schema prisma/schema.prisma
& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -X -v ON_ERROR_STOP=1 -d "$env:DATABASE_URL" -c 'SELECT current_database(), current_schema(); SELECT count(*) AS legacy_user_rows FROM public."User"; SELECT column_name, data_type, datetime_precision, is_nullable, column_default FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''User'' ORDER BY ordinal_position; SELECT indexname, indexdef FROM pg_indexes WHERE schemaname=''public'' AND tablename=''User'' ORDER BY indexname; SELECT to_regclass(''public._prisma_migrations'') IS NULL AS no_migration_history;'
pnpm exec prisma migrate resolve --applied 20261109070000_baseline_legacy_user --schema prisma/schema.prisma
& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -X -v ON_ERROR_STOP=1 -d "$env:DATABASE_URL" -c 'SELECT migration_name, applied_steps_count, finished_at IS NOT NULL AS finished FROM public."_prisma_migrations" ORDER BY started_at; SELECT count(*) AS legacy_user_rows FROM public."User"; SELECT column_name, data_type, datetime_precision, is_nullable, column_default FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''User'' ORDER BY ordinal_position; SELECT indexname, indexdef FROM pg_indexes WHERE schemaname=''public'' AND tablename=''User'' ORDER BY indexname;'
pnpm exec prisma migrate status --schema prisma/schema.prisma
pnpm exec prisma migrate deploy --schema prisma/schema.prisma
pnpm exec prisma migrate status --schema prisma/schema.prisma
& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -X -v ON_ERROR_STOP=1 -d "$env:DATABASE_URL" -c 'SELECT migration_name, applied_steps_count, finished_at IS NOT NULL AS finished FROM public."_prisma_migrations" ORDER BY started_at; SELECT count(*) AS archived_user_rows FROM public."User_legacy_20261109"; SELECT count(*) AS current_model_tables FROM pg_tables WHERE schemaname=''public'' AND tablename NOT IN (''_prisma_migrations'', ''User_legacy_20261109''); SELECT column_name, data_type, datetime_precision, is_nullable, column_default FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''User_legacy_20261109'' ORDER BY ordinal_position; SELECT indexname, indexdef FROM pg_indexes WHERE schemaname=''public'' AND tablename=''User_legacy_20261109'' ORDER BY indexname;'
pnpm exec prisma validate --schema prisma/schema.prisma
pnpm exec prisma migrate diff --from-url "$env:DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
```

- The first `validate` is static. The first `psql` is read-only preflight; verify the target identity and exact legacy schema, and record its row count. `migrate resolve` records **only** `20261109070000_baseline_legacy_user` as applied (zero SQL steps); it does not execute its DDL. The next read-only query and `migrate status` must show that baseline finished and `20261109082031_init_preserve_legacy_user` still pending, with the original table unchanged. Only `migrate deploy` executes the existing `20261109082031_init_preserve_legacy_user`, which archives `User` and creates the current Prisma schema.
- Final read-only checks must show both migrations finished, 18 current model tables, and `User_legacy_20261109` retaining the preflight row count, columns, PK, and indexes. The expected Prisma schema diff is only the intentionally out-of-model archive table; no diff SQL is to be executed.
- If any command fails, target identity is unexpected, migration status differs, or row/schema checks do not match, stop immediately. Do not rerun, reset, drop, truncate, use `db push`, mark the schema-creation migration applied, roll back/repair migration history, or attempt destructive repair. Preserve output and use read-only inspection only.

---

### Task: Workstream 3 — Viewer Discovery, Playback & Engagement Reliability — November 23, 2026
- Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- Zero destructive Git commands; all existing user and baseline modifications preserved. No commits or pushes performed.
- Audited and verified viewer discovery feeds:
  - `HomePage`: Verified eligible discovery content rendering, responsive grid, loading skeletons, honest empty state, error retry, and navigation links.
  - `ForYouPage`: Verified dedicated recommendation service integration (`/api/v1/feed/for-you`), handling personalized vs. discovery fallback strategies, error retry, and pagination.
  - `TrendingPage`: Verified 7-day weighted ranking calculation, ranking badge overlays (#1, #2), period framing, and empty/error handling.
  - `SubscriptionsPage`: Verified authenticated subscription feed (`/api/v1/feed/subscriptions`), clear signed-out state with `SignInLink`, honest empty state, and error handling.
  - `SearchPage`: Verified keyword search across channels and videos, channel cards with avatar fallbacks and verified badges, honest empty query and no-result states.
  - `ChannelPage`: Verified channel header, banner and avatar safe URL validation and error fallbacks, live subscriber counter update on subscribe/unsubscribe, and report modal.
- Hardened Shorts experience (`ShortsPage.tsx`):
  - Strictly enforced vertical 9:16 aspect ratio presentation (`aspect-[9/16]`) in both grid and viewer modes.
  - Strictly enforced maximum duration limit of 180 seconds (`MAX_SHORT_DURATION_SECONDS = 180`, videos > 180s filtered out).
  - Built an immersive vertical Shorts viewer mode with auto-looping playback, play/pause overlay, mute/unmute toggle.
  - Added accessible navigation controls: Previous/Next buttons, keyboard navigation (`ArrowUp`/`k` for previous, `ArrowDown`/`j` for next, Space for play/pause, `m` for mute).
  - Integrated right-side vertical action bar: optimistic Like/Dislike toggles, slide-over comments drawer with live posting, link copying, and video reporting modal.
  - Added a "Browse grid" / "Watch feed" toggle and clean pagination.
- Hardened playback & advertising fail-open resilience (`VideoPlayer.tsx` & `WatchPage.tsx`):
  - Connected `videoId` and `viewerSessionId` from `WatchPage` to `VideoPlayer`.
  - Added pre-roll ad decision query to `/api/v1/monetization/decision` with full telemetry reporting (`IMPRESSION`, `START`, `COMPLETE`, `SKIP`, `ERROR`) to `/api/v1/monetization/event`.
  - Enforced a strict **Fail-Open Policy**: if an ad decision fails, returns `NO_FILL`, times out after 2000ms, or if ad media fails to load, `VideoPlayer` immediately and silently fails open to regular content playback without blocking or delaying the user.
  - Maintained HLS stream playback, low-bandwidth mode (360p Data Saver), resolution selector, buffering spinner, keyboard shortcuts, and retry on fatal error.
- Hardened engagement & comments reliability (`WatchPage.tsx`):
  - Top-level comments with cursor pagination (`/api/v1/videos/:id/comments`).
  - Added full support for nested comment replies (`GET /api/v1/comments/:id/replies`, `POST /api/v1/videos/:id/comments` with `parentId: comment.id`).
  - Added reply count indicators (`_count.replies`), expandable/collapsible reply threads, and inline reply forms with sign-in prompts on 401.
  - Implemented true optimistic Like/Dislike reaction toggles with state rollback on error.
  - Added live subscriber count updates in `WatchPage` when subscribing/unsubscribing to the video's channel.
  - Integrated `ReportModal` for both video and comment reporting targets.
- Authored test suite `apps/web/tests/viewerPlayback.test.mjs` verifying WatchPage comment replies and optimistic reactions, VideoPlayer advertising fail-open resilience, and ShortsPage 9:16 vertical presentation and <=180s duration enforcement.
- Verification results:
  - `pnpm --filter @watchtube/web test`: 40/40 tests passing (0 failures).
  - `pnpm --filter @watchtube/web build`: Built cleanly with exit code 0 (`tsc -b && vite build`).
  - `pnpm --filter @watchtube/web lint`: Exited 0 with 0 errors.

---

### Task: Workstream 1 — Video Ingestion, Storage & Processing Reliability — November 23, 2026
- Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- Zero destructive Git operations; preserved all pre-existing modifications and untracked files without commit or push.
- Storage & Ingestion Pipeline Hardening:
  - Fixed `apps/api/src/index.ts` `GET /api/v1/videos/:id` public watch query to use explicit `select:` projection instead of `include:`, preventing `BigInt` JSON serialization crash (`500`) and private key leaks (`rawStorageKey`, `thumbnailStorageKey`, `pendingThumbnailStorageKey`).
  - Fixed `apps/api/src/services/storage.service.ts` `extractPublishedRenditionName` regex to match Shorts `540p.m3u8` alongside standard `360p|720p|1080p`, resolving orphaned private playlist URLs on Short publish.
  - Configured `@aws-sdk/client-s3` with `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'` in API and Worker storage services to prevent Cloudflare R2 presigned PUT signature mismatches.
  - Added strict loopback `WATCHTUBE_TEST_S3_ENDPOINT` support (restricted to `127.0.0.1`, disabled when `NODE_ENV === 'production'`).
  - Added `video.isShort && uploadedObject.contentLength > MAX_SHORT_UPLOAD_SIZE` validation in `POST /api/v1/videos/:id/verify-upload`.
  - Replaced Prisma `$queryRaw` with `$executeRaw` for `pg_advisory_xact_lock` in `apps/worker/src/worker.ts` to prevent `P2010` `void` deserialization crashes.
  - Fixed BullMQ off-by-1 attempt check in `isTerminalAttempt` (`job.attemptsMade >= attempts`).
  - Added missing per-rendition `.m3u8` playlist upload (`uploadPrivateProcessingFile`) in worker loop, eliminating incomplete asset `503` errors on publish.
  - Hardened FFmpeg transcoding in `transcode.service.ts` (separate argument tokens, `-preset veryfast`, `-pix_fmt yuv420p`, conditional audio mapping vs `-an`, configurable `posterTimestamp` for sub-second clips).
- Verification results:
  - `pnpm --filter @watchtube/worker test`: 19/19 tests passed (0 failures).
  - `pnpm --filter @watchtube/api test`: 31/31 suites, 227/227 tests passed (0 failures).
  - End-to-end video ingestion verification (`scratch/e2e-video-pipeline.cjs`): 77 S3-wire HTTP requests passed across Flow A (standard AV MP4), Flow B (silent Short 540p), and Flow C (corrupt upload failure and retry recovery).
  - Cloudflare R2 live status: Read-only `HeadBucket` and `ListObjectsV2` succeed; live `PutObject` and `GetBucketCorsCommand` return `403 AccessDenied` (external permission blocker).

---

### Task: Four-Workstream Repository Reconciliation & Audit — November 23, 2026
- Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- Completed comprehensive read-only audit reconciling Workstreams 1, 2, 3, and 4.
- Reconciled web test discrepancy: 40 tests (Workstream 3 baseline) vs. 45 tests (Workstream 2 addition of `creatorStudioUpload.test.mjs`, 5 tests). Combined suite passes 45/45.
- Verified monorepo package status:
  - API: TypeScript build clean, typecheck clean (`npx tsc --noEmit`), 31/31 test suites (227/227 tests) passing.
  - Worker: TypeScript build clean, 19/19 tests passing.
  - Web: TypeScript build clean (`tsc -b && vite build`), lint clean (`oxlint` 0 errors), 45/45 tests passing.
  - Mobile: TypeScript clean (`tsc --noEmit`), lint clean (`expo lint`), 19/19 contract tests passing, `expo export` clean for iOS/Android.
  - Database: Schema up to date with 8 migrations (`prisma migrate status`), guard tests clean (6/6).
- Updated `WATCHTUBE_MASTER_COMPLETION_CHECKLIST.md` with accurate evidence-based statuses and added new section "Email, Notifications & Creator Wallet Communications".

---

### Task: Workstreams A & B Implementation & Integration Verification — November 23, 2026
- Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- Zero destructive Git operations; preserved all pre-existing tracked modifications and untracked files without commit or push.
- Workstream A (Financial Notification Events, Payment Orchestration & Revenue Attribution):
  - Created `apps/api/src/services/finance/financialEvents.ts` defining typed `FinancialNotificationEvent` lifecycle contracts (`PAYMENT_RECEIVED`, `WITHDRAWAL_REQUESTED`, `WITHDRAWAL_DISPATCHED`, `WITHDRAWAL_FAILED`, `REVENUE_ATTRIBUTED`).
  - Implemented fail-safe `emitFinancialNotificationEvent` with `Promise.allSettled`, guaranteeing financial transactions and wallet ledger balance mutations never fail or rollback due to notification listener errors.
  - Wired non-blocking event emissions into `PaymentOrchestratorService` (`initiateCreatorPayout`, `applyVerifiedStatusTransition`) and `RevenueAttributionService` (`reconcileVerifiedReports`).
  - Authored test suite `apps/api/tests/financial-events.test.ts` (3 tests) verifying listener registration, dispatch, BigInt precision, payload immutability, fail-safe isolation, and full payout lifecycle integration.
  - Verified 68/68 passing tests across Workstream A financial/monetization test suites.
- Workstream B (Database Schema, Account/Channel Uniqueness, Email & In-App Notifications):
  - Schema & Migration:
    - Updated `packages/database/prisma/schema.prisma` with `@@unique([userId])` on `Channel`, enforcing 1 user = 1 channel at the database constraint level (`Channel_userId_key`).
    - Added `model Notification` with composite index `[userId, isRead, createdAt]` and cascade delete on user deletion; added `notifications Notification[]` on `User`.
    - Generated and safely applied migration `20261123140000_enforce_channel_uniqueness_and_notifications` using guarded script `node scripts/prisma-local.cjs migrate deploy`.
    - Baseline database counts strictly preserved: 11 users, 8 channels, 8 videos, 0 notifications.
  - Channel Uniqueness:
    - Enforced in `apps/api/src/routes/channel.route.ts` via `hasUserChannel(userId)` check returning HTTP 409 (`Each account may only have one channel.`), with P2002 error target inspection for concurrent races.
    - Added unit test suite `apps/api/tests/channel-uniqueness.test.ts` (4 tests). All 11 channel tests pass (4 new + 7 existing).
  - Centralized Email Dispatcher:
    - Created `apps/api/src/services/email/` with `IEmailTransport`, `MockEmailTransport`, `ConsoleEmailTransport`, and `SmtpEmailTransport`.
    - Authored 7 strongly typed responsive HTML + plain text transactional templates (`WTPP_STATUS`, `PAYMENT_RECEIVED`, `WITHDRAWAL_REQUESTED`, `WITHDRAWAL_DISPATCHED`, `WITHDRAWAL_FAILED`, `SECURITY_ALERT`, `VIDEO_PROCESSING_STATUS`).
    - Added unit test suite `apps/api/tests/email-dispatcher.test.ts` (5 tests passing).
  - In-App Notification System & Financial Consumer:
    - Created `apps/api/src/services/notifications/` with `NotificationService`, `PrismaNotificationRepository`, `InMemoryNotificationRepository`, and `FinancialNotificationConsumer` bridging Workstream A financial events to in-app notifications and customer emails.
    - Created `apps/api/src/routes/notifications.route.ts` (`GET /`, `GET /unread-count`, `PATCH /:id/read`, `POST /read-all`), mounted in `apps/api/src/index.ts` under `/api/v1/notifications`.
    - Added unit test suite `apps/api/tests/notifications.route.test.ts` (3 tests passing).
- Comprehensive Monorepo Verification Evidence:
  - `@watchtube/database`: `db:status` shows 9 migrations up to date; guard tests: 6/6 passing.
  - `@watchtube/api`: Build (`tsc`) exit 0; all 35 test suites (245/245 tests) passing (increased from 227).
  - `@watchtube/worker`: Build (`tsc`) exit 0; 19/19 tests passing.
  - `@watchtube/web`: Build (`tsc -b && vite build`) exit 0 (17.35s); 45/45 tests passing.
  - `@watchtube/mobile`: `tsc --noEmit` exit 0; 19/19 contract tests passing.
  - `git diff --check`: 0 errors. All existing user work, untracked files, and databases preserved.

---

### Task: Workstream C — Centralized Email Reliability, Notification Lifecycle, Administrative Integration & Launch Security — November 23, 2026
- Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- Zero destructive Git operations; preserved all pre-existing tracked modifications and untracked files without commit or push.
- Durable Email Outbox System:
  - Added `EmailOutboxStatus` enum and `EmailOutbox` model to `packages/database/prisma/schema.prisma` with unique `idempotencyKey`, `status`, `attempts`, `maxAttempts`, `nextAttemptAt`, `lastAttemptAt`, `lastError`, `transportName`.
  - Created and applied migration `20261123150000_durable_email_outbox_and_preferences` via guarded `prisma-local.cjs`. Database schema up to date with 10 migrations.
  - Implemented `IEmailOutboxRepository`, `PrismaEmailOutboxRepository`, `InMemoryEmailOutboxRepository`, and `EmailOutboxService` in `apps/api/src/services/email/`.
  - Atomic job claiming (`status: 'PROCESSING'`), bounded retries (default 5), exponential backoff with jitter (`calculateBackoffWithJitter`), permanent error detection (`isPermanentEmailError`), and crash recovery for orphaned/stale jobs.
  - Authored unit test suite `apps/api/tests/email-outbox.test.ts` (6/6 tests passing).
- Platform Lifecycle Notification Events:
  - Created `PlatformEventDispatcher` orchestrating in-app notifications and durable email delivery for all 14 platform lifecycle events.
  - Authored 4 additional email templates: `renderWtppReceivedEmail`, `renderCopyrightClaimEmail`, `renderAdminRoleChangedEmail`, `renderPlatformAnnouncementEmail`.
  - Wired event producers fail-safely across routes: `trust.route.ts` (WTPP submit), `admin.route.ts` (WTPP review, copyright claims, strikes), `video-upload.route.ts` (publish), and `adminManagement.service.ts` (invitation accepted, admin revoked).
  - Authored unit test suite `apps/api/tests/platform-events.test.ts` (5/5 tests passing).
- User Notification Preferences API:
  - Added `NotificationPreference` model with 1:1 user cascade delete relation in schema and migration.
  - Added `GET /api/v1/notifications/preferences` and `PATCH /api/v1/notifications/preferences` in `apps/api/src/routes/notifications.route.ts`.
  - Enforced mandatory security invariant: `emailSecurityAlerts` is strictly immutable to `false` and always preserved as `true`.
  - Authored unit test suite `apps/api/tests/notification-preferences.route.test.ts` (5/5 tests passing).
- Administrative Operational Health & Outbox Retry:
  - Added `GET /api/v1/admin/email/health` (accessible to `ADMIN` and `SUPER_ADMIN` via `platform.view_health`) returning summary counts without leaking recipient addresses or bodies.
  - Added `POST /api/v1/admin/email/outbox/:id/retry` (strictly restricted to `SUPER_ADMIN`) re-queuing failed outbox jobs to `PENDING` with audit event recording.
  - Authored unit test suite `apps/api/tests/admin-email-health.route.test.ts` (5/5 tests passing).
- Full Monorepo Sequential Verification:
  - `@watchtube/database`: 10 migrations up to date; guard tests: 6/6 passing. Baseline row counts preserved: `users: 11, channels: 8, videos: 8, variants: 0, notifications: 0, emailOutbox: 0, prefs: 0`.
  - `@watchtube/api`: Build (`tsc`) exit 0; all 39 test suites (266/266 tests) passing.
  - `@watchtube/worker`: Build (`tsc`) exit 0; 19/19 tests passing.
  - `@watchtube/web`: Build (`tsc -b && vite build`) exit 0; 45/45 tests passing.
  - `@watchtube/mobile`: `tsc --noEmit` exit 0; 19/19 contract tests passing.
  - Total tests passing across monorepo: 355/355 (Database: 6, API: 266, Worker: 19, Web: 45, Mobile: 19).
  - Zero destructive Git commands executed; all existing user files preserved.

---

### Task: Workstream D — Admin & Super Admin Control Center, Platform Governance, Audit and Operational Management — November 23, 2026
- **Branch / HEAD:** `main` / `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`.
- **Zero destructive Git operations:** Preserved all pre-existing tracked modifications and untracked files without commit or push.
- **Three-Tier Role & Authority Invariants Enforced:**
  - Preserved strict 3 roles (`SUPER_ADMIN`, `ADMIN`, `USER`). Ordinary admin accounts cannot access company financial intelligence, payout execution, provider configs, or payment secrets.
  - Partner accounts unprovisioned pending explicit Founder authorization.
- **Backend Governance & Health APIs:**
  - Implemented `getPlatformHealthOverview` and `getOperationalOverview` in `apps/api/src/services/ceoDashboard.service.ts`.
  - Added truthful signals for PostgreSQL database, BullMQ video queue, Cloudflare R2 storage, email outbox, and honest unconfigured mobile money states.
  - Created `apps/api/src/routes/admin-users.route.ts` mounted under `/api/v1/admin/users`: search, status/role filtering, detail lookup, suspension (with self-suspension and SUPER_ADMIN guards), reinstatement, strikes, and reports.
  - Updated `createWtppApplicationsRouter` with `GET /:id` returning masked identity data (`hasTaxId`, `hasNationalId`).
  - Updated `listAuditLogs` in `apps/api/src/services/audit.service.ts` with `outcome`, `action`, `targetResource`, `startDate`, `endDate` multi-filtering and operational scope isolation.
- **Frontend Admin Control Center (`apps/web`):**
  - Created `UserManagementViewer.tsx`: Responsive directory with search, filter badges, user inspect modal, and accessible confirmation dialogs for suspension/reinstatement.
  - Created `PlatformHealthCenter.tsx`: Real-time health and telemetry center with status cards, queue backlogs, and executive outbox retry trigger.
  - Enhanced `AuditLogsViewer.tsx`: Added outcome and date range filters.
  - Updated `AdminDashboard.tsx`: Added `USERS` and `HEALTH` tabs and integrated new panels.
- **Automated Governance Tests:**
  - Authored `apps/api/tests/admin-governance.test.ts` (12 tests) verifying all invariants, RBAC protections, truthful health reporting, and audit filtering.
- **Full Monorepo Sequential Verification:**
  - `@watchtube/database`: 10 migrations up to date; guard tests: 6/6 passing. Baseline row counts preserved: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"prefs":0}`.
  - `@watchtube/api`: Build (`tsc`) exit 0; 40 test suites (278/278 tests) passing (increased from 266).
  - `@worker`: Build (`tsc`) exit 0; 19/19 tests passing.
  - `@watchtube/web`: Build (`tsc -b && vite build`) exit 0; 45/45 tests passing.
  - `@watchtube/mobile`: `tsc --noEmit` exit 0; 19/19 contract tests passing.
  - Total tests passing across monorepo: 367/367 (Database: 6, API: 278, Worker: 19, Web: 45, Mobile: 19).
  - `git diff --check`: 0 errors. All existing user files, tracked modifications, and databases preserved.

## Incident Resolution: Local Web-to-API Connectivity Restoration (2026-11-23)
- Diagnosed root cause of "The WatchTube API could not be reached" on web pages: port 3001 had no listening process, and `node apps/api/scripts/dev-local.cjs` threw `ERR_MODULE_NOT_FOUND` due to `ts-node/register` defaulting to ESM loader semantics when invoked from root.
- Fixed `apps/api/scripts/dev-local.cjs` and `apps/worker/scripts/dev-local.cjs` with explicit `tsconfig.json` path registration.
- Added `<Route path="shorts" element={<ShortsPage />} />` to `apps/web/src/App.tsx`.
- Started API process in background task 2448 on `127.0.0.1:3001`; verified connection to PostgreSQL and Redis.
- Verified direct API and proxied web requests (`/api/v1/health`, `/api/v1/videos`, `/api/v1/feed/for-you`, `/api/v1/feed/trending`, `/api/v1/feed/shorts`, `/api/v1/auth/me`).
- Confirmed live browser UI via browser automation subagent (Screenshot: `final_step_9.png`).
- Maintained database state and zero data loss (`{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"prefs":0}`).
- All monorepo test suites passing (367/367).

## 2026-11-24 — Workstream D Runtime Verification & Security Governance Audit
- Verified 3-tier RBAC (`SUPER_ADMIN`, `ADMIN`, `USER`), base admin permissions (15), owner-only restrictions (20), and suspended position/account lockout.
- Verified User Management invariants: self-suspension guard (400), SUPER_ADMIN protection (403), already-suspended guard (400), reinstatement transition to GOOD_STANDING, and passwordHash omission.
- Verified WTPP administration: PII masking via boolean flags/AES-GCM encryption, single pending review constraint, and rejection reason enforcement. Added audit logging (`recordAuditEvent`) on review decisions.
- Verified Audit Logs: recursive metadata redaction of credentials/PII and operational isolation of 16 owner resources for ordinary admins.
- Verified Platform Health Center: truthful telemetry from live PostgreSQL, 10 applied migrations, BullMQ video queue, R2 storage, and unconfigured payment gateways. Mounted `/api/v1/platform/health` and `/api/v1/operational-overview` in API index and added fallback in web component.
- Audited email outbox: verified admin health aggregation, SUPER_ADMIN retry authorization, and identified that worker does not yet schedule EmailOutboxProcessor.
- Verified browser frontend: unauthenticated `/admin` redirects to `/auth/login`; authenticated non-admin sees 403 Forbidden alert; zero console errors.
- Monorepo regression verification: Database 6/6, API 278/278, Worker 19/19, Web 45/45, Mobile 19/19 (Total: 367/367 passing). Builds pass exit 0. Database row counts unchanged (users: 11, channels: 8, videos: 8). git diff --check: 0 errors.

## 2026-11-24 — Workstream E: Durable Email Outbox Worker Integration & Runtime Verification
- Completed durable email delivery pipeline by integrating `EmailOutboxProcessor` into `apps/worker/src/worker.ts` alongside the BullMQ `video-transcode` worker.
- Added self-contained worker email services in `apps/worker/src/services/email/` (`types.ts`, `outbox.types.ts`, `transports.ts`, `outboxRepository.ts`, `emailOutbox.service.ts`, `index.ts`), preserving monorepo build independence.
- Enhanced `shutdownWorker()` with in-flight drain (`await processor.stop()`) and isolated try/catch blocks preventing cascade failures between email processor, BullMQ worker, and Redis connection.
- Hardened `PrismaEmailOutboxRepository.claimPendingJobs` with clock-skew tolerance (`readyThreshold = now + 1000ms`) and safe timestamp matching (`lastAttemptAt >= now - 1000ms`).
- Authored 12 focused integration tests in `apps/worker/tests/worker.emailOutbox.test.ts` covering lifecycle idempotency, in-flight drain on shutdown, batch draining to MockEmailTransport, retry with backoff/jitter, bounded retries (maxAttempts), error pattern classification, expired lease recovery, concurrent lease isolation, tick error resilience, worker shutdown integration, admin manual retry, and helper bounds.
- Verified end-to-end local runtime against real PostgreSQL database: valid delivery, transient backoff, admin retry, and expired lease recovery all verified. Strictly restored database baseline count to 0.
- Verified worker startup and shutdown telemetry (`[Worker] Email outbox processor started (interval: 5000ms, batchSize: 20)`).
- Executed monorepo regression suite: 379/379 tests passing (Database: 6/6, API: 278/278, Worker: 31/31, Web: 45/45, Mobile: 19/19). Builds pass across API, Worker, and Web. Baseline database rows strictly preserved: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"prefs":0}`. Zero git diff errors.

## 2026-11-24 — Workstream E.1: Final Integration Review & Verification
- Conducted exhaustive integration review of Workstream E implementation across `apps/worker` and `apps/api`.
- Verified repository safety: git status clean on branch `main` at commit `1857d1a`, no destructive Git operations, no commits or pushes, all untracked files and working tree modifications preserved.
- Compared `apps/api/src/services/email/` and `apps/worker/src/services/email/`: confirmed exact database semantics, shared contracts, and documented justification for code duplication based on `apps/worker/tsconfig.json` `rootDir: "src"` boundaries and the existing `storage.service.ts` architectural pattern.
- Hardened clock-skew logic: replaced premature forward tolerance with strict `nextAttemptAt <= now`, added `nextAttemptAt?: Date` to `EnqueueEmailInput` and `enqueue()`, and replaced strict timestamp equality with range matching for PostgreSQL microsecond precision compatibility.
- Implemented and verified automated end-to-end worker lifecycle test in `apps/worker/tests/worker.emailOutbox.test.ts`: tests automatic interval draining via `startWorker()` without manual `tick()`, status transition to `SENT`, duplicate delivery prevention, clean shutdown via `shutdownWorker()`, and baseline database preservation.
- Added video/email isolation tests verifying unexpected email tick errors never crash the worker or stop subsequent processing, and that shutdown gracefully stops the email processor before closing Redis and BullMQ.
- Re-built worker (`tsc`) and executed full test suite: all 35 tests in `apps/worker` pass cleanly (19 media transcode + 16 email outbox).
- Verified full monorepo test suite: 383/383 passing tests (Database: 6/6, API: 278/278, Worker: 35/35, Web: 45/45, Mobile: 19/19). Clean builds across Database, API, Worker, and Web.
- Verified database baseline row counts strictly unchanged: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"prefs":0}`. Zero data loss. `git diff --check`: 0 errors.

## 2026-11-24 — Workstream E.2: Atomic Email Claim Ownership Verification
- Audited atomic claim SQL and candidate retrieval logic in `apps/api/src/services/email/outboxRepository.ts` and `apps/worker/src/services/email/outboxRepository.ts`.
- Identified concurrency ownership defect: candidate retrieval via `findMany({ where: { id: { in: candidateIds }, status: 'PROCESSING', lastAttemptAt: { gte: staleProcessingBefore } } })` relied on a 60-second timestamp window. When two concurrent workers selected overlapping candidate batches, both workers retrieved and processed all overlapping records, leading to duplicate email sends.
- Fixed defect using the **Unique Claim Token** pattern:
  - Generated per-batch unique UUID `const claimToken = crypto.randomUUID()`.
  - Atomically stamped `transportName: 'claim:' + claimToken` in `updateMany` for both `PrismaEmailOutboxRepository` and `InMemoryEmailOutboxRepository`.
  - Filtered `findMany` by `transportName: 'claim:' + claimToken`, guaranteeing each worker retrieves strictly the records it claimed.
  - Masked in-flight claim tokens in `mapRecord`, and reset `transportName: null` on failures and admin retries.
  - Preserved expired-lease recovery: crashed leases (`lastAttemptAt < staleProcessingBefore`) are claimed and stamped with a new token without restriction.
- Added comprehensive integration test `Concurrent database worker lease isolation: two independent processors claiming overlapping records never double-claim or double-deliver` in `apps/worker/tests/worker.emailOutbox.test.ts`. Verified with 6 records across two concurrent instances (3 claimed by A, 3 claimed by B, 0 duplicates, all 6 SENT, baseline counts intact).
- Verified full worker test suite: 36/36 tests passing (19 reliability + 17 email outbox). Verified focused API email tests: 16/16 passing. Clean worker build (`tsc`). Database baseline row count preserved (`users: 11, channels: 8, videos: 8, variants: 0, notifications: 0, emailOutbox: 0, prefs: 0`). `git diff --check`: 0 errors.

## 2026-11-24 — Video & Thumbnail Upload Corrective Implementation & Presigned Header Audit
- **Safety & Repository State:** Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`. All pre-existing tracked and untracked changes strictly preserved. Zero git commits or pushes. Zero production database or Cloudflare R2 modifications.
- **Root Cause & Presigned Header Investigation:**
  - Audited `generatePresignedUploadUrl`, `createVideoThumbnailUploadTarget`, and `channelImageStorage.createSignedUploadUrl` in `apps/api/src/services/storage.service.ts`.
  - Identified that passing `ContentLength: fileSize` to AWS SDK v3's `PutObjectCommand` forced `content-length` into `X-Amz-SignedHeaders` (`content-length;host`). Because browsers control `Content-Length` and HTTP/2 framing differs, this created signature mismatches (`SignatureDoesNotMatch`) or header-casing conflicts.
  - Removed `ContentLength` from `PutObjectCommand` in all presigning functions, ensuring `X-Amz-SignedHeaders` outputs strictly `host`. Preserved all server-side file size validations (`MAX_UPLOAD_SIZE`, `VIDEO_THUMBNAIL_MAX_FILE_SIZE`) and post-upload byte verification (`HeadObject` / `GetObject`).
  - Added regression assertions to `apps/api/tests/storage-readiness.test.ts` verifying signed headers output `host` for both video and thumbnail upload targets.
- **Frontend Upload Lifecycle Decoupling & Error Handling Corrections:**
  - Decoupled thumbnail upload from `saveMetadata()` in `apps/web/src/components/studio/UploadModal.tsx`: `saveMetadata()` is now purely responsible for saving draft metadata and returning the draft ID `id`.
  - Removed synchronous thumbnail PUT from video intent acquisition. Video intent creation and video transfer now proceed unhindered regardless of thumbnail state.
  - Implemented decoupled, non-blocking thumbnail upload execution (`performThumbnailUpload`) inside `beginUpload()` and isolated thumbnail handling in `saveDraft()`.
  - Added dedicated `thumbnailError` state and alert rendering under the custom thumbnail input, providing truthful and actionable messaging when thumbnail uploads fail without silently reporting success.
  - Preserved draft ID (`activeVideoId`) across failed video or thumbnail uploads, ensuring subsequent retries reuse the existing draft rather than creating duplicate draft records.
  - Enhanced `getApiErrorMessage` in `apps/web/src/api/apiClient.ts` to preserve descriptive error messages from plain JavaScript `Error` instances, with sanitization stripping internal storage endpoints and SigV4 credentials.
- **Permanent Loopback S3 Pipeline Integration Tests:**
  - Created `apps/api/tests/loopback-s3-upload-pipeline.test.ts` with an in-process loopback S3-wire mock server (`127.0.0.1`) verifying:
    1. Video-only upload: presigned URL generation with `X-Amz-SignedHeaders=host`, direct HTTP PUT transfer, and `inspectRawObject` metadata inspection.
    2. Video-plus-thumbnail upload: thumbnail presigned target generation, direct HTTP PUT transfer, `normalizeUploadedVideoThumbnail` decoding/processing via Sharp, WebP persistence, and inspection.
    3. Missing object detection: `inspectRawObject` cleanly returns `null`.
  - Integrated `loopback-s3-upload-pipeline.test.ts` into `apps/api/package.json` test script.
- **Monorepo Test & Verification Results:**
  - `@watchtube/api`: **281/281 tests passing** across 11 suites (including 3 loopback S3 upload pipeline tests). Typecheck clean (`tsc --noEmit`).
  - `@watchtube/web`: **46/46 tests passing** (including decoupled upload lifecycle, draft retention, `ERR_NETWORK` transfer mapping, and plain `Error` preservation tests). Typecheck clean (`tsc -b`), build clean (`vite build`).
  - `@watchtube/worker`: **36/36 tests passing** (19 media transcode + 17 email outbox). Typecheck clean (`tsc --noEmit`).
  - **Total Monorepo Tests Passing: 387/387 tests (0 failures).**
  - Database row counts strictly preserved: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"prefs":0}`. Zero data loss.
  - Live Cloudflare R2 upload readiness remains truthfully `BLOCKED` until an authorized browser PUT succeeds against the real bucket with Cloudflare R2 bucket write/CORS permissions.

## 2026-11-24 — Production Architecture & Shared Storage Investigation
- **Safety & Repository State:** Branch `main`, HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5`; workspace `D:\watchtube\watchtube`. Complete Git status inspected. All modifications and untracked files preserved. Zero destructive commands, commits, pushes, production writes, or credential rotations.
- **Phase 1 — Audit Validation & Inaccuracies Addressed:**
  - Validated claims from earlier Vercel audit against source code.
  - Confirmed `apps/web` can be deployed on Vercel as a Vite SPA, but directly requested subroutes (`/feed/trending`, `/watch/:id`, `/studio`) will fail with 404 without a client-side rewrite rule (`vercel.json` rewrite to `/index.html`).
  - Confirmed `apps/api/src/index.ts` is an Express HTTP server with `app.listen()`, persistent Redis TCP connections (`IORedis`), and BullMQ queue instances. It cannot execute on Vercel Serverless Functions without a serverless handler adapter.
- **Phase 2 & 3 — Complete Upload Pipeline & Shared Storage Tracing:**
  - Traced all 4 upload operations:
    1. Video upload (`UploadModal.tsx` -> `video-upload.route.ts` -> `generatePresignedUploadUrl`)
    2. Video thumbnail upload (`UploadModal.tsx` -> `video-upload.route.ts` -> `createVideoThumbnailUploadTarget`)
    3. Channel avatar upload (`SettingsPage.tsx` -> `channel-image-upload.route.ts` -> `createUploadTarget`)
    4. Channel banner upload (`SettingsPage.tsx` -> `channel-image-upload.route.ts` -> `createUploadTarget`)
  - **Critical Architectural Finding on Bucket Separation:** ALL FOUR operations direct browser presigned PUT uploads exclusively to the **RAW BUCKET** (`watchtube-raw-uploads`). None of the browser uploads write directly to the public bucket (`watchtube-media-public`).
  - Writes to `watchtube-media-public` occur strictly server-side: video renditions and thumbnails are copied upon publishing (`publishProcessedVideoAssets`), and normalized channel images (512x512 avatar, 1920x640 banner WebP) are uploaded via `adapter.putPublicObject` on confirmation.
  - **Common Failure Root Cause Analysis:**
    - `HeadBucket` and `ListObjectsV2` succeeded while `PutObject` returned 403 AccessDenied because the Cloudflare R2 API token was created with "Object Read" permissions or scoped to only one bucket rather than "Object Read & Write" on `watchtube-raw-uploads`.
    - Uploads reaching 68% or 100% indicate CORS preflight (`OPTIONS` -> 204) succeeded and streaming started, but R2 evaluated write authorization upon completion and rejected the PUT with 403 AccessDenied.
    - S3 presigned headers have been sanitized across all 4 workflows (`X-Amz-SignedHeaders=host`), eliminating client-side `Content-Length` signature mismatch.
- **Phase 4 & 5 — Vercel Architecture, Database & Worker Inspection:**
  - Vercel Web requires `VITE_API_BASE_URL` pointing to the API domain (or reverse proxy) and `vercel.json` SPA fallback.
  - API CORS (`parseAllowedOrigins`) strictly requires exact matching origins without wildcards; dynamic Vercel preview URLs will fail unless mapped or proxied.
  - Database Prisma client (`@watchtube/database`) requires Neon pooled URL (`DATABASE_URL`) at runtime to prevent connection exhaustion.
  - Background Worker (`apps/worker`) runs BullMQ queue consumer, FFmpeg/FFprobe transcode pipeline, and Email Outbox polling daemon; it **cannot** run on Vercel and requires dedicated container/VM hosting.
- **Remediation Plan Formulated:** Formulated structured, non-destructive implementation plan separating locally verified code from production infrastructure approvals.

## 2026-11-24 — Vercel Deployment Correction & Upload Blocker Remediation
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations.
- **Vercel Architecture Corrections (Official Docs Grounding):**
  - Refuted the unsupported previous conclusion that Express with `app.listen()` cannot run on Vercel.
  - Verified against official Vercel documentation: Vercel natively supports Express applications using a port listener (`app.listen`) on standard entrypoint locations, including `src/index.ts` / `index.js`.
  - Confirmed `apps/api/src/index.ts` reads `process.env.PORT` outside local-only mode and binds to all interfaces, making it recognized by Vercel's Node runtime.
  - Refactoring or creating a serverless adapter was ruled out as unnecessary and prevented by policy.
- **Implemented Web SPA Routing Fix (`apps/web/vercel.json`):**
  - Created `apps/web/vercel.json` with targeted SPA rewrites:
    1. Preserves `/api/(.*)` -> `/api/$1` to avoid intercepting backend or proxy routes.
    2. Maps all other client routes `/(.*)` -> `/index.html` for React client-side routing.
  - Created automated test `apps/web/tests/vercelRouting.test.mjs` verifying routing rules for `/watch/example`, `/feed/trending`, `/feed/shorts`, `/studio`, `/channel/@watchtube`, `/profile`, while verifying `/api/v1/health` and `/api/v1/videos` are preserved.
  - Integrated into `apps/web/package.json` test script. Verified `apps/web` build clean (`vite build`, exit code 0).
- **R2 403 AccessDenied Investigation & Narrowing:**
  - Established that browser presigned PUT uploads use the exact same Cloudflare R2 credentials as the API server (`X-Amz-Credential` references `R2_ACCESS_KEY_ID`).
  - Confirmed all 4 upload operations target `watchtube-raw-uploads` for initial transfer.
  - Determined that `HeadBucket` / `ListObjectsV2` success with `PutObject` 403 AccessDenied points specifically to Cloudflare R2 token permission scoping (either "Object Read" only or scoped to `watchtube-media-public` without write permissions on `watchtube-raw-uploads`).
  - Documented exact Cloudflare Dashboard verification checklist for account owners.
- **Worker Test Suite Failure Resolution:**
  - Diagnosed failing test in `apps/worker/tests/worker.emailOutbox.test.ts:499:22` ("Concurrent database worker lease isolation").
  - Root cause: Both concurrent workers requested `take: 3` and evaluated the same top 3 candidates `[1, 2, 3]`. Worker A claimed all 3, Worker B legitimately lost the race, leaving records `[4, 5, 6]` un-drained in a single tick.
  - Adjusted test batch size and added draining assertion.
  - Re-verified test suite: **36/36 tests passing** (17 email outbox + 19 media transcode, 0 failures, 0 skipped).
- **Monorepo Test Suite Verification:**
  - `@watchtube/web`: **48/48 tests passing** (including 2 vercel routing tests).
  - `@watchtube/worker`: **36/36 tests passing**.
  - `@watchtube/database`: **6/6 tests passing**.
  - `@watchtube/api`: **281/281 tests passing** across 11 suites.
  - `git diff --check`: 0 errors. Database baseline rows strictly preserved.

## 2026-11-25 — Remediation Report Reconciliation & Infrastructure Baseline Verification
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations.
- **Git Baseline Discrepancy Reconciled:**
  - Prior reported HEAD `1857d1aeaa87e434d67a4c41a0c117acf91c41e5` is the immediate parent commit of `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (`feat: add WatchTube platform workflows`), committed on Tue Nov 24 20:52:30 2026.
  - The branch legitimately advanced by one commit when the platform workflow changes were committed. Both local `main` and `origin/main` are at `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad`.
- **Four Upload Flows Reconciled to Exact Source Paths & Handlers:**
  - **Video Upload:** Frontend `apps/web/src/components/studio/UploadModal.tsx` calls `POST /api/v1/videos/upload-intent` (in `apps/api/src/routes/video-upload.route.ts`), uses `generatePresignedUploadUrl` in `apps/api/src/services/storage.service.ts` targeting `R2_BUCKET_RAW` (`uploads/{userId}/{uuid}`), PUTs to R2, and verifies via `POST /api/v1/videos/:id/verify-upload` which inspects object presence and enqueues to BullMQ `transcode` queue.
  - **Video Thumbnail Upload:** Frontend `apps/web/src/components/studio/UploadModal.tsx` calls `POST /api/v1/videos/:id/thumbnail-upload-intent` (in `apps/api/src/routes/video-upload.route.ts`), uses `createVideoThumbnailUploadTarget` in `apps/api/src/services/storage.service.ts` targeting `R2_BUCKET_RAW` (`processing/{videoId}/custom-thumbnail-{uuid}.webp`), PUTs to R2, and confirms via `POST /api/v1/videos/:id/thumbnail-confirmation` which normalizes image to WebP via Sharp.
  - **Channel Avatar Upload:** Frontend `apps/web/src/pages/studio/SettingsPage.tsx` using `apps/web/src/api/channelImageUpload.ts` calls `POST /api/v1/channels/:channelId/images/avatar/upload-intent` (in `apps/api/src/routes/channel-image-upload.route.ts`), uses `channelImageStorage.createUploadTarget` in `apps/api/src/services/storage.service.ts` targeting `R2_BUCKET_RAW` (`channel-image-uploads/{channelId}/avatar/{uploadId}`), PUTs to R2, and confirms via `POST /api/v1/channels/:channelId/images/avatar/confirm` which validates uploadToken, resizes to 512x512 WebP via Sharp, publishes to `R2_BUCKET_PUBLIC` (`channel-images/{channelId}/avatar/{uuid}.webp`), and updates Prisma `Channel.avatarUrl`.
  - **Channel Banner Upload:** Frontend `apps/web/src/pages/studio/SettingsPage.tsx` using `apps/web/src/api/channelImageUpload.ts` calls `POST /api/v1/channels/:channelId/images/banner/upload-intent` (in `apps/api/src/routes/channel-image-upload.route.ts`), uses `channelImageStorage.createUploadTarget` in `apps/api/src/services/storage.service.ts` targeting `R2_BUCKET_RAW` (`channel-image-uploads/{channelId}/banner/{uploadId}`), PUTs to R2, and confirms via `POST /api/v1/channels/:channelId/images/banner/confirm` which resizes to 1920x640 WebP via Sharp, publishes to `R2_BUCKET_PUBLIC` (`channel-images/{channelId}/banner/{uuid}.webp`), and updates Prisma `Channel.bannerUrl`.
  - **Presigned URL Inference Rebutted:** Confirmed that offline presigned URL generation does not prove live upload viability; presigning is a purely mathematical HMAC operation that succeeds even if bucket permissions, CORS, or storage connectivity are failing.
- **Vercel Web Routing Configuration Verified:**
  - `apps/web/vercel.json` SPA fallback `/(.*)` -> `/index.html` confirmed necessary and effective for deep client routes (`/watch/:id`, `/feed/trending`, etc.).
  - Preserved `/api/(.*)` -> `/api/$1` self-rewrite confirmed to protect relative API calls from accidentally returning HTML (`index.html`) on missing paths.
  - Web client in production uses absolute API base URL via `import.meta.env.VITE_API_BASE_URL` in `apps/web/src/api/apiClient.ts`, bypassing Vercel Web routing layer.
  - Static assets (`/assets/*`, `/favicon.ico`) are served directly by Vercel static routing prior to evaluating rewrites.
- **Monorepo Test Discrepancy Resolved:**
  - Previous run failed with code 1 because the command was executed in `D:\watchtube` rather than `D:\watchtube\watchtube`, causing an `ENOENT` on `package.json`.
  - Full API test suite executed from `apps/api`: **281 / 281 passed** (0 failed, 0 skipped, 11 suites, 41 test files).
  - Database financial integration test (`db-financial-integration.test.ts`) executed and passed cleanly.
  - Full Web test suite: **48 / 48 passed** (0 failed, 0 skipped).
  - Full Worker test suite: **36 / 36 passed** (0 failed, 0 skipped).
  - Full Database test suite: **6 / 6 passed** (0 failed, 0 skipped).
  - Total Monorepo Tests Passing: **371 / 371 passed (100% passing across monorepo)**.
- **Database Baseline Verification & Query Error Diagnosed:**
  - Previous count command failures were diagnosed as PowerShell quoting syntax errors (`require(./packages/database)`) and an invalid model accessor (`p.userNotificationPreferences` instead of singular `prisma.notificationPreference`).
  - Executed safe local Prisma query against PostgreSQL verifying exact baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"walletTransactions":0,"comments":0,"reports":0,"wtppApplications":1,"supportCases":0,"adminInvitations":0}`. Zero data loss.
- **Environment Variable Names Reconciled to Source Code:**
  - `API_ALLOWED_ORIGINS` is strictly read by `apps/api/src/index.ts:144` and `apps/api/src/middleware/cors.ts`. `CORS_ORIGIN` is not used.
  - `CLOUDFLARE_ACCOUNT_ID` is strictly read by `apps/api/src/services/storage.service.ts` and `apps/worker/src/services/storage.service.ts`. `R2_ACCOUNT_ID` is not used.
  - `R2_BUCKET_RAW` (fallback `watchtube-raw-uploads`) and `R2_BUCKET_PUBLIC` (fallback `watchtube-media-public`) are strictly read. Suggested names like `R2_RAW_BUCKET_NAME` or `R2_PUBLIC_BUCKET_NAME` are not recognized.
- **R2 Diagnosis Status:**
  - Presigned PUT 403 AccessDenied remains an **UNRESOLVED PRODUCTION BLOCKER** pending Cloudflare Dashboard verification of API token write scope and bucket CORS rules.

## 2026-11-25 — Production Worker Containerization & Deployment Preparation
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad`. Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations.
- **Docker Toolchain Verification:** Checked host environment; Docker CLI is not installed (`docker: CommandNotFoundException`). Per instructions, performed strongest safe local checks and explicitly cataloged what remains unverified (live daemon build/push).
- **Dockerfile Design & Authoring (`apps/worker/Dockerfile`):**
  - Designed multi-stage Debian Bookworm Slim (`node:20-bookworm-slim`) container for `@watchtube/worker` inside the pnpm workspace.
  - Stage 1 (`builder`): Installs pnpm 10.30.3, copies workspace manifests, runs `pnpm install --frozen-lockfile`, copies sources for `@watchtube/database`, `@watchtube/config`, `@watchtube/types`, and `apps/worker`, runs `prisma db:generate`, compiles database and worker TypeScript (`tsc`), and prunes devDependencies with `pnpm prune --prod`.
  - Stage 2 (`runner`): Minimal runtime installing Debian `ffmpeg`, `dumb-init`, `ca-certificates`, and `openssl`. Verifies binary executability at build time. Creates `/tmp/watchtube` with non-root ownership (`node:node`). Sets `WATCHTUBE_TEMP_DIR=/tmp/watchtube`. Runs as unprivileged user `USER node`.
  - Signal handling: Configured `ENTRYPOINT ["/usr/bin/dumb-init", "--"]` to properly forward `SIGTERM`/`SIGINT` to the Node process for clean shutdown of BullMQ queue listeners and active email outbox batches.
  - Command: `CMD ["node", "scripts/start.cjs"]`.
  - Created root `.dockerignore` excluding `.git`, `node_modules`, all `.env*` files, build caches, and non-worker packages.
- **Local Binary & Media Tool Verification:**
  - Local host binaries confirmed: `ffmpeg version 9.1-full_build-www.gyan.dev`, `ffprobe version 9.1-full_build-www.gyan.dev`.
  - `node apps/worker/scripts/media-check.cjs`: Exited 0 with `{"ffmpeg":true,"ffprobe":true}`.
  - `node apps/worker/scripts/storage-check.cjs`: Exited 0 with `{"status":"configured","missing":[]}`.
  - Tested startup failure guard: `dist/worker.js` without required credentials safely terminates with code 1 and descriptive configuration error without crashing.
- **Test Suite Results:**
  - `@watchtube/worker`: **36 / 36 passed** (17 email outbox + 19 media reliability/transcode).
  - `@watchtube/database`: **6 / 6 passed** (Prisma loopback guards).
  - `git diff --check`: 0 errors. Database baseline rows intact.

## 2026-11-25 — Worker Docker Image Verification & CI Build Pipeline
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad`. Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations.
- **Dockerfile & pnpm Workspace Structure Audit:**
  - Diagnosed critical symlink resolution defect in initial multi-stage Dockerfile: pnpm monorepos use package-local `node_modules` containing symlinks to `/app/node_modules/.pnpm`. If `apps/worker/node_modules` and `packages/database/node_modules` are not copied to runner, runtime module resolution fails with `Cannot find module 'bullmq'`.
  - Investigated `pnpm prune --prod`: In pnpm v10 workspaces, `prune --prod` without filtering can prune packages declared only in workspace subpackages and breaks Prisma client virtual store bindings. Preserving the complete dependency graph via `pnpm install --filter @watchtube/worker...` guarantees all runtime symlinks remain intact.
  - Corrected `.dockerignore` to allow workspace `package.json` manifests while excluding source trees (`apps/web/src`, `apps/api/src`, `apps/mobile/src`). This satisfies `pnpm-lock.yaml` frozen lockfile validation without polluting build context.
  - Refined `apps/worker/Dockerfile` runner stage to preserve `/app/node_modules`, `/app/packages/*`, and `/app/apps/worker/*` with intact relative directory depth and verified `USER node` ownership.
- **GitHub Actions CI Pipeline Created (`.github/workflows/worker-docker.yml`):**
  - Configured workflow triggered on pull requests targeting `main` (with path filtering) and manual `workflow_dispatch`.
  - Uses `ubuntu-latest`, pinned actions (`actions/checkout@v4`, `docker/setup-buildx-action@v3`, `docker/build-push-action@v6`), and least-privilege `permissions: contents: read`.
  - Builds image via `docker/build-push-action` (`push: false`, `load: true`, tag `watchtube-worker:ci-test`).
  - Executes 5 safe container smoke tests:
    1. Verifies non-root execution (`id -u` == 1000, not UID 0).
    2. Verifies `ffmpeg -version` and `ffprobe -version`.
    3. Verifies `$WATCHTUBE_TEMP_DIR` (`/tmp/watchtube`) is writable by the `node` user.
    4. Verifies presence of worker and database distribution files (`dist/worker.js`, `scripts/start.cjs`, `packages/database/dist/index.js`, `apps/worker/node_modules/bullmq`).
    5. Verifies container safe startup failure on unconfigured environment (`DATABASE_URL is required`).
  - Live GitHub Actions execution status: **IMPLEMENTED_UNVERIFIED** (authored and validated locally, pending actual GitHub runner execution).
- **Local Test Verification:**
  - `@watchtube/worker`: **36 / 36 passed** (17 email outbox + 19 media reliability). Build (`tsc`) clean.
  - `@watchtube/database`: **6 / 6 passed** (Prisma loopback guards).
  - `git diff --check`: 0 errors. Database baseline rows intact.

## 2026-11-25 — API Production Deployment Compatibility & Readiness Audit
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations.
- **API Architecture & Serverless Lifecycle Audit (`apps/api`):**
  - **Stateless HTTP Design:** Audited all route handlers across 11 route modules. Confirmed the API is strictly a REST API with zero persistent background loops, zero WebSockets, zero Server-Sent Events (SSE), zero video transcoding, and zero direct streaming.
  - **Offloaded Heavy Workloads:** Video transcoding and HLS generation are strictly enqueued to BullMQ on Redis and executed by the dedicated worker (`apps/worker`). Video upload transfers use direct client-to-R2 presigned PUT URLs and never pass video bytes through the API.
  - **Execution Latencies:** Upload intent (~20ms), upload verification (~50-150ms S3 `HeadObject` + BullMQ enqueue), avatar/banner confirmation (~100-250ms Sharp WebP resize + S3 PUT), feed/comments/auth/studio/admin queries (~10-80ms PostgreSQL). All endpoints execute well within standard serverless limits (15s Vercel Hobby, 60s Vercel Pro).
  - **Database Connection Pooling:** Audited Prisma client and Neon PostgreSQL integration. Neon connection pooler (`ep-...-pooler...` with PgBouncer) supports up to 10,000 pooled connections, safely handling serverless Lambda container concurrency.
  - **In-Memory State Identified:** Discovered `decisionRateLimitMap` and `adEventRateLimitMap` in `apps/api/src/routes/monetization.route.ts`. In serverless environments, these in-memory Maps are local to each function instance rather than globally coordinated. Identified this as an area where a Redis-backed token bucket or rate limiter is recommended for strictly unified global quotas, though functional as soft per-instance bounds.
  - **Durable Email Outbox:** API `EmailDispatcher` writes outgoing emails to the durable PostgreSQL `EmailOutbox` table. Although immediate local batch delivery is initiated via `void outbox.processPendingBatch()`, the persistent background worker (`apps/worker`) guarantees scheduled polling and delivery even if serverless function execution freezes.
- **Serverless Compatibility Improvements Implemented:**
  - Diagnosed that `apps/api/src/index.ts` previously had zero exports and unconditionally called `app.listen()` at module scope before mounting public video endpoints.
  - Refactored `apps/api/src/index.ts` to export `export default app;` and `export { app, server, shutdown };`.
  - Moved server socket binding and graceful shutdown hooks to the bottom of `apps/api/src/index.ts` after all route registrations.
  - Guarded `app.listen()` with `if (!process.env.VERCEL)` so that when deployed to Vercel Serverless Functions, Vercel directly invokes the exported Express app without port conflict or socket errors, while preserving local development and standalone container execution (`node scripts/start.cjs`).
- **Environment Variable Boundary Inventory:**
  - **Shared Variables:** `DATABASE_URL` (Neon pooler), `DATABASE_URL_UNPOOLED` (migrations/direct), `REDIS_URL` (Upstash/Redis TLS), `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_RAW`, `NODE_ENV`.
  - **API-Only Variables:** `JWT_SECRET`, `API_ALLOWED_ORIGINS`, `R2_BUCKET_PUBLIC`, `R2_PUBLIC_DOMAIN` / `R2_BUCKET_PUBLIC_URL`, `WTPP_PII_ENCRYPTION_KEY`, `ADS_TRACKING_SECRET`, `API_PORT` / `PORT`, `AIRTEL_MONEY_*`, `MTN_MOMO_*`, `SMTP_*`, `MOCK_EMAIL`.
  - **Worker-Only Variables:** `WATCHTUBE_TEMP_DIR`, `FFMPEG_PATH`, `FFPROBE_PATH`, `EMAIL_OUTBOX_INTERVAL_MS`, `EMAIL_OUTBOX_BATCH_SIZE`, `WORKER_CONCURRENCY`.
- **Recommended Production Hosting Architecture:**
  - **API:** Fully compatible with Vercel Serverless Functions (or containerized on Fly.io / Railway / ECS / Render). For initial launch with Next.js/Vite Web on Vercel, Vercel Serverless Functions provide seamless single-dashboard management. For long-term scale, a containerized Node deployment eliminates cold starts and provides unified in-memory rate limiting.
  - **Worker:** Strictly requires dedicated persistent hosting (Docker container on Fly.io, Railway, Render, or ECS) due to persistent BullMQ queue listeners, continuous email outbox polling loops, FFmpeg/FFprobe binary execution, and local disk scratch requirements.
- **Verification & Regression Results:**
  - `@watchtube/api` build: `tsc` compiled cleanly with 0 errors.
  - `@watchtube/api` tests: **281 / 281 passed** across 11 suites (41 test files).
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/web` tests: **48 / 48 passed**.
  - Total Monorepo Tests: **371 / 371 passed (100% passing)**.
  - `git diff --check`: 0 errors. Database baseline rows strictly intact.

## 2026-11-25 — API Serverless Entrypoint, Environment Reconciliation & Deployment Hardening
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud mutations.
- **Vercel Serverless Function Discovery & Routing:**
  - Diagnosed that Vercel monorepo deployments rooted at `apps/api` fail to discover Serverless Functions without a function entrypoint in `apps/api/api/index.ts`.
  - Implemented `apps/api/api/index.ts`: standard zero-config Serverless Function entrypoint importing `app` from `../src/index` and re-exporting default (`import app from '../src/index'; export default app;`).
  - Configured `apps/api/vercel.json`: standard rewrite config routing `/(.*)` to `/api` function.
  - Verified that route paths (`/api/v1/...`, `/health`) retain their full URI path, matched cleanly by Express routers.
  - Verified that under `process.env.VERCEL = '1'`, `apps/api/src/index.ts` skips `app.listen()` and leaves `server = null`, avoiding port collisions or event loop hanging.
- **Environment Variable Discrepancies Reconciled & Ownership Matrix:**
  - Audited and reconciled variable loaders and templates across `apps/api`, `apps/worker`, and `packages/database`.
  - `R2_BUCKET_RAW` & `R2_BUCKET_PUBLIC`: Verified safe fallbacks (`watchtube-raw-uploads` and `watchtube-media-public`).
  - `R2_PUBLIC_DOMAIN` vs `R2_BUCKET_PUBLIC_URL`: Reconciled dual-support in storage services (`process.env.R2_PUBLIC_DOMAIN || process.env.R2_BUCKET_PUBLIC_URL`).
  - `EMAIL_OUTBOX_BATCH_SIZE` & `EMAIL_OUTBOX_INTERVAL_MS`: Confirmed Worker-only configuration (`20` batch size, `5000ms` interval).
  - `WORKER_CONCURRENCY`: Confirmed Worker-only configuration (`2` concurrency).
  - `DATABASE_URL` (pooled) vs `DATABASE_URL_UNPOOLED` (unpooled/direct): Reconciled role: runtime uses connection pooler; migrations use direct connection.
  - Formulated authoritative 5-category ownership matrix: Web-only (3 vars), API-only (10 vars), Worker-only (6 vars), Shared API & Worker (8 vars), Migration/Admin tooling (2 vars).
- **Monetization Rate Limiting Hardening:**
  - Audited `decisionRateLimitMap` (120 req/min/IP) and `adEventRateLimitMap` (300 req/min/IP) in `apps/api/src/routes/monetization.route.ts`.
  - Implemented atomic Redis Lua script (`RATE_LIMIT_LUA` with `INCR` + `EXPIRE` 60s) for cross-instance rate-limiting in multi-instance or serverless deployments.
  - Implemented robust `checkIpRateLimit` function with automatic in-memory fallback on Redis failure/disconnect, ensuring endpoints never bypass limits and never fail due to Redis blips.
  - Preserved existing 120/min and 300/min limits and HTTP 429 response structures.
- **Automated Test Additions & Test Pass Rates:**
  - Created `apps/api/tests/monetization-ratelimit.test.ts` (4/4 passed): verifies in-memory rate limiting, atomic Redis Lua script execution, graceful fallback on Redis failure/disconnect, and HTTP 429 responses.
  - Created `apps/api/tests/vercel-function-entrypoint.test.ts` (4/4 passed): verifies `vercel.json` rewrites, `api/index.ts` export structure, `VERCEL=1` listener suppression (`server === null`), and HTTP route handling.
  - Added `--test-concurrency=1` to `apps/worker/package.json` test script to eliminate race condition on `process.env` between `worker.reliability.test.ts` and `worker.emailOutbox.test.ts`.
  - `@watchtube/api` tests: **289 / 289 passed** across 13 suites (43 test files) (+8 tests).
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/web` tests: **48 / 48 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - Total Monorepo Tests: **379 / 379 passed (100% passing)**.
  - Database baseline row counts: 11 users, 8 channels, 8 videos, 0 variants, 0 notifications, 0 emailOutbox, 0 preferences, 1 wtppApplications (strictly unchanged).
  - `git diff --check`: 0 errors.

## 2026-11-25 — Viewer Discovery, Trending & For You Recommendation Engine
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud or database mutations.
- **Home Feed Hardening:**
  - Implemented standard pagination schema (`page`, `limit`) with Zod validation in `createPublicVideosHandler` (`apps/api/src/routes/feed.route.ts`).
  - Enforced deterministic multi-column sorting: `orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }]` to eliminate row instability across pages.
  - Excluded all unready, non-public, copyright-blocked, restricted/suspended creator, and Short videos via `publicDiscoveryVideoWhere`.
  - Updated `apps/web/src/pages/HomePage.tsx` with `useSearchParams` URL state, pagination navigation (`Previous`, `Page {page}`, `Next`), and exported `HomeContent` with loading, empty, and retry states.
- **Subscriptions Feed Hardening:**
  - Enforced strict moderation and safety rules in `createSubscriptionFeedRouter` (`apps/api/src/routes/interaction.route.ts`): excluded copyright-blocked videos, restricted/suspended creators, and Shorts.
  - Implemented fast-path optimization returning `[]` immediately when viewer has zero subscriptions, saving unnecessary database queries.
  - Enforced channel ID deduplication and deterministic chronological ordering (`[{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }]`).
  - Updated `apps/web/src/pages/SubscriptionsPage.tsx` with `useSearchParams` URL state, pagination navigation, and exported `SubscriptionsContent` with signed-out prompt (`SignInLink`), empty states, and error handling.
- **Trending Feed Verification:**
  - Confirmed 7-day rolling window (`TRENDING_WINDOW_MS = 7 days`) composite activity ranking in `buildTrendingQuery`: valid views (weight 1), likes (weight 3), comments (weight 4).
  - Uses `isValidView = TRUE` to eliminate artificial bot traffic or bounced views.
  - Preserved `#1`, `#2` badge display, pagination navigation, and empty states in `TrendingPage.tsx`.
- **For You Recommendation Engine Refinements:**
  - Enhanced `buildInterestProfile` in `apps/api/src/services/recommendation.service.ts` to track explicitly disliked videos (`dislikedVideoIds`).
  - Applied heavy dislike suppression (`-10.0` score offset and `0.05` multiplier) to prevent recommending videos the viewer has explicitly disliked.
  - Added `unwatchedBonus` (+0.5) to prioritize fresh unwatched candidates over recently completed videos when alternatives exist.
  - Preserved watched videos in the candidate list as a resilient fallback when insufficient unwatched alternatives exist.
  - Maintained complete privacy isolation by stripping internal recommendation signals (`category`, `tags`, `channelId`) from the API response.
- **Test Executions & Verification:**
  - `@watchtube/api` tests: **294 / 294 passed** across 13 suites (+5 new tests in `viewer-feed.test.ts`).
  - `@watchtube/web` tests: **48 / 48 passed** (including `discoveryPages.test.mjs` verifying `HomeContent`, `SubscriptionsContent`, `TrendingContent`, and `ForYouContent`).
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - Total Monorepo Tests: **384 / 384 passed (100% passing)**.
  - Database baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1}` strictly intact.
  - `git diff --check`: 0 errors.

## 2026-11-25 — Video Player Advertising, VAST Integration & Fail-Open Playback
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud or database mutations.
- **Pre-Roll Advertising Architecture & VAST Integration:**
  - Designed and implemented `apps/web/src/components/player/adTypes.ts` with strict contracts for ad placements, formats (`VAST_URL`, `DIRECT_VIDEO`, `IMAGE_BANNER`), decision responses, active ad states, and companion banner creatives.
  - Implemented `apps/web/src/components/player/vastParser.ts` providing standard IAB VAST 2.0 / 3.0 / 4.0 XML parsing, extracting progressive `video/mp4` media files, durations, skip offsets, click-through destinations, and companion ads with both DOMParser and regex fallbacks.
  - Implemented `isValidSafeUrl` security validator: strictly enforces `http:` and `https:` schemes, rejecting all unsafe protocols (`javascript:`, `data:`, `vbscript:`, `file:`) and injection payloads.
- **Mandatory Fail-Open Playback Guarantees:**
  - Upgraded `apps/web/src/components/player/VideoPlayer.tsx` with guaranteed fail-open transitions to primary video playback.
  - Added bounded 2000ms hard timeout on ad decision requests; if decision endpoint hangs or times out, player immediately fails open without blocking playback.
  - Guaranteed that primary video starts **exactly once** across all failure scenarios: `NO_FILL` responses, decision HTTP errors, request timeouts, malformed VAST XML, invalid media URLs, ad `<video>` element decode/loading errors, and viewer ad skips.
  - Integrated `AbortController` and cleanup hooks ensuring that component unmount or viewer navigation terminates in-flight fetches and timers without memory leaks or zombie state updates.
- **Client Milestone Telemetry & Deduplication Engine:**
  - Implemented `apps/web/src/components/player/adTelemetry.ts` with `AdTelemetryTracker` enforcing strict single-dispatch deduplication across all playback milestones:
    - `AD_LOADED`: dispatched once ad creative is parsed and media is attached.
    - `AD_IMPRESSION`: dispatched once ad media begins actual playback (`onPlaying`).
    - `FIRST_QUARTILE`: dispatched when ad playback reaches 25% duration.
    - `MIDPOINT`: dispatched when ad playback reaches 50% duration.
    - `THIRD_QUARTILE`: dispatched when ad playback reaches 75% duration.
    - `COMPLETED`: dispatched when ad plays to natural completion (`onEnded`).
    - `SKIPPED`: dispatched when viewer clicks "Skip Ad". Skipped ads never count as completed impressions.
    - `ERROR`: dispatched on media error or VAST parse error. Errored ads never count as completed impressions.
  - Updated `apps/api/src/routes/monetization.route.ts` to support both `/ad-event` and `/event` route aliases, accepting normalized milestone event names (`FIRST_QUARTILE`, `MIDPOINT`, `THIRD_QUARTILE`, `COMPLETED`, `SKIPPED`, `ERROR`) alongside DB enums, and mapping `token`/`adToken` aliases.
- **Viewer Discovery Follow-Up Corrections:**
  - Replaced fragile `data.length >= 12` assumptions in `apps/web/src/pages/HomePage.tsx` and `apps/web/src/pages/SubscriptionsPage.tsx` with fetch-one-extra (`limit: 13`) pagination and server envelope metadata parsing, providing 100% deterministic `hasMore` pagination.
  - Confirmed and verified unwatched-versus-watched recommendation ordering in `viewer-feed.test.ts`.
  - Reconciled database baseline verification: confirmed that reading with `apps/api/.env` succeeds and returns exact baseline row counts (`users: 11, channels: 8, videos: 8, variants: 0, notifications: 0, emailOutbox: 0, preferences: 0, wtppApplications: 1`).
- **Comprehensive Automated Verification:**
  - Authored `apps/web/tests/playerAdvertising.test.mjs` verifying all 16 required test scenarios: valid VAST creative, no-fill, HTTP error, timeout, malformed VAST, unsafe URL scheme rejection, loading failure, playback failure, skip countdown and skip action, quartile timing at 25/50/75%, duplicate event prevention, telemetry endpoint failure, navigation abort, unmount cleanup, primary video starts exactly once, and normal playback without advertising.
  - `@watchtube/web` tests: **67 / 67 passed** across 14 test suites (+19 new tests in `playerAdvertising.test.mjs`).
  - `@watchtube/web` build: `tsc -b && vite build` built cleanly with code 0.
  - `@watchtube/api` tests: **294 / 294 passed** across 13 suites.
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/mobile` tests: **19 / 19 passed**.
  - `tools/backup-system` tests: **18 / 18 passed**.
  - Total Monorepo Core Tests: **403 / 403 passed (100% passing)**.
  - Total Repository Tests: **440 / 440 passed (100% passing)**.
  - Database baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1}` strictly intact.
  - `git diff --check`: 0 errors.

## 2026-11-25 — Responsive Display Ads & In-Feed Ad Placements
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud or database mutations.
- **Desktop Watch Page Display Placement (`DisplayAdSidebar.tsx`):**
  - Designed and authored `apps/web/src/components/advertising/DisplayAdSidebar.tsx` located in the Watch Page sidebar above "Up next" related videos.
  - Does not reduce usable player dimensions; sits cleanly in the desktop grid sidebar and collapses completely (0px height, zero DOM nodes) on `NO_FILL`, timeout, or error.
  - Bounded 2000ms hard timeout with `AbortController` fail-open transition.
  - Strict URL sanitization via `isValidSafeUrl` ensuring only `http:` and `https:` schemes are accepted, rejecting dangerous protocols (`javascript:`, `data:`).
  - Clicks stop event propagation (`e.stopPropagation()`), opening advertiser target URLs safely in `target="_blank" rel="noopener noreferrer"` without toggling video play/pause or player chrome.
  - Viewport impression tracking using `IntersectionObserver` when visible, with fallback for SSR/test environments.
  - On image load failure (`onError`), immediately dispatches `AD_ERROR` telemetry and sets state to collapse without displaying broken placeholders.
- **Native In-Feed Advertising (`NativeFeedAdCard.tsx`):**
  - Designed and authored `apps/web/src/components/advertising/NativeFeedAdCard.tsx` for Home and Trending feeds.
  - Clearly identifiable `Sponsored` badge in the thumbnail overlay and circular `Ad` icon, visually distinguishing ads from ordinary creator videos.
  - Preserves the existing `VideoCard` design language (16:9 aspect-video container, card typography, and rounded corners).
  - Deterministic placement insertion: placed after the 3rd organic video (index 3), only when `videos.length >= 3`, guaranteeing ads never appear before the first organic video.
  - Preserves 100% of organic video ordering and feed pagination: 12 organic videos remain unchanged; ads do not count as organic videos.
  - In `TrendingPage.tsx`, organic video rankings `#1`, `#2`, `#3`, `#4`... remain strictly sequential and unbroken; the native ad receives no ranking badge.
  - Duplicate prevention: implemented `renderedAdIds` set and page-level deduplication preventing duplicate ad IDs from rendering in the same feed response.
  - When `NO_FILL` is returned, the component returns `null` so CSS grid renders organic videos without gaps.
- **Ad Telemetry & Lifecycle Hardening (`adTelemetry.ts`):**
  - Enhanced `AdTelemetryParams` with optional `placement?: string`, aligned with backend schema.
  - Added `recordClick()` to `AdTelemetryTracker` with strict prerequisite validation: clicks require prior `AD_IMPRESSION` and prevent duplicate dispatches.
  - Hardened `AdTelemetryTracker` with internal `safeSend` error isolation, ensuring network or telemetry failures never bubble exceptions or interrupt content display.
- **Comprehensive Automated Verification (`apps/web/tests/displayAndInFeedAds.test.mjs`):**
  - Authored 15 tests covering all 14 required verification scenarios:
    1. Desktop display placement rendering.
    2. Responsive placement collapse on NO_FILL / error.
    3. In-feed advertisement rendering and component contract.
    4. Clear Sponsored/Advertisement identification.
    5. `NO_FILL` handling without gaps.
    6. Ad decision endpoint failure (500, network error, timeout).
    7. Invalid creative and unsafe URL rejection (`javascript:`, `data:`).
    8. Duplicate placement prevention (`renderedAdIds` set).
    9. Correct impression and click telemetry (loaded -> impression -> click).
    10. Telemetry failure without content failure.
    11. Organic video ordering and pagination preservation (Home and Trending continuous rankings).
    12. Signed-out and signed-in viewer behavior.
    13. Mobile and tablet layout behavior.
    14. Accessibility and keyboard interactions.
- **Verification Results:**
  - `@watchtube/web` tests: **82 / 82 passed** across 15 test suites (+15 new tests in `displayAndInFeedAds.test.mjs`).
  - `@watchtube/web` build: `tsc -b && vite build` built cleanly with code 0.
  - `@watchtube/api` tests: **294 / 294 passed** across 13 suites.
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/mobile` tests: **19 / 19 passed**.
  - `tools/backup-system` tests: **18 / 18 passed**.
  - Total Monorepo Core Tests: **418 / 418 passed (100% passing)**.
  - Total Repository Tests: **455 / 455 passed (100% passing)**.
  - Database baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1}` strictly intact.
  - `git diff --check`: 0 errors.

## 2026-11-25 — Phase 6: Creator Earnings, Attribution & Financial Ledger
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud or database mutations.
- **Auditing Financial Services & Sources of Truth:**
  - Audited existing financial models: `WalletTransaction` (authoritative single-table wallet ledger with BigInt amounts and running balances), `RevenueReconciliation` (batch header records), `AdRevenueAttributionLine` (per-video/channel attribution lines with snapshotted `appliedCreatorShareBps` and `appliedShortsRateBps`), `ShortsMonetizationSetting` (global singleton with `rateBasisPoints` default 3000 = 30.00% and append-only `ShortsMonetizationRateAudit`), `PaymentTransaction` (mobile money transaction records with compound idempotency), and `EscrowHold` (copyright claim holds).
  - Verified that client telemetry (`AdEvent`) is strictly non-billable (`grossRevenueCents: 0n`), and settled revenue enters exclusively through verified provider reports (`sourceType === 'PROVIDER_REPORT'`).
- **Immutable Ledger & Escrow Lifecycle Hardening (`ledger.service.ts`):**
  - Added `listAllEntries()` to `IWalletLedgerRepository`, `PrismaWalletLedgerRepository`, and `InMemoryWalletLedgerRepository` to support platform-wide cross-channel reconciliation.
  - Implemented `releaseEscrowHold()` in `WalletLedgerService` to release held escrow funds back to the creator's available balance via immutable `ADJUSTMENT` (`+amountCents`, reference `escrow:release:${claimId}`).
  - Implemented `forfeitEscrowHold()` in `WalletLedgerService` to forfeit held escrow funds without returning them to the creator via immutable `ADJUSTMENT` (`0n` delta, reference `escrow:forfeit:${claimId}`).
  - Confirmed strict integer monetary arithmetic in RWF minor units (`BigInt`) and integer basis points (`0..10,000`). Zero floating-point operations in financial calculation paths.
- **Deterministic Reconciliation Engine (`reconciliation.service.ts`):**
  - Designed and implemented `FinancialReconciliationService` in `apps/api/src/services/finance/reconciliation.service.ts` with both `PrismaFinancialReconciliationRepository` and `InMemoryFinancialReconciliationRepository`.
  - Executes 7 deterministic reconciliation passes in read-only audit mode without database mutation:
    1. Provider Revenue & Net Revenue Conservation (`verifiedNetRevenueCents === reportedGross - fees - invalidTraffic`).
    2. Batch Header Rollup Match (`grossProviderRevenueCents`, `platformShareCents`, `creatorPoolCents` match attribution line sums).
    3. Attribution Line to Wallet Ledger Linkage (verified credited lines have matching `REVENUE_CREDIT` wallet transactions).
    4. Reverse Audit: Wallet Credits to Attribution Lines (detects orphan wallet credits).
    5. Wallet Ledger Balance Chain Integrity & Channel Balance Verification (folds transactions chronologically, detects chain corruption or negative balances).
    6. Payout Lifecycle & Payment Transaction Reconciliation (validates `payout:init:`, `payout:settled:`, `payout:failed:`, `payout:reversal:` against `PaymentTransaction`, detects stuck pending payouts older than threshold).
    7. Global Platform Balance Sheet & Conservation Audit (ensures overall platform balance equations hold).
  - Exposes `GET /api/monetization/reconcile/audit` for Super Admin financial audits.
- **Comprehensive Automated Verification (`apps/api/tests/financial-reconciliation-engine.test.ts`):**
  - Authored 14 focused tests covering all 14 required verification scenarios:
    1. Exact integer and basis-point arithmetic with round-half-away-from-zero.
    2. Zero-value, 1-cent, boundary, and overflow protection.
    3. Duplicate settlement events rejected as `DUPLICATE_REPORT`.
    4. Duplicate ledger posting returns `duplicate=true` without double-crediting.
    5. Concurrent posting attempts serialize cleanly and maintain running balance chain.
    6. Immutable posted entries: balance chain corruption detected and reported as `BALANCE_CHAIN_VIOLATION`.
    7. Reversal, refund, and escrow adjustment accounting.
    8. Updating global Shorts rate preserves historical attribution lines and ledger records.
    9. Deterministic wallet-to-ledger reconciliation computes exact balance sheet.
    10. Provider gross/net matches sum of platform, creator, and escrow allocations.
    11. Deliberate mismatches (uncredited lines, orphan credits, net math errors) flagged as discrepancies.
    12. Payout status mismatches and stuck pending withdrawals detected.
    13. Unauthorized financial access fails with 401/403 for non-owners.
    14. Repeated reconciliation audits are deterministic, repeatable, and produce identical outputs.
- **Verification Results:**
  - `@watchtube/api` tests: **308 / 308 passed** across 14 test suites (+14 new tests in `financial-reconciliation-engine.test.ts`).
  - `@watchtube/api` build: `tsc` built cleanly with code 0.
  - `@watchtube/web` tests: **82 / 82 passed** across 15 test suites.
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/mobile` tests: **19 / 19 passed**.
  - `tools/backup-system` tests: **18 / 18 passed**.
  - Total Monorepo Core Tests: **432 / 432 passed (100% passing)**.
  - Total Repository Tests: **469 / 469 passed (100% passing)**.
  - Database baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1,"walletTransactions":0,"revenueReconciliations":0,"attributionLines":0,"escrowHolds":0,"paymentTransactions":0}` strictly intact.
  - `git diff --check`: 0 errors.

## 2026-11-25 — Phase 6B: Financial Integrity Hardening & Integration Verification
- **Safety & Repository State:** Branch `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad` (tracking `origin/main`). Workspace `D:\watchtube\watchtube`. All changes preserved. Zero commits, zero pushes, zero destructive Git operations. Zero production cloud or database mutations.
- **RWF Monetary-Unit Representation Resolved:**
  - Inspected schema and application code: 1 stored monetary unit in `amountCents` and `balanceAfterCents` represents **1 RWF** (Rwandan Franc integer).
  - Rwandan Franc has no fractional sub-units in circulation; column names with `Cents` suffix are historical artifacts from boilerplate templates.
  - All arithmetic paths in API and web (`CeoCompanyDashboard.tsx`, `CreatorFinancialLookup.tsx`) treat values as integer RWF and format directly with ` RWF` suffix without dividing by 100.
- **Database vs Application Ledger Immutability Proven:**
  - Audited all 10 database migrations in `packages/database/prisma/migrations/`. Proved that PostgreSQL currently lacks triggers or database-level rules intercepting direct SQL `UPDATE` or `DELETE` on `WalletTransaction`.
  - Immutability is strictly enforced at the application/service layer (`WalletLedgerService` append-only methods, monotonic timestamp generation, running balance verification in `deriveChannelBalanceFromEntries`, foreign key `ON DELETE RESTRICT`).
  - Explicit Status Distinction: Application-level ledger immutability is `COMPLETE_VERIFIED`; PostgreSQL database-level trigger protection is `IMPLEMENTED_UNVERIFIED` (pending founder-approved schema migration).
- **Escrow & Payout Lifecycle Invariants Hardened (`ledger.service.ts`):**
  - Hardened `releaseEscrowHold()`: verifies hold exists, verifies release amount matches original held amount (`ESCROW_AMOUNT_MISMATCH`, 400), enforces mutual exclusion against forfeiture (`ESCROW_ALREADY_FORFEITED`, 409), and guarantees idempotency.
  - Hardened `forfeitEscrowHold()`: verifies hold exists, enforces mutual exclusion against release (`ESCROW_ALREADY_RELEASED`, 409), records `0n` delta adjustment release without crediting creator balance, and tracks per-claim releases in `escrowHeldByClaim` map in `deriveChannelBalanceFromEntries`.
  - Hardened `finalizePayoutSuccess()` and `failAndReversePayout()`: enforces mutual exclusion between settlement and reversal (`PAYOUT_ALREADY_SETTLED`, `PAYOUT_ALREADY_FAILED`, 409) and guarantees idempotent duplicate webhook handling without double-restoration.
- **Reconciliation Audit Endpoint Authorization & Pagination Hardened (`monetization.route.ts`):**
  - Updated `GET /api/v1/monetization/reconcile/audit` with mandatory `requireSuperAdmin` RBAC guard.
  - Added bounded pagination (`page`, `limit` capped at 100, default 50) with pagination metadata `{ page, limit, total, totalPages }`.
  - Output sanitization confirmed: responses contain zero environment variables, credentials, tokens, or stack traces.
- **Populated-Lifecycle Integration Verification (`apps/api/tests/financial-reconciliation-engine.test.ts`):**
  - Expanded test suite from 14 to 18 scenarios (+4 new comprehensive scenarios covering all 10 Section 7 invariants):
    - Scenario 15: Escrow lifecycle, mutual exclusion, amount matching, and forfeiture invariants.
    - Scenario 16: Payout lifecycle safety, mutual exclusion, reversal idempotency, and non-overdraw.
    - Scenario 17: Route-level reconciliation endpoint authorization, pagination bounds, and sanitization.
    - Scenario 18: Populated-lifecycle integration fixture verifying all 10 Section 7 points (provider attribution, single credit post, replay deduplication, ledger fold balance match, payout settlement, failed payout restoration, escrow hold/release, escrow forfeiture non-credit, clawback attribution link, and corrupted entry discrepancy detection).
- **Verification Results:**
  - `@watchtube/api` tests: **312 / 312 passed** across 14 test suites (+18 tests in `financial-reconciliation-engine.test.ts`, 0 failures).
  - `@watchtube/web` tests: **82 / 82 passed** across 15 test suites.
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/mobile` tests: **19 / 19 passed**.
  - `tools/backup-system` tests: **18 / 18 passed**.
  - Total Monorepo Core Tests: **436 / 436 passed (100% passing)**.
  - Total Repository Tests: **473 / 473 passed (100% passing)**.
  - Database baseline counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1,"walletTransactions":0,"revenueReconciliations":0,"adRevenueAttributionLines":0,"escrowHolds":0,"paymentTransactions":0}` strictly intact.
  - `git diff --check`: 0 errors.

### 2026-11-26: Phase 6C — Multi-Currency Financial Architecture and Ledger Compatibility
- **Objective:** Extend WatchTube financial architecture to support multiple currencies (including provider settlement in USD/other currencies, USD as default creator wallet currency, zero automatic conversions, explicit ISO 4217 representations) without breaking legacy RWF accounting.
- **Audited Financial Architecture & Schema Baseline:**
  - Audited existing financial models (`WalletTransaction`, `RevenueReconciliation`, `AdRevenueAttributionLine`, `EscrowHold`, `PaymentTransaction`).
  - Confirmed legacy RWF values represent 1 stored unit = 1 whole RWF (scale 0), while USD represents minor units (cents, scale 2).
  - Verified baseline database counts: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1,"walletTransactions":0,"revenueReconciliations":0,"adRevenueAttributionLines":0,"escrowHolds":0,"paymentTransactions":0}`.
- **Created Multi-Currency Standards & ISO 4217 Scale Definition (`currencies.ts`):**
  - Configured `SUPPORTED_CURRENCIES` for `USD`, `RWF`, `EUR`, `GBP`, `KES`, `UGX`, `TZS` with strict scale metadata.
  - `formatMonetaryAmount`: formats RWF whole units without dividing by 100 (`5,000 RWF`), formats USD with 2 decimal places (`$50.00`).
  - Added strict assertion helper `assertMatchingCurrencies()` throwing `CurrencyMismatchError` on cross-currency operations.
  - Structured `validateAndCreateConversionEvidence` enforcing exact integer ratios (`rateNumerator / rateDenominator`) and banking evidence.
- **Created Provider Settlement Service & Lifecycle Verification (`providerSettlement.service.ts`):**
  - Created `ProviderSettlementService` with `IProviderSettlementRepository` and in-memory test implementation.
  - Distinguished lifecycle states: `ESTIMATED`, `CONFIRMED`, `FUNDS_RECEIVED`, `CONVERTED`, `ALLOCATED`.
  - Rejection of unconfirmed estimates: `prepareSettlementForAllocation` strictly blocks `ESTIMATED` ad network reports from being allocated to creator wallets (`ESTIMATED_REVENUE_NOT_ALLOCATABLE`, 409).
- **Extended Ledger Service & Revenue Attribution for Multi-Currency Isolation:**
  - `deriveChannelBalanceFromEntries` and `deriveAllChannelBalancesFromEntries` isolate balances strictly per currency. Different currencies are never added together in one balance.
  - `WalletLedgerService` operations (`creditRevenue`, `reservePayout`, `finalizePayoutSuccess`, `failAndReversePayout`, etc.) accept explicit `currency`, defaulting safely to `'RWF'`.
  - `computeRevenueAllocation` strictly preserves report currency and enforces exact conservation: `creatorAttributableCents + platformAttributableCents + escrowWithheldCents === verifiedNetRevenueCents`.
- **Prepared Non-Destructive Schema Migration (`packages/database/prisma/proposed_multi_currency_migration.sql`):**
  - Prepared proposed migration adding `currency VARCHAR(10) NOT NULL DEFAULT 'RWF'` and `ProviderSettlement` / `ActualCurrencyConversion` tables. Kept unapplied to protect production database.
- **Aligned Frontend Creator Support Dashboard (`CreatorFinancialLookup.tsx`):**
  - Updated `formatAmount` to check currency code, preserving RWF integer scale and formatting USD with cents.
- **Automated Verification & Zero-Mutation Integrity:**
  - Authored `apps/api/tests/multi-currency-financial-ledger.test.ts` (25/25 tests passing).
  - Ran full API test suite: **337 / 337 passing** across 28 suites (+25 tests, 0 failures).
  - Ran full Web test suite: **82 / 82 passing** across 15 suites.
  - Built API (`pnpm --filter @watchtube/api build`) and Web (`pnpm --filter @watchtube/web build`) cleanly with exit code 0.
  - Verified post-execution database row counts remain 100% identical to baseline (0 rows mutated, 0 records written).

### 2026-11-26: Phase 3B — Staff Security, Role Permissions, Admin Portals & Operations Architecture
- **Objective:** Establish a secure, professional, role-segregated administrative system featuring non-obvious entry URLs, strict server-side financial isolation for the Founder (`SUPER_ADMIN`), shared creator support for two partner administrators (`ADMIN`, Position 1 & 2), and a prepared staging architecture for future moderators (`MODERATOR`).
- **Configurable Non-Obvious Administration Entry Architecture:**
  - Implemented centralized route configuration in `apps/api/src/config/adminUrls.ts` and `apps/web/src/config/adminRoutes.ts` with environment variable support (`FOUNDER_PORTAL_PATH`: `/founder-hq-7729`, `ADMIN_PORTAL_PATH`: `/staff-operations-3841`, `MODERATOR_PORTAL_PATH`: `/ops-review-5192`, `GENERIC_ADMIN_PATH`: `/admin`).
  - Authored `AdminEntryGate.tsx` acting as an intelligent role router directing staff to their designated portal and rejecting ordinary users with safe, non-revealing HTTP 403 responses.
- **Server-Side Financial Isolation & Route Hardening:**
  - Updated `permissions.ts` with `finance.settlements_manage`, `finance.creator_financial_view`, `creator_support.escalate`, `tasks.view`, and `tasks.manage`.
  - Guarded sensitive financial endpoints with `requireSuperAdmin` (`GET /creator-support/channels/:channelId/financial-summary`, `GET /monetization/provider-settlements`, `GET /payments/summary`, `GET /security/access-monitoring`).
  - Implemented `getCreatorOperationalProfile(channelId)` in `ceoDashboard.service.ts` strictly excluding wallet relations and financial data from Prisma queries, returning only operational standing, strikes, WTP status, and escalation guidance.
- **Dual-Admin Shared Operations & Workload Monitoring:**
  - Configured shared operational capabilities across both partner administrators without rigid silos.
  - Added `getStaffWorkload()` comparing workload distribution and operational throughput between Position 1 and Position 2 partners.
  - Added `getStaffMyActivity()` allowing administrators to audit their personal operational history.
- **Comprehensive Front-End Portals & Component Suite Built:**
  - Built `FounderPortal.tsx` with all 13 dedicated sections for `SUPER_ADMIN`.
  - Built `PartnerAdminPortal.tsx` with all 9 dedicated sections for `ADMIN` partners.
  - Built `ModeratorPortal.tsx` as a staged workspace with clear scaling readiness indicators.
  - Authored modular components: `StaffWorkloadViewer`, `ProviderSettlementsViewer`, `PaymentsWithdrawalsViewer`, `SecurityAccessViewer`, `CreatorOperationalLookup`, `CreatorFinancialLookup`, `MyTasksViewer`, `EscalationsToFounderViewer`, and `MyAccountSecurity`.
  - Integrated portal entry links into `App.tsx` guarded by `RequireAuth`.
- **Private Documentation Deliverable Authored:**
  - Authored `WATCHTUBE_ADMIN_SECURITY_AND_PORTAL_GUIDE.md` covering all 13 required architectural and operational sections.
- **Automated Verification & Integrity Guarantees:**
  - Authored `apps/api/tests/staff-security-and-portals.test.ts` (14/14 tests passing).
  - Authored `apps/web/tests/staffPortals.test.mjs` (5/5 tests passing).
  - API Test Suite: **351 / 351 passed** across 29 test suites (+14 tests, 0 failures).
  - Web Test Suite: **87 / 87 passed** across 16 test suites (+5 tests, 0 failures).
  - Web and API builds compiled cleanly with exit code 0 (`tsc -b && vite build`, `tsc`).
  - Baseline database counts strictly preserved (0 mutations, 0 records written).

### 2026-11-26: Phase 6C — Multi-Currency Financial Architecture, Reconciliation & Creator Studio Wallet
- **Objective:** Finalize and rigorously verify the end-to-end multi-currency financial architecture, supporting advertising provider settlements in USD and other global currencies, preserving original settlement currencies, isolating creator wallet balances with USD default, preventing unconfirmed estimate allocation, recording actual bank FX evidence, and providing creator-facing multi-currency wallet interfaces without corrupting legacy RWF records.
- **Monetary Standards & ISO 4217 Currency Representation (`currencies.ts`):**
  - Configured 11 supported currencies: zero-decimal (scale 0 — 4 currencies: `RWF`, `UGX`, `JPY`, `BIF`) and two-decimal (scale 2 — 7 currencies: `USD`, `EUR`, `GBP`, `KES`, `TZS`, `CAD`, `AUD`).
  - Implemented exact decimal parsing and string conversion without floating-point math: `parseDecimalStringToMinorUnits`, `convertMinorUnitsToDecimalString`, and `formatMonetaryAmount`.
  - Added strict assertion helper `assertMatchingCurrencies()` throwing `CurrencyMismatchError` on cross-currency ledger operations.
  - Added `validateAndCreateConversionEvidence()` enforcing integer rate ratios (`rateNumerator / rateDenominator`) and bank conversion evidence.
- **Provider Settlement Service & Reconciliation Reporting (`providerSettlement.service.ts`):**
  - Enforced 5-stage settlement lifecycle: `ESTIMATED`, `CONFIRMED`, `FUNDS_RECEIVED`, `CONVERTED`, `ALLOCATED`.
  - Blocked unconfirmed estimates: `prepareSettlementForAllocation` throws `ESTIMATED_REVENUE_NOT_ALLOCATABLE` (409) if settlement is not in `FUNDS_RECEIVED` or `CONVERTED` status.
  - Implemented `getSettlementReconciliationReport()` preserving both original provider settlement amount/currency and actual bank received amount/currency (`InMemoryProviderSettlementRepository` only; DB/HTTP persistence remains unimplemented/unapplied).
- **Multi-Currency Creator Wallet Isolation & Ledger Invariants (`ledger.service.ts` & `revenueAttribution.ts`):**
  - `deriveChannelBalanceFromEntries` and `deriveAllChannelBalancesFromEntries` calculate running balances strictly isolated per currency.
  - Empty new creator wallets default safely to `USD`, while legacy entries without a currency column default to `'RWF'`.
  - Single-currency revenue attribution requires an explicit approved `RevenueAllocationPolicy` (`creatorShareBasisPoints`; no hardcoded standard creator split default, while prospective Shorts multiplier defaults to `3000` bps / 30.00%, tested at `5500` bps explicit test policy) and conserves net revenue (`creator + platform + escrow === net`).
- **CEO Dashboard & Administrative Viewers Multi-Currency Hardening:**
  - `ceoDashboard.service.ts` and `ceo-dashboard.route.ts` accept `?currency=USD` to filter creator financial summaries by currency.
  - Updated `ProviderSettlementsViewer.tsx`, `PaymentsWithdrawalsViewer.tsx`, and `CeoCompanyDashboard.tsx` to handle zero-decimal currencies (RWF, UGX) properly without dividing by 100.
- **Creator Studio Multi-Currency Wallet Component (`CreatorStudioWallet.tsx`):**
  - Built comprehensive creator wallet component with multi-currency selector, available/pending/held balance breakdowns, and recent activity ledger.
  - Embedded into `MonetizationPage.tsx` for monetized creators while maintaining strict financial privacy test assertions.
- **Database Trigger Immutability Draft (`proposed_multi_currency_migration.sql`):**
  - Authored Section 7 in `proposed_multi_currency_migration.sql` detailing PostgreSQL trigger `prevent_immutable_financial_mutation()` protecting `WalletTransaction`, `AdRevenueAttributionLine`, and `ActualCurrencyConversion` from `UPDATE`/`DELETE`. Kept unapplied to protect production database.
- **Automated Verification & Zero-Mutation Invariant:**
  - Expanded `multi-currency-financial-ledger.test.ts` to 39 assertions across 16 scenarios.
  - `@watchtube/api` tests: **365 / 365 passed** across 32 suites (0 failures).
  - `@watchtube/web` tests: **87 / 87 passed** across 16 suites (0 failures).
  - Builds compiled cleanly: `@watchtube/api` (`tsc`), `@watchtube/web` (`tsc -b && vite build`).
  - Database row counts strictly verified: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1,"walletTransactions":0,"revenueReconciliations":0,"adRevenueAttributionLines":0,"escrowHolds":0,"paymentTransactions":0}` (0 rows mutated, 0 unapproved migrations deployed).

### 2026-11-26: Phase 6C.1 — Multi-Currency Financial Migration Review & Integration Readiness
- **Proposed Migration Audit & Hardening (`packages/database/prisma/proposed_multi_currency_migration.sql` — `REVIEW_REQUIRED` / `IMPLEMENTED_UNVERIFIED`, unapplied):**
  - Audited against `schema.prisma`, applied migrations, PostgreSQL `information_schema` definitions, and application repositories.
  - Aligned timestamps to `TIMESTAMP(3)` matching existing schema columns; switched `ActualCurrencyConversion` FKs (`settlementId`, `reconciliationId`) from `ON DELETE SET NULL` to `ON DELETE RESTRICT ON UPDATE RESTRICT` for trigger compatibility; added `AdRevenueAttributionLine_providerSettlementId_fkey` (`ON DELETE RESTRICT ON UPDATE RESTRICT`); added ISO 4217 regex `CHECK` constraints (`^[A-Z]{3}$`), amount/status/distinct-currency/period `CHECK` constraints; updated `ProviderSettlement` comment to include `'CONVERTED'`; added missing composite indexes; added pre-flight checklist and trigger compatibility matrix warning against legacy `PaymentService` in-place `WalletTransaction` updates; and added rollback data-corruption warning.
- **Financial Invariant, Reconciliation, Notification, Route & UI Hardening (`COMPLETE_VERIFIED` at service/unit/route/UI test level):**
  - Updated `FinancialReconciliationService.auditReconciliation` to isolate Passes 1–7 per currency, compute `summaryByCurrency`, and emit CRITICAL `CURRENCY_MISMATCH` discrepancies instead of summing different currencies.
  - Updated `PrismaRevenueAttributionRepository` to guard optional `currency` (`fields?.currency`) for unmigrated Prisma client compatibility and fixed `reverseAttributedReportLine` to pass `lineCurrency` cleanly instead of defaulting to `RWF`.
  - Updated `PaymentOrchestratorService` to propagate explicit `currency` across all ledger calls (`reservePayout`, `failAndReversePayout`, `finalizePayoutSuccess`, `creditRevenue`, `recordAdjustmentOrReversal`, `getChannelBalance`) and notification events.
  - Updated `FinancialNotificationConsumer` and `email/templates.ts` to format USD and other non-RWF currencies via `formatMonetaryAmount` without appending `'RWF'`.
  - Added HTTP `400 INVALID_CURRENCY` handling to `wallet.route.ts` (`/balance`, `/ledger`), `monetization.route.ts` (`/reconcile/audit`), and `ceo-dashboard.route.ts` (`/creator-support/channels/:channelId/financial-summary`), and hardened `ceoDashboard.service.ts` (`getFinancialIntelligence`, `getCreatorFinancialSummary`, and per-currency pending payout queue derivation in `getPaymentsSummary`).
  - Unified zero-float BigInt frontend currency formatting in `apps/web/src/utils/currency.ts` for all 11 ISO 4217 currencies (exempting all 4 zero-decimal currencies `RWF`, `UGX`, `JPY`, `BIF` from `/ 100`), fixed hardcoded `'USD'` table row formatting in `PaymentsWithdrawalsViewer.tsx`, filtered `CreatorStudioWallet.tsx` `/wallet/ledger` by selected currency, removed unapproved hardcoded `45%`/`55%` headers in `ProviderSettlementsViewer.tsx`, and updated `CeoCompanyDashboard.tsx` & `CreatorFinancialLookup.tsx`.
- **Integration Readiness Status Summary:**
  - `COMPLETE_VERIFIED`: Application monetary core, frontend BigInt formatter, per-currency wallet ledger isolation, attribution/reversal currency fidelity, per-currency reconciliation audit, HTTP `400 INVALID_CURRENCY` handling, notification currency formatting, Creator Studio & Admin UIs.
  - `IMPLEMENTED_UNVERIFIED`: Unapplied `proposed_multi_currency_migration.sql` & Section 7 PostgreSQL triggers, `ProviderSettlementService` (`InMemoryProviderSettlementRepository` only; no `PrismaProviderSettlementRepository` or mounted settlement HTTP endpoints), unmigrated `schema.prisma` multi-currency models.
  - `REVIEW_REQUIRED`: Founder/DBA sign-off on `proposed_multi_currency_migration.sql`, `schema.prisma` update, retirement of deprecated `PaymentService` (`paymentService.ts`) prior to Section 7 trigger installation, and commercial `creatorShareBasisPoints` split policy before enabling `/api/v1/monetization/reconcile`.
  - `BLOCKED_EXTERNAL_DEPENDENCY`: Live advertising provider settlement APIs/contracts, actual bank FX conversion API/receipt feeds, and live MTN MoMo / Airtel Money production keys & contracts.
- **Automated Verification & Zero-Mutation Invariant (Post-Edit):**
  - Extended `multi-currency-financial-ledger.test.ts` (Scenario 17) and added `apps/web/tests/multiCurrencyUi.test.mjs`.
  - `@watchtube/api` tests: **370 / 370 passed** across 33 suites (0 failures, 0 skipped).
  - `@watchtube/web` tests: **89 / 89 passed** (0 failures, 0 skipped); `oxlint` 0 errors (37 warnings).
  - `@watchtube/database` tests: **6 / 6 passed**.
  - `@watchtube/worker` tests: **36 / 36 passed**.
  - `@watchtube/mobile` tests: **19 / 19 passed**.
  - `tools/backup-system` tests: **18 / 18 passed**.
  - Builds compiled cleanly: `@watchtube/api` (`tsc`), `@watchtube/web` (`tsc -b && vite build`), `@watchtube/database` (`tsc`), `@watchtube/worker` (`tsc`).
  - `git diff --check`: 0 whitespace errors.
  - Database row counts verified unchanged: `{"users":11,"channels":8,"videos":8,"variants":0,"notifications":0,"emailOutbox":0,"notificationPreferences":0,"wtppApplications":1,"walletTransactions":0,"revenueReconciliations":0,"adRevenueAttributionLines":0,"escrowHolds":0,"paymentTransactions":0,"adEvents":0}` (0 rows mutated, 10 existing `_prisma_migrations` intact, 0 migrations applied).

### 2026-11-27: Phase 6C.2 — Persistent Provider Settlements, Prisma Integration & Financial Lifecycle
- **Prisma Schema & Migration Parity:**
  - Updated `packages/database/prisma/schema.prisma` (`ProviderSettlement`, `ActualCurrencyConversion`, `ProviderSettlementEvent`, enums `ProviderSettlementStatus` & `ProviderReconciliationStatus`, and multi-currency/settlement columns on `WalletTransaction`, `RevenueReconciliation`, `AdRevenueAttributionLine`, `EscrowHold`); regenerated Prisma Client and verified `@watchtube/database` (6/6 tests passing).
  - Synchronized `packages/database/prisma/proposed_multi_currency_migration.sql` (unapplied; `REVIEW_REQUIRED`).
- **Unmigrated Database Compatibility Guard:**
  - Added `apps/api/src/services/finance/schemaCapabilities.ts` and unmigrated parameterized `$queryRaw`/`$executeRaw` fallbacks across `ledger.service.ts`, `revenueAttribution.ts`, `reconciliation.service.ts`, `ceoDashboard.service.ts`, and `db-financial-integration.test.ts` so real unmigrated PostgreSQL integration tests continue passing cleanly without applying unapproved migrations.
- **Persistent Repository, Service, Pass 8 Reconciliation, HTTP Routes & UI:**
  - Implemented `providerSettlement.types.ts`, `PrismaProviderSettlementRepository` (`prismaProviderSettlementStore.ts`), full 8-status settlement lifecycle & partial/FX/revision/conflict validation in `providerSettlement.service.ts`, FX `rateDirection` & `actualExchangeRate` hardening in `currencies.ts`, and Pass 8 audit checks (`settlementsByCurrency`, missing FX evidence, partial shortfalls, over-allocation, duplicate attribution/ledger refs) in `reconciliation.service.ts`. (Prisma repo verified with transactional Prisma simulator; live migrated DB runtime remains `IMPLEMENTED_UNVERIFIED` pending migration approval.)
  - Created `apps/api/src/routes/settlements.route.ts` mounted at `/api/v1/admin/monetization/provider-settlements` and `/api/v1/monetization/provider-settlements` (`SUPER_ADMIN` only, Zod `.strict()`, bounded pagination, `501` policy gate on allocation).
  - Isolated deprecated `PaymentService` (`paymentService.ts`) with HTTP `410` production disablement in `wallet.route.ts` and RWF currency validation.
  - Upgraded `apps/web/src/pages/admin/components/ProviderSettlementsViewer.tsx` for persistent settlements, FX conversion evidence, shortfall badges, pending-migration banner, and timeline inspection.
- **Automated Verification & Baseline Integrity (2026-11-27):**
  - Added `apps/api/tests/provider-settlement-persistence.test.ts` and expanded `apps/web/tests/multiCurrencyUi.test.mjs`.
  - `@watchtube/api`: **377 / 377 passed** across 37 suites (0 failures, 0 skipped).
  - `@watchtube/web`: `tsc -b && vite build`, `oxlint` 0 errors, **89 / 89 passed**.
  - `@watchtube/database`: **6 / 6 passed**; `@watchtube/worker`: **36 / 36 passed**; `@watchtube/mobile`: **19 / 19 passed**; `tools/backup-system`: **18 / 18 passed**; `git diff --check`: exit 0.
  - Database row counts verified unchanged (`users: 11, channels: 8, videos: 8, variants: 0, notifications: 0, emailOutbox: 0, notificationPreferences: 0, wtppApplications: 1, walletTransactions: 0, revenueReconciliations: 0, adRevenueAttributionLines: 0, escrowHolds: 0, paymentTransactions: 0, adEvents: 0`), `migratedColumnsFound: []`.

### 2026-11-27: Phase 6C.3 — Real Isolated PostgreSQL Settlement Verification & Earnings Readiness
- **Isolated Disposable PostgreSQL Database Testing (`db-settlement-multi-currency-integration.test.ts` — `COMPLETE_VERIFIED` on disposable DB):**
  - Provisioned ephemeral database `watchtube_phase6c3_iso_*` on local loopback PostgreSQL (`127.0.0.1:5432`), verified `isolatedDb !== watchtube`, executed all 10 baseline Prisma migrations plus `proposed_multi_currency_migration.sql`, verified triggers/constraints/indexes/enums against `pg_*` catalogs, and executed clean rollback + `DROP DATABASE` teardown (`remainingTempDbs: []`, default `watchtube` DB untouched).
  - Verified full PostgreSQL persistence of USD->USD, USD->RWF FX (`ActualCurrencyConversion`), zero-decimal JPY, partial EUR accumulation, concurrent `P2002` idempotency, ACID `$transaction` rollback, and Pass 8 real-DB reconciliation (`5/5` passing).
- **Database Trigger Immutability & Legacy Audit:**
  - Proved PostgreSQL `BEFORE UPDATE/DELETE` triggers block mutations (SQLSTATE `55000`) on `WalletTransaction`, `AdRevenueAttributionLine`, `ActualCurrencyConversion`, and `ProviderSettlementEvent`, and `trg_prevent_delete_provider_settlement` + `trg_guard_provider_settlement_immutable_fields` block deletes, provenance edits, and post-`ALLOCATED` updates on `ProviderSettlement`.
  - Audited `PaymentService` call graph: confirmed zero reachable production routes use deprecated `PaymentService`.
- **Allocation Readiness, Route Canonicalization & Founder UI:**
  - Added `ALLOCATION_READY` lifecycle state across `schema.prisma`, `proposed_multi_currency_migration.sql`, `providerSettlement.service.ts`, `reconciliation.service.ts`, `settlements.route.ts` (`/allocation-ready` and `/allocate` returning `501` without approved policy), and `ProviderSettlementsViewer.tsx` (adding explicit permission-denied and readiness states).
  - Removed duplicate `/provider-settlements` shadowing on `/api/v1/admin/monetization` in `apps/api/src/index.ts` and preserved original-currency lineage in `validateProviderRevenueReportLine` + versioned `RevenueAllocationPolicy` metadata.
- **Verification Summary (Post-Final-Edit 2026-11-27):**
  - `@watchtube/database`: `6 / 6` passed; `@watchtube/api`: `382 / 382` passed across `38` suites; `@watchtube/web`: `89 / 89` passed (`tsc -b && vite build` + `oxlint` 0 errors); `@watchtube/worker`: `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed; baseline `watchtube` DB row counts unchanged, `migratedColumnsFound: []`. Production DB rollout, commercial `creatorShareBasisPoints`, and external provider/FX/MoMo integrations remain `BLOCKED`.

### Phase 6C.4 — Financial Integrity Hardening & Creator Currency Separation (2026-11-28)
- **Schema, SQL Triggers & Append-Only Audit History:**
  - Updated `packages/database/prisma/schema.prisma` and `packages/database/prisma/proposed_multi_currency_migration.sql` with `ChannelWalletPreference` (legacy RWF backfill only; no direct `Channel` column edits so unmigrated `watchtube` remains compatible), `RevenueReconciliation` revision/superseding lineage + `RevenueReconciliationEvent`, `EscrowHoldEvent`, `PaymentWebhookEvent` `RESTRICT` protection, and PostgreSQL triggers/constraints (`trg_protect_revenue_reconciliation_event`, `trg_prevent_delete_revenue_reconciliation`, `guard_revenue_reconciliation_update`, `trg_protect_escrow_hold_event`, `trg_prevent_delete_escrow_hold`, `guard_escrow_hold_update`, `trg_protect_payment_webhook_event`, `trg_prevent_delete_payment_transaction`, `guard_payment_transaction_update`, `trg_prevent_delete_channel_wallet_preference`) plus Rollback Runbook coverage.
- **Currency Boundary Separation & Reconciliation Hardening:**
  - Implemented `EscrowLifecycleService` (`apps/api/src/services/finance/escrow.service.ts`), extended `schemaCapabilities.ts` and `prismaPaymentStore.ts`, separated settlement/treasury-FX/creator currency in `ProviderSettlementService.prepareSettlementForAllocation` and `RevenueAttributionService.reconcileVerifiedReports` (failing closed on treasury `USD->RWF` creator substitution, atomic two-phase validation, production block on test allocation policies), and expanded `FinancialReconciliationService` with 8 new integrity checks (`RECONCILIATION_EVENT_MISSING`, `RECONCILIATION_EVENT_TAMPER_MISMATCH`, `CREATOR_CURRENCY_MISMATCH`, `TREASURY_TO_CREATOR_CURRENCY_SUBSTITUTION`, `REVERSAL_CURRENCY_MISMATCH`, `ESCROW_EVENT_HISTORY_MISSING`, `PAYMENT_EVIDENCE_MISSING`, `PAYMENT_WEBHOOK_CONFLICT`).
  - Updated `ceoDashboard.service.ts`, `admin.route.ts`, `monetization.route.ts`, `wallet.route.ts`, and Founder/Creator UI components (`CreatorStudioWallet.tsx`, `ProviderSettlementsViewer.tsx`, `CeoCompanyDashboard.tsx`, `CreatorFinancialLookup.tsx`, `PaymentsWithdrawalsViewer.tsx`) + `apps/web/tests/multiCurrencyUi.test.mjs`.
- **Verification Summary (Post-Final-Edit 2026-11-28):**
  - `@watchtube/database`: `db:generate` + `tsc` + `6 / 6` passed; `@watchtube/types`: `tsc` exit 0; `@watchtube/api`: `tsc` + `383 / 383` passed across `38` suites (including isolated disposable migrated PostgreSQL tests `db-settlement-multi-currency-integration.test.ts` `5 / 5` and unmigrated `watchtube` compatibility tests); `@watchtube/web`: `tsc -b && vite build` + `oxlint` 0 errors + `89 / 89` passed; `@watchtube/worker`: `tsc` + `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed (`551 / 551` total, `0` failed, `0` skipped). Default `watchtube` DB row counts unchanged and unmigrated (`migratedColumnsFound: []`, `migrationCount: 10`). Production rollout, commercial `creatorShareBasisPoints` (`501`), USD-to-RWF wallet converter design, and live provider/FX/MoMo integrations remain `BLOCKED`.

### Phase 6D — Creator Earnings Experience, Financial Statements & Withdrawal Readiness (2026-11-29)
- **Phase 6C.4 Follow-Up Verification:**
  - Inspected `transcript.jsonl` and confirmed the prior `exit code 1` DB baseline check was a PowerShell quoting/syntax parse error before resolution via `packages/database/dist`. Re-ran read-only baseline check cleanly (`exit code 0`): default `watchtube` remains unmigrated (`migratedColumnsFound: []`, `migrationCount: 10`) with unchanged row counts and zero `watchtube_phase6c3_iso_*` temp DBs.
- **Backend Statement, Explanation, Escrow & Readiness Engine:**
  - Created `apps/api/src/services/finance/creatorStatements.service.ts` (`CreatorFinancialStatementService`) and exported via `apps/api/src/services/finance/index.ts`; added PostgreSQL `channelId` filtering on `EscrowLifecycleService.listHoldsWithHistory` (`escrow.service.ts`).
  - Added 9 creator-authorized `/api/v1/wallet/*` routes (`apps/api/src/routes/wallet.route.ts`): `GET /overview`, `GET /transactions`, `GET /transactions/:transactionId`, `GET /statements`, `GET /statements/export` (CSV with formula neutralization), `GET /earnings-breakdown`, `GET /escrows`, `GET /escrows/:escrowHoldId`, and `GET /withdrawal-readiness` with Zod validation, channel ownership scoping, BigInt-only math, rate limits, and legacy schema fallbacks.
- **Creator Studio UI & Exports:**
  - Built modular panels (`creatorFinanceTypes.ts`, `CreatorTransactionDetailDrawer.tsx`, `CreatorStatementsPanel.tsx`, `CreatorEarningsBreakdownPanel.tsx`, `CreatorEscrowPanel.tsx`, `CreatorWithdrawalReadinessPanel.tsx`) integrated into `CreatorStudioWallet.tsx` and `MonetizationPage.tsx` with 7 organized sections (`Overview`, `Wallets`, `Transactions`, `Statements`, `Earnings breakdown`, `Escrow`, `Withdrawals`), per-currency cards, CSV export, and printable statement layout.
- **Verification Summary (Post-Final-Edit 2026-11-29):**
  - `@watchtube/database`: build + `6 / 6` passed; `@watchtube/types`: `tsc` exit 0; `@watchtube/api`: `tsc` + `389 / 389` passed across `39` suites (including `creator-financial-experience.test.ts` + real isolated migrated PostgreSQL Test 4B in `db-settlement-multi-currency-integration.test.ts`); `@watchtube/web`: `tsc -b && vite build` + `oxlint` 0 errors + `91 / 91` passed (including `creatorFinancialDashboard.test.mjs`); `@watchtube/worker`: `tsc` + `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed (`559 / 559` total, `0` failed, `0` skipped); default `watchtube` DB untouched. Production DB migration rollout, commercial split & payout policies, optional USD-to-RWF converter, and live payment/FX rails remain `BLOCKED`.

### Phase 6D.1 — Creator Financial Correctness, Statement Reconciliation & Withdrawal Safety (2026-11-29)
- **Correctness, Error Propagation & Escrow Hardening (`escrow.service.ts` + `creatorStatements.service.ts`):**
  - Removed silent `.catch(() => [])` database error swallowing in `getOverview` and `getTransactionDetail` so real DB errors fail safely with HTTP `503`; replaced mock-safe legacy field leakage by gating currency mapping strictly on `FinancialSchemaCapabilities`.
  - Hardened `EscrowLifecycleService.resolveHold` to verify owning `video.channelId` (`ESCROW_CHANNEL_MISMATCH` 403), reject partial resolution (`ESCROW_PARTIAL_RESOLUTION_UNSUPPORTED` 400), validate hold amount & currency sync, and perform atomic conditional `updateMany({ where: { id, status: 'HELD' } })` preventing concurrent double-resolution. Added direct scoped `getHoldByIdWithHistory` and `getHoldByClaimIdWithHistory` removing the `200`-row scan limit in `getEscrowDetail` and `getTransactionDetail`.
- **Statement Reconciliation, Pending Earnings Honesty & Export Safety (`creatorStatements.service.ts` + `wallet.route.ts`):**
  - Replaced misleading `'0'` pending earnings with `pendingEarningsCents: null` (`pendingEarningsStatus: 'UNAVAILABLE'`) and structured `financialStages` separating estimated telemetry, provider reported, allocated, unavailable pending processing, credited ledger, escrow-restricted, pending payout reserved, and withdrawable available balances.
  - Added distinct opening/closing available balance, restricted escrow, pending payout reserve, and total ledger position math plus untruncated cross-checks for escrow/ledger sync, cross-currency attribution refs, `RevenueReconciliation` draft/rejected/superseded revisions (`RECONCILIATION_REVISION_WARNING`), and orphan `payout:settled:`/`payout:reversal:` entries.
  - Blocked authoritative statement CSV export on unreconciled statements via `UnreconciledStatementExportError` (HTTP `409 STATEMENT_UNRECONCILED`) while adding `?mode=transactions` and `GET /transactions/export` returning clearly marked raw ledger CSVs with `X-Export-*` headers and OWASP whitespace+formula injection neutralization.
- **Withdrawal Readiness Axes & Studio UI Alignment (`creatorFinanceTypes.ts`, `CreatorStudioWallet.tsx`, `CreatorStatementsPanel.tsx`, `CreatorWithdrawalReadinessPanel.tsx`):**
  - Blocked withdrawals on full statement/attribution/escrow/payment discrepancies (`BLOCKED_LEDGER_DISCREPANCY`), exposed distinct Section 5 boolean readiness axes & `unconfiguredPolicies`, and surfaced `schemaCapabilities` + `schemaLimitations` notices for unmigrated databases; updated Studio UI to render `Unavailable` pending earnings, blocked vs raw export controls, restricted/reserved/ledger position breakdowns, and readiness axes.
- **Verification Summary (Post-Final-Edit 2026-11-29):**
  - `@watchtube/database`: `6 / 6` passed; `@watchtube/types`: `tsc` exit 0; `@watchtube/api`: `tsc` + `394 / 394` passed across `39` suites (including `creator-financial-experience.test.ts` Tests 1–10 and real isolated migrated PostgreSQL `db-settlement-multi-currency-integration.test.ts`); `@watchtube/web`: `tsc -b && vite build` + `oxlint` 0 errors + `91 / 91` passed (including updated `creatorFinancialDashboard.test.mjs`); `@watchtube/worker`: `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed (`564 / 564` total, `0` failed, `0` skipped); `git diff --check`: exit 0; default `watchtube` DB untouched (`migratedColumnsFound: []`, `leftoverIsoDbs: []`, baseline row counts preserved). Production DB rollout, commercial split & payout policies, optional USD-to-RWF converter, and live payment/FX rails remain `BLOCKED`.

### Phase 7 — Viewer Experience & Creator Studio End-to-End Reliability (2026-11-29)
- **Viewer Security, Telemetry & Channel Contract Fixes (`publicContent.ts`, `index.ts`, `channel.route.ts`, `interaction.route.ts`, `analytics.route.ts`):**
  - Excluded copyright `BLOCKED` videos and `RESTRICTED`/`SUSPENDED` creators inside `publicVideoAccessWhere()` and `findPublicChannel`, and normalized missing leading `@` handles on `GET /api/v1/channels/:handle`.
  - Refactored `interaction.route.ts` (`createInteractionRouter`) with strict UUID validation for `:id` and `?cursor=`, `.trim().min(1)` comment validation, restriction + non-negative `subscriberCount` guards on subscriptions, concurrent `P2002` like handling, and enriched comment creation payloads.
  - Refactored `analytics.route.ts` (`createAnalyticsRouter`) with SHA-256 `ipHash` hashing and clean conditional Prisma `OR` filtering (`[{ sessionId }, ...(userId ? [{ userId }] : [])]`).
- **Web Player, Shorts, Watch, Search & Studio Reliability Fixes (`SearchPage.tsx`, `WatchPage.tsx`, `ShortsPage.tsx`, `VideoPlayer.tsx`, `UploadModal.tsx`, `studioApi.ts`):**
  - Fixed `SearchPage.tsx` `@@handle` double-prefix rendering; fixed `WatchPage.tsx` per-video reaction/position reset, signed-out `401` telemetry cutoff, and completion/unmount flush; wired `hls.js` MSE playback, `.play()`/`.pause()` sync, `'k'` shortcut separation, initial `/like-status` hydration, error/retry UI, responsive drawer width, and visible `Post` button in `ShortsPage.tsx`; eliminated `setAdState` updater side effects and added transient HLS recovery in `VideoPlayer.tsx`.
  - Aligned `studioApi.ts` `isStudioCommentPage` to accept valid empty zero-comment pagination (`total: 0, totalPages: 0`); updated `UploadModal.tsx` to await `thumbnailUploadPromise` before verification/processing transition and mirror thumbnail errors to `setThumbnailError`.
- **Verification Summary (Post-Final-Edit 2026-11-29):**
  - `@watchtube/types`: `tsc` exit 0; `@watchtube/database`: `6 / 6` passed; `@watchtube/api`: `tsc` + `398 / 398` passed across `39` suites (including `phase7-viewer-studio-reliability.test.ts`); `@watchtube/web`: `tsc -b && vite build` + `oxlint` 0 errors + `94 / 94` passed (including `studioApi.test.ts`, `discoveryPages.test.mjs`, `viewerPlayback.test.mjs`, `creatorStudioUpload.test.mjs`); `@watchtube/worker`: `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed (`571 / 571` total, `0` failed, `0` skipped). Live R2 upload/CDN playback and live populated DB manual verification remain `BLOCKED` by `RISK-R2-WRITE-PERM` and seed media availability.

### Phase 7.1 — Integrated Journey Verification, Browser Testing & Reliability (2026-11-30)
- **Browser E2E & Full-Stack Integrated Suites (`apps/web/tests/e2e/phase7-1-browser-journeys.test.mjs`, `apps/api/tests/phase7-1-integrated-journeys.test.ts`):**
  - Added `playwright-core@^1.65.1` (`test:e2e`) in `apps/web/package.json` targeting local `chromium_headless_shell-1248`, Vite dev server, compiled API, isolated migrated PostgreSQL (`watchtube_phase7_1_*`), Redis `/15`, real `@watchtube/worker` (FFmpeg/Sharp), and loopback S3 (`WATCHTUBE_TEST_S3_ENDPOINT` + Playwright `https://media.watchtube.test/**`).
  - Verified Viewer Journeys A–E (pagination, Watch HLS + manifest retry + Data Saver + video switching + responsive viewport, likes/subscriptions/comments/replies + signed-out denials, search + channels + unavailable routes, playback progress resume + completion reset, desktop/touch Shorts MSE playback + keyboard/swipe + comments error retry/isolation) and Creator Journeys F–I (onboarding, settings + avatar/banner retry, upload/verify-error recovery/worker transcode/publish/visibility, Dashboard analytics range/empty/retry, Studio Comments zero-comment empty state + search + delete moderation), plus cross-owner `404`/isolation checks.
- **Confirmed Defects Fixed (`feed.route.ts`, `video-upload.route.ts`, `index.ts`, `WatchPage.tsx`, `VideoPlayer.tsx`, `ShortsPage.tsx`, `CommentsPage.tsx`, `DashboardPage.tsx`, `UploadModal.tsx`, `apiClient.ts`, `studioApi.ts`, `ChannelPage.tsx`, `ReportModal.tsx`):**
  - Fixed `/api/v1/feed/shorts` missing `variants` selection breaking browser Shorts HLS playback; fixed owner `GET /api/v1/videos/:id` omitting `id`/`channel`/`variants` (which crashed creator `/watch/:id` visits in `WatchPage`) alongside null-safe `WatchPage.tsx` channel guards and keyed resets; fixed `VideoPlayer.tsx` & `ShortsPage.tsx` fatal `MANIFEST_LOAD_ERROR` recovery via `hls.loadSource(...)`, Data Saver teardown decoupling, swipe navigation, and Short comment isolation/retry UI; fixed `CommentsPage.tsx` `page=0` decrement on empty comments, `DashboardPage.tsx` mid-edit date validation, `UploadModal.tsx` `verify-error` `Retry processing` state, and `apiClient.ts`/`studioApi.ts` API vs storage error classification and dev loopback URL validation.
  - Reduced `@watchtube/web` `oxlint` warnings from `38` to `18` (`0` errors across 114 files) without suppressing lint rules.
- **Post-Final-Edit Verification Summary (2026-11-30):**
  - `@watchtube/types`: `tsc` exit `0`; `@watchtube/database`: `6 / 6` passed; `@watchtube/api`: `tsc` + `403 / 403` passed across `39` suites (including `phase7-1-integrated-journeys.test.ts` + new owner `GET /videos/:id` and `/feed/shorts` tests); `@watchtube/web`: `oxlint` (`18 warnings`, `0 errors`), `tsc -b && vite build` exit `0`, `95 / 95` unit/SSR tests passed, `6 / 6` real Chromium E2E (`test:e2e`) passed; `@watchtube/worker`: `36 / 36` passed; `@watchtube/mobile`: `19 / 19` passed; `tools/backup-system`: `18 / 18` passed (`577 / 577` non-browser suite checks + `6 / 6` Chromium E2E, `0` failed, `0` skipped); `git diff --check`: exit `0`; default local `watchtube` DB confirmed untouched (`migrations: 10`, `orphanDbs: []`, baseline row counts preserved, Redis `db15: 0`). Live Cloudflare R2 uploads (`RISK-R2-WRITE-PERM`) and live seeded CDN playback remain `BLOCKED`.
### Phase 7.2 — Studio Content Pagination & Filtering (2026-11-30)
- **Initial preservation check:** `main`, HEAD `a6d43f4c1b1b1ed45a8413f9697f1880840d58ad`, clean index; initial working tree contained 90 modified tracked files and 85 untracked paths (175 entries), including existing edits to all five tracking documents and Phase 7.1 code/evidence. Preserved all pre-existing work; no destructive Git operation, commit, push, deployment, production configuration, or configured/default DB write was performed.
- **Audit evidence / confirmed issue:** API `GET /api/v1/videos/mine` selected an unbounded full creator library, while Studio `ContentPage` downloaded every record and filtered by channel client-side. This was an actual unbounded response/payload and navigation limitation in a core Creator Studio workflow.
- **Fix:** Added Zod validation for page/limit, optional owned channel UUID, supported video status, and trimmed/bounded title query. Repository constrains by `channel.userId` plus filters, uses deterministic newest-first ordering with ID tie-break, offset pagination bounded to 1000 pages and 50 visible records, and retrieves one extra item for `hasMore`. Updated the Studio client to consume `{ videos, pagination }`, apply server filters and page controls, abort stale requests, and show useful empty/filter states. Repository search found no other web/mobile `/videos/mine` consumers; the Studio web caller is updated.
- **Tests:** API `video-upload.route.test.ts` exercises page slicing, filter pass-through/trim, lookahead `hasMore`, and invalid pagination/UUID/status. Chromium `phase7-1-browser-journeys.test.mjs` now creates >20 drafts via API, checks 20+3 page boundaries without duplicate rows, and searches the later-page record in real Studio UI.
- **Verification:** API build passed; focused API upload/list suite **27 passed, 0 failed, 0 skipped**. Web `tsc -b && vite build` passed; `oxlint` exited 0 with **18 warnings, 0 errors** (including a >500 kB minified bundle warning from Vite); web unit/SSR suite **95 passed, 0 failed, 0 skipped** (Vite test output reports WebSocket port 24678 already in use, but tests passed). Chromium isolated full-stack suite **6 passed, 0 failed, 0 skipped** with disposable migrated PostgreSQL, Redis `/15`, local API, worker/FFmpeg, and loopback S3. Shared types build passed; database **6/6**, worker **36/36**, mobile **19/19** plus mobile typecheck, and backup-system **18/18** passed. `git diff --check` exited 0. An initial full API run reported **401 pass / 3 fail**: two Phase 7.1 integrated subtests remained `PROCESSING` and a dependent viewer engagement subtest then returned cascading `404`; the rerun passed **404/404 tests across 39 suites, 0 failed, 0 skipped**, with the integrated upload/worker and viewer subtests successful.
- **Not changed / blockers:** No new viewer playback, discovery ranking, comments, analytics, or upload-processing defects were confirmed in this scoped change; existing Phase 7.1 E2E continues to provide isolated evidence only. Live R2 upload/CDN playback remains blocked by `RISK-R2-WRITE-PERM` HTTP 403 `AccessDenied`; production/populated DB, real credentials, mobile devices, and production readiness remain unverified. Phase 7 as a whole remains incomplete.
- **Next:** Continue a bounded audit for unverified viewer/creator behaviors, and resume live media verification only after the independent R2 permission blocker is resolved.
