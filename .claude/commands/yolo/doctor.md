---
name: yolo:doctor
description: Use when you want to verify framework state integrity. Runs health checks across all YOLO state stores and reports inconsistencies. Useful after context resets, suspicious behavior, or before shipping a feature.
argument-hint: ""
allowed-tools:
  - Bash
---

<objective>
Run the framework health check (`scripts/doctor.js`) and show the results.
Reports: current feature state consistency (I1), worktree consistency, stale branches,
drift log shard health (I5), shipped-feature reflection gate (I6), and hook integrity.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Run: `node .claude/yolo/scripts/doctor.js`
2. Display the full output to the user.
3. If the exit code is 0 (all green), report success in one line.
4. If warnings exist (exit 1), summarize and suggest the most important issue to investigate first.
5. If errors exist (exit 2), the framework state is inconsistent. Recommend concrete fixes based on the error messages.

The doctor's output is self-explanatory and does not require interpretation beyond surfacing it.

</process>
