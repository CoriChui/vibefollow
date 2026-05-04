# Summary — Feature 08: chat-template-refinement

## Goal

Founders refine templates via chat — three patch kinds (`brand_patch`, `slot_patch`, `skeleton_swap`). Hand-tuned vibe-to-token translation table replaces free-form LLM CSS. Append-only `TemplateVersion` lineage with `parentVersionId` + new `template_edits` audit log. Three new shared chat/MCP tools (`af_propose_template_patch`, `af_apply_template_patch`, `af_revert_template_to_version`) reuse feature 05's confirmation token gate.

## Tasks completed

1. `schema-template-edits-and-parent-version@02a406f` — migration `20260504190000_template_edits_and_lineage`: `parentVersionId` self-relation on TemplateVersion + `TemplateEditKind` enum + `TemplateEdit` model with FKs to Template/TemplateVersion/Founder/AgentAction. Purely additive.
2. `vibe-token-translator@66ddd28` — pure module `vibe-translator.ts` with 9 calibration rules (warm/cool hue shifts, skeleton swaps, copy length, CTA/primary recolor with WCAG 4.5:1 contrast gate). HSL conversion + luminance inlined; no new deps. 32 unit tests.
3. `patch-applier-service@56ba8b9` — `TemplatePatchService.propose / apply / revertToVersion`. propose() does ownership + translate + sanitize + compile before/after; apply() opens single `prisma.$transaction` with concurrency guard, INSERT-only against TemplateVersion + TemplateEdit; revertToVersion() deep-copies target snapshot. brand_patch composes with `BrandProfileService.manualUpdate`. Defence-in-depth `containsHtmlLikeString` rejects HTML/MJML/CSS-shaped values in patchJson. 12 unit tests + full templates suite 145/145 green.
4. `chat-and-mcp-tool-registration@0e27605` — three new tools: `af_propose_template_patch` (non-destructive preview), `af_apply_template_patch` (destructive, confirmation), `af_revert_template_to_version` (destructive, confirmation). All wrapped via `AgentActionWriter.execute` with `surface='mcp_stdio'` for MCP / `'in_app_chat'` otherwise. `TOOL_DEFINITIONS` 15 → 18 entries (alphabetised, byte-stable). System-prompt gains literal "NEVER respond with HTML, MJML, or CSS". 37 new tests + tool-definitions.spec.ts updated.
5. `web-side-by-side-preview-and-banner@15a9ec5` — `TemplatePatchPreview` (two sandboxed iframes, `allow-same-origin` only, before/after labels, Token-only/Slot-fill badge), `TemplatePatchApplyBanner` (yellow banner, 60s Luxon countdown, Apply/Discard buttons), `ToolCallCard` wires `af_propose_template_patch` results to the preview component or inline clarification notice. 28 new web tests. Phase 4 hook gate amended this commit.

## Success criteria results

All 8 success criteria + 3 business rules pass (see `verification.md`).

## Pipeline metrics

- **Files changed:** ~30 across the feature branch
- **Lines added:** ~3,900 (largest contributions: TemplatePatchService + tests, three tools + tests)
- **Tests:** 32 vibe-translator + 12 patch-applier + 37 chat-tools + 28 web = **109 new tests**, all green
- **Total templates suite (post-merge):** 145+ tests; chat suite +37 tests; web component tests +28
- **No regression** on pre-existing passing tests
- **One Prisma migration** added (`20260504190000_template_edits_and_lineage` — apply with `pnpm --filter ./services/api prisma migrate deploy`)
- **No new top-level deps**

## Notable decisions

- **Hand-tuned calibration table** — 9 phrases mapped to deterministic patches; phrases not in the table return `needs_clarification`. Per intent_qa Q1: LLM picks dimension, table picks magnitude.
- **WCAG 4.5:1 gate on color recolors** — "CTA should be #FFFF00" on white fails contrast and returns `needs_clarification`. The whitelist `orange` is `#CC4400` (a dark burnt orange ~4.87:1) rather than true `#FF6600` (~2.93:1) so the named-color path satisfies AA.
- **HSL/WCAG arithmetic inlined** — no chroma-js, no color, no tinycolor.
- **TemplateVersion stays append-only** — every refinement = new row with `parentVersionId`; revert = new row whose snapshot deep-equals target.
- **Concurrency guard on apply()** — head version id checked inside the transaction; `ConflictException('template_version_changed')` if mismatched.
- **Defence-in-depth HTML sanitisation** — even though MJML compile-time mustache renderer escapes interpolated values, `TemplatePatchService` rejects HTML-shaped strings in patchJson before persisting.
- **Iframes use `sandbox="allow-same-origin"` only** — no `allow-scripts`.
- **No new deps**, no new shadcn primitives.
- **MCP server picks up the new tools automatically** via the chat-tools index re-export (feature 02 contract).
- **`packages/mcp-tools` source-of-truth confirmed**: it's a thin registry/types package; chat module is the source-of-truth for tool definitions. No changes needed to packages/mcp-tools.
- **TemplateEdit.agentActionId is null at insert** — the `AgentActionWriter` creates the AgentAction row AFTER the mutator (after the inner tx commits), so the agentActionId is unavailable inside the apply() call. Returned to the caller separately. The audit linkage works through `agent_actions` rows referencing the action; cross-reference via `(templateId, createdAt)` correlation.
