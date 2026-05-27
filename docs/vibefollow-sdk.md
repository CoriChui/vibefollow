# VibeFollow SDK — plan

Authored 2026-05-15. Lives at `packages/sdk` in this monorepo. Published as `@vibefollow/sdk` on npm.

## Purpose & scope (the decision that drives everything else)

VibeFollow is a follow-up email automation product. The dashboard at `app.vibefollow.com` is where founders configure sequences, audiences, brand voice, domains, templates, key actions, and review draft emails. **Customers never touch any of that in code.** Their code does exactly two things:

1. **Push events in** — identify users, track lifecycle events. The API turns these into draft emails grounded in the configured knowledge base.
2. **React to webhook events out** — `email.opened`, `email.clicked`, `email.replied`, `email.bounced`. Customers can update their own DB or trigger their own logic.

That puts this SDK in the **event-pipeline** family (PostHog / Segment / Mixpanel / RudderStack), not the **CRUD-API** family (Stripe / Linear / Cal.com). The mental model matters because it dictates surface area:

| Family | Typical resource count | Typical SDK size | Examples |
| --- | --- | --- | --- |
| Event-pipeline | 2–4 verbs | 300–500 lines | PostHog, Segment, Mixpanel |
| CRUD-API | 15–30 resources × ~5 methods | 5,000–20,000 lines | Stripe, Linear, Cal.com |

VibeFollow is event-pipeline. **The SDK stays small on purpose.** Endpoints that exist for "build your own dashboard" power-users (list drafts, get sequence, etc.) are documented in the API reference with raw curl/fetch snippets, not wrapped in SDK helpers.

## What exists today (verified 2026-05-15)

`packages/sdk/src/index.ts` — 206 lines.

| Piece | Status |
| --- | --- |
| `AIFollowups` main class | ✅ exists, defaults `baseUrl` to `https://api.vibefollow.com` |
| `AIFollowupsOptions` config (apiKey, baseUrl, fetchImpl) | ✅ |
| `AIFollowupsError` error class with `status` | ✅ (single class, not per-status) |
| `IdentifyTraits` interface | ✅ |
| `users.identify(userId, traits)` | ✅ → `POST /api/v1/users` |
| `track(userId, eventName, properties)` | ✅ → `POST /api/v1/events` |
| 9 typed lifecycle helpers on `UsersAPI` (`signedUp`, `trialStarted`, `featureUsed`, `onboardingStep`, `subscriptionChanged`, `subscriptionCancelled`, `paymentFailed`, `trialExpiring`, `userInvited`) | ✅ — all read canonical names from `STANDARD_EVENT_NAMES` in `@ai-revenue-manager/shared` so SDK + lifecycle engine can never drift |
| Native `fetch` (injectable for tests, edge-runtime compatible) | ✅ |
| Bearer auth | ✅ |
| Error envelope parsing (`{ errors: [{ code, message, field? }] }`) | ✅ |

`packages/sdk/src/index.test.ts` — 178 lines, vitest. Covers: 9 named helpers each emit canonical name, generic track, reserved-name allowed at runtime, headers + URL, error envelope parsing, non-JSON error fallback, identify.

`packages/sdk/package.json` — currently `"private": true`, name `@ai-revenue-manager/sdk`, depends on `@ai-revenue-manager/shared` workspace package.

**The foundation is solid.** Roughly 70% of the v1 work is already done.

## Public surface (target)

The full customer-facing API a user ever touches:

```ts
import { Vibefollow } from '@vibefollow/sdk';

const vf = new Vibefollow({
  apiKey: process.env.VIBEFOLLOW_API_KEY!,            // sk_live_…
  // baseUrl: 'https://api.vibefollow.com',           // optional override
  // timeoutMs: 10000,                                // optional, default 10s
  // maxRetries: 2,                                   // optional, default 2 for 429/5xx/network
});

// ── Identify (upsert user + traits) ──────────────────────────────
await vf.users.identify('usr_42', {
  email: 'jane@acme.io',
  plan: 'pro',
  signupDate: '2026-05-15',
});

// ── Generic track ────────────────────────────────────────────────
await vf.events.track('completed_onboarding', 'usr_42', {
  steps: 5,
  duration_s: 240,
});

// ── Typed lifecycle helpers (compile-time event-name safety) ─────
await vf.users.signedUp('usr_42', { plan: 'trial' });
await vf.users.trialStarted('usr_42', { trialDays: 14 });
await vf.users.featureUsed('usr_42', { feature: 'export' });
await vf.users.onboardingStep('usr_42', { step: 'setup', completed: true });
await vf.users.subscriptionChanged('usr_42', { from: 'trial', to: 'pro', interval: 'yearly', mrr: 9900 });
await vf.users.subscriptionCancelled('usr_42', { reason: 'too expensive' });
await vf.users.paymentFailed('usr_42', { reason: 'card_declined' });
await vf.users.trialExpiring('usr_42', { daysLeft: 3 });
await vf.users.userInvited('usr_42', { invitedEmail: 'peer@example.com' });

// ── Webhook signature verification (inbound) ─────────────────────
const event = vf.webhooks.constructEvent(
  rawBody,                                            // string | Buffer
  request.headers['x-vibefollow-signature'],
  process.env.VIBEFOLLOW_WEBHOOK_SECRET!,
);
if (event.type === 'email.replied') {
  // event.data is typed
}

// ── Optional batching for high-volume clients ────────────────────
const batch = vf.events.batch();                      // in-memory queue
batch.track('viewed_pricing', 'usr_42');
batch.track('clicked_signup', 'usr_42');
await batch.flush();                                  // POST /api/v1/events/batch

// ── Typed errors ─────────────────────────────────────────────────
import { AuthError, RateLimitError, ValidationError, ServerError, NetworkError } from '@vibefollow/sdk';
try {
  await vf.events.track('foo', 'usr_42');
} catch (err) {
  if (err instanceof RateLimitError) {
    // err.retryAfterMs is exposed
  }
}
```

**That is the entire public surface.** No `drafts.list()`, no `sequences.create()`, no `domains.register()`. Those are dashboard-only and documented as raw HTTP endpoints in API reference.

## Quality bar (the deltas to land before publishing)

What's missing from today's SDK, in priority order:

### Required for v1

1. **Retries + timeout in transport.** Exponential backoff with jitter on `429`, `5xx`, and network errors. Default `maxRetries=2`, `timeoutMs=10000`. Honor `Retry-After` header for 429. ~50 lines, isolated module.
2. **Webhook HMAC verification helper.** `vf.webhooks.constructEvent(rawBody, sigHeader, secret)` — verifies HMAC-SHA256 + timestamp window (5 min default) + returns typed event. Throws `WebhookSignatureError` on mismatch. ~30 lines.
3. **Per-status typed error subclasses.** `AuthError` (401/403), `RateLimitError` (429, exposes `retryAfterMs`), `ValidationError` (422, exposes `field`), `ServerError` (5xx), `NetworkError` (fetch-rejected). All extend `VibefollowError`. ~50 lines.
4. **Package rename for publish.** `@ai-revenue-manager/sdk` → `@vibefollow/sdk`. Keep `name: AIFollowups` class export as a deprecation-aliased re-export for any internal callers, but `Vibefollow` becomes the canonical name. Flip `"private": true` → `false`, set `version: "1.0.0"`, add `publishConfig.access: "public"`.
5. **README.md.** Quickstart in ≤30 seconds of reading, install, init, identify+track, webhook, errors. ~200 lines of markdown.

### Recommended for v1 (worth the half-day)

6. **Optional event batching.** `vf.events.batch()` returns a buffer that accumulates events in memory and flushes via `POST /api/v1/events/batch`. Auto-flush at N events or T ms. ~60 lines.
7. **Telemetry header.** `User-Agent: vibefollow-node/<version>` and `X-Vibefollow-SDK-Version` on every request. Lets the server alert on outdated clients. ~5 lines.
8. **Idempotency key on writes.** Auto-generate UUID per request unless caller passes one. Server-side support already exists for draft sends per `Draft.lastSendFailureCode` recovery logic. ~15 lines.

