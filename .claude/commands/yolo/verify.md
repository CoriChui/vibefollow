---
name: yolo:verify
description: Transition to Verify. Runs tests, check agent against criteria, and drift review. Produces the ## Verification section.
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
Execute the Verify stage on the active feature per `.claude/yolo/loop.md` §"Step 6".
</objective>

<process>

1. Run tests: `node .claude/yolo/scripts/run-tests.js <feature_file> --repo <worktree>`.
2. Collect changed files.
3. Read `## Criteria` from feature file.
4. Read per-feature drift log (Phase 2).
5. Spawn check agent (read `.claude/yolo/agents/check.md`) with test output, criteria, changed files, drift entries.
6. Write `## Verification` section with agent output.
7. Propose next step per loop.md based on pass/fail.

</process>
