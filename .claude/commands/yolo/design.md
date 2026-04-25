---
name: yolo:design
description: Transition to the Design stage. Produces the ## Approach section and any decision records.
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
Execute the Design stage on the active feature per `.claude/yolo/loop.md` §"Step 3".
</objective>

<process>

1. Verify active feature is in Discover or earlier.
2. If feature is larger, propose spawning the research agent (read `.claude/yolo/agents/research.md`).
3. Write `## Approach` section with the high-level approach.
4. Record non-obvious decisions as ADRs under `workspace/decisions/`.
5. Propose transition to Plan per loop.md.

</process>
