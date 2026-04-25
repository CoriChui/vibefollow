---
name: yolo:implement
description: Transition to Implement. Runs the TDD execute loop for each task in dependency order. Requires a validated plan.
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
Execute the Implement stage on the active feature per `.claude/yolo/loop.md` §"Step 5".
</objective>

<process>

1. Verify plan exists and passes `validate-plan.js`.
2. For each task in dependency order:
   - Record pre-execute HEAD snapshot.
   - Spawn execute agent with task details (read `.claude/yolo/agents/execute.md`).
   - Verify HEAD unchanged by agent (mutation guard).
   - Run task-specific verification test.
   - Commit via `commit.js task <N>`.
   - Verify via `verify-commit.js task-<N>`.
   - Reconcile.
3. On completion, propose transition to Verify per loop.md.

</process>
