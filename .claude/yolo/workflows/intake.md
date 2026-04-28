# Intake Workflow
# Commands: /yolo:intake capture, /yolo:intake add, /yolo:intake list, /yolo:intake status

**Scope boundary:** This workflow runs under YOLO Scope Isolation — see `.claude/yolo/spec.md` § Scope Isolation. YOLO agents only, artifacts under `workspace/` only, foreground `Task` only, summarized output only.

Intake is **optional auxiliary context** — release-scoped, stored as `.md` digest files.
Read `workspace/state.yaml` before any operation. Validate it exists and is valid YAML — if missing, error: "Run `/yolo:init` first."
**Rule:** Every state.yaml, release.yaml, or manifest.yaml mutation must update `updated_at` to current ISO 8601 UTC timestamp.
**Rule:** Intake workflows are single-threaded — only one `/intake capture` or `/intake add` operation at a time. Do not run concurrent intake operations on the same release.
**Mode resolution:** read `workspace/config.yaml` `ux.mode` (default `interactive`); flag overrides per spec.md "User-Approval Modes" — `--auto` → `auto` (sets `batch_capture: true` / `batch_add: true` internally to bypass step 2 preview prompts), `--yes` → `guided`-with-auto-confirm. Intake has no exploratory Q&A — `interactive` and `guided` behave identically (preview + confirm before fetch). Hard-error gates (release locked, intake limits, secret-bearing source with `--raw`) error in every mode.

---

## /intake capture <source> [url] [--release <id>] [--prompt "<text>"]

Capture from an external source into the focused release's intake.

### Source Catalog

**MCP sources** (require MCP server):

| Source | MCP Server | Setup |
|--------|------------|-------|
| `figma` | figma | `claude mcp add figma -- npx -y figma-developer-mcp --stdio` |
| `notion` | notionApi | `claude mcp add notionApi --env NOTION_TOKEN=<your-token> -- npx -y @notionhq/notion-mcp-server` |
| `linear` | linear | `claude mcp add linear -- npx -y @tacticlaunch/mcp-linear` (verify current package on npm — no official Anthropic Linear MCP package exists) |
| `jira` | atlassian | `claude mcp add atlassian --env CONFLUENCE_URL=<url> --env JIRA_URL=<url> -- npx -y @sooperset/mcp-atlassian` (combined Jira + Confluence server) |
| `confluence` | atlassian | Uses same server as `jira` — `claude mcp add atlassian --env CONFLUENCE_URL=<url> --env JIRA_URL=<url> -- npx -y @sooperset/mcp-atlassian` |
| `slack` | slack | `claude mcp add slack --env SLACK_BOT_TOKEN=<token> --env SLACK_TEAM_ID=<id> -- npx -y @modelcontextprotocol/server-slack` |
| `notebooklm` | notebooklm | `claude mcp add notebooklm -- npx -y notebooklm-mcp@latest` |

**WebFetch sources** (URL, no MCP): `gdocs`, `swagger`, `graphql`, `website`

**CLI sources** (local commands): `github` (gh CLI), `db` (psql/mysql/sqlite)

**Local file sources**: `openapi`, `postman`, `protobuf`, `graphql-schema`, `pdf`, `csv`, `sql`, `har`, `docker`, `terraform`, `envfile`

**Interactive**: `manual`, `notes`

> **Note on MCP package names:** The packages above reflect current third-party MCP server availability at the time of writing. Anthropic does not publish first-party Linear/Jira/Confluence/Slack MCP servers under `@anthropic/*`. Before running `claude mcp add`, verify the package name is still published on npm. If a package is unavailable, set up intake for that source manually via `/yolo:intake add --raw` or capture via a supported source (e.g., CLI export).

### Process

