# Mission Control — Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rebuild `/projects/dashboard` into the "Mission Control" page — money line → Go-live activation → urgent insights (self-heal) → pipeline → queue preview → activity → collapsible benchmarks — that adapts to new/stalled/healthy accounts and never shows a dead empty state. Voice hero removed. Full `/projects/queue` untouched.

**Architecture:** Six new small presentational components composed by a rebuilt `dashboard.tsx`, fed entirely by existing TanStack Query hooks (no new endpoints). Self-heal reuses the already-actionable `insights` feed; activation evolves `ConciergeBanner`'s milestone logic; the queue preview reuses the exported `DraftCard`.

**Tech Stack:** Vite + React 19 + React Router 7 + TanStack Query + Tailwind 3 (tokens: cream/charcoal/rust/mustard/teal, `font-serif`=Fraunces). Tests: Vitest + Testing Library.

**Prerequisite:** `git checkout main && git pull && git checkout -b feat/mission-control`. Dev: `just dev`. The plan doc itself is committed first on the branch.

**Build order rationale:** pure leaf components first (MoneyLine, PipelineStrip, InsightAlert — full TDD), then integration components (GoLiveStrip, QueuePreview — read real APIs), then the composition wires them in and removes the old sections.

---

## File structure

```
apps/web/src/components/dashboard/
├── money-line.tsx + .test.tsx ............ NEW: adaptive impact headline
├── pipeline-strip.tsx + .test.tsx ........ NEW: Drafting→…→Converted funnel (links into queue)
├── insight-alert.tsx + .test.tsx ......... NEW: render one urgent/recommendation insight + its action
├── go-live-strip.tsx + .test.tsx ......... NEW: single-next-action activation (evolves ConciergeBanner logic)
├── queue-preview.tsx + .test.tsx ......... NEW: top-N pending drafts (reuses exported DraftCard) + "see all"
└── (existing: concierge-banner, activity-feed, analytics-overlay, first-moment-banner — reused/evolved)
apps/web/src/routes/projects/
└── dashboard.tsx ......................... REWRITE composition; remove SparklineStrip/QueueGlanceStrip/HeroVoiceCard
```

---

### Task 1: MoneyLine (adaptive impact headline)

**Files:** Create `apps/web/src/components/dashboard/money-line.tsx` + `money-line.test.tsx`.

A pure component: `MoneyLine({ sent, conversions, conversionRate, pendingDrafts })` — no hooks, so it's trivially testable; the dashboard passes data in.

- [ ] **Step 1: failing test**
```tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MoneyLine } from './money-line';

describe('MoneyLine', () => {
  it('healthy: shows sends + conversions', () => {
    render(<MoneyLine sent={199} conversions={12} conversionRate={0.06} pendingDrafts={0} />);
    expect(screen.getByText(/199 sent/i)).toBeInTheDocument();
    expect(screen.getByText(/12 conversions/i)).toBeInTheDocument();
  });
  it('stalled: 0 sent + pending drafts → "ready to start" prompt', () => {
    render(<MoneyLine sent={0} conversions={0} conversionRate={null} pendingDrafts={377} />);
    expect(screen.getByText(/377 emails ready/i)).toBeInTheDocument();
  });
  it('brand-new: 0 sent + 0 drafts → connect prompt', () => {
    render(<MoneyLine sent={0} conversions={0} conversionRate={null} pendingDrafts={0} />);
    expect(screen.getByText(/connect your app/i)).toBeInTheDocument();
  });
});
```
- [ ] **Step 2: run → FAIL** `pnpm --filter ./apps/web test -- money-line`
- [ ] **Step 3: implement** (match tokens from `starter-email-card.tsx` / onboarding steps — `font-serif`, `text-charcoal`, `text-rust`):
```tsx
export interface MoneyLineProps {
  sent: number;
  conversions: number;
  conversionRate: number | null;
  pendingDrafts: number;
}

export function MoneyLine({ sent, conversions, conversionRate, pendingDrafts }: MoneyLineProps) {
  let body: React.ReactNode;
  if (sent > 0) {
    const rate = conversionRate != null ? ` · ${(conversionRate * 100).toFixed(1)}% conversion` : '';
    body = <>This week — <strong>{sent} sent</strong> · <strong>{conversions} conversions</strong>{rate}</>;
  } else if (pendingDrafts > 0) {
    body = <><strong>{pendingDrafts} emails ready</strong> — approve to start sending.</>;
  } else {
    body = <>Your AI is set up. <strong>Connect your app</strong> to start sending.</>;
  }
  return <p className="font-serif text-xl text-charcoal">{body}</p>;
}
```
- [ ] **Step 4: run → PASS.** Then `pnpm --filter ./apps/web check-types`.
- [ ] **Step 5: commit** `feat(web): mission-control MoneyLine (adaptive impact headline)`

