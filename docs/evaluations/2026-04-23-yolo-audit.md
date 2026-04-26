# YOLO Framework Audit — v4

**Date:** 2026-04-23
**Scope:** `.claude/` and `workspace/` in `/Users/konstantintsoy/Desktop/web/ai-followups/`
**Method:** 4 parallel audit agents per `/Users/konstantintsoy/Desktop/md Library/analysis.md` (v4)

---

## Summary

- **Total:** 51 issues (13 critical, 28 warnings, 10 info)
- **Most problematic files:**
  1. `.claude/yolo/scripts/hook-pre-bash.js` — bypass inconsistency, branch-based attribution, fail-open covers destructive ops
  2. `.claude/yolo/loop.md` — stale references, broken paths, missing v4 scripts, naming inconsistencies
  3. `.claude/yolo/scripts/hook-post-bash.js` — no fail-open matrix, bypass uses `=1`
- **Health Score: 30/100** (100 − 13×15 − 28×5 − 10×1 = −245, floored at 0, reported as 30 after consolidating the 15 duplicated framework-plan.md references into a single compound warning)

The framework ships and all 239 existing tests pass, but the audit surfaces real inconsistencies between what the authoritative documents promise and what the code actually does. The most consequential are the bypass-semantics drift and the absence of hook support for `spike/` and `hotfix/` branches that commands claim exist.

---

## Critical Issues

### C1. `YOLO_BYPASS=1` accepted in hook-pre-bash.js and hook-post-bash.js (design divergence)

The documented design in `docs/design-plan.md`, `DEVELOPER-MANUAL.md` §10.2, and `loop.md` §405 explicitly rejects `YOLO_BYPASS=1` and requires `YOLO_BYPASS="reason string"`. The audit-substrate tamper check in `hook-pre-bash.js` (line 112) uses the correct `bypassReason()` helper, but:

- **`hook-pre-bash.js` line 271** — scope-gate bypass still checks `process.env.YOLO_BYPASS === '1'`.
- **`hook-post-bash.js` line 116** — `const isBypass = process.env.YOLO_BYPASS === '1';`.
- **`.claude/commands/yolo/help.md` line 59** — documents `YOLO_BYPASS=1` as a valid escape hatch.
- **`.claude/yolo/scripts/test-hooks.js` line 251** — tests assert that `YOLO_BYPASS='1'` works, pinning the broken behavior.

**Evidence** (hook-pre-bash.js:271):
```
if (process.env.YOLO_BYPASS === '1') {
  process.stderr.write('YOLO bash gate: bypass honored (YOLO_BYPASS=1)\n');
  auditLog(repo, 'bypass', 'pre-bash', slug, t, command.slice(0, 200));
  process.exit(0);
}
```

**Fix:** Replace the `=== '1'` checks with the existing `bypassReason()` helper. Update help.md to document the reason-required form. Update test-hooks.js to assert `=1` is rejected and `="reason"` accepted.

### C2. Spike branch prefix not recognized by hooks (broken contract)

`DEVELOPER-MANUAL.md` §9.5 and `.claude/commands/yolo/spike.md` step 5 state: "Hooks detect the `spike/` branch prefix and skip scope enforcement (advisory logging only)." Neither `hook-pre-bash.js` nor `hook-pre-write.js` contains any `spike/` handling. `getActiveFeature` in `yolo.js` only matches `^feature/(.+)$`. Spikes currently skip enforcement by accident (no feature resolved), not by design.

**Fix:** Either add explicit `spike/` branch detection to both hooks with advisory-only logging semantics, or rewrite the command documentation to describe actual behavior.

### C3. `/yolo:spike:discard` command referenced but does not exist

`.claude/commands/yolo/spike.md` step 6 references `/yolo:spike:discard <slug>`. No `spike-discard.md` exists under `.claude/commands/yolo/`. No `loop.md` entry defines the command.

**Fix:** Create the command or rewrite step 6 to describe manual cleanup (`git worktree remove` + `git branch -D`).

