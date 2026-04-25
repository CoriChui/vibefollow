# Getting Started with YOLO

## What It Is

YOLO is an autonomous, feature-aware workflow framework for Claude Code. It enforces quality through deterministic Node.js scripts, git-evidenced state, and tool-layer scope gates. Features flow through a loop: **think → plan → do → check → ship**.

Three things no other framework has:
1. **PreToolUse scope gates** — every Edit/Write/Bash is checked against the plan's declared file scope; out-of-scope writes are blocked.
2. **Git as sole source of truth** — active feature = branch name (`feature/<slug>`); current phase = latest commit's `YOLO-Phase` trailer; no separate state files.
3. **Node.js script sensors** — test integrity checks, plan validation, commit verification, reconciliation.

## Setup

Create the `workspace/` directory structure:

```
mkdir -p workspace/features/done workspace/decisions workspace/debug-sessions
```

YOLO requires Node.js on your PATH and the hooks wired in `.claude/settings.json` (already present in this repo).

## Working on a Feature

No slash commands needed. Just describe what you want:

> "Let's add user authentication."

Claude will:
1. Read the current git branch and `workspace/` state
2. Create a feature branch (`feature/user-auth`) and plan file (`workspace/features/user-auth/feature.md`)
3. Drive the think → plan → do → check → ship loop
4. Each task commit carries `YOLO-Feature` and `YOLO-Phase` trailers

The **PreToolUse gate** enforces the plan's file scope — Claude can only edit files declared in the plan's `files:` annotations. To extend scope, add paths to the plan.

## Resume After Context Reset

Just say what you want to continue. Claude reads the branch name (`feature/<slug>`), finds the feature file, runs `reconcile.js` to derive the current phase from git history, and picks up where you left off.

## Commands

Only informational commands exist — no action commands:

```
/yolo:status    — show all features and their derived steps
/yolo:debug     — systematic debugging with persistent state
/yolo:help      — list commands and explain the autonomous model
```

## Escape Hatches

```
YOLO_BYPASS=1              — skip scope gate for one hook invocation
YOLO_POST_BASH_REVERT=0   — disable auto-revert of out-of-scope bash writes (default: ON)
```

## Script Toolbox

Each script works standalone without YOLO setup:

```bash
# Validate any markdown plan
node .claude/yolo/scripts/validate-plan.js my-plan.md

# Reconcile a feature file against git
node .claude/yolo/scripts/reconcile.js workspace/features/my-feature.md --apply

# Commit with prefix + trailers
node .claude/yolo/scripts/commit.js task 1 "implement auth" --stage

# Get JSON output for programmatic use
node .claude/yolo/scripts/commit.js task 1 "msg" --stage --json
```

## Directory Structure

```
workspace/
  features/
    {slug}/feature.md     ← active features (spec + plan)
    done/                 ← shipped features
  decisions/              ← design decision records
  debug-sessions/         ← persistent debug session state
  .audit.log              ← every gate block/bypass recorded

.claude/
  commands/yolo/
    status.md             ← /yolo:status command
    debug.md              ← /yolo:debug command
    help.md               ← /yolo:help command
  yolo/
    loop.md               ← orchestrator (think/plan/do/check/ship)
    agents/               ← research, execute, check, debug agents
    getting-started.md    ← this file
    scripts/
      yolo.js               ← core library (scope, git, audit, path)
      commit.js             ← prefix-enforced git commit with trailers
      reconcile.js          ← git-evidenced plan reconciliation
      validate-plan.js      ← plan quality gates
      verify-commit.js      ← post-commit file verification
      run-tests.js          ← test/lint runner from frontmatter
      hook-pre-bash.js      ← PreToolUse: destructive ops + write-redirection gate
      hook-pre-write.js     ← PreToolUse: Edit/Write scope gate
      hook-post-bash.js     ← PostToolUse: delta-based diff enforcement
      hook-session-start.js ← SessionStart: context injection
      active-feature.js     ← status line: prints slug + phase
      test-yolo.js          ← core library test suite
      test-hooks.js         ← hook scripts test suite
  settings.json           ← hook wiring, permissions, status line
```
