# YOLO Specification

## Scope Isolation

While executing any `/yolo:*` command, YOLO conventions override any
global user-level conventions (`~/.claude/CLAUDE.md`, project-level
preferences, etc.) that would conflict:

1. **Agents** — spawn only agent prompts defined in `.claude/yolo/agents/`.
   Do not apply any global "background research agent" or equivalent
   subagent pattern. Every `Task` / `TeamCreate` call references a YOLO
   agent file by path.

2. **Artifacts** — every file produced by a YOLO command (`research.md`,
   `plan.md`, `verification.md`, `feature.yaml`, `requirements.yaml`,
   etc.) lives under `workspace/` in the current repo. Never write YOLO
   artifacts to `~/.claude/reports/`, `~/ObsidianVault/`, or any other
   user-level / global path.

3. **Execution mode** — YOLO agents always run synchronously via `Task`.
   Do not use `run_in_background: true` for any YOLO agent spawn.

4. **Output presentation** — summarize agent outputs for user review.
   Never dump the full contents of `research.md` / `plan.md` /
   `verification.md` into chat; the file is on disk and the user can
   open it. Summary ≤ 20 lines: key counts, top-priority items,
   confidence, next action.

If a global convention would route artifacts elsewhere, change execution
mode, or change presentation style, the YOLO convention wins for the
duration of the `/yolo:*` command.

## Paths

All YOLO-relative paths in this spec, in `.claude/yolo/workflows/*.md`,
and in `.claude/yolo/agents/*.md` are rooted at the **repository root**
(the current working directory of the shell invoking `/yolo:*`). They
are **not** relative to the file they appear in. When you read a
workflow or agent file located at `.claude/yolo/...` and see a path
like `workspace/state.yaml`, resolve it as
`{repo_root}/workspace/state.yaml` — never as
`.claude/yolo/.../workspace/state.yaml`.

Canonical locations:

- `workspace/` → `{repo_root}/workspace/` — project state, releases,
  intake, decisions. Never under `.claude/`.
- `.claude/yolo/` → `{repo_root}/.claude/yolo/` — framework files only
  (spec, agents, workflows). Never contains a `workspace/` subdirectory.
- `.claude/settings.json`, `.claude/commands/yolo/` — repo-root.

A missing `{repo_root}/workspace/state.yaml` means YOLO is not
initialized. Do not fall back to searching `.claude/yolo/workspace/`
or any other location.

## Core Concepts

```
Codebase (truth)  +  Intake (auxiliary)  →  Release  →  Features  →  Output
```

- **Codebase**: Actual code — primary source of truth
- **Intake**: Optional external materials (Figma, GDocs, DB schemas, etc.) — release-scoped, stored as `.md` digests
- **Release**: Container for a body of work — explores codebase, auto-creates features from research
- **Feature**: Atomic work unit — goes through research → plan → execute → verify pipeline
- **Output**: Documentation of what was built (visibility only)

## File Structure

```
# The workspace/ subtree is not created by the repo — /yolo:init scaffolds config.yaml,
# state.yaml, decisions/, and releases/ on first run. releases/{id}/ and its children are
# created lazily by /yolo:release new and subsequent workflow steps. Feature-level files
# (research.md, research-output.yaml, plan.md, verification.md, summary.md) appear as the
# pipeline progresses. Absence of any file below is normal before the corresponding step runs.
workspace/
├── config.yaml                           # Settings
├── state.yaml                            # Project state
├── decisions/                            # Design decisions from /decide
│   └── {slug}.md
└── releases/
    └── {YYYY-MM-DD-slug}/                # Release directory
        ├── release.yaml                  # Goal, status, feature list
        ├── requirements.md               # What we're building — written unconditionally by /release start step 12 (after feature creation) as a human-readable summary; not consumed by downstream agents
        ├── research.md                   # Release-level codebase research
        ├── research-output.yaml          # Structured research output for crash recovery (created during /release start step 5; optional)
        ├── intake/                       # Release-scoped intake
        │   └── {slug}-v{N}/
        │       ├── manifest.yaml
        │       ├── summary.yaml          # Content hints, entities, priority domains (optional, human-readable)
        │       ├── conflicts.yaml        # Cross-source conflict resolution (if multiple sources; see schema below)
        │       └── {source}/             # .md digest files per source
        │           └── requirements.yaml # Extracted requirements (REQ-001, ...)
        ├── features/                     # Release-scoped features
        │   └── {NN-slug}/
        │       ├── feature.yaml
        │       ├── research.md              # Created during /feature plan (feature-level research, when release research.md doesn't cover the feature)
        │       ├── research-output.yaml     # Created during /feature plan feature-level research (optional, for crash recovery + plan-agent enrichment)
        │       ├── plan.md                  # Created during /feature plan
        │       ├── verification.md          # Created during /feature verify (and as an audit marker by /feature verify --force)
        │       └── summary.md               # Created during /feature complete

.claude/
├── settings.json                                # Tool permissions (allow/deny lists)
├── commands/yolo/                            # Slash command entry points
│   ├── init.md
│   ├── release.md
│   ├── feature.md
│   ├── intake.md
│   ├── status.md
│   ├── decide.md
│   └── help.md
└── yolo/
    ├── spec.md                               # This file
    ├── agents/                               # Agent prompts (1 file per role)
    │   ├── research.md
    │   ├── plan.md
    │   ├── execute.md
    │   ├── verify.md
    │   ├── feature-breakdown.md
    │   └── decide.md
    └── workflows/                            # Workflow definitions
        ├── init.md
        ├── release.md
        ├── feature.md
        ├── intake.md
        └── status.md
# Note: /yolo:help is a lightweight command with no workflow file. /yolo:decide also has no workflow file — its multi-step process (agent spawn, state.yaml updates) is defined directly in the command file.
#
# /yolo:decide state.yaml mutation contract (since no workflow file exists):
#   - Spawn the decide agent with the user's question + optional additional context files.
#   - Parse the agent's YAML output. Required fields: `slug`, `decision`, `rationale`, `approach`, `alternatives_considered`, `confidence`. Optional fields (also rendered into the decision markdown when present): `dissents` (list of strings — minority-opinion concerns recorded by the Critic/Architect/Pragmatist rounds), `revisit_triggers` (list of strings — conditions that should prompt re-opening the decision). Missing optional fields are rendered as "(none)" sections.
#   - Render the output as markdown and write to `workspace/decisions/{slug}.md` (overwrites if the slug already exists — the orchestrator MUST confirm overwrite via AskUserQuestion before writing).
#   - Update `state.yaml`: set `updated_at`, `session.last_action: "Recorded decision: {slug}"`, `session.resume` with a free-text pointer to the decision file.
#   - Git commit: `"chore: decision {slug}"` (staging only `workspace/decisions/{slug}.md` and `workspace/state.yaml`).
# Ephemeral runtime artifacts (not tracked in git): .task-locks/ (in worktrees, for crash-safe task assignment), .capture-in-progress (advisory lock for intake captures)
```

## Release Lifecycle

```
pending  →  active  →  completed
```

| Status | Meaning | Trigger |
|--------|---------|---------|
| `pending` | Created, intake open | `/yolo:release new <slug>` |
| `active` | Research done, features created, work in progress | `/yolo:release start` |
| `completed` | All features handled, intake locked (terminal — no `/release reopen`; manual recovery: set `release.yaml` `status: active`, `completed_at: null`, `intake.locked: false`; update the matching `releases[]` entry in `state.yaml` (set `status: active`, `intake.locked: false`); set `focus.release` to this release ID; set `session.last_action: "Manually reverted release {id} from completed"` and `session.resume`; run `/yolo:status` to reconcile) | `/yolo:release end` |

