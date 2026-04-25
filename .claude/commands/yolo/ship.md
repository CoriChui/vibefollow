---
name: yolo:ship
description: Ship the active feature. Requires non-empty ## Reflection section. Merges, moves feature to done/, and removes worktree.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - AskUserQuestion
---

<objective>
Execute the Ship stage on the active feature per `.claude/yolo/loop.md` §"Step 8".
</objective>

<process>

1. Read `## Verification`. If not `passed: true`, warn the user and require explicit confirmation.
2. Read `## Reflection`. If empty, refuse: "Reflection required before Ship. Use `/yolo:reflect` first."
3. Final reconcile: `node .claude/yolo/scripts/reconcile.js <feature_file> <branch> --apply --repo <worktree>`.
4. Show summary: changed files, test results, criteria status.
5. Propose merge strategy per loop.md (squash / merge commit / PR / keep branch).
6. On confirmation, execute merge, move feature to `workspace/features/done/`, remove worktree (unless keep-branch chosen).

</process>
