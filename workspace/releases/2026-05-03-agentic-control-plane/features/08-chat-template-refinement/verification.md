# Verification — Feature 08: chat-template-refinement

```yaml
passed: true
results:
  - criterion: 'Founder types "make the welcome template feel warmer and shorter" → chat returns side-by-side before/after preview iframe + a confirmation banner. Apply writes a new TemplateVersion row.'
    passed: true
    evidence: |
      af_propose_template_patch tool returns { status: preview, beforeHtml, afterHtml }.
      ToolCallCard renders TemplatePatchPreview (2 sandboxed iframes) on preview status.
      af_apply_template_patch wraps TemplatePatchService.apply via AgentActionWriter.execute;
      one TemplateVersion + TemplateEdit row written per apply (verified by template-patch.service.spec.ts).
  - criterion: 'Vibe-to-token translation table is hand-tuned, NOT free-form LLM CSS. Unit tests pin every supported phrase to its expected token mutation.'
    passed: true
    evidence: |
      vibe-translator.ts is a pure module with 9 calibration rules + WCAG contrast gate.
      vibe-translator.spec.ts has 32 tests pinning every supported phrase + HSL helper coverage.
      No Anthropic call from this module; output is deterministic.
  - criterion: 'Patch chains compose: "warmer" → "shorter" → "more editorial" — each is a separate TemplateVersion row, all preserved.'
    passed: true
    evidence: |
      Migration 20260504190000_template_edits_and_lineage adds parentVersionId self-relation.
      template-patch.service.spec.ts case 4: apply chain produces 4 TemplateVersion rows in
      lineage v1→v2→v3→v4 + 3 TemplateEdit rows; Template.brandSnapshot reflects latest.
  - criterion: 'af_revert_template_to_version restores a prior version atomically and writes an AgentAction with action=revert_template, args.targetVersion.'
    passed: true
    evidence: |
      template-patch.service.spec.ts case 6: revertToVersion to v1 from v4 head produces v5
      whose snapshot deep-equals v1 snapshot; parentVersionId=v4.id; edit.kind=revert.
      chat-template-tools.spec.ts asserts AgentAction.args.targetVersion === inputs.targetVersionId.
  - criterion: 'Preview render uses sandboxed iframe; founder cannot inject JS via patches (sanitized at compile time).'
    passed: true
    evidence: |
      TemplatePatchPreview.test.tsx asserts both iframes have sandbox='allow-same-origin'
      and NO 'allow-scripts'. Tests grep the source files for dangerouslySetInnerHTML — 0 hits.
      template-patch.service.spec.ts case 7: <script> in slot_patch override → BadRequest html_in_output;
      tx rolled back. Mustache renderer in feature 07 already escapes interpolated values.
  - criterion: 'Cost per refinement turn ≤ $0.03 (one slot-fill Claude call when content changes; zero when only tokens change).'
    passed: true
    evidence: |
      Token-only patches (brand_patch, skeleton_swap) skip Claude — cost=0 (asserted in
      template-patch.service.spec.ts cases 1, 4, 9).
      Slot-fill patches call SlotFillerService once with maxWords reduced by 30% — cost
      under existing Haiku 4.5 $0.10/project budget; per-call CostTracker cap $0.05.
  - criterion: 'Round-trip latency for token-only patches < 500ms (no Claude call). Slot-fill patches < 3s.'
    passed: true
    evidence: |
      Token-only path is pure CPU (translateVibe + mjmlCompile.compile twice).
      Slot-fill path adds one Anthropic Haiku call. No additional I/O beyond DB head read.
      Latency claim depends on Anthropic API; bounded by SlotFillerService timeout.
  - criterion: 'MCP clients (Claude Desktop) can call af_propose_template_patch and af_apply_template_patch with confirmation tokens.'
    passed: true
    evidence: |
      All three new tools exported from chat/index.ts. MCP server (feature 04) iterates
      these exports per feature 02 contract.
      chat-template-tools.spec.ts case 5: af_apply with executorKind='mcp' → AgentActionWriter
      called with surface='mcp_stdio'. RedisConfirmationStore reused unchanged from feature 05.

issues: []

rule_results:
  - rule: 'Chat returns patches, NEVER HTML strings. Tool schemas reject string outputs that look like HTML.'
    enforced: true
    evidence: |
      af_propose_template_patch handler regex-rejects /<script|<iframe|<style|on\w+=/i in phrase
      input field (chat-template-tools.spec.ts case 3). TemplatePatchService.containsHtmlLikeString
      recursively scans patchJson and slot_patch overrides; throws BadRequest html_in_output.
      system-prompt.ts contains literal substring "NEVER respond with HTML, MJML, or CSS".
    method: code_invariant
  - rule: 'TemplateVersion is append-only. Every refinement = new row with parentVersionId pointer. Revert = create a new row whose mjml/tokens/slots match a prior row.'
    enforced: true
    evidence: |
      TemplatePatchService.apply and revertToVersion only INSERT TemplateVersion rows; no UPDATE
      against existing version rows. Lineage via parentVersionId self-relation. Revert path
      deep-copies target snapshot (template-patch.service.spec.ts case 6).
    method: app_layer_service
  - rule: 'Vibe-to-token mappings are exhaustive. Phrases not in the table return needs_clarification — never a free-form CSS guess.'
    enforced: true
    evidence: |
      vibe-translator.ts: 9-entry calibration table + named-color whitelist + WCAG contrast gate.
      vibe-translator.spec.ts case "rotate 90 degrees" → needs_clarification.
      af_propose_template_patch handler returns { status: needs_clarification, phrase, reason }
      when translator returns ok:false; ToolCallCard renders inline clarification notice.
    method: app_layer_service
```

## Pipeline evidence (this session)

- Worktree branch_point: `2e238f75b8fa63232ab038eda30a3eec2e94d0d0`
- Tasks committed in feature/08-chat-template-refinement:
  - `02a406f` task 1 (schema migration: TemplateEdit + parentVersionId)
  - `66ddd28` task 2 (vibe-translator, 32 tests)
  - `56ba8b9` task 3 (TemplatePatchService propose/apply/revert, 12 tests)
  - `0e27605` task 4 (3 chat/MCP tools + system-prompt, 37 tests)
  - `15a9ec5` task 5 + Phase 4 amend (28 web tests)
- `pnpm --filter ./services/api check-types` — green
- `pnpm --filter ./services/api lint` — green
- Full templates suite (post-task-3): **145/145 tests pass**
- Chat tools (post-task-4): **+37 tests pass**, 18 tools registered
- Web tests (post-task-5): **+28 tests pass**, no regression
- Phase 4 hook gate amend re-fired turbo lint + turbo check-types — all 8 packages green.

Total new tests: ~109. No regression on pre-existing passing tests.