### Release Flow

1. **`/yolo:release new <slug>`** — create release directory, initial intake, set as focused. Also runs recovery checks: forward scan for untracked release directories (validates `release.yaml` fields and checks for expected subdirectories — `intake/`, `features/`), reverse scan for orphaned state.yaml entries, duplicate ID detection.
2. *(optional)* `/yolo:intake capture <source>` — capture external materials
3. **`/yolo:release start`** — spawn research agent → verify research claims → save research.md + research-output.yaml → define goal (user approval) → resolve blocking open questions → validate max_features (cap at 99 for two-digit IDs) → spawn feature-breakdown agent → validate features (user approval) → TOCTOU guard on release status → create features with post-creation validation → write requirements.md → set active → update state.yaml → git commit
4. Work on features (`/yolo:feature start`, etc.)
5. **`/yolo:release end`** — complete or remove incomplete features, lock intake

### release.yaml

At creation (`/release new`), `release.yaml` is mostly empty placeholders:

```yaml
id: "2026-02-04-mvp"              # YYYY-MM-DD-slug
slug: "mvp"
title: ""                          # Empty at creation; populated during /release start goal approval
created_at: 2026-02-04T15:00:00Z
updated_at: 2026-02-04T15:00:00Z
goal: ""                           # Empty at creation; populated during /release start goal approval
success_criteria: []               # Empty at creation; populated during /release start goal approval
intake:
  current: "mvp-v1"
  locked: false
features:
  total: 0
  completed: 0
  list: []
status: pending                    # pending | active | completed
started_at: null
completed_at: null
intent_qa: []                      # Populated during /release new in interactive mode (5+ entries) or short-circuited via --prompt (1 entry); empty in guided/auto modes.
```

After `/release start` and feature work, the same file might look like:

```yaml
id: "2026-02-04-mvp"              # YYYY-MM-DD-slug
slug: "mvp"
title: "MVP — Basic Rental System"      # Populated during /release start goal approval
created_at: 2026-02-04T15:00:00Z
updated_at: 2026-02-04T15:00:00Z

goal: |
  Working moped rental management system.

success_criteria:
  - "Operator can create a rental contract"

intake:
  current: "mvp-v1"
  locked: false

features:
  total: 4
  completed: 2
  list:
    - "01-foundation"
    - "02-auth"

status: active                    # pending | active | completed
started_at: 2026-02-04T15:00:00Z
completed_at: null

intent_qa: []                      # Append-only Q&A captured in interactive mode (see "User-Approval Modes"). Empty in guided/auto modes. Schema documented under "intent_qa Schema" below.
```

## Feature Lifecycle

```
pending → researching → planning* → in_progress → verifying → completed
   ↑  \       |    ↑          |          ↓    ↑         ↓    ↑
   ↑   \      |    ↑          |   hook_gate_failed  verify_failed
   ↑    \     |    ↑          |     ↓ (resume)          ↓ (resume)
   ↑     \    |    ↑          |     └→ Phase 4 ←────────┘→ in_progress
   ↑      +---+----+----------+--- plan.md exists: skip to in_progress
   └────────────────────────┘  plan rejected: reset to pending

* planning is skipped when resuming with an existing plan.md (researching → in_progress shortcut). If plan.md exists and status is `planning`, user re-approval is required before advancing. If plan.md exists and status is `pending`, user is warned of the inconsistency and can approve the existing plan (skips directly to in_progress, bypassing researching) or delete and re-plan. This pending → in_progress shortcut can occur when plan.md was manually placed, or when a prior plan rejection cleanup failed to delete plan.md.
* pending → planning is reachable via /feature plan override (skips research with user confirmation).
* plan rejection resets status to pending (not researching), resets `research_skipped` to false, `started_at` to null, `previous_failure` to null, `bypass_reason` to null, `bypass_from_status` to null, `research_retry_count` to 0, `verify_retry_count` to 0, `hook_gate_bypass_count` to 0, `lint_commands` to `[]`, `test_commands` to `[]`, `tasks.total` and `tasks.completed` to 0, `completed_ids` to `[]`, and `tasks.current` to null. Also deletes `plan.md`, `features/{id}/research.md` (if exists), and cleans up worktree (`git worktree remove`) and branch (`git branch -d`) if they exist. The verify_failed reset-and-replan path resets the same fields.
* hook_gate_failed: pre-commit hooks could not be resolved. Re-run /feature start to resume from Phase 4, or /feature verify --force to bypass hook_gate_failed status guard. Status stays `hook_gate_failed` on resume — Phase 4 handles the transition to `verifying` (on success) or back to `hook_gate_failed` (on failure). This is intentionally asymmetric with `verify_failed` resume (hook_gate_failed keeps status unchanged to let Phase 4 manage transitions; verify_failed sets status to in_progress before re-entering Phase 4). After 2+ repeated hook_gate_failed retries, `/feature start` suggests using `/feature verify --force` to bypass or manual intervention.
* verify_failed: success criteria not met. Re-run /feature start to resume from Phase 4 (fixes need re-validation). Returns to in_progress on resume (previous_failure preserved for diagnostics). Also reachable directly via /feature verify (bypasses Phase 4 hook gate with user confirmation). After 3+ repeated verify failures, `/feature start` suggests manual intervention, using `/feature verify --force` to bypass, or resetting feature to pending and re-planning.
* All resume paths validate worktree existence before proceeding — if worktree is missing, offer to recreate from branch or reset to pending.
```

| Status | Meaning | Trigger |
|--------|---------|---------|
| `pending` | In roadmap, not started | Release creation |
| `researching` | Research agent exploring codebase | `/yolo:feature start` |
| `planning` | Plan agent creating tasks | Research completes (also reachable from `pending` via `/feature plan` override — skips research with user confirmation) |
| `in_progress` | Execute agent working on tasks | Plan approved |
| `verifying` | Verify agent checking criteria | All tasks done |
| `hook_gate_failed` | Pre-commit hooks could not be resolved | Phase 4 failure (also valid entry status for Phase 4 retry via `/feature start`) |
| `verify_failed` | Success criteria not met | Phase 5 failure |
| `completed` | All criteria met | Verification passed |

### Feature Pipeline

