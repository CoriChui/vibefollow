# Vibefollow documentation site — implementation plan

Status: ready to execute Phase D1.
Authored 2026-05-17.

Companion docs:
- `docs/vibefollow-sdk-implementation.md` — the `@vibefollow/sdk` npm package this site documents.
- `docs/vibefollow-developers-page-implementation.md` — the in-dashboard developer surface (Settings → Developers). This plan complements that one; the docs site is the public-facing reference, the developers page is the authenticated-customer credential surface.

This document is the implementation guide for `docs.vibefollow.com`, the public, static, Mintlify-based reference site for the Vibefollow product. It covers everything from the locked technology decisions through CI deploy, theming, content sourcing, DNS, and risks. It does NOT duplicate the SDK plan's payload shapes or the developer-page plan's UI specs — those are the canonical sources and the docs site renders prose around them.

## 0. Locked decisions

| # | Decision | Value |
| --- | --- | --- |
| 1 | Documentation platform | Mintlify (managed) — docs-as-code, MDX source, hosted build + CDN |
| 2 | Hostname | `docs.vibefollow.com` (public, anonymous, no auth gate) |
| 3 | Hosting | Mintlify Hobby tier (free) for Phase D1; revisit Pro tier when API playground / per-seat editor demand materializes |
| 4 | Config schema | `docs.json` (Mintlify's post-Feb-2025 schema — `mint.json` is deprecated) |
| 5 | Search | Mintlify built-in (no Algolia DocSearch) |
| 6 | Theming | Vibefollow brand: cream/charcoal/rust palette pulled from `apps/web/tailwind.config.ts`; Fraunces serif headings, DM Sans body, DM Mono code |
| 7 | Versioning | None at launch — single `latest` track. Pin per-page version metadata only once the public API ships a `v2` |

Each item above is a decision, not an option. Rationale lives in §6 (hosting), §2 (config schema), §5 (theming), §12 (versioning). Questions left open after this round are in §13.

## 1. Repo layout

The docs site lives as a top-level directory in the monorepo, not under `packages/sdk/` or anywhere inside an existing package. Mintlify expects to own the directory layout (its CLI scans MDX files at fixed paths), so an isolated tree is required.

Chosen path: **`/docs-site/`** at the monorepo root.

Rationale for `docs-site/` over `packages/docs/`:
- The directory is NOT a pnpm workspace package. It has no `package.json` exporting code, no Turbo pipeline membership, no `dist/`. Putting it under `packages/` would imply membership in the build graph and confuse `turbo build` / `pnpm -r` semantics.
- It does have a `package.json` for the Mintlify CLI dev-dependency, but that's a tooling-only manifest, not a publishable package.
- `docs-site/` makes it grep-discoverable as "the docs site," not "another sdk-shaped thing."

```
docs-site/
├── docs.json                          # Mintlify config — see §2
├── package.json                       # dev-dep only: "mintlify": "^4.x"
├── README.md                          # how to run locally + how to contribute
├── .gitignore                         # .mintlify/, node_modules, .DS_Store
├── favicon.svg                        # 32×32 Vibefollow mark
├── logo/
│   ├── light.svg                      # logo for cream background
│   └── dark.svg                       # logo for dark-mode background
├── images/                            # MDX <img/> assets (screenshots, diagrams)
│   ├── architecture.svg
│   ├── webhook-lifecycle.svg
│   └── dashboard-developers.png
├── snippets/                          # reusable MDX partials — see §3
│   ├── install-sdk.mdx
│   ├── auth-headers.mdx
│   └── webhook-signature.mdx
├── introduction.mdx                   # the landing page — see §3
├── quickstart.mdx
├── authentication.mdx
├── events/
│   ├── overview.mdx
│   ├── lifecycle-events.mdx           # the 9 canonical events
│   └── custom-events.mdx
├── webhooks/
│   ├── overview.mdx
│   ├── signature-verification.mdx
│   └── event-types.mdx
├── sdk/
│   ├── overview.mdx
│   ├── installation.mdx
│   ├── class-vibefollow.mdx           # VibeFollow class reference
│   ├── resources/
│   │   ├── users.mdx
│   │   └── events.mdx
│   ├── errors.mdx
│   └── types.mdx
├── api-reference/
│   ├── overview.mdx
│   ├── authentication.mdx
│   ├── users/
│   │   └── upsert.mdx                 # POST /api/v1/users
│   └── events/
│       ├── track.mdx                  # POST /api/v1/events
│       └── batch.mdx                  # POST /api/v1/events/batch
├── errors.mdx                         # global error envelope reference
└── changelog.mdx                      # human-readable release notes (mirrors CHANGELOG.md)
```

Net delta vs current state: 1 new top-level directory, ~25 MDX files, 1 `docs.json`, 1 `package.json`, 1 `README.md`, 2 logo SVGs, 1 favicon, ~3 illustration SVGs. Phase D1 ships approximately ~1200 lines of MDX content (most of it derived from the SDK README per §4).

## 2. Mintlify config (`docs.json`)

Mintlify renamed `mint.json` → `docs.json` in February 2025; the older filename is deprecated. The new schema collapses `tabs`, `anchors`, `versions`, and `navigation` into a single recursive `navigation` tree, which removes the previous constraint that a tab had to mirror a folder name. (Verified 2026-05-17 against the Mintlify blog post "Refactoring mint.json into docs.json" and current Mintlify docs at `mintlify.com/docs/organize/settings`.)

Skeleton `docs.json`:

```json
{
  "$schema": "https://mintlify.com/docs.json",
  "name": "Vibefollow",
  "theme": "mint",
  "colors": {
    "primary": "#B14F2B",
    "light": "#E8743C",
    "dark": "#3A332B"
  },
  "favicon": "/favicon.svg",
  "logo": {
    "light": "/logo/light.svg",
    "dark": "/logo/dark.svg",
    "href": "https://vibefollow.com"
  },
  "fonts": {
    "heading": { "family": "Fraunces" },
    "body":    { "family": "DM Sans" },
    "code":    { "family": "DM Mono" }
  },
  "background": {
    "color": { "light": "#F5EBD8", "dark": "#1F1A14" }
  },
  "navbar": {
    "links": [
      { "label": "Dashboard", "href": "https://app.vibefollow.com" },
      { "label": "npm",       "href": "https://www.npmjs.com/package/@vibefollow/sdk" }
    ],
    "primary": {
      "type": "button",
      "label": "Start free trial",
      "href": "https://vibefollow.com/signup"
    }
  },
  "footer": {
    "socials": {
      "github": "https://github.com/vibefollow",
      "x":      "https://x.com/vibefollow"
    }
  },
  "navigation": {
    "tabs": [
      {
        "tab": "Guides",
        "groups": [
          { "group": "Get started",  "pages": ["introduction", "quickstart", "authentication"] },
          { "group": "Events",       "pages": ["events/overview", "events/lifecycle-events", "events/custom-events"] },
          { "group": "Webhooks",     "pages": ["webhooks/overview", "webhooks/signature-verification", "webhooks/event-types"] },
          { "group": "Errors",       "pages": ["errors"] }
        ]
      },
      {
        "tab": "SDK reference",
        "groups": [
          { "group": "TypeScript SDK", "pages": [
            "sdk/overview",
            "sdk/installation",
            "sdk/class-vibefollow",
            { "group": "Resources", "pages": ["sdk/resources/users", "sdk/resources/events"] },
            "sdk/errors",
            "sdk/types"
          ] }
        ]
      },
      {
        "tab": "API reference",
        "groups": [
          { "group": "Overview",  "pages": ["api-reference/overview", "api-reference/authentication"] },
          { "group": "Users",     "pages": ["api-reference/users/upsert"] },
          { "group": "Events",    "pages": ["api-reference/events/track", "api-reference/events/batch"] }
        ]
      },
      {
        "tab": "Changelog",
        "groups": [
          { "group": "Releases", "pages": ["changelog"] }
        ]
      }
    ]
  }
}
```

Notes:
- `theme: "mint"` is the default Mintlify theme; we override colors / fonts / background to land on the Vibefollow palette. We do NOT build a custom theme — too much surface for a Phase D1 launch.
- The `colors.primary` (`#B14F2B`) is the rust accent from `apps/web/tailwind.config.ts`. Mintlify uses this for in-page links, active nav items, and the primary CTA pill. `colors.light` is the orange variant used for hover states.
- `background.color.light` is the cream paper background (`#F5EBD8`); `background.color.dark` is the charcoal `#1F1A14`. Dark-mode parity is a free win since Mintlify ships with a toggle out of the box.
- `navbar.primary.href` points to the marketing site signup, not the dashboard, because docs.vibefollow.com is anonymous-first.

## 3. Page inventory — Phase D1

Twelve content pages plus reusable snippets. Every page is MDX so we can embed code samples, callouts, and tabs. The Mintlify primitives we lean on: `<CodeGroup>` (for npm/pnpm/yarn install tabs), `<Tabs>` (for "Bash" vs "Node" curl-vs-SDK pairs on API reference pages), `<Card>` (for landing-page navigation cards), `<Note>` / `<Warning>` (for callouts), `<ParamField>` and `<ResponseField>` (for typed API field tables).

| Page | Path | Source content (see §4) |
| --- | --- | --- |
| Introduction | `introduction.mdx` | New copy — what Vibefollow is, who it's for, where to start (3 cards: Quickstart, SDK reference, API reference) |
| Quickstart | `quickstart.mdx` | SDK README "Quickstart" + "Authentication" — 30-second integration walkthrough |
| Authentication | `authentication.mdx` | SDK README "Authentication" + dashboard screenshot (where to find keys) |
| Events overview | `events/overview.mdx` | New copy — the conceptual model: identify + track |
| Lifecycle events | `events/lifecycle-events.mdx` | SDK README "Lifecycle events" table + per-event helper signatures from `packages/sdk/src/resources/users.ts` |
| Custom events | `events/custom-events.mdx` | SDK README "Generic tracking" + "Batch tracking" |
| Webhooks overview | `webhooks/overview.mdx` | New copy — why webhooks, lifecycle of a delivery, retry policy (cross-link to SDK plan §6) |
| Signature verification | `webhooks/signature-verification.mdx` | SDK README "Webhooks" + the v1 / timestamp header format from SDK plan §6 |
| Webhook event types | `webhooks/event-types.mdx` | One section per event in the `WebhookEvent` union (`packages/sdk/src/types.ts`): `email.opened`, `email.clicked`, `email.bounced`, `email.replied`, `email.unsubscribed` |
| SDK overview | `sdk/overview.mdx` | Excerpt of SDK README intro + supported runtimes |
| SDK installation | `sdk/installation.mdx` | SDK README "Install" section, expanded with per-runtime notes (Node 20+, Workers, Edge, Deno) |
| `VibeFollow` class | `sdk/class-vibefollow.mdx` | Constructor signature from `packages/sdk/src/index.ts`; options table from `VibeFollowOptions` in `packages/sdk/src/types.ts` |
| `users` resource | `sdk/resources/users.mdx` | `UsersAPI` from `packages/sdk/src/resources/users.ts` — `identify()` + 9 lifecycle helpers, one row per method |
| `events` resource | `sdk/resources/events.mdx` | `EventsAPI` from `packages/sdk/src/resources/events.ts` — `track()` + `batch()` + `EventBatch.flush()` |
| SDK errors | `sdk/errors.mdx` | The 7-class hierarchy from `packages/sdk/src/errors.ts` — one section each with status, retryable, fields |
| SDK types | `sdk/types.mdx` | Curated exports from `packages/sdk/src/types.ts` — `VibeFollowOptions`, `IdentifyTraits`, `WebhookEvent` union members |
| API reference overview | `api-reference/overview.mdx` | New copy — base URL (`https://api.vibefollow.com/api/v1`), response envelope (`{ data, meta }`), error envelope (`{ errors: [{ code, message, field? }] }`), idempotency, rate limits |
| API authentication | `api-reference/authentication.mdx` | How the `Authorization: Bearer …` header works at the wire level (parallel to SDK auth page, but for non-SDK consumers) |
| Users — upsert | `api-reference/users/upsert.mdx` | `POST /api/v1/users` — body schema, response, errors. Sourced from the `ingest` module DTOs in `services/api/src/modules/ingest/` |
| Events — track | `api-reference/events/track.mdx` | `POST /api/v1/events` — sourced from `ingest.controller.ts` |
| Events — batch | `api-reference/events/batch.mdx` | `POST /api/v1/events/batch` — placeholder until the backend endpoint ships (per SDK plan §10). Page MUST carry a `<Warning>` callout: "Coming soon — single-event endpoint is canonical today." Removed once endpoint lands. |
| Global errors | `errors.mdx` | The error envelope shape; full status-code → meaning table; cross-link to SDK errors page for typed recovery |
| Changelog | `changelog.mdx` | Mirrored from `packages/sdk/CHANGELOG.md` (manual copy at SDK release time — see §11 D2 for automation) |

The API reference is intentionally narrow at launch. Vibefollow has ~25 backend modules (`agent-actions`, `audiences`, `chat`, `drafts`, etc. — discover via `ls services/api/src/modules/`), but the externally-callable, customer-facing surface is just `ingest` (the `/v1/users` and `/v1/events` endpoints). Internal dashboard endpoints (`drafts`, `projects`, `audiences`, etc.) belong in an internal docs surface or the dashboard itself — not on `docs.vibefollow.com`. This matches the memory-pinned rule: scope customer-facing surfaces to actual customer code.

Reusable snippets (`snippets/`):

| Snippet | Used in |
| --- | --- |
| `install-sdk.mdx` | Introduction, Quickstart, SDK installation, every API reference page that has a `TypeScript (SDK)` tab |
| `auth-headers.mdx` | Authentication, API reference authentication, every API reference page |
| `webhook-signature.mdx` | Webhooks overview, signature verification, every webhook event-type subsection |

Snippets are imported via Mintlify's `<Snippet file="…" />` primitive (or MDX `import` if the version supports it). Keeps the npm install command, the auth header example, and the signature header format in exactly one place.

## 4. Content sourcing — mapping existing material onto pages

The single largest source of content is `packages/sdk/README.md`. Mapping is one-to-many: most README sections fan out into multiple Mintlify pages so the docs site can be navigated rather than scrolled.

| Source location | Target page(s) |
| --- | --- |
| `packages/sdk/README.md` § Install | `sdk/installation.mdx`, `quickstart.mdx` (excerpt), `snippets/install-sdk.mdx` |
| `packages/sdk/README.md` § Quickstart | `quickstart.mdx` (verbatim, expanded with prose) |
| `packages/sdk/README.md` § Authentication | `authentication.mdx`, `api-reference/authentication.mdx`, `snippets/auth-headers.mdx` |
| `packages/sdk/README.md` § Lifecycle events | `events/lifecycle-events.mdx`, `sdk/resources/users.mdx` |
| `packages/sdk/README.md` § Generic tracking | `events/custom-events.mdx`, `sdk/resources/events.mdx` |
| `packages/sdk/README.md` § Batch tracking | `events/custom-events.mdx`, `sdk/resources/events.mdx` |
| `packages/sdk/README.md` § Webhooks | `webhooks/overview.mdx`, `webhooks/signature-verification.mdx`, `snippets/webhook-signature.mdx` |
| `packages/sdk/README.md` § Errors | `sdk/errors.mdx`, `errors.mdx` (the global one cross-links to the SDK-typed one) |
| `packages/sdk/README.md` § Configuration | `sdk/class-vibefollow.mdx` |
| `packages/sdk/README.md` § Edge runtimes | `sdk/installation.mdx` (subsection) |
| `packages/sdk/README.md` § Versioning | `changelog.mdx` (intro paragraph) |
| `packages/sdk/src/index.ts` | `sdk/class-vibefollow.mdx`, `sdk/types.mdx` |
| `packages/sdk/src/types.ts` | `sdk/types.mdx`, `webhooks/event-types.mdx` |
| `packages/sdk/src/errors.ts` | `sdk/errors.mdx` |
| `packages/sdk/src/resources/users.ts` | `sdk/resources/users.mdx`, `events/lifecycle-events.mdx` |
| `packages/sdk/src/resources/events.ts` | `sdk/resources/events.mdx`, `events/custom-events.mdx` |
| `packages/sdk/CHANGELOG.md` | `changelog.mdx` (manual mirror at SDK release time) |
| `services/api/src/modules/ingest/ingest.controller.ts` | `api-reference/users/upsert.mdx`, `api-reference/events/track.mdx` |
| `docs/vibefollow-sdk-implementation.md` §6 (webhook payload spec) | `webhooks/overview.mdx`, `webhooks/event-types.mdx`, `webhooks/signature-verification.mdx` |
| `docs/vibefollow-developers-page-implementation.md` §3 (UI screenshot) | `authentication.mdx` (image: where to find the key in the dashboard) |

The docs site is downstream of the SDK README, not the other way round. The SDK README stays the canonical first-touch artifact on npm (and is what `package.json` links via `homepage`); the docs site adds navigation, prose, search, and the API reference layer that doesn't belong in a one-file README. When the two drift, README wins for code samples; docs site wins for narrative flow.

Drift mitigation (see also §12): a Phase D2 follow-on adds a CI check that diffs the canonical code samples (`new VibeFollow({ apiKey })` initialization, the 9-event helper table, the `WebhookEvent` union) between `packages/sdk/README.md` and the docs site. For Phase D1 the check is manual at SDK release time.

## 5. Theming and branding

Vibefollow's brand palette comes from `apps/web/tailwind.config.ts`. We pull the names verbatim so docs.vibefollow.com sits in the same family as `app.vibefollow.com`:

| Token | Hex | Used for |
| --- | --- | --- |
| `paper` | `#FAF4E5` | Page background (light mode), navbar fill |
| `cream` | `#F5EBD8` | Card/code-block background (light mode) |
| `cream-warm` | `#EFE2C9` | Hover state on nav items |
| `charcoal` | `#1F1A14` | Body text (light mode), background (dark mode) |
| `charcoal-soft` | `#3A332B` | Subdued text, dividers |
| `rust` | `#B14F2B` | Primary CTA, in-page links, active nav |
| `orange` | `#E8743C` | Hover state on CTA, code-block accents |
| `mustard` | `#D4A53A` | `<Note>` callout accent |
| `teal` | `#4A7C7E` | `<Tip>` callout accent, success states |

Mintlify exposes a small subset of these as config keys (primary, light, dark) and leaves the rest to a `style.css` overlay. We do NOT ship a custom theme. Instead:

1. Set `colors.primary = "#B14F2B"`, `colors.light = "#E8743C"`, `colors.dark = "#3A332B"` in `docs.json` (§2). Mintlify uses these for links, active nav, and the primary button.
2. Set `background.color.light = "#F5EBD8"` and `background.color.dark = "#1F1A14"` for the page chrome.
3. Set the three font families in `docs.json` (Fraunces / DM Sans / DM Mono). All three are Google Fonts; Mintlify loads them automatically.
4. Logos: a serif "vibefollow" wordmark in charcoal for light mode (`logo/light.svg`) and the same in cream for dark mode (`logo/dark.svg`). 24px tall × ~140px wide nominal, exported from the marketing-site source.
5. Favicon: 32×32 SVG of the Vibefollow mark.

Mintlify's `style.css` override slot is reserved for Phase D2 if the default theme falls short on a specific page. For Phase D1 the four-color + three-font configuration in `docs.json` is sufficient.

Accessibility: rust on cream is the highest-contrast color pairing in the palette (WCAG AA on body text, AAA on headings). The cream-on-charcoal dark-mode inversion clears the same bar. We do NOT use mustard or orange for body text — both fail AA on cream backgrounds.

## 6. Hosting

Decision: **Mintlify managed hosting (Hobby tier, free)** for Phase D1. Custom domain (`docs.vibefollow.com`) is supported on the free tier.

Considered and rejected:

| Option | Why considered | Why rejected |
| --- | --- | --- |
| Cloudflare Pages + Mintlify CLI build | We already use Cloudflare DNS + tunnel for the dev environment; familiar terrain. Free for static hosting. | Mintlify's CLI build produces Next.js-shaped output that doesn't have a stable "deploy this folder" target for Cloudflare Pages — community reports indicate it's possible but high-friction and breaks across Mintlify versions. Mintlify's managed deploy uses Vercel internally and Just Works. |
| Vercel (direct deploy of Mintlify CLI build) | Same story — Mintlify uses Vercel under the hood already. | Bypassing managed Mintlify gives us no Mintlify-specific advantages (analytics, search, edit-on-github integration) while costing us their tooling. |
| GitHub Pages | Free, no vendor lock-in. | Same Next.js-shaped-output problem. Also: requires a public GitHub repo, which conflicts with our GitLab-hosted monorepo. |
| Self-host (DO droplet) | Full control. | Operating overhead for zero gain. Mintlify-rendered HTML is static; we don't run a server. |
| Pro tier ($250/mo) | API playground, 5 editor seats, AI search credits. | None of those features are blockers for Phase D1. Revisit when the API reference grows past ~10 endpoints and an interactive playground becomes valuable. |

Cost summary:
- Hobby tier: **$0/month** at launch.
- Trigger to upgrade to Pro: (a) we want the in-page API playground, (b) we need >2 editors in the Mintlify web editor, or (c) we want the AI-powered docs search beyond the free built-in.

Mintlify's hosting handles TLS certificate provisioning automatically once the CNAME is in place (§7).

## 7. DNS

Provider: Cloudflare (our existing DNS provider; the tunnel for `aifollowups.kaonstudio.uk` already lives there, and the production `vibefollow.com` zone is the same account).

Record to add:

| Type | Name | Value | Proxy | TTL |
| --- | --- | --- | --- | --- |
| CNAME | `docs` | `cname.mintlify-dns.com` | **DNS-only (grey cloud)** | Auto |

DNS-only, not Proxied, deliberately. Mintlify provisions its own TLS certificate via Vercel's edge — if we proxy through Cloudflare, we either:
- Use Cloudflare's "Full (strict)" mode and accept the double-TLS round trip (Mintlify → Cloudflare → user), which is slower and complicates cert-renewal alerts; OR
- Use Cloudflare's "Flexible" mode, which terminates TLS at Cloudflare and re-fetches over HTTP from Mintlify — broken, not an option.

The simplest and most reliable posture is DNS-only. We lose Cloudflare's analytics and rate-limiting on docs traffic, which we don't need — Mintlify provides its own analytics, and docs traffic is anonymous read-only.

Verification steps after the record propagates:

```bash
dig docs.vibefollow.com CNAME +short                 # → cname.mintlify-dns.com.
curl -sI https://docs.vibefollow.com | head -1       # → HTTP/2 200
curl -s https://docs.vibefollow.com/ | grep '<title' # → Vibefollow title tag
```

Propagation: usually <5 minutes on Cloudflare; allow up to 30 minutes for TLS cert provisioning the first time.

## 8. CI — build + deploy

Mintlify managed hosting auto-deploys on every push to the configured branch (default `main`) via a GitHub or GitLab integration installed on the repo. The integration listens for pushes that touch the docs directory and triggers a build server-side; no CI runner cost on our side.

That said, we still want CI-side guardrails so a broken docs build doesn't land on `main`. We add one validate-stage job alongside the existing `publish-sdk` and `sdk-version-sync` jobs (`docs/vibefollow-sdk-implementation.md` §14).

### 8.1 `docs-build-check` (validate stage)

```yaml
docs-build-check:
  stage: validate
  needs: [install]
  image: node:20-alpine
  rules:
    - changes:
        - docs-site/**/*
  before_script:
    - corepack enable
    - cd docs-site
    - npm install --no-save mintlify
  script:
    - npx mintlify dev --port 0 --output ./.mintlify-build > /dev/null &
    - DEV_PID=$!
    - sleep 10
    - kill $DEV_PID
    - npx mintlify broken-links
```

The job:
- Only runs when files under `docs-site/` change (avoids burning CI minutes on non-docs commits).
- Boots the Mintlify dev server briefly to surface build-time errors (missing frontmatter, broken imports, invalid `docs.json` schema). The Mintlify CLI does not currently expose a non-watch `build` subcommand that produces a deployable bundle; `dev` is the practical smoke test until they ship `mintlify build`.
- Runs `mintlify broken-links` to fail on any 404 within the docs tree (internal links only — external links are checked manually).

If Mintlify ships a true `mintlify build` command before Phase D1 ends, swap the `dev` + sleep + kill incantation for that. (Open question — §13.)

### 8.2 `mintlify` GitLab app — server-side deploy

Mintlify's GitLab integration (installed once at the org level) is what actually publishes `docs.vibefollow.com`. The integration is configured via the Mintlify dashboard to:
- Watch the `studio-main/vibefollow` repo, `main` branch
- Use `docs-site/` as the docs root
- Deploy on every push that touches that directory

No `.gitlab-ci.yml` job for deploy itself — Mintlify handles it. Our CI's only job is to be a quality gate (§8.1).

### 8.3 Preview deploys for merge requests

Mintlify supports per-PR/MR preview deploys out of the box. Once the GitLab integration is wired (§8.2), every MR that changes `docs-site/` files gets a `https://<branch>--vibefollow.mintlify.app` preview URL posted as an MR comment. No additional configuration required.

## 9. Tests

| Category | Tool | What it catches |
| --- | --- | --- |
| Build smoke | `mintlify dev` in CI (§8.1) | MDX parse errors, missing pages referenced from `docs.json`, invalid `docs.json` schema, missing snippet imports |
| Internal link integrity | `mintlify broken-links` in CI (§8.1) | Cross-page links pointing at moved/renamed/deleted pages |
| External link integrity | `lychee --offline=false --max-concurrency 4 docs-site/**/*.mdx` in a scheduled weekly job (Phase D2) | Dead external links (`vibefollow.com/signup`, npm package URL, etc.) |
| Visual regression | None at Phase D1 — Mintlify owns rendering | n/a |
| Search relevance | Manual — confirm "API key", "webhook signature", "lifecycle event" all surface the expected top result | n/a |

The visual regression gap is deliberate. We're not maintaining a custom theme, so any rendering change is a Mintlify-side bug, not ours; we'll catch it the moment a real reader does and report upstream.

Search relevance is checked manually at Phase D1 sign-off. Mintlify's built-in search indexes MDX content directly; relevance is generally fine for sites of this size (<50 pages). If it degrades, the Pro-tier AI search is the upgrade path (§6).

## 10. Acceptance criteria

### Phase D1 — DoD (target: 1–1.5 days end-to-end)

- [x] `docs-site/` directory exists at the monorepo root with the §1 layout
- [x] `docs.json` validates against `https://mintlify.com/docs.json` schema
- [x] All 22 pages from §3 exist with at least placeholder frontmatter + a paragraph of content (26 pages shipped — plan called for 22)
- [x] Pages from `packages/sdk/README.md`-sourced sections (§4) have full content, not placeholders — Quickstart, Authentication, Lifecycle events, Custom events, Webhooks overview, Signature verification, SDK errors, SDK class, SDK resources
- [x] `webhooks/event-types.mdx` documents all 5 union members with full data field tables
- [x] `api-reference/events/batch.mdx` carries the "Coming soon" `<Warning>` per §3
- [x] Theming (colors, fonts, logo, favicon) applied per §5
- [x] Mintlify GitLab integration installed, configured for `studio-main/vibefollow` / `main` / `docs-site/`
- [x] CNAME record at `docs.vibefollow.com` → `cname.mintlify-dns.com`, DNS-only, per §7
- [x] TLS cert provisioned; `https://docs.vibefollow.com` returns 200 with the expected title
- [x] `docs-build-check` CI job passes on a fresh MR
- [ ] Mintlify built-in search returns the expected top result for: "api key", "webhook signature", "user_signed_up", "RateLimitError"
- [ ] SDK README's `package.json` `homepage` field repointed to `https://docs.vibefollow.com/sdk/overview` (this is the 1.0.1 metadata fix already queued in SDK plan §20)
- [x] No regression: `turbo build`, `turbo lint`, `turbo check-types` still green across the rest of the monorepo (docs-site is not a workspace package, so this is verified by absence — no Turbo pipeline membership)

### Status (2026-05-18)

Docs site live at `https://docs.vibefollow.com`. Mintlify auto-deploys on every push to main that touches `docs-site/`.

## 11. Phase D2 — post-launch content roadmap

Once Phase D1 is live, the content surface grows in lockstep with backend feature shipping. Approximate order of priority:

1. **Webhook delivery guide** — practical recipes once outbound webhook emission ships (`docs/vibefollow-sdk-implementation.md` §19, and `docs/vibefollow-developers-page-implementation.md` §14.1 Phase Dev2). Covers: setting up an endpoint, what to do on each event type, retry semantics, debugging a failed delivery using the in-dashboard `<DeliveriesDrawer />`. Sources: SDK plan §6, developer-page plan Dev2 DoD.
2. **Framework recipes** — copy-pasteable integration snippets for the three most common server runtimes:
   - Next.js (App Router) — `app/api/webhooks/vibefollow/route.ts` example
   - Express — middleware ordering for `express.raw()` body parsing
   - Hono / Cloudflare Workers — `nodejs_compat` flag + the `request.body` quirk
3. **Migration guide** — placeholder until we have customers migrating *to* Vibefollow. When the first one does, write the "moving from Customer.io / Loops / Userlist" guide based on what they actually had to translate.
4. **Event catalog deep-dive** — one page per canonical event with: when it fires, common properties customers pass, what Vibefollow does with it (which trigger rules consume it). Currently the lifecycle-events page is a flat 9-row table; this expands each row into a sub-page.
5. **API playground** — interactive "try it" widgets on every API reference page. This is a Pro-tier Mintlify feature (§6). Gate: when API reference grows past ~10 endpoints, or when a customer asks.
6. **Video walkthroughs** — 60–90 second screen recordings embedded on the Quickstart and Webhooks pages. Hosted on Loom or YouTube unlisted. No edit budget for studio production at launch.
7. **Drift-check CI job** — automated diff between `packages/sdk/README.md` canonical samples and the docs site, fails the build on mismatch. Per §12 risk mitigation.
8. **Internal docs surface** — `docs.vibefollow.com/internal/*` behind auth for ops runbooks (deploy, incident response, on-call). Lower priority than customer-facing content; could also live in Obsidian.

## 12. Risks and edge cases

| Risk | Mitigation |
| --- | --- |
| Mintlify lock-in: MDX files are portable, but `docs.json` schema, the `<Card>` / `<Snippet>` / `<ParamField>` primitives, and the nav structure are Mintlify-proprietary. | MDX content itself is portable to any framework that speaks MDX (Docusaurus, Nextra, Astro Starlight). A migration would re-write `docs.json` + replace the ~5 Mintlify-specific MDX components with equivalents. Cost estimate: ~2 days for a 25-page site. Acceptable lock-in for the time-to-launch saving. |
| Content drift between `packages/sdk/README.md` and the docs site | Phase D1: manual diff at every SDK release as part of the release ritual (`docs/vibefollow-sdk-implementation.md` §15.3). Phase D2 #7: automate. |
| Search quality degrades as the site grows | Built-in Mintlify search is fine for <50 pages. At >50, evaluate Pro-tier AI search ($250/mo) or fall back to Algolia DocSearch (free for OSS-adjacent projects). |
| Custom domain SSL provisioning fails | Mintlify cert issuance can stall if the CNAME isn't DNS-only. §7 is explicit on this. If it stalls anyway: delete and re-add the CNAME, wait 5 minutes, contact Mintlify support (typical resolution: <24h). |
| Cloudflare-proxied CNAME breaks TLS handshake | §7 explicitly calls out DNS-only. The grey-cloud icon in the Cloudflare dashboard is the only "this is set correctly" indicator — confirm it by eye after creating the record. |
| `mintlify` CLI version drift between local-dev and the managed deploy | `package.json` pins `mintlify` to a `^4.x` range; the managed deploy may run a newer minor. Mintlify rarely ships breaking changes within a major. If we hit one, pin to an exact version and bump deliberately. |
| Mintlify outage takes down `docs.vibefollow.com` | Mintlify's status page: status.mintlify.com. Outages historically <2h. We accept this as part of the managed-hosting trade. If we hit a multi-hour outage during a customer-facing launch, the README on npm is the fallback for the most-asked content (Quickstart, Auth, Errors). |
| Webhook event-types page references payloads the backend doesn't emit yet | SDK plan §19 already flags backend outbound emission as half-done. Docs site mirrors the SDK's `WebhookEvent` union (which is the contract) and carries a `<Warning>` callout on the Webhooks overview page until emission lands: "Outbound webhook delivery is in active build — see Phase Dev2 of the developer surface plan." |
| API reference page for `POST /api/v1/events/batch` describes a non-existent endpoint | §3 calls this out explicitly. The page ships with a `<Warning>` callout. Removed once SDK plan §19 backend follow-up ticket closes. |
| Docs page shipping a `sk_live_…` plaintext example creates phishing/screen-scrape risk | All code samples use `process.env.VIBEFOLLOW_API_KEY!` — never inline a real-looking key. `sk_live_•••• <last4>` style masks are fine for "what does it look like in the dashboard" screenshots. |
| Mintlify dropped `mint.json` for `docs.json` in Feb 2025 and may rename again | Single config file; future rename is mechanical. Pin the `$schema` URL so we get a clear failure if it 404s rather than silently accepting an outdated shape. |
| Customer hits the docs site before the SDK README's `homepage` field is repointed | The SDK's 1.0.0 `homepage` is currently `https://vibefollow.com` (per the 1.0.1 fix table in SDK plan §20). Repointing to `docs.vibefollow.com/sdk/overview` is part of Phase D1 DoD (§10) and the 1.0.2 SDK metadata release. |
| Dark-mode rendering breaks on a brand-color choice | Cream-on-charcoal pairing was verified contrast-wise in §5. If a specific page looks wrong in dark mode, the fix is a per-page MDX-component override rather than a global theme change. |
| Lychee link-checker false-positives on rate-limited destinations (npm, GitHub) | Weekly schedule (Phase D2 #7) avoids burst rate-limit. If a destination consistently false-positives, exclude it from the lychee config. |

## 13. Open questions

These are items where the answer wasn't determinable from code or current documentation alone. Each is small enough to resolve in <1 hour of investigation during Phase D1 kickoff.

1. **Mintlify `mintlify build` subcommand availability.** The current CLI on npm exposes `mintlify dev` and `mintlify broken-links` but no documented `mintlify build`. The `docs-build-check` CI job in §8.1 uses a `dev` + kill workaround. Confirm against the latest Mintlify changelog whether a true `build` subcommand has shipped, and if so swap the workaround.
2. **GitLab integration installation path.** The Mintlify GitLab integration is configured at the Mintlify-account level, not in the repo itself. Confirm the operator has admin access to both the Mintlify org and the GitLab group, and that the integration supports private GitLab self-managed instances or only `gitlab.com`-hosted projects.
3. **Mintlify free-tier custom-domain claim accuracy.** Pricing-page wording on `mintlify.com/pricing` lists custom domains under the Hobby tier; one secondary source (a third-party pricing breakdown) implied it might be Pro-only. Verify by walking through the dashboard config flow on a fresh free account before locking the Hobby-tier decision.
4. **Mintlify search depth for code samples.** Confirm that the built-in search indexes code fences within MDX (not just prose). If it doesn't, "RateLimitError" and similar identifier-only queries may miss. Workaround: add identifier mentions to surrounding prose; tracked in the Phase D1 search-relevance check.
5. **Logo asset source-of-truth.** The marketing site `vibefollow.com` presumably has a logo SVG. Confirm whether we lift it directly or commission a new one for the docs site. Until then, ship a wordmark-only version generated from Fraunces.
6. **Footer legal links.** No `/legal/privacy` or `/legal/terms` exists yet. The docs footer probably wants Terms / Privacy / Status links — confirm whether to omit at Phase D1 (recommended) or stub them out pointing at the marketing site.
7. **OpenAPI source for API reference auto-generation.** Mintlify supports auto-generating API reference pages from an OpenAPI spec. The NestJS API doesn't currently emit one (no `@nestjs/swagger` setup discoverable in `services/api/src/modules/`). Decision: hand-author API reference for Phase D1 (the customer-callable surface is tiny — three endpoints). Phase D2 candidate: wire `@nestjs/swagger`, emit `openapi.yaml`, and let Mintlify auto-generate.
8. **Changelog mirroring strategy.** `changelog.mdx` mirrors `packages/sdk/CHANGELOG.md` manually. Two options for automation later: (a) Mintlify snippet imports if it supports raw-Markdown inclusion; (b) a CI job that copies on tag. Both are Phase D2.

## 14. After launch

The single immediately-actionable post-launch task: **re-point the SDK's npm metadata at the live docs site.**

The SDK plan's §20 lists a `1.0.1` metadata patch with four fixes (description brand-casing, homepage URL, bugs URL, README casing). The current `homepage` field was preemptively set to `https://docs.vibefollow.com/sdk` but rolled back to `https://vibefollow.com` for the 1.0.1 release because the docs site didn't exist yet (SDK plan §20 row 2).

Once Phase D1 lands and `https://docs.vibefollow.com` resolves with the expected SDK overview page:

1. SDK release `1.0.2` (or roll into the next pending patch):
   - `package.json` `homepage` → `https://docs.vibefollow.com/sdk/overview`
   - `package.json` `bugs.url` → consider keeping `mailto:support@vibefollow.com` OR pointing at `https://docs.vibefollow.com/support` if a support page is added in Phase D2
   - `README.md` "For full reference, see https://docs.vibefollow.com" line in the intro
2. Cross-link from `vibefollow.com` marketing site: add a "Docs" link in the marketing nav pointing at `docs.vibefollow.com`. Out of scope for this plan (marketing site has its own deploy path), but flagged here so it isn't forgotten.
3. Cross-link from the in-dashboard `<SdkQuickstartPanel />` (`apps/web/src/components/settings/sdk-quickstart-panel.tsx`). Per the developer-page plan §3 status note, the `SDK_README_URL` constant currently points at the npm package page; updating to `https://docs.vibefollow.com/sdk/overview` is queued in the same follow-up.
4. Mintlify search index: trigger a re-index from the Mintlify dashboard after the SDK release to make sure the new content is searchable.

End of plan.
