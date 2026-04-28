# Feature Workflow
# Commands: /yolo:feature add, /yolo:feature start, /yolo:feature plan, /yolo:feature verify, /yolo:feature complete, /yolo:feature status

**Scope boundary:** This workflow runs under YOLO Scope Isolation — see `.claude/yolo/spec.md` § Scope Isolation. YOLO agents only, artifacts under `workspace/` only, foreground `Task` only, summarized output only.

Read `workspace/state.yaml` before any mutating operation. Validate it exists and is valid YAML — if missing, error: "Run `/yolo:init` first." For read-only commands (`/feature status`), fall back to reading `feature.yaml` directly if state.yaml is unavailable.
**Rule:** Every state.yaml or feature.yaml mutation must update `updated_at` to current ISO 8601 UTC timestamp.
**Mode resolution (every subcommand):** read `workspace/config.yaml` `ux.mode` (default `interactive`); flag overrides per spec.md "User-Approval Modes" — `--auto` → `auto`, `--interactive` → `interactive`, `--yes` → `guided`-with-auto-confirm. Persist resolved mode in local `MODE`. **Hard-error gates** error in every mode — see spec.md "User-Approval Modes" → "Hard-error gates" table for the canonical comprehensive list. The feature-workflow-specific entries are: worktree-creation failure (Phase 1 step 5), worktree creation on non-base branch (Phase 1 step 5 precheck), dependency violations without `--force` (Phase 1 step 2), `tasks.completed > tasks.total` corruption (/feature verify step 1), `verification.md` parse failure (/feature complete step 1), and auto-mode `/feature add` without `--prompt` (/feature add step 0). **Approval-gate prompts** are skipped when `MODE == auto`; **exploratory Q&A** runs only when `MODE == interactive`.
**Rule:** Workflows are single-threaded — only one workflow operates on a feature at a time. Multi-session concurrent operation on the same feature is explicitly unsupported and may cause state corruption.

---

## /feature start <id> [--force] [--prompt "<text>"]

Full pipeline: research → plan → execute → hook gate → verify → complete.

**Mandatory:** Every feature MUST create a git worktree, implement changes there, ensure all lint and test checks pass (including any pre-commit hooks), and commit changes. This project may have pre-commit hooks configured with linting and tests. All lint errors and test failures must be resolved before completing.

### Phase 1: Setup

1. **Resolve feature:** Find feature directory in focused release (`releases/{release}/features/{id}-*`). If no ID, start next pending feature.

