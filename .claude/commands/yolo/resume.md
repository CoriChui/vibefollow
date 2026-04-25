---
name: yolo:resume
description: Resume a parked or in-progress feature. With no argument, resume the only in-progress feature; with ambiguity, asks which one.
argument-hint: "[slug]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - AskUserQuestion
  - Task
---

<objective>
Resume work on a feature per `.claude/yolo/loop.md` §"Resuming a feature".
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. If argument provided: use that slug. Otherwise scan `workspace/features/*/feature.md` (exclude `done/`). If one: use it. If many: ask via AskUserQuestion. If none: "No features in progress."
2. Read `feature.md` — extract goal, branch, worktree.
3. Verify worktree exists; recreate if missing: `git worktree add <worktree> <branch>`.
4. Check for `[wip]` HEAD commit: `git -C <worktree> log -1 --oneline | grep -F '[wip]'`. If found: `git -C <worktree> reset HEAD~1`.
5. Reconcile: `node .claude/yolo/scripts/reconcile.js <feature_file> <branch> --apply --repo <worktree>`.
6. Parse "Current Step" from reconcile output and jump to the corresponding step per loop.md.
7. Show status: "Feature `<slug>` — resuming at <step>. <N>/<M> tasks done."
8. Propose next action.

</process>
