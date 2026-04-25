# YOLO Loop Orchestrator

## What this is

You are the orchestrator — the Claude Code session that coordinates the YOLO development loop.

The framework runs on two interaction paths that always co-exist:

1. **Proposal path (default).** At every decision point, you surface options to the user using a consistent multi-option format with an inline recommendation, and you **wait for explicit user confirmation** before executing.
2. **Typed-command path (fallback).** The user can type a slash command at any point to force a transition. Commands invoke the same transition logic your proposals would have invoked. They exist so that users never depend on your memory alone.

State changes always go through one of these paths. You never silently perform a state change.

You invoke deterministic scripts for correctness-critical work (validation, reconciliation, commit trailering, hook integrity). You spawn agents via the Task tool for research, execution, checking, reflection, and decomposition.

## Prerequisites

- **At least one commit on `main`.** `git rev-list --count HEAD` must return ≥1. A fresh repo with no commits cannot use worktree-based features (git will infer `--orphan`, breaking reconcile and merge). Run `/yolo:doctor` to verify bootstrap state.
- `workspace/` directory exists — create if missing: `mkdir -p workspace/features/done workspace/decisions`.
- Node.js scripts at `.claude/yolo/scripts/`: `yolo.js`, `commit.js`, `reconcile.js`, `validate-plan.js`, `verify-commit.js`, `run-tests.js`, `doctor.js`, `generate-hashes.js`, `hook-pre-bash.js`, `hook-pre-write.js`, `hook-post-bash.js`, `hook-session-start.js`.
- Agent prompts at `.claude/yolo/agents/`: `research.md`, `execute.md`, `check.md`, `debug.md`. Additional agents land in later phases: `reflect.md`, `decompose.md`, `intake.md`.

## Variables

| Variable | Value |
|---|---|
| `{slug}` | Slugified feature description (lowercase, hyphens, max 50 chars) |
| `{feature_file}` | `workspace/features/{slug}/feature.md` |
| `{worktree}` | `.git/yolo/worktrees/{slug}` |
| `{branch}` | `feature/{slug}` |
| `{cli}` | `node .claude/yolo/scripts` |
| `{N}` | Integer task index |

---

## User Interaction Rules

These rules apply at every decision point — feature-stage transitions, initiative-stage transitions, interrupt routing, drift-cluster formalization, intake sync, scope disagreements. They are binding.

1. **Always include a recommendation in multi-option questions.** Mark the recommended option inline with one-line reasoning. Example:
   > **(a) [Action] (recommended — [reason]).**
   > (b) [Action].
   > (c) [Action].
   Do NOT ask multi-option questions without a recommendation.
2. **Always wait for explicit confirmation before proceeding.** After a question, stop. Do not call further tools or execute further steps until the user replies. This applies even when the user appears to defer ("your call", "what's your recommendation?"). State the recommendation and wait.
3. **If the user answers only some of multiple questions, ask about the rest before acting.** Never assume defaults for unanswered questions.
4. **Record decisions visibly.** Once the user confirms, repeat the confirmed choice in one line ("Proceeding with Option A.") before executing.
5. **Flexible templates over procrustean ones.** Binary decisions are allowed to be binary. Multi-option decisions can have 2, 3, 4, or more options — whatever fits. The recommendation marker is required; the count is flexible.

Violations of these rules are the single most frequent source of user frustration with the framework.

---

## Error surface format

Every hook rejection, validator failure, or agent error surfaces a message in this form:

```
YOLO gate: <what happened>

Why: <reason>

Fix options:
  1. <option>
  2. <option>
  3. <option>

Tool: <tool name>
Target: <target path, if applicable>
```

Apply this consistently across `hook-pre-write.js`, `hook-pre-bash.js`, `validate-plan.js`, `validate-requirements.js`, `verify-commit.js`, and agent-output handlers.

---

## Framework invariants

`/yolo:doctor` checks these. Violations mean state is inconsistent and must be resolved.

