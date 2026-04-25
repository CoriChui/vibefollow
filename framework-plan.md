# YOLO Framework Redesign — Plan (Revision 2)

**Date:** 2026-04-23
**Revision:** 2 (incorporates review findings)
**Status:** Draft, pending final approval before implementation begins
**Scope:** Redesign of the YOLO development framework at `.claude/yolo/`
**Source:** Conversation 2026-04-22 / 2026-04-23 + multi-role review (`framework-plan-review.md`)

---

## 1. Executive summary

The current YOLO framework is an autonomous, hook-enforced development loop driven by git state. Empirical use surfaced three structural weaknesses that this redesign addresses:

1. The framework cannot reliably engage itself from natural-language prompts. Implicit activation fails in practice, bypassing the workflow silently.
2. Work above the scale of a single feature (multi-feature initiatives, client briefs with many requirements) has no first-class support since the v3 redesign removed the release layer.
3. Work below the scale of a feature (small ongoing edits, quick fixes, config tweaks) drifts outside the framework entirely and is not captured.

The redesign addresses these via four integrated mechanisms:

- **Orchestrator-initiated interactive proposals** as the primary interaction model, with **user-typable escape-hatch commands** as a deterministic fallback for missed proposals.
- A lightweight **initiative layer** for multi-feature work with DAG-based decomposition.
- **Drift capture** with per-session shards and integrity protection for below-feature work.
- **Per-file-type protection tiers**: code files advisory, audit substrate prescriptive.

Revision 2 incorporates findings from a five-role review. The conceptual direction is preserved; implementation specifics that were left underspecified (path resolution, drift log concurrency, state transition matrices, acceptance criteria per phase, retrospective feature identity) are now explicit.

---

## 2. Background

### 2.1 Framework history

| Version | Period | Characteristic |
|---|---|---|
| v1 | Feb 5 – Mar 4, 2026 | Release → feature → task pipeline, 26-source intake, YAML state, REQ-XXX identifiers, action slash commands |
| v2 | Apr 10 – Apr 13, 2026 | Parallel simpler loop added alongside v1, shell-script CLI, TDD execute agent, Evidence-Iron-Law check agent |
| v3 | Apr 13 onward | Unified v1 and v2 into single loop, dropped release pipeline and YAML state, introduced PreToolUse/PostToolUse hooks |
| Post-v3 | Apr 16 | Six action commands deleted; only observational commands remain |
| Current | — | Autonomous model; state inferred from branch; hooks enforce plan scope |
| Proposed | This document | Adaptive interactive model with escape-hatch fallbacks, initiative layer restored, drift capture added, tiered protection |

### 2.2 Why the autonomous model fell short

V3's decision record argued that action commands became redundant because "there is nothing a user types `/yolo:start` for that Claude cannot infer from reading the branch and the plan." Empirical testing showed the orchestrator fails to detect feature-scale intent often enough. The v3 trigger mechanism is unreliable; the framework silently bypasses its own workflow.

### 2.3 Why implicit-only failed, and why fully-implicit-with-more-surfaces would fail worse

A related risk that the review surfaced: **replacing one implicit trigger (activation) with many implicit triggers (every state transition, every drift cluster, every intake sync) makes the reliability problem worse, not better.** Each new proposal point is another chance for the orchestrator to forget. The framework must therefore provide a deterministic fallback — commands the user can type when the orchestrator fails — so that no failure mode is silent and undetectable.

### 2.4 Comparison with superpowers

Superpowers uses implicit skill activation successfully because skills are stateless one-shot capabilities. Missing activation loses one turn of efficiency; no state accumulates. YOLO is a workflow framework: missing activation means operating without state machinery for the duration of the work. Skill-style activation does not transfer to workflows without a typed fallback.

---

## 3. Pain points

1. **Pain 1 — Ideas too big for a single feature.** Initial product ideas decompose into multiple features with dependencies. v1's release logic handled this well.
2. **Pain 2 — Ongoing work drifts outside the feature frame.** Quick fixes, small refactors, config tweaks happen outside any feature and are not documented.
3. **Pain 3 — Explicit per-step lifecycle commands are undesirable as the *primary* interaction.** Typing `/yolo:plan`, `/yolo:do`, `/yolo:check`, `/yolo:ship` at every step feels cumbersome. *However*, typed commands are valuable as a fallback when the orchestrator misses a proposal.

Revision 2 refinement: Pain 3 is about the **default interaction** (proposals preferred over typing for routine flow), not about the **availability** of commands (typed commands remain as the fallback).

---

## 4. Design principles

1. **Calibrated ceremony.** Small changes get light process. Big changes get full decomposition.
2. **Advisory for code, prescriptive for audit substrate.** Code edits are advisory (warn + log). Audit logs, manifests, and requirements tables are prescriptively protected.
3. **Orchestrator-initiated proposals as default, typed commands as fallback.** Every transition has both a proposal path and a typed path. Neither alone is sufficient.
4. **Tests as contract.** Acceptance criteria and tests live together.
5. **Interruptibility.** Any work can be paused mid-flight and resumed in a new session without loss.
6. **Traceability as byproduct.** Decisions, edits, and outcomes are recorded through the act of working.
7. **Git is the source of truth for executable state.** Branches and commits encode what has happened. Markdown files describe intent.
8. **Parallelism where safe.** Features with no conflict run in parallel worktrees with subagents.
9. **Drift capture.** Edits outside any active feature are logged, not lost. Integrity-protected.
10. **Reflection at every scale.** Every completed unit ends with a brief retrospective.
11. **Fail-open in non-interactive environments.** Hooks detect CI / missing TTY / disabled-by-env and fail-open with an audit entry, never blocking.

---

## 5. Framework design

### 5.1 Work units