```
/yolo:feature start <id> [--force] [--prompt "<text>"]
    ↓
Phase 1: Setup — create git worktree (branch: feature/{id}), store branch_point commit hash, set status: researching
    ↓
Phase 2: Plan — [optional] research agent (model from config; agent spawn skipped if release research.md or feature-level features/{id}/research.md exists — existing research output is reused as plan agent input, or if `research_skipped` is true; when skipped, research.md content is passed as the plan agent's `context` input and `domain_entities`/`business_rules`/`integration_map` are populated from feature.yaml; feature-level research persisted to features/{id}/research.md; if research returns `open_questions` with `blocking: true`, present each to user for resolution before proceeding; resolved questions passed to plan agent as `resolved_questions` input) → plan agent (model from config) → tasks[]
    ↓
Phase 3: Execute — Validate `config.yaml` `limits.max_teammates` >= 1 (error if missing or <= 0). If remaining_tasks == 0 after crash recovery (all tasks already completed), skip Phase 3 entirely and proceed directly to Phase 4 (hook gate). TeamCreate with execute agents (from config) as parallel teammates (count: min(remaining_tasks, config.yaml `limits.max_teammates`)); each agent receives the full task definition from plan.md (id, title, description, files, constraints, integration, intake_ref) plus domain context from CLAUDE.md files (discovery: walk up from each directory in `scope.directories` to the repository root, collecting all CLAUDE.md files found at each level, deduplicated by path; if `scope.directories` is empty, fall back to repository root `CLAUDE.md` only — this refers to `{repo_root}/CLAUDE.md`) → commit_message per task. After all tasks complete, set `tasks.current: null` in feature.yaml
    ↓
Phase 4: Hook gate — single commit with hooks enabled; if hooks fail, spawn execute agent to fix (agent has implicit turn limit from Task tool — if agent exhausts its turn limit without success, the Task tool returns with a failure result and the workflow proceeds to set `status: hook_gate_failed`). Accepts entry from `in_progress`, `hook_gate_failed`, or `verify_failed` statuses. Feature status remains unchanged during hook gate attempt; transitions to `verifying` on success or `hook_gate_failed` on failure
    ↓
Phase 5: Verify — verify agent (model from config) with criteria, files (determined via `branch_point` for accurate diff), business_rules, lint_commands, test_commands → passed, results[], issues[], rule_results[] (if business_rules provided) (type_check_results is agent-internal, not consumed by workflows — must NOT be persisted to verification.md)
    ↓
Phase 6: Complete — merge worktree, summary.md

Note: Model names in the agent table below are config defaults from config.yaml `agents.*`. Workflows use config-driven model selection — always read config.yaml to get the actual model for each agent.
```

### Git Strategy

- **Worktrees:** Each feature gets its own git worktree at `../.${REPO_NAME}-worktrees/${feature_id}` (where `feature_id` is the full `NN-slug` format, e.g., `02-auth`)
- **Branches:** `feature/{feature_id}` (e.g., `feature/02-auth`) — `feature_id` uses the full `NN-slug` format
- **Dual-commit model (Phase 3):** Code changes are committed in the worktree with `--no-verify`; state/feature YAML changes are committed in the main tree as separate metadata commits. Phase 4 hook gate validates the full codebase.
- **Phase 4 hook gate:** Operates in the worktree — the commit attempt (with hooks enabled) is made against the worktree's full codebase, not the main tree.
- **Merge:** `--no-ff --no-verify` merge back to main branch on completion (Phase 4 hook gate already validated the full codebase). Merge commit message: `"merge: feature/{feature_id}"`
- **Task locks:** `.task-locks/` directory in worktree tracks assigned tasks for crash-safe duplicate detection. Lock files are created before task assignment and deleted after completion is recorded in `completed_ids`. On resume, tasks with lock files but no completion record are auto-recovered via a **stricter dual-check** to avoid false positives from teammate file overlap: (a) **file subset match** — every path in the task's `files` list must appear in the combined changed-files set (`git diff --name-only` for uncommitted + `git diff --name-only {branch_point}..HEAD` for committed), AND (b) **commit-message match** — at least one commit between `{branch_point}..HEAD` must mention the task's `id` or the kebab-cased feature name. When both checks pass, the task auto-completes. When only the file-subset check passes (ambiguous overlap), the workflow prompts the user to mark completed, re-assign, or skip. When the file-subset check fails, the workflow prompts the user to re-assign.
- **Cleanup:** Worktree removed and branch deleted after successful merge or plan rejection; preserved on pipeline failure for manual fix

### feature.yaml

```yaml
id: "02"                              # Numeric ID (two-digit, zero-padded). Used in compound form "NN-slug" (e.g., "02-auth") for depends_on, features.list entries, and directory names.
name: auth
title: "Authentication and Authorization"  # Derived from name (kebab-to-title-case) or first line of goal for /feature add; provided by feature-breakdown agent for /release start
release: "2026-02-04-mvp"
depends_on: ["01-foundation"]

goal: |
  Implement authentication via Supabase Auth.

success_criteria:
  - "User can login via email/password"
  - "Session persists between reloads"

services_touched: ["services/backend"]     # Populated by feature-breakdown agent during /release start, or inferred from scope.directories during /feature add
scope:
  directories: ["services/backend/src/modules/auth/"]
  patterns: []                    # Populated by feature-breakdown agent during /release start; not currently consumed by downstream workflows (reserved for future consumption)

domain_entities: []               # Mapped from research agent's `domain_model` output by feature-breakdown agent during /release start
business_rules: []                # Populated by feature-breakdown agent during /release start. Structured objects with `rule`, `enforcement`, `applies_to` fields (e.g., [{rule: "All amounts dual currency", enforcement: "validation layer", applies_to: "billing"}]).
integration_map: []               # Optional — populated by feature-breakdown agent during /release start from release-level research. Empty for features added via /feature add.
research_skipped: false           # Set to true when /feature plan is used on a pending feature (bypassing research with user confirmation)
lint_commands: []                 # Discovered during Phase 2 planning (e.g., ["eslint --no-fix", "tsc --noEmit"]). Persisted for Phase 5 verify agent. Empty if not discovered.
test_commands: []                 # Discovered during Phase 2 planning (e.g., ["npm test", "pytest"]). Persisted for Phase 5 verify agent. Empty if not discovered.
branch_point: "abc123def"         # Commit hash at worktree creation — used for accurate diffs in Phase 5 and /feature verify (null before worktree creation)
previous_failure: null            # Previous failure status preserved for diagnostics (hook_gate_failed/verify_failed) — set on resume from failure states

status: in_progress               # See lifecycle above
created_at: 2026-02-05T10:00:00Z
started_at: 2026-02-05T14:00:00Z
completed_at: null
updated_at: 2026-02-05T14:00:00Z
bypass_reason: null                # Optional. Canonical values — workflows MUST emit one of exactly these two strings; no other values are permitted. Consumers MAY string-match against them directly:
                                   #   1. "force-complete via /release end"
                                   #      Source: /release end force-completes a feature without running hook gate or verification.
                                   #   2. "completed with hook gate bypassed via /feature verify --force"
                                   #      Source: /feature verify --force bypasses the hook gate (set at --force entry, not at /feature complete).
                                   # When force-completing from hook_gate_failed or verify_failed, the pre-completion status is also recorded in the companion `bypass_from_status` field for diagnostics. Workflows reading completed features should check `bypass_reason` to distinguish bypassed features from normally verified ones.
bypass_from_status: null           # Optional — set on either bypass path: (a) force-completing a feature that was in `hook_gate_failed` or `verify_failed` via `/release end` (records the original failure status), OR (b) completing a feature via `/feature verify --force` after a `hook_gate_failed` (always recorded as `"hook_gate_failed"`). Initialized to `null` at feature creation (`/release start` and `/feature add`) and cleared back to `null` on plan rejection and verify_failed reset-and-replan. Used for audit/diagnostics so consumers can distinguish bypass paths even though `bypass_reason` may share a string.
run_failure_count: 0               # Tracks retry count during /release run — incremented on each pipeline failure, read on resume via --from, reset to 0 on success, on a new run without --from, and on /feature complete success.
research_retry_count: 0            # Tracks consecutive resumes from `researching` status — incremented on each resume. Reset to 0 on any of: (a) successful transition from `researching` to `planning` (/feature plan step 5 writes this reset), (b) plan rejection (/feature plan step 8 rejection branch resets all retry counters), or (c) feature completion (/feature complete step 4).
verify_retry_count: 0              # Tracks consecutive verify failures — incremented on each resume from `verify_failed` and on each `/feature verify --force` attempt. Reset to 0 on successful verification or feature completion.
hook_gate_bypass_count: 0          # Tracks `/feature verify --force` hook-gate bypass attempts. Distinct from `verify_retry_count`: this counts bypass invocations (escalation signal), the other counts verify-failure retries. Incremented at `/feature verify --force` entry (feature workflow Phase 5 alt path), reset to 0 on `/feature complete` success and on plan-rejection / `verify_failed` reset-and-replan.

intent_qa: []                      # Append-only Q&A captured in interactive mode (see "User-Approval Modes"). Empty in guided/auto modes. Schema documented under "intent_qa Schema".

tasks:
  total: 5
  completed: 3
  completed_ids:                           # Two permitted encodings, pick one per feature and stay consistent:
    # 1. Inline `"{task_id}@{sha}"` form (preferred — single source of truth, reconstruct predecessor_results from the sha)
    - "setup-auth-middleware@3a1c9f2"
    - "implement-login@b04e11d"
    - "add-session-management@7f2c6a8"
    # 2. Bare task ID form (legacy — only when the sha is unavailable, e.g., crash recovery before the sha was recorded). When the sha is unavailable, `predecessor_results` is reconstructed with empty `commit_message` and the consuming agent must rely on `files_changed` alone.
  current: "Implement password reset"   # null when no task is active, string when in progress
```

