# Onboarding Reveal — Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add a visible "reveal" step to onboarding where, right after the founder enters their product URL, 2–3 branded starter emails stream in (pending → ready) from the endpoints already shipped on `main`, with a "send me a sample" action — the activation "wow."

**Architecture:** A `*-client.ts` fetcher + a `lib/hooks` TanStack Query hook that polls while any row is `pending`, a presentational `StarterEmailCard` (skeleton → branded `<iframe srcDoc>` preview), and a `RevealStep` page inserted into the existing onboarding wizard between Project (URL) and Knowledge. Non-breaking: the rest of the 6-step wizard stays intact; the full collapse + dashboard activation are later plans.

**Tech Stack:** Vite + React 19 + React Router 7 + TanStack Query + Tailwind 3 (theme tokens: cream/charcoal/rust/mustard/teal, `serif`=Fraunces). Tests: Vitest + Testing Library.

**Scope:** Reveal step only. Out of scope (later plans): full wizard collapse, dashboard "Go live" activation strip, Mission Control page.

**Prerequisite:** On `main` (the backend is merged). Create a branch: `git checkout main && git pull && git checkout -b feat/onboarding-reveal-frontend`. Run the web app with `just dev` (or the documented dev command) for manual verification; API must be reachable at `VITE_API_URL`.

---

## File structure

```
apps/web/src/
├── lib/
│   ├── starter-emails-client.ts ............ NEW: getStarterEmails + sendStarterSample + types
│   ├── starter-emails-client.test.ts ....... NEW
│   ├── query-keys.ts ....................... MODIFY: add qk.starterEmails
│   └── hooks/
│       ├── starter-emails.ts ............... NEW: useStarterEmails (polls) + useSendStarterSample
│       └── starter-emails.test.ts(x) ....... NEW
├── components/onboarding/
│   ├── starter-email-card.tsx .............. NEW: one card (pending/ready/fallback)
│   ├── starter-email-card.test.tsx ......... NEW
│   ├── moment-meta.ts ...................... NEW: moment → label/order
│   └── reveal-step.tsx ..................... NEW: the RevealStep page (3 cards + actions)
├── routes/onboarding/
│   ├── _wizard-shell.tsx ................... MODIFY: add "Preview" to STEPS, bump numbers
│   └── step-1-project.tsx ................. MODIFY: navigate to /onboarding/reveal on submit
└── app.tsx ................................. MODIFY: register the /onboarding/reveal route
```

---

### Task 1: Starter-emails API client

**Files:**
- Create: `apps/web/src/lib/starter-emails-client.ts`
- Test: `apps/web/src/lib/starter-emails-client.test.ts`

- [ ] **Step 1: Write the failing test** (mirror the style of `apps/web/src/lib/replies-client.test.ts` / `benchmarks` tests; mock `fetch`)

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getStarterEmails, sendStarterSample } from './starter-emails-client';

describe('starter-emails-client', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('GET parses the { data: { items } } envelope', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { items: [{ id: '1', moment: 'welcome', status: 'ready', subjectSamples: ['Hi'], html: '<p>x</p>', text: 'x', isFallback: false }] } }),
    })) as unknown as typeof fetch);
    const items = await getStarterEmails('proj-1');
    expect(items).toHaveLength(1);
    expect(items[0].moment).toBe('welcome');
    expect(items[0].status).toBe('ready');
  });

  it('POST send-sample returns { ok, messageId }', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { ok: true, messageId: 'm1' } }),
    })) as unknown as typeof fetch);
    const res = await sendStarterSample('proj-1', 'welcome');
    expect(res.ok).toBe(true);
    expect(res.messageId).toBe('m1');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**: `pnpm --filter ./apps/web test -- starter-emails-client` → FAIL (module missing).

- [ ] **Step 3: Implement** (mirror `apps/web/src/lib/benchmarks-client.ts` for `getApiUrl`/error handling):

