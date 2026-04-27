# ── Stage 1: deps ────────────────────────────────────────────────────────────
# Isolated so package installs only re-run when package*.json changes.
FROM node:24-slim AS deps

WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# ── Stage 2: builder ──────────────────────────────────────────────────────────
FROM node:24-slim AS builder

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Create /config so the DB can open during "next build" page-data collection.
# This build-time DB is discarded; the real one comes from the volume at runtime.
RUN mkdir -p /config

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# ── Stage 3: runner ───────────────────────────────────────────────────────────
FROM node:24-slim AS runner

WORKDIR /app

# imagemagick: poster composite rendering
# git + ca-certificates: template repository sync (simpleGit clone/pull)
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      imagemagick \
      git \
      ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Allow git to operate on volume-mounted directories regardless of UID mismatch.
# safe.directory=* is correct for a container that only clones trusted repos.
RUN git config --system --add safe.directory '*'

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=5174 \
    HOSTNAME=0.0.0.0

# Unraid convention: nobody:users (UID 99 / GID 100) matches host volume ownership
RUN groupadd --system --gid 100 users && \
    useradd --system --uid 99 --gid 100 --no-create-home nobody || true

# Pre-create volume mount points with correct ownership
RUN mkdir -p /config /assets && chown 99:100 /config /assets

COPY --from=builder --chown=99:100 /app/.next/standalone ./
COPY --from=builder --chown=99:100 /app/.next/static ./.next/static
COPY --from=builder --chown=99:100 /app/public ./public

USER 99

EXPOSE 5174

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD node -e "fetch('http://localhost:5174').then(()=>process.exit(0)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