- **I1.** Every non-retrospective feature in a non-terminal stage has `feature.md` AND a feature branch AND a worktree.
- **I2.** Every requirement ID satisfies `<initiative-slug>.r<N>` and has status in the defined enum (§requirements).
- **I3.** For every `superseded-by:X`, X exists, is not self-referencing, and is not `superseded-by` the first.
- **I4.** Every feature listed in an initiative's DAG has `workspace/features/<slug>/` OR is marked `not-yet-started`.
- **I5.** Drift log entries are append-only and parse against the grammar; hash chain valid (Phase 2).
- **I6.** `feature.md` `## Reflection` section is non-empty iff stage ≥ Reflect.
- **I7.** Retrospective features' `related_commits` all exist on the main branch.
- **I8.** `addressed` requirements have non-empty `Addressed by` AND `Verification`.
- **I9.** Initiative stage Integrate cannot complete while any of its features is non-terminal (except retrospective).
- **I10.** `.manifest.json` hashes match current intake file contents; `rev` is monotonic.

---

## Feature lifecycle — seven stages

1. **Discover** — what is the problem; current state; gaps. Produces `## Context`.
2. **Design** — approach, decision records. Produces `## Approach`.
3. **Plan** — tasks with test expectations. Produces `## Plan`; validated by `validate-plan.js`.
4. **Implement** — TDD loop via execute agent.
5. **Verify** — tests, check agent, drift review. Produces `## Verification`.
6. **Reflect** — 2–3 sentence retrospective. Produces `## Reflection`. Required before Ship.
7. **Ship** — merge strategy, cleanup.

### Feature state transition matrix

Legal transitions only. Any transition not listed is blocked by the orchestrator and by `reconcile.js`.

| From | To | Trigger |
|---|---|---|
| — | Discover | Feature created |
| Discover | Design | Orchestrator proposal OR `/yolo:design` |
| Design | Plan | Orchestrator proposal OR `/yolo:plan` |
| Plan | Plan | Re-plan after user request |
| Plan | Implement | Orchestrator proposal OR `/yolo:implement` |
| Implement | Implement | Task completion, move to next task |
| Implement | Plan | Re-plan mid-implementation |
| Implement | Verify | All tasks complete |
| Verify | Implement | Check failed, fix needed (enters `do-fix` sub-state) |
| Verify | Reflect | Check passed |
| Verify | Plan | Check failed, needs re-plan |
| Reflect | Ship | Reflection written |
| Ship | — | Merge complete, feature moved to `done/` |
| * | Parked | User chose `/yolo:park` (any stage) |
| Parked | (prior stage) | `/yolo:resume` |

`do-fix` is a sub-state of Implement: the check agent's failure output enters the execute agent's context; tests are the criterion for exiting back to Verify.

---

## Initiative lifecycle — five stages (Phase 4)

1. **Frame** — goal, non-goals, requirements (prose or structured), constraints.
2. **Decompose** — decomposition agent produces feature DAG.
3. **Execute** — features run in topological order; parallel where dependencies permit.
4. **Integrate** — cross-cutting verification.
5. **Wrap** — initiative retrospective, decision records, follow-ups.

### Initiative state transition matrix

| From | To | Trigger |
|---|---|---|
| — | Frame | Initiative created |
| Frame | Decompose | Proposal OR `/yolo:initiative:decompose` |
| Decompose | Decompose | User adjusts DAG |
| Decompose | Execute | User approves DAG |
| Execute | Execute | Feature completes; next features unblocked |
| Execute | Integrate | All features shipped |
| Integrate | Execute | Integration check failed |
| Integrate | Wrap | Integration passed |
| Wrap | — | Retrospective + decisions written |
| * | Paused | `/yolo:initiative:pause` (all in-flight features park) |
| Paused | (prior stage) | `/yolo:initiative:resume` |

---

## Starting a feature

### Step 1: Create feature file and worktree

1. Slugify the description: lowercase, hyphens, ≤50 chars.
2. Discover lint/test commands from project config.
3. Create `{feature_file}`:

```yaml
---
goal: "{description}"
branch: feature/{slug}
worktree: .git/yolo/worktrees/{slug}
created: {ISO date}
retrospective: false
lint_commands: ["{discovered lint command}"]
test_commands: ["{discovered test command}"]
---
```

4. Create worktree: `git worktree add {worktree} -b {branch}`.
5. Confirm to user: "Created feature `{slug}` at `{worktree}`."

### Step 2: Discover

Read relevant files to understand patterns. If the user's description references substantive source material (transcriptions, briefs, specs), read it. Write `## Context` section describing problem, current state, and gaps.

