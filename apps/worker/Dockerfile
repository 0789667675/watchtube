# ==============================================================================
# WATCHTUBE BACKGROUND MEDIA & EMAIL WORKER — PRODUCTION DOCKERFILE
# Multi-stage production container for @watchtube/worker in a pnpm monorepo.
# Runs as non-root user with dumb-init for reliable PID 1 signal forwarding.
# Bundles Debian system FFmpeg and FFprobe binaries.
#
# Build command (from repository root):
#   docker build -f apps/worker/Dockerfile -t watchtube-worker .
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Build & Dependency Resolution
# ------------------------------------------------------------------------------
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# Install system build dependencies: OpenSSL and CA certificates for Prisma & pnpm
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    openssl \
    && rm -rf /var/lib/apt/lists/*

# Install pnpm version matching workspace packageManager (pnpm@10.30.3)
RUN npm install -g pnpm@10.30.3

# Copy workspace configuration and all package manifests to satisfy frozen lockfile
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/
COPY apps/mobile/package.json ./apps/mobile/
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY packages/database/package.json ./packages/database/
COPY packages/config/package.json ./packages/config/
COPY packages/types/package.json ./packages/types/

# Install worker dependencies and upstream workspace packages using frozen lockfile
RUN pnpm install --frozen-lockfile --filter @watchtube/worker...

# Copy source trees for worker and its workspace dependencies
COPY packages/database ./packages/database
COPY packages/config ./packages/config
COPY packages/types ./packages/types
COPY apps/worker ./apps/worker

# Generate Prisma Client (native debian-openssl-3.0.x engine) and compile packages
RUN pnpm --filter @watchtube/database db:generate
RUN pnpm --filter @watchtube/database build
RUN pnpm --filter @watchtube/worker build

# ------------------------------------------------------------------------------
# Stage 2: Minimal Production Runtime
# ------------------------------------------------------------------------------
FROM node:20-bookworm-slim AS runner

# Install runtime dependencies: FFmpeg, FFprobe, dumb-init, OpenSSL, CA certificates
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    dumb-init \
    ca-certificates \
    openssl \
    && rm -rf /var/lib/apt/lists/*

# Verify system binaries are available and executable at build time
RUN ffmpeg -version > /dev/null 2>&1 && ffprobe -version > /dev/null 2>&1

WORKDIR /app

ENV NODE_ENV=production
ENV WATCHTUBE_TEMP_DIR=/tmp/watchtube

# Create dedicated scratch directory for transcode intermediate files
RUN mkdir -p /tmp/watchtube && chown -R node:node /tmp/watchtube

# Copy workspace root metadata and node_modules (including .pnpm virtual store)
COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules

# Copy workspace dependencies required by worker (including compiled dist & package-local node_modules symlinks)
COPY --from=builder --chown=node:node /app/packages/config ./packages/config
COPY --from=builder --chown=node:node /app/packages/types ./packages/types
COPY --from=builder --chown=node:node /app/packages/database ./packages/database

# Copy compiled worker application (including package-local node_modules symlinks)
COPY --from=builder --chown=node:node /app/apps/worker ./apps/worker

# Switch to unprivileged non-root user
USER node

WORKDIR /app/apps/worker

# Verify media tools are accessible under non-root user permissions
RUN ffmpeg -version > /dev/null && ffprobe -version > /dev/null

# Forward SIGTERM/SIGINT signals to Node via dumb-init for graceful shutdown
ENTRYPOINT ["/usr/bin/dumb-init", "--"]

# Execute worker through existing production start script
CMD ["node", "scripts/start.cjs"]
