---
name: yolo:initiative:wrap
description: Close a completed initiative. Produces the initiative retrospective and moves it to workspace/initiatives/done/.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Task
---

<objective>
Wrap the active initiative per `.claude/yolo/loop.md` §"Initiative lifecycle" §"Wrap".
</objective>

<process>

1. Verify integration check has passed (read from initiative.md).
2. Propose spawning the reflect agent (`.claude/yolo/agents/reflect.md`) with initiative-scope input (all feature reflections collected together).
3. Write the initiative `## Reflection` section (aggregate of per-feature reflections + initiative-level learnings).
4. Move `workspace/initiatives/<slug>/` → `workspace/initiatives/done/<slug>/`.
5. Confirm: "Initiative `<slug>` wrapped."

</process>
