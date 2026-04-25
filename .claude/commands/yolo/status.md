---
name: yolo:status
description: Use when you need orientation after a context reset, want to know which features are in progress, or suspect the state is stuck. Reconciles all feature files against git evidence.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
---

<objective>
Display overall project status by reconciling all feature files against git evidence.
Reports each feature's derived step, drift status, and suggests next actions.
Note: Write/Edit are needed for --apply reconciliation (crash recovery corrections).
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. **Discover feature files:** `ls workspace/features/*/feature.md 2>/dev/null` (exclude `done/` subdirectory)
2. **For each feature file:**
   - Read the `goal:` and `branch:` from frontmatter
   - Run: `node .claude/yolo/scripts/reconcile.js {feature_file} --repo .`
   - Parse the "Current Step" line from output
   - Note any drift items
3. **Also check done features:** `ls workspace/features/done/*/feature.md 2>/dev/null`
4. **Display summary table:**
   ```
   YOLO Status
   ══════════════════════════════════════
   Active Features:
     {slug}  step: {step}  branch: {branch}  drift: {count}
     ...
   Completed Features: {count}
   ```
5. **If $ARGUMENTS contains "--apply":** re-run reconcile with `--apply` on all features with drift
6. **Suggest next action** based on the active feature's step:
   - `think` → "Describe what you want to build — I'll continue planning"
   - `plan` → "Plan exists but no tasks started — say 'let's start' and I'll begin execution"
   - `do` → "Tell me to continue and I'll resume executing remaining tasks"
   - `do-fix` → "Verification failed — tell me to fix and I'll address the issues"
   - `check` → "All tasks done — tell me to verify and I'll run checks"
   - `ship` → "Verified — tell me to ship and I'll merge"
   - `done` → "Feature is complete"

</process>
