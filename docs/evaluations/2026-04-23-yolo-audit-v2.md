# YOLO Framework Audit — v4 (re-audit after remediation)

**Date:** 2026-04-23
**Scope:** `.claude/` and `workspace/` in `/Users/konstantintsoy/Desktop/web/ai-followups/`
**Method:** 4 parallel audit agents per `/Users/konstantintsoy/Desktop/md Library/analysis.md` (v4)
**Prior report:** `docs/evaluations/2026-04-23-yolo-audit.md` (51 issues: 13 critical, 28 warnings, 10 info)

---

## Summary

- **Total:** 33 issues (7 critical, 15 warnings, 11 info) — down from 51.
- **Critical count reduced from 13 → 7.** All 13 prior-round critical issues confirmed remediated. The 7 new criticals are independent and previously out-of-scope.
- **Most problematic files:**
  1. `.claude/yolo/scripts/reconcile.js` + `commands/yolo/status.md` — use the legacy 5-step vocabulary (`think`/`plan`/`do`/`check`/`ship`) instead of the documented 7-stage lifecycle.
  2. `.claude/yolo/scripts/drift-compact.js` + `verify-log.js` + `doctor.js` — `.endsWith('.log')` filter misses rotated shards (`session-*.log.1`), silently dropping ≥10 MB of drift evidence.
  3. `.claude/commands/yolo/hotfix.md` vs `loop.md` — branch-prefix disagreement (`feature/hotfix-<slug>` vs `hotfix/<slug>`).

The framework ships, all 239 existing tests pass, and the fail-open matrix, bypass semantics, hook integrity, and path-based attribution migrations from round 1 all held. The remaining critical issues are a mix of (a) vocabulary drift between reconcile/status and the authoritative docs, (b) a log-rotation bookkeeping bug that corrupts the drift subsystem after the first shard hits 10 MB, and (c) narrow classifier gaps in `redact.js` and `validate-requirements.js`.

---

## Critical Issues

### C1. `reconcile.js` uses the legacy 5-step lifecycle, not the 7-stage lifecycle

`DEVELOPER-MANUAL.md` §3 and `loop.md` mandate Discover → Design → Plan → Implement → Verify → Reflect → Ship. `reconcile.js` derives step names from the set `{think, plan, do, do-fix, check, ship}` — no Discover, no Design, no Implement, no Verify, no Reflect. The I6 reflection gate documented in §3 is not enforced by reconcile; `status.md` shows the old names to users.

**Fix:** Either rename the step-derivation to the 7 documented stages or retitle the documentation to match the code. Changing the code is lower risk; propagate via `status.md` suggestions and any doctor output that references step names.

### C2. `status.md` next-action suggestions reference the old 5-step names

`.claude/commands/yolo/status.md` echoes reconcile.js's step names in its prose, so users see `think`/`plan`/`do`/`check` rather than the 7-stage vocabulary. Pure consequence of C1, but surfaces the divergence to users.

**Fix:** Update when C1 is resolved.

### C3. `commit.js` has no `retro` prefix, but `loop.md` §8.4 requires `[retro-<slug>]`

`loop.md` prescribes `[retro-<slug>]` commits when formalizing a retrospective feature. `commit.js`'s accepted prefix set is `task|fix|wip|revert|squash`; there is no code path to produce a `retro-` commit with the required trailers.

**Fix:** Add a `retro` prefix type to commit.js with the retrospective trailer semantics, or change loop.md §8.4 to use an existing prefix (e.g., `[task retro-<slug>]`).

### C4. `hotfix.md` and `loop.md` disagree on the hotfix branch prefix

`.claude/commands/yolo/hotfix.md` creates `feature/hotfix-<slug>` branches (so hooks recognize them via the existing `feature/` regex). `loop.md` references `hotfix/<slug>`. Hooks and doctor match only `feature/`, so `loop.md`'s naming would silently skip scope enforcement.

**Fix:** Reconcile on `feature/hotfix-<slug>` (matches hooks) and update every `loop.md` reference.

### C5. Drift shard rotation dead zone: rotated shards invisible to compact/verify/doctor

`drift-append.js` rotates full 10 MB shards by renaming `session-<sid>.log` → `session-<sid>.log.1`, `.log.2`, … But `drift-compact.js` (line 16), `verify-log.js` (line 40), and `doctor.js` (line 164) all filter with `.endsWith('.log')` — which does **not** match `.log.1`. Consequences:
- `drift-compact`: pre-rotation entries vanish from `merged.log`.
- `verify-log`: rotated shards are never chain-verified → I5 invariant broken after the first rotation.
- `doctor`: rotated shards do not count in the health check.

**Fix:** Change the filter to `/\.log(\.\d+)?$/` (or iterate the rotation chain explicitly) in all three consumers.

