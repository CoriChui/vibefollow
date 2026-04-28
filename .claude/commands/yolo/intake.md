---
name: yolo:intake
description: Capture and manage auxiliary intake materials from 26 source types
argument-hint: "[capture|add|list|status] [args] [--raw|--as|--release|--prompt] [--auto|--yes]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - AskUserQuestion
  - ToolSearch
  - WebFetch
---

<objective>
Manage auxiliary intake materials from external sources.

**Subcommands:**
- `/yolo:intake capture <source> [url] [--raw] [--release <id>] [--prompt "<text>"]` — Capture from 26 sources across 5 categories (MCP, WebFetch, CLI, Local, Interactive). `--raw`: copy content as-is without processing.
- `/yolo:intake add <path> [--as <name>] [--release <id>] [--prompt "<text>"]` — Add local files/projects as .md digests
- `/yolo:intake list [--release <id>]` — List intake versions
- `/yolo:intake status [--release <id>]` — Show current version and stats

Intake operates on the **focused release** by default. Use `--release <id>` to override.
Intake requires a pending or active release.

Note: `allowed-tools` intentionally omits `WebSearch` — intake captures from explicitly-identified sources (MCP, specific URLs via WebFetch, local files, CLI commands), not from open-ended web search. If you need exploratory web research to inform a capture, use `/yolo:decide` or run the research phase via `/yolo:release start` first.
</objective>

<execution_context>
Read `.claude/yolo/workflows/intake.md` for the workflow. Read `workspace/state.yaml` first.
</execution_context>

<context>
Arguments: $ARGUMENTS
</context>

<process>

## Parse Subcommand

- `capture <source>` → Capture from source
- `add <path>` → Add local files as .md digests
- `list` → List all versions
- `status` → Show current version and stats
- Empty → Show status
- **else** → Error: "Unknown subcommand '{arg}'. Run `/yolo:help` for usage."

Parse flags:
- `--raw` → Copy content as-is without processing
- `--release <id>` or `-r` → Override focused release
- `--as <name>` → Name for the intake source (for `add` subcommand)
- `--prompt "<text>"` → Custom instructions for capture/extraction

## Mode Flags

- `--auto` → run without preview/confirmation prompts (sets the existing `batch_capture: true` / `batch_add: true` bypass internally); hard-error gates still error (release locked, intake limit exceeded, secret-bearing source with --raw)
- `--yes` → auto-confirm preview prompts but still print summaries
- `--interactive` → intentionally NOT advertised in argument-hint because intake has no exploratory Q&A — the source/url/path arguments already specify what to capture. The flag is silently accepted and treated as equivalent to the default (preview + confirm); it does not enable any additional questioning.
- (no flag) → use `workspace/config.yaml` `ux.mode` (default `interactive`)

Intake does NOT have an exploratory Q&A phase — the source/url/path arguments already specify what to capture. `interactive` and `guided` behave identically here (preview + confirm before fetch).

## MCP tool authorization

This command's `allowed-tools` does NOT explicitly list `mcp__*` patterns. MCP tools (figma, notionApi, linear, slack, notebooklm, atlassian) are authorized via wildcard entries in `.claude/settings.json` `permissions.allow`, which is additive to per-command `allowed-tools` per spec.md "Tool Permission Layering". If you add a new MCP-backed source that uses an MCP server NOT already in `settings.json`, also add the new `mcp__<server>__*` pattern to `settings.json` — declaring it here without settings.json coverage will trigger permission prompts in automated flows.

Read `.claude/yolo/workflows/intake.md` and follow the matching subcommand section.

</process>
