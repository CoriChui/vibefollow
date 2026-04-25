---
name: yolo:reflect
description: Transition to Reflect. Writes a 2–3 sentence retrospective to the ## Reflection section. Required before Ship.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - AskUserQuestion
  - Task
---

<objective>
Execute the Reflect stage on the active feature per `.claude/yolo/loop.md` §"Step 7".
</objective>

<process>

1. Verify Verify has passed (or user explicitly accepted partial).
2. Spawn reflect agent (read `.claude/yolo/agents/reflect.md`, Phase 3). Two or three sentences on what worked, what didn't, and what to carry forward.
3. Write `## Reflection` section.
4. Propose transition to Ship per loop.md.

**Gate:** Ship refuses with empty Reflection. Do not skip this step.

</process>
