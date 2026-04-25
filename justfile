# AI Revenue Manager development commands

# Start everything (Docker services + migrations + tunnel + Stripe webhook listener + dev servers)
dev:
    #!/usr/bin/env bash
    set -e
    docker compose up -d
    echo "Waiting for postgres to be ready..."
    for i in {1..30}; do
      if docker compose exec -T postgres pg_isready -U ai_revenue_manager -d ai_revenue_manager_db > /dev/null 2>&1; then
        echo "  postgres ready"
        break
      fi
      if [ "$i" -eq 30 ]; then
        echo "  postgres did not become ready in time; aborting" >&2
        exit 1
      fi
      sleep 1
    done
    echo "Applying Prisma migrations..."
    pnpm --filter @ai-revenue-manager/api exec prisma migrate deploy
    cloudflared tunnel run ai-revenue-manager > /tmp/ai-revenue-manager-tunnel.log 2>&1 &
    TUNNEL_PID=$!
    stripe listen --forward-to localhost:4730/api/billing/webhook > /tmp/ai-revenue-manager-stripe.log 2>&1 &
    STRIPE_PID=$!
    trap "kill $TUNNEL_PID $STRIPE_PID 2>/dev/null || true" EXIT
    echo "cloudflare tunnel started (pid $TUNNEL_PID)"
    echo "stripe webhook listener started (pid $STRIPE_PID) → forwarding to /api/billing/webhook"
    echo "  (logs: /tmp/ai-revenue-manager-tunnel.log, /tmp/ai-revenue-manager-stripe.log)"
    pnpm dev

# Start Cloudflare Tunnel (for webhooks from external services)
tunnel:
    cloudflared tunnel run ai-revenue-manager

# Start only Docker services (PostgreSQL + Playwright sidecar)
up:
    docker compose up -d postgres playwright

# Stop Docker services
down:
    docker compose down

# Start only dev servers (API + web)
serve:
    pnpm dev

# Start only API dev server
api:
    pnpm --filter @ai-revenue-manager/api dev

# Start only web dev server
web:
    pnpm --filter @ai-revenue-manager/web dev

# Run all checks (lint + typecheck + test)
check:
    turbo run lint check-types test

# Typecheck all packages
types:
    turbo run check-types

# Lint all packages
lint:
    turbo run lint

# Run tests
test:
    turbo run test

# Format all files
fmt:
    pnpm format

# Generate Prisma client after schema changes
generate:
    pnpm --filter @ai-revenue-manager/api exec prisma generate

# Run database migrations (local)
migrate:
    pnpm --filter @ai-revenue-manager/api exec prisma migrate dev

# Reset local database (drops all data, re-runs migrations + seed)
db-reset:
    pnpm --filter @ai-revenue-manager/api exec prisma migrate reset --force

# Seed the local database with test data
db-seed:
    pnpm --filter @ai-revenue-manager/api exec prisma db seed

# Open Prisma Studio (visual DB browser)
studio:
    pnpm --filter @ai-revenue-manager/api exec prisma studio

# Build all packages
build:
    turbo build

# Install dependencies (frozen lockfile)
install:
    pnpm install --frozen-lockfile

# Clean all build artifacts and caches (run `just install` after)
clean:
    rm -rf node_modules apps/*/node_modules services/*/node_modules packages/*/node_modules
    rm -rf apps/*/dist services/*/dist packages/*/dist
    find . -name ".turbo" -type d -not -path "*/node_modules/*" -prune -exec rm -rf {} +

# Tail tunnel and stripe logs (when running via `just dev`)
logs:
    tail -f /tmp/ai-revenue-manager-tunnel.log /tmp/ai-revenue-manager-stripe.log

# Stripe webhook listener (run in separate terminal)
stripe:
    stripe listen --forward-to localhost:4730/api/billing/webhook