### Deferred to v2

- **Python SDK.** Same shape, hand-rolled, ~300 lines, ships when customers ask.
- **Streaming helpers.** Only relevant if a future endpoint streams (chat completions for SDK consumers? unclear).
- **CDN bundle (`unpkg.com/@vibefollow/sdk`).** Useful for landing-page quickstart copy-paste; can be added later by tweaking the build target.
- **Source maps + tree-shaking declarations.** Already free with TS; verify in build output.

## File layout (target)

```
packages/sdk/
├── package.json                  # rename + publishConfig.access=public
├── README.md                     # NEW — quickstart, install, examples
├── tsconfig.json
├── src/
│   ├── index.ts                  # public re-exports only (Vibefollow class + types + errors + Webhooks)
│   ├── client.ts                 # NEW — transport: fetch wrapper, retries, timeout, idempotency, telemetry headers
│   ├── errors.ts                 # NEW — per-status error classes
│   ├── webhooks.ts               # NEW — constructEvent + WebhookSignatureError
│   ├── resources/
│   │   ├── users.ts              # MOVED — UsersAPI + lifecycle helpers
│   │   └── events.ts             # NEW — Events resource (track + batch)
│   ├── types.ts                  # NEW — IdentifyTraits, EventProperties, WebhookEvent discriminated union
│   └── version.ts                # NEW — single source of truth for SDK version (read by client.ts for User-Agent)
└── src/__tests__/
    ├── client.test.ts            # NEW — retries, timeout, headers, idempotency
    ├── webhooks.test.ts          # NEW — HMAC verify, timestamp window, replay rejection
    ├── errors.test.ts            # NEW — per-status mapping
    ├── users.test.ts             # MOVED — existing 9 helper tests
    └── events.test.ts            # NEW — track + batch + flush
```

Total: ~600 lines TypeScript (existing 206 + ~400 new) + ~250 lines tests (existing 178 + ~80 new) + ~200 lines markdown README.

## Distribution

| Item | Decision |
| --- | --- |
| npm name | `@vibefollow/sdk` (Resend style — short, brandable). Reserve `@vibefollow/node` as alias if `@vibefollow/sdk` taken. |
| Initial version | `1.0.0`. SemVer from day one — easier than starting at `0.x` and migrating. |
| License | `MIT`. SDK is OSS; only the backend is private. |
| GitHub mirror | Open-source the SDK at `github.com/vibefollow/sdk-node` so users can read source + file issues. Backend stays in GitLab. (Lower priority; can be done after v1 ships.) |
| Release pipeline | GitLab CI job that runs on tag push: typecheck + lint + test + build + publish. Wire after Phase 4 of deployment runbook. |
| Versioning policy | Semver. Minor for new event helpers or resources. Patch for bugfix + docs. Major for breaking changes (rare; we control both ends of the wire). |
| Release cadence | When something needs releasing. No fixed weekly cadence — customers don't want noisy updates. |

## Key design decisions (with rationale, for future maintainers)

1. **Hand-rolled, not generated.** PostHog / Segment / Resend / Cal.com all hand-roll SDKs successfully. Generators (Stainless, Fern, Speakeasy) cost $250–2000/mo and only pay off at ~5+ language SDKs or 20+ resources. We have neither. The OpenAPI spec is still worth generating from controllers (drives docs), just not consumed for SDK code-gen.
2. **`@ai-revenue-manager/shared` for canonical names.** Existing pattern — `STANDARD_EVENT_NAMES` is the single source of truth shared between the lifecycle engine and the SDK. Means the typed helpers can never drift from what the backend's trigger rules expect. Worth preserving.
3. **Native fetch only.** No `axios`, no `node-fetch`. Works in Node 20+, browser, Cloudflare Workers, Vercel Edge, Deno. Bundle size stays small. Customers who want a different transport can pass `fetchImpl`.
4. **Errors thrown, not returned.** Mirrors fetch + most JS SDKs. No `Result<T, E>` ergonomics — they're not idiomatic in TS yet.
5. **No global singleton.** Customers instantiate `new Vibefollow({...})` themselves. Encourages dependency injection, makes testing easy.
6. **Batching opt-in, not on by default.** Auto-batching surprises customers when an event seems "lost" because the batch hasn't flushed. Default fires immediately; `vf.events.batch()` is a deliberate opt-in.