```ts
/** Client for the onboarding starter-emails endpoints (services/api onboarding-starter). */
import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    return (import.meta.env as Record<string, string | undefined>).VITE_API_URL ?? '';
  }
}
const API_URL = getApiUrl();

export type StarterMoment = 'welcome' | 'onboarding_stall' | 'trial_expiring';
export type StarterStatus = 'pending' | 'ready' | 'failed';

export interface StarterEmail {
  id: string;
  moment: StarterMoment;
  status: StarterStatus;
  subjectSamples: string[];
  html: string;
  text: string;
  isFallback: boolean;
}

interface ApiErrors { errors: Array<{ code: string; message: string; field?: string }> }

async function readError(res: Response): Promise<never> {
  let body: unknown;
  try { body = await res.json(); } catch { throw new Error(`HTTP ${res.status}`); }
  const msg = (body as ApiErrors).errors?.[0]?.message ?? `HTTP ${res.status}`;
  throw new Error(msg);
}

export async function getStarterEmails(projectId: string): Promise<StarterEmail[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/starter-emails`, {
    method: 'GET',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) return readError(res);
  const body = (await res.json()) as { data: { items: StarterEmail[] } };
  return body.data.items;
}

export async function sendStarterSample(
  projectId: string,
  moment: StarterMoment,
): Promise<{ ok: boolean; messageId?: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/send-sample`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ moment }),
  });
  if (!res.ok) return readError(res);
  const body = (await res.json()) as { data: { ok: boolean; messageId?: string } };
  return body.data;
}
```

- [ ] **Step 4: Run it to verify it passes**: `pnpm --filter ./apps/web test -- starter-emails-client` → PASS.
- [ ] **Step 5: Commit**: `git add apps/web/src/lib/starter-emails-client.ts apps/web/src/lib/starter-emails-client.test.ts && git commit -m "feat(web): starter-emails API client"`

---

### Task 2: Query keys + hooks (with polling)

**Files:**
- Modify: `apps/web/src/lib/query-keys.ts`
- Create: `apps/web/src/lib/hooks/starter-emails.ts`
- Test: `apps/web/src/lib/hooks/starter-emails.test.tsx`

- [ ] **Step 1: Add the query key.** In `query-keys.ts`, find the `qk` object and add (match the existing style, e.g. how `benchmarks` is defined):

```ts
  starterEmails: (projectId: string) => ['starter-emails', projectId] as const,
```

- [ ] **Step 2: Write the failing hook test** (mirror an existing `lib/hooks/*.test.tsx`; wrap in a `QueryClientProvider`; mock the client module):

```tsx
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { useStarterEmails } from './starter-emails';

vi.mock('@/lib/starter-emails-client', () => ({
  getStarterEmails: vi.fn(async () => [{ id: '1', moment: 'welcome', status: 'ready', subjectSamples: ['Hi'], html: '<p>x</p>', text: 'x', isFallback: false }]),
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

describe('useStarterEmails', () => {
  it('fetches and returns rows when projectId is set', async () => {
    const { result } = renderHook(() => useStarterEmails('proj-1'), { wrapper });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].status).toBe('ready');
  });

  it('is disabled when projectId is null', () => {
    const { result } = renderHook(() => useStarterEmails(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });
});
```

- [ ] **Step 3: Run it to verify it fails**: `pnpm --filter ./apps/web test -- hooks/starter-emails` → FAIL.

- [ ] **Step 4: Implement** `apps/web/src/lib/hooks/starter-emails.ts` (poll while any row is `pending`; mirror `lib/hooks/benchmarks.ts` for the `enabled`/`qk` pattern and `lib/hooks/drafts.ts` for `refetchInterval` + a mutation):

```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getStarterEmails, sendStarterSample, type StarterEmail, type StarterMoment } from '@/lib/starter-emails-client';
import { qk } from '@/lib/query-keys';

export function useStarterEmails(projectId: string | null) {
  return useQuery({
    queryKey: qk.starterEmails(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useStarterEmails called without projectId');
      return getStarterEmails(projectId);
    },
    enabled: projectId !== null,
    // Poll every 2s while any moment is still generating; stop once all resolve.
    refetchInterval: (query) => {
      const data = query.state.data as StarterEmail[] | undefined;
      if (!data || data.length === 0) return 2000;
      return data.some((r) => r.status === 'pending') ? 2000 : false;
    },
  });
}

export function useSendStarterSample(projectId: string | null) {
  return useMutation({
    mutationFn: (moment: StarterMoment) => {
      if (projectId === null) throw new Error('useSendStarterSample called without projectId');
      return sendStarterSample(projectId, moment);
    },
  });
}
```

- [ ] **Step 5: Run it to verify it passes**: `pnpm --filter ./apps/web test -- hooks/starter-emails` → PASS.
- [ ] **Step 6: Commit**: `git add apps/web/src/lib/query-keys.ts apps/web/src/lib/hooks/starter-emails.ts apps/web/src/lib/hooks/starter-emails.test.tsx && git commit -m "feat(web): starter-emails query hook with polling + send-sample mutation"`

---

### Task 3: Moment metadata + StarterEmailCard

**Files:**
- Create: `apps/web/src/components/onboarding/moment-meta.ts`
- Create: `apps/web/src/components/onboarding/starter-email-card.tsx`
- Test: `apps/web/src/components/onboarding/starter-email-card.test.tsx`

- [ ] **Step 1: Create `moment-meta.ts`**

```ts
import type { StarterMoment } from '@/lib/starter-emails-client';

export const MOMENT_ORDER: StarterMoment[] = ['welcome', 'onboarding_stall', 'trial_expiring'];

export const MOMENT_META: Record<StarterMoment, { eyebrow: string; sendLabel: string }> = {
  welcome: { eyebrow: 'When someone signs up', sendLabel: 'Send me the welcome' },
  onboarding_stall: { eyebrow: 'Stuck in onboarding', sendLabel: 'Send me the nudge' },
  trial_expiring: { eyebrow: 'Trial ending', sendLabel: 'Send me the upgrade nudge' },
};
```

- [ ] **Step 2: Write the failing card test** (Testing Library; assert the three visual states)

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StarterEmailCard } from './starter-email-card';
import type { StarterEmail } from '@/lib/starter-emails-client';

