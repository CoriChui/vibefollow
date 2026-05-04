# Plan — Feature 10: Reply co-pilot

Goal: Inbound replies get tone+intent+extractedData; auto-draft reply for approval-eligible intents; auto-suppress on explicit unsubscribe; founder approves/skips/edits; SendOrchestrator guards REQ-072 (no AI auto-send).

```yaml
# plan output
tasks:
  - id: schema-replydraft-and-intent
    title: 'Schema: ReplyIntent + Reply.intent/extractedData/dismissedDraftAt + ReplyDraft + Suppression.user_request_inbound'
    description: |
      Additive schema extension:
      - ReplyIntent enum (8 values).
      - Reply: + intent ReplyIntent?, + extractedData Json?, + dismissedDraftAt Timestamptz?,
        + replyDrafts ReplyDraft[].
      - ReplyDraftStatus enum (pending|approved|skipped|superseded).
      - ReplyDraft model (template_drafts shape pattern): id, replyId (cascade), projectId
        (cascade), bodyText, bodyHtml?, status, generatedAt, approvedAt?, approvedByFounderId?,
        agentActionId?, providerMessageId?, createdAt, updatedAt. Indexes: [replyId, generatedAt desc],
        [projectId, status, generatedAt desc].
      - SuppressionStatus enum: + user_request_inbound.
      - EmailSendLog: make draftId nullable, add replyDraftId (FK ReplyDraft, nullable, unique),
        check constraint draftId XOR replyDraftId NOT NULL (allows the existing hallucination
        log to record both Draft sends and ReplyDraft sends).
      - Reverse relations on Founder + AgentAction.
      Migration purely additive.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/<TS>_reply_copilot/migration.sql
    depends_on: []
    verification: |
      prisma migrate dev applies cleanly. db:generate produces typed Prisma client. check-types
      green. Cascade-delete: deleting Reply also removes its ReplyDrafts.
    test_spec: |
      services/api/src/modules/reply-handling/reply-draft.schema.spec.ts:
        - ReplyIntent enum has all 8 values.
        - ReplyDraftStatus has 4 values.
        - SuppressionStatus includes user_request_inbound.
        - Cascade-delete Reply removes ReplyDraft.
        - EmailSendLog XOR constraint: row with neither draftId nor replyDraftId rejected;
          row with both rejected.
    intake_ref: 'gaps:Reply (feature 01); domain_model:Reply, Suppression'
    constraints:
      - 'Schema additions purely additive — no NOT NULL on existing rows, no rename.'
      - 'EmailSendLog.draftId becomes nullable; XOR check constraint enforces exactly-one-of.'
    integration: 'Local Prisma + Postgres only.'

  - id: copilot-analyser-and-suppression
    title: 'ReplyCopilotAnalyserService: single-call classify + extract + draft + auto-suppression'
    description: |
      Replace ToneAnalyserService.analyse with new ReplyCopilotAnalyserService.analyse(replyId).

      One Anthropic Haiku call (claude-haiku-4-5; ANTHROPIC_CHAT_MODEL) with forced tool-use
      'classify_extract_draft' returning:
        { tone, intent, reasoning, extractedData: { meetingProposals?, requestedFeatures?,
          blockers?, competitorMentions? }, draftBody: string | null }
      Constraints: draftBody=null for unsubscribe_intent / out_of_office. cache_control:ephemeral
      on system block. max_tokens: 800.

      Persistence in single $transaction:
        1. Update Reply: tone, intent, extractedData, state='analysed', analysedAt, toneReasoning.
        2. If tone=='negative': existing TrackedUser side effects ported from ToneAnalyserService.
        3. If intent=='unsubscribe_intent' AND ExplicitUnsubscribeDetector matches:
             upsert Suppression { projectId, emailLower, status: 'user_request_inbound',
             source: 'reply_inbound' } via [projectId, emailLower] unique.
        4. If intent ∈ {interested, objection, question, meeting_request, support_issue}:
             create ReplyDraft { replyId, projectId, bodyText: draftBody, status: pending }.
        5. unsubscribe_intent / out_of_office: NO ReplyDraft.

      ExplicitUnsubscribeDetector: regex+keyword classifier (en, es, ru), case-insensitive.
      Hand-labeled fixture ≥100 examples per language with ≥98% precision (success_criteria 5).
      Used as a filter ON TOP of the LLM's intent='unsubscribe_intent' classification —
      both must match before writing Suppression.

      Wire into ReplyHandlingModule. Fire-and-forget contract preserved (never throws upward;
      failure → Reply.state='failed').
    files:
      - services/api/src/modules/reply-handling/reply-copilot-analyser.service.ts
      - services/api/src/modules/reply-handling/reply-copilot-analyser.service.spec.ts
      - services/api/src/modules/reply-handling/explicit-unsubscribe.detector.ts
      - services/api/src/modules/reply-handling/explicit-unsubscribe.detector.spec.ts
      - services/api/src/modules/reply-handling/__fixtures__/explicit-unsubscribe.fixture.json
      - services/api/src/modules/reply-handling/prompts/reply-copilot-system-prompt.ts
      - services/api/src/modules/reply-handling/reply.service.ts
      - services/api/src/modules/reply-handling/reply-handling.module.ts
      - packages/shared/src/schemas/reply-copilot.ts
    depends_on: [schema-replydraft-and-intent]
    verification: |
      check-types + lint clean. Single $transaction for persistence. Cost cap test confirms
      one Haiku call per reply (≤ $0.02). Detector precision ≥98% on fixture.
    test_spec: |
      reply-copilot-analyser.service.spec.ts:
        - intent=interested → Reply updated + ReplyDraft created with bodyText=draftBody.
        - intent=unsubscribe_intent + detector match → Suppression user_request_inbound, NO ReplyDraft.
        - intent=unsubscribe_intent + detector miss → Suppression NOT written; intent persisted.
        - intent=out_of_office → no ReplyDraft, no Suppression.
        - intent=meeting_request → extractedData.meetingProposals populated; ReplyDraft created.
        - ZodError on Anthropic response → Reply.state='failed'; no partial side effects.
      explicit-unsubscribe.detector.spec.ts:
        - ≥100 fixture examples per language (en, es, ru).
        - Positive class precision ≥0.98; negative class false-positive rate ≤2%.
        - Adversarial cases ('I'll unsubscribe later if it doesn't help') → no match.
      reply-copilot.int-spec.ts (Postmark inbound webhook → end-to-end persistence).
    intake_ref: 'SC-01, SC-02, SC-03, SC-05, SC-07; intent_qa Q2'
    constraints:
      - 'Single-call cost ≤ $0.02 per reply (SC-07).'
      - 'Suppression writes require BOTH classifier intent + detector match (R1 mitigation).'
      - 'No partial side effects on persistence failure.'
      - 'cache_control:ephemeral on system block.'
    integration: 'Anthropic Messages API (claude-haiku-4-5) for the single classify+extract+draft call.'

  - id: replydraft-approve-skip-with-orchestrator-guard
    title: 'ReplyDraftService (approve/skip/edit/regenerate) + SendOrchestrator REQ-072 guard + In-Reply-To threading'
    description: |
      ReplyDraftService methods:
        - approveAndSend(founderId, projectId, replyDraftId):
            wrap in AgentActionWriter.execute({ toolName: 'af_approve_reply_draft', surface }).
            Verify ownership via projects.getOwned. Load ReplyDraft (status=pending) + parent Reply.
            Call SendOrchestrator.sendReplyDraft(replyDraftId, { agentActionId }).
            Update ReplyDraft: status='approved', approvedAt, approvedByFounderId, agentActionId,
            providerMessageId.
        - skip(founderId, projectId, replyDraftId): AgentAction af_skip_reply_draft;
            ReplyDraft.status='skipped'; Reply.dismissedDraftAt=now.
        - regenerate(founderId, projectId, replyId): AgentAction af_compose_reply_draft;
            mark all existing ReplyDrafts for replyId status='superseded'; re-invoke
            ReplyCopilotAnalyserService.draftOnly() (re-uses one Haiku call but only persists
            new ReplyDraft, does not re-classify); return new ReplyDraft.
        - editAndSave(founderId, projectId, replyDraftId, { bodyText }): AgentAction
            af_edit_reply_draft; supersede current; create new ReplyDraft with edited bodyText
            (BR-3: append-only).

      SendOrchestrator.sendReplyDraft(replyDraftId, { agentActionId }):
        REQ-072 GUARD at entry: assert AgentAction row exists with toolName='af_approve_reply_draft',
        status='executed', afterState referencing replyDraftId. Reject otherwise with
        ReplyDraftSendForbiddenError.
        Build outbound MIMEMessage: subject "Re: <original>", body=bodyText (HTML if bodyHtml
        else text-only via existing renderer footer-injection). Headers: In-Reply-To +
        References from parent Reply.providerMessageId.
        Persist EmailSendLog with replyDraftId (XOR with draftId).

      RepliesController routes:
        POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/approve
        POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/skip
        POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/edit
        POST /api/projects/:projectId/replies/:replyId/regenerate
      JWT-guarded; getOwned at every endpoint.

      RepliesService.getOne / listForProject include latestReplyDraft (status=pending or latest)
      + intent + extractedData in response.
    files:
      - services/api/src/modules/reply-handling/reply-draft.service.ts
      - services/api/src/modules/reply-handling/reply-draft.service.spec.ts
      - services/api/src/modules/email-sending/send-orchestrator.service.ts
      - services/api/src/modules/email-sending/reply-send-orchestrator.spec.ts
      - services/api/src/modules/reply-handling/replies.controller.ts
      - services/api/src/modules/reply-handling/replies.controller.e2e-spec.ts
      - services/api/src/modules/reply-handling/replies.service.ts
      - services/api/src/modules/reply-handling/dto/approve-reply-draft.dto.ts
      - services/api/src/modules/reply-handling/dto/edit-reply-draft.dto.ts
      - services/api/src/modules/reply-handling/reply-handling.module.ts
      - services/api/src/modules/email-sending/email-sending.module.ts
    depends_on: [copilot-analyser-and-suppression]
    verification: |
      lint + check-types clean. Approve flow writes EmailSendLog with In-Reply-To from parent
      Reply.providerMessageId. SendOrchestrator REJECTS without matching AgentAction (REQ-072).
      ReplyDraft.status flips correctly across all 4 actions.
    test_spec: |
      reply-draft.service.spec.ts:
        - approveAndSend: status pending → approved; AgentAction af_approve_reply_draft; In-Reply-To
          header set; EmailSendLog row created.
        - skip: status → skipped; Reply.dismissedDraftAt set; no sender call.
        - regenerate: existing pending → superseded; new ReplyDraft created; AgentAction.
        - editAndSave: append-only; old preserved; new with edited bodyText (BR-3).
      reply-send-orchestrator.spec.ts:
        - sendReplyDraft REJECTS with ReplyDraftSendForbiddenError when no af_approve_reply_draft
          AgentAction exists (REQ-072 / BR-1).
        - ACCEPTS with matching AgentAction (status=executed, afterState matches).
      replies.controller.e2e-spec.ts:
        - POST approve → outbound email captured by mock sender; In-Reply-To header present.
        - POST skip → dismissedDraftAt set; sender NOT called.
    intake_ref: 'SC-04, SC-06, SC-08; BR-1, BR-3; intent_qa Q1'
    constraints:
      - 'REQ-072: AI does NOT auto-send. SendOrchestrator guard is load-bearing (BR-1).'
      - 'ReplyDraft is single-use; edit produces new row (BR-3).'
      - 'AgentAction every approve/skip/edit/regenerate (SC-08).'
      - 'EmailSendLog uses replyDraftId column (XOR with draftId).'
    integration: 'Reuses SendOrchestrator + EmailRenderer; Postmark outbound via existing path.'

  - id: chat-tools-summarize-and-compose
    title: 'Add 2 chat tools: af_summarize_replies (read) + af_compose_reply_draft (write)'
    description: |
      af_summarize_replies — read-only:
        Input: { sinceIso, limit?<=200, intentFilter?, toneFilter? }.
        Returns: { totalReplies, byIntent: [{intent, count, sampleSubjects[]}],
                   topThemes: [{theme, count, examples[]}] }.
        Aggregates Replies for ctx.projectId; groups by intent; surfaces top 3 themes from
        extractedData.

      af_compose_reply_draft — write, confirmation required:
        Input: { replyId: uuid }.
        Handler delegates to ReplyDraftService.regenerate().
        AgentAction wrapped via writer (already done inside regenerate).
        Returns: { replyDraftId, intent, bodyTextPreview }.

      Wire-up:
        - ChatToolServices: + replyDraftService, + replyAnalytics (for summarize).
        - ChatModule imports ReplyHandlingModule.
        - tool-definitions.ts: TOOL_COUNT 22 → 24, alphabetised. af_compose_reply_draft slots
          between af_compose_trigger_rule and af_delete_*; af_summarize_replies between
          af_skip_draft and af_toggle_*.
        - tool-definitions.spec.ts: assert length=24.
        - System prompt gains a brief reply-copilot guidance line (byte-stable).
    files:
      - services/api/src/modules/chat/tools/af-summarize-replies.tool.ts
      - services/api/src/modules/chat/tools/af-compose-reply-draft.tool.ts
      - services/api/src/modules/chat/tools/__tests__/af-summarize-replies.tool.spec.ts
      - services/api/src/modules/chat/tools/__tests__/af-compose-reply-draft.tool.spec.ts
      - services/api/src/modules/chat/tool-definitions.ts
      - services/api/src/modules/chat/tool-definitions.spec.ts
      - services/api/src/modules/chat/chat.types.ts
      - services/api/src/modules/chat/chat.module.ts
      - services/api/src/modules/chat/chat.write-tools.e2e-spec.ts
    depends_on: [replydraft-approve-skip-with-orchestrator-guard]
    verification: |
      check-types + lint clean. Tool count 22 → 24 alphabetically sorted, byte-stable.
      Confirmation flow round-trip for af_compose_reply_draft.
    test_spec: |
      af-summarize-replies.tool.spec.ts: 50-reply fixture across 8 intents → top 3 buckets
        ordered desc; intentFilter narrows; sinceIso boundary respected.
      af-compose-reply-draft.tool.spec.ts: handler calls regenerate; AgentAction created;
        prior pending ReplyDraft superseded.
      tool-definitions.spec.ts: length=24; alphabetical sort; byte-stable.
      chat.write-tools.e2e-spec.ts: confirmation gate round-trip.
    intake_ref: 'goal §Chat tools; SC-08'
    constraints:
      - 'Tool count 22 → 24; TOOL_DEFINITIONS alphabetical + byte-stable.'
      - 'af_compose_reply_draft requires confirmation (feature 05 contract).'
      - 'AgentAction emission via existing writer.'
    integration: 'Tools auto-surface in MCP via chat/index.ts (feature 02 contract).'

  - id: frontend-reply-detail-actions
    title: 'Frontend: replies list intent column + reply-detail with intent chip + extractedData + ReplyDraft preview + actions'
    description: |
      Extend replies.tsx (list): add Intent column with color-mapped chip; filter dropdown
      (8 values).

      reply-detail.tsx (extend or new):
        - Intent chip (color-mapped per value).
        - Extracted-data card: meetingProposals / requestedFeatures / blockers /
          competitorMentions sections; "No structured data extracted" empty state.
        - ReplyDraft preview with [Edit] [Approve & Send] [Skip] buttons.
        - For unsubscribe_intent: banner "Auto-suppressed; no reply suggested" (no actions).
        - For out_of_office: banner "User out of office" (no actions).
        - [Regenerate draft] button when draft exists or was skipped/superseded.

      Typed API client: apps/web/src/lib/api-replies.ts with approveReplyDraft / skipReplyDraft
      / editReplyDraft / regenerateReplyDraft / listReplies. Use React Router 7 useFetcher
      (existing pattern). No React Query, no Zustand.

      All date rendering via apps/web/src/lib/date-utils.ts (Luxon).
    files:
      - apps/web/src/routes/projects/replies.tsx
      - apps/web/src/routes/projects/reply-detail.tsx
      - apps/web/src/routes/projects/replies.test.tsx
      - apps/web/src/routes/projects/reply-detail.test.tsx
      - apps/web/src/lib/api-replies.ts
      - apps/web/src/components/intent-chip.tsx
      - apps/web/src/components/extracted-data-card.tsx
      - apps/web/src/components/reply-draft-preview.tsx
      - apps/web/src/components/reply-draft-preview.test.tsx
    depends_on: [replydraft-approve-skip-with-orchestrator-guard, chat-tools-summarize-and-compose]
    verification: |
      web check-types + lint clean. Component tests cover all 4 actions + 3 banner states.
    test_spec: |
      reply-detail.test.tsx:
        - intent='interested' renders 'Interested' chip (green).
        - extracted-data card surfaces meetingProposals + requestedFeatures.
        - [Approve & Send] click → POST /approve; in-flight disabled; success toast.
        - [Skip] click → POST /skip; "Skipped at ..." rendered.
        - [Edit] click → textarea pre-filled; Save POST /edit; new draft replaces old.
        - intent='unsubscribe_intent' → no [Approve & Send]; banner "Auto-suppressed".
        - intent='out_of_office' → banner "User out of office".
      replies.test.tsx: intent column renders; intent='objection' filter narrows API call.
      reply-draft-preview.test.tsx: snapshot 3 states (pending|approved|skipped).
    intake_ref: 'goal §UI changes; SC-04'
    constraints:
      - 'No new shadcn primitives; no new state library.'
      - 'Luxon-only dates.'
      - 'Tests TZ=UTC.'
    integration: 'Consumes new REST endpoints from task 3.'

execution_order:
  - schema-replydraft-and-intent
  - copilot-analyser-and-suppression
  - replydraft-approve-skip-with-orchestrator-guard
  - chat-tools-summarize-and-compose
  - frontend-reply-detail-actions

risks:
  - 'R1 PRECISION ≥98%: regex-only detector is brittle; chained quoted-text + sarcasm are
    edge cases. Mitigation: BOTH classifier intent + detector match required before writing
    Suppression; ≥100 fixture examples per language; adversarial negative class.'
  - 'R2 REQ-072 BYPASS: SendOrchestrator guard is the load-bearing trust check. Mitigation:
    code_invariant unit test asserts sendReplyDraft is the ONLY exported function producing
    EmailSendLog with replyDraftId set; eslint rule blocks raw prisma.emailSendLog.create
    outside orchestrator module.'
  - 'R3 SINGLE-CALL COST: forced tool-use with large extractedData JSON schema can balloon
    tokens. Mitigation: max_tokens=800; cache_control:ephemeral; CostTracker p95 assertion;
    tiered fallback (classify-only first, draft only if intent eligible) if breached.'
  - 'R4 MULTILINGUAL FIXTURE QUALITY: ≥100 labeled examples per language including chained-
    quoted-thread noise + adversarial sarcasm/hedged phrasings. Native ru/es speaker review
    logged in research-output.yaml.'
  - 'R5 EMAILSENDLOG SCHEMA TWEAK: making draftId nullable + adding replyDraftId may collide
    with feature 11 expectations. Mitigation: XOR check constraint; unit test for the
    constraint; verify hallucination-log code path against both columns.'

assumptions:
  - 'intent_qa Q1: founder-approval is the right ergonomics; SendOrchestrator guard is the
    code embodiment of REQ-072.'
  - 'intent_qa Q2: tone and intent are orthogonal; UI shows both chips.'
  - 'EmailSendLog.draftId becomes nullable in T1 (XOR with replyDraftId). Avoids parallel
    ReplyEmailSendLog table; reuses single hallucination-log surface.'
  - 'ANTHROPIC_CHAT_MODEL (haiku-4-5) shared with reply-copilot analyser; no new env var.'
  - 'ReplyTone enum unchanged; ReplyIntent additive. ReplyState NOT extended.'
  - 'af_compose_reply_draft requires confirmation (feature 05 contract); af_summarize_replies
    is read-only.'
  - 'Frontend uses React Router 7 useFetcher; no React Query, no Zustand.'

coverage:
  - { requirement_id: 'SC-10-01', text: 'Every reply gets tone+intent+extractedData', covered_by: [schema-replydraft-and-intent, copilot-analyser-and-suppression] }
  - { requirement_id: 'SC-10-02', text: 'ReplyDraft auto-generated within 30s for eligible intents', covered_by: [copilot-analyser-and-suppression] }
  - { requirement_id: 'SC-10-03', text: 'NO ReplyDraft for unsubscribe_intent / out_of_office', covered_by: [copilot-analyser-and-suppression] }
  - { requirement_id: 'SC-10-04', text: 'Founder approves → sends with In-Reply-To threading; skip records dismissedDraftAt', covered_by: [replydraft-approve-skip-with-orchestrator-guard, frontend-reply-detail-actions] }
  - { requirement_id: 'SC-10-05', text: 'Auto-suppression on explicit unsubscribe (en, es, ru) ≥98% precision', covered_by: [copilot-analyser-and-suppression] }
  - { requirement_id: 'SC-10-06', text: 'AI does NOT auto-send; SendOrchestrator rejects without explicit approval AgentAction', covered_by: [replydraft-approve-skip-with-orchestrator-guard] }
  - { requirement_id: 'SC-10-07', text: 'Cost ≤ $0.02/reply (single Haiku call)', covered_by: [copilot-analyser-and-suppression] }
  - { requirement_id: 'SC-10-08', text: 'AgentAction logs every approve/skip with before+after', covered_by: [replydraft-approve-skip-with-orchestrator-guard, chat-tools-summarize-and-compose] }
  - { requirement_id: 'BR-10-01', text: 'No reply sent without explicit approve AgentAction', covered_by: [replydraft-approve-skip-with-orchestrator-guard] }
  - { requirement_id: 'BR-10-02', text: 'Detected explicit unsubscribe immediately writes Suppression', covered_by: [copilot-analyser-and-suppression] }
  - { requirement_id: 'BR-10-03', text: 'ReplyDraft single-use; edit produces new row (audit)', covered_by: [replydraft-approve-skip-with-orchestrator-guard] }

lint_commands: ['pnpm lint', 'pnpm check-types']
test_commands: ['pnpm --filter ./services/api test', 'pnpm --filter ./apps/web test']
test_coverage_pct: 0.86
```
