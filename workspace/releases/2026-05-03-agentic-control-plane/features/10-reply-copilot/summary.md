# Summary — Feature 10: reply-copilot

## Goal

Inbound replies get tone+intent+extractedData via single Anthropic call. Auto-draft reply for approval-eligible intents. Auto-suppress on explicit unsubscribe (en/es/ru). Founder approves/skips/edits/regenerates. SendOrchestrator guards REQ-072: AI does not auto-send.

## Tasks completed

1. `schema-replydraft-and-intent@aa6d9b5` — ReplyIntent enum (8), ReplyDraftStatus enum (4), Reply.intent / extractedData / dismissedDraftAt, ReplyDraft model, Suppression.user_request_inbound, EmailSendLog draftId nullable + replyDraftId XOR CHECK constraint.
2. `copilot-analyser-and-suppression@78357d1` — ReplyCopilotAnalyserService: single haiku-4-5 call (forced tool-use, max_tokens=800, cache_control:ephemeral). ExplicitUnsubscribeDetector (en/es/ru, 100% precision on 103+103 fixture). Persistence in single $transaction.
3. `replydraft-approve-skip-with-orchestrator-guard@499bd09` — ReplyDraftService (approveAndSend / skip / editAndSave / regenerate), wrapped in AgentActionWriter. SendOrchestrator.sendReplyDraft with REQ-072 LOAD-BEARING GUARD. 4 REST routes + In-Reply-To threading.
4. `chat-tools-summarize-and-compose@d77cdf6` — af_summarize_replies (read), af_compose_reply_draft (write, confirmation). TOOL_DEFINITIONS 22 → 24. ChatModule imports ReplyHandlingModule.
5. `frontend-reply-detail-actions@e3caf1e` — IntentChip, ExtractedDataCard, ReplyDraftPreview components. replies.tsx Intent column + filter. reply-detail.tsx wires all 3 components with action callbacks. 69 tests.

## Success criteria results

All 8 success criteria + 3 business rules pass (see `verification.md`).

## Pipeline metrics

- **Files changed:** ~50 across the feature branch
- **Lines added:** ~5,400
- **Tests:** 194 reply-handling + 35 reply-draft + chat extensions + 69 web = **~298 new/updated tests**, all green
- **Tool count:** 22 → 24
- **Migrations:** 1 (`20260504240000_reply_copilot`)
- **No new top-level deps**

## Notable decisions

- **Single-call Anthropic optimization:** classify + extract + draft in ONE haiku-4-5 forced tool-use call with max_tokens=800. cache_control:ephemeral on byte-stable system prompt.
- **REQ-072 guard is the load-bearing trust check.** SendOrchestrator.sendReplyDraft REJECTS without a matching AgentAction (toolName=af_approve_reply_draft, status=executed, afterState.replyDraftId). Test asserts both reject + accept paths.
- **Auto-suppression requires BOTH classifier intent AND detector match** — defence in depth against false positives. ≥98% precision target met (100% on 103 fixture).
- **EmailSendLog XOR draftId/replyDraftId** via DB CHECK constraint — single hallucination log surface for both Draft and ReplyDraft sends.
- **ReplyDraft is append-only.** Edit creates a new row; previous status flips to 'superseded'. Audit log preserved.
- **Frontend: no new state library** — React Router 7 useFetcher + refetch pattern.
- **Russian Cyrillic regex** doesn't use `\b` word boundaries (don't work with non-Latin); patterns use bare Cyrillic + adjacent context.

## Migrations to apply

After merging:
```bash
pnpm --filter ./services/api prisma migrate deploy
```

(No data backfill needed; intent / extractedData / dismissedDraftAt are nullable.)

## Pre-existing issues, not addressed

Same set: knowledge-base/onboarding-import + ai-engine/claude-draft + queues + lifecycle modules — all unrelated.