| Unit | Scope | State location | Git identity |
|---|---|---|---|
| **Initiative** | Multi-feature goal | `workspace/initiatives/<slug>/initiative.md` | None; describes an abstract grouping |
| **Feature** (planned) | 1–5 files, 1–3 days | `workspace/features/<slug>/feature.md` | Branch `feature/<slug>` + worktree |
| **Feature** (retrospective) | Formalized drift | `workspace/features/<slug>/feature.md` with `retrospective: true` in frontmatter | No branch; links to pre-existing commit SHAs on main |
| **Task** | Step with test expectation | Line item in feature's `## Plan` | Commits with `YOLO-Feature` + `YOLO-Phase` trailers |
| **Decision** | ADR | `workspace/decisions/<YYYY-MM-DD>-<slug>.md` | Normal commit |
| **Drift note** | Edit outside any active feature | Per-session shard at `.claude/yolo/state/drift/<session-id>.log` | None; drift log is infrastructure, not content |

### 5.2 Feature lifecycle

Seven stages. Every transition has both a proposal path and a typed-command path.

1. **Discover** — problem, current state, gaps. Produces `## Context`.
2. **Design** — approach, decision records. Produces `## Approach`.
3. **Plan** — concrete tasks with test expectations. Produces `## Plan`. Validated by `validate-plan.js`.
4. **Implement** — TDD loop via execute agent per task.
5. **Verify** — tests run, check agent validates against criteria, drift reviewed. Produces `## Verification`.
6. **Ship** — merge strategy, cleanup, drift log reconciled. **Requires non-empty `## Reflection`.**
7. **Reflect** — 2–3 sentence retrospective. Produces `## Reflection`. Gate for Ship.

#### 5.2.1 Feature state transition matrix

Legal transitions only. Any transition not listed is blocked by the orchestrator and by reconcile.

| From | To | Trigger | Notes |
|---|---|---|---|
| — | Discover | Feature created | Entry point |
| Discover | Design | Orchestrator proposal or `/yolo:design` | — |
| Design | Plan | Orchestrator proposal or `/yolo:plan` | Writes `## Plan`, runs `validate-plan.js` |
| Plan | Plan | Re-plan after user request | Preserves history in `## Plan (superseded)` |
| Plan | Implement | Orchestrator proposal or `/yolo:implement` | Starts execute agent on task 1 |
| Implement | Implement | Task completion, move to next task | Each task commit with `YOLO-Phase: implement` trailer |
| Implement | Plan | Re-plan mid-implementation | All completed tasks preserved; plan extended |
| Implement | Verify | All tasks complete | Orchestrator proposal or `/yolo:verify` |
| Verify | Implement | Check failed, fix needed | Enters `do-fix` sub-state (see below) |
| Verify | Reflect | Check passed | — |
| Verify | Plan | Check failed, needs re-plan | — |
| Reflect | Ship | Reflection written | Gate enforced |
| Ship | — | Merge complete, feature moved to `done/` | Terminal |
| * | Parked | User chose `/yolo:park` | WIP commit; any stage can park |
| Parked | (prior stage) | `/yolo:resume` | Restores to exact stage |

`do-fix` is a sub-state of Implement, not a separate stage. The check agent's failure output enters the execute agent's context as the task; tests are the criterion for exiting back to Verify.

### 5.3 Initiative lifecycle

1. **Frame** — goal, non-goals, requirements (prose or structured), constraints.
2. **Decompose** — decomposition agent produces feature DAG; user approves or adjusts.
3. **Execute** — features run in topological order; parallel via subagents where dependencies permit.
4. **Integrate** — cross-cutting verification after features merge.
5. **Wrap** — initiative-level retrospective, decision records, follow-ups.

#### 5.3.1 Initiative state transition matrix

| From | To | Trigger | Notes |
|---|---|---|---|
| — | Frame | Initiative created | — |
| Frame | Decompose | Orchestrator proposal or `/yolo:decompose` | Runs decomposition agent + DAG validator |
| Decompose | Decompose | User adjusts DAG | Re-validates |
| Decompose | Execute | User approves DAG | Creates feature files; marks first features as ready |
| Execute | Execute | Feature completes; next ready features unblocked | — |
| Execute | Integrate | All features shipped | Cross-feature integration check |
| Integrate | Execute | Integration check failed | Adds fix-feature to DAG |
| Integrate | Wrap | Integration passed | — |
| Wrap | — | Retrospective + decision records written | Terminal |
| * | Paused | User chose `/yolo:pause-initiative` | All in-flight features park |
| Paused | (prior stage) | `/yolo:resume-initiative` | All parked features resumable individually |

Park semantics for initiatives: `/yolo:pause-initiative` is distinct from `/yolo:park` (which parks one feature). Pause-initiative parks all active features belonging to the initiative and marks the initiative `paused`.

### 5.4 Interaction model

**Default:** orchestrator proposes transitions at natural points in the conversation.
**Fallback:** user types a command when the orchestrator misses a proposal.

Both paths produce identical state changes. Commands are not a different code path; they invoke the same transition logic the proposal would invoke.

#### 5.4.1 Proposal format

Flexible, not procrustean. The rules:

- Minimum: one option plus recommendation marker.
- Typical: 2–5 options, one marked recommended with one-line reason.
- Binary decisions are allowed to be binary. Do not manufacture a third option for the sake of the template.
- Every proposal ends with an explicit prompt (e.g., "Which?" or "Proceed?") and waits for explicit confirmation. No silent action.

Template (flexible):

> [Current state in one line.]
> **(a) [Action] (recommended — [reason]).**
> (b) [Action].
> (c) [optional additional option, or omit if binary].
> Which?

#### 5.4.2 Typed escape-hatch commands

For every lifecycle transition, a typed command exists as a fallback:

| Command | Effect |
|---|---|
| `/yolo:start <description>` | Create feature (enters Discover) |
| `/yolo:discover` | Begin or resume Discover step |
| `/yolo:design` | Transition to Design |
| `/yolo:plan` | Transition to Plan, run validate-plan |
| `/yolo:implement` | Transition to Implement (requires validated plan) |
| `/yolo:verify` | Transition to Verify |
| `/yolo:reflect` | Transition to Reflect (required before Ship) |
| `/yolo:ship` | Ship (requires non-empty Reflection) |
| `/yolo:park` | Park active feature with WIP commit |
| `/yolo:resume [slug]` | Resume a parked feature |
| `/yolo:cancel` | Cancel active feature (WIP commit, feature file archived) |
| `/yolo:initiative:start <description>` | Create initiative (enters Frame) |
| `/yolo:initiative:decompose` | Run decomposition agent |
| `/yolo:initiative:integrate` | Run integration check |
| `/yolo:initiative:wrap` | Close initiative |
| `/yolo:initiative:pause` | Pause entire initiative |
| `/yolo:initiative:resume` | Resume paused initiative |

When typed, the command runs the exact transition logic the orchestrator would have proposed. Users never rely on orchestrator memory alone.

#### 5.4.3 Observational commands

Read-only, always available:

| Command | Effect |
|---|---|
| `/yolo:status` | Active feature, phase, **last proposal timestamp**, drift counts, any pending sync |
| `/yolo:help [cmd]` | Explain the model; `/yolo:help --full` opens the glossary + worked example |
| `/yolo:debug` | Persistent debug session with root-cause analysis |
| `/yolo:retro [--last N]` | Recent reflections |
| `/yolo:drift` | Drift log tail with pattern-detected clusters |
| `/yolo:doctor` | Framework health check — reports inconsistencies across all state stores |
| `/yolo:audit <date-range>` | Compliance-ready report: bypasses, drift, status transitions |

#### 5.4.4 Visible orchestrator state in `/yolo:status`

To make missed proposals detectable, `/yolo:status` shows:

```
yolo: feature/email-sending · phase: implement
last orchestrator proposal: 14m ago (proposed transition to verify, declined)
pending: none
drift entries since last check: 3
```

If a stage expects a transition proposal and none has come, the status command surfaces this.

### 5.5 Enforcement model

Per-file-type protection tier, not a single setting.

#### 5.5.1 Protection tiers

| File category | Tier | Enforcement |
|---|---|---|
| Code files in active feature's plan | Informational | Allow silently |
| Code files in active feature, outside plan | Advisory | Allow + stderr warning + drift log entry |
| Code files on main (no active feature) | Advisory | Allow + drift log entry |
| `.audit.log`, `.drift.log`, `.manifest.json` | Prescriptive | Block direct edits; only framework scripts can write |
| `requirements.md` | Prescriptive | Block direct edits that fail `validate-requirements.js` |
| `.claude/yolo/scripts/*` | Prescriptive | Block edits when running outside YOLO-bypass session; validate hook hashes at session start |
| Destructive operations (rm -rf workspace, force push main) | Prescriptive | Block via deny list |

Rationale: advisory enforcement was chosen for code because prescriptive gates invite bypass habituation. Audit substrate gets prescriptive enforcement because its integrity is the framework's single promise.

#### 5.5.2 Per-operation bypass (replaces session-wide `YOLO_BYPASS=1`)

Session-wide bypass removed. Replaced with per-operation bypass requiring a reason string:

- `YOLO_BYPASS_NEXT="reason"` — bypass the next tool call only.
- `YOLO_BYPASS_SESSION="reason"` — session-wide bypass (explicit reason required; logged to audit).
- Absent reason → bypass rejected.

Audit log records every bypass with its reason, tool name, target path, and timestamp.

#### 5.5.3 CI / non-interactive fail-open matrix

Hooks detect non-interactive environments and fail open with audit entries (never block):

```js
if (process.env.CI
    || process.env.YOLO_HOOKS_DISABLE === '1'
    || process.env.GITHUB_ACTIONS
    || process.env.GITLAB_CI
    || !process.stdin.isTTY) {
  auditLog(repo, 'hook-bypass-ci', tool, slug || '', target, 'non-interactive');
  process.exit(0);
}
```

Explicit `CLAUDE_PROJECT_DIR` is a strong signal of interactive session; its presence overrides the TTY check.

#### 5.5.4 Hook integrity manifest

File: `.claude/yolo/scripts/.hashes` — committed to git, contains SHA-256 of every hook script. `hook-session-start.js` verifies all hashes on session start. Mismatch = loud warning, audit entry, proceed with advisory mode only (downgrade enforcement tier by one level until verified). This prevents silent hook compromise.

### 5.6 Worktrees and path resolution

**Every feature uses a worktree.** The feature branch `feature/<slug>` is checked out at a dedicated worktree path.

#### 5.6.1 Worktree location

Inside the `.git` directory, not a sibling of the repo:

```
<repo>/.git/yolo/worktrees/<slug>/
```

This avoids:
- Windows MAX_PATH issues with long relative paths.
- Parent-directory pollution (`../.yolo-worktrees/`).
- Cross-mount issues on sandboxed filesystems and WSL.
- Collisions when the same repo is cloned to multiple paths on the same host.

`git worktree prune` still works; `git worktree list` still lists them.

#### 5.6.2 `resolveFeatureForPath` specification

The function hooks use to determine which feature an edit belongs to:

```
resolveFeatureForPath(targetPath, repoRoot) → { slug, worktreePath, featureFile } | null
```

Algorithm:

1. Resolve `targetPath` to an absolute path with `fs.realpathSync`.
2. Call `git worktree list --porcelain` in `repoRoot`. Parse to a map of `{worktreePath → branch}`.
3. For each worktree path, check if the resolved target path is a descendant (starts with `worktreePath + '/'`).
4. If a worktree matches, derive feature slug from branch name (strip `feature/` prefix). Return `{slug, worktreePath, featureFile: <worktreePath>/workspace/features/<slug>/feature.md}` if the feature file exists; else return null with a warning.
5. If the target path is inside the main repo (not in any worktree), return null (= unattributed; falls to drift log).
6. If the target path is outside the main repo and any known worktree, return null with a warning.