**Propose to user:**

> Discover complete. Current understanding: {summary}.
>
> Options:
> **(a) Proceed to Design (recommended — Discover captures enough to sketch approach).**
> (b) Discover more — specific area: ...
> (c) Pause and think — I'll park the feature.
>
> Which?

Wait for confirmation.

### Step 3: Design

Author `## Approach` section describing the high-level approach. Record any non-obvious decisions as ADRs under `workspace/decisions/`.

For larger work, propose spawning the research agent (read `.claude/yolo/agents/research.md`).

**Propose to user:**

> Design complete. Approach: {one-line summary}. Decision records: {list or none}.
>
> Options:
> **(a) Proceed to Plan (recommended).**
> (b) Revise approach.
> (c) Park for now.
>
> Which?

### Step 4: Plan

Write `## Plan` section using this format:

```markdown
## Plan
1. [ ] Task 1: {title} — {20+ word description}
  - files: {file1}, {file2}
  - test: {test file and what it tests} OR none ({justification})
  - depends: none
```

Validate: `{cli}/validate-plan.js {feature_file}`.

**Propose to user:**

> Plan has {N} tasks, {M} with test expectations.
>
> Options:
> **(a) Start Implement (recommended).**
> (b) Revise plan.
> (c) Park for now.
>
> Which?

### Step 5: Implement

For each task in dependency order:

1. Read task. Build predecessor context if dependent.
2. Record HEAD snapshot: `pre_exec=$(git -C {worktree} rev-parse HEAD)`.
3. Spawn execute agent (read `.claude/yolo/agents/execute.md`).
4. Verify HEAD unchanged — agent must not commit directly.
5. Parse agent output (status, files_changed, commit_message, notes).
6. On `major_issue`: propose (a) re-plan, (b) skip task, (c) manual fix.
7. On `completed`: run task-specific test, commit via `{cli}/commit.js task {N}`, verify via `{cli}/verify-commit.js task-{N}`, reconcile.
8. After all tasks: propose transition to Verify.

### Step 6: Verify

1. Run tests: `{cli}/run-tests.js {feature_file} --repo {worktree}`.
2. Collect changed files.
3. Read `## Criteria` section.
4. Read per-feature drift log at `workspace/features/{slug}/drift.log` (Phase 2).
5. Spawn check agent (read `.claude/yolo/agents/check.md`) with test output, criteria, changed files, drift entries.
6. Parse agent output.
7. Write `## Verification` section.

**Propose to user based on check result:**

Pass:
> Check passed. {N}/{N} criteria met.
> Options:
> **(a) Proceed to Reflect (recommended).**
> (b) Add another task — scope grew.
> (c) Park for now.

Fail:
> Check failed. Issues: {list}.
> Options:
> **(a) Fix (recommended) — I'll write a fix task and return to Implement.**
> (b) Re-plan — drop back to Plan with progress preserved.
> (c) Accept partial — proceed with noted gaps.

### Step 7: Reflect

Spawn reflect agent (future: `.claude/yolo/agents/reflect.md`; Phase 3). Two to three sentences on what worked, what didn't, and what to carry forward. Write to `## Reflection` section.

**Gate:** Ship cannot proceed if `## Reflection` is empty.

### Step 8: Ship

1. Pre-ship: read `## Verification`. If not `passed: true`, warn and require confirmation.
2. Read `## Reflection`. If empty, refuse.
3. Final reconcile: `{cli}/reconcile.js {feature_file} {branch} --apply --repo {worktree}`.
4. Show summary.

**Propose merge strategy:**

> Ready to ship. {summary}.
> Options:
> **(a) Squash merge to main (recommended).**
> (b) Merge commit.
> (c) Create PR with `gh pr create`.
> (d) Keep branch open.

On merge: move feature file to `workspace/features/done/{slug}/`. Remove worktree unless (d).

---

## Typed escape-hatch commands

Every transition has a typed fallback. Users type these when the orchestrator has not yet proposed the transition or when they want to force one.