1. **Resolve release & check stale lock:** Use `--release` flag or `focus.release`. Must be pending or active (not completed) AND `intake.locked` must be `false`. **Note (TOCTOU):** The `intake.locked` check here and the re-validation in step 12 form a best-effort safety net, not a true lock — the single-threaded rule (see header) is the primary guard against concurrent modification. File writes in steps 6-11 are not protected by a lock between the initial check and the re-validation. **Advisory lock check — staleness FIRST, prompt LAST:** Check for existing `workspace/releases/{id}/intake/.capture-in-progress` file. (a) If file does NOT exist: continue. (b) If file exists, parse its `timestamp` field and compute age. If age > `config.yaml intake.lock_stale_after` (default 1800s = 30 min), the lock is stale from a crash — auto-clear it (delete the file) and continue. **Do NOT prompt the user for a stale lock — auto-clearing is the documented stale-lock behavior; prompting would let a user trap themselves by clicking "Cancel" forever.** (c) If file exists and is fresher than the threshold, warn user via AskUserQuestion: "A prior intake capture may still be in progress (started at {timestamp} for source {source}). It is fresher than the {lock_stale_after}s stale threshold. Override and continue (potential conflict with active capture), or cancel?" If user cancels, exit. If user overrides, treat the lock as cleared and continue. **Crash recovery (after lock cleared):** check if the source directory from the previous capture exists (`intake/{version}/{source}/`). If found, offer cleanup: "Found orphaned source directory from a prior crashed capture: {source}. Clean up (delete directory and restore conflicts.yaml if modified)?" via AskUserQuestion. If approved, delete the orphaned source directory and revert any `conflicts.yaml` additions from the crashed capture, **logging the cleanup details** (deleted N bytes from {source}/, reverted M conflicts.yaml entries) so the user can verify completeness on TOCTOU loss. **Note:** The lock file is NOT written in this step — it is written atomically in step 3 after user confirmation.

2. **Preview & confirm capture (user-approval gate):** Before running any external fetch in step 7 (MCP/WebFetch/CLI calls can be billed, rate-limited, or pull large payloads), prompt via **AskUserQuestion**:
   > "Capture `{source}` (category: {MCP|WebFetch|CLI|Local|Interactive}) into release `{id}` intake version `{version}`?
   > - URL/target: `{url or path or query, or '(interactive)' }`
   > - `--prompt`: `{prompt text, or '(none)'}`
   > - `--raw`: `{yes|no}` (if `--raw` is set on `envfile` or `db`, the prompt MUST also display: "⚠ --raw bypasses secret stripping for this source. Secrets WILL be copied verbatim. Confirm again to proceed.")
   > Proceed?"
   > — Options: `Capture` (continue to step 3) / `Cancel` (abort with no other writes).
   > If the user cancels, exit. (No advisory lock has been written yet — the lock is written below in step 3.)

   Skip this prompt when (a) `MODE == auto` (per the header rule, `--auto` sets `batch_capture: true` internally), OR (b) the orchestrator is running under an `/release run` or `/release start` automation path that has already gathered consent for a batch of sources — pass an explicit `batch_capture: true` flag in the invocation context to bypass. Otherwise the prompt MUST fire.

3. **Write advisory lock (atomically):** After confirmation, atomically write the advisory lock at `workspace/releases/{id}/intake/.capture-in-progress` — write to `.capture-in-progress.tmp` first, then `mv` to the final name so readers never see a half-written file. Lock payload (YAML):
```yaml
pid: {os-pid}                    # diagnostic only — do NOT use for liveness checks
hostname: {hostname}              # diagnostic only — do NOT use for liveness checks
timestamp: {ISO-8601-UTC}         # authoritative — staleness is determined solely by this field
source: "{source}"
```
**Lock semantics:** `pid` and `hostname` are diagnostic fields only — they are useful for a human debugging a stuck lock, but the workflow MUST NOT kill processes by PID or treat a live PID as "capture still running" (PIDs are reused across reboots and container restarts, and cross-host locks make PID comparison meaningless). Staleness is computed as `now() - timestamp > intake.lock_stale_after`. Read the staleness threshold from `config.yaml` `intake.lock_stale_after` (default `1800` seconds, i.e., 30 min). `/release end` should check for this file before locking intake — if present and fresher than the configured threshold, warn: "An intake capture may be in progress. Continue?" Remove the advisory lock in step 15 after completion.

4. **Check MCP** (for MCP sources): Use ToolSearch to check which MCP tools are available as deferred tools, then load them. Verify server responds. If not configured, show setup command from the Source Catalog table above.

5. **Check existing:** If source already captured, ask: re-capture or skip.

6. **Enforce intake limits:** Read `config.yaml` `intake.max_files` (default 200). Count existing intake versions for this release (`intake/{slug}-v*` directories) — if count >= 10 (max versions per release), error: "Maximum intake versions (10) reached for this release." Count existing files across all sources in the current version — if count >= `max_files`, error: "Maximum files per version ({max_files}) reached. Start a new patch version or remove unused sources." **Note:** Total size (100 MB) is checked after capture in step 11 below. **Capture the count and total-size readings here** as `READ_FILE_COUNT` and `READ_TOTAL_BYTES` for the step 12 TOCTOU re-validation.

7. **Create source directory:** `intake/{version}/{source}/`