Required test cases (all must pass before Phase 1 begins):

| Case | Input | Expected |
|---|---|---|
| Main repo edit | `repoRoot/README.md` | null |
| Feature worktree edit | `.git/yolo/worktrees/X/services/api/foo.ts` | `{slug: X, …}` |
| Subdir edit | `.git/yolo/worktrees/X/nested/a/b.ts` | `{slug: X, …}` |
| Symlink into worktree | symlink `/tmp/link → .git/yolo/worktrees/X/foo.ts` | `{slug: X, …}` (after realpath) |
| Symlink out of worktree | symlink inside worktree pointing to `/tmp/a.ts` | null (target is outside any worktree) |
| Relative path resolved from main | `./README.md` with cwd=main | null |
| Relative path resolved from worktree | `./foo.ts` with cwd=worktree X | `{slug: X, …}` |
| Absolute path outside repo entirely | `/tmp/unrelated.ts` | null |
| Missing feature file on worktree branch | worktree on `feature/X` but no feature.md | null + warning |
| MCP tool path field in non-standard field | `{tool_input: {output_dir: "/path/..."}}` | correctly extracted and resolved |

Implementation location: new helper in `.claude/yolo/scripts/yolo.js`, exported. `hook-pre-write.js` uses this function instead of `getActiveFeature(repo)` alone.

### 5.7 Out-of-scope work routing

Four cases. User signals intent; orchestrator proposes routing; typed commands exist as fallback.

| Case | Signal | Handling | Typed fallback |
|---|---|---|---|
| Small incidental edit | Just edit | Advisory warning, drift-log entry. Reviewed at Verify. | — (just edit) |
| Discrete unrelated work | User describes new task | Orchestrator proposes park + new feature | `/yolo:park` + `/yolo:start` |
| Urgent unrelated fix | User signals urgency ("production bug", "blocker") | Orchestrator proposes park + hotfix worktree off main | `/yolo:park` + `/yolo:hotfix <slug>` |
| Exploration / spike | User describes exploration | Orchestrator proposes spike worktree (no plan, no verify) | `/yolo:spike <slug>` |

User-visible taxonomy concern (from review PM 2): the four-case distinction should be framed as **"what do you want to happen to the current feature"** rather than **"what kind of interrupt is this"**:

> You're in feature X. This new thing:
> (a) goes with feature X (add to plan or let drift)
> (b) is a separate feature — park X, start new feature
> (c) must ship before X — park X, hotfix
> (d) is exploration — spike, no formality

This is more natural user vocabulary and matches the routing without asking users to categorize their own interrupt.

### 5.8 Requirements — two modes

**Mode A: Prose bullets.** Default for self-directed product work. Initiative's requirements section is a bullet list. No IDs, no tracking table.

**Mode B: Structured intake.** For client-driven work with source material. Triggered by the presence of an `intake/` directory in the initiative.

#### 5.8.1 Requirements table format (Mode B)

```markdown
# Requirements — <initiative>

**Source manifest:** `intake/.manifest.json`

| ID | Requirement | Source ref | Source hash | Status | Addressed by | Verification | Notes |
|---|---|---|---|---|---|---|---|
| auth.r1 | AI must never invent features | `client-call.md` L142–L156 | `sha256:ab12…` | open | feature/ai-engine | `test/no-hallucination` | — |
| auth.r2 | Send from client domain | `brief.md` L88–L95 | `sha256:cd34…` | addressed | feature/email-sending | manual SPF check | — |
```

Columns:

- **ID:** namespaced as `<initiative-slug>.r<N>`. Stable, never reused. Namespacing prevents cross-initiative collision.
- **Source hash:** SHA-256 of the cited source range bytes at extraction time. Used to detect when the source changed and the reference may be stale.
- **Status:** one of the valid enum values (below). Validated.

#### 5.8.2 Status enum and transitions

Valid statuses: `open`, `addressed`, `deferred`, `out-of-scope`, `withdrawn`, `superseded-by:<ID>`, `source-removed`.

Legal transitions:

| From | To | Condition |
|---|---|---|
| (new) | open | Requirement first extracted |
| open | addressed | Feature ships, verification evidence present |
| open | deferred | User explicit, `notes` required |
| open | out-of-scope | User explicit, `notes` required |
| open | withdrawn | User explicit, `notes` required |
| open | superseded-by:X | User or intake sync; `X` must exist and not supersede self |
| any | source-removed | Intake file deleted; automatic |
| addressed | open | Regression detected in later verification |

Transitions not in this table are rejected by the validator.

#### 5.8.3 Validator: `validate-requirements.js`

Runs as a pre-write hook when `requirements.md` is edited, and on-demand via `/yolo:doctor`. Checks:

- ID uniqueness within initiative, namespace prefix matches initiative slug.
- Status is in the enum.
- `superseded-by:X` references an existing ID, not self, and X is not `superseded-by` the first.
- `withdrawn`, `deferred`, `out-of-scope` have non-empty `notes`.
- `addressed` has non-empty `Addressed by` and `Verification`.
- Source refs (file paths) exist in `intake/`.

Failure → reject the edit with specific message.

### 5.9 Intake management

File-based directory, no commands. Hooks detect changes; orchestrator proposes sync at natural moments or via `/yolo:intake:sync` typed fallback.

#### 5.9.1 Directory layout

```
workspace/initiatives/<slug>/
├── initiative.md
├── requirements.md
└── intake/
    ├── client-call.md
    ├── brief.pdf
    └── .manifest.json
```

#### 5.9.2 `.manifest.json` format

