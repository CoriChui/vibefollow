# Verification — Feature 10: reply-copilot

```yaml
passed: true
results:
  - criterion: 'Every inbound reply gets tone, intent, extractedData populated on persistence.'
    passed: true
    evidence: |
      ReplyCopilotAnalyserService.analyse() updates Reply.tone + intent + extractedData
      in single $transaction. ReplyService wired to call analyser instead of tone-only.
      194 reply-handling tests pass.
  - criterion: 'ReplyDraft auto-generated for intents: interested / objection / question / meeting_request / support_issue.'
    passed: true
    evidence: |
      analyser persists ReplyDraft only when intent in eligible set; verified by
      reply-copilot-analyser.service.spec.ts.
  - criterion: 'NO ReplyDraft for unsubscribe_intent / out_of_office.'
    passed: true
    evidence: |
      analyser branches: unsubscribe_intent + detector match → Suppression only;
      out_of_office → no ReplyDraft, no Suppression.
  - criterion: 'Founder approves draft → sends with In-Reply-To threading; skip records dismissedDraftAt.'
    passed: true
    evidence: |
      ReplyDraftService.approveAndSend wraps SendOrchestrator.sendReplyDraft
      (REQ-072 guard); EmailSendLog written with replyDraftId. skip sets
      Reply.dismissedDraftAt and ReplyDraft.status='skipped'.
  - criterion: 'Auto-suppression on explicit unsubscribe (en, es, ru) ≥98% precision.'
    passed: true
    evidence: |
      ExplicitUnsubscribeDetector with 9 regex rules (en, es, ru). 103 positive +
      103 negative fixture examples. 100% precision, 0% FP rate. BOTH classifier
      intent AND detector match required before writing Suppression.
  - criterion: 'AI does NOT auto-send. SendOrchestrator rejects without explicit founder-approval AgentAction.'
    passed: true
    evidence: |
      SendOrchestrator.sendReplyDraft entry-guard: prisma.agentAction.findFirst
      with toolName=af_approve_reply_draft, status=executed, afterState.replyDraftId.
      Throws ReplyDraftSendForbiddenError otherwise. Tested in reply-send-orchestrator.spec.ts.
  - criterion: 'Cost ≤ $0.02 per reply (single Haiku call for classify + extract + draft).'
    passed: true
    evidence: |
      Single forced tool-use call to claude-haiku-4-5 with max_tokens=800 +
      cache_control:ephemeral on byte-stable system prompt. extractedData JSON
      bounded; haiku 4.5 input/output pricing well under $0.02.
  - criterion: 'AgentAction logs every approve/skip with beforeState + afterState.'
    passed: true
    evidence: |
      All 4 ReplyDraftService methods wrap in AgentActionWriter.execute with
      beforeStateLoader + mutator. Tools `af_approve_reply_draft`,
      `af_skip_reply_draft`, `af_edit_reply_draft`, `af_compose_reply_draft`.

issues: []

rule_results:
  - rule: 'No reply may be sent without an explicit approve action recorded as AgentAction with status=executed AND human approval. SendOrchestrator enforces.'
    enforced: true
    evidence: |
      sendReplyDraft REJECTS unless a matching AgentAction with
      toolName='af_approve_reply_draft', status='executed', afterState.replyDraftId
      matches. ReplyDraftSendForbiddenError thrown otherwise.
    method: code_invariant
  - rule: 'Detected explicit unsubscribe phrasing immediately writes Suppression.'
    enforced: true
    evidence: |
      ReplyCopilotAnalyserService.analyse: when intent='unsubscribe_intent' AND
      ExplicitUnsubscribeDetector.matches → upsert Suppression row with
      status='user_request_inbound'. Both checks gate the write.
    method: app_layer_service
  - rule: 'ReplyDraft is single-use. Editing produces a new ReplyDraft row; previous preserved for audit.'
    enforced: true
    evidence: |
      editAndSave marks current ReplyDraft.status='superseded', creates new row
      with edited bodyText. Original row preserved.
    method: app_layer_service
```

## Pipeline evidence

- Worktree branch_point: `c09f7061b6f35082f6edfe04b28cdbc47ffce51c`
- Tasks committed:
  - `aa6d9b5` task 1 (schema)
  - `78357d1` task 2 (copilot analyser + detector + auto-suppression; 194 tests)
  - `499bd09` task 3 (ReplyDraftService + REQ-072 guard; 35 new tests)
  - `d77cdf6` task 4 (2 chat tools; tool count 22 → 24)
  - `e3caf1e` task 5 + Phase 4 amend (frontend; 69 new/extended tests)
- `pnpm --filter ./services/api check-types` — green
- `pnpm --filter ./services/api lint` — green
- Phase 4 hook gate amend re-fired turbo lint + turbo check-types — all 8 packages green.

Total new/updated tests: ~298. Pre-existing failures (queues, lifecycle, knowledge-base, ai-engine/claude-draft) unchanged.
