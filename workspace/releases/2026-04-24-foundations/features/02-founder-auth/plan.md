# Plan — Feature 02: Founder Auth & Project Bootstrap

**Generated:** 2026-04-27 by plan agent (model: opus, per `config.yaml` `agents.plan`)
**Worktree:** `../.ai-followups-worktrees/02-founder-auth`
**Branch:** `feature/02-founder-auth`
**Branch point:** `7aa3c11`

---

## Tasks

```yaml
tasks:
  - id: prisma-founder-project-schema
    title: "Add Founder + Project Prisma models and run initial migration"
    description: |
      Extend the empty `services/api/prisma/schema.prisma` with two models:

      - `Founder` (table `users`, per CLAUDE.md:101 dev-JWT recipe expecting a `users` table):
        id (UUID v4 default), email (citext-unique), passwordHash (nullable — null when google-only),
        googleSub (nullable, unique when set), name (nullable), avatarUrl (nullable),
        status enum (`active`, `disabled`), createdAt/updatedAt TIMESTAMPTZ, lastLoginAt TIMESTAMPTZ?
      - `Project` (table `projects`): id (UUID v4), founderId (FK → users.id, ON DELETE CASCADE,
        indexed), name (string), timezone (string, IANA), status enum
        (`active`, `paused_bounce`, `paused_spam`, `paused_manual`), createdAt/updatedAt TIMESTAMPTZ.
        Relation: `Founder` has many `Project`.

      Use `@@map`/`@map` to enforce snake_case columns. Define both enums as Postgres enums via Prisma.
      Keep the existing `extensions = [vector]` line — additive change only.
      Generate the migration via `pnpm --filter @ai-revenue-manager/api db:migrate` (name:
      `0001_founder_and_project`). Verify `prisma generate` succeeds and the generated client exposes
      `Founder` and `Project` types.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0001_founder_and_project/migration.sql
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api db:generate` succeeds
      - `pnpm --filter @ai-revenue-manager/api db:migrate` applies cleanly against a fresh DB
      - Generated Prisma client exports `Founder` and `Project` model types
      - pgvector extension declaration retained
      - All columns snake_case; ids UUID v4; timestamps TIMESTAMPTZ
    test_spec: |
      - services/api/test/int/prisma-schema.int-spec.ts: integration spec that uses PrismaService to
        create a Founder, then a Project owned by that Founder, asserts unique-email constraint,
        asserts unique google_sub when set, asserts FK cascade on founder delete, asserts default
        status values for Founder (`active`) and Project (`active`).
    constraints:
      - "DB naming: snake_case via Prisma @@map/@map"
      - "IDs UUID v4; timestamps TIMESTAMPTZ"
      - "Schema is the single source of truth — additive change, do not break pgvector"

  - id: auth-module-jwt-google-guard
    title: "Implement AuthModule: register/login/google OAuth + JWT strategy + global JwtAuthGuard with @Public"
    description: |
      Create `services/api/src/modules/auth/` with:

      - `auth.module.ts` — registers `JwtModule.registerAsync` (secret + expiry from `parseEnv`),
        `PassportModule`, providers, controller; exports `JwtAuthGuard`.
      - `auth.service.ts` — `registerWithPassword({email,password,name})`, `validatePassword(email,
        password)`, `loginOrLinkGoogle({email, googleSub, name, avatarUrl})` (account-merge by email
        per constraint), `issueToken(founder)` returning `{ accessToken, founder }`. Use bcrypt
        (add `bcrypt` + `@types/bcrypt` to `services/api/package.json`).
      - `auth.controller.ts` — `POST /api/auth/register`, `POST /api/auth/login`,
        `GET /api/auth/google` (passport-google-oauth20 redirect), `GET /api/auth/google/callback`
        (issues JWT, sets httpOnly cookie `arm_session` with sameSite=lax, secure in prod, then 302
        to `FRONTEND_URL`), `GET /api/auth/me` (returns current founder). All decorated `@Public()`
        except `/me`.
      - `strategies/jwt.strategy.ts` — extracts JWT from `Authorization: Bearer` OR `arm_session`
        cookie; validates `sub` against founders table (status must be `active`).
      - `strategies/google.strategy.ts` — uses `passport-google-oauth20` with envs from
        `parseEnv`; throws `UnauthorizedException` if `GOOGLE_CLIENT_ID` missing at runtime.
      - `decorators/public.decorator.ts` — `SetMetadata('isPublic', true)`.
      - `decorators/current-founder.decorator.ts` — extracts `req.user`.
      - `guards/jwt-auth.guard.ts` — extends AuthGuard('jwt'); short-circuits when `isPublic`.
      - `dto/*.ts` — `RegisterDto`, `LoginDto` validated via class-validator; emit
        `{errors:[{code,message,field}]}` on validation failure (existing HttpErrorFilter handles).

      Wire `AuthModule` into `app.module.ts` imports and register `JwtAuthGuard` as
      `APP_GUARD` so all `/api/*` routes are protected by default. Public set per success-criterion 4:
      `/api/health`, `/api/auth/*`, plus reserved `/api/webhooks/unsubscribe` and
      `/api/webhooks/inbound` (controllers do not exist yet — create no-op stub handlers returning
      204 only IF needed for the global-guard smoke test; otherwise skip stubs and document via
      assumption).

      Add new deps: `@nestjs/jwt`, `@nestjs/passport`, `passport-local`, `passport-google-oauth20`,
      `@types/passport-google-oauth20`, `@types/passport-local`, `bcrypt`, `cookie-parser`,
      `@types/cookie-parser`. Wire `cookie-parser` in `main.ts`.

      Add `passport-google-oauth20` callback URL env: schema already has
      `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`; the feature spec mentions
      `GOOGLE_OAUTH_CALLBACK_URL` — verify .env.example/Zod schema parity. If missing, add
      `GOOGLE_OAUTH_CALLBACK_URL` to BOTH `packages/shared/src/schemas/env.ts` AND `.env.example`.
    files:
      - services/api/src/modules/auth/auth.module.ts
      - services/api/src/modules/auth/auth.service.ts
      - services/api/src/modules/auth/auth.controller.ts
      - services/api/src/modules/auth/strategies/jwt.strategy.ts
      - services/api/src/modules/auth/strategies/google.strategy.ts
      - services/api/src/modules/auth/guards/jwt-auth.guard.ts
      - services/api/src/modules/auth/decorators/public.decorator.ts
      - services/api/src/modules/auth/decorators/current-founder.decorator.ts
      - services/api/src/modules/auth/dto/register.dto.ts
      - services/api/src/modules/auth/dto/login.dto.ts
      - services/api/src/app.module.ts
      - services/api/src/main.ts
      - services/api/package.json
      - packages/shared/src/schemas/env.ts
      - .env.example
    depends_on: [prisma-founder-project-schema]
    verification: |
      - `POST /api/auth/register` returns 201 with `{data:{accessToken, founder:{id,email,name}}}` envelope
      - Duplicate email returns 409 with `{errors:[{code:'email_taken',...}]}`
      - `POST /api/auth/login` returns 200 + JWT for valid credentials, 401 otherwise
      - `GET /api/auth/google` 302-redirects to Google
      - `GET /api/auth/google/callback` (mocked passport profile) merges account by email when
        founder pre-exists with same email/no googleSub, sets cookie, redirects to FRONTEND_URL
      - `GET /api/auth/me` returns 200 with founder when JWT present, 401 without
      - All non-public routes return 401 without JWT (verified against /api/health remaining 200)
      - Dev JWT recipe (CLAUDE.md:99-113) still produces a token accepted by JwtStrategy
    test_spec: |
      - services/api/src/modules/auth/auth.service.spec.ts (unit, Jest): register hashes password,
        rejects duplicate, validatePassword returns founder/null, loginOrLinkGoogle merges existing
        founder by email and links googleSub, issueToken signs sub claim with configured secret.
      - services/api/test/e2e/auth.e2e-spec.ts (Jest + supertest, TZ=UTC): full flows for
        register → login → /me; google callback with stubbed strategy; @Public bypass for
        /api/health; 401 for protected route without token; cookie auth path.
    constraints:
      - "Account merge by email (constraint from feature spec)"
      - "Public set: /api/health, /api/auth/*, /api/webhooks/unsubscribe, /api/webhooks/inbound"
      - "Env vars added to BOTH Zod schema AND .env.example"
      - "Response envelope { data, meta } and error envelope { errors:[{code,message,field?}] }"
    integration: "Dashboard REST (auth-gated)"

  - id: projects-module-crud
    title: "Implement ProjectsModule: create/list/get scoped to authenticated founder"
    description: |
      Create `services/api/src/modules/projects/` with:

      - `projects.module.ts` — imports PrismaModule.
      - `projects.service.ts` — `create(founderId, dto)`, `listForFounder(founderId, {offset,
        limit})`, `getOwned(founderId, projectId)` (404 if not found OR not owned by founder).
      - `projects.controller.ts` —
        `POST /api/projects` (body `CreateProjectDto`: name, timezone IANA), creates with
          status=`active`, returns `{data: project}`,
        `GET /api/projects` returns `{data:[...], meta:{pagination:{total,offset,limit}}}`,
        `GET /api/projects/:id` returns `{data: project}` or 404.
        Uses `@CurrentFounder()` decorator from auth module. Routes are protected by the global
        JwtAuthGuard (no `@Public`).
      - `dto/create-project.dto.ts` — class-validator: name (1..120), timezone (must validate as
        valid IANA via Luxon `IANAZone.isValidZone`).
      - `dto/list-projects.query.dto.ts` — offset/limit with defaults (0, 20).

      Wire `ProjectsModule` into `app.module.ts`.
    files:
      - services/api/src/modules/projects/projects.module.ts
      - services/api/src/modules/projects/projects.service.ts
      - services/api/src/modules/projects/projects.controller.ts
      - services/api/src/modules/projects/dto/create-project.dto.ts
      - services/api/src/modules/projects/dto/list-projects.query.dto.ts
      - services/api/src/app.module.ts
    depends_on: [auth-module-jwt-google-guard]
    verification: |
      - `POST /api/projects` with valid JWT creates project owned by current founder, returns
        `{data:{id,name,timezone,status:'active',founderId,createdAt,updatedAt}}`
      - Invalid IANA timezone → 400 with `{errors:[{code:'validation',field:'timezone'}]}`
      - `GET /api/projects` returns only the caller's projects with pagination meta
      - `GET /api/projects/:id` returns 404 when projectId belongs to another founder (no leak)
      - Without JWT: 401
    test_spec: |
      - services/api/src/modules/projects/projects.service.spec.ts (unit, Jest): listForFounder
        scopes to founderId; getOwned throws NotFoundException for foreign project.
      - services/api/test/e2e/projects.e2e-spec.ts (Jest + supertest, TZ=UTC): full create/list/get
        flow under JWT, cross-founder isolation, validation errors envelope, 401 without auth.
    constraints:
      - "All amounts / timestamps stored in UTC (TIMESTAMPTZ) — Project.createdAt etc"
      - "IDs UUID v4"
      - "Response envelope { data, meta:{pagination} }"
    integration: "Dashboard REST (auth-gated)"

  - id: web-auth-routes-and-project-picker
    title: "Add web auth routes (login/register/google-callback) + project-picker stub + auth context"
    description: |
      In `apps/web/src/`:

      - `lib/auth-client.ts` — fetch wrapper around `VITE_API_URL` with `credentials:'include'` for
        cookie-based session, plus `Authorization: Bearer` fallback when an in-memory token is set
        (returned by /register and /login responses). Surfaces typed `register`, `login`,
        `loginWithGoogle` (window.location to `${VITE_API_URL}/auth/google`), `me`, `logout`.
      - `lib/auth-context.tsx` — React context exposing `{ founder, status:'loading'|'guest'|'authed',
        login, register, logout, refresh }`. On mount calls `me()` once.
      - `routes/auth/login.tsx` — Tailwind form (email + password) + "Continue with Google" button.
      - `routes/auth/register.tsx` — Tailwind form (email, password, name).
      - `routes/auth/google-callback.tsx` — page mounted at `/auth/google/callback`; on mount calls
        `refresh()` and navigates to `/projects`.
      - `routes/projects/index.tsx` — project-picker stub: lists `GET /api/projects`, "Create
        project" form (name + timezone select using `Intl.supportedValuesOf('timeZone')`), persists
        selection to `localStorage` under `arm.activeProjectId`. Note via inline comment: full
        dashboard ships in feature 10.
      - `routes/_protected.tsx` — route guard wrapper: while `status==='loading'` render skeleton;
        if `guest` → redirect to `/auth/login`.
      - Update `app.tsx` to register the new routes via `createBrowserRouter` and wrap with
        `<AuthProvider>`.

      Style: minimal/professional per intake_insight ("delegation, not configuration"). Use Tailwind
      only — shadcn components are not yet installed (per apps/web/CLAUDE.md).
    files:
      - apps/web/src/lib/auth-client.ts
      - apps/web/src/lib/auth-context.tsx
      - apps/web/src/routes/auth/login.tsx
      - apps/web/src/routes/auth/register.tsx
      - apps/web/src/routes/auth/google-callback.tsx
      - apps/web/src/routes/projects/index.tsx
      - apps/web/src/routes/_protected.tsx
      - apps/web/src/app.tsx
    depends_on: [auth-module-jwt-google-guard, projects-module-crud]
    verification: |
      - `pnpm --filter @ai-revenue-manager/web build` succeeds
      - `/auth/login` and `/auth/register` render forms
      - "Continue with Google" navigates to `${VITE_API_URL}/auth/google`
      - `/projects` shows existing projects and supports creating one (calls API)
      - Visiting `/projects` while unauthenticated redirects to `/auth/login`
      - All date display goes through `lib/date-utils.ts` (no `new Date(string)`)
    test_spec: |
      - apps/web/src/routes/auth/login.test.tsx (Vitest + Testing Library): submits form, calls
        auth-client.login mock, redirects to /projects on success, displays envelope error on 401.
      - apps/web/src/routes/auth/register.test.tsx: same pattern for register; validation messages
        from API rendered against fields.
      - apps/web/src/routes/projects/index.test.tsx: renders list from mocked /projects fetch,
        create-project form posts and re-fetches, persists selection to localStorage.
      - apps/web/src/lib/auth-context.test.tsx: provider transitions loading → authed/guest based on
        /me response; logout clears state.
    constraints:
      - "Frontend date ops via lib/date-utils.ts only (no new Date(string))"
      - "Env via parseWebEnv from src/lib/env.ts (VITE_* only)"
    integration: "Dashboard REST (auth-gated)"

  - id: e2e-guard-coverage-and-dev-jwt-recipe
    title: "Global guard coverage e2e + verify dev JWT recipe still works against new Founder model"
    description: |
      Add a single dedicated end-to-end spec that asserts the global `JwtAuthGuard` correctly
      enforces the public/protected boundary called out by success-criterion 4 across the whole app
      (not just within auth/projects modules), and confirms the CLAUDE.md:95-113 dev-JWT recipe
      remains valid after the Founder model lands:

      - `services/api/test/e2e/guard-coverage.e2e-spec.ts` (Jest + supertest, TZ=UTC):
        * Boots a full Nest app via `Test.createTestingModule`.
        * Asserts the following return 200 / non-401 without a token:
          `GET /api/health`, `POST /api/auth/register`, `POST /api/auth/login`,
          `GET /api/auth/google`. (For unsubscribe + inbound webhooks, assert that IF a route is
          registered it is reachable without auth; if not yet registered, skip with a
          `test.todo` referencing feature 03/email features so the contract is recorded.)
        * Asserts `GET /api/projects` returns 401 without a token AND 200 with a token signed via
          the recipe in CLAUDE.md:99-113 against an inserted Founder row.
        * Inline test that mirrors the dev-JWT recipe verbatim (loads `JwtService` from
          `@nestjs/jwt`, signs `{sub: founderId}` with `process.env.JWT_SECRET`, sends as Bearer)
          and asserts `/api/auth/me` returns the founder. This locks the recipe in CI so future
          schema/auth changes cannot silently break it.
    files:
      - services/api/test/e2e/guard-coverage.e2e-spec.ts
    depends_on: [auth-module-jwt-google-guard, projects-module-crud]
    verification: |
      - `pnpm --filter @ai-revenue-manager/api test:e2e` runs the new spec and it passes
      - The recipe-mirror test fails (red) if `users` table is renamed or `sub` claim mapping
        changes — confirms it acts as a regression guard for CLAUDE.md:99-113
    test_spec: |
      - services/api/test/e2e/guard-coverage.e2e-spec.ts: described above; this task IS the test.
    constraints:
      - "Tests run with TZ=UTC"