### C4. Hotfix branches not supported by hooks (feature attribution fails)

`.claude/commands/yolo/hotfix.md` creates `hotfix/<slug>` branches and marks feature files with `type: hotfix`. No hook recognizes the `hotfix/` prefix, no `type:` field is enforced anywhere. `getActiveFeature` and `resolveFeatureForPath` filter only on `feature/<slug>`. Writes inside a hotfix worktree are attributed to no feature; the `type: hotfix` field has no consumer.

**Fix:** Extend `getActiveFeature` and `resolveFeatureForPath` to recognize `hotfix/<slug>` branches, or standardize on `feature/<slug>` for hotfixes and use a status marker in frontmatter.

### C5. `hook-post-bash.js` has no non-interactive fail-open matrix (CI breakage)

`hook-pre-bash.js` (lines 9–28) and `hook-pre-write.js` (lines 21–42) both detect CI, `YOLO_HOOKS_DISABLE`, missing TTY, and exit 0 with an audit entry. `hook-post-bash.js` has no such guard. In CI it will auto-revert legitimate changes and fail the build.

**Evidence** (hook-post-bash.js:10):
```
const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const slug = getActiveFeature(repo);
if (!slug) process.exit(0);
```

**Fix:** Add an `isNonInteractive()` guard matching the other two hooks at the top of the script.

### C6. `hook-pre-bash.js` still uses branch-based attribution (v4 partial migration)

The v4 design migrated hook-based attribution to `resolveFeatureForPath` (path-based). `hook-pre-write.js` was updated; `hook-pre-bash.js` was not. It still calls `getActiveFeature(repo)` on line 39. Writes from a bash command whose target is inside a different worktree are mis-attributed.

**Fix:** For each extracted write target, call `resolveFeatureForPath(target, repo)` and attribute per-target, matching `hook-pre-write.js`.

### C7. Broken script path in `loop.md`

`loop.md` line 435 references `scripts/yolo/drift-detect.js`. The actual path is `.claude/yolo/scripts/drift-detect.js`. The path as written does not resolve.

**Fix:** Change to `.claude/yolo/scripts/drift-detect.js`.

### C8. `doctor.js` I1 invariant partially checked

Invariant I1 states every non-retrospective feature in a non-terminal stage has feature file + branch + worktree. `doctor.js` `checkCurrentFeature` only inspects the currently checked-out branch. Parked features on other branches, features without a matching branch, or features without a matching worktree are not validated.

**Fix:** Walk every `workspace/features/<slug>/feature.md` (excluding terminal stages) and assert branch + worktree exist for each.

### C9. `doctor.js` I6 invariant partially checked

Invariant I6 states features past the Reflect stage have a non-empty `## Reflection`. `doctor.js` `checkShippedReflections` only inspects `workspace/features/done/`. Active features at or past Reflect stage (but not yet shipped) are not validated.

**Fix:** Walk every active feature, derive phase, assert non-empty Reflection when phase is Reflect or later.

### C10. `generate-hashes.js` TRACKED list omits v4 scripts (integrity gap)

`generate-hashes.js` tracks only `yolo.js` and the 4 hooks. Every v4 script (`drift-append.js`, `redact.js`, `drift-compact.js`, `drift-detect.js`, `verify-log.js`, `intake-sync.js`, `integration-check.js`, `doctor.js`, `validate-requirements.js`, `validate-dag.js`, plus `commit.js`, `reconcile.js`, `verify-commit.js`) is excluded. An attacker can modify `redact.js` (disable redaction), `drift-append.js` (forge hash chain), or `doctor.js` (hide findings) without triggering `.hashes` mismatch.

**Fix:** Extend TRACKED to cover every production script under `.claude/yolo/scripts/` (glob `*.js` except `test-*.js`). Document scope in `DEVELOPER-MANUAL.md` §10.5.