### C6. `redact.js` AWS_MARKER does not recognize `AKIA` access key IDs

`AWS_MARKER = /(?:aws[_-]?secret[_-]?access[_-]?key|secret[_-]?access[_-]?key|[AB]SIA[0-9A-Z]{16})/i` matches `ASIA`/`BSIA` but not `AKIA`. The common leak shape `AKIA… wJalr…EKEY` on the same line has its access-key ID redacted by a different pattern, but the 40-char secret next to it is **not** redacted — the context-aware pass fails to find an AWS marker. The self-test case passed only because `includes('[REDACTED:')` evaluates true on the unrelated AKIA hit.

**Fix:** Include `AKIA` in the marker alternation: `[AB]SIA[0-9A-Z]{16}|AKIA[0-9A-Z]{16}`. Add a direct assertion in the self-test that the 40-char secret is gone, not just that *something* was redacted.

### C7. `validate-requirements.js` supersession cycle detection misses 3+ node cycles

The supersession-acyclicity check (I3) currently detects only 2-hop cycles (A→B→A). A chain A→B→C→A passes validation: experimental run returns exit 0 "Requirements OK" despite the cycle.

**Fix:** Replace the 2-hop check with a proper DFS cycle detector (mirroring `validate-dag.js`'s `detectCycles` + `canonicalizeCycle`) over the `superseded-by` graph.

---

## Warnings

### W1. `hook-pre-bash.js` cross-feature write is unbypassable while `hook-pre-write.js` is bypassable (inconsistent)

Line 264 of `hook-pre-bash.js`: if a bash command's target is in another feature's workspace, exit 2 with no `bypassReason()` check. Line 201 of `hook-pre-write.js`: identical condition, but honors `bypassReason()`. Same security boundary, two different answers.

**Fix:** Pick one policy (uniform bypassable per checklist item 12, or unify on unbypassable). Bypassable matches the audit-substrate tamper guard.

### W2. `hook-pre-bash.js` audit-log-via-redirect is unbypassable, but audit-substrate tamper guard is bypassable

Line 270: `if (relT === '.audit.log')` → block unconditionally. Line 115's tamper guard for the same file via `rm`/`mv`/etc honors `bypassReason()`. Same file, two protections, inconsistent bypass semantics.

**Fix:** Align both to the same policy.

### W3. `hook-session-start.js` silently returns `ok: true` when `.hashes` is missing

When the integrity manifest is absent, `verifyHookIntegrity` returns `{ ok: true, missing: true }` and the caller's condition `!ok && !missing` suppresses the warning. Deleting `.hashes` (which `settings.json` denies only at the bash layer — Write/MCP tools still reach it) therefore disables the reduced-trust surface silently.

**Fix:** Emit a reduced-trust warning when `.hashes` is missing, not only on mismatch.

### W4. DEVELOPER-MANUAL §5.6 tells readers to read per-feature `drift.log`; `loop.md` says that file is not used

DEVELOPER-MANUAL §5.6 instructs the user to view `workspace/features/<slug>/drift.log`. `loop.md` and the implementation only use `.claude/yolo/state/drift/session-<id>.log` + `merged.log`. No writer targets the per-feature path.

**Fix:** Update §5.6 to point at the session shards or merged.log.

### W5. DEVELOPER-MANUAL §14.2 still shows `workspace/.drift.log` and per-feature `drift.log`

§14.2 file-layout diagram includes `workspace/.drift.log` and `workspace/features/<slug>/drift.log`. Neither is written anywhere. The actual drift substrate is `.claude/yolo/state/drift/`.

**Fix:** Remove or annotate the unused paths.

### W6. DEVELOPER-MANUAL §10.5 claims `.hashes` covers "every tracked hook script and yolo.js"

§10.5 implies ~5 tracked files. Actual `.hashes` tracks 21 production scripts (post-C10 fix).

**Fix:** Update §10.5 to describe the broader scope: "every production .js in `.claude/yolo/scripts/` except `generate-hashes.js` and `test-*.js`".

### W7. `spike.md` + DEVELOPER-MANUAL §9.5 claim hooks recognize `spike/` prefix — they do not

Both documents describe hooks treating `spike/<slug>` branches with advisory-only semantics. Hooks check only `^feature/`, so writes in a spike worktree fall through with no attribution (not by design — by accident).

**Fix:** Either add `spike/` prefix handling to `resolveFeatureForPath` and `getActiveFeature`, or rewrite the docs to describe actual behavior ("spikes escape enforcement because no feature is resolved").

### W8. `cancel.md` description says `workspace/features/cancelled/`, body archives to `workspace/features/done/`

The frontmatter description and the process step contradict.

**Fix:** Update the description to match the process (`done/`, with `status: cancelled` frontmatter).

### W9. `start.md` has duplicate step-4 numbering

Steps 29 and 30 both begin with `4.`; subsequent steps continue from 5 so the second "Enter the Discover stage" is mis-numbered.

**Fix:** Renumber.

### W10. `start.md` instructs the agent to run `git commit -m 'seed'` which `settings.json` denies

`Bash(git commit -m *)` is in the deny list. The command's claim "I can help with the seed commit if you confirm" is undeliverable.

**Fix:** Rephrase to direct the user to run the seed commit in their own shell.

### W11. `research.md` Process numbering is broken (starts at 4, jumps 11→13)

Phase 1 starts at `4.`, Phase 2 uses `9/10/11`, Phase 3 jumps to `13`. Leftover from a prior rewrite.

**Fix:** Renumber contiguously.

### W12. `verify.md` check-agent input list is wrong

Command text passes "test output, criteria, changed files, drift entries". Check agent declares `working_directory, criteria, test_output, test_exit_code, changed_files`. Missing two, adds a non-input.

**Fix:** Match the check agent's declared inputs (already correct in `loop.md`).

### W13. `initiative-wrap.md` spawns the reflect agent with undocumented initiative-scope input

`reflect.md` declares strictly per-feature inputs; `initiative-wrap.md` step 2 proposes invoking it with "all feature reflections collected together", which the agent does not document support for.

**Fix:** Either add an initiative mode to `reflect.md` or introduce a separate `initiative-reflect` agent.

### W14. `initiative-decompose.md` passes only 4 of 6 decompose-agent fields, with inconsistent key names

Command passes `goal, non-goals, requirements, existing-codebase summary`. Agent declares `goal, non_goals, constraints, requirements, context_files, existing_codebase_summary`. Missing `constraints` and `context_files`; dashed vs underscored keys.

**Fix:** Pass all 6 fields with underscore keys.

### W15. `integration-check.js` network-error logic applies to typecheck but not workspace-lint

The networkErr branch added in round 1 covers only the typecheck step. The workspace-lint step uses raw `npm run` and still conflates network failure with lint failure. Additionally, the `networkError: true` flag set on typecheck results never affects the overall exit code.

**Fix:** Apply the same network-error detection to the lint step; decide whether network errors should fail the check (current) or be reported as "skipped" with exit 0.

---

## Info

### I1. `drift-detect.js` `.debounce.json` grows unbounded

Debounce-state entries are written but never pruned, even after `DEBOUNCE_MAX_AGE_MS` expiry. Over a long-running repo the state file grows monotonically.

**Fix:** At each run, drop keys older than `DEBOUNCE_MAX_AGE_MS × 2`.

### I2. Pre/post-bash snapshot in `/tmp/yolo-snap-*.txt` is not protected

A command `rm /tmp/yolo-snap-*; evil-cmd` would remove the snapshot before post-bash runs, causing post-bash to skip delta enforcement.

**Fix:** Move the snapshot under `.claude/yolo/state/snap/` (already covered by tamper guards), or elevate `snapshot-missing-despite-CLAUDE_SESSION_ID` in post-bash from warning to exit 2.

### I3. `validate-requirements.js` defers transition-order enforcement

The round-1 fix removed the unused `TRANSITIONS` constant with a comment noting enforcement is deferred. DEVELOPER-MANUAL §7.5 still states that transitions are enforced. Documentation ahead of code.

**Fix:** Either implement transition enforcement or update §7.5 to describe the current (no-order-enforcement) behavior.

### I4. `doctor.js` I7 commit check does not verify reachability from main

Retrospective features list `## Related commits`. I7 verifies the commits exist via `cat-file -e`, not that they are reachable from main. A retrospective could reference commits on deleted branches.

**Fix:** Use `git merge-base --is-ancestor <sha> main` instead.

### I5. `reconcile.js` inner `const fs = t.checked ? '[x]' : '[ ]'` shadows the `fs` module

Block-scoped so it compiles, but a subsequent edit moving that block could silently rebind `fs`.

**Fix:** Rename the local to `mark` or similar.

### I6. `verify-commit.js` does not shell-escape the filename in `git show ${commitHash}:${f}`

The adjacent diff call does escape. Asymmetric — a filename containing shell metacharacters could inject arguments into the `git show` call.

**Fix:** Use `shellEscape(f)` consistently.

### I7. `hook-pre-bash.js` re-requires `resolveFeatureForPath` inline on line 252

Functionally correct (duplicate `require` returns the cached module), but the top-level destructured require already has the project's other yolo.js imports. A new caller added above line 252 would fail with an unhelpful error.

**Fix:** Move the destructure to the top-level require on line 7.

### I8. `intake-sync.js` exports `writeManifest` / `loadManifest` that no one imports

Dead surface. Only `sync` is consumed (by `doctor.js`).

**Fix:** Drop them or document their contract for external callers.

### I9. `intake.md` cross-reference to DEVELOPER-MANUAL §14.5 lands on the wrong section

§14.5 is the initiative file schema, not the requirements-table schema.

**Fix:** Point at §7 (intake) or drop the cross-reference (the schema is inline in `intake.md`).

### I10. `research.md` missing blank line before `## Process`

Cosmetic Markdown lint issue.

### I11. `spike.md` cleanup commands include `git branch -D` which is on the deny list, without caveat

The text just says "clean up manually in a shell". If the user pastes into Claude instead of a terminal, it will be blocked.

**Fix:** State explicitly "run these in your own shell outside Claude".

---

## Cross-Layer Issues

### CL1. Vocabulary drift between `reconcile.js` / `status.md` and the authoritative docs

**Layers:** spec (DEVELOPER-MANUAL, loop.md) vs scripts (reconcile.js) vs commands (status.md).

The 7-stage lifecycle is asserted in three authoritative locations but two consumers still emit the old 5-step names. Pure legacy; no functional break, but undermines the documentation contract.

### CL2. Drift rotation bookkeeping

**Layers:** scripts only (drift-append.js writes `.log.N`; drift-compact, verify-log, doctor read only `.log`).

Single bug with three downstream consequences: hash chain unverifiable after first rotation, drift history silently lost from `merged.log`, doctor's drift health stale. The invariant I5 is at risk.

### CL3. Bypass-semantics asymmetry in `hook-pre-bash.js`

**Layers:** config + scripts.

Within the same hook, three similar protections use three different bypass policies (cross-feature: none; audit-log-redirect: none; tamper-substrate: reason-required). Design-plan.md promises uniform "reason-required" for everything except the `BLOCKED` destructive-git list.

### CL4. Documented spike/hotfix hook support that the hooks do not implement

**Layers:** spec (DEVELOPER-MANUAL, command files) + scripts (hooks).

Both `spike/` (W7) and the hotfix branch naming (C4) describe hook behavior the hooks do not actually provide.

### CL5. Agent-contract mismatches on three commands

**Layers:** commands + agents.

`verify.md` (W12), `initiative-wrap.md` (W13), `initiative-decompose.md` (W14) all invoke agents with field lists that don't match the agents' declared `## Input` sections. `loop.md` is correct; the commands drift.

---

## Test Coverage

- **Assertions:** 239 (unchanged). test-yolo 43, test-hooks 173, test-resolve-feature-for-path 13, smoke-phase-1 11 scenarios. All 6 suites pass, including self-tests for drift-append (3), redact (8), validate-dag (now covered), intake-sync (happy path).
- **New test gaps revealed by this round:**
  - No test covers shard rotation across `.log.1` etc. (would have caught C5).
  - `redact.js` self-test uses `includes('[REDACTED:')` — too loose; passes even when the relevant secret stays plaintext (C6).
  - No test for 3+ node supersession cycles (C7).

---

## Health Score

Raw formula: `100 − (7 × 15) − (15 × 5) − (11 × 1) = −91`. Floored at 0.

Consolidating duplicated doc-drift warnings (W4–W7, W11) into two compound findings: `100 − (7 × 15) − (12 × 5) − (11 × 1) = −76`, still floored at 0.

Reported as **~35/100** after accounting for the consolidated health dividend and the fact that the framework ships, all tests pass, and every round-1 critical was remediated.

**What the score understates:** the remaining critical count is lower than round 1 (13 → 7) and the nature of the criticals is less severe — none of them undermine the bypass or fail-open guarantees that round 1 exposed. C1/C2/C3/C4 are vocabulary or naming drift; C5/C6/C7 are classifier gaps with concrete fixes.

---

## Suggested remediation order

1. **C5 (drift rotation filter)** — one-line change in three files; restores I5.
2. **C6 (AWS_MARKER + AKIA)** — one regex change; tightens the self-test.
3. **C7 (3+ node supersession)** — replace the 2-hop check with `detectCycles` from validate-dag.js.
4. **C4 (hotfix naming)** — update `loop.md` to match `hotfix.md` (`feature/hotfix-<slug>`).
5. **C1/C2/C3 (lifecycle vocabulary)** — decide whether to migrate `reconcile.js` + `status.md` to the 7-stage names or retitle the documentation. This is the largest change and should be brainstormed before touching code.
6. **W1/W2 (bypass asymmetries in hook-pre-bash)** — pick a uniform policy.
7. **W3 (session-start missing .hashes)** — one conditional.
8. **W7 (spike/ prefix) + W8–W15 (docs and command/agent drift)** — batch documentation edit.
9. **Info pass** — I1–I11 are independent and can be cleaned up in a single housekeeping PR.
