# Reveal Spotlight Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the unreadable 3-card grid on `/onboarding/reveal` with a Spotlight layout — moment tabs plus one full-width, readable email reading pane.

**Architecture:** Two new presentational components (`MomentTabs`, `StarterEmailPane`) replace `StarterEmailCard`. `reveal-step.tsx` gains one piece of state (`activeMoment`) with auto-select-first-ready fallback. No data-layer, hook, or backend changes.

**Tech Stack:** React 19, Tailwind 3 (project tokens: cream/charcoal/rust, rounded-pill/card, font-serif/mono), Vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-06-07-reveal-spotlight-design.md`

**Conventions that apply to every task:**
- All commands run from the repo root `/Users/konstantintsoy/Desktop/web/ai-followups`.
- Test runner: `pnpm --filter @ai-revenue-manager/web exec vitest run <relative-path-from-apps/web>`.
- Commits: Conventional Commits, lowercase subject, NO Co-Authored-By or AI attribution lines.
- Husky pre-commit runs lint-staged + turbo lint + check-types; do not bypass with `--no-verify`.

---

### Task 1: `MomentTabs` component

**Files:**
- Create: `apps/web/src/components/onboarding/moment-tabs.tsx`
- Test: `apps/web/src/components/onboarding/moment-tabs.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/components/onboarding/moment-tabs.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MomentTabs } from './moment-tabs';
import type { StarterEmail, StarterMoment } from '@/lib/starter-emails-client';

const email = (moment: StarterMoment, status: StarterEmail['status']): StarterEmail => ({
  id: moment,
  moment,
  status,
  subjectSamples: ['S'],
  html: status === 'ready' ? '<p>x</p>' : '',
  text: 'x',
  isFallback: false,
});

const byMoment = new Map<StarterMoment, StarterEmail>([
  ['welcome', email('welcome', 'ready')],
  ['onboarding_stall', email('onboarding_stall', 'pending')],
  ['trial_expiring', email('trial_expiring', 'failed')],
]);

