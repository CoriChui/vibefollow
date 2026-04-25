---
name: yolo:discover
description: Begin or resume the Discover stage of the active feature. Produces or extends the ## Context section.
argument-hint: ""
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
Execute the Discover stage on the active feature per `.claude/yolo/loop.md` §"Step 2".
</objective>

<process>

1. Verify there is an active feature. If not, error: "No active feature. Use `/yolo:start <description>` first."
2. Read relevant source material to understand the problem, current state, and gaps.
3. Write or extend the `## Context` section in `feature.md`.
4. Propose transition to Design per loop.md's proposal template.

</process>
