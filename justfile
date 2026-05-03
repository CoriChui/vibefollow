# AI Revenue Manager — development commands
#
# Port map (set 2026-04-29 to avoid collision with start-claw-ai / receptionist):
#   api      :54676   web      :50220
#   postgres :51364   redis    :51663   markitdown :51080
#
# Cloudflare tunnel: aifollowups → aifollowups.kaonstudio.uk → :50220
# All long-running processes started by `just dev` are tracked under
# /tmp/ai-followups-pids/ so `just stop` can kill the whole tree.

PIDS_DIR := "/tmp/ai-followups-pids"
TUNNEL_LOG := "/tmp/ai-followups-tunnel.log"
STRIPE_LOG := "/tmp/ai-followups-stripe.log"

# Default: list available recipes
default:
    @just --list --unsorted

# Start everything for local end-to-end:
#   1. pnpm install (sync deps to lockfile — covers feature-branch additions)
#   2. docker compose up postgres + redis + markitdown
#   3. wait for postgres health, run prisma migrate deploy + generate
#   4. cloudflared tunnel + Stripe webhook listener (background, PIDs tracked)
#   5. pnpm dev (turbo: api + web in watch mode)
# `just stop` kills the entire tree.
dev:
    #!/usr/bin/env bash
    set -e
    : "${POSTGRES_PASSWORD:=dev}"; export POSTGRES_PASSWORD
    mkdir -p {{PIDS_DIR}}
    echo "▶ Syncing pnpm deps (frozen lockfile)…"
    pnpm install --frozen-lockfile --silent
    echo "▶ Starting infra (postgres + redis + markitdown)…"
    docker compose up -d postgres redis markitdown
    echo "▶ Waiting for postgres to be ready…"
    for i in $(seq 1 30); do
      if docker compose exec -T postgres pg_isready -U ai_revenue_manager -d ai_revenue_manager_db > /dev/null 2>&1; then
        echo "  postgres ready (${i}s)"
        break
      fi
      if [ "$i" -eq 30 ]; then
        echo "  postgres did not become ready in time; aborting" >&2
        exit 1
      fi
      sleep 1
    done
    echo "▶ Waiting for markitdown to be healthy…"
    for i in $(seq 1 30); do
      if curl -fsS -m 1 http://localhost:51080/healthz > /dev/null 2>&1; then
        echo "  markitdown ready (${i}s)"
        break
      fi
      if [ "$i" -eq 30 ]; then
        echo "  markitdown did not become ready in time; aborting" >&2
        exit 1
      fi
      sleep 1
    done
    echo "▶ Generating Prisma client + applying migrations…"
    pnpm --filter @ai-revenue-manager/api exec prisma generate --no-hints
    pnpm --filter @ai-revenue-manager/api exec prisma migrate deploy
    echo "▶ Building shared package (env types)…"
    pnpm --filter @ai-revenue-manager/shared build > /dev/null
    STRIPE_API_KEY=$(grep '^STRIPE_SECRET_KEY=' services/api/.env | cut -d= -f2-)
    if [ -z "$STRIPE_API_KEY" ] || [[ "$STRIPE_API_KEY" != sk_* ]]; then
      echo "  ✗ STRIPE_SECRET_KEY missing or invalid in services/api/.env" >&2
      exit 1
    fi
    echo "▶ Starting Cloudflare tunnel + Stripe webhook listener…"
    cloudflared tunnel --config ~/.cloudflared/aifollowups-config.yml run aifollowups > {{TUNNEL_LOG}} 2>&1 &
    TUNNEL_PID=$!
    echo "$TUNNEL_PID" > {{PIDS_DIR}}/tunnel.pid
    : > {{STRIPE_LOG}}
    stripe listen --api-key "$STRIPE_API_KEY" --forward-to localhost:54676/api/billing/webhook > {{STRIPE_LOG}} 2>&1 &
    STRIPE_PID=$!
    echo "$STRIPE_PID" > {{PIDS_DIR}}/stripe.pid
    trap 'kill $TUNNEL_PID $STRIPE_PID 2>/dev/null || true; rm -f {{PIDS_DIR}}/tunnel.pid {{PIDS_DIR}}/stripe.pid' EXIT
    echo -n "  waiting for whsec from stripe listen"
    WHSEC=""
    for i in $(seq 1 15); do
      WHSEC=$(grep -oE 'whsec_[A-Za-z0-9_]+' {{STRIPE_LOG}} | head -1 || true)
      [ -n "$WHSEC" ] && break
      sleep 1
      echo -n "."
    done
    if [ -z "$WHSEC" ]; then
      echo " timed out (15s) — last lines of {{STRIPE_LOG}}:"
      tail -10 {{STRIPE_LOG}}
      exit 1
    fi
    echo " ${WHSEC:0:14}…"
    export STRIPE_WEBHOOK_SECRET="$WHSEC"
    echo "  cloudflared (pid $TUNNEL_PID) → https://aifollowups.kaonstudio.uk → :50220"
    echo "  stripe listen (pid $STRIPE_PID) → :54676/api/billing/webhook (whsec injected into api env)"
    echo "  logs: just logs"
    echo ""
    echo "▶ Starting api (:54676) + web (:50220) via turbo…"
    pnpm dev &
    DEV_PID=$!
    echo "$DEV_PID" > {{PIDS_DIR}}/dev.pid
    wait $DEV_PID