```json
{
  "rev": 14,
  "self_hash": "sha256:...",
  "entries": {
    "client-call.md": {
      "hash": "sha256:ab12...",
      "mtime": "2026-04-23T12:34:56Z",
      "size": 14728,
      "last_synced": "2026-04-23T14:02:10Z",
      "requirement_ids": ["auth.r1", "auth.r2", "auth.r3"],
      "status_code": 200,
      "etag": null
    }
  }
}
```

Manifest concurrency: `rev` is monotonic. Writers read-modify-CAS. On conflict, orchestrator proposes a 3-way merge rather than clobbering.

#### 5.9.3 Sync algorithm (with latency guards)

Runs inside `UserPromptSubmit` hook with hard 500ms wall-time guard. For each intake file:

1. Check `(mtime, size)` against manifest cache. If unchanged → skip (no hash recompute).
2. If changed → recompute hash.
3. Skip files over 10 MB by default (hash only a header + stat tuple).
4. Collect diff: added files, removed files, changed files.
5. If any diff and wall-time budget exceeded → inject partial result and defer rest.
6. Output: `{rev, added: [...], removed: [...], changed: [...]}`.

Debouncing: if only `.DS_Store` / editor-lock / temp files changed, suppress notice.

Orchestrator reaction: inject a drift notice into next prompt context. Natural reaction is to propose sync; typed fallback is `/yolo:intake:sync`.

#### 5.9.4 URL-based intake

If an intake file is fetched from URL, the entry records:

```json
{
  "source_url": "https://…",
  "status_code": 200,
  "etag": "...",
  "last_modified": "...",
  "final_url": "...",
  "sha256": "..."
}
```

Fetch via `curl -fSL --max-time 30 --retry 2 --retry-delay 2`. On auth failure (401/403), soft-block with a proposal to configure credentials. Never persist bearer tokens in the manifest. Secrets redacted from stored headers.

### 5.10 Drift capture

Integrity-protected, concurrency-safe, secret-redacted.

#### 5.10.1 Location

`.claude/yolo/state/drift/` — not `workspace/`. Drift log is framework infrastructure, not content. Rationale: worktrees have separate working trees; a `workspace/` drift log diverges across worktrees. Moving to a stable location under the main git dir eliminates that ambiguity.

#### 5.10.2 Per-session shards

To avoid concurrent-write corruption, each session writes its own shard:

```
.claude/yolo/state/drift/
├── session-<sid>-<start>.log    ← active, append-only
├── session-<sid2>-<start>.log   ← another concurrent session
└── merged.log                   ← produced by `yolo doctor compact` or on demand
```

Session ID derivation: `CLAUDE_SESSION_ID` env var if set, else `<ppid>-<session-start-timestamp>`.

Append discipline: `fs.openSync(path, 'a')` with `O_APPEND` — atomic for lines ≤ 4 KB on POSIX. Lines longer than 4 KB are truncated with a marker.

Merger: `scripts/yolo/drift-compact.js` produces `merged.log` on demand (called by `/yolo:drift`, `/yolo:doctor`, pattern detector).

#### 5.10.3 Line format

Grammar:

```
<iso-timestamp> TAB <session-id> TAB <feature-slug-or-dash> TAB <tool> TAB <rel-path> TAB <summary>
```

Each field is sanitized: tabs replaced with spaces, `summary` limited to `[A-Za-z0-9 _./-]` and 80 chars max. Paths stored relative to `repoRoot`.

`summary` at PreToolUse time is **not** an LLM-generated "inferred purpose" (which could leak secrets). Instead it is a deterministic classification: `edit`, `write`, `create`, `append`, `delete`. The orchestrator may enrich it later during reflection, writing to a separate annotated log.

#### 5.10.4 Hash chain integrity

Each line's final column includes a hash of the previous line + current content:

```
…TAB <summary> TAB <prev_line_sha256_prefix8>
```

`scripts/yolo/verify-log.js` walks the chain; tamper or corruption produces a chain break. `/yolo:doctor` runs this check.

#### 5.10.5 Secret redaction

Before append, run a regex pack against path and summary:
- AWS keys (`AKIA[0-9A-Z]{16}`, etc.)
- Stripe keys (`sk_live_`, `pk_live_`)
- GitHub tokens (`ghp_`, `gho_`, `ghs_`)
- Slack tokens (`xox[baprs]-`)
- JWT-like strings
- PEM blocks
- Bearer tokens

Match → redact to `[REDACTED:<kind>]`. Redaction applies to the summary, the path if it contains a token (rare), and any URL parameters in fetch-related entries.

#### 5.10.6 Rotation

Size threshold: 10 MB per shard. On exceeding, rotate to `session-*.log.N.gz` and start a new shard. First line of new shard records SHA-256 of closed shard for continuity.

#### 5.10.7 Pattern detection

Heuristic, parameterized:
- Window: last 100 drift entries of the merged log (not full history).
- Cluster criteria: ≥5 entries in the window sharing a common path prefix of depth ≥2, OR sharing a common keyword in the file name.
- Monorepo mitigation: prefix must be more specific than the workspace root (e.g., `apps/web/src/auth/` not `apps/web/src/`).
- Debounce: once a cluster is proposed, don't propose again for 30 minutes unless the cluster grows by 50%+.

Detector output is a list of candidate clusters. Orchestrator reads it and proposes formalization for the most significant one.

### 5.11 Retrospective features

Retrospective features formalize drift clusters. They are **annotation only** — they do not create a feature branch, because the work has already shipped via drift commits on main.

#### 5.11.1 Identity model

A retrospective feature is a markdown file with `retrospective: true` in frontmatter:

```yaml
---
slug: email-template-polish
retrospective: true
created: 2026-04-23
formalized_from: .claude/yolo/state/drift/merged.log
related_commits:
  - abc1234
  - def5678
  - 9012345
branch: main
worktree: null
---
```

The `related_commits` list references SHAs already on main. `reconcile.js` checks these exist and returns the feature as terminal (no stage transitions possible).

