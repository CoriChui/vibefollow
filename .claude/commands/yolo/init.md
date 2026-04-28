---
name: yolo:init
description: Initialize YOLO in current project
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - AskUserQuestion
---

<objective>
Initialize YOLO framework in the current project. Creates `workspace/` structure and initial state.
</objective>

<execution_context>
Read `.claude/yolo/workflows/init.md` for the workflow.

Note on mode flags: `/yolo:init` does NOT accept `--auto`/`--interactive`/`--yes` mode flags. Init is intentionally interactive-only — it must prompt the user before scaffolding `workspace/` (a destructive-adjacent operation that adds files to the repo and edits `.gitignore`) and before any repair operation that touches an existing `workspace/`. Automation pipelines should run `/yolo:init` once during project setup with a human at the keyboard, not unattended.
</execution_context>

<context>
Arguments: $ARGUMENTS
</context>

<process>
Follow `.claude/yolo/workflows/init.md`.
</process>