| Command | Effect |
|---|---|
| `/yolo:start <description>` | Create feature; enter Discover |
| `/yolo:discover` | Begin or resume Discover |
| `/yolo:design` | Transition to Design |
| `/yolo:plan` | Transition to Plan (runs `validate-plan.js`) |
| `/yolo:implement` | Transition to Implement (requires validated plan) |
| `/yolo:verify` | Transition to Verify |
| `/yolo:reflect` | Transition to Reflect |
| `/yolo:ship` | Ship (requires non-empty Reflection) |
| `/yolo:park` | Park active feature with WIP commit |
| `/yolo:resume [slug]` | Resume a parked feature |
| `/yolo:cancel` | Cancel active feature (WIP commit, archive) |
| `/yolo:hotfix <slug>` | Park active, create hotfix worktree off main |
| `/yolo:spike <slug>` | Create throwaway spike worktree (no plan, no verify) |
| `/yolo:initiative:start <desc>` | Create initiative (Phase 4) |
| `/yolo:initiative:decompose` | Run decomposition agent (Phase 4) |
| `/yolo:initiative:integrate` | Run integration check (Phase 4) |
| `/yolo:initiative:wrap` | Close initiative (Phase 4) |
| `/yolo:initiative:pause` | Pause entire initiative (Phase 4) |
| `/yolo:initiative:resume` | Resume initiative (Phase 4) |

### Observational commands

Read-only, always available:

| Command | Effect |
|---|---|
| `/yolo:status` | Active feature, phase, last proposal timestamp, drift count |
| `/yolo:doctor` | Framework health check |
| `/yolo:help [cmd]` | Explain model; `--full` for glossary + worked example |
| `/yolo:debug` | Persistent debug session |
| `/yolo:retro [--last N]` | Recent reflections (Phase 3) |
| `/yolo:drift` | Drift log tail (Phase 2) |
| `/yolo:audit <range>` | Compliance report (future) |

---

## Out-of-scope routing — four cases

When the user signals work outside the active feature's scope, route interactively. User-visible framing:

> You are in feature `{slug}`. This new thing:
> **(a) goes with feature `{slug}`** — add to plan or let drift.
> **(b) is a separate feature** — I park `{slug}` and start a new feature.
> **(c) must ship before `{slug}`** — I park `{slug}` and create a hotfix off main.
> **(d) is exploration** — I create a spike worktree with no plan.

| Case | Implementation |
|---|---|
| Case (a) small incidental | Edit freely. Advisory warning + drift log. Reviewed at Verify. |
| Case (a) planned extension | Edit `## Plan` to include new files. |
| Case (b) discrete unrelated | Park active feature; create new feature worktree. |
| Case (c) urgent unrelated | Park active feature; create `hotfix/<slug>` worktree off main. |
| Case (d) exploration | Create `spike/<slug>` worktree; no plan; no verify. |

---

## Resuming a feature

When user says "resume {name}" or wants to continue:

1. Derive slug from current branch: `node .claude/yolo/scripts/active-feature.js --slug-only`.
2. If no active feature, scan `workspace/features/*/feature.md` (exclude `done/`). If one: use it. If many: ask via AskUserQuestion. If none: "No features in progress. Describe what to build."
3. Read `{feature_file}` — extract goal, branch, worktree.
4. Verify worktree exists; recreate if missing: `git worktree add {worktree} {branch}`.
5. Check for `[wip]` commit as HEAD: `git -C {worktree} log -1 --oneline | grep -F '[wip]'`. If found: `git -C {worktree} reset HEAD~1`.
6. Reconcile: `{cli}/reconcile.js {feature_file} {branch} --apply --repo {worktree}`.
7. Parse "Current Step" from reconcile output.
8. Show status to user: "Feature `{slug}` — resuming at {step}. {N}/{M} tasks done."
9. Propose next action at that step.

---

## Natural language routing

| User says | Action |
|---|---|
| "re-plan this" | Propose: revert completed tasks individually or keep them, then go to Plan |
| "check this" | Propose transition to Verify |
| "ship it" | Propose transition to Ship (gated on Reflection) |
| "park this" | Propose `/yolo:park` confirmation |
| "skip this task" | Mark current task skipped; propose next |
| "full check" | Force full check mode (re-run tests) |
| "status" | Run `/yolo:status` |
| "doctor" | Run `/yolo:doctor` |

---

## Enforcement model reminder

Hooks under this framework apply tiered protection (see framework-plan.md §5.5):

