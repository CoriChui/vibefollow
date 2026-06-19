# Mailing-Address: Soft Gate + Visibility + Send-now — Plan

> subagent-driven. **Decision (founder): SOFT gate** — send even when the mailing address is blank, but warn persistently. Risk (CAN-SPAM non-compliance + spam-flagging) was surfaced and accepted; mitigated by auto-prefill (most projects won't be blank) + a loud warning.

**Branch:** `feat/mailing-address-gate-ux`.

Backend already has: `useSettings`/`useUpdateSettings`, `fetchFooterSuggestions` (brand-scraped mailingAddress candidate), settings update endpoint, cohort `send-now` (force_send). Cluster send-now does NOT exist yet.

---

## Task 1 (backend): soften the mailing-address gate

**File:** `services/api/src/modules/drafts/drafts-deadline.processor.ts` (+ spec).

- [ ] Replace the **step-3b defer block** (currently: when `mailingAddress===''` → bump all stale drafts +24h, log `skipped_missing_mailing_address`, `return result`) with a **non-blocking warning**:
  ```ts
  const mailingAddress = (setting?.mailingAddress ?? '').trim();
  if (mailingAddress === '') {
    // SOFT gate (product decision): send anyway, but log it. CAN-SPAM ideally
    // wants a physical address; the dashboard/queue surface a persistent
    // warning prompting the founder to add one. We do NOT defer.
    this.logger.warn({ projectId }, 'sending_without_mailing_address');
  }
  // fall through to the normal send path — NO defer, NO early return
  ```
  Keep everything after (DKIM gate, throttle, quiet hours, due-drafts send) unchanged. Remove the now-unused `skipped_missing_mailing_address` result field (or keep it at 0 for back-compat — implementer's call, just don't break the result type consumers).
- [ ] **Spec:** the existing test asserting "missing mailing address defers all drafts" must flip to "missing mailing address does NOT defer — drafts still send (logs sending_without_mailing_address)". Keep the DKIM/throttle/quiet tests intact.
- [ ] `cd services/api && pnpm exec jest src/modules/drafts/drafts-deadline.processor.spec.ts` green; `pnpm turbo check-types lint --filter=@ai-revenue-manager/api` clean. Commit `fix(api): soft mailing-address gate — send with a warning instead of deferring`.

## Task 2 (backend): cluster-level "Send now"

**Files:** `services/api/src/modules/drafts/cluster-actions.service.ts`, `cluster-actions.controller.ts` (+ specs).

- [ ] Mirror `approveCluster`: add `sendNowCluster(founderId, dto:{triggerRule,status})` → `updateMany({ where:{ projectId, triggerRule, status }, data:{ status: 'approved', forceSend: true, deadlineAt: <now> } })` so the next cron tick sends them immediately, bypassing quiet hours (mirror how the cohort `sendNow`/force_send works — read `cohort-actions.service` `sendNow`/`force_send` for the exact field set). Return `{ triggerRule, status, affected }`.
- [ ] Controller: `POST /api/projects/:projectId/draft-clusters/send-now` (mirror the existing cluster approve/skip/postpone endpoint shape + DTO). 
- [ ] Specs for the service + controller. Commit `feat(api): cluster-level send-now (force_send) bulk action`.

## Task 3 (frontend): persistent warning banner + cluster Send-now button

**Files:** new `apps/web/src/components/mailing-address-banner.tsx`, `apps/web/src/components/dashboard-layout.tsx`, `apps/web/src/lib/cluster-actions-client.ts`, `apps/web/src/components/cluster-card.tsx` (+ tests).

- [ ] **Banner** (`mailing-address-banner.tsx`): takes `projectId`; `useSettings`; renders nothing when `mailingAddress` set; when blank renders a persistent `role="status"` warning: *"⚠️ You're sending without a mailing address — it's required by CAN-SPAM and hurts deliverability. [Add it in Settings →]"* deep-linking to `/projects/settings` (the Email-footer section). Mount in `dashboard-layout.tsx` top of content. (Note the wording is "you're sending without" — NOT "paused" — since the soft gate now sends.)
- [ ] **Cluster Send-now button** (`cluster-card.tsx`): add a `'sendNow'` action alongside Approve/Skip/Postpone (it has `busy: 'approve'|'skip'|'postpone'` → add `'sendNow'`), with a confirmation modal (like approve-all). Wire to a new `sendNowDraftCluster(projectId, {triggerRule,status})` in `cluster-actions-client.ts` → `POST /api/projects/:projectId/draft-clusters/send-now`. Show it on the Approved/Needs-review clusters where it makes sense.
- [ ] Tests: banner renders iff blank + links to settings; cluster card shows "Send now" + calls the client. 
- [ ] Commit `feat(web): mailing-address warning banner + cluster send-now button`.

## Task 4 (frontend): onboarding prefill of the mailing address

**File:** `apps/web/src/routes/onboarding/reveal.tsx` (+ test).

- [ ] Add a Mailing-address field to the reveal step; prefill from `fetchFooterSuggestions(projectId)` candidate when `useSettings().mailingAddress` is blank; save via `useUpdateSettings` on continue. Don't hard-block continuing (soft). Inline note: "Used in your email footer (legally required to send)." Tests: renders, prefills from candidate, saves.
- [ ] Commit `feat(web): prefill mailing address in onboarding from the brand scrape`.

## Task 5: verify + deploy + unblock Уктам
- [ ] Full api + web suites + typecheck/lint/build green; final review.
- [ ] Merge → push → deploy. The soft gate (Task 1) **immediately unblocks Уктам's 648** on deploy (they'll send at 20/h) — even before he adds the address.

## Notes
- Order: Task 1 (urgent unblock) + Task 2 backend first, then frontend (Tasks 3–4 use the new endpoint).
- Soft gate is global (all projects). Risk accepted by the founder; auto-prefill + banner minimize blank-address sends.