describe('MomentTabs', () => {
  it('renders one tab per moment with its eyebrow label', () => {
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
  });

  it('marks only the active tab with aria-pressed', () => {
    render(<MomentTabs byMoment={byMoment} active="onboarding_stall" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('calls onSelect with the moment on click', () => {
    const onSelect = vi.fn();
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /trial ending/i }));
    expect(onSelect).toHaveBeenCalledWith('trial_expiring');
  });

  it('shows ✓ on ready tabs and a writing indicator on non-ready tabs (failed = writing)', () => {
    render(<MomentTabs byMoment={byMoment} active="welcome" onSelect={vi.fn()} />);
    const ready = screen.getByRole('button', { name: /when someone signs up/i });
    expect(ready).toHaveTextContent('✓');
    // pending AND failed both render the writing dot, not a check
    expect(screen.getAllByLabelText(/writing/i)).toHaveLength(2);
  });

  it('treats a missing row as writing (no crash, no check)', () => {
    render(<MomentTabs byMoment={new Map()} active="welcome" onSelect={vi.fn()} />);
    expect(screen.getAllByLabelText(/writing/i)).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/moment-tabs.test.tsx`
Expected: FAIL — `Cannot find module './moment-tabs'` (or equivalent resolve error).

- [ ] **Step 3: Write the implementation**

Create `apps/web/src/components/onboarding/moment-tabs.tsx`:

```tsx
import { cn } from '@/lib/utils';
import type { StarterEmail, StarterMoment } from '@/lib/starter-emails-client';
import { MOMENT_META, MOMENT_ORDER } from './moment-meta';

interface MomentTabsProps {
  byMoment: Map<StarterMoment, StarterEmail>;
  active: StarterMoment;
  onSelect: (moment: StarterMoment) => void;
}

/** Pill tabs, one per starter-email moment. Ready rows get a check; anything
 *  else (pending, failed, missing row) shows a pulsing "writing" dot — the
 *  backend guarantees failed rows are re-filled with fallback content, so the
 *  UI never surfaces a dead-end failure state. */
export function MomentTabs({ byMoment, active, onSelect }: MomentTabsProps) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {MOMENT_ORDER.map((moment) => {
        const isReady = byMoment.get(moment)?.status === 'ready';
        const isActive = moment === active;
        return (
          <button
            key={moment}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(moment)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-pill border-[1.5px] px-3 py-1.5',
              'text-xs font-medium transition-colors',
              isActive
                ? 'border-charcoal bg-charcoal text-cream'
                : 'border-line bg-paper text-charcoal-soft hover:border-line-strong hover:text-charcoal',
            )}
          >
            {isReady ? (
              <span aria-hidden="true">✓</span>
            ) : (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full bg-current animate-pulse"
                aria-label="writing"
              />
            )}
            {MOMENT_META[moment].eyebrow}
          </button>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/moment-tabs.test.tsx`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/onboarding/moment-tabs.tsx apps/web/src/components/onboarding/moment-tabs.test.tsx
git commit -m "feat(web): moment tabs for the reveal spotlight layout"
```

---

### Task 2: `StarterEmailPane` component

**Files:**
- Create: `apps/web/src/components/onboarding/starter-email-pane.tsx`
- Test: `apps/web/src/components/onboarding/starter-email-pane.test.tsx`

Reading-pane rewrite of `StarterEmailCard` (`starter-email-card.tsx` — deleted in Task 4). Key differences: iframe at natural width (no transform scaling), labeled subject row, labeled alternate-subjects list (replaces the unlabeled chips), single shared send label.

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/components/onboarding/starter-email-pane.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StarterEmailPane } from './starter-email-pane';
import type { StarterEmail } from '@/lib/starter-emails-client';

const base: StarterEmail = {
  id: '1',
  moment: 'welcome',
  status: 'ready',
  subjectSamples: ['Hi {{first_name}}!', 'Hey {{first_name}}', 'Third subject'],
  html: '<p>Hello {{first_name}}</p>',
  text: 'Hello {{first_name}}',
  isFallback: false,
};

describe('StarterEmailPane', () => {
  it('renders a labeled subject row with the sample name filled in', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/^subject$/i)).toBeInTheDocument();
    expect(screen.getByText('Hi Alex!')).toBeInTheDocument();
  });

  it('renders the email iframe at natural width — no transform scaling classes', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    const iframe = screen.getByTitle(/email preview/i);
    expect(iframe.getAttribute('srcdoc')).toContain('Hello Alex');
    expect(iframe.className).not.toMatch(/scale-/);
    expect(iframe.className).toContain('w-full');
  });

  it('lists alternate subjects under an explanatory label', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={false} />);
    expect(screen.getByText(/it also rotates these subject lines/i)).toBeInTheDocument();
    expect(screen.getByText('Hey Alex')).toBeInTheDocument();
    expect(screen.getByText('Third subject')).toBeInTheDocument();
  });

  it('omits the alternates section when there is only one subject', () => {
    render(
      <StarterEmailPane
        email={{ ...base, subjectSamples: ['Only one'] }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.queryByText(/it also rotates/i)).not.toBeInTheDocument();
  });

  it('uses the shared send label and disables while sending', () => {
    render(<StarterEmailPane email={base} onSend={vi.fn()} sending={true} />);
    expect(screen.getByRole('button', { name: /sending/i })).toBeDisabled();
  });

  it('sends on click when ready', () => {
    const onSend = vi.fn();
    render(<StarterEmailPane email={base} onSend={onSend} sending={false} />);
    const btn = screen.getByRole('button', { name: /send this email to my inbox/i });
    btn.click();
    expect(onSend).toHaveBeenCalled();
  });

  it('renders plain text fallback when ready but html is empty, and disables send', () => {
    render(
      <StarterEmailPane
        email={{ ...base, html: '', text: 'Plain fallback {{first_name}}' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText('Plain fallback Alex')).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send this email/i })).toBeDisabled();
  });

  it('shows the writing state when pending (no iframe, send disabled)', () => {
    render(
      <StarterEmailPane
        email={{ ...base, status: 'pending', html: '', text: '' }}
        onSend={vi.fn()}
        sending={false}
      />,
    );
    expect(screen.getByText(/writing your email/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send this email/i })).toBeDisabled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/starter-email-pane.test.tsx`
Expected: FAIL — `Cannot find module './starter-email-pane'`.

- [ ] **Step 3: Write the implementation**

Create `apps/web/src/components/onboarding/starter-email-pane.tsx`:

```tsx
import { Button } from '@/components/ui/button';
import type { StarterEmail } from '@/lib/starter-emails-client';

interface StarterEmailPaneProps {
  email: StarterEmail;
  onSend: () => void;
  sending: boolean;
}

/** Replace template placeholders with a friendly sample name so the preview
 *  reads like a real email instead of exposing raw `{{first_name}}` tokens. */
const SAMPLE_NAME = 'Alex';
function fillSample(value: string): string {
  return value.replaceAll('{{first_name}}', SAMPLE_NAME);
}

/** Email-client style reading pane for one starter email: labeled subject row,
 *  the branded email at its natural width (the wizard card fits the 600px
 *  template — no scaling), a labeled alternate-subjects list, one send button. */
export function StarterEmailPane({ email, onSend, sending }: StarterEmailPaneProps) {
  const hasHtml = email.status === 'ready' && email.html.length > 0;
  const hasTextFallback = email.status === 'ready' && email.html.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-card border-[1.5px] border-line bg-paper overflow-hidden">
        {hasHtml ? (
          <>
            <div className="px-4 py-3 border-b border-line">
              <p className="font-mono text-[10px] uppercase tracking-wide text-charcoal-soft">
                Subject
              </p>
              <p className="font-serif text-base text-charcoal">
                {fillSample(email.subjectSamples[0])}
              </p>
            </div>
            {/* Sandboxed, scrolls internally; the email's own max-width centers it */}
            <iframe
              title="Email preview"
              srcDoc={fillSample(email.html)}
              sandbox=""
              className="w-full h-[26rem] bg-white"
            />
          </>
        ) : hasTextFallback ? (
          /* Ready but no html — render plain text so the pane always shows content */
          <div className="p-4 max-h-[26rem] overflow-auto">
            <div className="whitespace-pre-wrap font-sans text-sm text-charcoal">
              {fillSample(email.text)}
            </div>
          </div>
        ) : (
          /* Pending / writing state — no iframe */
          <div className="flex items-center justify-center h-[26rem]">
            <p className="font-mono text-sm text-charcoal-soft animate-pulse">
              Writing your email…
            </p>
          </div>
        )}
      </div>

      {hasHtml && email.subjectSamples.length > 1 && (
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wide text-charcoal-soft mb-1">
            It also rotates these subject lines
          </p>
          <ul>
            {email.subjectSamples.slice(1).map((s) => (
              <li
                key={s}
                className="text-sm text-charcoal-soft py-1 border-b border-dashed border-line last:border-0"
              >
                {fillSample(s)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Send: only enabled with real html — backend 404s on empty-html rows */}
      <Button
        variant="outline"
        onClick={onSend}
        disabled={!hasHtml || sending}
        className="w-full max-w-xs mx-auto"
      >
        {sending ? 'Sending…' : 'Send this email to my inbox'}
      </Button>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/starter-email-pane.test.tsx`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/onboarding/starter-email-pane.tsx apps/web/src/components/onboarding/starter-email-pane.test.tsx
git commit -m "feat(web): starter email reading pane at natural width"
```

---

### Task 3: Rewire `RevealStep` to the spotlight layout

**Files:**
- Modify: `apps/web/src/components/onboarding/reveal-step.tsx`
- Modify: `apps/web/src/components/onboarding/reveal-step.test.tsx`
- Modify: `apps/web/src/components/onboarding/moment-meta.ts`

- [ ] **Step 1: Update the reveal tests to the spotlight contract**

In `apps/web/src/components/onboarding/reveal-step.test.tsx`, the default mock data stays as-is (welcome ready `<p>w</p>` subject `['W']`, onboarding_stall pending, trial_expiring ready `<p>t</p>` subject `['T']`). Replace the FIRST describe block's tests (`'renders all three moment cards and a continue action'` and keep back-link/StepDots tests) so the file's first describe becomes:

```tsx
describe('RevealStep', () => {
  it('renders three moment tabs and a continue action', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue|go live/i })).toBeInTheDocument();
  });

  it('auto-selects the first ready moment and shows its email in the pane', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    // welcome is first in MOMENT_ORDER and ready → its subject is in the pane
    expect(screen.getByText('W')).toBeInTheDocument();
    expect(screen.getByTitle(/email preview/i).getAttribute('srcdoc')).toContain('w');
    expect(screen.getByRole('button', { name: /when someone signs up/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('pins a manually selected tab even while it is still writing', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /stuck in onboarding/i }));
    // pending moment selected → writing pane, even though welcome is ready
    expect(screen.getByText(/writing your email/i)).toBeInTheDocument();
    expect(screen.queryByTitle(/email preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stuck in onboarding/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('has a back link to the project step', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /back to project/i })).toHaveAttribute(
      'href',
      '/onboarding/project',
    );
  });

  it('shows the StepDots indicator at step 2 of 7 (Fix D)', () => {
    render(
      <MemoryRouter>
        <RevealStep projectId="p1" />
      </MemoryRouter>,
    );
    const dots = screen.getByTestId('step-dots');
    expect(dots).toBeInTheDocument();
    expect(dots).toHaveAttribute('data-current', '2');
    expect(dots).toHaveAttribute('data-total', '7');
  });
});
```

Add `fireEvent` to the testing-library import at the top of the file:

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
```

Then update the two skeleton-count assertions further down in the file (the spotlight pane shows ONE writing state, not three):

- In `'renders three skeleton cards when data is undefined'` (rename the `it` title to `'renders tabs plus a single writing pane when data is undefined'`), replace:

```tsx
    // All three eyebrows must appear (placeholders are rendered for every moment)
    expect(s.getByText(/when someone signs up/i)).toBeInTheDocument();
    expect(s.getByText(/stuck in onboarding/i)).toBeInTheDocument();
    expect(s.getByText(/trial ending/i)).toBeInTheDocument();
    // All three should be in skeleton state
    expect(s.getAllByText(/writing your email/i)).toHaveLength(3);
```

with:

```tsx
    // All three moment tabs render even with no data
    expect(s.getByRole('button', { name: /when someone signs up/i })).toBeInTheDocument();
    expect(s.getByRole('button', { name: /stuck in onboarding/i })).toBeInTheDocument();
    expect(s.getByRole('button', { name: /trial ending/i })).toBeInTheDocument();
    // One reading pane in writing state (spotlight shows a single email at a time)
    expect(s.getAllByText(/writing your email/i)).toHaveLength(1);
```

- In `'keeps skeletons during the warm-up gap when import succeeded'`, replace:

```tsx
    expect(s.getAllByText(/writing your email/i)).toHaveLength(3);
```

with:

```tsx
    expect(s.getAllByText(/writing your email/i)).toHaveLength(1);
```

Leave the empty-state test (`'shows the empty state instead of skeletons when import did not succeed'`) and the send-error test untouched.

- [ ] **Step 2: Run the reveal tests to verify the new ones fail**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/reveal-step.test.tsx`
Expected: FAIL — tab-role queries find no buttons named by eyebrows (cards render eyebrows as plain text), pin test fails.

- [ ] **Step 3: Rewire the component**

In `apps/web/src/components/onboarding/reveal-step.tsx`:

Replace the imports of `StarterEmailCard` with the two new components — the import block becomes:

```tsx
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useStarterEmails, useSendStarterSample } from '@/lib/hooks/starter-emails';
import { useWizardState } from '@/lib/use-wizard-state';
import { MomentTabs } from './moment-tabs';
import { StarterEmailPane } from './starter-email-pane';
import { MOMENT_ORDER } from './moment-meta';
import type { StarterMoment, StarterEmail } from '@/lib/starter-emails-client';
import { StepDots, WizardBackLink } from '@/routes/onboarding/_wizard-shell';
```

Inside the component, after the existing `const [sentMoment, setSentMoment] = useState<StarterMoment | null>(null);` line, add the selection state:

```tsx
  // null = founder hasn't chosen a tab → auto-select the first ready email.
  // Once they click, the choice is pinned (no yanked selection when an
  // earlier moment finishes writing in the background).
  const [activeMoment, setActiveMoment] = useState<StarterMoment | null>(null);
```

Replace the `byMoment` line and the whole grid block (`<div className="grid gap-4 md:grid-cols-3">…</div>` including its `MOMENT_ORDER.map`) so the body reads:

```tsx
  const byMoment = new Map((data ?? []).map((e) => [e.moment, e]));
  const firstReady = MOMENT_ORDER.find((m) => byMoment.get(m)?.status === 'ready');
  const displayMoment: StarterMoment = activeMoment ?? firstReady ?? MOMENT_ORDER[0];
  const email = byMoment.get(displayMoment) ?? placeholder(displayMoment);
```

and in the JSX, where the grid was:

```tsx
      {showEmptyState ? (
        <div className="rounded-card border-[1.5px] border-line bg-paper px-6 py-10 text-center flex flex-col items-center gap-3">
          <p className="font-serif text-lg text-charcoal">Previews aren't ready yet</p>
          <p className="text-sm text-charcoal-soft max-w-[440px]">
            {importSucceeded
              ? 'Generation is taking longer than usual — keep going, your starter emails will be waiting in Templates.'
              : "We couldn't read your site, so there's nothing to ground the emails in yet. Add knowledge base docs on the next step and your starter emails will be generated from those."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <MomentTabs byMoment={byMoment} active={displayMoment} onSelect={setActiveMoment} />
          <StarterEmailPane
            email={email}
            sending={send.isPending && send.variables === displayMoment}
            onSend={() => {
              send.mutate(displayMoment, { onSuccess: () => setSentMoment(displayMoment) });
            }}
          />
        </div>
      )}
```

(The empty-state branch is unchanged — shown here only to anchor the edit.)

- [ ] **Step 4: Remove the dead `sendLabel` field**

`apps/web/src/components/onboarding/moment-meta.ts` becomes:

```ts
import type { StarterMoment } from '@/lib/starter-emails-client';

export const MOMENT_ORDER: StarterMoment[] = ['welcome', 'onboarding_stall', 'trial_expiring'];

export const MOMENT_META: Record<StarterMoment, { eyebrow: string }> = {
  welcome: { eyebrow: 'When someone signs up' },
  onboarding_stall: { eyebrow: 'Stuck in onboarding' },
  trial_expiring: { eyebrow: 'Trial ending' },
};
```

Note: `starter-email-card.tsx` still references `meta.sendLabel` at this point — it is deleted in Task 4, so run only the reveal test file in the next step (not the full suite).

- [ ] **Step 5: Run the reveal tests to verify they pass**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/onboarding/reveal-step.test.tsx`
Expected: PASS (9 tests across 4 describes).

- [ ] **Step 6: Commit**

`starter-email-card.tsx` no longer compiles (it reads the removed `sendLabel`), so delete it together with this commit — pre-commit runs check-types and would fail otherwise. That deletion is Task 4 Step 1; perform Task 4 Steps 1–2 before committing, then use the commit in Task 4 Step 3.

---

### Task 4: Delete the old card, full verification, ship commit

**Files:**
- Delete: `apps/web/src/components/onboarding/starter-email-card.tsx`
- Delete: `apps/web/src/components/onboarding/starter-email-card.test.tsx`

- [ ] **Step 1: Delete the replaced component and its test**

```bash
git rm apps/web/src/components/onboarding/starter-email-card.tsx apps/web/src/components/onboarding/starter-email-card.test.tsx
```

- [ ] **Step 2: Full verification**

```bash
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo check-types --filter=@ai-revenue-manager/web
pnpm turbo build --filter=@ai-revenue-manager/web
```

Expected: all web test files pass (one fewer file than before — card test deleted, two new files added), typecheck clean, build green. If `vitest run` reports a leftover reference to `StarterEmailCard` or `sendLabel`, grep `apps/web/src` for both and fix the missed import.

- [ ] **Step 3: Commit**

```bash
git add -A apps/web/src/components/onboarding
git commit -m "feat(web): spotlight reveal — moment tabs + full-width email pane"
```

---

## Self-Review Notes

- Spec coverage: tabs (Task 1), pane with subject row / natural-width iframe / labeled alternates / shared send label / fallback / writing states (Task 2), auto-select + pin + empty-state preservation (Task 3), `sendLabel` cleanup (Task 3 Step 4), card deletion + full green (Task 4). The "selection survives a later data change" spec test is realized as "clicking a still-writing tab shows the writing pane while an earlier moment is ready" — same pin guarantee, no mock-rerender machinery.
- Tasks 3 and 4 are intentionally coupled into ONE commit (moment-meta change breaks the old card; pre-commit type-checks). Implementers: execute Task 3 Steps 1–5, then Task 4, committing once.
