# ── Stage 1: Install deps and build ──────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

RUN corepack enable

# Copy workspace manifests first (maximises layer cache).
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/mcp-tools/package.json ./packages/mcp-tools/
COPY services/api/package.json ./services/api/

# --ignore-scripts skips the api package's `postinstall: prisma generate` —
# we re-run it explicitly after the prisma schema is in place.
RUN pnpm install --frozen-lockfile --ignore-scripts

# Copy source for the api + the workspace packages it depends on at build time.
COPY packages/shared/ ./packages/shared/
COPY packages/mcp-tools/ ./packages/mcp-tools/
COPY services/api/ ./services/api/

RUN pnpm --filter @ai-revenue-manager/shared build && \
    pnpm --filter @ai-revenue-manager/mcp-tools build && \
    pnpm --filter @ai-revenue-manager/api exec prisma generate && \
    pnpm --filter @ai-revenue-manager/api build

# ── Stage 2: Lean production image ───────────────────────────────
FROM node:20-alpine
WORKDIR /app

# Root + api node_modules (pnpm symlinks resolve through both).
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/api/node_modules ./services/api/node_modules

# Workspace packages — symlink targets must exist at the same relative path.
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/packages/mcp-tools ./packages/mcp-tools

# API: built dist + prisma schema (Prisma Client reads it at runtime).
COPY --from=builder /app/services/api/dist ./services/api/dist
COPY --from=builder /app/services/api/package.json ./services/api/
COPY --from=builder /app/services/api/prisma ./services/api/prisma
COPY --from=builder /app/package.json ./

EXPOSE 54676
CMD ["node", "services/api/dist/main.js"]
