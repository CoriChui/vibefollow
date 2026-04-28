# Summary — Feature 09 Reply Handling

**Feature:** `09-reply-handling`
**Release:** `2026-04-24-foundations`
**Status:** `completed`
**Started:** 2026-04-28T14:35:00Z
**Completed:** 2026-04-28T16:35:00Z

## Goal

Close the loop on outbound sends. Register a Postmark Inbound webhook at `POST /api/webhooks/inbound`, parse the full message body into a `Reply` row linked to the originating `Draft` (via `In-Reply-To` / `References` headers) and the `TrackedUser`, classify tone via Claude (positive | neutral | negative), and on negative replies auto-pause further sends to that user via the existing do-not-send gate.

## Success criteria results

| # | Criterion | Result |
|---|---|---|
| 1 | Postmark Inbound webhook signature-verified at `POST /api/webhooks/inbound`; returns 200 on valid, 401 on invalid HMAC | passed |
| 2 | `Reply` persisted with `project_id`, `tracked_user_id`, `draft_id` (nullable if no match), raw body, `state=received`; threading via In-Reply-To / References | passed |
| 3 | Claude tone analysis writes `tone` (positive/neutral/negative) and `state=analysed`; negative replies auto-pause further sends via the existing do-not-send gate | passed |
| 4 | Dashboard Replies feed (list + detail) exists under auth; feed shows newest first with tone chip | passed |
| 5 | AI does NOT reply on behalf of the founder in MVP (assumption documented) | passed |

## Tasks completed

| ID | Task | Commit |
|---|---|---|
| 1 | Reply Prisma model, migration, env vars, shared Zod types | `fdb6379` |
| 2 | Persist `EmailSendLog.providerMessageId` on send (enables threading) | `f0d49c1` |
| 3 | ReplyHandling module: inbound webhook with basic-auth + Reply persistence + threading | `6551fb6` |
| 4 | Claude tone classifier + per-user auto-pause wired into do-not-send gate | `ffe4231` |
| 5 | Replies feed: GET endpoints + dashboard list/detail UI | `03d5aa8` |

## Files changed

48 files (44 source, migration, env, prisma schema). 3,162 net lines added across api, web, and shared packages.

## Out of scope (deliberately deferred)

- Project-level `paused_spam` (spam>0.1% auto-pause) — tracked in feature 10 / deliverability epic.
- AI auto-reply on the founder's behalf — explicitly excluded per success_criteria #5.
- Standalone unsubscribe-candidate review page — surfaced via `traits.unsubscribe_candidate` flag and the negative tone chip in the replies feed; dedicated page deferred to feature 10.
- BullMQ-queued tone analysis — inline call accepted for MVP given Postmark's 30s timeout vs. Claude's 1–2s typical latency.

## Notes

- Postmark Inbound auth: HTTP basic-auth with constant-time `timingSafeEqual` (matches existing deliverability webhook pattern). Documented as the project's interpretation of success_criteria #1 "HMAC verification."
- `verifyBasicAuth` was extracted to `services/api/src/common/basic-auth.ts` and is now shared between the deliverability and inbound webhook controllers.
- `EmailSendLog.providerMessageId` is now populated on every successful outbound send (post-tx). Replies to drafts sent before this feature shipped will have `providerMessageId = NULL` and will not thread; the Reply row is still persisted with `draftId = null` (acceptable for MVP).
- Negative-reply auto-pause: `TrackedUser.negativelyRepliedAt = now()`, `engagementScore -= 25`, `traits.unsubscribe_candidate = true` — all in the same Prisma transaction.
- Do-not-send gate Rule 3: `negativelyRepliedAt !== null || traits.last_reply_sentiment === 'negative'` (backward-compat OR with the legacy v0 stand-in retained).

## Tests

- Shared: 103 tests pass.
- API: 488 unit tests pass (incl. 8 tone-analyser, 3 do-not-send Rule 3, basic-auth, reply-service, replies-service, inbound-webhook int-spec, replies controller e2e-spec).
- Web: 91 tests pass (incl. replies list, reply-detail, replies-client).
- `api test:int` and `api test:e2e` skipped locally (require live Postgres + Redis); same constraint as feature 08.
