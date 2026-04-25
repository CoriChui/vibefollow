---
name: yolo:start
description: Create a new feature. Enters the Discover stage. Pass the description as the argument. If the user already has an active feature, propose parking it first.
argument-hint: "<description>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - AskUserQuestion
  - Task
---

<objective>
Create a new feature: slugify the description, create `workspace/features/<slug>/feature.md`, create `.git/yolo/worktrees/<slug>/` worktree on branch `feature/<slug>`, and enter the Discover stage.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Read `.claude/yolo/loop.md` §"Starting a feature" §"Step 1".
2. **Bootstrap pre-check:** run `git rev-list --count HEAD`. If zero or empty, refuse: "main has no commits. Make a seed commit first (stage current files, `git commit -m 'seed'`). I can help with the seed commit if you confirm."
3. Check if user has an active feature (via `getActiveFeature`). If yes, propose parking it via `/yolo:park` before starting a new one.
4. Execute Step 1 per loop.md: slugify, create feature file with frontmatter, create worktree.
4. Enter the Discover stage per loop.md §"Step 2".
5. Follow User Interaction Rules (loop.md): propose Discover next action with recommendation; wait for confirmation.

</process>
