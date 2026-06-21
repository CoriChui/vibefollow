# Per-Project Email Language — Phase 2 Plan

> subagent-driven. Make every email render in ONE project-chosen language (subject, preheader, greeting, body all consistent). Design (approved): a per-project **language** setting, **auto-detected** from the brand content as the default, **founder-overridable** in settings, enforced across BOTH generation paths. Phase 1 already fixed internal consistency for English; Phase 2 makes non-English projects fully native.

**Branch:** `feat/email-language-phase2`. TDD. api tests TZ=UTC. Conventions: no `any`, no floating promises, Conventional Commits lowercase, NO AI attribution.

**Decisions (locked):**
- Storage: `settings.language` — nullable BCP-47 code (e.g. `en`, `ru`, `es`). `null` ⇒ fall back to `en`.
- Resolution: effective language = `setting.language ?? 'en'`. The detected value is WRITTEN into `setting.language` at onboarding (concrete + overridable), not re-detected each send.
- Detection: one cheap Haiku classification of the brand content → BCP-47 code, run during brand capture / before template generation.
- Enforcement: pass the effective language to `ComponentDataGenerator` (greeting/preheader/subject samples) AND `ClaudeDraftService` (subject + body). Both prompts get an explicit "write ALL copy in {language}".
- New projects get an in-language template from the start (detection runs before template generation). Changing the language later regenerates the default template (Task 5).

Key files: `services/api/prisma/schema.prisma` (Setting), `settings.service.ts` + `dto/update-settings.dto.ts`, `components/component-data-generator.service.ts`, `templates/*generator*.ts` (`TemplateGeneratorService`), `ai-engine/claude-draft.service.ts` + `prompts/system-prompt.ts` + `prompts/build-user-prompt.ts`, `ai-engine/draft-orchestrator.service.ts`, brand-capture/onboarding flow, `apps/web/src/components/settings/*`.

---

## Task 1 — `settings.language` column + service/DTO

- [ ] Prisma: add `language String? @map("language")` to `Setting`. Generate a migration (hand-author SQL `ALTER TABLE settings ADD COLUMN language text;` given prod drift; the implementer follows the repo's migration convention). `pnpm generate:env` not needed (no env change).
- [ ] `settings.service.ts`: include `language` in the returned settings shape + the update path (mirror how `mailingAddress`/`voiceInstructions` are read/normalized). Add a `resolveLanguage(projectId): Promise<string>` helper returning `setting?.language ?? 'en'` (or expose via the existing getter).
- [ ] `dto/update-settings.dto.ts`: add optional `language?: string` (validate: BCP-47-ish — `@Matches(/^[a-z]{2}(-[A-Z]{2})?$/)` or an allowed-set; keep it lenient lowercase). 
- [ ] Tests: settings get/update round-trips `language`; resolveLanguage falls back to `en` when null. Commit `feat(api): add per-project email language setting`.

## Task 2 — Language detection at brand capture

- [ ] Add a `detectLanguage(sampleText): Promise<string>` (Haiku, ~1 cheap call): prompt "Reply with ONLY the BCP-47 language code of the dominant language of this text" over a sample of the brand content (`brandProfile.rawSnapshot` text and/or `productFacts`). Clamp/validate the output to a code; default `en` on uncertainty.
- [ ] Wire it so that when a brand profile is captured (and BEFORE `TemplateGeneratorService.preGenerateForProject` runs), if `setting.language` is null, set it to the detected code. (Find the onboarding/brand-capture orchestration that already runs capture → template gen; insert detection between them. Do NOT overwrite a founder-set language.)
- [ ] Tests: detect returns `ru` for Cyrillic sample, `en` for English, `en` on garbage; does not overwrite an existing `setting.language`. Commit `feat(api): detect project email language from brand content`.

## Task 3 — Enforce language in component generation

- [ ] `component-data-generator.service.ts`: add `language?: string` to `GenerateInput`. In `systemText`, add an explicit instruction: ``Write ALL slot copy (subject, preheader, greeting, body, CTA, signature) in ${language} (BCP-47). Do not mix languages.`` Always pass `moment` through (default `'welcome'` when omitted) so the preheader/greeting match the email purpose (this also closes the original Bug-1 gap).
- [ ] `TemplateGeneratorService.preGenerateForProject`: resolve the project language (Task 1 helper) + pass `language` AND `moment: 'welcome'` into `dataGenerator.generate(...)`.
- [ ] Tests: generate with `language: 'ru'` → systemText contains the Russian-language instruction; `moment` always present. Commit `feat(api): generate template components in the project language`.

## Task 4 — Enforce language in body generation

- [ ] `prompts/system-prompt.ts` / `build-user-prompt.ts`: add a language directive. Cleanest: add a `{{language}}`-style instruction to the user prompt (per-draft) — "Write the subject and body in {language}. Do not include a salutation (already handled)." Keep the Phase-1 no-salutation rule.
- [ ] `claude-draft.service.ts` + `draft-orchestrator.service.ts`: thread the effective language (from the already-loaded `setting`) into the prompt build. The orchestrator already loads `setting` (`setting: true`) — pass `setting.language ?? 'en'`.
- [ ] Tests: body prompt for `language:'ru'` includes the Russian directive; English unchanged (`en` default). Commit `feat(api): generate draft subject + body in the project language`.

## Task 5 — Regenerate the default template when language changes

- [ ] In `settings.service.ts` update path: when `language` changes to a different value, trigger a regeneration of the project's default template components in the new language (reuse `TemplateGeneratorService` with a force/regenerate flag — it currently has an idempotency guard; add a `force` path or delete+regen the default template). This keeps the stored greeting/preheader components consistent with the new language. Fire-and-forget or awaited per the service's pattern; log it.
- [ ] Tests: changing `settings.language` from `en`→`ru` regenerates the default template (assert the generator is called with `language:'ru'`). No regen when language unchanged. Commit `feat(api): regenerate default template when project language changes`.

## Task 6 — Settings UI: language selector

- [ ] Add a Language selector to settings (near the Email-footer / sending config). A `<Select>` of common languages (English, Русский, Español, Deutsch, Français, Português, …) mapping to BCP-47 codes, bound via `useSettings`/`useUpdateSettings`. Show the auto-detected current value. Small helper note: "Emails (subject, greeting, body) are written in this language."
- [ ] Tests: renders current language; changing it calls `updateSettings({language})`. Commit `feat(web): project email language selector in settings`.

## Task 7 — Verify, deploy, set VibeSEO
- [ ] Full api + web suites + typecheck/lint/build green; final review (one language end-to-end; en default unchanged; detection doesn't clobber overrides; FAIL-CLOSED + Phase-1 fixes intact).
- [ ] Merge → push → deploy.
- [ ] Set VibeSEO explicitly: `settings.language = 'en'` (its users are English per the body) so nothing changes for it; verify a regenerated template + a fresh send stays clean English.
- [ ] Spot-check: temporarily set a test project to `ru`, generate, confirm subject/preheader/greeting/body all Russian + consistent.

## Notes
- `en` is the universal default ⇒ all existing English projects are unaffected.
- This composes with Phase 1: the preheader is derived from the (now in-language) subject; the greeting component is generated in-language; the body is in-language ⇒ full consistency.
- Keep the detection cheap (one Haiku call, only at capture / when language is null).
