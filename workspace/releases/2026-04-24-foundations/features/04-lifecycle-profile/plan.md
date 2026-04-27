# Plan — Feature 04: Lifecycle State Machine, Key Actions & Engagement Scoring

**Generated:** 2026-04-27 by plan agent (model: opus, per `config.yaml` `agents.plan`)
**Worktree:** `../.ai-followups-worktrees/04-lifecycle-profile`
**Branch:** `feature/04-lifecycle-profile`
**Branch point:** `1dadbab`

---

## Tasks

```yaml
tasks:
  - id: prisma-key-action-and-migration
    title: "Add KeyAction model + migration 0005_key_action_and_lifecycle"
    description: |
      Strictly additive Prisma schema extension — no changes to TrackedUser/Event/Project/ApiKey columns.
      KeyAction (per-Project, table `key_actions`):
        id (UUID), projectId (FK projects ON DELETE CASCADE), name (text), eventNames (text[]),
        requiredCount (int default 1), weight (int default 1), position (int default 0),
        isConversion (boolean default false), createdAt + updatedAt @db.Timestamptz.
        @@unique([projectId, name]), @@index([projectId]), @@map("key_actions").
      Add inverse relation on Project: `keyActions KeyAction[]`.
      Migration 0005 SQL mirrors 0004 style.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0005_key_action_and_lifecycle/migration.sql
      - services/api/src/database/key-actions-schema.int-spec.ts (gracefully skips without DB)
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api db:generate` succeeds
      - Existing TrackedUser/Event/Project/ApiKey tables unchanged
      - Int-spec covers defaults + unique(projectId, name) + cascade-on-project-delete
    test_spec: |
      - key-actions-schema.int-spec.ts (describeOrSkip pattern): defaults verification, unique constraint, cascade
    constraints:
      - "Strictly additive — must not alter feature 03 tables"
      - "DB naming snake_case via @@map / @map; TIMESTAMPTZ throughout"

  - id: key-actions-crud-module
    title: "KeyActionsModule: service + controller + DTOs + e2e"
    description: |
      Founder-facing CRUD under `/api/projects/:projectId/key-actions`. Mirror api-keys
      controller pattern: JWT-guarded by global APP_GUARD; ownership via projectsService.getOwned.
      Routes: POST, GET, GET /:id, PATCH /:id, DELETE /:id.
      DTOs (class-validator): CreateKeyActionDto (name 1-120, eventNames array min 1, requiredCount/weight/position/isConversion optional with defaults).
      UpdateKeyActionDto = PartialType(CreateKeyActionDto).
      Service: create/list (ordered by position asc), get, update, delete; 404/409 with envelope errors.
      Wire KeyActionsModule into AppModule (after ApiKeysModule).
    files:
      - services/api/src/modules/key-actions/key-actions.module.ts
      - services/api/src/modules/key-actions/key-actions.controller.ts
      - services/api/src/modules/key-actions/key-actions.service.ts
      - services/api/src/modules/key-actions/dto/create-key-action.dto.ts
      - services/api/src/modules/key-actions/dto/update-key-action.dto.ts
      - services/api/src/modules/key-actions/key-actions.service.spec.ts
      - services/api/src/modules/key-actions/key-actions.e2e-spec.ts
      - services/api/src/app.module.ts
    depends_on: [prisma-key-action-and-migration]
    verification: |
      - All 5 endpoints return correct envelope; 401 without JWT; 404 cross-founder; validation errors envelope
      - Duplicate name within project → 409 { code: 'key_action_name_taken' }
    test_spec: |
      - key-actions.service.spec.ts (unit): create/list/get/update/delete shapes, ownership via getOwned
      - key-actions.e2e-spec.ts (in-memory PrismaService mock): all 5 routes + cross-founder + validation
    constraints:
      - "Founder ownership via projectsService.getOwned (mirror api-keys pattern)"
      - "Response envelope { data, meta }; errors { errors:[{code,message,field?}] }"

  - id: lifecycle-service-recompute
    title: "LifecycleService: recomputeForUser + state machine + score + profile shape"
    description: |
      Core domain service. recomputeForUser(tx, projectId, trackedUserId, opts?):
        1. Load TrackedUser (current stage) + project's KeyActions.
        2. SHORT-CIRCUIT terminal states (unsubscribed, churned) — return unchanged.
        3. Count event occurrences per KeyAction.eventNames (ALL-TIME for activation).
        4. Build keyActionsDone[] (satisfied: count >= requiredCount) and keyActionsMissing[].
        5. Activation gate: keyActionsDone.length >= LIFECYCLE_ACTIVATION_THRESHOLD env (default 1).
        6. Conversion: any satisfied KeyAction with isConversion=true → stage=converted.
        7. Forward-monotonic transitions:
           signed_up → onboarding (any event after signup)
           onboarding → activated (activation gate hits)
           activated → converted (isConversion hits)
           at_risk → activated (next event re-promotes — reverse edge allowed)
        8. engagement_score: min(events_in_last_30d, 100) + sum(KeyAction.weight for matching events in 30d), capped at 1000.
        9. tx.trackedUser.update ONLY if stage or score changed.
        10. Return { stage, engagementScore, keyActionsDone, keyActionsMissing }.

      Also expose buildProfile(projectId, trackedUserId) → TrackedUserProfile (read-only):
        Includes daysSinceLastEvent = Luxon DateTime.utc().diff(lastEventAt, 'days').days floor.

      Wire LifecycleModule (provides + exports LifecycleService; imports PrismaModule).
      Inject LifecycleService into IngestProcessor; call recomputeForUser(tx, projectId, user.id) at the
      end of handleEventCreate's existing $transaction (after lastEventAt bump).

      Add LIFECYCLE_ACTIVATION_THRESHOLD env var to BOTH packages/shared/src/schemas/env.ts AND .env.example
      (auto-regenerated via pnpm generate:env).
    files:
      - services/api/src/modules/lifecycle/lifecycle.module.ts
      - services/api/src/modules/lifecycle/lifecycle.service.ts
      - services/api/src/modules/lifecycle/lifecycle.types.ts
      - services/api/src/modules/lifecycle/lifecycle.constants.ts
      - services/api/src/modules/lifecycle/lifecycle.service.spec.ts
      - services/api/src/modules/ingest/ingest.processor.ts
      - services/api/src/modules/ingest/ingest.module.ts
      - services/api/src/modules/ingest/ingest.processor.spec.ts
      - packages/shared/src/schemas/env.ts
      - .env.example
      - scripts/generate-env-example.ts (if it has its own copy of the schema, update there too)
    depends_on: [prisma-key-action-and-migration]
    verification: |
      - Recompute runs INSIDE the same $transaction as the event insert
      - Terminal states (unsubscribed, churned) NEVER mutated
      - check-types + lint clean for new files
    test_spec: |
      - lifecycle.service.spec.ts (jest.useFakeTimers + setSystemTime):
        * signed_up → onboarding on first non-signup event
        * onboarding → activated when threshold reached (parametrised by env)
        * activated → converted when isConversion KeyAction satisfies
        * at_risk → activated on next event (reverse promotion)
        * unsubscribed/churned remain unchanged
        * engagement_score formula correctness
        * keyActionsDone/Missing shapes
        * No DB write when stage and score unchanged
        * Uses tx.trackedUser.update (atomicity)
      - ingest.processor.spec.ts (extend): lifecycleService.recomputeForUser called with same tx
    constraints:
      - "INLINE in event-create transaction — atomic with event insert"
      - "TERMINAL states (unsubscribed, churned) must NOT be mutated"
      - "Luxon for all date math; ALL-TIME counting for activation; rolling 30d for score"
      - "New env var in BOTH Zod schema AND .env.example"

  - id: lifecycle-at-risk-sweeper-cron
    title: "Nightly at-risk sweeper (BullMQ repeat job) + Lifecycle queue"
    description: |
      Add `Lifecycle = 'lifecycle'` to QueueName enum (services/api/src/queues/queue-names.ts) so
      QueuesModule auto-registers the queue via ALL_QUEUES.

      LifecycleSweeperProcessor handles the repeating 'at-risk-sweep' job.
      LifecycleSchedulerService implements OnModuleInit and adds the repeat job idempotently:
        queue.add('at-risk-sweep', {}, {
          repeat: { pattern: '0 3 * * *', tz: 'UTC' },
          jobId: 'at-risk-sweep',
          removeOnComplete: 100, removeOnFail: 100,
        });

      Sweeper handler — single SQL UPDATE (no N+1):
        UPDATE tracked_users
          SET lifecycle_stage = 'at_risk', updated_at = now()
        WHERE lifecycle_stage IN ('activated', 'converted')
          AND last_event_at IS NOT NULL
          AND last_event_at < now() - INTERVAL '3 days';

      Constants in lifecycle.constants.ts: AT_RISK_INACTIVE_DAYS = 3; AT_RISK_CRON_SCHEDULE = '0 3 * * *'.
      Logger: log { affectedRows, scannedAt } on each run.
    files:
      - services/api/src/queues/queue-names.ts
      - services/api/src/modules/lifecycle/lifecycle.module.ts (extend providers)
      - services/api/src/modules/lifecycle/lifecycle.scheduler.ts
      - services/api/src/modules/lifecycle/lifecycle-sweeper.processor.ts
      - services/api/src/modules/lifecycle/lifecycle.constants.ts (extend)
      - services/api/src/modules/lifecycle/lifecycle-sweeper.processor.spec.ts
      - services/api/src/modules/lifecycle/lifecycle.scheduler.spec.ts
    depends_on: [lifecycle-service-recompute]
    verification: |
      - QueueName.Lifecycle is registered (visible in queues health)
      - Scheduler adds repeat job exactly once per app boot (jobId acts as upsert key)
      - SQL UPDATE filter excludes unsubscribed/churned (only active|converted promoted to at_risk)
    test_spec: |
      - lifecycle-sweeper.processor.spec.ts: prisma.$executeRaw called with expected SQL fragments
      - lifecycle.scheduler.spec.ts: queue.add called with at-risk-sweep + repeat pattern + stable jobId; double-init no-op
    constraints:
      - "Threshold 3 days per business_rule"
      - "TERMINAL states untouched by cron"
      - "BullMQ repeat job (not @nestjs/schedule) — already wired in feature 01"

  - id: tracked-user-profile-endpoint
    title: "GET /api/projects/:projectId/tracked-users/:id/profile"
    description: |
      Founder-facing JWT-guarded endpoint. Delegates to lifecycleService.buildProfile.
      Cross-tenant guard: project ownership via projectsService.getOwned + trackedUser.projectId === :projectId after load.
      Returns { data: TrackedUserProfile } with id, externalUserId, email, timezone, lifecycleStage,
      engagementScore, lastEventAt (ISO), daysSinceLastEvent (number|null), keyActionsDone[], keyActionsMissing[],
      createdAt, updatedAt.
      No list/search yet (feature 10's territory).
    files:
      - services/api/src/modules/tracked-users/tracked-users.module.ts
      - services/api/src/modules/tracked-users/tracked-users.controller.ts
      - services/api/src/modules/tracked-users/tracked-users.controller.spec.ts
      - services/api/src/modules/tracked-users/tracked-users.e2e-spec.ts
      - services/api/src/app.module.ts
    depends_on: [lifecycle-service-recompute, key-actions-crud-module]
    verification: |
      - 401 without JWT; 404 cross-founder; 404 cross-project (trackedUser belongs to different project)
      - All computed fields populated; daysSinceLastEvent null when lastEventAt is null
    test_spec: |
      - tracked-users.controller.spec.ts: ownership delegation
      - tracked-users.e2e-spec.ts: full route + envelope + cross-tenant guards + computed fields
    constraints:
      - "Founder-owned via projectsService.getOwned"
      - "Cross-project guard (404 not 403 to avoid info leak)"

execution_order:
  - prisma-key-action-and-migration
  - key-actions-crud-module
  - lifecycle-service-recompute
  - lifecycle-at-risk-sweeper-cron
  - tracked-user-profile-endpoint

risks:
  - "BullMQ repeat-job semantics: if Redis is wiped or jobId pattern changes, the at-risk sweeper could skip a night or double-fire. Mitigation: stable jobId 'at-risk-sweep', removeOnComplete cap, idempotent SQL UPDATE."
  - "Inline lifecycle recompute on every event slightly increases p99 ingest latency. Acceptable for MVP given O(1) per-user recompute against a small KeyActions list."
  - "Activation depends on LIFECYCLE_ACTIVATION_THRESHOLD env default — if a project never configures KeyActions, no user can ever activate. Documented as expected; founder onboarding (feature 10) seeds defaults."
  - "Sweeper writes only lifecycle_stage (no engagement_score recompute on cron). At-risk users will show stale score until next event. Acceptable for MVP."

assumptions:
  - "AT_RISK_INACTIVE_DAYS = 3 (per business_rule); constant in lifecycle.constants.ts (greppable, not env-driven)."
  - "AT_RISK_CRON_SCHEDULE = '0 3 * * *' UTC."
  - "LIFECYCLE_ACTIVATION_THRESHOLD env (positive int, default 1) governs activation gate."
  - "Activation counting is ALL-TIME (since user.createdAt); engagement_score uses rolling 30d."
  - "Conversion via KeyAction.isConversion boolean column."
  - "Lifecycle recompute INLINE in IngestProcessor.handleEventCreate's $transaction (atomic with event insert)."
  - "TERMINAL states (unsubscribed, churned) never mutated by recompute or sweeper; both code paths guard explicitly."
  - "BullMQ repeat job (not @nestjs/schedule) — BullMQ already wired in feature 01."
  - "engagement_score = min(events_30d, 100) + sum(KeyAction.weight matching 30d), capped 1000."
  - "daysSinceLastEvent computed on read via Luxon (no persisted column); null when lastEventAt is null."
  - "Sweeper uses single prisma.$executeRaw UPDATE (no N+1)."
  - "Cross-tenant guards: tracked-users controller MUST check trackedUser.projectId === :projectId after loading (not only via projectsService.getOwned)."
  - "Migration 0005 strictly additive (new key_actions table only); no changes to feature 03 tables."

coverage:
  - requirement_id: SC-1
    text: "On each event ingest the lifecycle-service recomputes TrackedUser.lifecycle_stage using project's KeyAction config; activation requires N of configured key actions."
    covered_by: [prisma-key-action-and-migration, lifecycle-service-recompute]
  - requirement_id: SC-2
    text: "Nightly cron writes lifecycle_stage=at_risk to users whose last event is ≥ 3 days old and who were previously active."
    covered_by: [lifecycle-at-risk-sweeper-cron]
  - requirement_id: SC-3
    text: "engagement_score, days_since_last_event, key_actions_done, key_actions_missing are computed and readable from the user's profile."
    covered_by: [lifecycle-service-recompute, tracked-user-profile-endpoint]
  - requirement_id: SC-4
    text: "Founder can configure KeyAction list per project (name + mapped event names); CRUD via authenticated endpoints."
    covered_by: [prisma-key-action-and-migration, key-actions-crud-module]

lint_commands:
  - "pnpm -r --filter ./services/api lint"
  - "pnpm -r --filter ./apps/web lint"
  - "pnpm -r --filter ./packages/shared lint"
  - "turbo run check-types"

test_commands:
  - "turbo run test"

test_coverage_pct: 1.0
```