#### 5.11.2 Behavior

- No `## Plan`, `## Implement`, or `## Verify` sections (the work already happened).
- Required sections: `## Context` (what the drift cluster contained), `## Work done` (summary of the commits), `## Reflection` (what was learned).
- Status in any tracker: `retrospective-complete`.
- Appears in `/yolo:retro` and `/yolo:audit`.
- Cannot be "worked on" — no `/yolo:implement` transitions possible.

#### 5.11.3 reconcile.js handling

When reconcile encounters a feature file with `retrospective: true`:
- Skip branch-state derivation (there is no feature branch).
- Validate `related_commits` all exist via `git cat-file -e <sha>`.
- Return step `retrospective-complete`.

### 5.12 Framework state and invariants

The redesign has ten state stores. Each has a defined invariant. `/yolo:doctor` checks them all.

Invariants:

- **I1.** Every non-retrospective feature in a non-terminal stage has `feature.md` AND a feature branch AND a worktree.
- **I2.** Every requirement ID satisfies `<initiative-slug>.r<N>` and has status in the defined enum.
- **I3.** For every `superseded-by:X`, X exists, is not self-referencing, and is not `superseded-by` the first.
- **I4.** Every feature listed in an initiative's DAG has `workspace/features/<slug>/` OR is marked `not-yet-started`.
- **I5.** Drift log entries are append-only; all entries parse against the grammar; hash chain valid.
- **I6.** `feature.md` `## Reflection` section is non-empty iff stage ≥ Reflect.
- **I7.** Retrospective features' `related_commits` all exist on main.
- **I8.** `addressed` requirements have non-empty `Addressed by` AND `Verification`.
- **I9.** Initiative stage Integrate cannot complete while any of its features is in non-terminal state (except retrospective).
- **I10.** `.manifest.json` hashes match current intake file contents; `rev` is monotonic.

---

## 6. Key design decisions (summary)

- **Advisory enforcement for code, prescriptive for audit substrate.**
- **Worktrees for all features, path-based attribution, worktrees inside `.git/`.**
- **Proposal-as-default + typed-command-as-fallback** — both paths always available.
- **Flexible proposal template (1–N options), not strict three.**
- **Initiative layer returns, lightweight; markdown + DAG; no YAML, no REQ-XXX formalism.**
- **Drift capture with per-session shards, hash-chain integrity, secret redaction.**
- **Intake as a directory with file-based management, latency-guarded sync.**
- **Scope is a map, not a wall** — out-of-scope edits allowed with advisory warnings.
- **Reflect step required at Ship** — enforced gate.
- **Retrospective features are annotation-only**, not branches.
- **Per-operation bypass with required reason string** replaces session-wide bypass.
- **Hook integrity manifest** prevents silent compromise.
- **Fail-open in CI and non-interactive environments.**

---

## 7. What is kept from current YOLO

- Git-as-truth state model (branch + commit trailers).
- `reconcile.js`, `validate-plan.js`, `commit.js`, `verify-commit.js`.
- Execute agent (TDD cycle) and check agent (Evidence Iron Law).
- Deny list for destructive operations in `settings.json`.
- Audit log at `workspace/.audit.log` (with hardening — see §5.10.4).
- Observational commands `/yolo:status`, `/yolo:help`, `/yolo:debug`.

---

## 8. What is new or modified

### New components

- **Initiative work unit** with `initiative.md`, DAG, decomposition agent.
- **Intake mode** with `intake/`, `.manifest.json`, intake agent, sync script.
- **Drift infrastructure**: `.claude/yolo/state/drift/` with per-session shards, merger, hash chain, secret redactor, pattern detector.
- **Retrospective feature** identity model.
- **`validate-requirements.js`** for Mode B requirements tables.
- **`resolveFeatureForPath` helper** in `yolo.js` with test cases.
- **Hook integrity manifest** `.claude/yolo/scripts/.hashes`.
- **`/yolo:doctor`** health-check command.
- **`/yolo:audit`** compliance-report command.
- **`/yolo:drift`** drift-log tail command.
- **Typed lifecycle commands** `/yolo:discover`, `/yolo:design`, `/yolo:plan`, `/yolo:implement`, `/yolo:verify`, `/yolo:reflect`, `/yolo:ship`, `/yolo:park`, `/yolo:resume`, `/yolo:cancel`, `/yolo:hotfix`, `/yolo:spike`, `/yolo:initiative:*`.
- **Reflect agent** at `.claude/yolo/agents/reflect.md`.
- **Decomposition agent** at `.claude/yolo/agents/decompose.md`.
- **Intake agent** at `.claude/yolo/agents/intake.md`.

### Modified components

- **`loop.md`** — rewritten for interactive proposal + typed command dual-path model; includes transition matrices and invariants.
- **`hook-pre-write.js`** — tiered protection, fail-open matrix, per-operation bypass, path-based resolution.
- **`hook-pre-bash.js`** — extended deny list, same fail-open matrix.
- **`hook-session-start.js`** — verifies hook integrity manifest; downgrades tier on mismatch.
- **`UserPromptSubmit` hook** — intake sync with latency guard; replaces today's YOLO-flag hook.
- **`settings.json`** — new hooks wired; extended deny list.
- **Feature file template** — `## Reflection` gate; `retrospective` frontmatter field.

---

## 9. What is dropped

- **Session-wide `YOLO_BYPASS=1`** — replaced with per-operation bypass requiring reason.
- **Prescriptive scope gate on code files** — replaced by advisory for code, prescriptive for audit substrate.
- **Today's YOLO-flag `UserPromptSubmit` hook** — replaced by intake sync hook.
- **Today's soft confirmation language** in `loop.md` — replaced by full User Interaction Rules.
- **Assumption that autonomous activation alone is sufficient** — replaced by proposal + typed fallback.
- **The notion that `../.yolo-worktrees/` is the correct worktree location** — moved inside `.git/`.

