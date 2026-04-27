# Summary — Feature 02: Founder Auth & Project Bootstrap

**Completed:** 2026-04-27
**Merged into main:** `33e93aa`
**Branch point:** `7aa3c11`
**Worktree commits:** 5 task commits + 1 hook-gate amend = 5 commits on the merged branch

## Goal

Ship the founder-facing authentication surface (email/password + Google OAuth + JWT) and the
minimum viable `Project` creation path. Identity substrate on which every other authenticated
endpoint depends. API-key auth for the client backend's ingest calls is feature 03; full
dashboard shells are feature 10.

## Scope

- `services/api/src/modules/auth/` — register, login, Google OAuth, JWT strategy, JwtAuthGuard, decorators, DTOs.
- `services/api/src/modules/projects/` — CRUD scoped to authenticated founder.
- `services/api/prisma/` — `Founder` (table `users`) + `Project` (table `projects`) models, migration `0003_founder_and_project`.
- `services/api/src/app.module.ts` + `main.ts` — wire AuthModule + APP_GUARD + cookie-parser.
- `services/api/src/health/health.controller.ts` — marked `@Public()`.
- `apps/web/src/routes/auth/{login,register,google-callback}.tsx` + `routes/projects/index.tsx` + `routes/_protected.tsx`.
- `apps/web/src/lib/{auth-client,auth-context}.tsx` + tests.
- `packages/shared/src/schemas/env.ts` + `scripts/generate-env-example.ts` + `.env.example` — added `GOOGLE_CALLBACK_URL`.
- `services/api/src/guard-coverage.e2e-spec.ts` — cross-module global-guard coverage + CLAUDE.md:95-113 dev-JWT recipe regression test.

## Tasks (in execution order)

| # | Task | SHA | Notes |
|---|------|-----|-------|
| 1 | `prisma-founder-project-schema` | `8dc725b` | Founder + Project models, citext extension, migration 0003, int-spec (skips without local DB) |
| 2 | `auth-module-jwt-google-guard` | `7b106e3` | Full AuthModule, JwtStrategy (Bearer + cookie), GoogleStrategy, JwtAuthGuard as APP_GUARD, @Public, bcryptjs (swapped from native bcrypt to avoid Apple Silicon postinstall pain) |
| 3 | `projects-module-crud` | `2807c1d` | ProjectsService/Controller scoped to `founder.id` via `@CurrentFounder()`; IANA tz validator via Luxon |
| 4 | `web-auth-routes-and-project-picker` | `5b5968d` | Login/register/google-callback routes; AuthProvider with loading/guest/authed states; project-picker stub with Luxon date rendering |
| 5 | `e2e-guard-coverage-and-dev-jwt-recipe` | `ad14209` | Cross-module guard coverage e2e + CLAUDE.md:95-113 recipe regression test (post-hook-gate amend SHA) |

## Hook gate

Pre-commit (`lint-staged + turbo lint + turbo check-types`) failed on the first amend attempt:

- 20 Prettier formatting errors in apps/web (auto-fixed by `eslint --fix` via lint-staged).
- 51 typescript-eslint errors that `--fix` cannot resolve, surfaced after the prettier fixes:
  - `require-await` on synchronous mock helpers in three e2e specs (fixed by removing `async` and using `Promise.resolve()` returns).
  - `no-unsafe-member-access` on supertest `res.body` (fixed by introducing `EnvelopeData<T>` / `EnvelopeList<T>` / `EnvelopeErrors` / `Founder` / `Project` types and casting).
  - `no-unsafe-return` in `jwt.strategy.ts:23` (fixed by typing the cookie extractor return).
  - `no-unused-vars` for `options` in MockGoogleStrategy (renamed `_options`).

Solo hook-gate agent fixed all of these without any disabled rules. Final passing SHA: `ad14209`.

## Verification

`verification.md`: **passed: true** for all 5 success criteria + the TIMESTAMPTZ business rule.
- 12 auth e2e tests · 11 projects e2e tests · 10 guard-coverage e2e tests · 12 auth unit tests · 7 projects unit tests = 52 backend specs.
- 43 frontend vitest tests (auth-client, auth-context, login/register/google-callback, projects).
- Type checking + lint clean across all three packages (cached after the hook gate).
- `services/api/src/main.e2e-spec.ts` is a pre-existing failing spec (raw PrismaService → ECONNREFUSED on `localhost:5432`); explicitly out-of-scope.

## Decisions worth surfacing

- **Founder table named `users`** — preserves the CLAUDE.md:95-113 dev-JWT recipe verbatim; no docs change needed.
- **JWT delivered as both `{accessToken}` JSON and `arm_session` httpOnly cookie** — Bearer for CLI/dev recipe, cookie for web (`credentials:'include'`).
- **Account merge by email** only happens when existing `Founder.googleSub === null`; mismatched googleSub returns 409 (`google_account_mismatch`). Longer-term needs email verification before linking — flagged as a security risk in `plan.md`.
- **Webhook public-set reservation** is opt-in via `@Public()` — no stub controllers were created. Future feature 03 (ingest API) and email features add `@Public()` to their webhook controllers themselves.
- **bcryptjs over bcrypt** — pure-JS, no native postinstall, identical hash format.
- **Production cookie config (`sameSite=none`, `secure`, parent-domain) deferred** — currently `sameSite=lax` for local dev; revisit when the production host is provisioned.

## Follow-ups (NOT in this feature)

- API-key auth for ingest endpoints → feature 03.
- Dashboard shells (Queue/Users/Settings/Replies) → feature 10.
- Email verification on Google account merge.
- Production cookie config + domain-aware CORS.
- Server-side `DELETE /auth/me` so the web client can drop server-side session state instead of just clearing the cookie locally.
