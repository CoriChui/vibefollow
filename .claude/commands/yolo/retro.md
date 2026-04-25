---
name: yolo:retro
description: Show recent feature reflections across active and shipped features. Useful for carrying forward lessons between features.
argument-hint: "[--last N]"
allowed-tools:
  - Bash
  - Read
  - Glob
---

<objective>
Show the ## Reflection section from the N most recently shipped or in-progress features.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Parse `--last N` from $ARGUMENTS; default N=5.
2. Collect feature directories from:
   - `workspace/features/done/*/feature.md` (shipped features)
   - `workspace/features/*/feature.md` excluding `done/` (in-progress features with a Reflection)
3. Sort by modification time, newest first.
4. For each, extract:
   - Feature slug (directory name)
   - Status (shipped if under `done/`, else in-progress)
   - Retrospective flag (from `retrospective:` frontmatter)
   - `## Reflection` section body
5. Skip features with empty Reflection.
6. Display as a simple list, newest first:
   ```
   feature/<slug> — shipped 2026-04-20 · retrospective=false
     What worked: ...
     What didn't work: ...
     Carry forward: ...
   ```
7. If no reflections exist, say so: "No reflections yet. Ship a feature to produce one."

</process>
