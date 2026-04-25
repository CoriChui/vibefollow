---
name: yolo:initiative:integrate
description: Run cross-feature integration check on a shipped initiative. Verifies shared contracts hold across all merged features.
argument-hint: ""
allowed-tools:
  - Read
  - Bash
---

<objective>
Verify cross-feature contracts on the active initiative per `.claude/yolo/loop.md` §"Initiative lifecycle" §"Integrate".
</objective>

<process>

1. Verify the initiative has all features shipped (all feature files in `workspace/features/done/`).
2. Run `node .claude/yolo/scripts/integration-check.js <initiative-slug> --repo .`.
3. On success: propose transition to Wrap.
4. On failure: show specific failures; propose (a) add a fix-feature to the DAG and return to Execute, (b) manually address outside framework, (c) park.

</process>