---

## 10. Implementation plan — phased with acceptance criteria

### Phase 1 — Conversational lifecycle + tiered enforcement + path resolution

**Effort: 4–6 hours (expanded from earlier estimate).**

Work:
1. Implement `resolveFeatureForPath` in `yolo.js` with all 10 test cases in §5.6.2. (Gate everything else behind this.)
2. Rewrite `loop.md` with interaction model, transition matrices, invariants, flexible proposal template.
3. Modify `hook-pre-write.js`:
   - Use `resolveFeatureForPath`.
   - Tiered protection per §5.5.1.
   - Per-operation bypass with reason.
   - Fail-open matrix.
4. Modify `hook-pre-bash.js`: same fail-open matrix; extend deny list with `git worktree remove --force`, `git gc --prune`, `git reflog expire`, symlink targets at audit files.
5. Modify `hook-session-start.js`: verify hook integrity manifest.
6. Register typed escape-hatch commands (thin wrappers calling the same transition logic the orchestrator uses).
7. Remove the current `hook-user-prompt.js` (YOLO flag detection) and its `settings.json` entry.
8. Update `test-hooks.js`: 8 scope-enforcement assertions flip to advisory; add 15 new assertions for tiered protection and fail-open matrix.
9. Write `test-resolve-feature-for-path.js` with the 10 cases above.
10. Write `scripts/yolo/doctor.js` with checks for I1, I5, I6, plus orphan worktree and stale branch detection.
11. Implement `/yolo:doctor` command.

**Acceptance criteria (testable):**

- `node .claude/yolo/scripts/test-resolve-feature-for-path.js` passes all 10 cases.
- `node .claude/yolo/scripts/test-hooks.js` passes 138 original + 15 new assertions.
- `bash scripts/yolo/smoke-phase-1.sh` completes: creates a feature, makes an in-plan edit (no warning), makes an out-of-plan edit (warning + drift entry), ships feature (reflection required), verifies `/yolo:doctor` reports green.
- `CI=1 node .claude/yolo/scripts/hook-pre-write.js < test-fixture.json` exits 0 with an audit entry (fail-open verified).
- Modifying a hook script outside YOLO triggers `hook-session-start.js` warning and downgrade.

### Phase 2 — Drift capture with integrity

**Effort: 3–4 hours.**

Work:
1. Implement per-session shard writer in `scripts/yolo/drift-append.js`.
2. Implement `scripts/yolo/drift-compact.js` (merger).
3. Implement `scripts/yolo/verify-log.js` (hash chain).
4. Implement `scripts/yolo/drift-detect.js` (pattern detection with debounce).
5. Implement secret redaction pack in `scripts/yolo/redact.js`.
6. Wire `hook-pre-write.js` to call `drift-append.js`.
7. Add `/yolo:drift` command.
8. Extend `/yolo:doctor` with drift-log chain verification.
9. Add orchestrator rules in `loop.md` for drift-cluster formalization proposals.
10. Add log rotation logic at 10 MB.

**Acceptance criteria:**

- Concurrent append test: 3 processes append 1000 lines each; merger produces 3000 lines with no corruption, no interleaving.
- Secret redaction test: append containing an AWS key, Stripe key, JWT → stored as `[REDACTED:*]`.
- Chain verification: manual tamper of a line → `verify-log.js` reports the break.
- Rotation test: append until 10 MB → rotation occurs, new shard's first line references prior shard hash.
- Pattern detection: 5 edits in `apps/web/src/auth/` within window → cluster surfaced; 5 edits across `apps/web/src/` (too general) → no cluster.
- Debounce test: same cluster surfaced once; second surfacing suppressed within 30 min.

### Phase 3 — Reflect step + retrospective features

**Effort: 2 hours.**

Work:
1. Author reflect agent at `.claude/yolo/agents/reflect.md`.
2. Add `## Reflection` gate to Ship step in `loop.md`.
3. Add retrospective feature frontmatter handling to `reconcile.js`.
4. Add `/yolo:retro` command.
5. Extend `/yolo:doctor` with I6, I7 checks.
6. Add orchestrator rules for drift → retrospective feature formalization.

**Acceptance criteria:**

- Feature Ship with empty `## Reflection` → blocked with message.
- Feature Ship with 2–3 sentence `## Reflection` → succeeds.
- `reconcile.js` on a retrospective feature (no branch, with `related_commits`) → returns `retrospective-complete`.
- `/yolo:retro --last 5` returns the last five reflections across features and initiatives.
- Drift cluster formalization: orchestrator proposes, user accepts (a), file is created with `retrospective: true`, commits are referenced.

### Phase 4 — Initiative layer + intake

**Effort: 6–8 hours.**

Work:
1. Implement initiative state directory structure and templates.
2. Author decomposition agent.
3. Author intake agent.
4. Implement `scripts/yolo/validate-requirements.js` per §5.8.3.
5. Implement `scripts/yolo/intake-sync.js` with latency guard per §5.9.3.
6. Wire intake sync to `UserPromptSubmit` hook.
7. Implement `scripts/yolo/validate-dag.js` (cycle detection, orphan detection, reference validation).
8. Implement `scripts/yolo/integration-check.js`.
9. Register initiative commands: `/yolo:initiative:start`, `:decompose`, `:integrate`, `:wrap`, `:pause`, `:resume`.
10. Add orchestrator rules for initiative lifecycle.
11. Extend `/yolo:doctor` with I2, I3, I4, I8, I9, I10 checks.

**Acceptance criteria:**

- Decomposition agent on a golden input produces a valid DAG; DAG validator passes.
- Cyclic DAG → validator rejects.
- Requirements validator: typo status → rejected; valid transition → accepted; self-referencing `superseded-by` → rejected.
- Intake sync: add file → manifest updated, drift notice injected on next prompt.
- Intake sync: edit file (mtime+size unchanged) → no rehash; edit with mtime change → rehash.
- Intake sync: 100 MB file → hash-skipped, stat tuple recorded.
- Integration check: cross-feature type mismatch → reported.
- Initiative pause → all features park; resume → restorable to same state.

