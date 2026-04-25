---
name: yolo:park
description: Park the active feature. Creates a WIP commit and switches to main. Resume later with /yolo:resume.
argument-hint: ""
allowed-tools:
  - Bash
  - Read
---

<objective>
Park the active feature for later resumption.
</objective>

<process>

1. Verify active feature.
2. In the feature's worktree: check `git status --porcelain`. If uncommitted: `node .claude/yolo/scripts/commit.js wip --repo <worktree> --stage`.
3. Switch the session's context to main: the worktree remains; only the Claude session stops operating on the feature.
4. Confirm: "Feature `<slug>` parked. Resume with `/yolo:resume <slug>`."

</process>
