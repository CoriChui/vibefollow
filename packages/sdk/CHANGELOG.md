# Changelog

All notable changes to `@vibefollow/sdk` are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-06-08 — `trial_expiring` property fix + 10-event doc consistency + Stripe import guide

### Changed

- **Breaking:** `users.trialExpiring(userId, { trialDays })` — the property was renamed from `daysLeft` to `trialDays`. The live `trial_expiring` trigger reads `properties.trialDays`; the previous `daysLeft` was silently ignored, so the helper never actually drove the trigger. TypeScript callers passing `{ daysLeft }` get a compile error and must rename to `{ trialDays }`. In practice you rarely need this helper — the trigger is derived automatically from the most recent `trial_started` event's `trialDays`, so calling `trialStarted(userId, { trialDays })` once is enough.

### Fixed

- The README and an internal `events.ts` comment described "canonical **9**" lifecycle events; corrected to **10** to match `package.json` and `STANDARD_EVENT_NAMES`. (The 10th helper, `usageThresholdReached`, shipped in 1.2.0; the prose lagged.)

### Added

- README "Importing existing customers from Stripe" section: founders with billing in Stripe can paste a read-only restricted key in the dashboard (**Import → Stripe**) for a one-time backfill of customers and subscription/invoice history as canonical lifecycle events, with welcome emails suppressed — a dashboard integration, not an SDK call. Matching docs-site pages added.

### Note

This property rename is technically a SemVer-major change. It ships as a minor because `2.0.0` is reserved for removing the deprecated `AIFollowups` alias, and the break is confined to one rarely-used helper (flagged above).

## [1.3.0] - 2026-05-28 — `suppressTriggers` flag on `events.batch()`

### Added

- `events.batch({ suppressTriggers: true })` — opt-in trigger suppression for historical seeding. Every `TrackedUser` touched by a suppressed batch gets `suppressTriggersUntil` set to a far-future date server-side, so trigger rules (welcome, onboarding_stall, etc.) won't fire retroactively for customers being migrated into Vibefollow from an existing user base. The watermark dissolves automatically the first time the user emits a normal (non-suppressed) event, so flipping back to live mode is a one-batch switch.
- The `batch()` factory now accepts the same `suppressTriggers` option as constructing an `EventBatch` directly.

### Wire-level change

The SDK now sends `suppressTriggers` (default `false`) alongside `events` in every POST to `/api/v1/events/batch`. The server-side endpoint already accepts the field; older SDK versions (1.2.x and below) that omit it remain compatible because the server defaults missing values to `false`.

### Why

Founders importing an existing user base into Vibefollow were sometimes shipping retroactive "welcome" emails to customers who'd signed up months earlier — a real production incident on 2026-05-27 with one customer sending 145+ welcomes from a backfill. CSV import has the same semantic via `fire_welcome_emails: false`; this brings the realtime API in line.

### Backwards compatibility

Fully additive. Calling `events.batch()` with no options (or with the prior `{ maxSize, maxAgeMs }` shape) sends `suppressTriggers: false` and behaves identically to 1.2.x.

## [1.2.1] - 2026-05-25 — npm description + keywords cover the 10th helper

### Changed

- `package.json` `description` now explicitly names the 10 typed lifecycle helpers, the `chunk()` utility, automatic retries, the typed error hierarchy, and edge-runtime support. The previous wording understated v1.2.0 by stopping at `identify users, emit lifecycle events, bulk-backfill from existing data, and verify webhook signatures` — accurate but missing half the surface a discovery search would care about.
- `keywords` extended with `webhooks`, `ai`, `claude`, `revenue-manager` for npm discovery.

### Backwards compatibility

Metadata-only release. No runtime behaviour changes, no API changes, no type changes. The `User-Agent` header bumps from `vibefollow-sdk/1.2.0` → `vibefollow-sdk/1.2.1` so backend logs reflect the new patch.

## [1.2.0] - 2026-05-22 — bulk endpoints + `chunk()` helper for backfills

### Added

- `users.identifyBulk(records)` — upsert up to 1,000 users in one POST. Returns `BulkIngestResponse` with per-record validation errors so a single bad row never sinks the batch. Idempotent via the existing `(project_id, external_user_id)` unique on `tracked_users`; chunks that 429 or 5xx are safe to retry.
- `events.bulk(records)` — same shape for events. Idempotent via the server-side `events_dedupe_unique` partial index; reimporting a backfill twice is a no-op.
- `chunk(input, size)` — exported generator that slices large arrays into ≤size slices for backfills > 1,000 records. Doesn't materialise the source twice, so 5M-row backfills stay flat-memory.
- Bulk types exported: `BulkUserRecord`, `BulkEventRecord`, `BulkIngestError`, `BulkIngestResponse`, and the `BULK_INGEST_MAX_RECORDS` constant.

### Why

The two SDK paths that existed before — per-record `identify()` / `track()` for live writes and `events.batch()`'s in-memory buffer for high-volume streaming — both made backfills awkward. Backfilling 50,000 users from a database export meant either 50,000 round-trips or a 5-minute wait while a batch buffer drained. The bulk endpoints close that gap: one POST per 1,000 records, partial-success error reporting, and the matching `chunk()` helper means a 50k backfill is a 50-iteration `for` loop with predictable memory.