2. **Check preconditions:**
   - **Parent release must be `active`** — read `release.yaml` status. If `pending`, error: "Release not started. Run `/yolo:release start` first." If `completed`, error: "Release is completed."
   - If feature is `completed`: reject with error — terminal state cannot be restarted
   - No other feature currently in progress (unless resuming this one) — if `focus.feature` in state.yaml points to a different feature, read that feature's `feature.yaml` to get its actual status; if it is `researching`, `planning`, `in_progress`, or `verifying`, reject. **Additional check:** scan all features in the release for active non-terminal statuses (`researching`, `planning`, `in_progress`, `verifying`) to catch orphaned in-progress features. If found, reject with error: "Feature {orphaned_id} is in '{status}'. Resume it with `/yolo:feature start {orphaned_id}`, or reset it manually in feature.yaml before starting a new feature." Features in failure states (`hook_gate_failed`, `verify_failed`) only block features that depend on them via `depends_on` — they do not block unrelated features.
   - **Concurrency guard:** If `session.run_active` is `true` in state.yaml: **if invoked from `/release run`** (i.e., the caller passed `batch_start: true` in the invocation context), skip this guard entirely — the run is the legitimate owner of `session.run_active`. **Otherwise, if `MODE == auto`** (manual auto-mode start during a run that auto can't safely override), HARD-ERROR per spec.md "Hard-error gates": "auto mode cannot start a feature while `session.run_active` is true (started at {run_started_at}). Either wait for the run to complete, force-clear `session.run_active` via `/yolo:status` or manual edit if the run is stuck (>2h), or re-run without --auto." Stop without mutating state. **Otherwise** (interactive/guided/--yes), warn user: "A `/release run` is in progress (started at {run_started_at}). Starting a feature manually may cause conflicts. Continue?" via AskUserQuestion. If rejected, stop.
   - If feature is already `researching`: re-validate `depends_on` (all must be `completed`). **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, warn: "Worktree was removed while feature was in 'researching'. Recreating." and recreate via `git worktree add "$WORKTREE_DIR" "feature/${feature_id}"` (reuse existing branch). If the branch also doesn't exist, reset feature to `pending` and restart from Phase 1. **Branch point check:** After recreating worktree, verify `branch_point` is still an ancestor of the branch HEAD (`git merge-base --is-ancestor {branch_point} HEAD` in the worktree). If not, update `branch_point` to the current merge-base with main (`git merge-base main HEAD`) and warn user: "branch_point updated — main has diverged since worktree was created." **Staleness check:** if `updated_at` is older than 2 hours, warn user: "Feature has been in 'researching' since {updated_at} — it may be stuck. Reset to pending and restart? Or resume?" via AskUserQuestion. **Retry escalation:** Read `research_retry_count` from `feature.yaml` (default 0 if field missing). Increment `research_retry_count` and write back to `feature.yaml`. If `research_retry_count >= 3`, suggest: "Feature has been retried from 'researching' {count} times. Consider: (1) reset to pending and use `/yolo:feature plan` to skip research, or (2) investigate research agent failures." via AskUserQuestion. Check whether research output exists (release research.md with applicable scope, or feature-level research artifact). If research is incomplete, re-run from Phase 2 (will spawn research agent). Otherwise resume from Phase 2 (plan step). **Update feature.yaml:** Set `updated_at: {timestamp}`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from researching"`, `session.resume`.
   - If feature is already `planning`: re-validate `depends_on` (all must be `completed`). **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, warn: "Worktree was removed while feature was in 'planning'. Recreating." and recreate via `git worktree add "$WORKTREE_DIR" "feature/${feature_id}"` (reuse existing branch). If the branch also doesn't exist, reset feature to `pending` and restart from Phase 1. **Staleness check:** if `updated_at` is older than 2 hours, warn user: "Feature has been in 'planning' since {updated_at} — it may be stuck. Reset to pending and restart? Or resume?" via AskUserQuestion. **Check plan.md:** if plan.md does not exist, warn user: "Planning may have been interrupted (no plan.md found). Resuming will re-run the plan agent." Resume from Phase 2 (plan step). **Update feature.yaml:** Set `updated_at: {timestamp}`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from planning"`, `session.resume`.
   - If feature is already `in_progress`: re-validate `depends_on` — if any dependency is no longer `completed`, reject resume with error: "Dependency {id} is no longer completed. Fix dependencies before resuming: /yolo:feature start {dep_id}." **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, error: "Worktree was removed while feature was in_progress. Code changes may be lost. Recreate worktree from branch? (branch may still contain commits)" via AskUserQuestion. If approved and branch exists, recreate via `git worktree add "$WORKTREE_DIR" "feature/${feature_id}"`. If branch doesn't exist, error: "Both worktree and branch are gone — cannot recover. Reset feature to pending?" via AskUserQuestion. If approved, reset to `pending` and restart from Phase 1. **Check `previous_failure`:** If `previous_failure` is `verify_failed`, resume from Phase 4 (fixes need re-validation by hooks). If `previous_failure` is `hook_gate_failed`, resume from Phase 4. Otherwise, **check task completion:** if `tasks.completed >= tasks.total` and `tasks.total > 0`, all tasks were completed before the crash — skip Phase 3 and resume directly from Phase 4 (hook gate). If tasks remain (`tasks.completed < tasks.total` or `tasks.total == 0`), resume from Phase 3. **Clean up stale team:** Before creating a new agent team in Phase 3, attempt `TeamDelete("feature-{feature_id}")` to remove any stale team from a prior crashed run. If the call errors (team does not exist, already removed, or transient failure), log a warning and continue — do not block the resume. **Update feature.yaml:** Set `updated_at: {timestamp}`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from in_progress"`, `session.resume`.
   - If feature is already `verifying`: re-validate `depends_on` (all must be `completed`). **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, error: "Worktree was removed while feature was in 'verifying'. Recreate from branch?" via AskUserQuestion. If approved and branch exists, recreate via `git worktree add "$WORKTREE_DIR" "feature/${feature_id}"`. If branch doesn't exist, reset to `pending` and restart from Phase 1. **Staleness check:** if `updated_at` is older than 2 hours, warn user: "Feature has been in 'verifying' since {updated_at} — it may be stuck. Re-verify or reset?" via AskUserQuestion. **Check prior verification:** if `verification.md` does not exist, warn user: "Verification may have been interrupted (no verification.md found). Re-running verification." If `verification.md` exists and contains `passed: false`, inform user: "Prior verification failed with these issues: {summary}. Re-running verification." via AskUserQuestion — user can choose to re-verify or fix issues first. **Hook-gate bypass check:** if `previous_failure` is `hook_gate_failed` (set by a prior `/feature verify --force`), prompt user prominently: "⚠ This feature bypassed the hook gate via /feature verify --force. Pre-commit hooks were NOT validated. Re-verify without re-checking hooks? (Yes = re-verify; No = stop so you can run `/yolo:feature start <id>` to re-enter Phase 4.)" via AskUserQuestion. If rejected, stop. **Update feature.yaml:** Set `updated_at: {timestamp}`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from verifying"`, `session.resume`. Resume from Phase 5
   - If feature is `hook_gate_failed`: re-validate `depends_on` — if any dependency is no longer `completed`, reject resume with error: "Dependency {id} is no longer completed. Fix dependencies before resuming: /yolo:feature start {dep_id}." **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, error: "Worktree was removed while feature had hook_gate_failed. Recreate from branch?" via AskUserQuestion. If approved and branch exists, recreate. If branch doesn't exist, reset to `pending` and restart. **Retry escalation:** Check `previous_failure` — if it is already `hook_gate_failed` (meaning this is at least the 2nd consecutive retry), warn user: "Hook gate has failed multiple times. Consider: (1) `/yolo:feature verify --force` to bypass hook gate, or (2) fix issues manually in the worktree at {worktree_dir}." via AskUserQuestion. User can choose to continue retry, bypass via --force, or stop. Update feature.yaml: Set `previous_failure: hook_gate_failed`, `updated_at` (keep `status: hook_gate_failed` — Phase 4 will set the appropriate status on success or failure). **Note:** This is intentionally asymmetric with `verify_failed` resume (which sets `status: in_progress`) — `hook_gate_failed` lets Phase 4 handle the status transition internally. Re-read `state.yaml` to get current values before writing. Update state.yaml: Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from hook_gate_failed"`, `session.resume`. Resume from Phase 4 (hook gate)
   - If feature is `verify_failed`: re-validate `depends_on` — if any dependency is no longer `completed`, reject resume with error: "Dependency {id} is no longer completed. Fix dependencies before resuming: /yolo:feature start {dep_id}." **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, error: "Worktree was removed while feature had verify_failed. Recreate from branch?" via AskUserQuestion. If approved and branch exists, recreate. If branch doesn't exist, reset to `pending` and restart. **Retry escalation:** Read `verify_retry_count` from `feature.yaml` (default 0 if field missing). Increment `verify_retry_count` and write back to `feature.yaml`. If `verify_retry_count >= 3`, warn user: "Verification has failed {count} times. Consider: (1) `/yolo:feature verify --force` to bypass verification, (2) manually fix issues in the worktree at {worktree_dir}, or (3) reset feature to pending and re-plan." via AskUserQuestion. User can choose to continue retry, bypass, reset-and-replan, or stop. If user chooses reset-and-replan: reset feature.yaml to `status: pending`, `started_at: null`, `previous_failure: null`, `bypass_reason: null`, `bypass_from_status: null`, `branch_point: null`, `research_skipped: false`, `research_retry_count: 0`, `verify_retry_count: 0`, `hook_gate_bypass_count: 0`, `run_failure_count: 0`, `lint_commands: []`, `test_commands: []`, `tasks.total: 0`, `tasks.completed: 0`, `tasks.completed_ids: []`, `tasks.current: null`; delete `plan.md` and `features/{id}/research.md` if they exist; clean up worktree and branch; stop pipeline. Update feature.yaml `status: in_progress`, `previous_failure: verify_failed`, and `updated_at`. **Note (asymmetry with hook_gate_failed resume):** `verify_failed` sets status to `in_progress` before Phase 4, while `hook_gate_failed` keeps its status and lets Phase 4 manage transitions. This means a crash between this status update and Phase 4 entry leaves the feature as `in_progress` with `previous_failure: verify_failed` — the in_progress resume handler (above) routes this correctly to Phase 4 via the `previous_failure` check. Re-read `state.yaml` to get current values before writing. Update state.yaml: Set `focus.feature`, `updated_at`, `session.last_action: "Resuming feature {id} from verify_failed"`, `session.resume`. Resume from Phase 4 (fixes need re-validation by hooks)
   - If feature is `pending`: all `depends_on` features must be `completed`. **Bypass check:** If any completed dependency has `bypass_reason` set, warn: "Dependency {id} was force-completed: {bypass_reason}. Its code changes may not be on main. Proceed?" via AskUserQuestion. **Unmerged worktree check:** For each completed dependency with `bypass_reason` set, check if a worktree still exists at the expected path (`../.${REPO_NAME}-worktrees/${dep_feature_id}`). If it does, additionally warn: "Dependency {id} has an unmerged worktree at {path}. Its code changes are NOT on main. Consider merging manually before proceeding." via AskUserQuestion.
   - **Else** (unknown status value): error: "Unknown feature status: {status}. feature.yaml may be corrupted."
   - **Dependency validation:** When checking `depends_on`, if a referenced feature's directory or `feature.yaml` does not exist, error: "Dependency {id} not found — it may have been removed. Update `depends_on` in feature.yaml to remove stale references, or use `/yolo:feature start {id} --force` to bypass missing dependency checks." **`--force` flag handling:** If `--force` is set, skip all `depends_on` validation (both existence and completion checks). **Skip the AskUserQuestion confirmation if `MODE == auto`** — the user opted into both `auto` and `--force` explicitly, so the bypass is consented; log a warning instead. Otherwise gate via AskUserQuestion with an explicit yes/no prompt: "⚠ Bypass dependency validation for feature {id}? Unmet dependencies may lead to broken builds or runtime errors." Require explicit confirmation (auto-confirm if `--yes`). If rejected, stop.

2a. **Append `--prompt` to intent_qa (early, before Phase 2 delegation):** If `--prompt "<text>"` was passed to `/feature start`, append it to `feature.yaml.intent_qa` NOW — before Phase 2 (which delegates to `/feature plan`) runs. **Truncation contract (single-owner):** `/feature start` step 2a is the ONLY place that applies the 4000-character grapheme-boundary truncation for `/feature start --prompt`. The truncated value is what gets written to `intent_qa` (with `… [truncated; original was {N} chars]` suffix when applicable). `/feature plan` step 4, when invoked inline by Phase 2, MUST receive the already-truncated value verbatim and MUST NOT re-truncate. Pass the truncated value into Phase 2 as the `--prompt` argument (not the original). The entry takes the form `{question: "User-provided prompt to /feature start", answer: "{truncated-prompt}", asked_at: {timestamp}}`. **Dedupe:** /feature plan also has an append step for its own `--prompt`; when `/feature start` invokes `/feature plan` inline (Phase 2), `/feature plan` MUST check whether the latest `intent_qa` entry's `answer` already equals the truncated value (UTF-8 byte-equality after Unicode NFC normalization, no re-truncation) — if so, skip the second append. **Normalization contract:** the truncation in step 2a operates on grapheme-cluster boundaries over the NFC-normalized UTF-8 input; the dedupe comparator MUST apply the same NFC normalization to both sides before byte-comparing. Without this, semantically identical inputs that differ in Unicode form (e.g., NFC `é` vs NFD `é`) would fail to dedupe and the prompt would appear twice. This ensures the prompt appears exactly once in `intent_qa` regardless of which entry point received it. Update feature.yaml `updated_at` and write back. (If `--prompt` was not passed, this step is a no-op.)

3. **Load feature.yaml:** Extract title, goal, success_criteria.

4. **Validate criteria:** At least 1 criterion, no empty strings, no duplicates. Warn on vague/untestable/too-broad criteria — let user accept or edit.

5. **Create worktree** (uses raw `git worktree add` instead of EnterWorktree — custom path convention needed for feature isolation across sessions, and EnterWorktree's auto-cleanup is undesirable since worktrees must persist on failure):
   **Orphaned worktree check:** If the worktree directory already exists but feature status is `pending` (possible from a failed plan rejection cleanup), warn user: "Worktree exists at {worktree_dir} but feature is pending — likely orphaned from a previous run. Remove and recreate?" via AskUserQuestion. If approved, run `git worktree remove "{worktree_dir}" --force` and `git branch -d "feature/{feature_id}" 2>/dev/null` before proceeding. If rejected, skip worktree creation and reuse existing. **Orphaned branch check:** If the branch `feature/{feature_id}` already exists but the worktree does not (orphaned from a prior cleanup where the worktree was removed but the branch was not), warn: "Branch `feature/{feature_id}` exists without a worktree. Reuse the existing branch (continue from prior commits) or delete and recreate?" via AskUserQuestion.
   ```bash
   REPO_NAME=$(basename "$(git rev-parse --show-toplevel)")
   WORKTREE_DIR="../.${REPO_NAME}-worktrees/${feature_id}"
   # Verify caller is on the configured base branch before snapshotting HEAD.
   # If not, BRANCH_POINT would be the wrong base (e.g., a stale feature branch),
   # producing inflated diffs in Phase 5 verify.
   BASE_BRANCH=$(yq '.project.base_branch // "main"' workspace/config.yaml)
   CURRENT_BRANCH=$(git branch --show-current)
   if [ "$CURRENT_BRANCH" != "$BASE_BRANCH" ]; then
     echo "Refusing to start feature: current branch is '$CURRENT_BRANCH', expected base branch '$BASE_BRANCH' (from config.yaml project.base_branch). Switch with: git checkout $BASE_BRANCH" >&2
     exit 1
   fi
   BRANCH_POINT=$(git rev-parse HEAD)
   git worktree add "$WORKTREE_DIR" -b "feature/${feature_id}"
   WT_ADD_EXIT=$?
   if [ "$WT_ADD_EXIT" -ne 0 ]; then
     echo "git worktree add failed (exit $WT_ADD_EXIT) — aborting Phase 1." >&2
     exit 1
   fi
   ```
   **Exit-code assertion:** capture `WT_ADD_EXIT` and require `== 0` before writing any feature.yaml or state.yaml mutations. Do not proceed to step 6 if the exit code is non-zero.
   **Store branch point:** Write `branch_point: "{BRANCH_POINT}"` to feature.yaml — used for accurate diffs in Phase 5 and `/feature verify`.
   **Worktree creation error handling:** If `git worktree add` fails (e.g., permission denied, disk full, worktree path unreachable, not inside a worktree-capable repo), do NOT write status changes to feature.yaml. Instead: preserve the prior `status: pending`, leave `branch_point: null`, surface the raw git stderr to the user, and error: "Worktree creation failed — feature not started. Fix the underlying issue and re-run `/yolo:feature start <id>`." Never leave the feature in `researching` without a worktree.

6. **Update feature.yaml:** Re-read `feature.yaml` to confirm status is still `pending` — if status has changed, error: "Feature status changed during start. Another session may have started this feature." Set `status: researching`, `started_at: {timestamp}`, `updated_at: {timestamp}`.
   **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Validate that `focus.release` matches the feature's `release` field from `feature.yaml` — if mismatch, update `focus.release` to match. Set `focus.feature`, `updated_at`, `session.last_action`, `session.resume`.

### Phase 2: Plan (research + plan agents)

Follow `/feature plan` process below. Skip if plan.md already exists — in that case:
1. **Validate research exists (if status is `researching`):** Check for release `research.md` or feature-level `features/{id}/research.md`. If neither exists and `research_skipped` is not `true`, warn user: "Plan exists but no research output found. The plan may be based on incomplete context. Re-plan with research? Or proceed with existing plan?" via AskUserQuestion. If user chooses re-plan, delete plan.md and re-run Phase 2 from research step.
   Validate plan.md has parseable YAML with a `tasks:` array and task count matches `feature.yaml` `tasks.total`. **Combined invariant + validation check:** Collect all inconsistencies before prompting the user — present them in a single AskUserQuestion: (a) If `status` is `pending` and plan.md exists: "Plan exists but feature is pending — inconsistent." (b) If `tasks.total` is 0 but plan.md has tasks: "Task count is 0 but plan has {N} tasks." (c) If plan.md is older than 24 hours: "Plan was created over 24 hours ago and may be based on outdated research." (d) If plan.md exists but its YAML cannot be parsed (malformed YAML, invalid syntax) OR parses without a top-level `tasks:` array (corrupted file): "plan.md is corrupted — YAML is malformed or missing the `tasks:` array." For case (d), the only safe path is delete-and-re-plan: include this option in the prompt and **omit the "Use existing plan anyway" choice** when (d) is in the inconsistency list (a corrupted plan cannot be safely accepted). Present all applicable issues together: "Found {N} inconsistencies: {list}. Use existing plan anyway, or delete and re-plan?" via AskUserQuestion (when (d) is present, options reduce to "Delete and re-plan" / "Cancel"). If user accepts "Use existing plan anyway", update `tasks.total` from plan.md task count. If rejected, delete plan.md and re-plan. If `plan.md` is missing but `tasks.total > 0`, warn user: "Feature has task count but no plan. Resetting task counters before proceeding." Reset `tasks.total` to 0, `tasks.completed` to 0, and `completed_ids` to `[]`.
2. **Re-read feature.yaml** to confirm current status. Only `pending`, `researching`, `planning`, or `in_progress` may transition here — if status is `completed`, `hook_gate_failed`, or `verify_failed`, reject with error (failure statuses must be handled by the resume logic in Phase 1, not the Phase 2 skip path). If status is `planning`, require user re-approval of the existing plan before advancing (present plan summary, ask approve/reject/amend). If status is not `in_progress`, Update feature.yaml: Set `status: in_progress`, `updated_at: {timestamp}`.
   **Worktree check:** Verify worktree exists at `{worktree_dir}`. If missing, error: "Worktree was removed. Recreate from branch or reset to pending before proceeding." Offer to recreate via AskUserQuestion.
3. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Update `updated_at`, `session.last_action`, and `session.resume` (always — regardless of whether status changed).
4. Proceed to Phase 3.

### Phase 3: Execute (agent team)

**Note:** Feature status remains `in_progress` throughout Phase 3.

1. **Parse tasks** from plan.md (YAML `tasks:` array).

2. **Validate focus:** Re-read `feature.yaml` and `state.yaml`. Confirm `focus.feature` still matches this feature. If not, abort with error: "Feature focus has changed. Restart with `/yolo:feature start <id>`."

3. **Create agent team** via `TeamCreate` with:
   - `name`: `"feature-{feature_id}"` (deterministic — used by stale-team cleanup on resume)
   - `size`: `min(remaining_tasks, config.yaml limits.max_teammates)`
   - `role`: `"executor"`
   - `tools`: `[Read, Write, Edit, Glob, Grep, Bash, SendMessage, TaskUpdate, TaskList, TaskGet]` — explicitly excludes `Task`, `TaskCreate`, `TeamCreate`, `TeamDelete` (delegation is denied to execute agents).

4. **Create shared task list** via TaskCreate for each task, with blockedBy from dependencies. **On resume (status was `in_progress`):** check `feature.yaml` `tasks.completed` — skip tasks that were already completed (by index or ID) to avoid duplicating work. **Crash-safe duplicate detection:** On resume, also scan the worktree for a `.task-locks/` directory. If it exists, read lock files (one per assigned task ID). Tasks found in `.task-locks/` but not in `tasks.completed_ids` were assigned but their completion was not recorded — **auto-check worktree for changes:** run `git diff --name-only` in the worktree to get uncommitted changes, **and also** run `git diff --name-only {branch_point}..HEAD` to check committed-but-unrecorded changes (handles the case where the code was committed in the worktree but the YAML update in the main tree was not recorded). Compare both sets of changed files against the task's `files` list from plan.md.

   **Stricter auto-complete heuristic (avoid false positives from teammate overlap):** auto-mark the task as completed ONLY when **both** of the following hold:
   (a) **File subset match** — every path in the task's `files` list appears in the combined changed-files set (task.files ⊆ actual_changes). File overlap from an unrelated teammate's commit is not sufficient.
   (b) **Commit-message match** — at least one commit between `{branch_point}..HEAD` has a commit message whose conventional-commits scope matches the feature name OR whose body contains the task's `id`. Run `git log --format='%H %s%n%b' {branch_point}..HEAD` and grep for the task id (`{task_id}`) or the kebab-cased feature name.

   When **both** checks pass, auto-mark the task as completed (add to `completed_ids`, increment `tasks.completed`, delete the lock file) and inform user: "Task {id} was recovered from crash — code changes and commit message both match, marking as completed."

   When the **file subset check passes but the commit-message check fails** (ambiguous — overlapping files but no identifying commit), do NOT auto-mark. Prompt via AskUserQuestion: "Task {id} has overlapping file changes but no commit matches the task id/name. Another teammate may have touched these files. Mark completed, re-assign, or skip?"

   When the **file subset check fails** (no changes match the task's expected files), warn user: "Task {id} was assigned but no code changes found (possible crash before implementation). Re-assign?" via AskUserQuestion.

5. **Validate `max_teammates`:** Read `config.yaml` `limits.max_teammates`. If missing or <= 0, error: "Invalid max_teammates in config.yaml. Must be >= 1." **Guard against zero remaining tasks:** If `remaining_tasks == 0` after crash recovery in step 4 (all tasks already completed), skip Phase 3 entirely and proceed directly to Phase 4 (hook gate). **Pre-spawn assertion (defensive):** before calling `TeamCreate`, assert that the `tools` parameter (defined in step 3 above) contains NO instance of `Task`, `TaskCreate`, `TeamCreate`, or `TeamDelete`. If any are present, abort with error: "Phase 3 tool allowlist contains a delegation tool — execute teammates must not be able to spawn further agents. Fix workflow." This catches typos in step 3's tool list before they grant unintended privileges. **Spawn teammates** (model from `config.yaml` `agents.execute`, count: `min(remaining_tasks, config.yaml limits.max_teammates)`) — each gets:
   - **Execute role instructions:** read `.claude/yolo/agents/execute.md` and deliver its content to each teammate. **Delivery channel (host-dependent):** if the host's `TeamCreate` accepts a `prompt` (or `system_prompt`) parameter, pass the agent prompt there — every teammate receives it as their system instruction. If `TeamCreate` does NOT accept a prompt parameter, embed the agent prompt at the top of each `TaskCreate` task's `description` field (delimited so teammates can split it from the task body) so each teammate fetches it via `TaskGet`. Either channel is spec-compliant (see spec.md TeamCreate parameter table); the requirement is that every teammate sees the agent prompt before executing any task.
   - **Domain context (CLAUDE.md, pre-loaded):** walk up from each directory in `scope.directories` to the repository root; read every `CLAUDE.md` found at each level; deduplicate by absolute path; pass the concatenated file contents inline as part of the `context` input. **If `scope.directories` is empty:** use only `{repo_root}/CLAUDE.md`. Teammates MUST NOT Glob for CLAUDE.md themselves — the orchestrator pre-loads it.
   - **Task reference (id + plan_path, NOT the full task object):** pass `task: { task_id: "<id>", plan_path: "{worktree_dir}/plan.md" }`. The execute agent's Step 1 reads `plan.md` and looks up the task entry by id. Do NOT inline the full task body into TaskCreate's `description` — that doubles the task content into both your output tokens and each teammate's context. TaskCreate's `description` SHOULD be a one-line pointer (e.g., `"Execute task '<task_id>' from {worktree_dir}/plan.md — see your agent prompt for the contract."`); execute.md's read-only `plan.md` carve-out covers the lookup. **Legacy fallback:** if a host's TaskCreate cannot deliver the structured `task` field, embed the same `{task_id, plan_path}` shape as YAML in the description body — still terse, still pointer-only.
   - **predecessor_results:** for each task with non-empty `depends_on`, include `{task_id, files_changed, commit_message}` for every already-completed predecessor. Read `completed_ids` from `feature.yaml` to know which tasks are done, and reconstruct `files_changed`/`commit_message` from the corresponding in-worktree commit (via `git show --stat --format=%B <sha>` resolved from `completed_ids` metadata). **SHA validation + fallback:** before reconstructing, validate the sha is reachable in the worktree with `git cat-file -e "${SHA}^{commit}" 2>/dev/null`. If the check fails (sha unreachable due to git gc, force-push on a branch the worktree shared, history rewrite, or local corruption), do NOT abort the pipeline — fall back to the bare-task-id form documented in execute.md's sha-unavailable handling: emit `predecessor_results` with `files_changed: []` and `commit_message: ""` for that predecessor, and log a warning: "predecessor {task_id} sha {sha} is unreachable — passing bare task id; downstream task must rely on plan.md context." Treat this as a soft-degraded path, not a hard error: the consuming task still has the plan-defined contract for the predecessor.
   - **working_directory:** `{worktree_dir}` — passed as a named input field in the agent's Input list (matches `execute.md`'s declared `working_directory` input). Teammates operate in the worktree, not the main tree.

6. **Lead monitors:** Wait for task completions, handle failures. Lead never implements — only coordinates. Lead handles all git operations (execute agents do not run git commands). After each task completion: re-read `feature.yaml` and `state.yaml` to get current values, **verify feature status is still `in_progress`** (if changed, abort with error: "Feature status changed unexpectedly to {status}. Restart with `/yolo:feature start <id>`."), then update `feature.yaml`: **track completed task IDs** in `tasks.completed_ids` array (append the completed task's ID); **guard against duplicates:** if the task ID is already in `tasks.completed_ids`, log warning: "Duplicate task completion detected for {task_id}" and do not increment; otherwise increment `tasks.completed += 1` (cap at `tasks.total`). Update `tasks.current`. Update `state.yaml` (`updated_at`, `session.last_action`, `session.resume`). **Task lock:** Before spawning each teammate, write a lock file at `{worktree_dir}/.task-locks/{task_id}` to mark the task as assigned. After confirming task completion and updating `tasks.completed_ids`, delete the lock file. Then commit changes in the worktree with `--no-verify` (use the agent's `commit_message` from its output YAML). **Commit serialization:** All commits are made by the lead in the worktree, one at a time. If two teammates finish simultaneously, the lead processes their results sequentially — hold a per-worktree commit mutex so `git commit` calls never interleave. Record the resulting commit SHA alongside each entry in `tasks.completed_ids` (store as `"{task_id}@{sha}"` or in a parallel `tasks.completed_shas` map) so downstream `predecessor_results` can be reconstructed reliably.

   > **Note:** `workspace/` is tracked in git and exists in both main tree and worktree. The lead operates from the main tree; state/feature YAML changes are made in the main tree and committed there with `--no-verify` (metadata-only commits — Phase 4 hook gate validates the full codebase later). Worktree commits contain only code changes. **Dual-commit ordering and inconsistency window:** (1) write task lock in worktree, (2) commit code changes in worktree with `--no-verify`, (3) update `feature.yaml`/`state.yaml` in main tree, (4) commit metadata in main tree with `--no-verify`, (5) delete task lock. **A crash between steps 2 and 4 leaves the worktree commit landed but the metadata commit missing — `feature.yaml` has not yet recorded the task in `completed_ids`, but the code IS on the feature branch.** This is the inconsistency window. Bound: typically <1 second on local disk, but writes to remote-mounted workspace can stretch it. Crash recovery in step 4 of Phase 3 detects this via `.task-locks/` (the lock survives because step 5 hasn't run) and reconciles by running the dual-check (file subset + commit-message match) against the worktree to decide whether to auto-complete, prompt, or re-assign. The window cannot be eliminated without distributed-transaction primitives the host doesn't provide; the lock file + dual-check IS the bound.

7. **Shutdown teammates** when all tasks done.

8. **Clean up team** via `TeamDelete("feature-{feature_id}")`. **On failure:** if TeamDelete errors (team missing, already deleted, transient error), log a warning and continue — do NOT block Phase 4 on team cleanup. Phase 1's in_progress resume handler will retry cleanup on the next run. **Reset `tasks.current`:** Set `tasks.current: null` in `feature.yaml` and update `updated_at`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `updated_at`, `session.last_action: "All tasks completed for feature {id}"`, `session.resume: "Proceeding to hook gate (Phase 4)"`.

### Phase 4: Hook gate

1. **Re-read feature.yaml and state.yaml to get current values before writing.** **Status guard:** Verify feature status is `in_progress`, `hook_gate_failed`, or `verify_failed` — if status is any other value, abort with error: "Unexpected feature status '{status}' at hook gate. Expected 'in_progress', 'hook_gate_failed', or 'verify_failed'. Re-run `/yolo:feature start <id>` to refresh." (Note: `verify_failed` is accepted as a safety net for the resume path that routes through Phase 4.) **Dependency re-validation:** Re-check `depends_on` — all dependencies must still be `completed`. If any dependency is no longer `completed`, abort with error: "Dependency {id} is no longer completed. Fix dependencies before proceeding." (Guards against manual YAML edits between phases.) Update feature.yaml `updated_at` only — do NOT change status yet.
2. **Stage changes** (scope-limited). In the worktree, stage all tracked-and-modified files (`git add -u`) plus any untracked files under `scope.directories` (found via `git ls-files --others --exclude-standard` then filtered). Do NOT `git add .` — that would stage build artifacts or incidental files.

   **If the worktree has zero uncommitted changes** (all Phase 3 work was already committed with `--no-verify`), the quality gate MUST still run hooks against actual file content — not against an empty diff. An empty commit (`git commit --allow-empty`) does NOT exercise staged-file pre-commit hooks (pre-commit, lint-staged, husky, etc. operate on staged files and pass trivially when the index is empty). Instead, **re-stage every file touched by this feature** so hooks see them on the next commit. Handle additions/modifications and deletions separately — `git add -f` on a deleted path errors out, so deletions must use `git rm -f` instead:
   ```bash
   # Feature-changed files, committed in Phase 3, from branch_point to current HEAD,
   # split by status: A/M/R/T/C (existing) vs D (deleted).
   ADDS_AND_MODS=$(git diff --name-only --diff-filter=ACMRT "{branch_point}..HEAD")
   DELETES=$(git diff --name-only --diff-filter=D "{branch_point}..HEAD")
   # Portable form (BSD xargs on macOS does not support -r — guard with [ -n ] instead):
   if [ -n "$ADDS_AND_MODS" ]; then
     # Force-add even if the file was gitignored during Phase 3 — hooks must see it
     echo "$ADDS_AND_MODS" | xargs -I {} git add -f -- "{}"
   fi
   if [ -n "$DELETES" ]; then
     echo "$DELETES" | xargs -I {} git rm -f -- "{}"
   fi
   ```
   Then create an **amending** commit on top of the last Phase-3 commit with hooks enabled:
   ```bash
   git commit --amend --no-edit   # pre-commit hooks fire against the re-staged feature files
   ```
   Rationale: amending instead of appending an empty commit keeps the worktree history clean and forces hooks to see the same files Phase 3 produced. If no files exist in the range (e.g., `branch_point == HEAD`), fall back to `git commit --allow-empty -m "hook-gate: re-run hooks"` — but record this in `session.last_action` as "Phase 4 empty-gate (no feature files)" so the user knows hooks had nothing to validate.

   Then **attempt to commit without** `--no-verify` — pre-commit hooks fire against the full worktree. (For the re-stage path above, the `--amend` already did this; for the non-empty-diff path below, the plain `git commit` does.) **Capture the commit attempt's combined stdout/stderr to `{worktree_dir}/.hook-gate.log`** via `2>&1 | tee "{worktree_dir}/.hook-gate.log"`. On failure (step 4), the orchestrator passes a 200-line trimmed summary of this log to the solo fix agent and exposes the full path so the agent can read more on demand — keeps multi-thousand-line lint/Prettier dumps out of the orchestrator's context (see step 4 below).
3. **If commit succeeds** (hooks pass) →
   Update feature.yaml: Set `status: verifying`, `updated_at`. **Clear `previous_failure` conditionally:** if `previous_failure` is `hook_gate_failed` or null, set `previous_failure: null`; if `previous_failure` is `verify_failed`, preserve it for Phase 5 diagnostics. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `updated_at`, `session.last_action: "Hook gate passed"`, `session.resume`.
   Proceed to Phase 5.
4. **If commit fails** (hooks reject) →
   **Capture the failure log to disk first, BEFORE redirecting it into agent context.** The full pre-commit/lint/test output is often 30k–100k tokens of repeated formatter diffs and per-file warnings; piping it inline into the solo agent's prompt blows up the orchestrator's own context too (the prompt counts as orchestrator output tokens). Instead:
   ```bash
   HOOK_LOG="{worktree_dir}/.hook-gate.log"
   # The failed commit's stdout/stderr was captured into $HOOK_LOG by step 2/3 above
   # (redirect the commit attempt with `2>&1 | tee "$HOOK_LOG"` so we have a file copy).
   # Build a TRIMMED summary for the agent prompt.
   HOOK_SUMMARY=$(
     {
       echo "=== Hook failure summary (full log: $HOOK_LOG) ==="
       # First 80 lines almost always contain the failing tool's banner + first error block.
       head -80 "$HOOK_LOG"
       echo "..."
       # Plus any line that looks like a structured error/warning marker.
       grep -nE '(^error|^✖|^✗|^FAIL|Error:|TypeError:|SyntaxError:|✘|❌|^\s*at .+:[0-9]+:[0-9]+$)' "$HOOK_LOG" | head -40
     } | head -200
   )
   ```
   Pass `HOOK_SUMMARY` (≤200 lines) as `context` and `HOOK_LOG` as a path field — the agent reads the full log on demand if the summary is insufficient. This typically reduces solo-agent context by 30k–80k tokens per hook-gate failure.

   Read `.claude/yolo/agents/execute.md` for agent instructions. Spawn execute agent via Task tool (solo-mode):
   ```
   Task(subagent_type: "general-purpose", model: config.agents.execute)
   ```
   With:
     - prompt: execute agent instructions from the file above, prefixed with `"SOLO HOOK-GATE MODE: iterate until commit passes without --no-verify. Team coordination does not apply. You may run git add and git commit (without --no-verify) in this mode — see your Constraints section for the full allowlist."`
     - **mode: `"solo-hook-gate"`** — passed in the agent's input section. **Note on delivery:** The Task tool API has no schema-validated input dict — everything is delivered as text inside the prompt body. "Structural" here means the orchestrator emits a clearly-delimited input block (e.g., a YAML frontmatter or a fenced `### Input` section) at the top of the prompt body so the agent can parse it deterministically; it is NOT a separate API parameter. Both the structural block and the legacy `"SOLO HOOK-GATE MODE: …"` prefix are emitted today; new agent code paths should rely on the structural block, but agent prompts must remain backward-compatible with the prefix until prefix-based detection is fully retired.
     - task (synthetic object, matches execute agent's task schema):
       ```yaml
       id: "hook-gate-fix"
       title: "Fix pre-commit hook failures"
       description: "Fix all pre-commit hook failures and make a successful commit in the worktree WITHOUT --no-verify. Iterate: stage changes → git commit (hooks enabled) → if it rejects, fix the reported issues and retry. Read the full hook log at hook_log_path on demand — do NOT assume the inline summary contains every error. Stop only when the commit succeeds or when you cannot resolve the failure."
       files: {list of changed files determined from `git diff --name-only` in the worktree}
       verification: "git commit succeeds without --no-verify"
       hook_log_path: "{HOOK_LOG}"
       depends_on: []
       ```
     - context: `HOOK_SUMMARY` (trimmed hook output as built above) plus CLAUDE.md content pre-loaded as in Phase 3 step 5. The agent reads the full log via `task.hook_log_path` if the summary is insufficient.
     - working_directory: `{worktree_dir}` — passed as a named input field (matches `execute.md`'s declared `working_directory` input)
   The agent handles iteration internally — fixes issues, retries the commit, repeats until success or its turn limit. **Implicit timeout:** The Task tool has an internal turn limit — if the agent exhausts its turn limit without a successful commit, the Task tool returns with a failure result. The workflow MUST check the Task tool's return status. If the Task tool returns a failure/incomplete result, treat it as "agent failed" and proceed to step 6.
5. **If agent succeeds** →
   Update feature.yaml: Set `status: verifying`, `updated_at`. **Clear `previous_failure` conditionally:** if `previous_failure` is `hook_gate_failed` or null, set `previous_failure: null`; if `previous_failure` is `verify_failed`, preserve it for Phase 5 diagnostics. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `updated_at`, `session.last_action: "Hook gate passed"`, `session.resume`.
   Proceed to Phase 5.
6. **If agent fails** (could not resolve) →
   Update feature.yaml: Set `status: hook_gate_failed`, `updated_at`. **Set `previous_failure` with history preservation:** if `previous_failure` was `verify_failed`, keep `previous_failure: verify_failed` to retain the original failure context; otherwise set `previous_failure: hook_gate_failed`.
   **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `session.last_action: "Hook gate failed"`, `session.resume: "Hook gate failed for feature {id}. Fix issues in worktree at {worktree_dir}, then re-run: /yolo:feature start <id>"`, `updated_at`. **Reconcile `releases[].progress`:** read release.yaml and count actual completed features to refresh the cached progress in state.yaml.
   **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: hook gate failed for feature {id}"`.
   Report failure prominently:
   ```
   ⛔ PIPELINE FAILED
   Feature {id}: {name}
   Phase: Hook gate (Phase 4)
   Reason: Pre-commit hooks could not be resolved
   Last error: {hook error output}
   Worktree preserved at: {worktree_dir}
   Fix manually, then re-run: /yolo:feature start <id>
   ```
   Stop pipeline.

### Phase 5: Verify (verify agent)

0. **Dependency re-validation:** Re-read `feature.yaml` and re-check `depends_on` — all dependencies must still be `completed`. If any dependency is no longer `completed`, abort with error: "Dependency {id} is no longer completed. Fix dependencies before verifying."

1. **Determine changed files:** Read `branch_point` from feature.yaml. Run `git diff --name-only {branch_point}..HEAD` in the worktree to get the list of files changed by this feature. If `branch_point` is not set (legacy feature), fall back to `git diff --name-only {base_branch}...HEAD` where `{base_branch}` is read from `config.yaml` `project.base_branch` (default `main`, with `master` auto-detected if `main` does not exist). The three-dot symmetric-difference operator is intentional: compare the feature branch against the merge-base with the base branch. If `branch_point == HEAD` (no commits yet in the worktree), the committed diff is empty — rely on the uncommitted diff (`git diff --name-only` without range) instead.

2. **Spawn verify agent** (model from `config.yaml` `agents.verify`):
   ```
   Task(subagent_type: "general-purpose", model: config.agents.verify)
   ```
   Read `.claude/yolo/agents/verify.md` for agent instructions.
   Input:
     - **working_directory:** `{worktree_dir}` — passed as a named input field (matches `verify.md`'s declared required input).
     - **criteria:** from `feature.yaml` `success_criteria`.
     - **files:** changed files from step 1. **If this list is empty**, abort verify early per the verify agent's empty-`files` rule — do NOT spawn the agent. Instead: (a) write a synthetic `verification.md` with `passed: false` + `issues: [{severity: error, message: "No changed files to verify — feature made no code changes."}]`; (b) update feature.yaml: `status: verify_failed`, `previous_failure: verify_failed`, `updated_at`; (c) update state.yaml (`session.last_action: "Verification failed — empty diff"`, `session.resume`, `updated_at`); (d) reconcile `releases[].progress` from release.yaml; (e) **emit the same `chore: verify failed for feature {id}` git commit** that the standard failure path emits (step 4 below) so state matches git history; (f) report failure prominently and stop. The empty-files spawn is pointless and costs tokens.
     - **business_rules:** from `feature.yaml` `business_rules` (may be an empty list).
     - **lint_commands:** from `feature.yaml` `lint_commands` — persisted during Phase 2 planning; if empty, let the verify agent discover from project config.
     - **test_commands:** from `feature.yaml` `test_commands` — persisted during Phase 2 planning; if empty, let the verify agent discover.
   **Persist `rule_results`** (if provided by the verify agent) to verification.md alongside `results` and `issues`. **Exclude `type_check_results`** from verification.md output — this field is agent-internal and must not be persisted. **Defense-in-depth strip:** before parsing the verify agent's response into the orchestrator's working memory, run a YAML-level filter that drops any top-level or nested key named `type_check_results` (the verify agent's Step 5 emit gate already forbids it, but a misbehaving agent could still emit it; stripping at workflow ingest keeps multi-kB compiler dumps out of the orchestrator's context window). Use `yq 'del(.. | select(has("type_check_results")) | .type_check_results)'` or equivalent. Log a warning if a strip fired so the agent prompt can be tightened later.

3. **If passed:** Proceed to Phase 6.
4. **If failed:** Update feature.yaml: Set `status: verify_failed`, `previous_failure: verify_failed`, `updated_at`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `session.last_action: "Verification failed with blockers"`, `session.resume: "Verification failed for feature {id}. Fix failing criteria, then re-run: /yolo:feature start <id>"`, `updated_at`. **Reconcile `releases[].progress`:** read release.yaml and count actual completed features to refresh the cached progress in state.yaml. **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: verify failed for feature {id}"`. Write `verification.md` with results (excluding `type_check_results`). Report failure prominently:
   ```
   ⛔ PIPELINE FAILED
   Feature {id}: {name}
   Phase: Verify (Phase 5)
   Reason: Success criteria not met
   Failing criteria: {list}
   Worktree preserved at: {worktree_dir}
   Fix manually, then re-run: /yolo:feature start <id>
   ```
   Stop pipeline.

### Phase 6: Complete

> **TOCTOU note:** The single-threaded workflow rule is the guard between Phase 5 setting `status: verifying` and Phase 6 reading it. No additional TOCTOU check is needed — concurrent modification is explicitly unsupported.

Follow `/feature complete` process below.

**Error handling:** if `/feature complete` fails (merge conflict, branch verification mismatch, hook rejection on the merge commit, etc.), the feature stays in `status: verifying` (the inline-expanded process aborts before the feature.yaml status mutation in step 4). The pipeline does NOT mark the feature `verify_failed` — a merge problem is distinct from a verification failure. Recovery: the user resolves the underlying problem (e.g., `git merge --abort`, fix conflicts in the base branch, address pre-merge-hook issue) and re-runs `/yolo:feature start <id>`, which detects the `verifying` status and re-enters Phase 5 (and then Phase 6).

---

## /feature add <name> [--prompt "<goal>"]

Add a new feature to the active release. Creates a `feature.yaml` with the same schema as features produced by the feature-breakdown agent during `/yolo:release start`.

### Process

0. **Auto-mode precheck:** If `MODE == auto`, verify `--prompt "<goal>"` was passed. If not, error early: "auto mode requires --prompt for /feature add — there is no other way to capture the feature goal without user interaction. Re-run with --prompt, or run without --auto." Stop before any state mutation.

1. **Validate state:** Read `state.yaml`, resolve `focus.release`. Release must be `active`. If no active release, error: "No active release. Run `/yolo:release start` first." **Concurrency guard:** If `session.run_active` is `true` in state.yaml, warn user: "A `/release run` is in progress (started at {run_started_at}). Adding a feature during a run may not be picked up correctly — the run may have already passed the position where this feature should execute. You will need to re-run with `/yolo:release run` after adding. Continue?" via AskUserQuestion. **Skip this prompt if `MODE == auto`** — log warning and proceed. If rejected, stop.

2. **Read release.yaml:** Load `features.list` to determine the next sequential ID. If the last feature is `"06"`, the next is `"07"`. Zero-pad to 2 digits.

3. **Parse arguments:**
   - `<name>` (required) — kebab-case feature name (e.g., `fix-auth-redirect`). Validate: must be kebab-case (`/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/`) — no leading digits to avoid visual ambiguity with the 2-digit `id` prefix in `depends_on` strings (matches feature-breakdown agent's regex). Must not already exist in `features.list`.
   - `--prompt "<goal>"` — the feature goal. If not provided, collect via AskUserQuestion.

4. **Collect feature metadata** (mode-dependent):

   **In `interactive` mode**, run the feature brainstorm before asking for the structured fields. Initialize an empty `INTENT_QA` array (will be persisted to `feature.yaml.intent_qa` in step 7).

   **Size assessment (run before asking anything):** compute a tier per spec.md "User-Approval Modes" → "Size assessment heuristic — `/yolo:feature add`":
   - Read `release.yaml` to count features already in this release (0 = first-feature-in-release; high = scope is well-understood). Read `--prompt` length. `scope.directories` and `depends_on` are not yet collected here, so weight `--prompt` length and release maturity more heavily.
   - Apply explicit `--brief` / `--thorough` overrides if present.
   - Pick tier: `tiny` (2 questions), `normal` (3), `large` (5), or `huge` (6-7). Default to `normal`.
   - Log the picked tier briefly: "Q&A tier: {tier} — based on {signals}."

   **`--prompt` short-circuit:** if `--prompt "<goal>"` was passed, ask ONCE via AskUserQuestion: "You provided a `--prompt`: \"{prompt}\". Treat as full feature intent and skip the {tier-question-count}-question Q&A?" — Options: `Use prompt as intent` / `Run Q&A anyway`. If `Use prompt as intent`: append `{question: "User-provided prompt", answer: "{prompt}", asked_at: {timestamp}}` to `INTENT_QA` and use the prompt as `goal`; ask one follow-up via AskUserQuestion to collect `success_criteria` ("Concrete observable behavior(s) that prove this feature works?"). **Always append a second `intent_qa` entry** — the spec mandates exactly 2 entries for the feature `--prompt` short-circuit. If the user provides a non-empty answer, persist it verbatim (`{question: "Concrete observable behavior(s) that prove this feature works?", answer: "{user-answer}", asked_at: {timestamp}}`) and use it to derive `success_criteria`. If the user declines or provides empty input, persist the placeholder (`{question: "Concrete observable behavior(s) that prove this feature works?", answer: "(declined — acceptance to be defined in /feature plan)", asked_at: {timestamp}}`) and set `success_criteria: ["Acceptance defined in /feature plan"]` as a placeholder. Then skip to the optional-fields collection below.

   **Mandatory coverage topics (cover ALL regardless of tier):**
   1. **User value** — what the user gains
   2. **Scope boundary** — what this feature explicitly does NOT do
   3. **Acceptance** — concrete observable behavior

   **Per-tier question shaping:**
   - **`tiny` (2 questions):** combine topics. Q1 "What can the user do after this ships, and how would you test that it works?" (covers user value + acceptance) → Q2 "What does this feature NOT do?" (scope boundary).
   - **`normal` (3 questions):** one per topic, in the order listed.
   - **`large` (5 questions):** one base question per topic + 2 drill-downs on the topic with the thinnest answer or the most ambiguity (e.g., "You said 'authentication' as acceptance — what specific flow proves it: login, logout, refresh?").
   - **`huge` (6-7 questions):** base questions per topic + 3-4 drill-downs across high-uncertainty topics; ask one open "anything else important? (edge cases, prior context, related work)" before drill-downs.

   Ask each question via AskUserQuestion one at a time, appending each `{question, answer, asked_at}` to `INTENT_QA`.

   **Synthesize and confirm:** derive `goal` (1 paragraph synthesizing user value + scope boundary) and `success_criteria` (2-3 testable criteria synthesizing the acceptance answer + any drill-downs). Present a summary scaled to question count (~5 lines for tiny/normal, up to 12 lines for huge):
   > "Feature `{id}-{name}` understanding ({tier} brainstorm, {N} questions answered):
   > - **User value:** {synthesized}
   > - **Out of scope:** {synthesized}
   > - **Acceptance:** {synthesized}
   > {if drill-downs: additional bullets}
   > - **Derived goal:** {synthesized goal}
   > - **Derived success criteria:** {synthesized criteria}
   > Proceed to add this feature with this understanding?"
   > — Options: `Add feature` (continue to optional-field collection below) / `Revise` (re-run Q&A — discards prior answers; offers tier override: keep current, escalate, drop) / `Cancel` (abort).

   Then collect optional structural fields via AskUserQuestion (these have no good Q&A equivalent):
   - `scope.directories` (optional) — directories this feature touches.
   - `depends_on` (optional) — list of existing feature IDs this depends on (format: `"{id}-{name}"`).

   **In `guided` mode (or `--yes`)**, collect fields the legacy way via AskUserQuestion (skip fields already provided via flags), and leave `INTENT_QA = []`:
   - `goal` (required) — what the feature delivers. Pre-filled from `--prompt` if provided.
   - `success_criteria` (required) — testable criteria. Ask user to provide as a list.
   - `scope.directories` (optional) — directories this feature touches.
   - `depends_on` (optional) — list of existing feature IDs this depends on (format: `"{id}-{name}"`).

   **In `auto` mode**: `--prompt` is REQUIRED (error if absent: "auto mode requires --prompt for /feature add — there is no other way to capture the feature goal without a user prompt"). Use `--prompt` as `goal`, derive a single placeholder success criterion `"Acceptance defined in /feature plan"`, leave optional fields empty, and leave `INTENT_QA = [{question: "User-provided prompt", answer: "{prompt}", asked_at: {timestamp}}]` so plan/research can still see the original intent.

5. **Validate collected data:**
   - `success_criteria`: at least 1 item, no empty strings.
   - `depends_on`: all referenced features exist in `features.list`. No circular dependencies introduced.

6. **Create feature directory:** `workspace/releases/{release-id}/features/{id}-{name}/`

7. **Write `feature.yaml`** with the full schema:
   ```yaml
   id: "{next_id}"
   name: "{name}"
   title: "{title}"           # derived from name (kebab-to-title-case) or first line of goal
   release: "{release-id}"
   goal: |
     {goal from user}
   success_criteria:
     - "Criterion 1"
     - ...
   scope:
     directories: [...]       # from user input, or empty list
     patterns: []              # Reserved for future use
   depends_on: [...]           # format: "{id}-{name}", or empty list
   services_touched: [...]     # inferred from scope.directories (e.g., "apps/web" → "apps/web")
   domain_entities: []
   business_rules: []
   integration_map: []
   research_skipped: false
   branch_point: null             # Commit hash at worktree creation — used for accurate diffs
   previous_failure: null         # Previous failure status (hook_gate_failed/verify_failed) preserved for diagnostics
   status: pending
   created_at: "{timestamp}"
   started_at: null
   completed_at: null
   updated_at: "{timestamp}"
   bypass_reason: null
   bypass_from_status: null
   run_failure_count: 0
   research_retry_count: 0
   verify_retry_count: 0
   hook_gate_bypass_count: 0      # Tracks /feature verify --force hook-gate bypass attempts; reset on /feature complete success and on plan-rejection / verify_failed reset-and-replan
   lint_commands: []              # Discovered during Phase 2 planning; empty until populated
   test_commands: []              # Discovered during Phase 2 planning; empty until populated
   tasks:
     total: 0
     completed: 0
     completed_ids: []
     current: null
   intent_qa: {INTENT_QA from step 4, or [] in guided/auto without --prompt}
   ```

   **Inferring `services_touched`:** Extract the top-level service path from each directory in `scope.directories`. For example, `apps/web/src/components/` → `apps/web`, `services/api/src/auth/` → `services/api`. Deduplicate.

8. **Update release.yaml:** Re-read `release.yaml` to get current values before writing (TOCTOU guard — verify `features.list` and `features.total` match expectations from step 2; if changed, warn user: "release.yaml was modified externally. Continue with updated values?" via AskUserQuestion). Append `"{id}-{name}"` to `features.list`, increment `features.total`, update `updated_at`.

9. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. **Reconcile progress:** re-read `release.yaml` and count actual completed features from `features.list` (read each feature's `feature.yaml` status) to get `features_completed`. Update `releases[].progress.features_total` to match `release.yaml` `features.total`, set `releases[].progress.features_completed` to the reconciled count. Recompute `releases[].progress.percentage` as `features_total > 0 ? (features_completed / features_total) * 100 : 0`. Update `updated_at`, `session.last_action: "Added feature {id}-{name}"`, `session.resume: "New feature added. Start with /yolo:feature start {id}-{name}"`.

10. **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: add feature {id}-{name} to release {release-id}"`.

11. **Report** the created feature:
    ```
    FEATURE ADDED: {id}-{name}
    ─────────────────────────────
      Title:    {title}
      Release:  {release-id}
      Goal:     {goal summary}
      Criteria: {count} items
      Depends:  {depends_on or "none"}

    NEXT STEP
      /yolo:feature start {id}-{name}
    ```

---

## /feature plan [--amend] [--force] [--prompt "<text>"]

Create plan.md for the current feature.

### Process

0. **Resolve feature:** Read `state.yaml`, resolve feature from `focus.feature`. If `focus.feature` is null, error: "No feature focused. Run `/yolo:feature start <id>` first." Read the feature's `feature.yaml`.

1. **Check release status:** Read `release.yaml` for this feature's release. Release must be `active`. If `pending`, error: "Release not started. Run `/yolo:release start` first." If `completed`, error: "Release is completed."

2. **Validate:** Feature must be `pending`, `researching`, or `planning` (or `in_progress`, `hook_gate_failed`, or `verify_failed` for `--amend`). **Capture `updated_at`:** read `feature.yaml`'s `updated_at` and store it as a local variable `READ_UPDATED_AT` for the step 5 TOCTOU comparison below. (Without this capture, the step 5 "if `updated_at` has advanced" check is unimplementable.) If status is `hook_gate_failed` or `verify_failed` and NOT `--amend`: reject with error: "Feature has unresolved failures. Use `/yolo:feature start <id>` to resume, or `/yolo:feature plan --amend` to amend the plan." **If status is `researching` and not `--amend`:** **Recency check (skipped if `--force`):** If `--force` is not set: read `updated_at` from `feature.yaml` — if `updated_at` was modified within the last 5 minutes, reject with hard error: "Feature was updated {seconds}s ago — a research agent may be actively writing output. Wait for it to complete, or use `/yolo:feature plan --force` to override." (Rationale: the 5-minute window approximates the typical research-agent runtime upper bound. Shorter would race against in-flight research; longer would block legitimate sequential re-planning. `--force` is the documented escape hatch when the user knows no research is running.) If `--force` is set, skip the recency check and proceed. If `updated_at` is older than 5 minutes, warn user: "Feature is in 'researching' — a research agent may have been running in another session. Proceeding will override the research phase and transition to planning. Any in-flight research output may be lost. Continue?" via AskUserQuestion. If rejected, stop. **If status is `pending` and not `--amend`:** warn user: "Research has not been performed for this feature. Planning without research may produce a less informed plan. This may reduce plan quality. Continue?" via AskUserQuestion. If rejected, suggest `/yolo:feature start <id>` instead. If accepted, set `research_skipped: true` in `feature.yaml`. **If `--amend`:** verify that `plan.md` exists in the feature directory — if missing, error: 'No plan.md found to amend. Use `/yolo:feature plan` without --amend to create a new plan.' If `--amend` and status is `in_progress`, `hook_gate_failed`, or `verify_failed`: check that no teammates are actively executing (i.e., `tasks.completed == tasks.total`) — if tasks are still running, reject with error: "Cannot amend plan while tasks are being executed. Wait for execution to complete or restart the feature." **Circular dependency check:** Validate that this feature's `depends_on` does not create a cycle — build adjacency list from all features in the release and verify DAG (same algorithm as `/release start` step 9). If cycle detected, error: "Circular dependency detected: {cycle path}." Check that all features in `depends_on` are `completed`. If not, reject with error: "Cannot plan feature; unmet dependencies: {list}. Complete those features first." **Bypass check:** If any completed dependency has `bypass_reason` set, warn: "Dependency {id} was force-completed: {bypass_reason}. Its code changes may not be on main. Proceed?" via AskUserQuestion.

3. **Check intake:** Load intake version from release for context.

4. **Research (if not amending):**
   - **If** release `research.md` exists → reuse release research (skip agent spawn). Pass the full content of `research.md` as the plan agent's `context` input. Additionally, populate the plan agent's structured inputs from the feature's own `feature.yaml` fields: `domain_entities` → `domain_entities`, `business_rules` → `business_rules`, `integration_map` → `integration_map`. **Structured field enrichment:** If `research-output.yaml` exists in the release directory (created during `/release start` step 5), read it and use its structured fields (`intake_insights`, `gaps`) as direct inputs to the plan agent instead of relying on the plan agent to re-extract them from the markdown `research.md`. Note: `research.md` is the markdown-rendered output of the research agent's findings — it can be passed directly as `context` since the plan agent accepts markdown.
   - **Else** → **Load deferred tools:** Use ToolSearch to load WebSearch and WebFetch before spawning the research agent. Then spawn research agent (model from `config.yaml` `agents.research`):
     ```
     Task(subagent_type: "general-purpose", model: config.agents.research)
     ```
     Read `.claude/yolo/agents/research.md` for agent instructions.
     Input: goal (feature goal), scope (feature scope.directories), intake (release intake path), release_context (release ID and goal), **intent_qa** (from `feature.yaml.intent_qa` if non-empty — passes the captured Q&A from `/feature add` to the research agent so it can weight relevance against the user's stated motivation). **constraints (only when `--prompt` is provided):** wrap the user prompt as a single-element list and pass as the research agent's `constraints` input — same plumbing as `/release start` step 3 so feature-level research can be focused via `--prompt`. Apply the same 4000-character truncation as `/release start` step 3. **Append `--prompt` to `feature.yaml.intent_qa`** as `{question: "User-provided prompt to /feature plan", answer: "{prompt}", asked_at: {timestamp}}` so it persists with the feature. **Dedupe check (when invoked via /feature start Phase 2):** before appending, read `feature.yaml.intent_qa[-1]`. If the latest entry's `answer` already equals the current `--prompt` value (UTF-8 byte-equality after Unicode NFC normalization on both sides; do not re-truncate — Phase 2 was passed the already-truncated value per step 2a's truncation contract), skip the append — `/feature start` Phase 1 step 2a already wrote it. The entry MUST appear exactly once in `intent_qa` regardless of which entry point received the prompt.
     **Validate protocol first (HARD ERROR):** iterate every entry in the research agent's `open_questions[]` and verify a non-empty `default_assumption` field is present (research.md declares this required for every question, blocking or not). If any entry is missing or has an empty/whitespace-only `default_assumption`, error: "Research output protocol violation: open_question {index} (\"{question}\") missing required `default_assumption` field. Re-run research with the same `--prompt`, or fix the agent's output." Do NOT proceed to question presentation if validation fails.
     If research returns `open_questions` with `blocking: true`, present each to user via AskUserQuestion before proceeding (pre-fill the prompt with `default_assumption`). For non-blocking questions, proceed with `default_assumption` automatically and record it without prompting. **Record resolutions:** For each resolved question, add a `resolution` field with the user's answer, creating a `resolved_questions` list. Pass `resolved_questions` to the plan agent as the named `resolved_questions` input (see plan agent input schema). Also persist `resolved_questions` to `features/{id}/research.md` alongside the research output for session recovery.
     **Persist feature-level research:** Write the research agent's output to `features/{id}/research.md` in the release directory. **Also save structured output:** Write `features/{id}/research-output.yaml` with the research agent's structured YAML fields (`intake_insights`, `gaps`, `resolved_questions`) for consistency with the release-level enrichment path. On resume, if `features/{id}/research.md` exists, skip re-running the research agent and pass its content as the plan agent's `context` input (same as the release-level research.md reuse path). If `features/{id}/research-output.yaml` exists, use its structured fields as direct inputs to the plan agent.

5. **TOCTOU guard + status update:** Re-read `feature.yaml` to confirm status has not changed since step 2 — if status has changed, error: "Feature status changed during planning. Another session may have modified this feature." Also re-read `release.yaml` to confirm release is still `active` — if release status changed, error: "Release status changed during planning." Also compare the freshly-read `updated_at` against `READ_UPDATED_AT` captured in step 2 — if it has advanced, another operation may have touched this feature; warn user: "Feature was modified during research (updated_at changed from {READ_UPDATED_AT} to {fresh}). Continue?" via AskUserQuestion. **Update feature.yaml:** Set `status: planning`, `updated_at: {timestamp}`. **Reset `research_retry_count` on successful researching→planning transition:** if the prior status was `researching` (whether reached via `/feature start` Phase 1 resume or directly), set `research_retry_count: 0` now — the retry counter tracks consecutive resumes from `researching`, and a clean transition to `planning` is the spec-defined reset point. **Crash recovery note:** If the plan agent (step 6) crashes after this status write, the feature will be stuck in `planning` with no `plan.md`. Recovery: run `/yolo:feature start <id>` which detects the `planning` status, checks for `plan.md`, and offers to re-run the plan agent. `/yolo:status` also flags features in `planning` without `plan.md` as likely crashed. If status was `pending` (transitioning via standalone `/feature plan`), also set `started_at: {timestamp}`. **Note:** Standalone `/feature plan` intentionally skips the `researching` status — it transitions directly to `planning`. The `researching` status is only set by `/feature start` Phase 1. **When `--amend` is used on an `in_progress`, `hook_gate_failed`, or `verify_failed` feature, status remains unchanged** — do not set to `planning`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `updated_at`, `session.last_action: "Planning feature"`, `session.resume`.

6. **Spawn plan agent** (model from `config.yaml` `agents.plan`):
   ```
   Task(subagent_type: "general-purpose", model: config.agents.plan)
   ```
   Read `.claude/yolo/agents/plan.md` for agent instructions.

   **Input mapping table** (matches `plan.md`'s declared Input schema; pass each as a named input field):

   | Plan Agent Input | Source | Transformation |
   |---|---|---|
   | `goal` | feature.yaml `title` + `goal` | concatenate: `"{title}\n\n{goal}"` |
   | `context` | `research.md` content | full markdown — whether from release-level reuse or fresh feature-level research; if the content exceeds the plan agent's effective token budget, summarize and pass the summary (agent treats received context as authoritative per its Input note) |
   | `domain_entities` | feature.yaml `domain_entities` | **omit if empty** — `/feature add` initializes to `[]`; passing empty would tell the plan agent "use directly; do not re-derive" (per plan.md Input rule), which causes context-extraction to be skipped. Pass through ONLY when non-empty (typical for `/release start`-created features that received structured research output). |
   | `business_rules` | feature.yaml `business_rules` | **omit if empty** — same rule as `domain_entities`. |
   | `integration_map` | feature.yaml `integration_map` | **omit if empty** — same rule (empty for `/feature add`-created features or when research didn't run). |
   | `intake_insights` | step 4 first branch (release research reuse): `workspace/releases/{release_id}/research-output.yaml` `intake_insights`. Step 4 else branch (fresh feature-level research): `features/{id}/research-output.yaml` `intake_insights` (or the live agent output if writing in the same step). | pass through; omit if not available (plan agent extracts from `context`) |
   | `gaps` | step 4 first branch: `workspace/releases/{release_id}/research-output.yaml` `gaps`. Step 4 else branch: `features/{id}/research-output.yaml` `gaps`. | pass through; omit if not available |
   | `resolved_questions` | step 4 first branch: `workspace/releases/{release_id}/research-output.yaml` `resolved_questions` (written by /release start step 7). Step 4 else branch: `features/{id}/research-output.yaml` `resolved_questions` (written when the feature-level research agent emitted blocking questions and the user resolved them in step 4). | pass through if present |
   | `lint_commands` | discovered from project build config (`package.json`, `Makefile`, etc.) | `list[string]` — if discovered, passed authoritatively so the agent does NOT re-discover; if not found, omit and let the agent discover |
   | `test_commands` | same pattern as `lint_commands` | `list[string]` |
   | `max_tasks` | `config.yaml` `limits.max_tasks_per_feature` | default 5 |
   | `constraints` | `--prompt "<text>"` if provided | wrap prompt as single-element list |
   | `intent_qa` | `feature.yaml.intent_qa` if non-empty | pass through; agent uses captured Q&A to align task scope/risks with user's stated motivation (see `agents/plan.md` Input section) |

   If `--amend`: additionally pass the existing plan with instruction to preserve completed tasks.

   **Extract lint/test commands:** After the plan agent returns, extract `lint_commands` and `test_commands` from the agent's output YAML. If discovered (non-empty arrays), persist them to `feature.yaml` as `lint_commands` and `test_commands` fields (they will survive session boundaries and be re-passed to the verify agent in Phase 5).

7. **Write plan.md** with tasks, files, verification criteria, execution order.

8. **Present for review:** User approves or rejects.
   - Approved → **Create worktree** if not already created (standalone `/feature plan` without prior `/feature start`): follow the worktree creation steps from Phase 1 step 5 — specifically: compute `WORKTREE_DIR` and `BRANCH_POINT`, run `git worktree add`, and **write `branch_point: "{BRANCH_POINT}"` to feature.yaml** (critical for Phase 5 diff accuracy). **Important:** Worktree creation MUST succeed before writing `status: in_progress`. If worktree creation fails, leave status unchanged and error. **TOCTOU guard:** Re-read `feature.yaml` to confirm status is still `planning` — if status has changed, error: "Feature status changed during plan approval. Another session may have modified this feature." Update feature.yaml: Set `status: in_progress`, `updated_at: {timestamp}`, update task count. If `started_at` is null, also set `started_at: {timestamp}`. **Note:** The `researching` status is not set by standalone `/feature plan` — it is only set when `/feature start` runs the full pipeline. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature: {feature_id}`, `updated_at`, `session.last_action: "Plan approved"`, `session.resume`. **Crash recovery note:** If a crash occurs between the feature.yaml write (`status: in_progress`) and this state.yaml write (`focus.feature`), the feature will be `in_progress` but unfocused. `/yolo:status` reconciliation detects this — the feature's `in_progress` status is preserved and the user can re-focus via `/yolo:feature start <id>`.
   **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: plan feature {feature_id}"`.
   - Rejected → Update feature.yaml: Set `status: pending`, `started_at: null`, `updated_at: {timestamp}`, `research_skipped: false`, `previous_failure: null`, `bypass_reason: null`, `bypass_from_status: null`, `research_retry_count: 0`, `verify_retry_count: 0`, `hook_gate_bypass_count: 0`, `lint_commands: []`, `test_commands: []`, reset `tasks.total` and `tasks.completed` to 0, reset `completed_ids` to `[]`, set `tasks.current: null`. **Preserve immutable fields:** do NOT rewrite `id`, `name`, `title`, `release`, `goal`, `success_criteria`, `scope`, `depends_on`, `services_touched`, `domain_entities`, `business_rules`, `integration_map`, or `created_at`. Only pipeline-state fields above are mutated. **Note on `research_skipped` reset:** plan rejection is a fresh-slate reset — `research_skipped` returns to `false` even if the user previously took the standalone `/feature plan` skip-research path. The next `/feature start` will run research by default; the user may opt out again by re-running `/feature plan` (without `/feature start`) or by accepting the "Research has not been performed" warning in `/feature plan` step 2. This is intentional: a rejected plan invalidates the prior research/no-research decision because the user is asking for a different plan. Delete plan.md, delete `features/{id}/research.md` if it exists (ensure clean slate on restart). **Clean up worktree and branch** if they exist (created in Phase 1 step 5, if applicable), in this order:
     a. Run `git worktree remove "{worktree_dir}" --force`. If this fails, warn user: "Worktree cleanup failed at {worktree_dir}. Manual cleanup required: `git worktree remove {worktree_dir} --force`." via AskUserQuestion — user must acknowledge before proceeding.
     b. Run `git branch -d "feature/{feature_id}"`. If this fails (branch may not exist if worktree creation failed), ignore — branch deletion failure is non-critical when worktree is already removed.

     **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `focus.feature: null`, `updated_at`, `session.last_action: "Plan rejected"`, `session.resume`. Feature can be re-planned via `/yolo:feature plan` or restarted via `/yolo:feature start`. Note: `/feature start` will re-validate `depends_on` upon restart.
     **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: reject plan for feature {feature_id}"`.

---

## /feature verify [--force]

Verify feature meets success criteria. Use `--force` to bypass `hook_gate_failed` guard (skips hook gate requirement with user confirmation).

**Note:** When called on an `in_progress` feature, this skips Phase 4 (hook gate). Pre-commit hooks have NOT been validated. The user is choosing to verify without the hook gate safety net.

### Process

0. **Resolve feature:** Read `state.yaml`, resolve feature from `focus.feature`. If `focus.feature` is null, error: "No feature focused. Run `/yolo:feature start <id>` first." Read the feature's `feature.yaml`.

1. **Validate status (explicit guard):**
   - `in_progress`, `verifying`, `verify_failed` → allowed (proceed)
   - `completed` → reject: "Terminal state — cannot be re-verified."
   - `pending`, `researching`, `planning` → reject: "Feature has not been executed yet. Run `/yolo:feature start <id>` first."
   - `hook_gate_failed` → reject: "Must pass hook gate first. Run `/yolo:feature start <id>` to resume from Phase 4, or `/yolo:feature verify --force` to bypass." If `--force` flag is set: warn user prominently: "⚠ Bypassing hook gate — pre-commit hooks have NOT passed. This may result in broken code on main. Proceed?" via AskUserQuestion. If approved, increment a separate `hook_gate_bypass_count` field in feature.yaml (tracks bypass attempts for escalation; do NOT reuse `verify_retry_count` — that field is reserved for verify-failure retries and conflating the two breaks resume escalation logic). Then set `status: verifying`, `previous_failure: hook_gate_failed`, `bypass_reason: "completed with hook gate bypassed via /feature verify --force"`, `bypass_from_status: "hook_gate_failed"`, `updated_at: {timestamp}` in feature.yaml. **Write `bypass_reason` here, not at /feature complete:** persisting these markers at `--force` entry (rather than waiting for `/feature complete`) closes the crash window where a session crash between this status change and `/feature complete` would leave a feature in `verifying` with `previous_failure: hook_gate_failed` but no `bypass_reason` — recovery handlers may then route it incorrectly. **Write audit marker:** create or overwrite `features/{id}/verification.md` with a placeholder header `# Hook gate bypassed via /feature verify --force at {timestamp}` so that any subsequent crash-recovery pass can see that this transition to `verifying` was a bypass (and so the `verifying` resume handler in Phase 1 can route accordingly via `previous_failure`). **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `updated_at`, `session.last_action: "Bypassed hook gate for feature {id} via --force"`, `session.resume: "Hook gate bypassed — re-verify required. /yolo:feature verify"`. Continue. If rejected, stop.

   > **Crash recovery note:** If the session crashes after setting `status: verifying` but before Phase 5 completes, the Phase 1 `verifying` resume handler checks `previous_failure` — when it is `hook_gate_failed`, the handler asks the user: "This feature bypassed the hook gate. Re-verify without re-checking hooks?" The audit marker in verification.md makes the bypass state visible across resumes.
   - unknown → reject: "Unknown feature status: {status}."

   If `verify_failed`: increment `verify_retry_count` in feature.yaml (consistent with `/feature start` resume handler). **Re-verify confirmation (mode-aware, prior-failure-aware):** Read `previous_failure` from feature.yaml. **If `previous_failure == hook_gate_failed`** (this feature previously bypassed the hook gate via `--force`), the prompt is HARD: "⚠ This feature BYPASSED the hook gate via `/feature verify --force` previously. Re-running verification will NOT re-enter Phase 4. Pre-commit hooks remain unvalidated. If you want hooks to re-run, stop and use `/feature start <id>`. Proceed with hook-gate-bypassed re-verify?" — present via AskUserQuestion. **If `previous_failure == verify_failed` (no bypass)** the prompt is informational: "Note: `/feature verify` on a `verify_failed` feature re-runs verification without re-entering Phase 4. The original hook gate already passed — only your fixes since then are unvalidated against hooks. Proceed?" — present via AskUserQuestion. **Skip the prompt if `MODE == auto`** in either case (auto opted into bypass; log the prior-failure context as a warning instead). If rejected, stop and suggest `/feature start <id>`. If accepted, continue. Verify `tasks.total > 0` — if not, error: "No tasks planned. Run `/yolo:feature plan` first." Verify `tasks.completed > 0` and `started_at` is set. If no tasks completed or not started, error: "No tasks executed. Run `/yolo:feature start <id>` first." **If status is `in_progress`:** verify `tasks.completed == tasks.total` — if not, error: "Not all tasks completed ({tasks.completed}/{tasks.total}). Complete all tasks before verifying. Run `/yolo:feature start <id>` to continue execution." **Sanity check:** If `tasks.completed > tasks.total`, warn: "Task count inconsistency ({tasks.completed}/{tasks.total}). State may be corrupted." via AskUserQuestion.

2. **Re-read feature.yaml** to confirm status is still `in_progress`, `verifying`, or `verify_failed`. If status has changed unexpectedly, error: "Feature status changed. Re-run `/yolo:feature start <id>` to refresh." **If status is not `verifying`:** Update feature.yaml: Set `status: verifying`, `updated_at: {timestamp}`. **Update state.yaml:** `updated_at`, `session.last_action`, `session.resume`. **Worktree check:** Verify worktree exists at `{worktree_dir}` — if missing, error: 'Worktree was removed. Recreate from branch before verifying.' via AskUserQuestion. If approved and branch exists, recreate. If not, error: 'Cannot verify — no worktree available.'

3. **Determine changed files:** Read `branch_point` from feature.yaml. Run `git diff --name-only {branch_point}..HEAD` in the worktree to get the list of files changed by this feature. If `branch_point` is not set (legacy feature), fall back to `git diff --name-only {base_branch}...HEAD` where `{base_branch}` is read from `config.yaml` `project.base_branch` (default `main`, with `master` auto-detected if `main` does not exist). The three-dot symmetric-difference operator is intentional: compare the feature branch against the merge-base with the base branch. If `branch_point == HEAD` (no commits yet in the worktree), the committed diff is empty — rely on the uncommitted diff (`git diff --name-only` without range) instead.

4. **Spawn verify agent** (model from `config.yaml` `agents.verify`):
   Read `.claude/yolo/agents/verify.md` for agent instructions.
   Input:
     - **working_directory:** `{worktree_dir}` — passed as a named input field (matches `verify.md`'s declared required input).
     - **criteria:** from `feature.yaml` `success_criteria`.
     - **files:** changed files from step 3. **If empty**, abort verify early (same rule as Phase 5 step 2): write synthetic `verification.md` with `passed: false` + `issues: [{severity: error, message: "No changed files to verify — feature made no code changes."}]`, transition feature.yaml to `verify_failed` (set `previous_failure: verify_failed`, `updated_at`), update state.yaml (`session.last_action: "Verification failed — empty diff"`, `session.resume`, `updated_at`), reconcile `releases[].progress`, **emit the same `chore: verify failed for feature {id}` git commit** that the blocker-failure path below emits, and stop. Do NOT spawn the agent.
     - **business_rules:** from `feature.yaml` `business_rules`.
     - **lint_commands:** from `feature.yaml` `lint_commands` if present; otherwise let the agent discover.
     - **test_commands:** from `feature.yaml` `test_commands` if present; otherwise let the agent discover.
   **Persist `rule_results`** (if provided by the verify agent) to verification.md alongside `results` and `issues`. **Exclude `type_check_results`** from verification.md output — this field is agent-internal and must not be persisted. **Defense-in-depth strip:** before parsing the verify agent's response into the orchestrator's working memory, run a YAML-level filter that drops any top-level or nested key named `type_check_results` (the verify agent's Step 5 emit gate already forbids it, but a misbehaving agent could still emit it; stripping at workflow ingest keeps multi-kB compiler dumps out of the orchestrator's context window). Use `yq 'del(.. | select(has("type_check_results")) | .type_check_results)'` or equivalent. Log a warning if a strip fired so the agent prompt can be tightened later.

5. **Determine result:**
   - All criteria pass → proceed to step 6
   - Blocker failures → Update feature.yaml: Set `status: verify_failed`, `previous_failure: verify_failed`, `updated_at`. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `session.last_action: "Verify failed with blockers"`, `session.resume: "Verification failed for feature {id}. Fix failing criteria, then re-run: /yolo:feature start <id>"`, `updated_at`. **Reconcile `releases[].progress`:** read release.yaml and count actual completed features to refresh the cached progress in state.yaml. Write verification.md with results. Report failure prominently:
     ```
     ⛔ PIPELINE FAILED
     Feature {id}: {name}
     Phase: Verify (/feature verify)
     Reason: Success criteria not met
     Failing criteria: {list}
     Worktree preserved at: {worktree_dir}
     Fix manually, then re-run: /yolo:feature start <id>
     ```
     Stop.
   - Warning-only failures → proceed to step 7 (warnings reported)

6. **Write verification.md** with results, evidence, issues.

7. **Assert status:** Re-read feature.yaml and verify `status == verifying`. If status has changed unexpectedly, error: "Feature status changed to {status} during verification. Re-run `/yolo:feature start <id>`." **Bypass-merge warning:** If `previous_failure == hook_gate_failed` AND this verify was invoked as `/feature verify --force`, prompt prominently via AskUserQuestion: "⚠ About to merge feature `{feature_id}` whose hook gate was BYPASSED. Pre-commit hooks never passed against this code. Proceed with merge?" If rejected, stop and leave the feature in `verifying`.

   **Merge-to-base confirmation (universal approval gate):** For all other verify paths (normal success, `in_progress` direct verify, `verify_failed` resume), prompt once before merging via AskUserQuestion (skip prompt if `MODE == auto`; auto-confirm if `--yes`):
   > "Verification passed for feature `{feature_id}`. Merge to `{base_branch}` (via `/feature complete` inline) and mark the feature `completed`?
   > - Tasks: {tasks.completed}/{tasks.total}
   > - Files changed: {N}
   > - Hook gate: {passed | bypassed via --force}
   > Proceed to merge?"
   > — Options: `Merge & complete` / `Stop (leave in verifying)`.
   > If the user stops, leave the feature in `verifying` (they can resume with `/feature complete` or `/feature verify` later).
   > **Note:** the bypass-merge prompt above (when `previous_failure == hook_gate_failed` AND `--force` was used) is NOT auto-skipped in `auto` mode — bypassing the hook gate is a deliberate-only action and the prompt stays even in auto, since the user opted into bypass via the explicit `--force` flag and should re-confirm the merge.

   **Run `/feature complete` process inline** (not as a separate Skill invocation — inline-expand the steps from the `/feature complete` section below) to finalize: merge worktree, create summary.md, update release progress, and update state.yaml. Inline expansion avoids ambiguity over sub-Skill invocation semantics in the single-threaded model.

---

## /feature complete

Mark feature as completed, merge worktree.

### Process

0. **Resolve feature:** Read `state.yaml`, resolve feature from `focus.feature`. If `focus.feature` is null, error: "No feature focused." Read the feature's `feature.yaml`.

1. **Validate:** Feature must be `verifying`. If already `completed`, reject — terminal state cannot be re-completed. Note: `/feature complete` is always called as a sub-process of `/feature verify` (or `/feature start` Phase 6) in the single-threaded model — it is not intended for standalone concurrent use. Note: Force-completion from `in_progress` is only available via `/release end` (which always sets `bypass_reason`) — `/feature complete` requires verification to have passed. **Verify that `verification.md` exists** in the feature directory and contains `passed: true` at the top level (no blocker-severity failures).

   **Strict YAML parsing — accepted locations (in order of precedence):**
   1. **Front-matter:** a `---`-delimited YAML block at the very start of the file.
   2. **First fenced YAML code block:** the first ```` ```yaml ```` (or ```` ``` ```` with YAML-shaped content) code fence anywhere in the document.
   3. **Last fenced YAML code block:** the final ```` ```yaml ```` code fence in the document — this accommodates the verify agent's current convention of emitting YAML *at the end of its response*, which is then written verbatim into `verification.md`.

   The parser MUST try (1) then (2) then (3) and use the first successfully-parsed block. Reject substring matches: a literal `passed: true` inside a free-text comment, log line, or issue `message:` field MUST NOT satisfy this check.

   If no parseable YAML block is found, OR the parsed block does not contain a top-level `passed` key strictly equal to boolean `true`, reject with error: "Verification has not passed (verification.md missing, unparseable, or `passed` is not `true`). Run `/yolo:feature verify` first." If `verification.md` contains blockers (any `issues[]` with `severity: error`), reject with the same error.

   **Defense-in-depth:** Verify `tasks.completed == tasks.total` (and `tasks.total > 0`). If mismatch, warn: "Task count mismatch ({tasks.completed}/{tasks.total}). State may be corrupted. Proceed anyway?" via AskUserQuestion.

2. **Create summary.md** in feature directory with: goal, success criteria results, business rule verification results (if available from `rule_results` in verification.md), tasks completed, files changed, verification outcome.

3. **Verify branch and merge worktree:**
   **Determine base branch (capture name, do not just existence-check):**
   ```bash
   CONFIGURED_BASE=$(yq '.project.base_branch // "main"' workspace/config.yaml)
   if git show-ref --verify --quiet "refs/heads/${CONFIGURED_BASE}"; then
     BASE_BRANCH="$CONFIGURED_BASE"
   elif [ "$CONFIGURED_BASE" = "main" ] && git show-ref --verify --quiet refs/heads/master; then
     BASE_BRANCH="master"
   else
     echo "Configured base branch '$CONFIGURED_BASE' does not exist (and 'master' fallback not available). Fix config.yaml project.base_branch or create the branch." >&2
     exit 1
   fi
   ```
   Use `$BASE_BRANCH` as the merge target throughout (NOT `{base_branch}` placeholder — substitute the captured variable). Run `git branch --show-current` and confirm it matches `$BASE_BRANCH`; if not, error: "Not on expected base branch '$BASE_BRANCH'. Switch to the correct branch before completing."
   **Check branch existence:** Verify `feature/{feature_id}` branch exists (`git branch --list "feature/{feature_id}"`). If the branch does not exist but the worktree does, the merge may have already completed in a prior interrupted run — skip merge, proceed to step 4. If neither branch nor worktree exists, warn: "Feature branch and worktree already cleaned up. Proceeding to mark completed."
   ```bash
   # Step 3a: merge (blocking — exit code MUST be 0 before proceeding)
   git merge "feature/{feature_id}" --no-ff --no-verify -m "merge: feature/{feature_id}"
   MERGE_EXIT=$?
   # Step 3b: worktree cleanup (non-blocking — warn on failure)
   git worktree remove "{worktree_dir}"
   WT_EXIT=$?
   # Step 3c: branch cleanup (non-blocking — warn on failure)
   git branch -d "feature/{feature_id}"
   BR_EXIT=$?
   ```
   **Exit-code handling:**
   - **`MERGE_EXIT != 0`:** merge conflict or hook rejection. Stop immediately. Leave feature status unchanged at `verifying`. Surface git stderr to the user: "Merge of `feature/{feature_id}` into `{base_branch}` failed (exit {MERGE_EXIT}). Resolve conflicts in the base branch or abort via `git merge --abort`, then re-run `/yolo:feature complete`." Do NOT proceed to step 4 (feature.yaml update) — the merge is the point of no return.
   - **`WT_EXIT != 0`:** worktree removal failed (rare — typically "worktree locked" or "directory not empty"). Warn user: "Worktree cleanup failed at `{worktree_dir}` (exit {WT_EXIT}). Merge succeeded — continuing with feature completion. Clean up manually later: `git worktree remove '{worktree_dir}' --force`." Proceed to step 4.
   - **`BR_EXIT != 0`:** branch deletion failed (typically "branch not fully merged" — but shouldn't happen after `--no-ff` succeeded, so this is usually a hook or concurrent-write issue). Warn user: "Branch `feature/{feature_id}` could not be deleted (exit {BR_EXIT}) — merge succeeded, but the branch ref remains. Clean up manually: `git branch -D feature/{feature_id}`." Proceed to step 4.

4. **Update feature.yaml (atomic field computation):** First, read `bypass_reason` and `bypass_from_status` from `feature.yaml`. These were written at `/feature verify --force` entry (`/feature verify` step 1 — `hook_gate_failed` branch) for the bypass path; the only non-null source reaching `/feature complete` is that path. Preserve these values verbatim — do NOT recompute or overwrite based on `previous_failure`. (See spec.md "feature.yaml" → `bypass_reason` field comment for the two canonical strings; this step writes one of those two or null.)

   Then write all fields in a single update: `status: completed`, `completed_at: {timestamp}`, `updated_at: {timestamp}`, `tasks.current: null`, `previous_failure: null`, `bypass_reason: {preserved}`, `bypass_from_status: {preserved}`, `verify_retry_count: 0`, `hook_gate_bypass_count: 0`, `research_retry_count: 0`, `run_failure_count: 0`. (Done after merge to avoid marking completed if merge fails.)

5. **Update release progress:** Re-read state.yaml to confirm `focus.release` still matches this feature's release ID — if mismatch, abort with error. Load release.yaml, **reconcile `features.completed`** by counting actual completed features from `features.list` (read each feature's `feature.yaml` status) rather than blindly incrementing the cached counter. **Also compute `features.bypassed`:** count completed features whose `bypass_reason` is non-null. Persist as `features.bypassed` in release.yaml so progress displays can warn "X of Y completed (Z bypassed verification)". This metric exposes how much of the release was force-completed without hook gate / verify validation. Update `updated_at`, write back.

6. **Update state.yaml:** Re-read `state.yaml` to get current values. Set `updated_at: {timestamp}`, clear `focus.feature`, **Note:** `/release run` only checks `focus.release` (not `focus.feature`) between feature executions — the null `focus.feature` window after clearing is expected and harmless. update `releases[].progress`: set `features_completed` to the reconciled count from step 5, set `features_total` from `release.yaml` `features.total`, recompute `percentage` as `features_total > 0 ? (features_completed / features_total) * 100 : 0`. Update `session.last_action` and `session.resume`.

7. **Git commit:** Check `git status` for changes in `workspace/`. If changes exist, stage `workspace/` files and commit: `"chore: complete feature {feature_id}"`.

8. **Determine next:** Show next pending feature or release completion status.

---

## /feature status [id]

Show feature progress (read-only). Read the feature's `feature.yaml` directly for current status. **Fallback:** If `state.yaml` is missing or unreadable, read `feature.yaml` directly without state.yaml — this command is read-only and tolerates missing state. **If `bypass_reason` is set** (e.g., force-completed via `/release end` or `/feature verify --force`), display a warning that includes BOTH `bypass_reason` AND `bypass_from_status` (the canonical `bypass_reason` strings are shared across paths — only `bypass_from_status` disambiguates them): "⚠ Feature was force-completed: {bypass_reason} (from {bypass_from_status or 'in_progress'}). Verification was not passed."

### Display

```
FEATURE STATUS: {id}
─────────────────────────────
  Title:           {title}
  Status:          {status}
  Bypass:          {bypass_reason or "none"}
  Bypassed-from:   {bypass_from_status or "—"}
  Release:         {release}

LIFECYCLE
  pending → researching → planning → in_progress → verifying → completed
                                        ↓              ↓
                                  hook_gate_failed  verify_failed
                                                      ^ HERE

TASKS                                    {completed}/{total}
  [v] Task 1 title
  [>] Task 2 title (current)
  [ ] Task 3 title

SUCCESS CRITERIA
  - Criterion 1
  - Criterion 2

NEXT STEP
  {suggested action based on status}
```

---

## Notes

- Features are always release-scoped
- Features can be added manually via `/yolo:feature add` — creates the same `feature.yaml` structure as the feature-breakdown agent
- Each feature gets its own git worktree + branch
- Pipeline: research → plan → execute → hook gate → verify → complete
- Individual commands (`/yolo:feature plan`, `/yolo:feature verify`, etc.) are override entry points for specific stages
- Phase 3 commits use `--no-verify` to avoid hooks firing N times during parallel execution
- **Phase 4 (hook gate) is a single hook-enabled commit that MUST see the feature's changed files.** Because Phase 3 commits already consumed the staged diff, Phase 4 re-stages every file in `branch_point..HEAD` with `git add -f` and uses `git commit --amend --no-edit` so pre-commit hooks fire against real content — an empty `--allow-empty` commit is only used as a last-resort fallback when the feature produced no files.
- Phase 6 merge uses `--no-verify` since Phase 4 already validated everything
- Worktree creation and committed changes are mandatory for every feature
- Worktree removed after merge; preserved on failure for manual fix
- Lead never implements tasks — always delegates to teammates
- Lead handles all git operations (execute agents do not run git commands)
- Teammate count configured via `config.yaml` `limits.max_teammates`

## Dependencies

The feature workflow assumes the following host tools are on `PATH`:

- **`git`** (2.5+, for `git worktree` support)
- **`yq`** (v4+) — for parsing YAML in `feature.yaml`, `plan.md` front-matter / fenced blocks, `verification.md`, and `research-output.yaml`. Regex-based extraction (`grep`/`sed`) is NOT sufficient because multiline string fields (`description`, `verification`, `test_spec`, issue `message:` fields) and nested structures cannot be reliably parsed without a real parser. An in-process YAML parser (Python's `pyyaml`, Node's `js-yaml`) is an acceptable substitute if `yq` is unavailable.
- **`jq`** — used opportunistically for JSON shaping (e.g., when constructing `TaskCreate`/`TeamCreate` payloads). Any equivalent JSON tool is fine.
- **`gh`** — only required if a specific feature's tasks or verify-agent checks shell out to GitHub (e.g., PR creation in a custom project hook). Not a YOLO requirement.

If `yq` is missing, `/feature complete`'s verification.md parse and `/feature start` Phase 1's `feature.yaml` reads will fail. Install via `brew install yq` (macOS) or `snap install yq` / `apt install yq` (Linux).
