# Email Render Quality — Phase 1 Plan

> subagent-driven. Fix three send-time render defects seen in real VibeSEO emails: (1) Russian/winback **preheader** on an English email, (2) **double greeting**, (3) **duplicate unsubscribe**. Phase 1 makes every project's email internally consistent (preheader + greeting follow the draft's own English content). The per-project multi-language *setting* is Phase 2 (separate plan).

**Root causes (confirmed by investigation):** the stored draft is clean — all three are injected at render. ① The preheader is generated once at template-creation (no language/purpose constraint), stored in `Template.slotDefaults.composition`, and reused verbatim on every send — `compileDraft` never overrides it from the draft. ② The body LLM emits its own salutation ("Hey Igor,") AND the composition has a separate GreetingComponent ("Hi {{first_name}}," → "there") — both render. ③ The footer is emitted via the MJML composer path AND potentially the `EmailRendererService` append path; exact duplication source to be pinned by a render test.

**Branch:** `feat/email-render-quality-phase1`. TDD. api tests `TZ=UTC`. Conventions: no `any`, no floating promises, Conventional Commits lowercase, NO AI attribution. Touch `services/api` only.

Key files (read before editing):
- `services/api/src/modules/templates/template-renderer.service.ts` — `compileDraft`, `injectDraftBody`, `substitutePlaceholdersInComposition`.
- `services/api/src/modules/ai-engine/.../system-prompt.ts` + `build-user-prompt.ts` (the per-user body LLM prompts — `grep -rl "lifecycle email" services/api/src/modules/ai-engine` to locate).
- `services/api/src/modules/templates/components/mjml-composer.service.ts` — `renderFooter`, `composeMjml`, `ComponentComposerService.render`.
- `services/api/src/modules/email-sending/email-renderer.service.ts` — `render` (the `usingCompiled` footer handoff).
- `services/api/src/modules/email-sending/render-brand-footer.ts`.
- `services/api/src/modules/email-sending/send-orchestrator.service.ts` — calls `compileDraft(draft, footerData)` then `renderer.render({compiledHtml,...})`.

---

## Task 1 — Preheader from the draft's own subject (Bug ①)

**File:** `template-renderer.service.ts` (`compileDraft`) + spec.

- [ ] In `compileDraft`, AFTER `injectDraftBody` and BEFORE `substitutePlaceholdersInComposition`, override the preheader component's text from the draft so the stale template default (Russian winback) is never used. Add a helper `overridePreheaderFromDraft(composition, draft)`:
  - find the `preheader` component; set its `text` to a derivation of the draft: prefer `draft.subject` (trimmed, truncated to 120 chars); if `subject` is empty, use the first sentence of `draft.bodyText` (truncate 120). If neither exists, leave the existing preheader.
  - return a new composition (immutable map, same style as `injectDraftBody`).
- [ ] Apply it in `compileDraft` only (NOT `compileDefaultForProject`, which has no draft — onboarding previews keep the template preheader).
- [ ] **Tests** (`template-renderer.service.spec.ts`): given a template whose composition preheader is `"Что помешало вам остаться"` and a draft with `subject="Welcome to VibeSEO, Igor"` + English `bodyText`, assert the rendered `<mj-preview>` contains the subject-derived English text and NOT the Russian default. Edge: empty subject → falls back to body's first sentence.
- [ ] `cd services/api && pnpm exec jest src/modules/templates/template-renderer` green. Commit `fix(api): derive email preheader from the draft subject, not the stale template default`.

## Task 2 — Kill the double greeting + personalize it (Bug ②)

**Files:** body LLM prompt file(s) under `ai-engine`; `template-renderer.service.ts` (`injectDraftBody` + `compileDraft`); `send-orchestrator.service.ts`; specs.

