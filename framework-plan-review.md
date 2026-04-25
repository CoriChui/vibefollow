# Framework Plan — Multi-Role Review

**Date:** 2026-04-23
**Reviewed plan:** `framework-plan.md`
**Reviewers:** five parallel specialist agents — senior architect, DevOps/platform engineer, QA/test engineer, product/UX designer, security/audit specialist.
**Method:** each agent was given the plan plus the current YOLO codebase and asked to be critical, specific, and non-agreeable.

---

## Overall verdict

The plan's diagnosis is sharp — implicit orchestrator activation did fail empirically, and the three pain points are real. The prescribed solution over-rotates. Five distinct reviewers independently flagged the same root concern: **the redesign trades one form of orchestrator-reliability risk for a larger one**. Every transition now depends on the orchestrator remembering to propose. Previously, the only miss was "start a feature." Now, missed proposals can happen at every stage transition, at every drift cluster, at every intake change, at every interrupt. The plan has no deterministic fallback for orchestrator forgetfulness.

Beyond this, the reviews surfaced fifteen concrete design holes ranging from blockers (path detection is unspecified, audit substrate is unprotected, existing tests silently invalidated) to UX concerns (15+ concepts to internalize, decision fatigue, retrospective has no incentive loop).

The plan is not ready to implement as written. It needs a revision pass addressing the blockers before Phase 1 begins.

---

## Cross-cutting findings (flagged by 3+ reviewers)

### CC1. Path-based feature detection is underspecified
*Architect C1, DevOps C2, QA CQ5*

§5.6 declares "file paths determine which feature an edit belongs to," but today's `hook-pre-write.js` derives the feature from the session's branch via `CLAUDE_PROJECT_DIR`, not from the target path. The rewrite is non-trivial and must account for: edits from main into a worktree; edits across symlinks; absolute vs relative paths; MCP tools with path fields in non-standard positions; cross-worktree symlinks. Without a specified `resolveFeatureForPath(targetPath, repoRoot) → slug | null` function with test cases, every downstream hook decision is built on an unsafe foundation.

### CC2. Drift log is the sole safety net and has no integrity model
*Architect C2, DevOps C1, QA CQ4, Security C2/S3, PM 7*

The drift log is promised as "nothing silently disappears," yet has:
- No concurrency discipline — parallel subagents will interleave writes and corrupt lines (lines over 4 KB on POSIX are not atomic; Windows weaker).
- No integrity protection — tamper-protection is regex-based in `hook-pre-bash.js` and trivially bypassable via `node -e`, symlink swap, unicode variants, or just editing the file directly.
- No rotation — will grow unbounded over weeks.
- No redaction — will capture secrets if the "inferred purpose" is LLM-generated from file content.
- Unspecified location — per-feature vs top-level `.drift.log`, worktree-local vs main-repo (these are different files in a worktree model, and neither choice is clean).
- No recovery procedure if corrupted.

### CC3. Orchestrator proposal reliability is a single point of failure
*PM 1, PM 3, Architect C4*

The plan's diagnosis of v3 failure was "orchestrator fails to detect feature-scale intent." Phase 1 then doubles down on the same model — the orchestrator must now reliably propose at seven feature stages, five initiative stages, every drift cluster, every intake sync, every interrupt. If the LLM forgot to fire once, it will forget more often with more opportunities. **There is no deterministic fallback**: no escape-hatch command, no visible "you should have proposed by now" surface in `/yolo:status`, no way for the user to detect a missed proposal. This is the single most important hole in the design.

### CC4. Existing test corpus silently invalidated; no exit criteria per phase
*QA CQ1, CQ2*

`test-hooks.js` has 138 assertions spread across 27 scenarios, including `hook-pre-write: scope enforcement` sections that assert exit code 2 and specific "YOLO gate" strings. §5.5 flips pre-write from blocking to advisory; §11 lists three rollback items but does not include the test corpus update. Without a migration plan, Phase 1 ships breaking 5–8 existing tests immediately. Section 12 lists "metrics for success" but they are product outcomes, not completion checks — no way to determine objectively that Phase 1 is done.

### CC5. State transitions and invariants are prose, not a machine-readable specification
*QA CQ3, Architect C5, Architect 10*

Feature has 7 stages; initiative has 5. The plan does not specify: legal transitions (can Plan → Discover happen?), invariants per stage (I1–I10 from QA review), edge transitions like the current `do-fix`, what "park" means for an initiative with features in flight, whether Ship requires non-empty Reflection, how retrospective features interact with git (no branch, no commits, yet promised as "first-class"). Without the transition matrix, `reconcile.js` has no target to derive, and the check agent cannot verify invariants.

---

## Blockers — must resolve before Phase 1

