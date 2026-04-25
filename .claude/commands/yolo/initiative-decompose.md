---
name: yolo:initiative:decompose
description: Run the decomposition agent on the active initiative. Produces a feature DAG for user approval.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Task
  - AskUserQuestion
---

<objective>
Decompose the active initiative into a feature DAG. See `.claude/yolo/loop.md` §"Initiative lifecycle".
</objective>

<process>

1. Verify an active initiative at `workspace/initiatives/<slug>/initiative.md`.
2. Read goal, non-goals, requirements.
3. If `intake/` exists and has changes (per `intake-sync.js`), propose running the intake agent first.
4. Spawn the decomposition agent (read `.claude/yolo/agents/decompose.md`) with goal, non-goals, requirements, existing-codebase summary.
5. Write the returned DAG to `workspace/initiatives/<slug>/dag.yml`.
6. Run `node .claude/yolo/scripts/validate-dag.js workspace/initiatives/<slug>/dag.yml --requirements workspace/initiatives/<slug>/requirements.md` if requirements.md exists.
7. On validation failure: show errors; propose (a) re-run decomposition with hint, (b) edit DAG manually, (c) park.
8. On validation pass: show DAG to user; propose (a) approve and enter Execute, (b) adjust, (c) park.

</process>