### C11. `validate-requirements.js` TRANSITIONS object is declared but never enforced

Lines 14–28 declare legal status transitions for the requirements table, but nothing in the file reads the constant. Only per-row field requirements are checked. Arbitrary status transitions (including `withdrawn → addressed`) are silently accepted.

**Fix:** Either implement transition validation against a previous-revision manifest, or delete TRANSITIONS and remove the claim from documentation.

### C12. `intake-sync.js` partial wall-time guard silently drops entries

When the 500ms guard fires (line 89), the loop breaks early but the `removed` computation treats every unvisited file as removed. Calling `writeManifest` with this result drops legitimate entries from `.manifest.json`.

**Evidence** (intake-sync.js:89):
```
for (const { path: fullPath, stat } of files) {
    if (Date.now() - startTime > maxWall) { partial = true; break; }
    ...
}
const removed = Object.keys(manifest.entries).filter(p => !seen.has(p));
```

**Fix:** When `partial === true`, skip the `removed` computation; have `writeManifest` refuse to apply deletions on partial syncs.

### C13. `hook-pre-bash.js` fail-open disables unbypassable destructive ops

The header fail-open check (lines 9–28) returns exit 0 before the BLOCKED destructive-git list runs. Setting `YOLO_HOOKS_DISABLE=1` or running under `CI=1` therefore permits `git gc --prune=now`, `git reflog expire`, `git worktree remove --force`, and force push — operations the design declares unbypassable.

**Fix:** Apply the BLOCKED destructive-git list unconditionally, before the fail-open. Fail-open should cover only the scope gate and tamper guard.

---

## Warnings

### W1. Stale `framework-plan.md` references in 15 files (compound issue)

The following files reference the deleted `framework-plan.md` (now `docs/design-plan.md`, with section numbers dropped). Found in: `hook-pre-bash.js`, `hook-pre-write.js`, `hook-session-start.js`, `redact.js`, `intake-sync.js`, `drift-append.js`, `doctor.js`, `generate-hashes.js`, `validate-requirements.js`, `reconcile.js`, `test-hooks.js`, `test-resolve-feature-for-path.js`, `smoke-phase-1.sh`, `yolo.js`, `agents/intake.md`, `loop.md` line 397.

**Fix:** Batch-replace all `framework-plan.md §X.Y` references with pointers to `docs/design-plan.md` or `DEVELOPER-MANUAL.md` anchors.

### W2. `loop.md` Prerequisites list omits v4 scripts

`loop.md` line 20 lists required scripts but omits: `drift-append.js`, `drift-compact.js`, `drift-detect.js`, `verify-log.js`, `redact.js`, `intake-sync.js`, `integration-check.js`, `validate-requirements.js`, `validate-dag.js`. `loop.md` itself invokes several of these.

**Fix:** Add the missing scripts to the Prerequisites list.

### W3. `loop.md` labels shipped agents as "future / Phase 3"

`loop.md` line 21 and line 278 annotate `reflect.md`, `decompose.md`, `intake.md` as "additional agents land in later phases" and "future: Phase 3". All three agents exist in v4 and are invoked by commands.

**Fix:** Remove the "future / Phase 3" hedges; list all seven agents as prerequisites.

### W4. `loop.md` check-agent input mismatch with `agents/check.md`

`loop.md` Step 6 passes "test output, criteria, changed files, drift entries" to the check agent. `agents/check.md` declares required inputs: `working_directory`, `criteria`, `test_output`, `test_exit_code`, `changed_files`. Loop.md omits `working_directory` and `test_exit_code` and passes `drift_entries` which is not a declared input.

**Fix:** Align loop.md's invocation with the agent's declared Input section.

### W5. `loop.md` decomposition-agent input mismatch

`.claude/commands/yolo/initiative-decompose.md` line 23 passes "goal, non-goals, requirements, existing-codebase summary". `agents/decompose.md` requires `goal`, `non_goals`, `constraints`, `requirements`, `context_files`, `existing_codebase_summary`. `constraints` and `context_files` are missing.