| # | Issue | Source | Required resolution |
|---|---|---|---|
| B1 | `resolveFeatureForPath` function is unspecified | Architect C1, DevOps C2, QA CQ5 | Specify the function with ≥10 test cases; commit to the behavior before any hook edits |
| B2 | Drift log has no concurrency model or integrity layer | Architect C2, DevOps C1, QA CQ4, Security C2 | Choose: atomic O_APPEND with size cap, per-PID shards merged by `yolo doctor`, or flock-based writes. Specify location definitively |
| B3 | No deterministic fallback for orchestrator missing a proposal | PM 1, PM 3 | Add escape-hatch commands (`/yolo:plan`, `/yolo:check`, `/yolo:ship`, `/yolo:park`) that the user types when the orchestrator forgets; `/yolo:status` must show "last transition X minutes ago" |
| B4 | Retrospective feature has no identity in git | Architect C5 | Specify: either retroactive branch creation + commit cherry-pick, or mark as annotation-only with clear reconcile behavior |
| B5 | Requirements-table integrity is entirely unenforced | QA SQ1, Security C5 | Specify `validate-requirements.js` with status enum, transition DAG, supersession-graph acyclicity, source-ref existence |
| B6 | Existing `test-hooks.js` corpus silently breaks | QA CQ1, CQ2 | Add Section 11.5: "Test migration plan — 8 assertions flip from block-expect to warn-expect; new test file `test-drift-log.js` covers 15 assertions" |
| B7 | No exit criteria per implementation phase | QA CQ1 | Section 10 must specify testable acceptance criteria per phase, not "feels conversational" |

---

## High-priority issues (Phase 1 must address)

| # | Issue | Source |
|---|---|---|
| H1 | Audit substrate (`.audit.log`, `.drift.log`, `requirements.md`, `.manifest.json`) is advisory-only — should be prescriptively protected | Security C1, Recommendation 10 |
| H2 | Hook scripts themselves can be modified; no integrity check | Security S7 |
| H3 | Intake sync on every prompt has latency cost (20+ MB of files hashed) | DevOps C3, PM 8 |
| H4 | State-transition matrix missing for feature and initiative lifecycles | QA CQ3 |
| H5 | `YOLO_BYPASS=1` remains a session-wide shell env habit; should be per-operation with required reason | Security C4, QA SQ6 |
| H6 | Decision density will cause fatigue (15–25 proposals/day estimated) | PM 4, PM 6 |
| H7 | Three-option template forced even for binary decisions manufactures noise | PM 5 |
| H8 | CI/CD non-interactive mode will trip hooks | DevOps C4, S8 |
| H9 | Worktree path `../.yolo-worktrees/` has portability issues (Windows long paths, WSL mounts, sandboxed envs) | DevOps C5 |
| H10 | Novice onboarding, glossary, and worked example undefined | PM 10, PM 11 |
| H11 | Error-surface UX undesigned (what does user see when validator rejects a plan?) | PM 11 |
| H12 | State transition invariants I1–I10 undocumented | QA invariants section |

---

## Medium-priority issues (resolve during relevant phase)

| # | Issue | Source | Relevant phase |
|---|---|---|---|
| M1 | Git edge cases unhandled (detached HEAD, rebase, shallow clone, merge in progress) | DevOps S7, Architect 15 | Phase 1 |
| M2 | Agent malformed-output recovery undefined | Architect 7, QA SQ5, Security S5 | Phase 1 |
| M3 | DAG validation script absent | Architect 6, QA SQ2 | Phase 4 |
| M4 | Requirement IDs clash across initiatives (r1 ambiguous) | Architect 13 | Phase 4 |
| M5 | Source-ref authenticity (line-number tracking) unfalsifiable when intake edited | Security C3 | Phase 4 |
| M6 | Migration path from current YOLO features in flight is hand-waved | Architect 9, QA CQ2 | Phase 1 |
| M7 | Drift pattern detector is overspecified and produces false positives on monorepos | Architect 8, PM 8 | Phase 2 |
| M8 | Reflect agent inputs, invariants, quality check undefined | QA SQ3 | Phase 3 |
| M9 | Reflect step is required but not enforced at Ship time | Security S2 | Phase 3 |
| M10 | Four-case interrupt routing is orchestrator-internal taxonomy | PM 2 | Phase 1 |
| M11 | Solo-only assumption; team use is the implicit default for client work | PM 9, Open Q4 | Phase 4 or noted limit |
| M12 | Conflicts with Linear/Jira/GitHub conventions (initiative vs epic vs milestone) | PM 12 | Plan narrative |
| M13 | Intake from URL has no retry/auth/redirect specification | DevOps S4 | Phase 4 |
| M14 | Secrets redaction in drift log and audit log not specified | DevOps S5, Security S6 | Phase 1/2 |
| M15 | `.gitignore` for logs conflicts with user's global "never gitignore .planning" rule | Architect, user CLAUDE.md | Phase 2 |
| M16 | Initiative park/resume semantics not defined | QA SQ8 | Phase 4 |
| M17 | Spike worktree drift-capture behavior unspecified | Architect 12 | Phase 1 |
| M18 | Retrospective formalization has no incentive loop; option (c) always wins | PM 6 | Phase 2 |
| M19 | Manifest file is itself a drift surface (whitespace edits produce false syncs) | Architect 14 | Phase 4 |
| M20 | Reflect step will be gamed ("worked fine, no issues") under pressure | PM, Reflect concerns | Phase 3 |