### Dependency Enforcement

- Feature CANNOT start if any `depends_on` feature is not `completed`
- Dependency eligibility is checked at pipeline start (Phase 1 preconditions) — no separate unblock mechanism

## Intake

Intake is **optional auxiliary context** — release-scoped, stored as `.md` digest files only.

### Sources (26)

- **MCP**: figma, notion, linear, jira, confluence, slack, notebooklm
- **WebFetch**: gdocs (includes Google Sheets via gviz CSV export), swagger, graphql, website
- **CLI**: github, db
- **Local**: openapi, postman, protobuf, graphql-schema, pdf, csv, sql, har, docker, terraform, envfile
- **Interactive**: manual, notes

### Digest Format

All intake files are raw content wrapped in fenced code blocks:
````markdown
# src/models/user.ts

```ts
{raw file content}
```
````

### manifest.yaml

```yaml
version: "mvp-v1"
release: "2026-02-04-mvp"
created_at: 2026-02-03T15:00:00Z
type: major                       # major | patch

sources:
  - name: figma
    captured_at: 2026-02-03T15:00:00Z
    files: 42
    source_category: mcp          # mcp | webfetch | cli | local | interactive

stats:
  total_files: 50
  sources: 3
```

### summary.yaml

```yaml
created_at: 2026-02-03T15:00:00Z
entities:
  - name: "User"
    domain: "auth"
    mentions: 12
  - name: "Contract"
    domain: "billing"
    mentions: 8

priority_domains:
  - "auth"
  - "billing"

content_hints:
  - "Multiple references to dual-currency amounts (UZS + USD)"
  - "Recurring theme: lease-to-own contract lifecycle"
```

### requirements.yaml

```yaml
requirements:
  - id: REQ-001
    text: "Operator can create a rental contract"
    type: functional              # functional | business_rule | constraint | adjustment | decision
                                  # functional: user-facing feature requirement
                                  # business_rule: enforcement rule or invariant
                                  # constraint: technical or operational limitation
                                  # adjustment: scope or priority change from stakeholders
                                  # decision: architectural or design choice
    domain: "contracts"
    confidence: 0.9               # 0.0–1.0
    source_ref: "sheet-kontrol-platezhey, row 12"
    status: active                  # active | superseded
  - id: REQ-002
    text: "All amounts stored as dual currency (UZS + USD)"
    type: business_rule
    domain: "billing"
    confidence: 1.0
    source_ref: "research-business-rules, section 3"
```

### conflicts.yaml

```yaml
conflicts:
  - id: CONF-001
    sources: ["figma-designs", "gdocs-spec"]
    field: "user_role_names"
    description: "Figma uses 'Operator/Admin', GDocs uses 'Manager/SuperAdmin'"
    resolution: "Use Figma naming (Operator/Admin) — closer to domain language"
    resolved_by: "user"
    resolved_at: 2026-02-04T16:00:00Z
```

### Requirement Status Filtering

Requirements with `status: superseded` are filtered out at **research time only** — the research agent's Phase 1 step 3 explicitly skips superseded entries when seeding `business_rules` and `domain_model`. Downstream agents (`feature-breakdown`, `plan`, `verify`) consume research output indirectly and do NOT re-read `requirements.yaml`. **Implication:** if `requirements.yaml` is updated to mark entries `superseded` AFTER research has been cached (in `research-output.yaml`), `/release start` must be re-run to re-extract; otherwise downstream features will continue to reference the stale requirements via the cached research output.

### Limits

| Constraint | Limit |
|------------|-------|
| Max files per version | 200 |
| Max total size | 100 MB |
| Max versions per release | 10 |

### Concurrency

The intake workflow uses an advisory lock file `workspace/releases/{id}/intake/.capture-in-progress` (containing timestamp and source name) to detect concurrent captures. Created at capture start, checked for staleness (> 30 min = likely crash), and cleaned up after completion.

## State Management

`state.yaml` is the project state index — it provides quick-lookup session and release data. Read first in every workflow and command that accesses `workspace/` state (except init, which creates it). For **mutating** operations, state.yaml is required — error if missing. For **read-only** commands (`/feature status`, `/release status`, `/yolo:status`), fall back to reading authoritative YAML files (`release.yaml`, `feature.yaml`) directly if state.yaml is unavailable — each read-only command's workflow file MUST document the fallback behavior explicitly so users know which fields are unavailable in fallback mode (e.g., session/focus fields). `/yolo:status` performs crash-recovery reconciliation (writes corrections to state.yaml) but falls back to read-only mode if state.yaml is missing.

```yaml
updated_at: 2026-02-10T14:30:00Z

focus:
  release: "2026-02-04-mvp"
  feature: "03-billing"

releases:
  - id: "2026-02-04-mvp"
    slug: "mvp"
    status: active
    intake:
      current: "mvp-v1"
      locked: false
    progress:                           # cache — maps from release.yaml: features.total → features_total, features.completed → features_completed
      features_total: 4
      features_completed: 2
      percentage: 50                   # computed: features_total > 0 ? (features_completed / features_total) * 100 : 0 — recomputed by /feature complete, /feature add, /release start, and /release end

session:
  run_active: false                                       # true while /release run is executing; prevents concurrent runs
  run_started_at: null                                    # ISO 8601 timestamp when run_active was set; used for staleness check (>2h = likely crash)
  last_action: "Completed task: Set up billing service"  # Updated by workflows after each operation
  resume: |                                               # Updated by /intake capture and /feature start workflows
    Working on Feature 03: Billing.                       # Free-text context for UX
    Next task: implement payment acceptance.
```

> **Note:** `release.yaml` and `feature.yaml` are the authoritative sources for release/feature status. The `releases[]` entries in `state.yaml` are an index/cache for quick lookup — workflows should read the authoritative YAML files when precise status is needed.

### Agent Access Rules

Agents are **stateless** — they MUST NOT read or write `state.yaml`, `feature.yaml`, `plan.md`, or any `workspace/` files directly. Workflows pass relevant state as agent input and update state after agents return. This is enforced by convention via agent prompts (agents declare "No state access" constraints), not by technical file-access restrictions. Exception: reading `CLAUDE.md` files for domain context is allowed (these are project instructions, not workflow state).

### Research Output Fields

Research agent produces these fields consumed by downstream agents and workflows:

