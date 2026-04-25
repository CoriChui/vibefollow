---
name: yolo:plan
description: Transition to the Plan stage. Writes the ## Plan section and validates it via validate-plan.js.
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
Execute the Plan stage on the active feature per `.claude/yolo/loop.md` §"Step 4".
</objective>

<process>

1. Verify active feature is in Design or Plan.
2. Write the `## Plan` section using the format in loop.md (numbered tasks, each with title, ≥20 word description, files, test annotation, dependencies).
3. Run `node .claude/yolo/scripts/validate-plan.js <feature_file>`. On failure, read errors, fix, retry.
4. Propose transition to Implement per loop.md.

</process>