---

### Task 2: PipelineStrip

**Files:** Create `pipeline-strip.tsx` + `.test.tsx`.

Pure component: `PipelineStrip({ counts })` where `counts = { drafting, needsReview, sendingSoon, sent, replies, converted }`; each stage is a `react-router` `Link` to a target. The dashboard computes `counts` from hooks and passes them in.

- [ ] **Step 1: failing test**
```tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PipelineStrip } from './pipeline-strip';

const counts = { drafting: 5, needsReview: 3, sendingSoon: 2, sent: 199, replies: 0, converted: 12 };

describe('PipelineStrip', () => {
  it('renders every stage with its count', () => {
    render(<MemoryRouter><PipelineStrip counts={counts} /></MemoryRouter>);
    expect(screen.getByText(/needs review/i)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText(/converted/i)).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });
  it('links the Needs review stage into the queue', () => {
    render(<MemoryRouter><PipelineStrip counts={counts} /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /needs review/i });
    expect(link).toHaveAttribute('href', expect.stringContaining('/projects/queue'));
  });
});
```
- [ ] **Step 2: run → FAIL.**
- [ ] **Step 3: implement** — a stage array `[{key,label,count,to}]` mapped to `Link`s; "Converted" is emphasized (rust). Stages link to `/projects/queue` (Replies → `/projects/replies`). Use horizontal flex with arrows between, matching the cream/charcoal tokens.
- [ ] **Step 4: run → PASS** + check-types.
- [ ] **Step 5: commit** `feat(web): mission-control PipelineStrip`

---

### Task 3: InsightAlert (self-heal)

**Files:** Create `insight-alert.tsx` + `.test.tsx`.

Renders ONE `Insight` (`{ kind, severity, title, message, action }`) as an alert card. `action` is `{kind:'route',label,route}` → `Link`; `{kind:'chat',label,prompt}` → button.

- [ ] **Step 1: FIRST read how insight actions are dispatched today.** Search for where `Insight.action` is currently handled (grep `action.kind`, `'chat'`, `action.route`, `chat` openers in `apps/web/src` — likely in `activity-feed.tsx` or an insight component, and the chat-open mechanism via `useChatContext`/a chat launcher). Reuse that exact chat-open call for the `chat` action. If no existing dispatcher, the `chat` action calls the same function the chat dock uses to open pre-filled (find it).
- [ ] **Step 2: write failing test**
```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { InsightAlert } from './insight-alert';

const routeInsight = { id: 'i1', kind: 'dkim_blocking', severity: 'urgent', title: 'Verify your domain', message: 'Sends are blocked until DKIM is verified.', action: { kind: 'route', label: 'Verify domain', route: '/projects/settings' } } as const;

describe('InsightAlert', () => {
  it('renders title + message and a route action link', () => {
    render(<MemoryRouter><InsightAlert insight={routeInsight} onChat={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText('Verify your domain')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /verify domain/i })).toHaveAttribute('href', '/projects/settings');
  });
  it('fires onChat with the prompt for a chat action', () => {
    const onChat = vi.fn();
    const chatInsight = { ...routeInsight, action: { kind: 'chat', label: 'Ask Reese', prompt: 'enable lifecycle emails' } } as const;
    render(<MemoryRouter><InsightAlert insight={chatInsight} onChat={onChat} /></MemoryRouter>);
    screen.getByRole('button', { name: /ask reese/i }).click();
    expect(onChat).toHaveBeenCalledWith('enable lifecycle emails');
  });
});
```
- [ ] **Step 3: run → FAIL.**
- [ ] **Step 4: implement** — severity drives accent (`urgent`→rust border, `recommendation`→mustard). Route action → `Link to={action.route}`; chat action → `<button onClick={() => onChat(action.prompt)}>`. The PARENT (dashboard) supplies `onChat` wired to the real chat-open call found in Step 1 (keeps this component pure/testable). No action → no button.
- [ ] **Step 5: run → PASS** + check-types.
- [ ] **Step 6: commit** `feat(web): mission-control InsightAlert (self-heal card)`

---

### Task 4: GoLiveStrip (single-next-action activation)