- **`findings`**: Markdown summary of all research findings — architecture, patterns, notable code.
- **`relevant_files`**: List of key file paths discovered during exploration.
- **`patterns`**: Coding conventions and patterns observed in the codebase.
- **`intake_insights`**: Per-source insights from intake materials (if intake provided).
- **`gaps`**: Requirements from intake not yet addressed in codebase.
- **`concerns`**: Inconsistencies, technical debt, or risks discovered.
- **`suggestions`**: Recommended approaches or improvements.
- **`domain_model`**: Domain entities with states, relationships, and home services.
- **`business_rules`**: Business rules with source, enforcement mechanism, and applicability.
- **`integration_map`**: Service/module integration points discovered during codebase exploration. Maps connections between services, shared dependencies, and API boundaries. Passed through to feature-breakdown agent during `/release start`, which propagates relevant integration points to each feature's `integration_map` field. In `/feature plan`, always passed from `feature.yaml` as a structured input to the plan agent. Will be a populated array for features created via `/release start` and an empty array for `/feature add` features or when the research agent did not populate it.
- **`open_questions`**: Questions discovered during research that may block planning. Each question has a `blocking: true|false` flag AND a required `default_assumption: string` (even non-blocking questions must populate it — the orchestrator uses it as an auto-apply value for non-blocking cases and as a pre-fill for blocking cases). Blocking questions are presented to the user for resolution before feature breakdown proceeds. After resolution, passed to feature-breakdown agent as `resolved_questions`. Schema: same structure as `open_questions` with an added `resolution: string` field per question recording the user's answer. Note: `resolution` is added by the orchestrator after user input, not by the research agent.
- **`confidence` (per-entry annotation)**: Each entry in `gaps`, `concerns`, and `domain_model` MUST carry a `confidence` field with value `high` (verified from code), `medium` (inferred), or `low` (uncertain). Downstream agents (plan, feature-breakdown) and `/release start`'s validation step use confidence to weight relevance and surface low-confidence items to the user during goal/feature approval.
- **`confidence_summary`**: Top-level free-text string summarizing the research agent's overall confidence in its output (e.g., "HIGH for domain model; MEDIUM for gap analysis (intake was sparse)"). Rendered into `research.md` for the user-approval step but not consumed as a structured input by downstream agents — it exists for human review.

### Feature-Breakdown Output Fields

Feature-breakdown agent produces these fields consumed by the release workflow:

- **`features[]`**: Array of feature definitions with id, name, title, goal, success_criteria, scope, depends_on, services_touched (required — non-empty array; the feature-breakdown agent must populate it from `domain_model[].home_service` clusters; `/feature add` infers it from `scope.directories`; consumers may treat empty `[]` as a protocol violation), domain_entities (optional), business_rules (optional — required as input to the agent in `/release start` flow, may be empty array).
- **`dependency_graph`**: Visualization of feature dependency relationships for validation and user review.
- **`risks`**: Identified risks across the feature set (e.g., shared dependencies, tight coupling).
- **`assumptions`**: Assumptions made during feature breakdown (e.g., about codebase capabilities, existing infrastructure).
- **`coverage`**: Mapping of intake requirements to features that address them — used for gap analysis during user review.

> **Field Mappings (Research → Feature-Breakdown):** These mappings apply only to the `/release start` flow (step 8). See Feature Pipeline summary above for the `/feature plan` context-passing behavior. Mappings: `findings` → `codebase_findings` (rename), `open_questions` → `resolved_questions` (rename, after user resolution). All other fields pass through unchanged. See `/release start` workflow step 8 for the full mapping table.

### plan.md Schema

plan.md stores the plan agent's structured YAML output directly:

```yaml
tasks:
  - id: setup-auth-middleware        # kebab-case descriptive ID
    title: "Set up auth middleware"
    description: |
      What this task accomplishes.
    files:
      - "src/middleware/auth.ts"
    depends_on: []                   # Task IDs this task requires
    verification: "Auth middleware responds to requests"
    test_spec: |                     # REQUIRED for every non-scaffolding task; enumerates tests to write or update as part of this task. Pure scaffolding tasks (directory creation, config stubs) may omit.
      - src/middleware/auth.test.ts: covers happy-path token acceptance + expired-token rejection
    constraints:                      # optional — business rules for this task
      - "Must use existing JWT library"
    integration: "Connects to user service"   # optional — single integration point from integration_map
    intake_ref: "requirement"                # optional — traces back to intake requirement

execution_order: ["setup-auth-middleware", "implement-login"]  # advisory — workflows use blockedBy from TaskCreate
risks:
  - "Risk description"
assumptions:
  - "Assumption description"
coverage:                          # informational — not validated by workflows
  - requirement_id: "REQ-001"
    text: "Requirement text"
    covered_by: ["task-id-1"]

# Top-level command discovery outputs (persisted to feature.yaml by the workflow for Phase 5 verify re-use):
lint_commands: ["eslint --no-fix", "tsc --noEmit"]   # array of shell commands the plan agent discovered from project config
test_commands: ["npm test"]                           # same shape

# Coverage metric — surfaces missing tests so the workflow can flag low-coverage plans:
test_coverage_pct: 0.85                               # fraction = tasks_with_test_spec / (total_tasks − pure_scaffolding_tasks). If < 0.8, plan agent MUST add a warning to risks[].
```

The plan agent also produces top-level output fields beyond per-task definitions:
- **`execution_order`**: Ordered list of task IDs respecting dependencies (advisory — workflows use `blockedBy` from TaskCreate for ordering)
- **`risks`**: Identified implementation risks
- **`assumptions`**: Assumptions made during planning
- **`coverage`**: Mapping of intake requirements to tasks that address them (informational — not validated by workflows):
  ```yaml
  coverage:
    - requirement_id: "REQ-001"
      text: "Operator can create a rental contract"
      covered_by: ["setup-contract-model", "implement-contract-api"]
    - requirement_id: "REQ-002"
      text: "All amounts stored as dual currency"
      covered_by: []               # empty = gap, flagged in risks
  ```
- **`lint_commands`** / **`test_commands`**: Arrays of shell commands the plan agent discovered from project config. Persisted by the `/feature plan` workflow to `feature.yaml` so Phase 5 verify re-uses them without re-discovering.
- **`test_coverage_pct`**: Fraction of non-scaffolding tasks that declare a `test_spec` entry. If below 0.8, the plan agent appends a coverage warning to `risks[]` — does NOT fail the plan.

## Agents

| Agent | Model | Tools | Purpose |
|-------|-------|-------|---------|
| research | opus | Read, Glob, Grep, WebSearch†, WebFetch† | Explore codebase, analyze intake, gather context (read-only agent) |
| plan | opus | Read, Glob, Grep (read-only) | Break goal into executable tasks with dependencies |
| execute | sonnet | Read, Write, Edit, Glob, Grep, Bash (+ SendMessage, TaskUpdate, TaskList, TaskGet via TeamCreate in Phase 3) | Implement a single task (the only agent that writes code) |
| verify | haiku | Read, Glob, Grep, Bash (non-mutating commands only) | Verify work meets success criteria |
| feature-breakdown | opus | Read, Glob, Grep (read-only) | Break release goal into ordered features |
| decide | opus | Read, Glob, Grep (read-only) | Design decisions via multi-perspective debate |

> † WebSearch and WebFetch are deferred tools — the orchestrator must use ToolSearch to load them before spawning the research agent.
>
> Note: Execute agents also receive team coordination tools (SendMessage, TaskUpdate, TaskList, TaskGet) when spawned via TeamCreate in Phase 3.

