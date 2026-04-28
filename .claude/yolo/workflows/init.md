# Init Workflow
# Command: /yolo:init

**Scope boundary:** This workflow runs under YOLO Scope Isolation — see `.claude/yolo/spec.md` § Scope Isolation. YOLO agents only, artifacts under `workspace/` only, foreground `Task` only, summarized output only.

**Mode resolution:** N/A — `/yolo:init` is intentionally interactive-only. It does NOT accept `--auto`/`--interactive`/`--yes` mode flags and always prompts the user before scaffolding `workspace/`, before destructive reinit, and before any repair operation. Init runs once per project at setup time with a human present; automation pipelines must not run it unattended. Hard-error gates per spec.md "User-Approval Modes" → "Hard-error gates" still apply (e.g., schema validation failures, present-but-invalid `ux.mode`).

Initialize YOLO in the current project. Check if `workspace/state.yaml` exists. If it exists, validate it is valid YAML and proceed to the repair/reinitialize flow (step 1). If not, proceed with fresh initialization (step 2+).

---

## /init

### Process

1. **Check existing:** If `workspace/` exists, check for partial state (e.g., `state.yaml` missing but `releases/` present). If partial, warn user **via AskUserQuestion**: "Found partial workspace — `{list of present files}` exist, `{list of missing files}` are missing. Repair (fill missing files with defaults — preserves all existing field values, only adds missing keys), Reinitialize (destructive — overwrites everything), or Skip?" — Options: `Repair` / `Reinitialize` / `Skip`. **On repair (preserves existing field values):** fill MISSING files with defaults; for files that exist but lack required fields, ADD only the missing keys with their default values — never overwrite or modify existing field values. Then also run the schema validation from step 6 on `state.yaml` (whether existing or newly created) to catch corruption. Also validate `config.yaml` schema — check for missing fields (e.g., `limits.max_teammates`, `intake.max_files`) and add them with defaults if absent (same preserve-existing rule). If fully intact, validate `config.yaml` schema (same preserve-existing rule). Then prompt **via AskUserQuestion**: "Workspace is fully initialized. Reinitialize (destructive) or Skip?"

   **If `workspace/` does NOT exist (fresh init):** Before scaffolding, prompt the user via **AskUserQuestion**:
   > "Initialize YOLO in `{cwd}`? This will create `workspace/state.yaml`, `workspace/config.yaml`, `workspace/decisions/`, `workspace/releases/`, append ephemeral-runtime rules to `.gitignore` (if present), and create a commit `chore: initialize YOLO workflow system`. Proceed?"
   > — Options: `Proceed` (continue to step 2) / `Cancel` (abort with no changes).
   > If the user cancels, exit without writing any files.

   **`.gitignore` safety precheck (fresh init only):** Before proceeding to step 2, ask git itself whether `workspace/` is ignored — `git check-ignore` is authoritative because it accounts for negation patterns (`!workspace/`), nested `.gitignore` files, and `core.excludesFile` rules that a regex would miss:
   ```bash
   if git check-ignore -q workspace/ 2>/dev/null; then
     echo "ERROR: 'workspace/' is currently ignored by git. YOLO state files MUST be tracked in git." >&2
     git check-ignore -v workspace/ >&2 || true   # show which rule is matching
     echo "Edit the offending file (likely .gitignore at repo root) to un-ignore workspace/, then re-run /yolo:init." >&2
     exit 1
   fi
   ```
   `git check-ignore` exits 0 when the path is ignored, non-zero (1) when it is not. Do NOT edit `.gitignore` yourself here; the user must confirm the intent.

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
   ux:
     mode: interactive           # interactive | guided | auto — default for new projects; see spec.md "User-Approval Modes"
   ```

   **Validate config.yaml:** Verify agent model names are either bare shorthands (`opus`, `sonnet`, `haiku`) or fully-qualified model IDs starting with `claude-` (e.g., `claude-sonnet-4-5`, `claude-opus-4-7`, `claude-haiku-4-5-20251001`). Reject any other form. Verify `ux.mode` is one of `interactive`, `guided`, or `auto` — reject any other value. If validation fails, warn user via AskUserQuestion: "Unknown value '{value}' in config.yaml {key}. {Valid-values list}. Fix before running workflows."

   **Repair (existing config.yaml):** If config.yaml exists but lacks the `ux` section, ADD `ux: { mode: interactive }` with default `interactive` (preserve all existing field values — only add missing keys). Repair the same way for any other missing top-level section. **If `ux.mode` is PRESENT but invalid** (not one of `interactive | guided | auto`), error per the validation rule above — do NOT silently overwrite a user-set value. Surface to user via AskUserQuestion: "config.yaml `ux.mode` is set to '{value}' which is not a valid mode. Reset to `interactive`, or cancel and fix manually?" — Options: `Reset` / `Cancel`.

6. **Validate state.yaml:** Re-read `state.yaml` and verify all required fields exist: `updated_at`, `focus.release`, `focus.feature`, `releases` (array), `session.run_active`, `session.run_started_at`, `session.last_action`, `session.resume`. If any field is missing, add it with default value, set `updated_at` to a fresh timestamp, and re-write.

7. **Git commit (if inside a git repo and changes exist):** First run `git rev-parse --is-inside-work-tree` — if it errors or returns anything other than `true`, skip the commit entirely (YOLO still works in non-git projects, it just cannot commit). Otherwise, inspect `git status --porcelain` for `workspace/` and `.gitignore`:
   - **No changes anywhere** → skip commit entirely.
   - **Both `workspace/` files AND `.gitignore` changed** (fresh init or reinitialize that added missing scaffolding + .gitignore lines) → commit message: `"chore: initialize YOLO workflow system"`.
   - **Only `.gitignore` changed** (repair on a workspace that already had all files but was missing the .gitignore entries) → commit message: `"chore: scaffold YOLO .gitignore entries"`.
   - **Only `workspace/` files changed** (repair that added missing state.yaml/config.yaml fields without touching .gitignore) → commit message: `"chore: repair YOLO workspace files"`.
   Choose the message based on the actual diff so the commit history accurately reflects what changed.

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