### Backwards compatibility

Fully additive. The legacy `events.batch()` in-memory buffer and the `/api/v1/events/batch` endpoint behind it remain supported.

## [1.1.0] - 2026-05-19 — `usage_threshold_reached` canonical event

### Added

- `users.usageThresholdReached(userId, { usagePercent, meter?, limit? })` — 10th typed lifecycle helper. Emits `usage_threshold_reached`, the canonical event consumed by the backend's `plan_limit_upsell` trigger rule. Send when a user crosses a configurable usage threshold (default 80%) against a metered plan limit; `meter` is an optional free-form label and `limit` is the absolute cap if known.
- `STANDARD_EVENT_NAMES` now contains 10 entries (was 9); `StandardEventName` type updated transparently.

### Why

Before 1.1.0, the `plan_limit_upsell` trigger looked for an event named `usage_warning` that had no SDK helper and no place in `STANDARD_EVENT_NAMES`. Founders integrating via the SDK had no surface telling them to emit it, so the rule silently never fired for any SDK customer. The new canonical helper makes the contract self-documenting and type-safe.

## [1.0.3] - 2026-05-18 — dual ESM + CJS build

### Fixed

- The published package is now consumable from both ESM (`import`) and CommonJS (`require`) callers. Previously only an ESM entry was declared in `exports`, so any CJS consumer (e.g. a NestJS service compiled with `module: "CommonJS"`) hit `ERR_PACKAGE_PATH_NOT_EXPORTED: No "exports" main defined`.
- `dist/cjs/` ships a CommonJS build alongside the existing ESM build at `dist/`. The package marker `dist/cjs/package.json` carries `{ "type": "commonjs" }` so Node parses those `.js` files as CJS regardless of the parent `"type": "module"`.
- `exports["."]` now declares `import`, `require`, `types`, and `default` keys; `"main"` falls back to the CJS entry for tooling that doesn't read `exports`.

## [1.0.2] - 2026-05-18 — homepage repointed to docs site

### Changed

- `homepage` repointed from `https://vibefollow.com` to `https://docs.vibefollow.com/sdk/overview` (now that the docs site is live). `bugs.url` remains `https://vibefollow.com` until the `support@vibefollow.com` mailbox is provisioned.

## [1.0.1] - 2026-05-17 — metadata + prose casing fix

### Fixed

- `description` brand casing: `VibeFollow` → `Vibefollow` (the SDK class identifier `VibeFollow` stays unchanged; only marketing prose was corrected).
- `homepage` was `https://docs.vibefollow.com/sdk` (DNS unresolvable at publish time) — now `https://vibefollow.com`.
- Explicit `bugs.url` pointing at `https://vibefollow.com` so npm's auto-derivation no longer produces a `gitlab.com/.../issues` URL that leads to a sign-in wall (the repo is private).
- README prose now uses `Vibefollow` consistently; code identifiers, env var names, and class names are unchanged.
- Header literal corrected from `X-VibeFollow-Signature` to `X-Vibefollow-Signature` to match what the emission backend actually sends. HTTP headers are case-insensitive on read, so this is a documentation correction — verification continues to work for clients on `1.0.0`.

## [1.0.0] - 2026-05-15 — initial release

### Added

- `VibeFollow` client class with `users`, `events`, and `webhooks` resource APIs.
- `users.identify(userId, traits)` — upsert a user via `POST /api/v1/users`.
- 9 typed lifecycle helpers on `users` (`signedUp`, `trialStarted`, `featureUsed`, `onboardingStep`, `subscriptionChanged`, `subscriptionCancelled`, `paymentFailed`, `trialExpiring`, `userInvited`).
- `events.track(name, userId, properties?)` — generic event emission.
- `events.batch({ maxSize?, maxAgeMs? })` — in-memory queue with auto-flush at size, age, or on explicit `flush()`.
- `webhooks.constructEvent(rawBody, signatureHeader, secret, options?)` — Stripe-compatible HMAC SHA-256 verification with replay protection (default ±5 minute window).
- Typed error class hierarchy: `VibeFollowError`, `AuthError`, `ValidationError`, `RateLimitError`, `ServerError`, `NetworkError`, `WebhookSignatureError`.
- Automatic retries with exponential backoff + jitter on `NetworkError`, `ServerError`, and `RateLimitError`. `Retry-After` honored for 429 responses.
- Per-request `AbortController` timeout (default 10s, configurable).
- Auto-generated `Idempotency-Key` (UUID v4) on every request; overridable.
- `User-Agent: vibefollow-sdk/<version>` header for backend observability of outdated clients.
- `SDK_VERSION` constant exported as the single source of truth (synced with `package.json` via CI).
- `WebhookEvent` discriminated union covering `email.opened`, `email.clicked`, `email.bounced`, `email.replied`, `email.unsubscribed`.
- `STANDARD_EVENT_NAMES` const tuple plus `StandardEventName` type, inlined from the lifecycle engine.
- Deprecated `AIFollowups` alias re-exported for back-compat with `@ai-revenue-manager/sdk` consumers. Removed in v2.0.0.