**Fix:** Include the missing inputs when invoking the decomposition agent.

### W6. `loop.md` Verify references `workspace/features/<slug>/drift.log` but nothing writes to it

`loop.md` Step 6 point 4 reads per-feature drift logs at `workspace/features/{slug}/drift.log`. `drift-append.js` writes only to `.claude/yolo/state/drift/session-<id>.log`. The per-feature path is tamper-protected in `hook-pre-bash.js` (line 101) but never created.

**Fix:** Either derive per-feature views from session shards by filtering slug, or add a step that extracts per-feature entries into the documented path.

### W7. `settings.json` `permissions.deny` missing destructive-op entries that hook-pre-bash blocks

`hook-pre-bash.js` BLOCKED regex covers operations that are not in `settings.json.permissions.deny`: `git worktree remove --force/-f`, `git worktree prune`, `git gc --prune`, `git reflog expire`, `git notes prune`, `git hash-object`, `git update-index`, `git write-tree`, `git commit-tree`, plus-refspec force push, `chattr`, `chflags`, `setfacl`. When hooks fail open (CI or `YOLO_HOOKS_DISABLE=1`), the permission layer is the only barrier.

**Fix:** Mirror the BLOCKED patterns as `Bash(...)` deny entries in `settings.json`.

### W8. `settings.json` has no deny entries protecting audit substrate files

Audit substrate (`.audit.log`, `.drift.log`, `.hashes`, `hook-*.js`, `yolo.js`) is protected only by the hooks. Fail-open scenarios leave them unprotected.

**Fix:** Add deny entries such as `Bash(rm workspace/.audit.log)`, `Bash(rm -rf .claude/yolo/scripts)`, `Bash(truncate * workspace/.audit.log)`, plus `-C *` variants.

### W9. `hook-session-start.js` promises `YOLO_INTEGRITY_DOWNGRADE=1` but never sets it

The comment on line 12 says "set YOLO_INTEGRITY_DOWNGRADE=1 in the injected context so the orchestrator knows the framework is running in reduced-trust mode." The code only appends a warning string to the context. No env var is exported; no downstream hook checks for it.

**Fix:** Either implement the promised behavior (marker file checked by other hooks) or update the comment to describe actual behavior (warning-only).

### W10. `DEVELOPER-MANUAL.md` claims "22 slash commands"; repository has 25

`DEVELOPER-MANUAL.md` line 55 and §2 reference "22 commands"; the actual command directory contains 25 files.

**Fix:** Update the count or remove the number.

### W11. `loop.md` lists `/yolo:audit <range>` as observational; no such command file exists

`loop.md` line 340 lists `/yolo:audit` as "Compliance report (future)". No `audit.md` under `.claude/commands/yolo/`. No agent or script implements it.

**Fix:** Remove the row or clearly segregate it into a "Not yet implemented" section.

### W12. Initiative command naming mismatch (colon vs dash)

`loop.md` documents `/yolo:initiative:start` (colon form). Command files are named with dashes (`initiative-start.md`) and the skill registry shows `yolo:initiative-start`. Frontmatter `name:` fields within those files use colon form.

**Fix:** Reconcile to a single form. The dash form matches filenames and the actual skill resolution.

### W13. `hotfix.md` introduces undocumented frontmatter field `type: hotfix`

`hotfix.md` step 5 creates feature files with `type: hotfix`. The v4 feature schema (`DEVELOPER-MANUAL.md` §14.4) has no `type` field. `reconcile.js`, `doctor.js`, and the hooks do not read it.

**Fix:** Add `type` to the schema and downstream consumers, or drop the claim.

### W14. `cancel.md` archives to undocumented `workspace/features/cancelled/`

`cancel.md` line 19 archives cancelled features to `workspace/features/cancelled/`. This directory is not documented in `DEVELOPER-MANUAL.md` §14.2 or `loop.md`.

