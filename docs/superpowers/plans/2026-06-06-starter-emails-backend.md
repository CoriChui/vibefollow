# Starter Emails — Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate 2–3 moment-specific "starter emails" (Welcome, Onboarding-nudge, Trial-expiring) per project after brand capture, expose them via a polled endpoint for the onboarding reveal, and add a "send me a sample" endpoint — all with a guaranteed fallback so the reveal never breaks.

**Architecture:** Mirror the existing background chain `brand-capture → template-pregenerate`. After the default-styling Template is created, enqueue a new `onboarding-starter-email` job that writes three `OnboardingStarterEmail` rows (one per moment), filling each to `ready` (or `ready + isFallback`) as it generates — so a frontend poll sees them stream in. Two new endpoints under `/projects/:id/onboarding` read the rows and send a sample via the existing `TestEmailService`.

**Tech Stack:** NestJS 11, Prisma 6 (PostgreSQL), BullMQ, Anthropic Haiku 4.5, Jest (unit + int with `TZ=UTC`).

**Prerequisites (do before Task 1):**
- The in-flight `welcome_suppressed` work is uncommitted on `feat/welcome-suppressed-on-import`. Commit it on that branch first (or stash) so the tree is clean. Then branch off `main`: `git checkout main && git pull && git checkout -b feat/onboarding-starter-emails`.
- Docker DB up: `just up` (postgres `:51364`, redis `:51663`). Test DB `ai_revenue_manager_test_db` must have migrations applied.

---

## File structure

```
services/api/
├── prisma/
│   ├── schema.prisma ...................... ADD model OnboardingStarterEmail
│   └── migrations/20260606_onboarding_starter_email/migration.sql .... CREATE TABLE
├── src/queues/queue-names.ts .............. ADD QueueName.OnboardingStarterEmail
└── src/modules/templates/components/
    ├── starter-email-moments.ts .......... NEW: Moment type + per-moment prompt + fallback copy
    ├── starter-email-moments.spec.ts ..... NEW
    └── component-data-generator.service.ts  MODIFY: accept `moment` in GenerateInput
└── src/modules/onboarding-starter/ ........ NEW module
    ├── starter-email.service.ts .......... NEW: generateAll + read + render
    ├── starter-email.service.spec.ts ..... NEW
    ├── starter-email.processor.ts ........ NEW: BullMQ processor
    ├── onboarding-starter.controller.ts .. NEW: GET starter-emails, POST send-sample
    ├── onboarding-starter.controller.int-spec.ts .. NEW
    ├── dto/send-sample.dto.ts ............ NEW
    └── onboarding-starter.module.ts ...... NEW
└── src/modules/templates/template-pregenerate.processor.ts .. MODIFY: enqueue starter-email job
```

---

### Task 1: `OnboardingStarterEmail` Prisma model + migration

**Files:**
- Modify: `services/api/prisma/schema.prisma`
- Create: `services/api/prisma/migrations/20260606_onboarding_starter_email/migration.sql`

- [ ] **Step 1: Add the model to `schema.prisma`** (place near other per-project tables; follow snake_case `@map` convention)

```prisma
/// One showcase "starter email" per lifecycle moment, generated after brand
/// capture for the onboarding reveal. status flips pending → ready as each
/// generates; isFallback=true when generation failed/timed out and we wrote
/// brand-agnostic default copy so the reveal never shows a broken card.
model OnboardingStarterEmail {
  id             String   @id @default(uuid()) @db.Uuid
  projectId      String   @map("project_id") @db.Uuid
  moment         String   // 'welcome' | 'onboarding_stall' | 'trial_expiring'
  status         String   @default("pending") // 'pending' | 'ready' | 'failed'
  subjectSamples Json     @default("[]") @map("subject_samples")
  html           String   @default("")
  text           String   @default("")
  isFallback     Boolean  @default(false) @map("is_fallback")
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz
  updatedAt      DateTime @updatedAt @map("updated_at") @db.Timestamptz

  project Project @relation(fields: [projectId], references: [id], onDelete: Cascade)

  @@unique([projectId, moment])
  @@index([projectId])
  @@map("onboarding_starter_emails")
}
```

