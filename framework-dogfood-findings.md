# Dogfood Findings — 2026-04-23 (aborted)

Short record of the friction surfaced before the dogfood was aborted. To be folded into Phase 1.1 or Phase 2 work.

## Summary

Attempted to run feature "shared-types" through the new Phase 1 loop. Aborted at `/yolo:start` equivalent due to a framework bootstrap assumption that is not currently satisfied.

## Findings

### F1 (blocker for any dogfood): No commits on main

The ai-followups repo has zero commits. `git worktree add -b feature/<slug>` infers `--orphan` in this case, producing a disconnected branch that cannot merge cleanly and breaks `reconcile.js` (which walks commit history).

**Fix ideas:**
- `doctor.js` should detect and warn: `git rev-list --count HEAD 2>/dev/null` returns 0 or fails.
- `start.md` command should pre-check and refuse with a clear message pointing at the seed commit step.
- `loop.md` "Prerequisites" section should explicitly include "at least one commit on main".

**Priority:** Medium. First-time repo use is an edge case, but it fails badly when it happens.

### F2 (observation): Worktree path inside `.git/` works

`.git/yolo/worktrees/<slug>/` created without issue. Path-based attribution should work once a feature file exists there. Not tested end-to-end because of F1.

### F3 (observation): `git worktree remove` without `--force` is allowed

The deny list correctly blocks `--force` variant. Non-force remove worked without bypass. Good.

### F4 (potential): Bypass with reason was accepted on branch delete

`YOLO_BYPASS="cleanup orphan branch from aborted dogfood" git branch -D feature/shared-types` was attempted. The command itself errored because the branch did not exist (which is informative), but the bypass logic path was exercised cleanly — no spurious rejection.

## Fixes to schedule

Add to the top of Phase 2 or as a small Phase 1.1 patch:

1. **`doctor.js`: add `checkBootstrap()` check.** Verifies:
   - `git rev-list --count HEAD >= 1` (main has commits)
   - `.gitignore` exists and excludes `node_modules`
   - Required directories exist or can be created

2. **`start.md` command: pre-check guard.** Before `git worktree add`, check main commit count. If zero, refuse and propose the seed commit flow as the recommendation.

3. **`loop.md`: update Prerequisites section** to explicitly require at least one commit on main.

4. **`smoke-phase-1.sh`: add a test case for the empty-repo guard.** Confirms the new pre-check fires.

These are small additions, perhaps 30 minutes total, and can be folded into Phase 2's opening work.