Agent files: `.claude/yolo/agents/{name}.md`

> **Orchestrator vs Agent Tool Scoping:** The agent table above lists tools available to each agent when spawned as a subagent. The orchestrator (the workflow runner, i.e., the slash command handler) has access to a broader set of tools declared in the command's `allowed-tools` frontmatter. For example, `/yolo:feature` declares TeamCreate, TaskCreate, etc. — these are orchestrator tools used to coordinate agents, not tools available to the agents themselves. Agents see the tools listed in their row above, plus any additional tools provided through the spawning mechanism (e.g., TeamCreate provides team coordination tools to execute agents in Phase 3).

### Team Orchestration Tools

The `/yolo:feature start` workflow (Phase 3) uses team tools to coordinate parallel execution:

| Tool | Purpose |
|------|---------|
| `TeamCreate` | Create an agent team for parallel task execution |
| `TaskCreate` | Create shared task list entries from plan.md tasks |
| `TaskUpdate` | Update task status, assign owners, manage dependencies |
| `TaskList` | Monitor task progress across all teammates |
| `TaskGet` | Read full task details including description and blockers |
| `TaskOutput` | Read a teammate's structured task output (used by the lead to harvest commit messages, files changed, and other agent results from completed tasks) |
| `SendMessage` | Communicate with teammates (assign work, handle failures, shutdown) |
| `TeamDelete` | Remove team and task directories after execution completes |

These tools are declared in the `/yolo:feature` command's `allowed-tools`. TeamCreate and TaskCreate are used only by the orchestrator (lead). Task-level tools (TaskUpdate, TaskList, TaskGet, SendMessage) are also available to spawned execute agents for team coordination.

**TeamCreate parameters used by the feature workflow (Phase 3 step 3):**

| Parameter | Meaning |
|---|---|
| `name` | `"feature-{feature_id}"` — deterministic team name used by the Phase 1 in-progress resume path to clean up stale teams via `TeamDelete`. |
| `size` | `min(remaining_tasks, config.yaml limits.max_teammates)` — number of executor teammates to spawn. |
| `role` | Free-form label (currently `"executor"`) used for logging/observability. No enforcement semantics — the tool does not branch on role values; it is recorded verbatim in team metadata so the human reader and future diagnostics can identify the team's purpose. |
| `tools` | The tool allowlist each teammate receives. Phase 3 intentionally denies `Task`, `TaskCreate`, `TeamCreate`, `TeamDelete` (no sub-delegation) and allows Read/Write/Edit/Glob/Grep/Bash/SendMessage/TaskUpdate/TaskList/TaskGet. |
| `prompt` | The role's instruction prompt — workflows read `.claude/yolo/agents/{role}.md` and pass its content here. Each spawned teammate receives this as its system prompt; it is the single source of role behavior. (If the host's TeamCreate does not accept a `prompt` parameter, the workflow MUST embed the agent prompt into each TaskCreate task's `description` so teammates can fetch it via `TaskGet`. Either delivery channel is spec-compliant — the requirement is that every teammate sees the agent prompt before executing.) |

### Release Run Delegation

The `/yolo:release run` workflow uses the `Skill` tool to invoke `/yolo:feature start` for each feature sequentially. `Skill` is a built-in tool available in all commands — no `ToolSearch` loading is required. `Skill` is declared in the `/yolo:release` command's `allowed-tools`.

> **Tool Permission Layering:** Command-level `allowed-tools` (declared in frontmatter) are additive to project-level `settings.json` `permissions.allow`. A tool must be listed in at least one of these to run without user prompts. Team orchestration tools and `TeamDelete` should be in `settings.json` for automated `/release run` flows. `ToolSearch` is used by `/yolo:intake` (MCP tool discovery and WebFetch loading for WebFetch-category sources), `/yolo:feature` (loading deferred tools for research agent spawning), and `/yolo:release` (loading deferred tools for research agent spawning and Skill tool loading for `/release run`). Note: `settings.json` pre-approves all commonly used tools globally for seamless automation — command-level `allowed-tools` declarations serve as documentation of which tools each command or its delegated subcommands may need, not as a restriction mechanism. Read-only agent constraints (research, plan, verify, decide, feature-breakdown) are enforced by convention via agent prompts since Claude Code does not offer a read-only subagent_type.

> **Shortcut Transitions:** Beyond the main lifecycle flow, the following shortcuts exist:
> 1. `researching → in_progress` — when `plan.md` already exists (planning is skipped)
> 2. `pending → in_progress` — when `plan.md` exists and user confirms (bypasses researching, with warning)
> 3. `pending → planning` — via `/feature plan` override (skips research with user confirmation)

### User-Approval Gate Convention

v2 ships **no enforcement hooks**. Safety at each destructive/terminal/resource-cost boundary comes from user-approval gates implemented in the workflows via `AskUserQuestion`. Every command that writes filesystem state, spawns a billed agent, or mutates a terminal lifecycle field MUST prompt the user before proceeding **unless `ux.mode == auto`** (see "User-Approval Modes" above) — auto mode skips approval-gate prompts but never skips hard-error gates. The canonical gate points are:

| Gate point | Workflow | Trigger |
|---|---|---|
| Fresh `/yolo:init` | `workflows/init.md` | Before scaffolding `workspace/` and creating the init commit |
| `/yolo:release new` | `workflows/release.md` step 2a | Before creating the release directory + state.yaml mutation |
| `/yolo:release start` | `workflows/release.md` step 2a | Before spawning the research agent (billed agent cost check) |
| `/yolo:release end` (no-incomplete path) | `workflows/release.md` step 3 | Before marking the release `completed` (terminal; no reopen) |
| `/yolo:release end` (run_active recent) | `workflows/release.md` step 1 | **Hard error, no override** — warn-and-proceed is disallowed for active runs under 2h |
| `/yolo:release run` | `workflows/release.md` step 1 (pre-loop) | Before spawning the per-feature pipeline loop — `/release run` is a billed batch operation that may invoke many feature pipelines. The top-level confirmation collects consent for ALL features in the run; per-feature gates inside `/feature start` are bypassed via the `batch_*: true` flags documented below. |
| `/yolo:feature verify` (merge) | `workflows/feature.md` `/feature verify` step 7 | Before inline-expanding `/feature complete` (merge to base branch) |
| `/yolo:feature verify` (verify_failed resume) | `workflows/feature.md` `/feature verify` step 1 | Before re-verifying without re-entering Phase 4 hook gate |
| `/yolo:feature verify --force` | `workflows/feature.md` `/feature verify` step 1 | Before bypassing `hook_gate_failed` guard |
| `/yolo:feature start --force` | `workflows/feature.md` Phase 1 step 2 | Before bypassing dependency validation |
| `/yolo:intake capture` | `workflows/intake.md` step 2 | Before external fetch (MCP/WebFetch/CLI can be billed / rate-limited) |
| `/yolo:decide` overwrite | `commands/yolo/decide.md` step 6 | Before overwriting an existing decision record |

Workflows invoked as sub-processes of a batch command (e.g., `/release run` invoking `/feature start` for each feature) MAY pass an explicit `batch_*: true` flag to bypass the per-invocation gate — batch consent was already gathered at the top-level command. The batch flag MUST be plumbed explicitly; it is not implicit.

## Commands

### Release Commands

| Command | Description |
|---------|-------------|
| `/yolo:release new <slug>` | Create pending release + intake |
| `/yolo:release start [id] [--prompt "<text>"]` | Research + auto-create features → active |
| `/yolo:release end [id]` | Complete or remove incomplete features, lock intake |
| `/yolo:release status [id]` | Show release progress |
| `/yolo:release run [id] [--from <feature-id>]` | Run all features sequentially (delegates each feature to `/yolo:feature start` via Skill tool) |

