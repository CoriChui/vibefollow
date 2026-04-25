---
name: yolo:drift
description: Show the drift log — edits outside any active feature's plan that the hook captured. Use to review drift between features or to formalize drift clusters as retrospective features.
argument-hint: "[--last N]"
allowed-tools:
  - Bash
  - Read
---

<objective>
Show the drift log: the merged, chain-verified trail of edits that fell outside active feature plans.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Run `node .claude/yolo/scripts/drift-compact.js` to produce the merged log.
2. Run `node .claude/yolo/scripts/verify-log.js` to check chain integrity; if breaks are reported, surface them first.
3. Read `.claude/yolo/state/drift/merged.log`.
4. If `$ARGUMENTS` contains `--last N`, show the last N lines. Otherwise show the last 50.
5. Display as a simple table: timestamp, feature, tool, path, summary. Omit the sid and hash columns from the display.
6. If any clusters are visible (5+ consecutive entries sharing a path prefix), note them and offer to formalize as a retrospective feature.

</process>