# Stop EVERYTHING started by `just dev` and bring the stack to a clean idle state.
# Safe to run repeatedly. Idempotent.
stop:
    #!/usr/bin/env bash
    echo "▶ Stopping dev servers (api + web)…"
    if [ -f {{PIDS_DIR}}/dev.pid ]; then
      kill -TERM $(cat {{PIDS_DIR}}/dev.pid) 2>/dev/null || true
      rm -f {{PIDS_DIR}}/dev.pid
    fi
    pkill -f 'turbo run dev' 2>/dev/null || true
    pkill -f 'nest start --watch' 2>/dev/null || true
    pkill -f 'vite.*--port 50220' 2>/dev/null || true
    lsof -ti :50220,:54676 2>/dev/null | xargs kill -9 2>/dev/null || true
    echo "▶ Stopping Stripe listener + Cloudflare tunnel…"
    if [ -f {{PIDS_DIR}}/tunnel.pid ]; then
      kill -TERM $(cat {{PIDS_DIR}}/tunnel.pid) 2>/dev/null || true
      rm -f {{PIDS_DIR}}/tunnel.pid
    fi
    if [ -f {{PIDS_DIR}}/stripe.pid ]; then
      kill -TERM $(cat {{PIDS_DIR}}/stripe.pid) 2>/dev/null || true
      rm -f {{PIDS_DIR}}/stripe.pid
    fi
    pkill -f 'cloudflared.*aifollowups' 2>/dev/null || true
    pkill -f 'stripe listen' 2>/dev/null || true
    echo "▶ Stopping infra (postgres + redis + markitdown)…"
    docker compose down 2>/dev/null || true
    rmdir {{PIDS_DIR}} 2>/dev/null || true
    echo "✓ All ai-followups dev processes stopped."

# Alias — same as `just stop`.
reset: stop

# Start only the Cloudflare tunnel.
tunnel:
    cloudflared tunnel --config ~/.cloudflared/aifollowups-config.yml run aifollowups

# Start only Docker services (postgres + redis + markitdown).
up:
    POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-dev}" docker compose up -d postgres redis markitdown

# Stop Docker services (alone — leaves dev servers + tunnel + stripe untouched).
down:
    docker compose down

# Start only dev servers (api + web).
serve:
    pnpm dev

# Start only api dev server.
api:
    pnpm --filter @ai-revenue-manager/api dev

# Start only web dev server.
web:
    pnpm --filter @ai-revenue-manager/web dev

# Run all checks (lint + typecheck + test).
check:
    turbo run lint check-types test

# Typecheck all packages.
types:
    turbo run check-types

# Lint all packages.
lint:
    turbo run lint

# Run unit tests.
test:
    turbo run test

# Run end-to-end test suites (requires docker services up; will start them if not).
e2e:
    #!/usr/bin/env bash
    set -e
    : "${POSTGRES_PASSWORD:=dev}"; export POSTGRES_PASSWORD
    docker compose up -d postgres redis markitdown
    for i in $(seq 1 30); do
      docker compose exec -T postgres pg_isready -U ai_revenue_manager -d ai_revenue_manager_db > /dev/null 2>&1 && break
      sleep 1
    done
    pnpm --filter @ai-revenue-manager/api exec prisma generate --no-hints
    pnpm --filter @ai-revenue-manager/api exec prisma migrate deploy
    pnpm --filter @ai-revenue-manager/api test:e2e

# Format all files.
fmt:
    pnpm format

# Regenerate Prisma client after schema changes.
generate:
    pnpm --filter @ai-revenue-manager/api exec prisma generate

# Run database migrations (local dev — creates new migration if schema diffs).
migrate:
    pnpm --filter @ai-revenue-manager/api exec prisma migrate dev

# Reset local database (drops all data, re-runs migrations + seed).
db-reset:
    pnpm --filter @ai-revenue-manager/api exec prisma migrate reset --force

# Seed the local database with test data.
db-seed:
    pnpm --filter @ai-revenue-manager/api exec prisma db seed

# Open Prisma Studio (visual DB browser).
studio:
    pnpm --filter @ai-revenue-manager/api exec prisma studio

# Build all packages.
build:
    turbo build

# Install dependencies (frozen lockfile).
install:
    pnpm install --frozen-lockfile

# Clean all build artifacts and caches (run `just install` after).
clean:
    rm -rf node_modules apps/*/node_modules services/*/node_modules packages/*/node_modules
    rm -rf apps/*/dist services/*/dist packages/*/dist
    find . -name ".turbo" -type d -not -path "*/node_modules/*" -prune -exec rm -rf {} +

# Tail tunnel + Stripe listener logs from `just dev`.
logs:
    tail -f {{TUNNEL_LOG}} {{STRIPE_LOG}}

# Show what's running (ports + tunnel + stripe + docker).
status:
    #!/usr/bin/env bash
    echo "▶ Listening ports:"
    for label_port in "api:54676" "web:50220" "markitdown:51080" "postgres:51364" "redis:51663"; do
      label="${label_port%%:*}"; port="${label_port##*:}"
      if lsof -iTCP:$port -sTCP:LISTEN -P -n > /dev/null 2>&1; then
        echo "  ✓ $label    :$port"
      else
        echo "  ✗ $label    :$port (not listening)"
      fi
    done
    echo "▶ Background processes (PID files):"
    for f in {{PIDS_DIR}}/*.pid; do
      [ -f "$f" ] || { echo "  (none — just dev not running)"; break; }
      pid=$(cat "$f"); name=$(basename "$f" .pid)
      if kill -0 "$pid" 2>/dev/null; then
        echo "  ✓ $name (pid $pid)"
      else
        echo "  ✗ $name (stale — pid $pid not running)"
      fi
    done
    echo "▶ Docker compose containers:"
    POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-dev}" docker compose ps 2>/dev/null | tail -n +1 | head -10 || echo "  (docker compose ps failed)"

# Standalone Stripe webhook listener (use when the api dev server is run separately).
stripe:
    stripe listen --forward-to localhost:54676/api/billing/webhook
