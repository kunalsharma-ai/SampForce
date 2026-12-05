# syntax=docker/dockerfile:1.7
# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:26-bookworm-slim AS base
# Node 25+ no longer ships Corepack, so install the pnpm version package.json pins.
RUN npm install -g pnpm@10.28.0 && npm cache clean --force \
  && apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# The image only needs the JavaScript, so the build emits it without type checking (build:image = tsc --noCheck).
# A full check of the API and of packages/database each needs about 2.9 GB of JavaScript heap (the Prisma types for
# the whole schema are ~900k lines), which ran past Node's default ~2 GB limit on a server and stopped the build
# with "JavaScript heap out of memory". Without the check they need ~1.4 and ~1.9 GB and emit the same .js files.
# Type checking still runs in CI (pnpm build and pnpm typecheck), where it belongs. The heap limit is raised for this
# stage only, for headroom; the runtime image keeps its own caps (deploy/docker-compose.prod.yml NODE_HEAP_MB).
ARG BUILD_NODE_HEAP_MB=3072
RUN NODE_OPTIONS="--max-old-space-size=${BUILD_NODE_HEAP_MB}" pnpm --filter @dealflow/api... run build:image
RUN pnpm deploy --filter @dealflow/api --prod --legacy /out
# The generated Prisma client lives in the workspace store; copy it into the deployed tree, beside the
# @prisma/client package that loads it. (At the top of node_modules it cannot find @prisma/client/runtime, which
# pnpm keeps inside .pnpm, and the API stops at startup with "Cannot find module '@prisma/client/runtime/library.js'".)
RUN src="$(echo node_modules/.pnpm/@prisma+client*/node_modules/.prisma)" \
  && dest="$(echo /out/node_modules/.pnpm/@prisma+client*/node_modules)" \
  && test -d "$src" && test -d "$dest" && cp -r "$src" "$dest/"

# Database set-up as its own image (Kubernetes runs it as a pre-upgrade Job, Compose before the API): creates the
# collections and indexes the schema declares and seeds the plan catalogue. Idempotent; needs only DATABASE_URL.
FROM base AS migrate
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
COPY --from=build /repo/packages/database/prisma ./node_modules/@dealflow/database/prisma
USER node
CMD ["node", "node_modules/@dealflow/database/dist/setup-cli.js"]

FROM base AS runtime
# Chromium for company auto-fill (ADR 0079): sites built with JavaScript are opened in it, headless, every request it
# makes fetched by the API itself through the public-address guard. Its profile and caches go to /tmp (the root file
# system is read-only).
# jemalloc: with glibc's own malloc the API and the worker kept 400-500 MB of memory they had already freed (Prisma's
# query engine, TLS, JSON parsing all allocate outside the JavaScript heap), so their memory climbed with use and
# never came down; the JavaScript heap itself stayed flat. jemalloc hands freed memory back to the system within
# seconds. The link gives it one path on amd64 and arm64.
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation libjemalloc2 && rm -rf /var/lib/apt/lists/* \
  && ln -s "$(find /usr/lib -name libjemalloc.so.2 | head -n 1)" /usr/local/lib/libjemalloc.so.2 \
  && test -e /usr/local/lib/libjemalloc.so.2
# METRICS_PORT turns on the internal metrics/health listener (never published); the worker's health check needs it.
ENV NODE_ENV=production METRICS_PORT=9464 COMPANY_AUTOFILL_BROWSER_PATH=/usr/bin/chromium XDG_CONFIG_HOME=/tmp/.config XDG_CACHE_HOME=/tmp/.cache
# Node only: Chromium is started without these (crm/page-renderer.ts browserEnv), since it brings its own allocator.
ENV LD_PRELOAD=/usr/local/lib/libjemalloc.so.2 MALLOC_CONF=background_thread:true,dirty_decay_ms:5000,muzzy_decay_ms:5000
WORKDIR /app
COPY --from=build /out .
COPY --from=build /repo/packages/database/prisma ./prisma
USER node
EXPOSE 4000 9464
# One image runs both the API (dist/main.js) and the worker (dist/worker.js). The check looks at what the container
# runs: the API answers /api/v1/health/ready on 4000, the worker /healthz on 9464. Before, a worker started from a
# compose file without its own healthcheck was always reported unhealthy, because nothing listens on 4000 there.
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s CMD node -e "const w=require('fs').readFileSync('/proc/1/cmdline','utf8').includes('worker.js');fetch(w?'http://localhost:9464/healthz':'http://localhost:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]

