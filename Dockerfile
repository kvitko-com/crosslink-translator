# The manifest resolves natively for linux/arm64 or linux/amd64.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /opt/crosslink
ENV NEXT_TELEMETRY_DISABLED=1
FROM base AS installer
RUN npm install --global pnpm@10.34.10 --no-audit --no-fund
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
FROM installer AS deps
RUN pnpm install --frozen-lockfile
FROM deps AS build
COPY tsconfig.json ./
COPY packages/contracts/ packages/contracts/
COPY apps/web/ apps/web/
RUN pnpm build
FROM installer AS runtime-deps
RUN pnpm install --prod --frozen-lockfile
FROM base AS app
COPY --from=runtime-deps /opt/crosslink/node_modules ./node_modules
COPY --from=build /opt/crosslink/apps/web/out ./apps/web/out
COPY package.json tsconfig.json ./
COPY apps/api ./apps/api
COPY apps/translation-worker ./apps/translation-worker
COPY packages ./packages
COPY scripts/init.mjs scripts/smoke.mjs scripts/arm.mjs ./scripts/
RUN mkdir /vault && chown node:node /vault && chmod 700 /vault
USER node
EXPOSE 3000
CMD ["node","--import","tsx","apps/api/main.ts"]