const base: StarterEmail = { id: '1', moment: 'welcome', status: 'ready', subjectSamples: ['Welcome!', 'Hi'], html: '<p>Hello</p>', text: 'Hello', isFallback: false };

describe('StarterEmailCard', () => {
  it('shows the moment eyebrow', () => {
    render(<StarterEmailCard email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/when someone signs up/i)).toBeInTheDocument();
  });
  it('renders a skeleton/"writing" state when pending (no iframe)', () => {
    render(<StarterEmailCard email={{ ...base, status: 'pending', html: '' }} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/writing/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
  });
  it('renders the branded preview iframe + first subject when ready', () => {
    render(<StarterEmailCard email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByTitle(/email preview/i)).toBeInTheDocument();
    expect(screen.getByText('Welcome!')).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**: `pnpm --filter ./apps/web test -- starter-email-card` → FAIL.

- [ ] **Step 4: Implement `starter-email-card.tsx`** (use the design tokens + `Card`/`Button` primitives from `@/components/ui`; render HTML safely in a sandboxed iframe via `srcDoc`):

```tsx
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { StarterEmail } from '@/lib/starter-emails-client';
import { MOMENT_META } from './moment-meta';

export function StarterEmailCard({
  email, onSend, sending,
}: { email: StarterEmail; onSend: () => void; sending: boolean }) {
  const meta = MOMENT_META[email.moment];
  const ready = email.status === 'ready' && email.html.length > 0;
  return (
    <Card className="overflow-hidden flex flex-col">
      <div className="px-4 py-2 bg-charcoal text-cream text-[11px] font-mono tracking-wide uppercase">
        {meta.eyebrow} →
      </div>
      <div className="p-4 flex-1 flex flex-col gap-3">
        {ready ? (
          <>
            <p className="font-serif text-base text-charcoal">{email.subjectSamples[0]}</p>
            <iframe
              title="Email preview"
              srcDoc={email.html}
              sandbox=""
              className="w-full h-56 rounded-chip border border-line bg-paper"
            />
            <div className="flex flex-wrap gap-1">
              {email.subjectSamples.slice(1).map((s) => (
                <span key={s} className="text-[10px] font-mono text-charcoal-soft border border-line rounded-pill px-2 py-[2px]">{s}</span>
              ))}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center min-h-[14rem]">
            <p className={cn('font-mono text-sm text-charcoal-soft animate-pulse')}>Writing your email…</p>
          </div>
        )}
        <Button variant="outline" onClick={onSend} disabled={!ready || sending} className="mt-auto">
          {sending ? 'Sending…' : meta.sendLabel}
        </Button>
      </div>
    </Card>
  );
}
```
(If `Card`/`Button`/`cn` import paths differ, match the real ones used in `apps/web/src/routes/onboarding/step-1-project.tsx`.)

- [ ] **Step 5: Run it to verify it passes**: `pnpm --filter ./apps/web test -- starter-email-card` → PASS.
- [ ] **Step 6: Commit**: `git add apps/web/src/components/onboarding/moment-meta.ts apps/web/src/components/onboarding/starter-email-card.tsx apps/web/src/components/onboarding/starter-email-card.test.tsx && git commit -m "feat(web): StarterEmailCard (streaming/branded preview states)"`

---

### Task 4: RevealStep page

**Files:**
- Create: `apps/web/src/components/onboarding/reveal-step.tsx`
- Test: `apps/web/src/components/onboarding/reveal-step.test.tsx`

- [ ] **Step 1: Write the failing test** (mock the hooks; assert 3 cards render in moment order + the continue button)

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('@/lib/hooks/starter-emails', () => ({
  useStarterEmails: () => ({ data: [
    { id: '1', moment: 'welcome', status: 'ready', subjectSamples: ['W'], html: '<p>w</p>', text: 'w', isFallback: false },
    { id: '2', moment: 'onboarding_stall', status: 'pending', subjectSamples: [], html: '', text: '', isFallback: false },
    { id: '3', moment: 'trial_expiring', status: 'ready', subjectSamples: ['T'], html: '<p>t</p>', text: 't', isFallback: true },
  ] }),
  useSendStarterSample: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { RevealStep } from './reveal-step';

describe('RevealStep', () => {
  it('renders all three moment cards and a continue action', () => {
    render(<MemoryRouter><RevealStep projectId="p1" /></MemoryRouter>);
    expect(screen.getByText(/when someone signs up/i)).toBeInTheDocument();
    expect(screen.getByText(/stuck in onboarding/i)).toBeInTheDocument();
    expect(screen.getByText(/trial ending/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue|go live/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**: `pnpm --filter ./apps/web test -- reveal-step` → FAIL.

- [ ] **Step 3: Implement `reveal-step.tsx`** (3 cards in `MOMENT_ORDER`; "send sample" wired to the mutation with a transient confirmation; "Continue" navigates onward — the wizard wiring is Task 5):

```tsx
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useStarterEmails, useSendStarterSample } from '@/lib/hooks/starter-emails';
import { StarterEmailCard } from './starter-email-card';
import { MOMENT_ORDER } from './moment-meta';
import type { StarterMoment } from '@/lib/starter-emails-client';

export function RevealStep({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const { data } = useStarterEmails(projectId);
  const send = useSendStarterSample(projectId);
  const [sentMoment, setSentMoment] = useState<StarterMoment | null>(null);

  const byMoment = new Map((data ?? []).map((e) => [e.moment, e]));

  return (
    <div className="flex flex-col gap-5">
      <header className="text-center">
        <p className="font-mono text-[11px] uppercase tracking-wide text-rust">Your AI got to work</p>
        <h1 className="font-serif text-2xl text-charcoal">Here's what it'll send your users</h1>
        <p className="text-sm text-charcoal-soft mt-1">Branded, in your voice — ready to go live.</p>
      </header>
      <div className="grid gap-4 md:grid-cols-3">
        {MOMENT_ORDER.map((moment) => {
          const email = byMoment.get(moment);
          if (!email) return null;
          return (
            <StarterEmailCard
              key={moment}
              email={email}
              sending={send.isPending && send.variables === moment}
              onSend={() => { send.mutate(moment, { onSuccess: () => setSentMoment(moment) }); }}
            />
          );
        })}
      </div>
      {sentMoment && (
        <p className="text-center text-sm text-teal-deep">Sent to your inbox — check your email.</p>
      )}
      <div className="flex justify-center">
        <Button onClick={() => navigate('/onboarding/kb')}>Continue</Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run it to verify it passes**: `pnpm --filter ./apps/web test -- reveal-step` → PASS.
- [ ] **Step 5: Commit**: `git add apps/web/src/components/onboarding/reveal-step.tsx apps/web/src/components/onboarding/reveal-step.test.tsx && git commit -m "feat(web): onboarding RevealStep (3 streamed starter-email cards + send-sample)"`

---

### Task 5: Wire the reveal into the wizard

**Files:**
- Create: `apps/web/src/routes/onboarding/reveal.tsx` (route element that reads projectId + renders `RevealStep`)
- Modify: `apps/web/src/app.tsx` (register the route)
- Modify: `apps/web/src/routes/onboarding/_wizard-shell.tsx` (insert "Preview" into `STEPS`)
- Modify: `apps/web/src/routes/onboarding/step-1-project.tsx` (navigate to `/onboarding/reveal` on submit)

- [ ] **Step 1: Create the route element** `apps/web/src/routes/onboarding/reveal.tsx`:

```tsx
import { useParams } from 'react-router';
import { RevealStep } from '@/components/onboarding/reveal-step';

export function OnboardingReveal() {
  const params = useParams<{ projectId?: string }>();
  const projectId = params.projectId ?? localStorage.getItem('arm.activeProjectId') ?? '';
  if (!projectId) return null;
  return <RevealStep projectId={projectId} />;
}
```

- [ ] **Step 2: Register the route** in `app.tsx`: add an import `import { OnboardingReveal } from './routes/onboarding/reveal';` and, in the `/onboarding` children array (where `Step1Project` etc. are registered), add `{ path: 'reveal', element: <OnboardingReveal /> }` (match the exact child-route object shape already used there — read the surrounding entries).

- [ ] **Step 3: Insert into `STEPS`** in `_wizard-shell.tsx`: add `{ number: 2, label: 'Preview', path: '/onboarding/reveal' }` after Project and renumber the rest (Knowledge→3, Email domain→4, Connect→5, Review→6, Import→7). `StepDots`/`pathnameToStep` derive from `STEPS`, so they update automatically; verify the `total` passed to `StepDots` uses `STEPS.length`.

- [ ] **Step 4: Update step-1 navigation** in `step-1-project.tsx`: change both `await navigate('/onboarding/kb')` calls (success + soft-error paths, ~lines 305 and 327) to `await navigate('/onboarding/reveal')`. (Leave the `setStep(1)` calls — the reveal is the visual step after URL submit.)

- [ ] **Step 5: Verify build + tests**: `pnpm --filter ./apps/web test` (web unit suite green) and `pnpm --filter ./apps/web build` (or `check-types`) clean.

- [ ] **Step 6: Commit**: `git add apps/web/src/routes/onboarding/reveal.tsx apps/web/src/app.tsx apps/web/src/routes/onboarding/_wizard-shell.tsx apps/web/src/routes/onboarding/step-1-project.tsx && git commit -m "feat(web): wire RevealStep into onboarding after URL step"`

---

### Task 6: Manual verification

- [ ] **Step 1:** Run the app (`just dev`). Create a new project / start onboarding, enter a real product URL on step 1, submit.
- [ ] **Step 2:** Confirm you land on `/onboarding/reveal`; the three cards show "Writing your email…" then stream to branded previews within ~30s (the backend brand-capture → generation chain). Subject variants render. Fallback cards (if generation is slow) still show a complete email.
- [ ] **Step 3:** Click "Send me the welcome" → confirm the success line and that a real email arrives in the founder's inbox (trial subdomain).
- [ ] **Step 4:** Click "Continue" → lands on `/onboarding/kb` (rest of wizard intact).
- [ ] **Step 5:** Capture a screenshot of the reveal for the record.

---

## Self-review

**Spec coverage:** the reveal flow (URL → streamed 3-card reveal → send-sample → continue) from the spec's "Frontend design" section is implemented (Tasks 1–5); progressive streaming via polling (Task 2); branded preview + fallback never-blank (Task 3 renders `isFallback` rows the same as ready — they always have content); send-sample fast-aha (Tasks 2–4). **Deferred to later plans (noted in spec, out of scope here):** full wizard collapse, dashboard "Go live" activation, Mission Control.

**Placeholder scan:** none — every step has concrete code/commands. The only "match the real pattern" notes (Card/Button import paths in Task 3; the child-route object shape in Task 5) are existing-codebase integration points with the exact reference file named.

**Type consistency:** `StarterEmail`/`StarterMoment`/`StarterStatus` defined in Task 1 and used consistently in Tasks 2–4; `getStarterEmails`/`sendStarterSample` signatures match between client (Task 1), hook (Task 2), and the mocks; `MOMENT_ORDER`/`MOMENT_META` keyed by the same `StarterMoment` union.