Add the back-relation to the `Project` model (find `model Project {` and add alongside its other relations):

```prisma
  onboardingStarterEmails OnboardingStarterEmail[]
```

- [ ] **Step 2: Write the migration SQL** (hand-authored — this repo applies migrations via `migrate deploy`; do NOT run `migrate dev` which resets on drift)

```sql
-- OnboardingStarterEmail — showcase starter emails for the onboarding reveal.
CREATE TABLE "onboarding_starter_emails" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "moment" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "subject_samples" JSONB NOT NULL DEFAULT '[]',
  "html" TEXT NOT NULL DEFAULT '',
  "text" TEXT NOT NULL DEFAULT '',
  "is_fallback" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "onboarding_starter_emails_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "onboarding_starter_emails_project_moment_key"
  ON "onboarding_starter_emails" ("project_id", "moment");
CREATE INDEX "onboarding_starter_emails_project_idx"
  ON "onboarding_starter_emails" ("project_id");
ALTER TABLE "onboarding_starter_emails"
  ADD CONSTRAINT "onboarding_starter_emails_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

- [ ] **Step 3: Generate client + apply to both DBs**

Run:
```bash
cd services/api && pnpm prisma generate
SQL=$(cat prisma/migrations/20260606_onboarding_starter_email/migration.sql)
for db in ai_revenue_manager_db ai_revenue_manager_test_db; do
  docker exec ai-followups-postgres-1 psql -U ai_revenue_manager -d "$db" -v ON_ERROR_STOP=1 -c "$SQL"
done
DATABASE_URL="postgresql://ai_revenue_manager:dev@localhost:51364/ai_revenue_manager_test_db" pnpm prisma migrate resolve --applied 20260606_onboarding_starter_email
```
Expected: `pnpm prisma generate` succeeds; both `CREATE TABLE`/`CREATE INDEX` run; `migrate resolve` prints "marked as applied".

- [ ] **Step 4: Commit**

```bash
git add services/api/prisma/schema.prisma services/api/prisma/migrations/20260606_onboarding_starter_email
git commit -m "feat(api): add OnboardingStarterEmail model + migration"
```

---

### Task 2: Moment registry — prompts + fallback copy

**Files:**
- Create: `services/api/src/modules/templates/components/starter-email-moments.ts`
- Test: `services/api/src/modules/templates/components/starter-email-moments.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { STARTER_MOMENTS, momentInstruction, fallbackSlotsFor } from './starter-email-moments.js';

