---
name: yolo:release
description: Create and manage releases (major feature sets)
argument-hint: "[new|start|run|status|end] [args] [--from] [--prompt] [--auto|--interactive|--yes] [--brief|--thorough]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - AskUserQuestion
  - Task
  - Skill
  - ToolSearch
  - WebSearch
  - WebFetch
---

<objective>
Manage releases — the top-level work containers.

**Subcommands:**
- `/yolo:release new <slug>` — Create pending release + intake
- `/yolo:release start [id] [--prompt "<text>"]` — Research codebase, define goal, create features
- `/yolo:release run [id] [--from <feature-id>]` — Run all features sequentially through full pipeline
- `/yolo:release status [id]` — Show release progress
- `/yolo:release end [id]` — Complete release, lock intake
</objective>

<execution_context>
Read `.claude/yolo/workflows/release.md` for the workflow. Read `workspace/state.yaml` first.
</execution_context>

<context>
Arguments: $ARGUMENTS
</context>

<process>

## Parse Subcommand

- `new <slug>` → Create pending release
- `start [id] [--prompt "<text>"]` → Start pending release (research + features)
- `run [id] [--from <id>]` → Run all features sequentially
- `status [id]` → Show release state (default if empty)
- `end [id]` → Complete active release
- **else** → Error: "Unknown subcommand '{arg}'. Run `/yolo:help` for usage."

## Mode Flags (apply to all subcommands)

- `--auto` → run without approval prompts or exploratory Q&A; hard-error gates still error
- `--interactive` → force interactive Q&A (5+ questions on `new`, follow-ups on `start`) even if config says otherwise
- `--yes` → auto-confirm approval prompts but still print summaries; no exploratory Q&A
- `--brief` → in interactive mode on `/release new`, force the `tiny` tier (3 questions). Ignored on other subcommands and other modes.
- `--thorough` → in interactive mode on `/release new`, force the `huge` tier (9-10 questions). Ignored elsewhere.
- (no flag) → use `workspace/config.yaml` `ux.mode` (default `interactive`); question count picked by size heuristic.

Mode resolution and the full per-mode behavior table live in `.claude/yolo/spec.md` § "User-Approval Modes".

Read `.claude/yolo/workflows/release.md` and follow the matching subcommand section.

</process>