execution_order:
  - prisma-founder-project-schema
  - auth-module-jwt-google-guard
  - projects-module-crud
  - web-auth-routes-and-project-picker
  - e2e-guard-coverage-and-dev-jwt-recipe

risks:
  - "Account-merge-by-email is security-sensitive: if Google returns an email that an attacker has
    pre-registered with password but never verified, linking grants takeover. MVP mitigation: only
    merge when no `googleSub` is set yet; longer-term should require email verification before
    linking. Documented as an assumption — not solved in this feature."
  - "Global JwtAuthGuard via APP_GUARD will retroactively protect every existing controller. Today
    that is just /api/health (must be @Public) and any pre-existing routes; verify nothing else is
    silently broken by running the full e2e suite, not just the new specs."
  - "Cookie-based session (`arm_session`) crosses domains in production (api.* vs app.*) — needs
    sameSite=none + secure + parent-domain cookie. MVP local dev uses sameSite=lax; production
    cookie config will need revisiting when the production host is provisioned (CLAUDE.md notes
    'To be configured')."
  - "GOOGLE_OAUTH_CALLBACK_URL appears in the feature spec but the existing Zod schema only has
    GOOGLE_CLIENT_ID/SECRET. Adding it must touch BOTH packages/shared/src/schemas/env.ts AND
    .env.example (per CLAUDE.md 'Do NOT' rule)."
  - "passport-google-oauth20 requires `passport` core; package.json already lists it. Adding
    passport-local + bcrypt enlarges install footprint and adds native bcrypt build — if pnpm
    install fails on CI, swap to `bcryptjs` (pure JS)."