### Feature Commands

| Command | Description |
|---------|-------------|
| `/yolo:feature start <id> [--force] [--prompt "<text>"]` | Full pipeline: research → plan → execute → hook gate → verify → complete (`--force` bypasses missing dependency checks) |
| `/yolo:feature add <name> [--prompt "<goal>"]` | Add new feature to active release |
| `/yolo:feature plan [--amend] [--force] [--prompt "<text>"]` | Create or amend plan.md with tasks (`--force` overrides researching recency check) |
| `/yolo:feature verify [--force]` | Check success criteria (auto-completes on pass; `--force` bypasses `hook_gate_failed` status guard; calling on `in_progress` features skips Phase 4 hook gate; also accepts `verify_failed` status for re-verification) |
| `/yolo:feature complete` | Finalize feature, create summary (override — normally auto-called by verify) |
| `/yolo:feature status` | Show feature progress |

### Intake Commands

| Command | Description |
|---------|-------------|
| `/yolo:intake capture <source> [url] [--raw] [--release <id>] [--prompt "<text>"]` | Capture from source as .md digest (`--raw`: copy as-is) |
| `/yolo:intake add <path> [--as <name>] [--release <id>] [--prompt "<text>"]` | Add local files as .md digests |
| `/yolo:intake list` | List intake versions |
| `/yolo:intake status` | Show current version and stats |

### General Commands

| Command | Description |
|---------|-------------|
| `/yolo:init` | Initialize YOLO in current project (creates `workspace/` with `state.yaml`, `config.yaml`, `decisions/`, `releases/`) |
| `/yolo:status` | Overall project status |
| `/yolo:decide` | Design decision via multi-perspective debate (saves to `workspace/decisions/{slug}.md`; updates `session.last_action`, `session.resume`, `updated_at`) |
| `/yolo:help` | Show available commands |

## Configuration

`workspace/config.yaml`:

```yaml
project:
  name: "my-project"
  type: "auto"              # auto-detected from project config
  base_branch: "main"       # target branch for feature merges; auto-detect "master" if main does not exist

agents:
  research: opus
  plan: opus
  execute: sonnet
  verify: haiku
  feature-breakdown: opus
  decide: opus

limits:
  max_tasks_per_feature: 5
  max_features_per_release: 12       # hard cap enforced at 99 (feature IDs are two-digit)
  max_teammates: 4
  max_feature_run_failures: 2         # /release run skips a feature after this many failures in one run

intake:
  max_files: 200
  lock_stale_after: 1800              # seconds — advisory capture lock is considered stale after this

ux:
  mode: interactive                    # interactive | guided | auto — see "User-Approval Modes" below. Default for new projects is `interactive`.
```

### User-Approval Modes

YOLO ships three UX modes that shape how much the workflow asks the user before it acts. The mode is read from `workspace/config.yaml` `ux.mode` (default `interactive` for new projects from `/yolo:init`) and may be overridden per command via `--auto`, `--interactive`, or `--yes` flags. Mode resolution order (first match wins):

1. `--auto` flag → `auto`
2. `--interactive` flag → `interactive`
3. `--yes` flag → `guided` with all approval-gate prompts auto-confirmed (summaries still printed; hard-error gates still error)
4. `config.yaml` `ux.mode` → as declared
5. Fallback → `interactive`

| Mode | Approval-gate prompts (AskUserQuestion) | Exploratory Q&A | Hard-error gates | Inline workflow confirmations |
|---|---|---|---|---|
| `interactive` | Asked, with summary | Yes — see minimums below | Error (no override) | Asked |
| `guided` | Asked, with summary | None | Error (no override) | Asked |
| `auto` | Skipped | None | Error (no override) | Skipped |

**Hard-error gates that stay in every mode** (no flag bypasses these — they exist to prevent corruption). This is the canonical comprehensive list; workflow files MAY enumerate the subset relevant to their command but MUST defer to this list as the authoritative source.

| Hard-error gate | Workflow | Why it's hard-error |
|---|---|---|
| `/release end` when `session.run_active == true` and `run_started_at < 2h ago` | `release.md` /release end step 1 | Concurrent run-vs-end has caused mid-run feature corruption |
| `/release end` in `auto` mode when incomplete features exist | `release.md` /release end step 4 | Auto can't choose between Complete-now (force-bypass) and Remove (destructive) |
| Plan rejection cleanup that fails worktree removal | `feature.md` /feature plan rejection branch | Stale worktree blocks future `/feature start` |
| Worktree creation failure | `feature.md` Phase 1 step 5 | Pipeline cannot proceed without a worktree |
| Worktree creation refusing to run because caller is on a non-base branch | `feature.md` Phase 1 step 5 (BRANCH_POINT precheck) | Wrong base branch produces inflated diffs in Phase 5 |
| Schema validation failures during `/yolo:init` repair | `init.md` step 1 / step 5 | Silent overwrite of user-set ux.mode would lose intent |
| Dependency violations in `/feature start` without `--force` | `feature.md` Phase 1 step 2 | Unmet dependencies break builds; bypass requires explicit `--force` |
| `tasks.completed > tasks.total` corruption detection | `feature.md` /feature verify step 1 (sanity check) | State corruption — the prompt asks the user to acknowledge, never auto-skips |
| `verification.md` parse failure / missing `passed: true` | `feature.md` /feature complete step 1 | Without parsable verification evidence the merge would be unaudited |
| `--raw` flag with `envfile` or `db` source | `intake.md` step 8 | Bypassing secret stripping is never acceptable; opt-in to digest mode instead |
| Intake limit exceeded (200 files / 100 MB / 10 versions) | `intake.md` step 6 / step 11 | Repository bloat that auto-prune cannot safely resolve |
| Auto-mode `/feature add` without `--prompt` | `feature.md` /feature add step 0 | Auto has no other channel to capture feature goal |
| `/feature verify --force` bypass-merge re-confirmation | `feature.md` /feature verify step 7 | Bypassing the hook gate AND merging is double-deliberate; even auto must re-confirm before the merge lands on the base branch |
| `/feature start` Phase 1 concurrency guard *only when* `session.run_active == true` AND not invoked from `/release run` (no `batch_start: true`) | `feature.md` Phase 1 step 2 | Manually starting a feature during an unrelated active run risks corrupting the run's checkpoint; auto must error with guidance instead of proceeding silently |

**Exploratory Q&A — dynamic question count (interactive mode only):**

The number of questions scales with the perceived size and complexity of the work. Each command defines **mandatory coverage topics** that the orchestrator MUST cover, and the orchestrator chooses **how many questions** to spend on each topic based on a size assessment run before Q&A starts. Tiny work gets a quick check (combine topics into fewer questions); huge work gets drill-downs per topic.

**Size assessment heuristic — `/yolo:release new`:** signals available before Q&A:
- Intake file count: 0 = none; 1–30 = small; 31–100 = medium; 100+ = large.
- Intake source count: 0–1 = small; 2–3 = medium; 4+ = large.
- Prior releases in `state.yaml`: 0 = first release (assume more uncertainty); 1+ = experienced.
- `--prompt` length and specificity: a one-liner = small intent; a multi-paragraph spec = large intent.
- Explicit user signal: `--brief` flag forces tiny tier; `--thorough` forces large tier.