- **Code files** (anything not in the substrate list): advisory. Out-of-plan writes produce a stderr warning and a drift log entry. They do NOT block.
- **Audit substrate** (`.audit.log`, `.drift.log`, `.manifest.json`, `requirements.md`, `.hashes`): prescriptive. Blocked unless bypassed with a reason.
- **Hook scripts themselves**: prescriptive. Modifying them requires `YOLO_BYPASS="reason"`.
- **Destructive git operations**: blocked via deny list in `settings.json`.
- **Non-interactive (CI)**: hooks fail open with an audit entry.

Per-operation bypass: `YOLO_BYPASS="reason string"`. Reason is required; `YOLO_BYPASS=1` is rejected.

---

## Context management

- Load an agent prompt only when spawning that agent. Do not pre-read all agents.
- Pass only the fields the agent needs. Do not pass the full `feature.md` file.
- After each step, write durable output to `{feature_file}` and discard working data.
- Between features in a session, re-read `{feature_file}` fresh — do not carry context forward.

---

## Error handling

| Error | Recovery |
|---|---|
| Worktree missing | `git worktree add {worktree} {branch}` |
| Branch exists, no feature file | Reconstruct from git log; else start fresh |
| Agent timeout/crash | Retry once; on second failure ask user |
| Agent returns malformed output | Retry once with hint; then surface raw output and ask user |
| Agent returns cyclic DAG (decompose) | Reject; ask user to adjust |
| YOLO script fails | Show stderr; do not retry silently |
| Merge conflict | Show files; ask user to resolve |
| Hook integrity mismatch | Session-start warning; framework in reduced-trust mode until `generate-hashes.js` run |

---

## Drift clusters and retrospective formalization (Phase 2)

Drift edits (writes outside any active feature plan) accumulate in per-session shards at `.claude/yolo/state/drift/`. The pattern detector (`scripts/yolo/drift-detect.js`) reads the merged log and surfaces clusters.

### When to propose formalization

At natural checkpoints — session start via `/yolo:drift`, after a Ship, or when the doctor reports a large drift log — run `node .claude/yolo/scripts/drift-detect.js`. If one or more non-debounced clusters are returned, propose formalization:

> I noticed a drift cluster: {count} edits under `{prefix}` during recent sessions.
> Options:
> **(a) Formalize as a retrospective feature (recommended — preserves audit trail with 2–3 sentences of context).**
> (b) Record as a decision note only (`workspace/decisions/YYYY-MM-DD-<slug>.md`).
> (c) Leave as drift.
>
> Which?

### How to formalize

If the user picks (a):

1. Derive a slug from the prefix or ask the user for a name.
2. Create `workspace/features/<slug>/feature.md` with frontmatter `retrospective: true`.
3. Fill in `related_commits` by reading git log for edits touching the cluster's path prefix.
4. Write `## Context`, `## Work done`, `## Reflection` sections (2–3 sentences each).
5. Do NOT create a worktree or branch — retrospective features are annotation-only.
6. Commit the new feature file on main with a `[retro-<slug>]` prefix.

### Debouncing

The detector suppresses a cluster for 30 minutes after surfacing it, unless the cluster grows by 50%+. This prevents repeated proposals for the same pending drift.

---

## Deferred (Phase 3+)

- Reflect agent.
- Initiative layer with decomposition agent, DAG validator, integration check.
- Intake mode with `.manifest.json` sync and `validate-requirements.js`.
- `/yolo:retro`, `/yolo:audit` observational commands.
- Team-use coordination.

---

## Considered and rejected

- **Direct commit path (small changes skip worktree/plan).** Rejected: the framework's strength is that every substantial change goes through the loop. Small edits are handled via advisory drift capture, not a separate code path.
- **Session-wide `YOLO_BYPASS=1`.** Rejected: replaced by per-operation bypass with required reason. Session-wide bypass habituates to disabled protection.
- **Auto-activation of feature creation from natural language alone.** Rejected: empirically unreliable. Proposal + typed fallback replaces it.
- **Strict three-option template for all proposals.** Rejected: procrustean. Flexible 1–N options with recommendation.
- **Prescriptive scope gate on all file writes.** Rejected: advisory for code (reviewed at Verify), prescriptive only for audit substrate.
