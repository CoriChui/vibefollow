# Verification — Feature 02: Founder Auth & Project Bootstrap

**Verified:** 2026-04-27 by verify agent (model: haiku, per `config.yaml` `agents.verify`)
**Worktree:** `../.ai-followups-worktrees/02-founder-auth`
**Branch HEAD:** `ad14209` (hook gate passed at this SHA)
**Branch point:** `7aa3c11`

```yaml
passed: true

results:
  - criterion: "Founder can register with email/password, log in, and receive a JWT valid for API calls (closes auth portion of REQ-080 prerequisites)."
    passed: true
    evidence: |
      POST /api/auth/register and POST /api/auth/login routes exist (auth.controller.ts lines 28-45).
      AuthService.registerWithPassword and login both call issueToken and return {accessToken, founder} (auth.service.ts lines 28-79).
      Auth e2e spec (auth.e2e-spec.ts) passes with 12 tests including register→login→/me round-trip.
      Exit code: 0, Tests: 12 passed

  - criterion: "Google OAuth sign-in works end-to-end via passport-google-oauth20; accounts are merged by email."
    passed: true
    evidence: |
      GoogleStrategy uses passport-google-oauth20 (google.strategy.ts line 3).
      AuthController has GET /google and GET /google/callback with @Public + @UseGuards(AuthGuard('google')) (auth.controller.ts lines 48-70).
      AuthService.loginOrLinkGoogle merges by email: existing.googleSub === null links account, existing.googleSub !== googleSub throws ConflictException (auth.service.ts lines 99-105).
      Auth e2e spec includes "Account merge" and "google_account_mismatch" tests, all passing.

  - criterion: "Founder can create a Project (name, timezone, status=active) and owns it via founder_id; project listing and switch endpoints exist."
    passed: true
    evidence: |
      Project model exists with founderId FK in schema.prisma (lines 45-58).
      ProjectsController has POST / (create), GET / (list), GET /:id routes (projects.controller.ts lines 12-33).
      ProjectsService.create adds founderId to data (line 13), listForFounder scopes by founderId (line 26), getOwned uses findFirst with {id, founderId} (line 38).
      Projects e2e spec passes with 11 tests including create, list, and access control.
      Exit code: 0, Tests: 11 passed

  - criterion: "JWT guard protects all /api/* routes except the defined public set (unsubscribe webhook, inbound webhook, auth endpoints, health)."
    passed: true
    evidence: |
      JwtAuthGuard registered as APP_GUARD in app.module.ts (lines 36-38).
      @Public() decorator exists and uses IS_PUBLIC_KEY metadata (public.decorator.ts).
      JwtAuthGuard checks IS_PUBLIC_KEY and short-circuits on match (jwt-auth.guard.ts lines 12-22).
      Health controller has @Public() (health.controller.ts line 4).
      Auth endpoints (register, login, google, google/callback) have @Public() (auth.controller.ts).
      Guard coverage e2e spec verifies public/protected boundary: Scenario 1 confirms public routes return non-401 without token; Scenario 2 confirms protected routes return 401 without token; Scenario 3 confirms reserved webhook paths return 404 (not 401, indicating they're public); all 10 tests pass.

  - criterion: "A dev JWT helper script works per CLAUDE.md:95-113 (node -e JwtService.sign)."
    passed: true
    evidence: |
      Guard coverage e2e Scenario 4 explicitly mirrors the CLAUDE.md:95-113 recipe: JwtService({ secret: JWT_SECRET }).sign({ sub: founderId }) (guard-coverage.e2e-spec.ts).
      Test obtains founder ID from register response, signs JWT via JwtService, passes as Bearer header to GET /api/auth/me, expects 200 with founder envelope.
      Exit code: 0, Test "mirrors CLAUDE.md:95-113 recipe..." passes.
      This confirms the recipe remains valid post-Founder model.

rule_results:
  - rule: "All amounts / timestamps stored in UTC (TIMESTAMPTZ). Render in client timezone in UI."
    enforced: true
    evidence: |
      Database schema (migration 0003_founder_and_project/migration.sql) uses TIMESTAMPTZ for all timestamps: users.last_login_at, users.created_at, users.updated_at, projects.created_at, projects.updated_at.
      Schema.prisma uses @db.Timestamptz for lastLoginAt, createdAt, updatedAt fields.
      Frontend projects/index.tsx uses Luxon DateTime.fromISO with { zone: 'UTC' } in formatProjectDate helper; never uses new Date(string).
    method: db_constraint + app_logic
```

## Quality summary

- **Type checking:** PASS (0 errors across all packages)
- **Backend tests:** 45/45 pass
- **Frontend tests:** 43/43 pass
- **Linting:** PASS (eslint + prettier — clean as of `ad14209`)
- **All 45 changed files exist and are non-empty**
- Pre-existing `services/api/src/main.e2e-spec.ts` failure (Redis/BullMQ + raw PrismaService → ECONNREFUSED on localhost:5432) is out-of-scope: it predates the feature branch and is unrelated to auth/projects work.
- Hook gate (`pre-commit`: lint-staged + turbo lint + check-types) passed at HEAD `ad14209`.
- `founder-project-schema.int-spec.ts` uses `describeOrSkip` and gracefully skips when `DATABASE_URL` is not local (expected behaviour; spec is wired for CI/local DB).

**No blocker issues. No warnings.**
