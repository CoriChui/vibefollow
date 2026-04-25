---
name: yolo:initiative:pause
description: Pause the active initiative. Parks all in-flight features belonging to it. Resume with /yolo:initiative:resume.
argument-hint: ""
allowed-tools:
  - Read
  - Bash
  - AskUserQuestion
---

<objective>
Pause an entire initiative including all its in-flight features.
</objective>

<process>

1. Verify active initiative.
2. List all its features (from the DAG in `workspace/initiatives/<slug>/dag.yml`).
3. For each feature with a live worktree: park it via `/yolo:park` logic (WIP commit on the feature branch).
4. Mark the initiative as `paused` in its frontmatter.
5. Confirm: "Initiative `<slug>` paused. N feature(s) parked."

</process>
