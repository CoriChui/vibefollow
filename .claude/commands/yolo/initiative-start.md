---
name: yolo:initiative:start
description: Create a new initiative (multi-feature goal). Enters the Frame stage. Pass the description as the argument.
argument-hint: "<description>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - AskUserQuestion
  - Task
---

<objective>
Create a new initiative: slugify the description, create `workspace/initiatives/<slug>/initiative.md`, and enter the Frame stage per `.claude/yolo/loop.md` §"Initiative lifecycle".
</objective>

<context>
Arguments: $ARGUMENTS
</context>

<process>

1. Read `.claude/yolo/loop.md` §"Initiative lifecycle — five stages".
2. Bootstrap pre-check: `git rev-list --count HEAD >= 1`.
3. Slugify the description.
4. Create `workspace/initiatives/<slug>/initiative.md` with frontmatter `goal`, `created`, `stage: frame`.
5. Author `## Goal`, `## Non-goals`, `## Requirements` (prose bullets) sections with the user.
6. If the user has source material to intake, propose creating `workspace/initiatives/<slug>/intake/` and running the intake agent.
7. Propose transition to Decompose per loop.md.

</process>
