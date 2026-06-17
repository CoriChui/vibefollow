# Public Demo — `try.vibefollow.com` deploy notes

The public demo (lead-magnet) is a standalone route in the web SPA at **`/demo`** (no auth shell), backed by the `@Public()` API under **`/api/demo/*`**. It is **not** part of the authenticated dashboard.

This is an **infra/DNS step**, not application code — the app already serves the route.

## What to wire at deploy time

1. **DNS / edge routing.** Point `try.vibefollow.com` at the same web app that serves `app.vibefollow.com` (edge route / proxy / CDN rule). The SPA renders `/demo`; you can either:
   - route `try.vibefollow.com/` → the app and link people to `try.vibefollow.com/demo`, or
   - rewrite `try.vibefollow.com/` → `/demo` at the edge so the bare subdomain lands on the demo.
2. **Production env vars** (already in the Zod schema + `.env.example`):
   - `DEMO_PUBLIC_URL_BASE=https://try.vibefollow.com`
   - `DEMO_SESSION_HMAC_SECRET=<≥32 random chars>` (signs the demo session token; required for `/api/demo/generate` and `/api/demo/describe` — the endpoints return `503 demo_unavailable` if unset).
   - `DEMO_DAILY_LLM_CAP_USD` (defaults to `25`) — global daily LLM-spend ceiling across `/start` + `/describe` + `/generate`. Tune for ad budget.
3. **CORS / API base.** The demo page calls `${VITE_API_URL}/demo/*`. If `try.vibefollow.com` is served from the same origin/edge as the API (as `app.vibefollow.com` is), no extra CORS config is needed. If it's a distinct origin, allow it in the API CORS config.

## Cost / abuse protection (already in code)

- Per-IP rate limit: **20 requests/minute/IP** (`DEMO_RATE_LIMIT_PER_MINUTE`), reusing the Redis rate-limit store.
- Daily LLM-spend cap (`DEMO_DAILY_LLM_CAP_USD`) covers **every** demo LLM call (`/start` and `/describe` extraction + `/generate`); over-cap returns `429 demo_over_capacity`.
- Email is captured up front (`demo_leads`) before any LLM call — a bot must submit an email to reach generation.

## Data

- `demo_leads` (email, domain, utm, created_at) — every entrant.
- `demo_runs` (lead_id, trigger_rule, subject, body_text, open_rate_pct, cta_rate_pct, reasoning, created_at) — every generated email.
- No `Project`/`TrackedUser` is created — the demo is an ephemeral island. A founder-facing view of these rows is a future follow-up (currently DB-only).
