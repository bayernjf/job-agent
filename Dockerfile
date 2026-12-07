# JobAgent monorepo multi-stage Dockerfile
# Each service selects a final stage via docker-compose `target:`
#   docker build --target api -t jobagent-api .
#   docker build --target worker -t jobagent-worker .
#   docker build --target report -t jobagent-report .

FROM node:24.22.2-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# registry.npmjs.org drops TLS connections at random from this network; the
# mirror serves the same packages. corepack ignores npm_config_registry, so it
# needs the COREPACK_ variable as well.
ENV npm_config_registry=https://registry.npmmirror.com
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
# Native addons (better-sqlite3) build from source when the prebuilt binary
# cannot be fetched; node-gyp then needs Node headers, which nodejs.org also
# drops. Point it at the mirror that hosts the same tarballs.
ENV npm_config_disturl=https://npmmirror.com/mirrors/node
ENV npm_config_better_sqlite3_binary_host=https://npmmirror.com/mirrors/better-sqlite3
# better-sqlite3 ships a native addon and node:*-slim carries no build toolchain.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

# ---- Install all workspace dependencies ----
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# apps/api depends on the committed tarball vendor/model-hub-model-kit-<ver>.tgz
# (see pnpm-lock.yaml). It must be present before `pnpm install --frozen-lockfile`
# resolves the file: dependency; no model-hub checkout is needed for the build.
COPY vendor/ vendor/
COPY packages/shared/package.json packages/shared/
COPY packages/storage/package.json packages/storage/
COPY packages/github-source/package.json packages/github-source/
COPY packages/analyzer-core/package.json packages/analyzer-core/
COPY packages/resume-core/package.json packages/resume-core/
COPY packages/agent-core/package.json packages/agent-core/
COPY packages/llm/package.json packages/llm/
COPY packages/job-source/package.json packages/job-source/
COPY packages/search-source/package.json packages/search-source/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY packages/gitee-source/package.json packages/gitee-source/
COPY packages/claim-core/package.json packages/claim-core/
COPY packages/semantic-core/package.json packages/semantic-core/
COPY packages/semantic-source/package.json packages/semantic-source/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/cli/package.json apps/cli/
COPY apps/report/package.json apps/report/
COPY apps/extension/package.json apps/extension/
COPY apps/mcp/package.json apps/mcp/
COPY apps/cron-worker/package.json apps/cron-worker/
RUN pnpm install --frozen-lockfile

# ---- Build all workspace packages ----
FROM deps AS build
# PUBLIC_API_BASE is baked into the report's client bundle at build time.
ARG PUBLIC_API_BASE=
ENV PUBLIC_API_BASE=$PUBLIC_API_BASE
# REPORT_PORT is read by apps/report/astro.config.mjs at build time (the @astrojs/node
# adapter serialises it into the server entry). Without it the port falls back to 3072
# while the compose mapping publishes 4321 — the container comes up but refuses connections.
ARG REPORT_PORT=4321
ENV REPORT_PORT=$REPORT_PORT
COPY . .
RUN pnpm -r build

# ---- Shared runtime layer for Node services (api, worker) ----
FROM base AS node-runtime
ENV NODE_ENV=production
RUN mkdir -p /app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps ./apps
COPY --from=build /app/package.json ./
COPY --from=build /app/pnpm-workspace.yaml ./
COPY db ./db

# ---- API service ----
FROM node-runtime AS api
EXPOSE 3000
CMD ["node", "apps/api/dist/index.js"]

# ---- Worker service ----
FROM node-runtime AS worker
CMD ["node", "apps/worker/dist/index.js"]

# ---- Report service (Astro SSR standalone) ----
FROM base AS report
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps ./apps
COPY --from=build /app/package.json ./
COPY --from=build /app/pnpm-workspace.yaml ./
COPY db ./db
EXPOSE 4321
CMD ["node", "apps/report/dist/server/entry.mjs"]
