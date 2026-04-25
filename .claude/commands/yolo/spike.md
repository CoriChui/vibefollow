---
name: yolo:spike
description: Create a throwaway spike worktree for exploration. No plan, no Verify, no Ship. Spikes are discarded or cherry-picked into proper features later.
argument-hint: "<slug>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
---

<objective>
Create an exploratory spike worktree for risk-taking without framework overhead.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Slugify $ARGUMENTS.
2. Create branch off main: `git branch spike/<slug> main`.
3. Create worktree: `git worktree add .git/yolo/worktrees/spike-<slug> spike/<slug>`.
4. Do NOT create a feature.md file. Spikes are formless by design.
5. Hooks detect the `spike/` branch prefix and skip scope enforcement (advisory logging only).
6. When finished: user runs `/yolo:spike:discard <slug>` to throw away OR manually cherry-picks commits into a proper feature.

</process>
