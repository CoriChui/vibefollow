# Demo→Register Prefill + Registration Telegram Notifications — Plan

> subagent-driven. Design approved: URL-query prefill; notify on both signup paths; also add Meta CompleteRegistration to the Google path.

**Goal:** (1) Prefill the register form with the name/email entered in the demo. (2) Telegram-notify on registration, distinguishing demo-originated ("🎉 demo lead registered") vs organic ("🆕 new signup"). (3) While in the Google path, also fire the Meta `CompleteRegistration` it currently skips.

**Branch:** `feat/demo-register-prefill-notify`.

---

## Task 1 (backend): generalize Telegram notifier + registration notifications + Meta-Google fix

**Files:** move `services/api/src/modules/demo/demo-telegram-notifier.service.ts`(+`.spec.ts`) → `services/api/src/modules/telegram/telegram-notifier.service.ts`(+`.spec.ts`); create `services/api/src/modules/telegram/telegram.module.ts`; modify `demo.module.ts`, `demo.controller.ts`, `auth.module.ts`, `auth.service.ts`, `auth.service.spec.ts`.

- [ ] **Move + rename the notifier.** Move the service file to `modules/telegram/`, rename class `DemoTelegramNotifier` → `TelegramNotifierService`. Keep `isExcludedDemoDomain`, `notifyLead`, `notifyGenerated` exactly as-is (still used by demo, still domain-filtered). Move its spec too, update describe/imports.
- [ ] **Create `telegram.module.ts`** — `@Global() @Module({ providers:[TelegramNotifierService], exports:[TelegramNotifierService] })` (mirror `meta.module.ts`). It only needs the global ConfigService.
- [ ] **DemoModule:** remove `DemoTelegramNotifier` from providers; add `TelegramModule` to imports. Update `demo.controller.ts` import + injected type to `TelegramNotifierService` (calls unchanged).
- [ ] **Add `notifyRegistration` to TelegramNotifierService:**
  ```ts
  async notifyRegistration(input: { email: string; name?: string | null; viaDemo: boolean; demoDomain?: string | null }): Promise<void>
  ```
  No-op when `!isConfigured()`. **No domain exclusion** (every real registration should notify). Messages:
  - viaDemo: `🎉 Demo lead registered\n{name||''} <{email}>\nDemoed: {demoDomain||'?'}`
  - organic: `🆕 New signup (no demo)\n{name||''} <{email}>`
  Tests: viaDemo→message contains "Demo lead registered" + demoDomain; organic→contains "New signup"; no-op when unconfigured. (Plus the moved notifyLead/notifyGenerated tests still pass.)
- [ ] **AuthModule:** add `TelegramModule` to imports (it already imports MetaModule).
- [ ] **auth.service.ts — password path (`registerWithPassword`):** after the existing `sendCompleteRegistrationEvent` call (~line 59), add (fire-and-forget):
  ```ts
  const demoLead = await this.prisma.demoLead.findFirst({ where: { email: founder.email }, select: { domain: true }, orderBy: { createdAt: 'desc' } });
  void this.telegram.notifyRegistration({ email: founder.email, name: founder.name, viaDemo: !!demoLead, demoDomain: demoLead?.domain ?? null }).catch(() => undefined);
  ```
  (Inject `TelegramNotifierService` as `private readonly telegram`.)
- [ ] **auth.service.ts — Google path (`validateOrCreateGoogleUser`):** ONLY on the NEW-founder `create` branch (~line 104, not the existing-login branches), after creating the founder, add BOTH:
  - the Meta event (mirror the password path): `void this.metaConversions.sendCompleteRegistrationEvent({ email: founder.email, userId: founder.id, metaEventId: ` + "`${founder.id}:registration`" + `, ...splitName(founder.name) }).catch(()=>null);` (import `splitName` like the password path uses it)
  - the demo lookup + `notifyRegistration` (same as password path).
  Leave the existing-login branches unchanged (no event on login).
- [ ] **auth.service.spec.ts:** provide `TelegramNotifierService` (mock) in the test module. Assert: password register fires `notifyRegistration` with `viaDemo:true` when a demo_lead exists for the email, `false` otherwise (mock `prisma.demoLead.findFirst`); Google new-founder fires `sendCompleteRegistrationEvent` + `notifyRegistration`; Google existing-login fires neither.
- [ ] Run `cd services/api && pnpm exec jest src/modules/telegram src/modules/demo src/modules/auth` green; `pnpm turbo check-types lint --filter=@ai-revenue-manager/api` clean. Commit `feat(api): registration telegram notifications (demo vs organic) + meta complete-registration on google signup`.

## Task 2 (frontend): demo→register prefill

**Files:** `apps/web/src/routes/demo/demo.tsx`, `apps/web/src/routes/auth/register.tsx` (+ specs).

- [ ] **Demo CTA (demo.tsx:449):** the result-phase CTA `<a href="/auth/register">Run this on your real users →</a>` — build the href with the captured name/email when present:
  ```tsx
  const registerHref = (() => {
    const q = new URLSearchParams();
    if (email.trim()) q.set('email', email.trim());
    if (name.trim()) q.set('name', name.trim());
    const qs = q.toString();
    return qs ? `/auth/register?${qs}` : '/auth/register';
  })();
  ```
  Use `href={registerHref}`. (Leave the header "Get started free" link at :227 plain.)
- [ ] **Register page (register.tsx):** import `useSearchParams` from `react-router`; initialize the existing `email`/`name` state from the params:
  ```tsx
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [name, setName] = useState(searchParams.get('name') ?? '');
  ```
  (password stays empty.)
- [ ] Tests: `demo.test.tsx` — in result phase, the CTA href includes `email=`/`name=` when entered. `register.test.tsx` — rendering at `/auth/register?email=a@b.com&name=Jane` prefills the email + name inputs (use MemoryRouter `initialEntries`).
- [ ] Run `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/demo src/routes/auth` green; `pnpm turbo check-types build --filter=@ai-revenue-manager/web` clean. Commit `feat(web): prefill register name/email from the demo via query params`.

## Task 3: verify + review + ship
- [ ] Full gates (api demo/auth/telegram suites + web auth/demo suites + typecheck/lint/build).
- [ ] Final review of `git diff main...feat/demo-register-prefill-notify`: notifier generalized cleanly (demo still works, domain filter intact for demo methods, none for registration); registration notif fires on both paths + only on new Google founders (not logins); Meta CompleteRegistration now on Google path; prefill via query params, password never prefilled; fire-and-forget everywhere; no secrets.
- [ ] Merge → push → deploy (prod env `DEMO_TELEGRAM_*` already set). Live-test: register with a known demo-lead email (e.g. `igor@fastshot.ai`-style) → 🎉; register a fresh organic email → 🆕.

## Notes
- Telegram env already in prod. The notifier no-ops if unset, so deploy is safe.
- Registration notifications intentionally bypass the demo domain-exclusion (you want every signup).
