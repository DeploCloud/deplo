# Deplo control plane  multi-stage build (Bun + Next.js standalone)
#
# The per-server agent (DeploCloud/deplo-agent) is NO LONGER bundled in this
# image: the control plane never spawns an in-process local agent. EVERY server -
# the host running Deplo included - installs the agent on its own host via
# install-agent.sh (served from /install-agent.sh, which pins the latest release's
# checksum), bootstraps via call-home, and is dialed over mTLS. So there is no Go
# binary to ship here; the dashboard's agent badge surfaces version drift.

# Base images are pinned by digest (supply chain); dependabot bumps them weekly.
# A bare `=`: Scorecard pastes `""` into `FROM go-dev${...}` literally and calls the stage unpinned.
ARG DEPLO_DEV_BUILD=
FROM oven/bun:1.4@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS deps
WORKDIR /app
COPY package.json bun.lock ./
# Both libcs: `next build` runs on glibc, the image below on musl, and Bun installs only its own.
RUN bun install --frozen-lockfile --libc='*'

# Bun installs, NODE builds. `bun run build` segfaulted bun 1.3.14 itself
# ("panic: Segmentation fault at address 0x13CB0", then SIGILL / exit 132) at the
# very end of `next build` - after the route table had already printed, so the
# compile was done and the crash is in bun's own teardown. Deterministic: same
# address on a re-run. Nothing here is bun-specific (the script is a bare
# `next build`, the runtime below is node:22-alpine running `node server.js`), so
# building under the runtime we actually ship on costs nothing and removes a whole
# class of "bun crashed on our tree" from the release path. Keep the deps stage on
# bun - bun.lock is the lockfile, and its node_modules layout is npm-compatible.
# Same debian/glibc family as the bun image, so sharp's prebuild still resolves.
FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# V8 caps the heap at 2 GB below 16 GB of RAM, and the type check needs more.
ENV NODE_OPTIONS=--max-old-space-size=4096
# Placeholders, builder stage ONLY - they never reach the runtime image below.
# `next build` collects page data by IMPORTING every route module, and lib/db/pg.ts
# fail-fasts on a missing DEPLO_DATABASE_URL at module load (deliberately: a real
# run with no database is a misconfiguration, not a silent fall-through). That
# import is enough to abort the build with "Failed to collect page data for
# /api/auth/[...all]", which is what has kept every image build since v1.0.0 red.
# Nothing connects during a build - `pg.Pool` is lazy and `getPool()` is only
# reached by a query, so a syntactically valid URL satisfies the check and the
# real values arrive as environment variables at run time.
ENV DEPLO_DATABASE_URL=postgres://build:build@127.0.0.1:5432/build
ENV DEPLO_SECRET=build-time-placeholder-not-a-real-secret
# No .git in the context, so the workflow names the commit the About dialog shows.
ARG DEPLO_COMMIT=""
# Developer mode builds on the host itself under a 5 GB cap: fewer threads, a smaller heap.
ARG DEPLO_DEV_BUILD=
# The release workflow sets it: CI already type-checked the commit it builds.
ARG DEPLO_TYPES_CHECKED=
# Next traces every folder named `extensions` into the standalone server: none of that source runs there.
RUN node scripts/third-party-notices.mjs && \
    if [ -n "$DEPLO_DEV_BUILD" ]; then \
      export NODE_OPTIONS=--max-old-space-size=2048 TOKIO_WORKER_THREADS=2 RAYON_NUM_THREADS=2; \
    fi && \
    node node_modules/next/dist/bin/next build && \
    find .next/standalone/.next -name '*.nft.json' -delete && \
    cd .next/standalone && rm -rf app components extensions lib/extensions

# The break-glass CLI as one bundled file. The runtime image below has no source
# tree, no bun and no tsx, so `bun run recover` cannot exist there - which left
# every Docker install with no way back in at all.
RUN node scripts/build-recover.mjs
# The Extension Host's child, forked by the panel: bundled, with its QuickJS beside it.
RUN node scripts/build-extension-host.mjs
# The hosting extension, signed with a key only this step can read; without one dist/extensions stays empty.
ARG REQUIRE_HOSTING_PACKAGE=
RUN --mount=type=secret,id=extension_signing_key node scripts/build-hosting-package.mjs

# Developer mode builds the server agent of the same branch on the panel's host; a release ships no Go.
FROM golang:1.27-alpine@sha256:cf2fc05a29c7c40e7e14c6528ed5ca016d2b82daa1104c8004d9679589c7ed4d AS go-dev1
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS go-dev
RUN mkdir -p /usr/local/go
FROM go-dev${DEPLO_DEV_BUILD} AS go

# --- Runtime: minimal standalone server ---
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runner
WORKDIR /app
ENV NODE_ENV=production
# A larger young generation halves scavenge GC on a busy panel (measured 4% of CPU).
ENV NODE_OPTIONS=--max-semi-space-size=64
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
# Longer than the 90 s Traefik keeps an idle connection: a write sent on one Node was closing came back as a 502.
ENV KEEP_ALIVE_TIMEOUT=95000
ENV HOSTNAME=0.0.0.0
ENV DEPLO_DATA_DIR=/data

# git/curl/bash clone repos and fetch releases; tar/unzip extract uploaded code
# archives (the "upload" deploy source). su-exec drops root at start (the entrypoint).
#
# NO docker-cli / docker-cli-compose any more. They were here to drive a mounted
# /var/run/docker.sock, and that mount is gone (ADR-0006: everything host-coupled
# goes to the server agent over mTLS gRPC, on this host as much as any other).
# Shipping the client without the socket would leave a root-capable tool sitting
# in an internet-facing container for no one to use but an attacker.
RUN apk add --no-cache git curl bash tar unzip su-exec

# 10001, not 1001: /opt/deplo/data is this user's on the host too, where 1001 is often a person.
RUN addgroup -g 10001 -S nodejs \
 && adduser -S -u 10001 -G nodejs deplo \
 && mkdir -p /data && chown deplo:nodejs /data

# npm ships with the base image and the server never shells out to it (`node
# server.js`). Left installed it contributes its own bundled dependency tree to
# this image's vulnerability surface - tar, sigstore, ip-address, picomatch -
# none of which belong to Deplo and none of which anything here loads.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# What rarely changes goes above what every build changes, so it is copied and exported once.
COPY --from=go /usr/local/go /usr/local/go

COPY --from=builder /app/.next/standalone ./
# The panel goes on without sharp when it cannot load, so a build that lost it must fail here.
RUN node -e 'require("sharp")'
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/dist/recover.js ./recover.js
COPY --from=builder /app/dist/extension-host.mjs /app/dist/quickjs.wasm /app/dist/crypto.so /app/dist/encoding.so ./
COPY --from=builder /app/dist/extensions ./extensions
# What `deplo recover` on the host runs, and the name its own usage text prints.
ENV DEPLO_RECOVER_CMD="deplo recover"

# The fetch cache (the template catalog) is the one thing Next writes under /app.
RUN mkdir -p .next/cache && chown deplo:nodejs .next/cache
COPY scripts/docker-entrypoint.sh /usr/local/bin/deplo-entrypoint.sh

# 3001 is the agent link's door (ADR-0040).
EXPOSE 3000 3001
VOLUME ["/data"]
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS -o /dev/null "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1
ENTRYPOINT ["/bin/sh", "/usr/local/bin/deplo-entrypoint.sh"]
CMD ["node", "server.js"]