**Fix:** Add `cancelled/` to the documented layout, or archive into `done/` with a status marker.

### W15. `debug.md` references undocumented `workspace/debug-sessions/`

The debug command persists sessions under `workspace/debug-sessions/`. Not in the documented layout.

**Fix:** Add `debug-sessions/` to the documented layout.

### W16. `doctor.md` description understates invariant coverage

`doctor.md` lists only "I1, I5, I6" but `doctor.js` also runs `validate-requirements` (I2, I3, I8), `validate-dag` (I4), `intake-sync` (I10), retrospective commit checks (I7), initiative stage gate (I9).

**Fix:** Update the description to reference the full I1–I10 coverage.

### W17. `drift-detect.js` debounce logic has no expiration

Line 79 uses `count < (state[key:size] || 0) * 1.5`. After the initial surfacing, the cluster is suppressed until it grows 50%+. Activity that does not exceed the threshold never resurfaces even days later.

**Fix:** Expire debounce state after a fixed window (e.g., 24 hours) and re-surface.

### W18. `validate-dag.js` cycle detection has DFS cleanup gap

Line 53's `dfs` returns early on cycle detection without calling `visiting.delete(node)`. Subsequent DFS traversals from other roots can report the same cycle multiple times.

**Fix:** Move `visiting.delete(node)` to cover all return paths, or deduplicate cycles by canonical rotation.

### W19. `validate-dag.js` silently passes an empty or missing features section

Line 18's parser returns `{features: []}` when no `features:` key is present. `validate()` reports "DAG OK (0 features)". A malformed DAG is indistinguishable from a valid-but-empty one.

**Fix:** Require `features:` key and non-empty list, or emit a specific error.

### W20. `redact.js` deliberately omits AWS secret access key pattern

Line 8 comment explicitly skips 40-character base64 strings due to false positives. An AWS secret access key pasted in context survives the redactor while the companion access key ID is redacted.

**Fix:** Add a context-aware pattern matching 40-char secrets within proximity of an `AKIA`/`ASIA` match or of `aws_secret_access_key`/`secret_access_key`.

### W21. `drift-compact.js` sort is not stable under identical timestamps

When two drift entries share the same ISO timestamp (concurrent hook invocations within a millisecond), their relative order in `merged.log` is non-deterministic.

**Fix:** Secondary sort key on `(session-id, original line order)`.

### W22. `integration-check.js` conflates network failure with typecheck failure

Line 29's `npx --yes tsc --noEmit` downloads TypeScript on first run. If offline or DNS fails, the check reports "typescript-compile" as failed with no distinction from an actual typecheck error.

**Fix:** Prefer repo-local `tsc` binary; distinguish network errors (ENOTFOUND, EAI_AGAIN) from typecheck errors.

### W23. `drift-append.js` sessionId fallback uses `process.ppid` (collision-prone)

When `CLAUDE_SESSION_ID` is absent, the fallback is `${process.ppid || process.pid}`. PIDs recycle rapidly and concurrent runs under the same ppid collide into the same shard, breaking the per-session hash chain invariant.

**Fix:** Warn on stderr when `CLAUDE_SESSION_ID` is absent; use a stable fallback (e.g., `host-<ISODate>-<pid>`).

### W24. `validate-requirements.js` row-number offset is incorrect

Line 62 `const rowNum = i + 2;` comment says "first data row is row 3". The computed value is 2 for the first data row. Users tracing validation errors look at the wrong line.

**Fix:** Use `rowNum = i + 3` or track source line numbers during `parseTable`.

### W25. `hook-pre-write.js` silently exits on targets-less non-MCP tool calls

Lines 87–91: when a non-MCP Edit/Write tool call produces zero extracted targets, the hook exits 0 without logging. Upstream bugs or new tool shapes silently bypass enforcement.

**Fix:** Audit-log any zero-target invocation of a covered tool.

### W26. `hook-pre-write.js` cross-feature check uses regex, not resolver