**Size assessment heuristic — `/yolo:feature add`:** signals:
- `scope.directories` breadth (collected after Q&A in interactive mode, but the user's pre-Q&A `--prompt` and answer to question 1 give a strong hint): 0–1 dir = small; 2–4 = medium; 5+ = large.
- `depends_on` count (from optional-fields collection or breakdown context): 0 = leaf feature; 1–2 = normal; 3+ = highly entangled.
- `--prompt` length.
- Position in release: first feature in a fresh release = more uncertainty; Nth feature in an active release = scope is well-understood.
- Explicit user signal: `--brief` / `--thorough` flags as for releases.

**Tier table:**

| Tier | Release questions | Feature questions | When to apply |
|---|---|---|---|
| `tiny` | 3 | 2 | Intake empty + short --prompt; or `--brief`; or feature with 0–1 scope dir, leaf, in mature release |
| `normal` | 5 | 3 | Default — most signals neutral |
| `large` | 7–8 | 5 | Multiple "large" signals: 30+ intake files, 4+ services touched, 3+ depends_on, multi-paragraph --prompt |
| `huge` | 9–10 | 6–7 | First release in a project with 100+ intake files OR `--thorough`; or feature touching 5+ services with 3+ deps |

**Mandatory coverage topics (every tier MUST cover all of these — drop nothing, only collapse):**

`/yolo:release new`:
1. Audience — who will use this release
2. Outcome — visible user-facing change
3. Out-of-scope — what is NOT included
4. Success signals — observable behavior or metric
5. Risk / unknowns — what worries you most

In tiny tier (3 questions), combine topics: e.g., one question covering audience + outcome ("Who's this for and what changes for them?"), one for out-of-scope, one combining success + risks ("How will you know it worked, and what could break?"). In normal tier (5), one question per topic. In large/huge tier, ask one base question per topic, then drill down on the topics that scored thin or revealed complexity (e.g., "You mentioned multi-tenancy as a risk — which tenant boundaries concern you most?").

`/yolo:feature add`:
1. User value — what the user gains
2. Scope boundary — what this feature explicitly does NOT do
3. Acceptance — concrete observable behavior

Tiny tier (2 questions): combine value + acceptance ("What can the user do after, and how would you test it?"), then scope boundary. Normal (3): one per topic. Large/huge: drill-downs on the topic with the thinnest answer or the most ambiguity.

After all answers collected (whatever the count), present a summary and require explicit `Confirm` / `Revise` / `Cancel` via AskUserQuestion. The summary length scales with question count (3-line summary for tiny, 10-line for huge).

**Optional `--brief` / `--thorough` flags:** force the tier independent of the heuristic. `--brief` always picks tiny; `--thorough` always picks huge. These flags are valid only on `/release new` and `/feature add`.

**Other commands:**

- `/yolo:release start [id]` — confirm goal as drafted, plus surface and resolve any blocking `open_questions` from research (already implemented). When `--prompt` is absent AND prior `/release new` `intent_qa` is empty, ask 2–3 follow-ups before goal drafting: priorities for this run, any constraints not in the captured intake. When `intent_qa` already has entries, skip follow-ups.
- `/yolo:feature start <id>` — no new questions. Persisted `intent_qa` from `/feature add` is passed to the research agent as authoritative motivation context; blocking research questions are surfaced as today.
- `/yolo:intake capture <source>` — already inline-prompty per `intake.md` step 2; no additional Q&A.

**`--prompt` short-circuit:** When the user provides `--prompt "<text>"` to `/release new`, `/release start`, `/feature add`, or `/feature start` in interactive mode, the workflow asks ONCE: "You provided a prompt — treat as full intent and skip the {N}-question Q&A?" If yes, skip Q&A and persist the prompt verbatim as the only `intent_qa` entry (`{question: "User-provided prompt", answer: "{prompt text}"}`). If no, run Q&A with the prompt pre-filling the first relevant question.

**Auto mode caveats:** `auto` is for trusted automation (CI, batch runs, scripted setups). It does NOT bypass: (a) the hard-error gates listed above, (b) the destructive-op deny patterns in `settings.json`, or (c) workflow logic that refuses to mutate when state is corrupt. Auto only skips the polite "are you sure?" prompts.

### intent_qa Schema (release.yaml + feature.yaml)

In interactive mode, the workflows persist the Q&A exchange to the artifact's `intent_qa` field:

```yaml
intent_qa:
  - question: "Who will use this release?"
    answer: "Operators in field offices managing rental contracts"
    asked_at: 2026-04-27T14:30:00Z
  - question: "What is explicitly out of scope?"
    answer: "Multi-tenancy and SSO — those land in v2"
    asked_at: 2026-04-27T14:30:15Z
  # ... 3+ more entries for /release new, 1+ more for /feature add
```

Schema rules:
- `intent_qa` is `[]` (empty array) when the workflow ran in `guided` or `auto` mode.
- In `interactive` mode the entry count matches the size tier picked by the heuristic above: 3/5/7-8/9-10 for releases (tiny/normal/large/huge), 2/3/5/6-7 for features. The orchestrator MUST cover every mandatory topic regardless of tier — the count flexes by combining or drilling, never by skipping topics. `--prompt` short-circuit produces 1 entry for releases (the prompt) and 2 entries for features (prompt + the success_criteria follow-up).
- Entries are append-only — `/release start` and `/feature start` MAY append follow-up resolutions but MUST NOT modify or delete prior entries.
- Downstream agents (research, feature-breakdown, plan) receive `intent_qa` as a structured input alongside their existing fields. They use it to weight scope, prioritize gaps, and frame open questions — see each agent's Input section for usage rules.

> **Note on agent model selection in workflows:** Workflow pseudocode shows `Task(subagent_type: "general-purpose", model: config.agents.X)` for illustration. The Claude Code `Task` tool does not accept a `model` parameter directly; workflows map `config.yaml` `agents.{role}` (bare names like `opus`, `sonnet`, `haiku`) to the appropriate spawning mechanism. The intent is: "spawn this role with the configured model from config.yaml." **Bare-name → spawning mechanism is orchestrator-implementation-defined:** the orchestrator is responsible for selecting the correct `subagent_type` (or equivalent) for the configured model tier — workflows do not enforce a specific mapping. Acceptable approaches include (a) using `general-purpose` and relying on the host's per-call model override, (b) selecting a model-specific subagent_type if the host exposes one, or (c) using the `Skill` tool to delegate to a model-specific skill. Workflows simply read the bare name from `config.yaml` and pass it to the orchestrator's spawning helper.

## Conventions

- **Release IDs**: `YYYY-MM-DD-slug` (e.g., `2026-02-04-mvp`)
- **Feature IDs (release)**: `NN-slug` (e.g., `02-auth`)
- **Intake versions**: `{slug}-v{N}` for major (e.g., `mvp-v1`), `{slug}-v{N}.{patch}` for patch (e.g., `mvp-v1.1`) — currently only `v1` is created by `/release new`; multi-version intake is future functionality
- **Task IDs (in plan)**: descriptive kebab-case (e.g., `setup-auth-middleware`)
- **Slugs**: lowercase alphanumeric + hyphens
- **Timestamps**: ISO 8601 UTC (e.g., `2026-02-10T14:30:00Z`). All `updated_at`, `created_at`, `started_at`, `completed_at`, `captured_at`, `run_started_at`, and lock-file timestamps MUST be UTC. Staleness comparisons in `/yolo:status`, `/release end`, `/release run`, and `/intake capture` compare against `now()` in UTC. Workflows writing a timestamp in a local timezone are considered a bug — reject when detected.
