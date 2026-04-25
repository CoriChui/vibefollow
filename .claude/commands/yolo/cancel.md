---
name: yolo:cancel
description: Cancel the active feature. WIP-commit any work in progress and archive the feature file to workspace/features/cancelled/.
argument-hint: ""
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
---

<objective>
Cancel the active feature.
</objective>

<process>

1. Verify active feature.
2. Ask confirmation: "Cancel feature `<slug>`? This creates a WIP commit and archives the feature file. Options: (a) cancel (irreversible at framework level), (b) park instead, (c) abort."
3. On confirmation: WIP-commit, archive `feature.md` to `workspace/features/cancelled/<slug>/` (create if missing), keep the branch and worktree for manual cleanup.
4. Confirm: "Feature `<slug>` cancelled. Branch preserved for manual cleanup."

</process>