- [ ] **Prompt:** in the per-user body system prompt (and/or user prompt), add an explicit instruction: the body must **NOT** include a salutation/greeting line (e.g. "Hi {name},", "Hey {name},") — the template renders the greeting separately. Keep wording consistent with the file's style. Update any prompt snapshot/assertion test.
- [ ] **Defense-in-depth strip:** in `injectDraftBody`, before `splitParagraphs`, strip a leading greeting line from `source` when the first non-empty line matches `/^(hi|hey|hello|dear|hallo|privet|привет|здравствуйте)\b.*?[,!.]?\s*$/i` (short line, ≤ ~40 chars). Only strip the FIRST such line. Add a small `stripLeadingGreeting(text): string` helper + unit test.
- [ ] **Personalize the kept greeting:** the surviving greeting is the composition's GreetingComponent ("Hi {{first_name}},"). Plumb the recipient's first name so `{{first_name}}` resolves to the real name instead of the "there" fallback:
  - add an optional `recipientFirstName?: string | null` param to `compileDraft` (and thread it into `substitutePlaceholdersInComposition` so `{{first_name}}` uses it when present, else the existing "there" fallback).
  - in `send-orchestrator.service.ts`, pass the tracked user's first name (derive from `trackedUser.traits`/name as the codebase already does elsewhere) into `compileDraft`.
- [ ] **Tests:** (a) `injectDraftBody`/`stripLeadingGreeting`: body starting `"Hey Igor,\n\nThanks..."` → rendered output has exactly ONE salutation line. (b) `compileDraft` with `recipientFirstName="Igor"` → greeting renders "Hi Igor," not "Hi there,". (c) prompt test asserts the no-salutation instruction is present.
- [ ] `cd services/api && pnpm exec jest src/modules/templates src/modules/ai-engine src/modules/email-sending` green. Commit `fix(api): single personalized greeting — body omits salutation, greeting component uses real name`.

## Task 3 — One unsubscribe in the footer (Bug ③)

**Files:** render test first; then `mjml-composer.service.ts` / `email-renderer.service.ts` / `render-brand-footer.ts` as the pin dictates; specs.

- [ ] **Pin it with a failing test FIRST.** Write a test that drives the REAL render path for a draft with a default `plain` template + `FooterData{recipientEmail set, unsubscribeUrl}` (mirror how `SendOrchestrator` calls `compileDraft` then `EmailRendererService.render`), and assert the final HTML contains exactly ONE `>Unsubscribe<` (and one `<a ... unsubscribe ...>`). Run it — it MUST fail showing 2. This confirms the exact duplication source (composer footer + EmailRenderer append, or an `<mj-raw>` dual-emit). Report what the test reveals.
- [ ] **Fix to one source of truth.** Based on what the test shows, make the footer render exactly once. Likely fix: the footer-ownership handoff between `ComponentComposerService.render` (which renders the FooterComponent when `footer` is passed) and `EmailRendererService.render` (which appends a footer when `!usingCompiled`) — ensure exactly one path emits the unsubscribe for a given send. Do not break: the RFC 8058 `List-Unsubscribe` *header* (separate from the body link — must stay), the FAIL-CLOSED empty-URL guard, and `compileDefaultForProject`/reply send paths.
- [ ] Re-run the test → exactly one unsubscribe. Add a regression test for the reply-send path too if it shares the footer code.
- [ ] `cd services/api && pnpm exec jest src/modules/templates src/modules/email-sending` green. Commit `fix(api): render the unsubscribe footer exactly once`.

## Task 4 — Verify, deploy, resume VibeSEO
- [ ] Full api suite + `pnpm turbo check-types lint build --filter=@ai-revenue-manager/api` green. Final review of the diff: preheader override only in compileDraft; greeting single + personalized; one unsubscribe; List-Unsubscribe header intact; no FAIL-CLOSED regressions.
- [ ] Merge → push → deploy.
- [ ] **Re-render one of VibeSEO's 262 held drafts** (a controller/test-send or a one-off) and eyeball: English preheader, single "Hi Igor,", single unsubscribe.
- [ ] Resume VibeSEO: `UPDATE projects SET status='active' WHERE name='VIbeSeo'` so the 262 flush clean (still 20/h, quiet-hours respected).

## Notes
- Phase 1 fixes internal consistency: VibeSEO's body is English, so preheader (from English subject) + greeting + body are all English. Non-English projects' true language support = Phase 2 (per-project language setting + onboarding detection).
- Don't regress the FAIL-CLOSED invariants (unresolvable_cta_url throws before the DB txn; empty unsubscribe URL throws).
- The preheader override also future-proofs language: once bodies are generated in the project language (Phase 2), the subject-derived preheader follows automatically.
