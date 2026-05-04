# Plan — Feature 08: Chat template refinement

Goal: Founders refine templates via chat — three patch types (`brand_patch`, `slot_patch`, `skeleton_swap`). Hand-tuned vibe-to-token translation table (NOT LLM-improvised CSS). Append-only `TemplateVersion` lineage with `parentVersionId`. Three new shared chat/MCP tools (`af_propose_template_patch`, `af_apply_template_patch`, `af_revert_template_to_version`) reuse feature 05's confirmation token gate.

```yaml
# plan output
tasks:
  - id: schema-template-edits-and-parent-version
    title: 'Prisma migration: TemplateEdit table + TemplateVersion.parentVersionId'
    description: |
      Two schema changes + one numbered SQL migration:
      1. parentVersionId String? on TemplateVersion + self-relation.
      2. New TemplateEdit model (template_edits): id, templateId, versionId,
         parentVersionId, founderId, kind enum (brand_patch|slot_patch|
         skeleton_swap|revert), patchJson, rationale, agentActionId.
      Indexes: [templateId, parentVersionId] on versions; [templateId, createdAt desc]
      and [founderId, createdAt desc] on edits.
      Purely additive — no backfill, no NOT NULL on existing rows.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_template_edits_and_lineage/migration.sql
    depends_on: []
    verification: |
      prisma format clean; migrate dev applies cleanly on existing DB; check-types
      green after Prisma client regen; cascade-delete invariants honoured.
    test_spec: |
      services/api/prisma/__tests__/template-edits-migration.int-spec.ts:
        - Insert TemplateVersion v1 (parentVersionId=null) + v2 (parentVersionId=v1.id)
          → v1.children includes v2.
        - Cascade-delete Template → versions + edits gone.
        - Insert TemplateEdit kind=brand_patch → template.edits[0].kind === 'brand_patch'.
        - kind enum rejects arbitrary value.
    intake_ref: 'gaps:Template, TemplateVersion (feature 01); domain_model:TemplateVersion'
    constraints:
      - 'TemplateVersion is append-only; lineage via parentVersionId only (BR-2).'
      - 'Schema additions purely additive — no rename, no NOT NULL on existing rows.'
    integration: 'No external integrations.'

  - id: vibe-token-translator
    title: 'Vibe-to-token translator: hand-tuned phrase → patch table'
    description: |
      Pure module that maps natural-language phrase → TemplatePatch (or
      needs_clarification). NO LLM call.

      Public surface (services/api/src/modules/templates/vibe-translator.ts):
        translateVibe(phrase, currentTokens, currentSkeleton): TranslationResult.

      Calibration table (lower-cased fragment match):
        - 'warmer'/'warm'    → brand_patch: primary HSL hue +45°, sat +5pp.
        - 'cooler'/'cold'    → brand_patch: hue -45°, sat -5pp.
        - 'more minimal'     → skeleton_swap: 'minimal'.
        - 'more editorial'   → skeleton_swap: 'editorial'.
        - 'branded card'     → skeleton_swap: 'branded-card'.
        - 'shorter copy'     → slot_patch: reprompt maxWordsRatio=0.7.
        - 'longer copy'      → slot_patch: reprompt maxWordsRatio=1.4.
        - 'cta should be X'  → brand_patch: recolor accent, validate WCAG 4.5:1.
        - 'primary X'        → brand_patch: recolor primary, validate.

      HSL conversion + WCAG luminance inline (no new deps). Color resolver: small
      named-color whitelist + #RRGGBB/#RGB. Phrases not matched → needs_clarification.
      Output is deterministic (no Date.now / random).
    files:
      - services/api/src/modules/templates/vibe-translator.ts
      - services/api/src/modules/templates/index.ts
    depends_on: []
    verification: |
      lint + check-types clean. translateVibe('warmer', defaultTokens, 'minimal')
      produces {ok:true, patch:{kind:'brand_patch', ...}} with hue shifted +45° ±1°.
    test_spec: |
      vibe-translator.spec.ts pins every supported phrase:
        - 'warmer' → primary hue +45°, sat +5pp.
        - 'cooler' → -45°.
        - 'more minimal' / 'more editorial' / 'branded card' → skeleton_swap.
        - 'shorter copy' / 'longer copy' → slot_patch with maxWordsRatio.
        - 'CTA should be orange' on white bg → accent=orange, contrast >=4.5.
        - 'CTA should be #FFFF00' on white → fails contrast → needs_clarification.
        - 'rotate 90 degrees' → needs_clarification.
        - Case-insensitive matching; whitespace normalised.
        - Empty phrase → needs_clarification.
        - Determinism: identical inputs → byte-equal output.
    intake_ref: 'business_rules rule 3; intent_qa Q1; constraints: vibe-table calibration'
    constraints:
      - 'Hand-tuned data, NOT LLM-improvised. No Anthropic call from this module.'
      - 'Phrases not in table → needs_clarification, never free-form CSS guess (BR-3).'
      - 'No Date.now / randomness in output.'
      - 'CTA/accent recolor MUST contrast-validate before emit (success_criteria 5).'
    integration: 'None — pure module.'

  - id: patch-applier-service
    title: 'TemplatePatchService: propose + apply + revert'
    description: |
      Application-layer service consumed by both chat tools and MCP tools.
      Public:
        propose({projectId, templateId, phrase, founderId}): ProposeResult |
          NeedsClarification — no DB write; returns beforeHtml/afterHtml/cost.
        apply({...}): ApplyResult — single prisma.$transaction inserts new
          TemplateVersion (parentVersionId=head) + TemplateEdit (kind, patchJson,
          rationale, agentActionId); concurrency-guards on head version id.
          For brand_patch, also calls BrandProfileService.manualUpdate.
        revertToVersion({...}): inserts new TemplateVersion whose snapshot
          deep-equals target; TemplateEdit kind='revert'.

      All three reject patchJson/snapshot strings matching /<script|<iframe|<style|on\w+=/
      (defence-in-depth — primary defence is mustache HTML-escape in compiler).
      Token-only patches skip Claude (cost=0, latency<500ms). Slot-fill patches
      call SlotFillerService once (Haiku) under existing $0.10 budget.
    files:
      - services/api/src/modules/templates/template-patch.service.ts
      - services/api/src/modules/templates/templates.module.ts
      - services/api/src/modules/templates/index.ts
    depends_on: [schema-template-edits-and-parent-version, vibe-token-translator]
    verification: |
      lint + check-types clean. propose('warmer') skips Claude (cost=0). 
      apply chain (warmer→shorter→more editorial) produces 4 TemplateVersion rows
      in lineage v1→v2→v3→v4 + 3 TemplateEdit rows. revertToVersion to v1 from
      v4 head produces v5 whose snapshot deep-equals v1.snapshot. Slot field
      with <script> rejected with html_in_output BadRequest.
    test_spec: |
      template-patch.service.spec.ts:
        - propose('warmer'): SlotFillerService not called; cost=0; afterHtml differs.
        - propose('shorter copy'): SlotFiller called once with maxWords*0.7; cost>0.
        - propose('rotate 90 degrees'): needs_clarification, no compile, no fill.
        - apply chain (3 phrases): 4 versions in lineage, 3 edits.
        - apply with concurrent head bump → 409 template_version_changed; no rows.
        - revertToVersion to v1 from v4 → v5.snapshot deep-equals v1.snapshot;
          v5.parentVersionId === v4.id; edit.kind='revert'.
        - apply with patchJson <script> → BadRequest html_in_output; tx rolled back.
        - apply where SlotFiller throws TemplateBudgetExceeded → tx rolled back.
        - brand_patch apply → spies BrandProfileService.manualUpdate called with
          mapped palette delta.
        - revertToVersion with foreign-template versionId → NotFoundException.
        - Cost rule: token-only ≤ $0.03; slot-fill ≤ $0.03 (success_criteria 6).
    intake_ref: 'success_criteria 1,3,4,6,7; business_rules 2,3'
    constraints:
      - 'TemplateVersion APPEND-ONLY; revert = new row with target snapshot (BR-2).'
      - 'Token-only patches skip Claude (cost=0, latency<500ms — SC 6+7).'
      - 'patchJson rejects HTML/MJML/CSS-shaped strings (BR-1; SC 5).'
      - 'AgentAction emission lives in tool layer (next task), not here.'
      - 'Mustache rendering already escapes slots; service must NOT pre-render user content.'
    integration: 'Anthropic Messages API via SlotFillerService — one Haiku call per slot-fill patch.'

  - id: chat-and-mcp-tool-registration
    title: 'Register af_propose / af_apply / af_revert template tools'
    description: |
      Three new tools shared via packages/mcp-tools (feature 02 contract — single
      registry, two executors). Reuse RedisConfirmationStore (feature 05) for the
      destructive ones.

      af_propose_template_patch:
        destructive=false, confirmationRequired=false, scopes=['templates:read'].
        Input: {templateId: uuid, phrase: string min(1).max(500)}.
        Returns {status:'preview'|'needs_clarification', beforeHtml?, afterHtml?,
          patchKind?, slotFillUsed?, reason?, phrase, templateId}.
        HTML only in beforeHtml/afterHtml; other fields rejected at schema level.

      af_apply_template_patch:
        destructive=true, confirmationRequired=true, idempotencyRequired=true.
        Input: {templateId, phrase}. Wrapped via AgentActionWriter.execute with
        surface='in_app_chat' (or 'mcp_stdio'), toolName='af_apply_template_patch',
        beforeStateLoader snapshots {templateId, headVersionId, tokens, skeleton},
        mutator calls templatePatch.apply(); returns
        {templateId, newVersionId, parentVersionId, agentActionId}.

      af_revert_template_to_version:
        destructive=true, confirmationRequired=true.
        Input: {templateId, targetVersionId: uuid}. AgentAction args carry
        {targetVersion: targetVersionId, templateId} (success_criteria 4).

      Wiring:
        - templatePatch?: TemplatePatchService added to ChatToolServices.
        - 3 register() calls in ChatToolRegistry.onModuleInit (15 → 18 tools).
        - 3 entries appended to TOOL_DEFINITIONS (alphabetised, byte-stable —
          BR-2 from chat module).
        - system-prompt.ts gains an explicit "NEVER respond with HTML, MJML, CSS"
          line (no interpolation, byte-stable).
        - chat.module.ts imports TemplatesModule.
        - tools re-exported from chat/index.ts so MCP server picks them up.
    files:
      - services/api/src/modules/chat/tools/af-propose-template-patch.tool.ts
      - services/api/src/modules/chat/tools/af-apply-template-patch.tool.ts
      - services/api/src/modules/chat/tools/af-revert-template-to-version.tool.ts
      - services/api/src/modules/chat/chat.tool-registry.ts
      - services/api/src/modules/chat/tool-definitions.ts
      - services/api/src/modules/chat/chat.types.ts
      - services/api/src/modules/chat/chat.module.ts
      - services/api/src/modules/chat/system-prompt.ts
      - services/api/src/modules/chat/index.ts
    depends_on: [patch-applier-service]
    verification: |
      lint + check-types clean. Boot log shows 18 tools. Tool name regex
      ^af_[a-z0-9_]+$ accepts all three. TOOL_DEFINITIONS byte-stable.
      Confirmation flow (write-tools e2e): first turn → confirmation_required;
      POST /confirmations 204; second turn replays with token → AgentAction +
      TemplateVersion + TemplateEdit row written.
    test_spec: |
      chat-template-tools.spec.ts (mocks TemplatePatchService, AgentActionWriter):
        1. af_propose happy path → status:preview, slotFillUsed:false.
        2. af_propose needs_clarification → status:needs_clarification, phrase echoed.
        3. af_propose rejects HTML in phrase field → BadRequest html_in_output (BR-1).
        4. af_apply via AgentActionWriter.execute → surface:in_app_chat,
           toolName:af_apply_template_patch, beforeState present.
        5. af_apply with executorKind=mcp → surface:mcp_stdio.
        6. af_revert AgentAction.args.targetVersion === inputs.targetVersionId (SC-04).
        7. tool-definitions byte-stable (stringify ×2).
        8. Tool name regex rejects misspelling.
        9. system-prompt.ts contains literal "NEVER respond with HTML, MJML, or CSS".
        10. Confirmation flow integration: 401 without token → 204 stage → execute.
    intake_ref: 'success_criteria 1,4,8; constraints: confirmation token reuse, tool registry'
    constraints:
      - 'Reuse feature 05 RedisConfirmationStore — do NOT reimplement.'
      - 'Tools exported from chat/index.ts so MCP picks them up (feature 02 contract).'
      - 'TOOL_DEFINITIONS alphabetised + byte-stable (chat module BR).'
      - 'Tool names match ^af_[a-z0-9_]+$.'
      - 'AgentAction emission transactional via AgentActionWriter.'
    integration: 'Anthropic via SlotFillerService for slot_patch; otherwise zero LLM calls.'

  - id: web-side-by-side-preview-and-banner
    title: 'Frontend: side-by-side before/after preview + apply confirmation banner'
    description: |
      Wires af_propose_template_patch tool result into a dedicated UI block.
      TemplatePatchPreview: two TemplatePreviewIframe side-by-side (sandbox=
      'allow-same-origin' only, NO allow-scripts). "Before"/"After" labels +
      rationale + Token-only/Slot-fill badge.
      TemplatePatchApplyBanner: yellow background, "Apply 'warmer' to <template>?",
      Apply / Discard buttons, 60s countdown.
      Chat slide-over message renderer: when toolName === af_propose_template_patch,
      render <TemplatePatchPreview> instead of default JSON view.
      needs_clarification → inline notice with phrase echoed + suggested phrases.
    files:
      - apps/web/src/components/templates/TemplatePatchPreview.tsx
      - apps/web/src/components/templates/TemplatePatchApplyBanner.tsx
      - apps/web/src/components/chat/  (chat slide-over message renderer — small edit)
    depends_on: [chat-and-mcp-tool-registration]
    verification: |
      web lint + check-types clean. Component tests pass. Both iframes have
      sandbox='allow-same-origin' (no allow-scripts — assert via test).
    test_spec: |
      TemplatePatchPreview.test.tsx + TemplatePatchApplyBanner.test.tsx +
      chat preview-routing test:
        1. Two iframes with correct srcDoc.
        2. Both iframes sandbox==='allow-same-origin' (no allow-scripts — SC 5).
        3. patchKind=slot_patch + slotFillUsed=true → 'Slot-fill' badge.
        4. Banner: 60s countdown; Apply calls onApply(token); Discard calls onCancel.
        5. Chat renderer routes af_propose_template_patch result → preview component;
           needs_clarification → inline notice; other tools → existing JSON view.
        6. No dangerouslySetInnerHTML in component (fs grep assertion).
        7. Banner text contains "Apply" + phrase from props (SC 1).
    intake_ref: 'success_criteria 1,5,8'
    constraints:
      - 'Iframe sandbox=allow-same-origin only; NO allow-scripts (SC 5).'
      - 'No new shadcn components.'
      - 'No new Date(string); use Luxon or pre-formatted props.'
      - 'Tests TZ=UTC.'
    integration: 'Consumes SSE event stream from feature 03 — no new HTTP routes.'

execution_order:
  - schema-template-edits-and-parent-version
  - vibe-token-translator
  - patch-applier-service
  - chat-and-mcp-tool-registration
  - web-side-by-side-preview-and-banner

risks:
  - 'vibe-table calibration: HSL +45° / saturation +5pp / WCAG 4.5:1 are subjective. Pin all phrases in vibe-translator.spec.ts; expect post-merge tweaks.'
  - 'MCP confirmation token round-trip: founderId must come from api-key context (not JWT) when surface=mcp_stdio. Test in mcp-mode confirmation flow.'
  - 'Schema migration ordering: parentVersionId nullable + onDelete:SetNull; existing v1 rows have null parents — fine.'
  - 'Tool registry surface area growth (15 → 18): tool definitions must be byte-stable for prompt-cache hit rate. No interpolation, no Date.now.'
  - 'brand_patch cross-template blast radius: brand_patch affects ALL templates derived from BrandProfile. Propose response must include affectedTemplateCount so banner can surface ("This will change every template that uses your active brand profile").'

assumptions:
  - 'intent_qa Q1 (vibe→token table): LLM picks dimension; hand-tuned table picks magnitude. Translator never calls Anthropic for token math.'
  - 'intent_qa Q2 (no WYSIWYG): UI is preview iframes + yellow apply banner; no drag/drop.'
  - 'BrandProfileService.manualUpdate from feature 06 is canonical mutate path for palette/typography.'
  - 'TemplateVersion lineage via self-relation; no UPDATE statements on existing rows.'
  - 'MCP server consumes tool exports from services/api/src/modules/chat/index.ts (feature 02 contract).'
  - 'Feature 05 RedisConfirmationStore HMAC + GETDEL flow unchanged; new tools opt in via confirmationRequired:true.'

coverage:
  - { requirement_id: 'SC-08-01', text: 'Side-by-side preview + apply writes new TemplateVersion', covered_by: [vibe-token-translator, patch-applier-service, chat-and-mcp-tool-registration, web-side-by-side-preview-and-banner] }
  - { requirement_id: 'SC-08-02', text: 'Vibe-to-token table hand-tuned + unit tests pin every phrase', covered_by: [vibe-token-translator] }
  - { requirement_id: 'SC-08-03', text: 'Patch chains compose; each = separate TemplateVersion', covered_by: [schema-template-edits-and-parent-version, patch-applier-service] }
  - { requirement_id: 'SC-08-04', text: 'af_revert_template_to_version restores prior version + AgentAction', covered_by: [patch-applier-service, chat-and-mcp-tool-registration] }
  - { requirement_id: 'SC-08-05', text: 'Sandboxed iframe; no JS injection via patches', covered_by: [patch-applier-service, web-side-by-side-preview-and-banner] }
  - { requirement_id: 'SC-08-06', text: 'Cost ≤ $0.03/turn; zero for token-only', covered_by: [patch-applier-service, vibe-token-translator] }
  - { requirement_id: 'SC-08-07', text: 'Latency <500ms token-only; <3s slot-fill', covered_by: [patch-applier-service, vibe-token-translator] }
  - { requirement_id: 'SC-08-08', text: 'MCP clients can call propose/apply with confirmation tokens', covered_by: [chat-and-mcp-tool-registration] }
  - { requirement_id: 'BR-08-01', text: 'Chat returns patches, never HTML strings', covered_by: [patch-applier-service, chat-and-mcp-tool-registration] }
  - { requirement_id: 'BR-08-02', text: 'TemplateVersion append-only; revert = new row', covered_by: [schema-template-edits-and-parent-version, patch-applier-service] }
  - { requirement_id: 'BR-08-03', text: 'Vibe-to-token mappings exhaustive; needs_clarification fallback', covered_by: [vibe-token-translator, chat-and-mcp-tool-registration] }

lint_commands: ['pnpm lint', 'pnpm check-types']
test_commands: ['pnpm --filter ./services/api test', 'pnpm --filter ./apps/web test']
test_coverage_pct: 0.85
```