8. **Capture content** based on source type:
   - **MCP sources:** Use appropriate MCP tools to fetch content. Save as `.md` files.
   - **WebFetch sources:** Use WebFetch tool. Save raw content in fenced code blocks.
   - **CLI sources:** Run commands via Bash. Save output as `.md`.
   - **Local files:** Read files directly. Save in fenced code blocks.
   - **Interactive:** Prompt user for content.
   - **NotebookLM special:** Requires Google auth (`setup_auth`), use `notebook_id` for queries, run 5 parallel topic queries, close sessions after using `mcp__notebooklm__close_session`.
   - **Google Sheets special:** Discover all tabs via `/htmlview`, fetch each as CSV via `/gviz/tq?tqx=out:csv&gid={GID}`. Always capture all sheets including empty ones.
   - **`envfile` (secret-bearing):** Strip secret values — keep only key names. Output one line per key: `KEY=` (no value), with original line numbers preserved as comments. Never persist actual secret values to the digest.
   - **`db` (connection strings + schema):** Schema-only dump (`pg_dump -s`, `mysqldump --no-data`, equivalent). Never persist connection strings, passwords, or row data. Strip any embedded credentials from CREATE statements.
   - **`--raw` flag:** Copy directory as-is (no digesting). **HARD REJECTION for secret-bearing sources:** if `--raw` is passed with `envfile` or `db`, error: "--raw is incompatible with `envfile` and `db` sources because it bypasses secret stripping. Use the default (digested) form, or capture via a different source." Do not proceed.

9. **Extract requirements** (for document sources): Parse `.md` files for actionable requirements. Save to `{source}/requirements.yaml` with IDs (REQ-001, ...), text, types (functional/business_rule/constraint/adjustment/decision), domains, confidence, source_ref (traceability reference back to source material), and status (default: `active`; set to `superseded` if a later requirement overrides it).

10. **Validate coverage:** Re-read source, check each section has at least one requirement. Re-extract for uncovered sections.

11. **Resolve conflicts** (if multiple sources): Compare requirements by domain, resolve contradictions using priority: decision > adjustment > latest timestamp. Save to `conflicts.yaml`. **Validate total size:** Calculate cumulative size of all files in the current intake version directory. If total exceeds 100 MB, clean up the source directory created in step 7 and error: "Intake version exceeds 100 MB size limit. Remove large sources or start a new version."

12. **Re-read state.yaml** to get current values. **Validate** that `focus.release` still matches the resolved release from step 1 — if not, clean up the source directory created in step 7 (remove `intake/{version}/{source}/`), **restore `conflicts.yaml`** to its pre-capture state if it was modified in step 11 (revert additions from this capture), then error: "Release focus changed during capture. Re-run `/yolo:intake capture`." **Re-read release.yaml** to verify release status is still `pending` or `active` and `intake.locked` is still `false` — if release was completed or intake locked since step 1, clean up the source directory and restore `conflicts.yaml`, then error: "Release was completed or intake locked during capture. Re-run `/yolo:intake capture`." **Re-validate intake limits (TOCTOU):** re-count files across all sources in the current version and re-compute total size; compare against `READ_FILE_COUNT` and `READ_TOTAL_BYTES` captured in step 6. If the new count or size exceeds `config.yaml intake.max_files` or 100 MB (i.e., a concurrent capture pushed us over the limit between step 6 and step 12), clean up this capture's source directory and restore conflicts.yaml, then error: "Intake limits exceeded due to a concurrent capture. Remove unused sources or start a new version, then re-run."

13. **Update manifest.yaml:** Add source entry with name, captured_at, file count, source_category. **Update release.yaml:** Set `updated_at` to current timestamp (intake is release-scoped, so release metadata should reflect the change).

14. **Generate summary.yaml (optional):** Content hints, entities mentioned, priority domains. Saved to `intake/{version}/summary.yaml`. Human-readable summary — not consumed by downstream agents.

15. **Clean up advisory lock:** Remove `workspace/releases/{id}/intake/.capture-in-progress` file. **Update state.yaml:** Re-read `state.yaml` to get current values before writing. Update `releases[].intake.current` to match `release.yaml` `intake.current` (keep state.yaml cache in sync). Update `updated_at`, `session.last_action` (describe what was captured), `session.resume` (current context for session continuity).

16. **Git commit:** Check `git status` for changes inside `workspace/releases/{id}/intake/`, `workspace/releases/{id}/release.yaml`, and `workspace/state.yaml` (do NOT wildcard the whole `workspace/` — other in-flight work may have staged changes). Stage only those paths explicitly: `git add workspace/releases/{id}/intake/ workspace/releases/{id}/release.yaml workspace/state.yaml`. If any of those paths have changes, commit: `"chore: intake capture {source} for release {id}"`.