---

## Advisory items (low priority)

- Line-ending / CRLF handling on Windows clones (DevOps A2)
- `git interpret-trailers` subprocess cost (DevOps A3)
- `/yolo:retro` pagination over thousands of reflections (DevOps A4)
- Reflect agent context-window cost at end of feature (DevOps A6)
- Submodule support deferred (Architect 15)
- `/yolo:reflect` write command missing; only read command exists (Architect 10)

---

## Specific fix recommendations (high-leverage, consolidated from all reviews)

1. **Specify `resolveFeatureForPath(targetPath, repoRoot)` with test cases** before touching any hook.
2. **Move drift log infrastructure out of `workspace/`** to `.claude/yolo/state/` with per-PID shards merged by `yolo doctor`, or use `flock` + atomic `O_APPEND` with size cap.
3. **Add escape-hatch commands** (`/yolo:plan`, `/yolo:check`, `/yolo:ship`, `/yolo:park`) that work when the orchestrator forgets to propose. Show "last proposal X ago" in `/yolo:status`.
4. **Add `scripts/yolo/doctor.js` and `/yolo:doctor` command** that reports every inconsistency across the framework's ten-ish state stores. Essential for debugging.
5. **Specify protection tier per file type:** audit substrate gets prescriptive enforcement; code files get advisory. Do not treat them equally.
6. **Hook integrity manifest** at `.claude/yolo/scripts/.hashes` verified at session start.
7. **Secret scanning before drift-log append** — regex pack for known key formats, redact to `[REDACTED:<kind>]`.
8. **Per-requirement `source_hash` column** in `requirements.md` — SHA-256 of cited source bytes at extraction time; fuzzy re-resolve on intake edit.
9. **Per-operation bypass with required reason string** replacing session-wide `YOLO_BYPASS=1`.
10. **Environment-aware fail-open matrix** for all hooks: `CI`, `CLAUDE_HOOKS_DISABLE=1`, missing TTY → fail-open with audit entry.
11. **Add Section 5.2.1 feature transition matrix and 5.3.1 initiative transition matrix.**
12. **Add Section 10.5 "Acceptance criteria per phase"** — testable assertions, not prose.
13. **Document invariants I1–I10** in the plan.
14. **Debounce intake-sync** on mtime+size cache; max wall-time guard (500 ms); skip files > N MB.
15. **Move worktrees inside `.git/yolo/worktrees/<slug>`** instead of `../.yolo-worktrees/<slug>/` to avoid parent-dir pollution and cross-mount issues.
16. **Namespace requirement IDs** as `<initiative-slug>.r1`.
17. **Expand destructive-op deny list** to cover `git worktree remove --force`, `git gc --prune`, `git reflog expire`, `git push +`, symlink targets at audit files.
18. **Allow 1–N options in proposals**, not strictly three. Include recommendation when N ≥ 2.
19. **Onboarding artifact**: first-feature worked-example and glossary opened via `/yolo:help --full`.
20. **Named "team use" deferred decision** in the plan — solo-only for v1 should be explicit, not implicit.

---

## What the plan gets right (consensus across reviewers)

All five reviewers independently agreed on these:

- **Diagnosing that implicit activation failed** and cannot remain the primary interaction model.
- **Retaining git-as-truth** with no parallel YAML state store.
- **Advisory over prescriptive for code scope** — `YOLO_BYPASS=1` abuse was a real signal and the plan reads it correctly.
- **Worktree-per-feature single model** — no mixing is the right call.
- **Drift capture as a first-class primitive** — genuinely novel and removes real pain.
- **Phasing is independently shippable** — Phase 1 alone is a valid exit point.
- **Initiative layer as lightweight markdown + DAG** — correct calibration; avoids v1's formalism without losing the abstraction.
- **Intake as a directory, not a command** — beats slash-commands for auditability.
- **Observational-only slash commands** — correct isolation from state-mutating transitions.
- **Preserving existing check/execute agents** — these are what work today; not touching them is right.

---

## Recommendation

The plan should be revised before implementation begins. Specifically:

1. Address blockers B1–B7. Most are scoped fixes to the plan document, not new design work. Estimated time: 2–3 hours of authoring.
2. Add escape-hatch commands (H/B3) to mitigate the CC3 orchestrator-reliability risk. This is the single most important addition.
3. Specify tests and acceptance criteria per phase (B6, B7) before writing any code.
4. Add state transition matrices (H4).
5. Move to per-file protection tier (H1) — keep audit substrate prescriptive while making code advisory.

After revision, proceed with Phase 1 as planned. The framework's core direction is sound — the issues are implementation specificity, not conceptual flaws.

Do not start implementation before the plan revision, because the blockers (especially B1 and B3) change the shape of code that would otherwise have to be rewritten twice.