assumptions:
  - "users table name is reused for the Founder model (per CLAUDE.md:101 dev-JWT recipe sample SQL
    targeting `users`). Project table is `projects`."
  - "Founder.passwordHash is nullable so Google-only sign-ups need not have a password; bcrypt cost
    factor 12 (industry default in 2026)."
  - "Account merge by email links only when `googleSub` is null on the existing founder; if
    googleSub is already set to a different value, /google/callback returns 409 to prevent silent
    rebinding."
  - "Project.timezone validated as IANA via Luxon `IANAZone.isValidZone`; matches CLAUDE.md
    Date/Timezone rules."
  - "Webhook stubs for /api/webhooks/unsubscribe and /api/webhooks/inbound are NOT created in this
    feature (deferred to email/ingest features); the `@Public` allow-list reserves those paths in
    the guard logic so future features can add controllers without re-touching the guard."
  - "JWT delivered both as `{accessToken}` in JSON response AND as `arm_session` httpOnly cookie.
    Frontend uses cookie via `credentials:'include'`; CLI/curl uses Bearer header. This dual mode
    keeps the dev-JWT recipe (Bearer) working unchanged."
  - "shadcn components are intentionally NOT installed yet (per apps/web/CLAUDE.md); auth UI uses
    plain Tailwind. If the founder later asks for polished UI, a separate UI-pass feature can adopt
    shadcn forms without changing the auth contract."