**Files:** Create `go-live-strip.tsx` + `.test.tsx`.

- [ ] **Step 1: FIRST read `apps/web/src/components/dashboard/concierge-banner.tsx`** to learn how it computes the 4 milestones (first event / domain verified / first draft / first send) from its inputs (concierge state from `useAuth`, `useEmailDomain`, drafts, sends), and the `arm.concierge.*` localStorage dismissal keys. GoLiveStrip reuses the SAME milestone sources.
- [ ] **Step 2: define a pure helper `nextStep(milestones)` and test it.** `milestones = { firstEvent: boolean, domainVerified: boolean, firstDraft: boolean, firstSent: boolean }` → returns the first incomplete step id (`'connect' | 'domain' | 'draft' | 'send'`) or `'done'`.
```tsx
import { describe, it, expect } from 'vitest';
import { nextStep } from './go-live-strip';
describe('nextStep', () => {
  it('returns connect when nothing done', () => {
    expect(nextStep({ firstEvent: false, domainVerified: false, firstDraft: false, firstSent: false })).toBe('connect');
  });
  it('advances to domain once event seen', () => {
    expect(nextStep({ firstEvent: true, domainVerified: false, firstDraft: false, firstSent: false })).toBe('domain');
  });
  it('returns done when all complete', () => {
    expect(nextStep({ firstEvent: true, domainVerified: true, firstDraft: true, firstSent: true })).toBe('done');
  });
});
```
- [ ] **Step 3: run → FAIL.**
- [ ] **Step 4: implement** `GoLiveStrip({ milestones, onSendSample, sendingSample })`: render the path with ✓ for done steps (collapsed), the `nextStep` expanded with its CTA, later steps greyed; the expanded "connect"/"draft" step includes a **"Send me a sample"** button calling `onSendSample` (the dashboard wires it to `useSendStarterSample`). When `nextStep === 'done'`, render a compact "You're live" row. Pull copy + token styling from `concierge-banner.tsx`. Export both `nextStep` and `GoLiveStrip`.
- [ ] **Step 5: write a component test** that, given `milestones` with only `firstEvent`, shows the "domain" step as current and renders the send-sample button; clicking it calls `onSendSample`.
- [ ] **Step 6: run → PASS** + check-types.
- [ ] **Step 7: commit** `feat(web): mission-control GoLiveStrip (single-next-action activation)`

---

### Task 5: QueuePreview

**Files:** Create `queue-preview.tsx` + `.test.tsx`.

Pure component: `QueuePreview({ drafts, total })` — renders the top N (3) drafts using the EXPORTED `DraftCard` from `queue.tsx`, with a "See all {total} drafts →" link to `/projects/queue`. Empty state when `total === 0`.

- [ ] **Step 1: confirm `DraftCard` export + its required props** by reading `routes/projects/queue.tsx` around the `export function DraftCard(` (line ~752) — note the exact prop shape it needs (a `Draft` + any callbacks). If `DraftCard` requires action callbacks that are awkward here, render a lighter read-only row instead (subject + recipient + status pill) — decide based on its real props and report which you used.
- [ ] **Step 2: failing test**
```tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueuePreview } from './queue-preview';

const drafts = [
  { id: 'd1', subject: 'Welcome to Acme', recipientEmail: 'a@x.com', status: 'pending' },
  { id: 'd2', subject: 'Trial ending', recipientEmail: 'b@x.com', status: 'pending' },
] as any;

describe('QueuePreview', () => {
  it('renders up to 3 drafts and a see-all link', () => {
    render(<MemoryRouter><QueuePreview drafts={drafts} total={377} /></MemoryRouter>);
    expect(screen.getByText('Welcome to Acme')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /see all 377/i })).toHaveAttribute('href', '/projects/queue');
  });
  it('shows an empty state when total is 0', () => {
    render(<MemoryRouter><QueuePreview drafts={[]} total={0} /></MemoryRouter>);
    expect(screen.getByText(/no drafts yet/i)).toBeInTheDocument();
  });
});
```
- [ ] **Step 3: run → FAIL.**
- [ ] **Step 4: implement** — slice `drafts.slice(0,3)`, render each (via `DraftCard` or the lighter row per Step 1), header "Your queue" + the see-all `Link`; empty state copy "No drafts yet — they'll appear here as your AI writes them." Adapt the test's draft shape to the REAL `Draft` type from `@/lib/drafts-client` if fields differ.
- [ ] **Step 5: run → PASS** + check-types.
- [ ] **Step 6: commit** `feat(web): mission-control QueuePreview`

