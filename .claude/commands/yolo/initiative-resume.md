---
name: yolo:initiative:resume
description: Resume a paused initiative. All parked features become individually resumable.
argument-hint: "[slug]"
allowed-tools:
  - Read
  - Bash
  - Glob
  - AskUserQuestion
---

<objective>
Resume a paused initiative.
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Identify the paused initiative (from argument, or scan `workspace/initiatives/*/initiative.md` for `stage: paused`).
2. Read the DAG and show in-flight features.
3. Mark the initiative as resumed in frontmatter.
4. Propose which feature to resume first (one that is unblocked: no pending dependencies).
5. On confirmation, run `/yolo:resume <feature-slug>` flow.

</process>