describe('starter-email-moments', () => {
  it('defines exactly the three reveal moments in order', () => {
    expect(STARTER_MOMENTS).toEqual(['welcome', 'onboarding_stall', 'trial_expiring']);
  });

  it('gives each moment a distinct, non-empty instruction', () => {
    const texts = STARTER_MOMENTS.map(momentInstruction);
    expect(texts.every((t) => t.trim().length > 20)).toBe(true);
    expect(new Set(texts).size).toBe(STARTER_MOMENTS.length);
  });

  it('provides safe fallback slots per moment (valid CTA, non-empty subject)', () => {
    for (const m of STARTER_MOMENTS) {
      const f = fallbackSlotsFor(m);
      expect(f.subjectSamples).toHaveLength(3);
      expect(f.subjectSamples[0].length).toBeGreaterThan(0);
      expect(f.ctaUrl).toMatch(/^https?:\/\//);
      expect(f.bodyParagraphs.length).toBeGreaterThanOrEqual(2);
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter ./services/api test -- starter-email-moments`
Expected: FAIL — `Cannot find module './starter-email-moments.js'`.

- [ ] **Step 3: Implement the registry**

```ts
import type { GeneratedSlots } from './component-data-generator.service.js';

export const STARTER_MOMENTS = ['welcome', 'onboarding_stall', 'trial_expiring'] as const;
export type StarterMoment = (typeof STARTER_MOMENTS)[number];

/** Appended to the generator's user prompt so Haiku writes moment-appropriate copy. */
export function momentInstruction(moment: StarterMoment): string {
  switch (moment) {
    case 'welcome':
      return 'This email greets a brand-new signup. Warm, get-your-first-win tone; one clear next step into the product.';
    case 'onboarding_stall':
      return 'This email nudges a user stuck mid-onboarding (signed up, has not activated). Helpful, low-pressure; remove the blocker, point at the one action that unlocks value.';
    case 'trial_expiring':
      return 'This email reaches a trial user whose trial ends within ~48h and who has not converted. Urgency without pushiness; remind them of momentum/value and prompt the upgrade.';
  }
}

/** Brand-agnostic-but-solid copy used when generation fails or times out. */
export function fallbackSlotsFor(moment: StarterMoment): GeneratedSlots {
  const base = (subjects: [string, string, string], paras: string[], ctaLabel: string): GeneratedSlots => ({
    subjectSamples: subjects,
    preheader: paras[0].slice(0, 110),
    title: subjects[0],
    greeting: 'Hi {{first_name}},',
    bodyParagraphs: paras,
    ctaLabel,
    ctaUrl: 'https://example.com', // resolveCtaUrl rewrites to the project URL at render time
    signatureName: 'The team',
  });
  switch (moment) {
    case 'welcome':
      return base(
        ['Welcome — let’s get your first win', 'You’re in. Here’s step one.', 'Welcome aboard'],
        [`Thanks for signing up — we’re glad you’re here.`, `Here’s the fastest way to get value today.`],
        'Get started',
      );
    case 'onboarding_stall':
      return base(
        ['One step from value, {{first_name}}', 'Stuck? Here’s the fast path', 'Let’s finish your setup'],
        [`You’re almost set up — one small step unlocks the good part.`, `It takes a minute; here’s exactly what to do.`],
        'Finish setup',
      );
    case 'trial_expiring':
      return base(
        ['Your trial ends soon — keep your momentum', '2 days left', 'Don’t lose your progress'],
        [`Your trial is ending soon and you’ve started to see what’s possible.`, `Upgrade now to keep everything running without interruption.`],
        'Upgrade',
      );
  }
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm --filter ./services/api test -- starter-email-moments`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add services/api/src/modules/templates/components/starter-email-moments.ts services/api/src/modules/templates/components/starter-email-moments.spec.ts
git commit -m "feat(api): starter-email moment registry + fallback copy"
```

---

### Task 3: Thread `moment` into `ComponentDataGenerator`

**Files:**
- Modify: `services/api/src/modules/templates/components/component-data-generator.service.ts` (the `GenerateInput` interface ~line 127, the `userText` builder ~line 193)
- Test: `services/api/src/modules/templates/components/component-data-generator.moment.spec.ts` (new)

> Context: `generate()` calls Anthropic, so we don't unit-test the live call. We test that the moment instruction is woven into the user prompt. Extract the prompt assembly into a pure exported helper, test it, then call it inside `generate()`.

- [ ] **Step 1: Write the failing test**

```ts
import { buildStarterUserText } from './component-data-generator.service.js';

describe('buildStarterUserText', () => {
  it('includes the vibe, product facts, and the moment instruction', () => {
    const text = buildStarterUserText('minimal', '#B14F2B', '\nProduct facts: x: y', 'TRIAL-ENDING NUDGE COPY');
    expect(text).toContain('minimal');
    expect(text).toContain('Product facts: x: y');
    expect(text).toContain('TRIAL-ENDING NUDGE COPY');
  });

  it('works with no product facts and no moment (back-compat default welcome)', () => {
    const text = buildStarterUserText('plain', '#000000', '', '');
    expect(text).toContain('plain');
    expect(text).toContain('welcoming'); // existing default framing retained
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter ./services/api test -- component-data-generator.moment`
Expected: FAIL — `buildStarterUserText` is not exported.

- [ ] **Step 3: Extract + export the prompt builder, and add `moment` to `GenerateInput`**

In `component-data-generator.service.ts`, add an exported pure function (near the top-level helpers):

```ts
export function buildStarterUserText(
  vibe: string,
  primaryColor: string,
  productFactsText: string,
  momentInstructionText: string,
): string {
  const focus = momentInstructionText.trim().length > 0
    ? momentInstructionText.trim()
    : 'Focus on welcoming new users.';
  return (
    `Generate slot text for a welcoming lifecycle email in vibe "${vibe}".${productFactsText}\n` +
    `Brand primary colour: ${primaryColor}. ${focus}`
  );
}
```

Add `moment` to the input interface:

```ts
export interface GenerateInput {
  brandProfile: BrandProfile;
  vibe: Vibe;
  tokens: DesignTokens;
  costTracker: CostTracker;
  moment?: import('./starter-email-moments.js').StarterMoment; // omit => default welcome framing
}
```

Replace the inline `userText` assembly (~line 193) with:

```ts
const momentInstructionText = input.moment
  ? (await import('./starter-email-moments.js')).momentInstruction(input.moment)
  : '';
const userText = buildStarterUserText(vibe, tokens.primary, productFactsText, momentInstructionText);
```

(Keep `GeneratedSlots` exported — `starter-email-moments.ts` imports its type.)

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm --filter ./services/api test -- component-data-generator`
Expected: PASS (new moment tests + existing generator tests still green).

- [ ] **Step 5: Commit**

```bash
git add services/api/src/modules/templates/components/component-data-generator.service.ts services/api/src/modules/templates/components/component-data-generator.moment.spec.ts
git commit -m "feat(api): moment-parameterized component slot generation"
```

---

### Task 4: `StarterEmailService` — generate, persist, fallback, idempotency

**Files:**
- Create: `services/api/src/modules/onboarding-starter/starter-email.service.ts`
- Test: `services/api/src/modules/onboarding-starter/starter-email.service.spec.ts`

> Responsibilities: `generateAll(projectId)` upserts 3 `pending` rows, then for each moment generates slots (via `ComponentDataGenerator` with `moment`) and renders to html/text using the SAME composition→HTML path the templates module already uses (read `template-renderer.service.ts` / `mjml-composer.service.ts` and reuse `compileComposition`/equivalent — return `{ html, text }`). On any per-moment error it writes the row `ready` with `isFallback=true` using `fallbackSlotsFor(moment)`. Idempotent: if a project already has `ready` rows for all moments, return without regenerating. CTA links pass through `resolveCtaUrl` (already wired in the render path).

- [ ] **Step 1: Write the failing test** (mock the generator + renderer + prisma so no live AI/DB)

```ts
import { StarterEmailService } from './starter-email.service.js';
import { STARTER_MOMENTS } from '../templates/components/starter-email-moments.js';

function makeDeps(overrides: Partial<any> = {}) {
  const rows = new Map<string, any>();
  const prisma = {
    onboardingStarterEmail: {
      upsert: jest.fn(async ({ where, create }) => { rows.set(where.projectId_moment.moment, { ...create }); }),
      update: jest.fn(async ({ where, data }) => { rows.set(where.projectId_moment.moment, { ...rows.get(where.projectId_moment.moment), ...data }); }),
      findMany: jest.fn(async () => [...rows.values()]),
    },
  };
  const brandProfileService = { findActive: jest.fn(async () => ({ id: 'bp1', vibe: 'minimal', projectId: 'p1' })) };
  const generator = { generate: jest.fn(async () => ({ composition: { vibe: 'minimal', components: [] }, subjectSamples: ['a', 'b', 'c'] })) };
  const renderer = { renderComposition: jest.fn(async () => ({ html: '<x>', text: 'x' })) };
  return { prisma, brandProfileService, generator, renderer, rows, ...overrides };
}

describe('StarterEmailService.generateAll', () => {
  it('writes a ready row for every moment', async () => {
    const d = makeDeps();
    const svc = new StarterEmailService(d.prisma as any, d.brandProfileService as any, d.generator as any, d.renderer as any);
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out.map((r: any) => r.moment).sort()).toEqual([...STARTER_MOMENTS].sort());
    expect(out.every((r: any) => r.status === 'ready')).toBe(true);
    expect(out.every((r: any) => r.isFallback === false)).toBe(true);
  });

  it('falls back (status ready, isFallback true) when a moment generation throws', async () => {
    const d = makeDeps();
    d.generator.generate = jest.fn(async () => { throw new Error('haiku down'); });
    const svc = new StarterEmailService(d.prisma as any, d.brandProfileService as any, d.generator as any, d.renderer as any);
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
    expect(out.every((r: any) => r.status === 'ready' && r.isFallback === true)).toBe(true);
    expect(out.every((r: any) => (r.subjectSamples as string[]).length === 3)).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter ./services/api test -- starter-email.service`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the service**

```ts
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { BrandProfileService } from '../brand-profile/brand-profile.service.js';
import { ComponentDataGenerator } from '../templates/components/component-data-generator.service.js';
import { CostTracker } from '../brand-profile/cost-tracker.js';
import {
  STARTER_MOMENTS, fallbackSlotsFor, type StarterMoment,
} from '../templates/components/starter-email-moments.js';
import { vibeFromBrandProfile, tokensFromBrandProfile } from '../templates/vibe-translations.js';
import type { StarterEmailRenderer } from './starter-email.renderer.js';

const STARTER_BUDGET_USD = 0.1;

@Injectable()
export class StarterEmailService {
  private readonly logger = new Logger(StarterEmailService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandProfileService: BrandProfileService,
    private readonly generator: ComponentDataGenerator,
    private readonly renderer: StarterEmailRenderer,
  ) {}

  async generateAll(projectId: string): Promise<void> {
    const brandProfile = await this.brandProfileService.findActive(projectId);
    if (!brandProfile) { this.logger.warn({ projectId }, 'no brand profile; skipping starter emails'); return; }

    // Idempotency: all moments already ready → nothing to do.
    const existing = await this.prisma.onboardingStarterEmail.findMany({ where: { projectId } });
    if (existing.length === STARTER_MOMENTS.length && existing.every((r) => r.status === 'ready')) return;

    for (const moment of STARTER_MOMENTS) {
      await this.prisma.onboardingStarterEmail.upsert({
        where: { projectId_moment: { projectId, moment } },
        create: { projectId, moment, status: 'pending' },
        update: {},
      });
    }

    const costTracker = new CostTracker(STARTER_BUDGET_USD);
    const tokens = tokensFromBrandProfile(brandProfile);
    const vibe = vibeFromBrandProfile(brandProfile.vibe);

    await Promise.all(STARTER_MOMENTS.map((moment) => this.generateOne(projectId, moment, brandProfile, vibe, tokens, costTracker)));
  }

  private async generateOne(projectId: string, moment: StarterMoment, brandProfile: any, vibe: any, tokens: any, costTracker: CostTracker): Promise<void> {
    try {
      const { composition, subjectSamples } = await this.generator.generate({ brandProfile, vibe, tokens, costTracker, moment });
      const { html, text } = await this.renderer.renderComposition(projectId, composition, subjectSamples);
      await this.write(projectId, moment, { subjectSamples, html, text, isFallback: false });
    } catch (err) {
      this.logger.warn({ projectId, moment, err: String(err) }, 'starter email generation failed — writing fallback');
      const slots = fallbackSlotsFor(moment);
      const { html, text } = await this.renderer.renderFromSlots(projectId, vibe, tokens, slots);
      await this.write(projectId, moment, { subjectSamples: slots.subjectSamples, html, text, isFallback: true });
    }
  }

  private async write(projectId: string, moment: StarterMoment, data: { subjectSamples: string[]; html: string; text: string; isFallback: boolean }): Promise<void> {
    await this.prisma.onboardingStarterEmail.update({
      where: { projectId_moment: { projectId, moment } },
      data: { status: 'ready', subjectSamples: data.subjectSamples, html: data.html, text: data.text, isFallback: data.isFallback },
    });
  }

  async list(projectId: string) {
    return this.prisma.onboardingStarterEmail.findMany({ where: { projectId }, orderBy: { moment: 'asc' } });
  }
}
```

> NOTE: `StarterEmailRenderer` (Task 4b) wraps the existing composition→HTML compile path. The spec's test mocks it. Implement it as a thin adapter over `MjmlComposerService` / `TemplateRendererService` — read `services/api/src/modules/templates/components/mjml-composer.service.ts` and reuse the same call the templates list uses to produce `latestVersion.html`/`text`. `renderComposition(projectId, composition, subjectSamples)` and `renderFromSlots(projectId, vibe, tokens, slots)` both return `{ html, text }` and must run CTA hrefs through `resolveCtaUrl(candidate, project.homepageUrl, brandProfile.capturedFromUrl)`.

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm --filter ./services/api test -- starter-email.service`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add services/api/src/modules/onboarding-starter/starter-email.service.ts services/api/src/modules/onboarding-starter/starter-email.service.spec.ts
git commit -m "feat(api): StarterEmailService — generate/persist with fallback + idempotency"
```

---

### Task 4b: `StarterEmailRenderer` adapter

**Files:**
- Create: `services/api/src/modules/onboarding-starter/starter-email.renderer.ts`
- Test: `services/api/src/modules/onboarding-starter/starter-email.renderer.spec.ts`

- [ ] **Step 1: Read the existing compile path.** Open `services/api/src/modules/templates/components/mjml-composer.service.ts` and `template-renderer.service.ts`; identify the method that turns a `Composition` + tokens into `{ html, text }` (the same output the templates list returns as `latestVersion`).

- [ ] **Step 2: Write a failing test** asserting `renderComposition` returns non-empty `html` containing the first subject and a `resolveCtaUrl`-resolved href (mock the composer to echo the composition; assert the CTA url is the project's homepage, not `#`). Mirror the style of `sanitize-body-html-links.spec.ts`.

- [ ] **Step 3: Implement** the adapter calling the existing composer, threading `resolveCtaUrl(rawCtaUrl, project.homepageUrl, brandProfile.capturedFromUrl)` so previews never ship `#`. (Reuse `resolveCtaUrl` from `../templates/components/resolve-cta-url.js`.)

- [ ] **Step 4: Run** `pnpm --filter ./services/api test -- starter-email.renderer` → PASS.

- [ ] **Step 5: Commit** `feat(api): starter-email renderer adapter (composition→html, safe CTA)`.

---

### Task 5: Queue + processor + enqueue from template-pregenerate

**Files:**
- Modify: `services/api/src/queues/queue-names.ts`
- Create: `services/api/src/modules/onboarding-starter/starter-email.processor.ts`
- Modify: `services/api/src/modules/templates/template-pregenerate.processor.ts`
- Create: `services/api/src/modules/onboarding-starter/onboarding-starter.module.ts`

- [ ] **Step 1: Add the queue name**

In `queue-names.ts`, add inside the enum:
```ts
  /** Onboarding reveal: generate the 2–3 starter emails after the default template exists. */
  OnboardingStarterEmail = 'onboarding-starter-email',
```

- [ ] **Step 2: Write the processor** (mirror `brand-capture.processor.ts` structure)

```ts
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { StarterEmailService } from './starter-email.service.js';

type StarterJob = { projectId: string };

@Processor(QueueName.OnboardingStarterEmail, { concurrency: 4 })
export class StarterEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(StarterEmailProcessor.name);
  constructor(private readonly service: StarterEmailService) { super(); }

  async process(job: Job): Promise<void> {
    const { projectId } = job.data as StarterJob;
    await this.service.generateAll(projectId);
    this.logger.log({ projectId }, 'starter emails generated');
  }
}
```

- [ ] **Step 3: Enqueue from the template-pregenerate processor.** In `template-pregenerate.processor.ts`, inject the new queue (`@InjectQueue(QueueName.OnboardingStarterEmail) private readonly starterQueue: Queue`) and, after `preGenerateForProject` succeeds, add:

```ts
await this.starterQueue.add('onboarding-starter-email', { projectId }, { attempts: 2, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: 50 });
```

- [ ] **Step 4: Create the module** wiring `StarterEmailService`, `StarterEmailRenderer`, `StarterEmailProcessor`, the controller (Task 6/7), and registering `BullModule.registerQueue({ name: QueueName.OnboardingStarterEmail })`. Import `BrandProfileModule`, `TemplatesModule` (for `ComponentDataGenerator` + composer). Register `OnboardingStarterModule` in `app.module.ts`, and register the queue in whatever central place `BrandCapture`/`TemplatePregenerate` queues are registered (grep `registerQueue` for the pattern).

- [ ] **Step 5: Verify build + existing tests** `pnpm --filter ./services/api check-types && pnpm --filter ./services/api test -- starter` → PASS.

- [ ] **Step 6: Commit** `feat(api): starter-email queue + processor, enqueue after template pregenerate`.

---

### Task 6: `GET /projects/:id/onboarding/starter-emails`

**Files:**
- Create: `services/api/src/modules/onboarding-starter/onboarding-starter.controller.ts`
- Test: `services/api/src/modules/onboarding-starter/onboarding-starter.controller.int-spec.ts`

> Follow the existing controller/auth/ownership pattern (read `templates.controller.ts` for the `@UseGuards` + project-ownership guard + response envelope conventions).

- [ ] **Step 1: Write the failing int test** (real test DB; seed a project + 3 rows in mixed statuses; assert the response shape)

```ts
// Setup mirrors test-email.controller.int-spec.ts (Nest TestingModule + supertest + makeJwt).
it('returns all three moments with their statuses', async () => {
  // seed: project P, rows welcome=ready(isFallback false), onboarding_stall=pending, trial_expiring=ready(isFallback true)
  const res = await request(app.getHttpServer())
    .get(`/api/projects/${PROJECT_ID}/onboarding/starter-emails`)
    .set('Authorization', `Bearer ${makeJwt(OWNER_FOUNDER_ID)}`)
    .expect(200);
  const items = (res.body as { data: { items: any[] } }).data.items;
  expect(items).toHaveLength(3);
  expect(items.find((i) => i.moment === 'welcome').status).toBe('ready');
  expect(items.find((i) => i.moment === 'onboarding_stall').status).toBe('pending');
  expect(items.find((i) => i.moment === 'trial_expiring').isFallback).toBe(true);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd services/api && DATABASE_URL="postgresql://ai_revenue_manager:dev@localhost:51364/ai_revenue_manager_test_db" REDIS_URL="redis://localhost:51663" npx jest --config jest-int.config.cjs --runInBand onboarding-starter.controller`
Expected: FAIL — route 404 / controller missing.

- [ ] **Step 3: Implement the controller method** returning `{ items }` (id, moment, status, subjectSamples, html, text, isFallback) from `StarterEmailService.list(projectId)`. Wrap in the project-ownership guard used by sibling controllers.

- [ ] **Step 4: Run it to verify it passes** (same command) → PASS.

- [ ] **Step 5: Commit** `feat(api): GET onboarding/starter-emails endpoint`.

---

### Task 7: `POST /projects/:id/onboarding/send-sample`

**Files:**
- Create: `services/api/src/modules/onboarding-starter/dto/send-sample.dto.ts`
- Modify: `services/api/src/modules/onboarding-starter/onboarding-starter.controller.ts`
- Modify: `onboarding-starter.controller.int-spec.ts`

- [ ] **Step 1: DTO**

```ts
import { z } from 'zod';
import { STARTER_MOMENTS } from '../../templates/components/starter-email-moments.js';
export const SendSampleDto = z.object({ moment: z.enum(STARTER_MOMENTS) });
export type SendSampleDto = z.infer<typeof SendSampleDto>;
```

- [ ] **Step 2: Write the failing int test** — POST with `{ moment: 'welcome' }` returns `{ ok: true, messageId }`; assert the `EmailSender` spy was called once with a `from` matching `^hello@` (bare local-part, trial parent — the behaviour fixed on `feat/draft-orchestrator-preflight-dedup`). Mirror `test-email.controller.int-spec.ts`'s sender spy.

- [ ] **Step 3: Implement** the controller method: load the founder email (from the project's founder), call `TestEmailService.sendTest({ projectId, founderEmail })` — but render the chosen starter email's `html`/`text`/subject as the body. (If `TestEmailService.sendTest` doesn't accept an explicit subject/html, add an optional `override?: { subject: string; html: string; text: string }` to `SendTestEmailInput` and use it when present; otherwise it keeps its current default-template behaviour. Thread the starter row's content through.) Return its `SendTestEmailResult`.

- [ ] **Step 4: Run it to verify it passes** → PASS.

- [ ] **Step 5: Commit** `feat(api): POST onboarding/send-sample (trial-subdomain sample send)`.

---

### Task 8: Full verification

- [ ] **Step 1:** `pnpm --filter ./services/api test` → all unit suites green.
- [ ] **Step 2:** `pnpm --filter ./services/api check-types && (cd services/api && pnpm lint)` → clean.
- [ ] **Step 3:** Int suite serially: `cd services/api && DATABASE_URL=…test_db REDIS_URL=…51663 npx jest --config jest-int.config.cjs --runInBand` → only the known pre-existing failures (`draft-orchestrator`, `draft-queue-success-criteria`, `send-orchestrator` deadline-wiring) remain; the new `onboarding-starter` int-spec passes.
- [ ] **Step 4: Commit** any final touch-ups.

---

## Self-review

**Spec coverage:** entity + migration (Task 1) ✓; 3 moments incl. fallback (Task 2) ✓; moment-parameterized generation (Task 3) ✓; parallel generate + persist + idempotency + fallback + cost cap (Task 4) ✓; safe CTA rendering (Task 4b) ✓; orchestration wired after brand-capture→template-pregenerate (Task 5) ✓; polled list endpoint (Task 6) ✓; send-sample via TestEmailService trial subdomain (Task 7) ✓. **Frontend reveal + dashboard activation = separate follow-up plan (out of scope here).**

**Placeholder scan:** Tasks 4b, 6, 7 intentionally say "read existing file X and follow the pattern" for the render/controller integration rather than inventing signatures I can't verify from here — each still specifies exact inputs/outputs, the test to write first, and the commit. These are integration tasks against existing code, not placeholders for new logic.

**Type consistency:** `StarterMoment`/`STARTER_MOMENTS` (Task 2) used consistently in Tasks 3–7; `GeneratedSlots` exported from the generator and consumed by the moment registry; `{ html, text }` renderer contract consistent across Tasks 4/4b/7; `OnboardingStarterEmail` columns match between migration (Task 1) and service/controller reads.

**Known risk to confirm at execution:** the exact composition→HTML method name in the templates module (Task 4b Step 1) and whether `SendTestEmailInput` needs the `override` field (Task 7 Step 3) — both are resolved by reading the file at execution time.
