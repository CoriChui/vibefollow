---
name: yolo:hotfix
description: Create a hotfix branch off main for urgent unrelated work while a feature is active. Parks the current feature; hotfix ships independently.
argument-hint: "<slug>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - AskUserQuestion
  - Task
---

<objective>
Create a hotfix worktree off main for urgent work that must ship independently of the current feature.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. If there is an active feature, propose parking it first (run `/yolo:park` flow).
2. Slugify the description from $ARGUMENTS.
3. Create branch off main: `git branch hotfix/<slug> main` (not off the current feature branch).
4. Create worktree: `git worktree add .git/yolo/worktrees/hotfix-<slug> hotfix/<slug>`.
5. Create minimal feature file marking `type: hotfix` in frontmatter.
6. Enter Discover stage per loop.md; propose a fast path through Plan → Implement → Verify → Ship.
7. After Ship, propose resuming the parked feature.

</process>
