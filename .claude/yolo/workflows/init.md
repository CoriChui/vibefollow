# Init Workflow
# Command: /yolo:init

**Scope boundary:** This workflow runs under YOLO Scope Isolation — see `.claude/yolo/spec.md` § Scope Isolation. YOLO agents only, artifacts under `workspace/` only, foreground `Task` only, summarized output only.

Initialize YOLO in the current project. Check if `workspace/state.yaml` exists. If it exists, validate it is valid YAML and proceed to the repair/reinitialize flow (step 1). If not, proceed with fresh initialization (step 2+).

---

## /init

### Process

1. **Check existing:** If `workspace/` exists, check for partial state (e.g., `state.yaml` missing but `releases/` present). If partial, warn user and ask: repair (fill missing files), reinitialize (destructive), or skip. **On repair:** fill missing files with defaults, then also run the schema validation from step 6 on `state.yaml` (whether existing or newly created) to catch corruption or missing fields. Also validate `config.yaml` schema. If fully intact, validate `config.yaml` schema — check for missing fields (e.g., `limits.max_teammates`, `intake.max_files`) and add them with defaults if absent. Then ask: reinitialize (destructive) or skip.

   **If `workspace/` does NOT exist (fresh init):** Before scaffolding, prompt the user via **AskUserQuestion**:
   > "Initialize YOLO in `{cwd}`? This will create `workspace/state.yaml`, `workspace/config.yaml`, `workspace/decisions/`, `workspace/releases/`, append ephemeral-runtime rules to `.gitignore` (if present), and create a commit `chore: initialize YOLO workflow system`. Proceed?"
   > — Options: `Proceed` (continue to step 2) / `Cancel` (abort with no changes).
   > If the user cancels, exit without writing any files.

   **`.gitignore` safety precheck (fresh init only):** Before proceeding to step 2, check whether `.gitignore` already ignores `workspace/` at the repo root. Run:
   ```bash
   grep -E '^[[:space:]]*workspace/?[[:space:]]*$' .gitignore 2>/dev/null
   ```
   If the pattern matches, abort with error: "`workspace/` is listed in `.gitignore` — YOLO state files MUST be tracked in git (see the global instruction: '`workspace/` must be tracked in git'). Remove the `workspace/` or `workspace` line from `.gitignore`, then re-run `/yolo:init`." Do NOT edit `.gitignore` yourself here; the user must confirm the intent.

2. **Detect project:** Read the project's build config (e.g., `package.json`, `go.mod`, `Cargo.toml`, `pyproject.toml`, `Makefile`, etc.) for name and type. Fallback to directory name.

3. **Create structure:**
   ```
   workspace/
   ├── state.yaml
   ├── config.yaml
   ├── decisions/
   └── releases/
   ```

4. **Write state.yaml:**
   ```yaml
   updated_at: {timestamp}
   focus:
     release: null
     feature: null
   releases: []
   session:
     run_active: false
     run_started_at: null
     last_action: "init"
     resume: null
   ```

5. **Write config.yaml:**
   ```yaml
   project:
     name: "{name}"
     type: "{type}"
     base_branch: "main"         # target branch for feature merges; auto-detect "master" if main does not exist
   agents:
     research: opus
     plan: opus
     execute: sonnet
     verify: haiku
     feature-breakdown: opus
     decide: opus
   limits:
     max_tasks_per_feature: 5
     max_features_per_release: 12
     max_teammates: 4
     max_feature_run_failures: 2 # /release run skips a feature after this many failures in one run
   intake:
     max_files: 200
     lock_stale_after: 1800      # seconds — intake capture advisory lock is considered stale after this many seconds
   ```

   **Validate config.yaml:** Verify agent model names are either bare shorthands (`opus`, `sonnet`, `haiku`) or fully-qualified model IDs starting with `claude-` (e.g., `claude-sonnet-4-5`, `claude-opus-4-7`, `claude-haiku-4-5-20251001`). Reject any other form. If validation fails, warn user via AskUserQuestion: "Unknown model name '{name}' in config.yaml agents.{key}. Valid values: `opus`, `sonnet`, `haiku`, or a fully-qualified `claude-*` model ID. Fix before running workflows."

6. **Validate state.yaml:** Re-read `state.yaml` and verify all required fields exist: `updated_at`, `focus.release`, `focus.feature`, `releases` (array), `session.run_active`, `session.run_started_at`, `session.last_action`, `session.resume`. If any field is missing, add it with default value, set `updated_at` to a fresh timestamp, and re-write.

7. **Git commit (if inside a git repo and changes exist):** First run `git rev-parse --is-inside-work-tree` — if it errors or returns anything other than `true`, skip the commit entirely (YOLO still works in non-git projects, it just cannot commit). Otherwise, check `git status --porcelain workspace/` — if no changes, skip commit. Otherwise: `chore: initialize YOLO workflow system`.

   **`.gitignore` scaffolding:** Ephemeral YOLO runtime artifacts must not be committed. If `.gitignore` exists at the repo root, append these lines if absent; otherwise create `.gitignore` with them:
   ```
   # YOLO ephemeral runtime artifacts
   .task-locks/
   **/.task-locks/
   .capture-in-progress
   **/.capture-in-progress
   ```
   Do not modify `.gitignore` outside these lines. Stage the file in the same commit as the workspace scaffolding.

   **Commit exit-code handling:** Capture the exit code of `git commit`. If non-zero (pre-commit hook rejection, signing failure, etc.), do NOT retry automatically — surface the failure to the user: "Workspace scaffolding succeeded but `git commit` failed (exit {code}). Files are on disk but not committed. Review failures above, then run manually: `git add workspace/ .gitignore && git commit -m 'chore: initialize YOLO workflow system'`." Continue to step 8 regardless; re-running `/yolo:init` will enter the repair path and the existing-workspace branch.

8. **Report** with next steps: `/yolo:release new <name>`.

---

## Notes

- Never overwrite existing `workspace/` without explicit user confirmation
- Git commit only attempted if inside a git repository
- Project type detection is best-effort — falls back to "unknown"
