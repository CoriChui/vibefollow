---
name: yolo:decide
description: Make a design decision with multi-perspective analysis
argument-hint: "[question]"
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
Make design decisions using multi-perspective analysis (Architect, Pragmatist, Critic).

Takes a question, spawns a decide agent, and produces a structured recommendation with trade-offs.
</objective>

<execution_context>
Read `workspace/state.yaml` and `workspace/config.yaml` first. Validate `workspace/` exists — if missing, error: "Run `/yolo:init` first."
Read `.claude/yolo/agents/decide.md` for the agent prompt.
Note: This is a single-shot command that skips the workflow layer by design.
Note: The allowed-tools above apply to the orchestrator (this command). The spawned decide agent is restricted to Read, Glob, Grep (read-only) as declared in the agent file.
Note: `/yolo:decide` is intentionally offline-only — `allowed-tools` does not include `WebSearch`, `WebFetch`, or `ToolSearch` because decisions are made against the current codebase + provided context, not external sources. If a decision genuinely requires external research, capture it via `/yolo:intake capture` first and reference the captured intake from this prompt.
</execution_context>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. **Validate:** Read `workspace/config.yaml` — verify it exists and contains `agents.decide`. If missing, error: "Run `/yolo:init` first."
2. Get question from $ARGUMENTS or ask user
3. Gather codebase context: use Glob and Grep to find files relevant to the question, then Read key files to build a markdown context summary
4. Ensure `workspace/decisions/` directory exists (create with `mkdir -p` if missing)
5. Spawn decide agent via Task tool (model from `workspace/config.yaml` `agents.decide`) with the question and the gathered codebase context. **Note on optional agent inputs:** the decide agent declares optional inputs `options`, `constraints`, `priority`, and `additional_context` in its prompt (see `.claude/yolo/agents/decide.md`). This command does NOT currently populate these — the agent will discover options from context, default `priority` to `quality`, and run without explicit constraints or extra files. If you need to pass them, extend this command's argument parser to accept dedicated flags (e.g., `--options A,B,C`, `--priority security`, `--read path/to/file.md`); ad-hoc embedding of these in the question text is acceptable but the agent treats free-text mentions as soft hints rather than authoritative inputs.

## Post-Agent Orchestrator Steps

5a. **Validate agent output:** Parse the agent's structured YAML. **If the output contains a top-level `error` field instead of `slug`** (the agent emits this when the question yields no valid kebab-case slug — see `.claude/yolo/agents/decide.md` Output section), surface the error to the user via AskUserQuestion:
   > "The decide agent could not derive a valid slug from your question: `{error}`.
   > Options: `Rephrase` (provide a new question) / `Cancel`."
   > — On `Rephrase`: prompt for a new question and re-spawn the agent (return to step 5).
   > — On `Cancel`: exit without writing any files or mutating state.yaml.

   Do NOT write a decision file when `error` is present — that would persist a malformed/empty record. Also reject if `slug` is present but does not match the documented regex (`^[a-z0-9]+(-[a-z0-9]+)*$`) — the agent is expected to enforce this, but the orchestrator validates defensively before writing.

6. **Overwrite check:** Before writing, test whether `workspace/decisions/{slug}.md` already exists. If it does, prompt via AskUserQuestion:
   > "A decision already exists at `workspace/decisions/{slug}.md` (titled '{existing_title}', decided `{existing_decision}`). Overwriting will replace the prior decision record.
   > Options: `Overwrite` / `Choose a different slug` / `Cancel`.
   > Proceed?"
   > — On `Overwrite`: continue to step 7.
   > — On `Choose a different slug`: prompt for a new slug (kebab-case) and loop back to this check.
   > — On `Cancel`: abort without writing any files or mutating state.yaml.

7. Save decision to `workspace/decisions/{slug}.md`.

8. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Set `session.last_action` to decision summary, update `session.resume` and `updated_at`.

9. **Git commit (if inside a git repo and changes exist):** First run `git rev-parse --is-inside-work-tree` — if it errors or returns anything other than `true`, skip the commit entirely. Otherwise, stage only `workspace/decisions/{slug}.md` and `workspace/state.yaml` (do NOT wildcard `workspace/` — other in-flight work may have staged changes):
   ```bash
   git add workspace/decisions/{slug}.md workspace/state.yaml
   git commit -m "chore: decision {slug}"
   ```
   If the commit fails (pre-commit hook rejection), surface the error to the user without retrying — decisions are a human artifact and a hook rejection likely means the decision file itself needs editing.

10. Report recommendation.

</process>