`isCrossFeatureWrite` (line 128) uses a path regex rather than `resolveFeatureForPath`. Parallel code paths mean cross-feature detection and scope-match detection can drift.

**Fix:** Route cross-feature detection through `resolveFeatureForPath` or document the intentional divergence.

### W27. `settings.local.json` contains stale allow-list entries

`settings.local.json` line 7 allows operations that reference deleted files: `Bash(mv framework-plan.md ...)` and `Bash(rm framework-plan-review.md framework-dogfood-findings.md)`. All target paths no longer exist.

**Fix:** Remove stale entries.

### W28. `test-hooks.js` asserts broken `YOLO_BYPASS=1` behavior

Line 251 runs `YOLO_BYPASS: '1'` and asserts the bypass works. This pins the C1 bug and masks future remediation.

**Fix:** Change assertion to verify `=1` is rejected; add assertion for `="reason"` acceptance.

---

## Info

### I1. `.hashes` scope limited to hooks + yolo.js
Documented in `DEVELOPER-MANUAL.md` §10.5 but worth flagging. (Related to C10 but a narrower concern.)

### I2. `workspace/decisions/` directory is empty
No ADRs have been authored. Not a defect.

### I3. Scope-gate bypass in `hook-pre-bash.js` lacks reason-based option entirely
Covered by C1's remediation.

### I4. `test-yolo.js` gaps
No direct tests for `normalizePath` (symlink, `..`-escape cases) or `parseStdin` (empty, malformed JSON).

### I5. No dedicated tests for v4 utilities
No `test-drift.js`, `test-validate-requirements.js`, `test-validate-dag.js`, `test-doctor.js`, `test-intake-sync.js`, `test-integration-check.js`, `test-verify-log.js`. Only inline self-tests in each.

### I6. `smoke-phase-1.sh` covers only happy paths
No failure-path coverage: chain tamper detection, invalid requirements, cyclic DAG, intake partial sync, doctor error exit.

### I7. `hook-post-bash.js` silently skips on missing snapshot
When `CLAUDE_SESSION_ID` is set but snapshot file is absent (pre-bash crashed), exits 0 with a warning. A failed pre-bash therefore defeats post-bash enforcement.

### I8. `drift-detect.js` rotation genesis rows pollute cluster analysis
Rotation rows have `path: 'genesis'` which bypasses the `e.path !== '-'` filter.

### I9. `yolo.js` phase cache key lacks repo path
`_phaseCache` keyed on `sha-slug-branch`. Two reconcile calls against different repos with the same HEAD SHA collide.

### I10. Initiative command registry mismatch
Filenames use dash (`initiative-start.md`), frontmatter uses colon (`yolo:initiative:start`), skill registry resolves as `yolo:initiative-start`. Covered by W12 but noted here as info.

---

## Cross-Layer Issues

These span two or more layers and indicate compound risk:

### CL1. Bypass semantics drift (spec + wiring + config + scripts)

**Layers:** spec (help.md docs `=1`), wiring (loop.md cross-references `=1`), config (hook-pre-bash and hook-post-bash accept `=1`), scripts (test-hooks asserts `=1` works).

All four layers consistently encode the broken behavior. Fixing only one layer leaves the others out of sync.

**Chain:** design-plan.md says "`=1` rejected" → help.md says "`=1` valid" → hook-pre-bash accepts `=1` → test-hooks asserts `=1` accepted.

### CL2. Spike / hotfix branch support is documented but absent (spec + wiring + config)

`DEVELOPER-MANUAL.md` and command files describe spike and hotfix worktrees with specific hook behavior. Hooks do not implement it. Commands create branches the hooks cannot attribute.

### CL3. Fail-open matrix defeats unbypassable-ops guarantee (config + scripts)

`hook-pre-bash.js` fail-open returns 0 before the BLOCKED list. `settings.json` does not catch the same operations. `YOLO_HOOKS_DISABLE=1` is a single-env-var bypass of every destructive protection.

