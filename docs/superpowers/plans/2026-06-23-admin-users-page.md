# Admin Users Page (list + pagination → detail) — Plan

> subagent-driven. Admin-only page listing ALL founders/users in a paginated table; clicking a row opens a detailed per-user view (the full profile we've been pulling by hand from the DB). Mirrors the existing `/admin/cogs` pattern (`AdminGuard` server-side gate, lazy `/admin/*` route, `{data, meta.pagination}` convention).

**Branch:** `feat/admin-users-page`. TDD. api tests TZ=UTC. Conventions: no `any`, no floating promises, `{ data, meta: { pagination: { total, offset, limit } } }` response shape, `{ errors:[{code,message}] }` errors, Conventional Commits lowercase, NO AI attribution.

Patterns to mirror:
- Backend: `services/api/src/modules/admin/admin.controller.ts` (`@Controller('admin')` + `@UseGuards(AdminGuard)`, existing `@Get('cogs')`), `cogs.service.ts` (per-founder aggregation).
- Frontend: `apps/web/src/routes/admin/cogs.tsx` (admin table page), `dashboard-layout.tsx` (the `/admin/cogs` NavLink at ~line 227), `app.tsx` (`/admin` lazy children ~line 205-216), `lib/drafts-client.ts` (PaginationMeta + offset/limit client pattern).

---

## Task 1 — Backend: admin users list + detail

**Files:** new `services/api/src/modules/admin/admin-users.service.ts` (+ spec), `admin.controller.ts` (+ spec), `admin.module.ts` (register the service).

- [ ] **`adminUsers.list({ offset, limit, search? })`** → `{ rows, total }`:
  - founders (table `users`) ordered by `createdAt DESC`, `LIMIT limit OFFSET offset`; `search` (optional) filters `email`/`name` `ILIKE %search%`.
  - per row: `id, email, name, plan, createdAt, lastLoginAt, authMethod` (`google_sub != null ? 'google' : 'password'`), `status`, `projectCount`, `totalEvents`, `totalDrafts`, `totalSent` (summed across the founder's projects), `viaDemo` (`EXISTS` in `demo_leads` by email). Use efficient aggregate subqueries / grouped counts — avoid N+1 (one query with subselects or a couple grouped queries joined in JS).
  - `total` = count of founders matching `search`.
- [ ] **`adminUsers.detail(founderId)`** → full profile, or throws 404 (`{errors:[{code:'user_not_found'}]}`):
  - founder: `id, email, name, createdAt, lastLoginAt, plan, planExpiresAt, status, authMethod, viaDemo, demoDomain` (latest demo_lead domain).
  - `projects[]`: each `{ id, name, homepageUrl, status, onboardingCompletedStep, draftGenerationStrategy, language, createdAt, vibe, brandScrapedAt, kbSources, kbChunks, trackedUsers, events, drafts: { total, byStatus }, emailsSent, domain: { name, dkimVerified } | null, activeEnrollments, mailingAddressSet }`.
- [ ] **Controller:** `@Get('users')` (`@Query` offset/limit/search; clamp limit to e.g. 1..100, default 25; offset default 0) → `{ data: rows, meta: { pagination: { total, offset, limit } } }`. `@Get('users/:id')` → `{ data: detail }`. Both already covered by the class-level `@UseGuards(AdminGuard)`.
- [ ] Specs: service list (pagination + search + rollups), detail (shape + 404); controller (delegates + admin-gated — mirror the cogs controller spec). 
- [ ] `cd services/api && pnpm exec jest src/modules/admin` green; `pnpm turbo check-types lint --filter=@ai-revenue-manager/api` clean. Commit `feat(api): admin users list + detail endpoints`.

## Task 2 — Frontend: users table page + detail view

**Files:** new `apps/web/src/routes/admin/users.tsx` (+ test), new `apps/web/src/routes/admin/user-detail.tsx` (+ test), `apps/web/src/lib/admin-users-client.ts` (+ test) (or extend `lib/api`), `apps/web/src/app.tsx` (+ routes), `apps/web/src/components/dashboard-layout.tsx` (+ NavLink).

- [ ] **Client** (`admin-users-client.ts`): `listAdminUsers({ offset, limit, search })` → `{ data, meta }`; `getAdminUser(id)` → `{ data }`. Typed (`AdminUserRow`, `AdminUserDetail`). Mirror `drafts-client.ts` fetch + `meta.pagination` handling.
- [ ] **`/admin/users` (`users.tsx`)**: a table (mirror `cogs.tsx` styling) with columns: Email, Name, Plan (badge), Signed up, Last login, Projects, Events, Drafts, Sent, Origin (demo/organic). A search box (debounced, updates `search`+resets offset). Pagination footer: "Showing X–Y of N" + Prev/Next (disabled at bounds), page size 25. Each row is clickable → navigate to `/admin/users/:id`. Loading skeleton + empty state (mirror cogs).
- [ ] **`/admin/users/:id` (`user-detail.tsx`)**: header (name, email, plan, signup, last login, auth, origin); then a section per project with all the detail fields (onboarding step, strategy, language, brand/KB, users/events/drafts-by-status, emails sent, domain+DKIM, active enrollments, mailing-address set). Back link to `/admin/users`. Loading + 404 states.
- [ ] **Routes** (`app.tsx`): add lazy `/admin/users` and `/admin/users/:id` under the existing `/admin` Protected+DashboardLayout block (mirror the `cogs` lazyEl entry).
- [ ] **Nav** (`dashboard-layout.tsx`): add a `<NavLink to="/admin/users">Users</NavLink>` next to the existing `/admin/cogs` link.
- [ ] Tests: list renders rows from a mocked client + pagination Prev/Next changes offset + row click navigates; detail renders the profile from a mocked client + 404 state. Mirror existing admin/route test patterns.
- [ ] `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/admin src/lib` green; `pnpm turbo check-types build --filter=@ai-revenue-manager/web` clean. Commit `feat(web): admin users page — paginated table + detail view`.

## Task 3 — Verify + deploy
- [ ] Full api + web suites + typecheck/lint/build green; review (admin-gated; pagination correct; no N+1 blowups; detail 404 handled).
- [ ] Merge → push → deploy. Verify `/admin/users` loads for an ADMIN_EMAILS founder and a row opens the detail.

## Notes
- Admin gating is entirely server-side via `AdminGuard` (ADMIN_EMAILS) — the web route is just behind Protected; non-admins get 403 from the API and the page shows an error/empty state.
- Keep list queries aggregate-based (subselects), not per-row fetches, so the table scales as signups grow.
- This replaces the manual DB spelunking we've been doing for user inspection.