coverage:
  - requirement_id: SC-1
    text: "Founder can register with email/password, log in, and receive a JWT valid for API calls (closes auth portion of REQ-080 prerequisites)."
    covered_by: [prisma-founder-project-schema, auth-module-jwt-google-guard, e2e-guard-coverage-and-dev-jwt-recipe]
  - requirement_id: SC-2
    text: "Google OAuth sign-in works end-to-end via passport-google-oauth20; accounts are merged by email."
    covered_by: [auth-module-jwt-google-guard, web-auth-routes-and-project-picker]
  - requirement_id: SC-3
    text: "Founder can create a Project (name, timezone, status=active) and owns it via founder_id; project listing and switch endpoints exist."
    covered_by: [prisma-founder-project-schema, projects-module-crud, web-auth-routes-and-project-picker]
  - requirement_id: SC-4
    text: "JWT guard protects all /api/* routes except the defined public set (unsubscribe webhook, inbound webhook, auth endpoints, health)."
    covered_by: [auth-module-jwt-google-guard, e2e-guard-coverage-and-dev-jwt-recipe]
  - requirement_id: SC-5
    text: "A dev JWT helper script works per CLAUDE.md:95-113 (node -e JwtService.sign)."
    covered_by: [e2e-guard-coverage-and-dev-jwt-recipe]

lint_commands:
  - "pnpm -r --filter ./services/api lint"
  - "pnpm -r --filter ./apps/web lint"
  - "pnpm -r --filter ./packages/shared lint"
  - "turbo run check-types"

test_commands:
  - "turbo run test"

test_coverage_pct: 1.0
```