17. **Report** with source count, requirements extracted, conflicts resolved.

### Digest Format

All intake files are raw content wrapped in fenced code blocks:
````markdown
# src/models/user.ts

```ts
{raw file content}
```
````

---

## /intake add <path> [--as <name>] [--release <id>] [--prompt "<text>"]

Add local files or directories as `.md` digests. Never copies raw files — always produces `.md` digests.

### Process

1. **Validate path exists.** Determine if file or directory. **Approval gate (AskUserQuestion):** prompt the user with the source path, destination name (resolved from `--as` or default), and resolved release ID:
   > "Add `{path}` as intake `{name}` to release `{release_id}`?
   > - File count: `{N files}` (`{total_size}` bytes — large directories may take time to digest)
   > - Detected type: `{single-file | plain-directory | code-project}`
   > Proceed?"
   > — Options: `Add` (continue to step 2) / `Cancel` (abort with no changes).
   > Skip this prompt only when invoked with `batch_capture: true` from an automation path.

2. **Resolve release:** Same as `/intake capture`.

3. **Determine destination name:** `--as` flag, directory basename, or "manual".

4. **Detect content type:**
   - **Single file** → one `.md` with raw content in code block
   - **Plain directory** → concatenate all files into `content.md`
   - **Code project** (has package.json/go.mod/etc.) → categorized digests:
     | File | Contents |
     |------|----------|
     | `file-tree.md` | Directory structure |
     | `stack.md` | Package manifest, build/runtime config |
     | `types.md` | Models, interfaces, DTOs, enums |
     | `schema.md` | DB migrations, ORM schemas |
     | `routes.md` | Router/URL config, endpoints |
     | `api.md` | Service layer, controllers |

5. **Extract requirements** (for non-code-project sources).

6. **Update manifest.yaml** and optionally **generate summary.yaml**.

7. **Re-read state.yaml** to get current values. **Re-validate:** Re-read `release.yaml` to verify release status is still `pending` or `active` and `intake.locked` is still `false` — if release was completed or intake locked, error: "Release was completed or intake locked during add. Re-run `/yolo:intake add`." Then update `updated_at`, `session.last_action` (describe what was added), `session.resume` (current context for session continuity). **Git commit:** Stage only `workspace/releases/{id}/intake/`, `workspace/releases/{id}/release.yaml`, and `workspace/state.yaml`, then commit: `"chore: intake add {name} for release {id}"`.

---

## /intake list [--release <id>]

List intake versions for a release (read-only).

### Process

1. **Resolve release:** Use `--release` or `focus.release`.

2. **Find versions:** List `intake/{slug}-v*` directories, sort by version.

3. **Display:**
   ```
   INTAKE VERSIONS: {release}
   ─────────────────────────────
   VERSION      DATE         TYPE    SOURCES         FILES
   mvp-v1       2026-02-03   major   figma,notion    20
   mvp-v1.1     2026-02-10   patch   +notes          21     ← current
   ```

---

## /intake status [--release <id>]

Show current intake version and stats (read-only).

### Process

1. **Resolve release:** Use `--release` or `focus.release`.

2. **Read manifest.yaml** from current intake version.

3. **Display:**
   ```
   INTAKE STATUS: {release}
   ─────────────────────────────
   Version:     {version} ({type})
   Created:     {created_at}
   Locked:      {locked}

   SOURCES                              FILES
   {source_name}    {captured_at}       {files}
   {source_name}    {captured_at}       {files}

   TOTALS
     Sources:   {stats.sources}
     Files:     {stats.total_files}

   REQUIREMENTS
     Total:     {count from requirements.yaml}
     By type:   {functional}: N, {business_rule}: N, ...
     Conflicts: {count from conflicts.yaml}
   ```

4. **If no intake exists:** Report "No intake captured. Run `/yolo:intake capture <source>` to start."

---

## Notes

- Intake is always release-scoped at `workspace/releases/{id}/intake/`
- Never store credentials or secrets in intake files
- Never copy raw source files — always produce `.md` digests (except `--raw` flag)
- `--prompt` shapes requirement extraction, summary generation
- `envfile`: strip secret values, keep only key names
- `db`: schema-only dump, never persist connection strings
- Requirement types: functional, business_rule (invariant/parameter), constraint, adjustment, decision
- Conflict resolution: decision > adjustment > latest timestamp