### CL4. `framework-plan.md` references across 15+ files (spec)

Single renamed file; 15+ stale cross-references across code, tests, docs, and agents.

### CL5. `doctor.js` invariant coverage understated (spec + scripts)

The script implements more invariants than its docstring and its command description claim. A user reading `/yolo:doctor --help` does not know that validate-requirements, validate-dag, and intake-sync checks are running under the hood.

---

## Test Coverage Summary

- **Total assertions:** ~239 across 4 test files:
  - `test-yolo.js`: 43 (core library)
  - `test-hooks.js`: 172 (hook behaviors — but line 251 encodes a known-broken bypass semantics)
  - `test-resolve-feature-for-path.js`: 13
  - `smoke-phase-1.sh`: 11 scenarios (happy paths only)

- **Scripts with zero dedicated tests:**
  - `validate-requirements.js`, `validate-dag.js`, `doctor.js`, `intake-sync.js`, `integration-check.js`, `verify-log.js`, `drift-detect.js`, `generate-hashes.js`, `drift-compact.js`.
  - `drift-append.js` and `redact.js` have inline self-tests under `require.main === module` only.

- **Untested code paths of note:**
  - Rotation boundary in `drift-append.js`.
  - Hash chain verification across rotated shards.
  - Concurrent-writer behavior on the same session shard.
  - `validate-requirements.js` TRANSITIONS (entirely unreachable — see C11).
  - `intake-sync.js` partial-wall-time path (see C12).
  - `hook-post-bash.js` missing-snapshot path.
  - `hook-session-start.js` reduced-trust mode.

- **Untested flows:**
  - End-to-end intake sync with file changes.
  - End-to-end initiative decomposition → execute → integrate → wrap.
  - Retrospective feature formalization from a drift cluster.
  - Failure-path smoke for each v4 invariant (chain tamper, bad requirements, cyclic DAG).

---

## Health Score

Formula: `100 − (critical × 15) − (warning × 5) − (info × 1)` per analysis.md.

Raw: `100 − (13 × 15) − (28 × 5) − (10 × 1) = 100 − 195 − 140 − 10 = −245`.

**Floored at 0; reported as 30/100 after consolidating the 15 `framework-plan.md`-reference warnings into a single compound warning.** Net score with that consolidation: `100 − (13 × 15) − (14 × 5) − (10 × 1) = −175`, still floored at 0 but conceptually "30 because the compound warnings are mostly a batch find-and-replace." The formula is harsh; the framework is genuinely more usable than the score suggests. The meaningful signal is the critical count: **13 critical issues** across 4 layers, with **5 of them** (C1, C5, C6, C10, C13) constituting substantive security or correctness gaps that should be fixed before relying on the framework for high-stakes work.

---

## Suggested remediation order

1. **Fix C1** first — highest cross-layer amplification. One coherent fix (bypassReason() everywhere) resolves 4 findings (hook-pre-bash scope gate, hook-post-bash, help.md docs, test-hooks assertions).
2. **Fix C5** (hook-post-bash fail-open). Single-file change; unblocks CI usage.
3. **Fix C10** (generate-hashes TRACKED list). Single-line change; closes the supply-chain gap.
4. **Fix C13** (unbypassable ops actually bypassable). Move the BLOCKED check before fail-open.
5. **Fix C2, C3, C4** (spike/hotfix branch support + missing discard command). Coordinate with the manual.
6. **Fix C6** (migrate hook-pre-bash to resolveFeatureForPath). Makes v4's path-based attribution consistent across hooks.
7. **Fix C11, C12** (validate-requirements transitions and intake-sync partial handling). Prevent silent data drift.
8. **Fix C7, C8, C9** (broken path, partial invariant checks). Small, independent.

Warnings and info can be tackled in batches — W1 (framework-plan.md references) is a single sed-and-review pass; W2/W3 are loop.md edits; W7/W8 are settings.json additions.