---

## 11. Rollback and migration

### 11.1 Pre-existing fixes to roll back

Three changes made on 2026-04-22 to be rolled back in Phase 1:

- `.claude/yolo/scripts/hook-user-prompt.js` — delete or repurpose for intake sync.
- `.claude/yolo/loop.md` — soft confirmation language reverted; replaced with full User Interaction Rules.
- `.claude/settings.json` — `hooks.UserPromptSubmit` pointing at old hook; update to new intake sync hook in Phase 4.

### 11.2 Test corpus migration

Phase 1 explicitly handles the existing test suite:

- `test-hooks.js` assertions that expect exit-code-2 for scope violations are updated to expect exit-code-0 with stderr warning (advisory behavior).
- Specifically: 8 assertions in the "scope enforcement" sections flip; 5 assertions in "write redirection" flip; all other assertions unchanged.
- New file `test-hooks-advisory.js` adds 15 assertions for tiered protection, fail-open matrix, per-operation bypass.
- New file `test-resolve-feature-for-path.js` adds 10 assertions for path resolution.

Phase 1 is not complete until all of these pass.

### 11.3 In-flight features at migration time

Existing features on feature branches at migration time:
- Feature file unchanged except adding `retrospective: false` if absent.
- No back-fill of drift logs (drift log starts fresh in Phase 2).
- No forced reflection back-fill (Phase 3 gates reflection only for new ships).
- Existing `YOLO_BYPASS=1` shell env values are ignored (warning logged).

No destructive migration; existing work is preserved.

---

## 12. Success metrics

After implementation, the following behaviors hold:

- **No silent bypass.** Any substantial work either runs through a feature or is captured in the drift log.
- **Missed proposals are detectable.** `/yolo:status` surfaces "last proposal X ago" — the user can see when orchestrator has forgotten.
- **Escape hatches always work.** A user can type `/yolo:plan` when the orchestrator fails to propose, and the transition proceeds identically.
- **Audit trail is intact.** `/yolo:doctor` reports green; `verify-log.js` reports clean hash chain.
- **CI and interactive environments both work.** Hooks fail-open in CI; hooks enforce in interactive sessions.
- **Multi-option questions always include recommendations.** Orchestrator proposals meet the flexible template.
- **Explicit confirmation before state-changing transitions.** No silent action.
- **Client intake is fully tracked.** Every requirement from the source has a status; coverage check reports completeness.

---

## 13. User-facing onboarding

### 13.1 Glossary (exposed via `/yolo:help --full`)

- **Initiative:** a multi-feature goal with a dependency graph. Use when one idea decomposes into 3+ features.
- **Feature:** a 1–5 file, 1–3 day unit of work with its own branch and worktree.
- **Task:** a step inside a feature's plan, testable.
- **Decision record:** a markdown note for a design choice with long-term impact.
- **Drift:** an edit outside any active feature. Logged but not blocked.
- **Retrospective feature:** a markdown-only feature that formalizes a drift cluster after the fact.
- **Spike:** a throwaway worktree for exploration; no plan, no verify, no ship.
- **Hotfix:** an urgent unrelated fix on a branch off main, shipped independently from any current feature.

### 13.2 First-feature worked example

`/yolo:help --example` opens a step-by-step walkthrough of a tiny feature from Discover through Reflect. Included as `.claude/yolo/docs/first-feature-example.md`.

### 13.3 Error surface

Every hook rejection or validator failure surfaces a message with the format:

```
YOLO gate: <what happened>

Why: <reason>

Fix options:
  1. <option>
  2. <option>
  3. <option>

Tool: <tool name>
```

Applies consistently across `hook-pre-write.js`, `hook-pre-bash.js`, validators, and agent output handlers.

### 13.4 Team use (explicitly out of scope for v1)

Multi-user coordination is not supported in v1. Concurrent-session safety on the same repo within one user is supported (per-PID shards, CAS on manifest). Team features — shared drift log, cross-user DAG coordination, merge-conflict-aware intake sync — are deferred. Noted here so users do not assume team support.

---

## 14. Open questions

These are not blockers for implementation but worth tracking:

1. **Drift pattern detector tuning.** 5-edit threshold is a heuristic. May need tuning.
2. **Spike worktree lifetime policy.** A 7-day-old spike may need a gentle reminder.
3. **DAG adjustment UX.** File edits may be sufficient for v1; richer UI deferred.
4. **Retrospective roll-up.** Per-feature reflections could feed into initiative retrospectives automatically.
5. **Team use.** Not in v1; revisit if adopted by a team.
6. **Retention of old drift shards.** How long to keep per-session shards before archiving/deleting?

---

## 15. Cross-references

- `idea-summary.md` — product spec
- `value-analysis.md` — business analysis
- `framework-plan-review.md` — multi-role review that drove this revision
- `CLAUDE.md` — project instructions
- `.claude/yolo/loop.md` — current framework loop (to be rewritten Phase 1)
- `../yolo/.git` — reference repo with v1, v2, v3 history

Relevant v3 decision records:

- `../yolo/.planning/decisions/2026-04-13-v3-redesign.md`
- `../yolo/.planning/decisions/2026-04-16-remove-action-commands.md`

---

## 16. Revision history

- **Revision 1** (2026-04-23, morning): initial plan based on conversation. Received multi-role review; 7 blockers and 12 high-priority items identified.
- **Revision 2** (2026-04-23, afternoon): this document. Addresses all 7 blockers and 12 high-priority items; incorporates select medium-priority items (transition matrices, invariants, test migration, error surface). Remaining medium-priority items deferred to their relevant phases per the review.