---

### Task 6: Rebuild the dashboard composition

**Files:** Modify `apps/web/src/routes/projects/dashboard.tsx`. Update/extend `dashboard.test.tsx` if present.

- [ ] **Step 1: read the current `dashboard.tsx`** fully to see how it derives `drafts`, `sends`, `loading`, `projectId`, `concierge`, and renders the sections (lines ~92–304 from the map).
- [ ] **Step 2: write/adjust a composition test** asserting the new shape: MoneyLine present, GoLiveStrip present, PipelineStrip present, QueuePreview present, ActivityFeed present, and **HeroVoiceCard / SparklineStrip / QueueGlanceStrip ABSENT**. Mock the hooks (`useDrafts`, `useDraftCounts`, `useReplies`, `useInsights`, `useBenchmarks`, `useEmailDomain`, `useAuth`).
- [ ] **Step 3: run → FAIL.**
- [ ] **Step 4: implement the rebuild:**
  - Add hooks: `useDraftCounts(projectId)` and `useBenchmarks(projectId, '7d')` (import from their hook modules).
  - Compute `MoneyLine` props from benchmarks (`sent`, `conversions`, `conversionRate`) + pending from draft counts.
  - Compute `milestones` for `GoLiveStrip` from the same sources `ConciergeBanner` uses (`concierge` from `useAuth`, `useEmailDomain().data?.dkimVerified`, `drafts.length>0`, `sends.length>0`); pass `onSendSample` wired to `useSendStarterSample(projectId)` (welcome moment) and `sendingSample` from its `isPending`.
  - `PipelineStrip` counts from `useDraftCounts` + benchmarks.
  - Insights: `useInsights`, filter `severity ∈ {urgent,recommendation}` → map to `InsightAlert` (pass `onChat` wired to the real chat-open call). Pass the FULL insights list to `ActivityFeed` as before (it folds observations in).
  - `QueuePreview` from `useDrafts` (top 3) + total from draft counts.
  - Keep `FirstMomentBanner`, the greeting, and the benchmarks `AnalyticsOverlay` (demoted, opened from a small "How your email is doing" link).
  - **Remove** the `SparklineStrip`, `QueueGlanceStrip`, `HeroVoiceCard` imports + usages. Remove now-dead imports/vars (e.g. `useAudiences`/`dataAwarePrompts` if only the voice hero used them — verify before deleting).
- [ ] **Step 5: run the composition test → PASS;** then `pnpm --filter ./apps/web test` (full web suite green — fix any other test that referenced the removed sections) + `pnpm --filter ./apps/web check-types` + `pnpm --filter ./apps/web build`.
- [ ] **Step 6: commit** `feat(web): rebuild dashboard as mission control; remove voice hero`

---

### Task 7: Verify + clean up

- [ ] **Step 1:** `pnpm --filter ./apps/web test` (green), `check-types` (clean), `build` (succeeds).
- [ ] **Step 2:** If `SparklineStrip`/`QueueGlanceStrip`/`HeroVoiceCard` are now unreferenced anywhere (grep), delete the component files + their tests; if still referenced elsewhere, leave them. Commit any deletions.
- [ ] **Step 3: manual** — `just dev`, open `/projects/dashboard`: confirm the money line, activation strip, pipeline, queue preview, activity render; no voice hero; an empty/new project shows the adaptive prompts not blank tiles. Screenshot.

---

## Self-review

**Spec coverage:** money line (T1), pipeline (T2), self-heal insights (T3), Go-live activation (T4), queue preview (T5), composition + voice-hero removal + adaptive states (T6), cleanup (T7), benchmarks demoted (T6). Activity feed reused (T6).

**Placeholder scan:** integration points (chat-open dispatch in T3/T6, ConciergeBanner milestones in T4, DraftCard props in T5, dead-import removal in T6) say "read the real file + reuse/adapt" with the exact file named and the contract specified — appropriate for existing-codebase wiring, not placeholders. Pure components (T1/T2/T3) have complete code.

**Type consistency:** `MoneyLineProps` (sent/conversions/conversionRate/pendingDrafts) consistent T1↔T6; `PipelineStrip` `counts` keys consistent T2↔T6; `Insight`/`action` shape consistent T3↔T6; `nextStep`/`milestones` keys consistent T4↔T6; `QueuePreview` `{drafts,total}` consistent T5↔T6. The `onChat(prompt: string)` callback signature is consistent between InsightAlert (T3) and the dashboard wiring (T6).
