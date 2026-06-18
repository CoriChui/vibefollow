# Demo-Lead Telegram Notifications — Plan

> Implement via superpowers:subagent-driven-development. Design approved inline (both triggers; exclude kaonstudio/vibefollow/vibereception/getvibeseo).

**Goal:** Notify the founder on Telegram (@vibefollow_leads_bot) when (a) a prospect captures a demo lead at `/demo/start`, and (b) a prospect generates an email at `/demo/generate` — excluding internal/test domains.

**Architecture:** New `DemoTelegramNotifier` service mirroring `MetaConversionsService` (no-op when env unset, fire-and-forget, swallows its own errors). Two fire-and-forget calls in `demo.controller.ts`. Two new optional env vars. No migration.

**Tech:** NestJS, fetch → Telegram Bot API, Jest TZ=UTC.

---

## Task 1: `DemoTelegramNotifier` service + env

**Files:** create `services/api/src/modules/demo/demo-telegram-notifier.service.ts` (+ `.spec.ts`); modify `packages/shared/src/schemas/env.ts`, `scripts/generate-env-example.ts`, `.env.example`, `services/api/src/modules/demo/demo.module.ts`.

- [ ] **Env vars.** In `env.ts` baseSchema (after `DEMO_DAILY_LLM_CAP_USD`, ~line 151): `DEMO_TELEGRAM_BOT_TOKEN: z.string().optional(),` and `DEMO_TELEGRAM_CHAT_ID: z.string().optional(),`. Mirror in `generate-env-example.ts`, run `pnpm generate:env`.

- [ ] **Service (TDD).** `@Injectable() DemoTelegramNotifier`, constructor `(config: ConfigService<Env,true>)` reads the two vars. Pattern mirrors `meta-conversions.service.ts` (no-op when unconfigured, try/catch swallow + `logger.warn`, never throws).
  ```ts
  const EXCLUDED_DOMAINS = ['kaonstudio.com', 'vibefollow.com', 'vibereception.com', 'getvibeseo.com'] as const;
  export function isExcludedDemoDomain(domain: string): boolean {
    const d = domain.toLowerCase().replace(/^www\./, '');
    return EXCLUDED_DOMAINS.some((x) => d === x || d.endsWith('.' + x));
  }
  ```
  Methods (both `Promise<void>`, no-op if `!isConfigured()` or `isExcludedDemoDomain(domain)`):
  - `notifyLead(input: { email?: string|null; domain: string; productName?: string; events?: { label: string }[] })` → message:
    `🔔 New demo lead\n{email||'(no email)'}\n{domain}{ — productName}\nSuggested: {event labels joined}`
  - `notifyGenerated(input: { email?: string|null; domain: string; eventLabel: string; subject: string; openRatePct: number; ctaRatePct: number; sendDayCopy: string })` → message:
    `✉️ Demo generated\n{email||'(no email)'} · {domain}\nEvent: {eventLabel}\nSubject: {subject}\nEst. open {openRatePct}% · CTA {ctaRatePct}% · {sendDayCopy}`
  - private `send(text)`: `fetch('https://api.telegram.org/bot'+token+'/sendMessage', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ chat_id, text }) })`; on `!res.ok` → `logger.warn`; catch → `logger.warn`. Never throws.
  - Tests: no-op when token/chat unset (fetch NOT called); no-op for excluded domain (e.g. `getvibeseo.com`, `www.vibereception.com`); when configured + allowed domain → `fetch` called once with chat_id+text containing the email/domain; a fetch rejection is swallowed (no throw). Mock global.fetch + ConfigService.

- [ ] **Wire into DemoModule.** Add `DemoTelegramNotifier` to `demo.module.ts` providers (it only needs the global ConfigService).

- [ ] **Verify + commit.** `cd services/api && pnpm exec jest src/modules/demo/demo-telegram-notifier.service.spec.ts` green; `pnpm turbo check-types --filter=@ai-revenue-manager/api` clean; `pnpm generate:env` in sync.
  `git add` the service+spec+module+env files; commit `feat(api): demo-lead telegram notifier service + env`.

## Task 2: Fire notifications from the demo controller

**Files:** modify `services/api/src/modules/demo/demo.controller.ts` (+ its spec).

- [ ] Inject `DemoTelegramNotifier` into the controller.
- [ ] **On `/start`** — after `extraction.analyze` returns a `needsDescription:false` result (has `productContext` + `events`), fire-and-forget:
  ```ts
  void this.telegram
    .notifyLead({ email: dto.email, domain: result.productContext.domain,
                  productName: result.productContext.productName, events: result.events })
    .catch(() => undefined);
  ```
  (Place after the lead is created + analyze succeeds; do not block the response. Skip in the `needsDescription:true` branch — no product context yet.)
- [ ] **On `/generate`** — after `estimate` + `sendDay` are computed and the lead is resolved (`const lead = await leadPromise`), fire-and-forget alongside the existing Meta call:
  ```ts
  void this.telegram
    .notifyGenerated({ email: lead?.email, domain: dto.productContext.domain,
                       eventLabel: dto.event.label, subject: email.subject,
                       openRatePct: estimate.openRatePct, ctaRatePct: estimate.ctaRatePct,
                       sendDayCopy: sendDay.copy })
    .catch(() => undefined);
  ```
- [ ] **Controller spec:** mock `DemoTelegramNotifier`; assert `notifyLead` called on `/start` with the right domain/email; assert `notifyGenerated` called on `/generate`; assert neither blocks the response (the calls are voided). (The exclusion logic is unit-tested in the service, so the controller tests just assert the calls happen.)
- [ ] **Verify + commit.** `cd services/api && pnpm exec jest src/modules/demo` green; typecheck+lint clean. Commit `feat(api): fire telegram notifications on demo start + generate`.

## Task 3: Verify + final review
- [ ] Full demo suite + typecheck + lint green.
- [ ] Final review of `git diff main...feat/demo-lead-telegram`: no-op-safe (unset env), excluded domains skipped, fire-and-forget (no blocking, no floating-promise lint errors — `.catch` present), env in schema + .env.example, no secrets hardcoded.

## Notes
- Bot token + chat id go in **env only** (`DEMO_TELEGRAM_BOT_TOKEN`, `DEMO_TELEGRAM_CHAT_ID`) — set in prod after deploy. Confirmed values: chat_id `561250562`, bot `@vibefollow_leads_bot`.
- Service is no-op until prod env is set, so deploy is safe before the env is configured.