## Phased rollout

### Phase S0 — prerequisite (already authored)

- `docs/vibefollow-sdk.md` (this file).

### Phase S1 — level up the SDK (≈3–4 hours)

Land all "Required for v1" items 1–5 (retries, webhooks, typed errors, rename, README). Tests for each new module. Commit and push.

### Phase S2 — recommended polish (≈1–2 hours)

Land items 6–8 (batching, telemetry header, idempotency keys). Add tests.

### Phase S3 — publish (≈0.5 hour, requires npm account)

- Create `vibefollow` org on npm
- Add `NPM_TOKEN` to GitLab CI variables
- Add `publish-sdk` job to `.gitlab-ci.yml` (rules: tag-push on `sdk-v*`)
- Tag `sdk-v1.0.0` to trigger first publish
- Smoke-test: `npm install @vibefollow/sdk` in a scratch directory; instantiate; track a no-op event

### Phase S4 — docs integration (≈1 hour, blocks on Mintlify being set up)

- Add `@vibefollow/sdk` install snippet to Mintlify Quickstart page
- Each API-reference endpoint page gets a `TypeScript (SDK)` tab next to the `cURL` tab
- Link the SDK changelog from the docs navigation

### Phase S5 — defer (no work today)

- Python SDK when ≥3 customers ask for it
- CDN bundle when there's a public marketing-page integration
- GitHub OSS mirror when there's external interest

Total work to ship v1: **4–6 hours focused, plus the npm/CI plumbing.**

## When to revisit "should we buy a generator?"

Don't switch on vibes. Switch when **any one** of these is true:

1. We have **3+ SDK languages** and drift between them is causing support tickets.
2. The API has **>20 customer-facing resource types** and adding an endpoint takes >30 min per SDK.
3. We hit **$30k+ MRR** and customer-engineering time saved per month exceeds vendor cost ($500–2000/mo).
4. We add **streaming or realtime** API surface the hand-rolled client doesn't handle elegantly.

None of these are true today. Default re-evaluation: when we cross $20k MRR or 12 months from now, whichever comes first.

## Anti-patterns to avoid

- **Bundling dashboard endpoints into the SDK** (sequences, audiences, drafts). They're not the customer's job; wrapping them inflates the surface and creates support burden when customers misuse them.
- **Hand-writing the API reference docs** for endpoints the SDK doesn't cover. Use the OpenAPI spec → Mintlify pipeline so the long-tail endpoints stay accurate by construction.
- **Pre-shipping Python before TS demand is satisfied.** Vapor effort.
- **Shipping the SDK without webhook verification.** It's the #1 thing customers get wrong in production; the helper is 30 lines.
- **Versioning at `0.x` to "signal beta."** Customers downgrade trust on `0.x`. Ship `1.0.0` and use semver-major for breaking changes — that's what version numbers are for.

## Open questions (for product / founder decision before Phase S1)

1. **Class name.** `Vibefollow` (Stripe / Resend style) or `VibefollowClient` (explicit-is-better)? Lean toward `Vibefollow`.
2. **API path versioning.** Existing SDK posts to `/api/v1/users` and `/api/v1/events`. Confirm `v1` is intended (vs unversioned `/api/users`). Affects how breaking changes ship.
3. **Webhook payload shape.** Need to confirm the canonical `WebhookEvent` discriminated union — `event.type` + `event.data` per type. Should mirror what `EmailSendLog` + Postmark inbound webhooks already emit.
4. **API key prefix.** `sk_live_…` and `sk_test_…` (Stripe style) vs unprefixed UUID? Affects DX — prefixed keys can be detected accidentally-leaked in logs / git. Recommend `sk_live_` + `sk_test_`.
5. **`@vibefollow` npm org.** Need to register the org on npm before publish. Free, 1-minute step.
