# Settings Consistency Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Settings section renders through one canonical `SettingsSection` (same header, padding, save button); per-section save replaces the global "Save settings"; the domain embed is chromeless.

**Architecture:** Extend `SettingsSection` with an optional save footer (the contract every section adopts). Then migrate tab-by-tab — Sending, Events, Content, Integrations — each section onto the wrapper with per-section save wiring. Presentational + save-wiring only; no API/DTO/data changes (each section keeps its existing save client call).

**Tech Stack:** React 19, Tailwind 3 (tokens: charcoal/cream/rust/teal-deep/line; Eyebrow, Button, Card UI primitives), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-06-08-settings-consistency-design.md` (read before each task).

**Conventions for every task:**
- Branch: `feat/settings-consistency` (controller creates it OFF main, AFTER the Stripe connector has merged — the spec's `showSenderFields`/domain-embed work lives on the Stripe branch and is a dependency).
- Web tests: `pnpm --filter @ai-revenue-manager/web exec vitest run <path>`; typecheck `pnpm turbo check-types --filter=@ai-revenue-manager/web`.
- UI primitives only — never native `<input>/<select>/<textarea>` (use `@/components/ui/*`).
- Conventional Commits, lowercase subject, NO AI attribution; let husky hooks run.
- File under refactor: `apps/web/src/routes/projects/settings.tsx` (~1600 lines) + `apps/web/src/routes/projects/settings.test.tsx`; the canonical `SettingsSection` is exported from settings.tsx (line ~113).

---

### Task 1: Extend `SettingsSection` with the save footer (keystone)

**Files:** `apps/web/src/routes/projects/settings.tsx` (the `SettingsSection` component ~line 113), `apps/web/src/routes/projects/settings-section.test.tsx` (new).

- [ ] **Step 1: Write the failing test** — `settings-section.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsSection } from './settings';

describe('SettingsSection', () => {
  it('always renders eyebrow + title + children', () => {
    render(
      <SettingsSection eyebrow="Sending" title="Auto-send">
        <p>body</p>
      </SettingsSection>,
    );
    expect(screen.getByText('Sending')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Auto-send' })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('renders NO save button when onSave is absent', () => {
    render(
      <SettingsSection eyebrow="X" title="Y">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('renders a Save button (disabled until dirty) when onSave is provided', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty={false}>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled();
  });

  it('enables Save when dirty and fires onSave on click', async () => {
    const onSave = vi.fn();
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={onSave} dirty>
        <p>b</p>
      </SettingsSection>,
    );
    const btn = screen.getByRole('button', { name: /^save$/i });
    expect(btn).toBeEnabled();
    btn.click();
    expect(onSave).toHaveBeenCalled();
  });

  it('shows "Saving…" + disables while saving, and a saved confirmation', () => {
    const { rerender } = render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty saving>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled();
    rerender(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty={false} saved>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByText(/saved/i)).toBeInTheDocument();
  });

  it('shows an inline error', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty error="Nope">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByText('Nope')).toBeInTheDocument();
  });

  it('uses a custom saveLabel', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty saveLabel="Register domain">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /register domain/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails** — `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects/settings-section.test.tsx` → FAIL (save-footer props not handled).

- [ ] **Step 3: Implement** — replace the `SettingsSection` component with:

```tsx
export function SettingsSection({
  eyebrow,
  title,
  description,
  children,
  onSave,
  saving = false,
  dirty,
  saved = false,
  error = null,
  saveLabel = 'Save',
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** When provided, renders the canonical per-section save footer. */
  onSave?: () => void;
  saving?: boolean;
  /** Save is disabled when explicitly false (nothing changed). */
  dirty?: boolean;
  saved?: boolean;
  error?: string | null;
  saveLabel?: string;
}) {
  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          {eyebrow}
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          {title}
        </h2>
        {description && (
          <p className="text-[13px] text-charcoal-soft leading-[1.55]">{description}</p>
        )}
      </div>
      {children}
      {onSave && (
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          {error ? (
            <p className="text-[13px] font-mono text-rust mr-auto" role="alert">
              {error}
            </p>
          ) : saved ? (
            <p className="text-[13px] font-mono text-teal-deep mr-auto">Saved</p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving || dirty === false}
            onClick={onSave}
          >
            {saving ? 'Saving…' : saveLabel}
          </Button>
        </div>
      )}
    </Card>
  );
}
```

- [ ] **Step 4: Run to verify pass** — same command → all green.
- [ ] **Step 5: Commit** — `feat(web): settings section gains a canonical save footer`.

---

### Task 2: Sending tab — per-section save + chromeless domain

**Files:** `apps/web/src/routes/projects/settings.tsx`, `apps/web/src/components/onboarding/screen-domain.tsx`, `settings.test.tsx`, `apps/web/src/components/onboarding/screen-domain.test.tsx`.

This is the biggest task — it kills the three-save-models problem.

- [ ] **Step 1: Chromeless domain embed (TDD).** In `screen-domain.tsx`, consolidate the Settings behavior under one `embedded?: boolean` prop (default false). When `embedded`: suppress the `WizardBackLink`, the `Eyebrow`, the hero heading, and the description; hide the sender-prefix + reply-to inputs (the existing `showSenderFields=false` behavior); skip `persistSenderIdentity`; relabel the submit button to **"Register domain"**. Keep the existing `showBackLink`/`showSenderFields` props working OR replace both usages with `embedded` — grep the two call sites (wizard step + settings) and update. Wizard path (no `embedded`) stays byte-identical. Extend `screen-domain.test.tsx`: `embedded` renders no eyebrow/hero/back-link, button says "Register domain", registers domain-only without `updateSettings`.

- [ ] **Step 2: `SendingDomainSection` uses the canonical header (TDD).** Both states wrap in `SettingsSection`:
  - No-domain: `<SettingsSection eyebrow="Sending domain" title="No domain configured" description="Register the domain you'll send emails from. We'll generate the DNS records you need to add.">` containing `<ScreenDomain projectId={projectId} embedded onSuccess={…} onAlreadyRegistered={…} />`. Remove the now-duplicate inner header (handled by `embedded`).
  - Domain-exists (DNS display): `<SettingsSection eyebrow="Sending domain" title={domain.name}>` (drop the bespoke 26px heading + bespoke card) with the status pill + an **outline** "Re-check DNS" action (was `variant="primary"`) and the DNS records body as children.

- [ ] **Step 3: Split the global form into per-section saves (TDD).** Remove the `<form onSubmit={handleSubmit}>` wrapper and the global "Save settings" submit block (settings.tsx ~1238–1488). Convert each of these into a `SettingsSection` with `onSave`/`saving`/`dirty`/`saved`/`error`, each PATCHing only its keys via `updateSettings(projectId, {…})`:
  - **Auto-send** → `{ autoSendEnabled }`
  - **Email frequency** → `{ frequencyPreset }`
  - **Timing** → `{ deadlineHours, quietHoursStart, quietHoursEnd }`
  - **Reply-to address** → `{ replyTo }`
  - **Sender address** → `{ fromLocalPart }`
  - **Voice & tone notes** → `{ voiceInstructions }`
  Pattern for each section (factor a small local hook to avoid repetition, e.g. `useSectionSave(initialValue, patchFn)` returning `{ value, setValue, dirty, saving, saved, error, save }`):

```tsx
function useSectionSave<T>(
  initial: T,
  patch: (v: T) => Promise<void>,
) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Re-sync when the loaded settings arrive/refresh.
  useEffect(() => setValue(initial), [initial]);
  const dirty = !Object.is(value, initial) /* deep-compare for objects, see note */;
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await patch(value);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return { value, setValue, dirty, saving, saved, error, save };
}
```
For the Timing section (object value), compute `dirty` by comparing the three numbers, not `Object.is`. Keep the hook simple and local to settings.tsx; do not over-engineer.

- [ ] **Step 4: AssistantNameSection + AvatarSection adopt the footer.** AI-name: render inside `SettingsSection eyebrow="Your AI" title="Name your revenue manager"` with `onSave`/`dirty`/`saveLabel="Save"` (drop the bespoke "Save name" outline button + bespoke card header). Avatar: move under `SettingsSection eyebrow="Avatar" title="Sender avatar"`; keep its upload control as children (no save-footer — upload is its own affordance).

- [ ] **Step 5: Update `settings.test.tsx`.** The global "Save settings" tests (~268–300) move to per-section: e.g. "changing reply-to and clicking that section's Save PATCHes `{ replyTo }` only"; "auto-send section Save PATCHes `{ autoSendEnabled }`"; the no-smtp-keys assertion stays (assert no PATCH ever includes smtp/fromAddress keys). Pre-fill tests stay. Add: no global "Save settings" button exists; domain card shows a single header (no duplicate "Sending domain" eyebrow).

- [ ] **Step 6: Verify + commit.** `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects src/components/onboarding` + `pnpm turbo check-types --filter=@ai-revenue-manager/web`. Commit `feat(web): sending tab — per-section save + chromeless domain`.

---

### Task 3: Events tab — verify + normalize

**Files:** `apps/web/src/routes/projects/settings.tsx`, the trigger-rules + key-actions components if their inner buttons diverge, `settings.test.tsx`.

- [ ] **Step 1:** `TriggerRulesSection` + `KeyActionsSection` are already wrapped in `SettingsSection`. Read both; the only inconsistency to fix is inner save buttons — the key-action add/edit "Save"/"Save new key action" buttons (settings.tsx ~687, ~840) should use the standard `variant="outline" size="sm"` and label "Save". Apply. If a section does a section-level save, route it through the `SettingsSection` footer; if it's a list of inline row-saves (key actions), keep them inline but unify their button style/label.
- [ ] **Step 2:** Verify no duplicate headers (the `<SettingsSection>` provides the only header; the inner components must not render their own h2/eyebrow — demote any).
- [ ] **Step 3:** `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects` (+ any trigger-rules/key-actions test files) → green. Commit `refactor(web): events tab — unify inner save buttons`.

---

### Task 4: Content tab — migrate bespoke cards

**Files:** `apps/web/src/routes/projects/settings.tsx` + the section components it renders (EmailFooterSection, KnowledgeBaseSection, MemorySection, VoiceFineTuneSection — locate each; some may be in settings.tsx, some imported), `settings.test.tsx`.

- [ ] **Step 1:** For each of EmailFooterSection, KnowledgeBaseSection, MemorySection, VoiceFineTuneSection: read the component, replace its bespoke `Card`+header with the `SettingsSection` wrapper (eyebrow + title + description from its current header text), and route its save through the footer (`onSave`/`dirty`/`saving`/`saved`/`error`) — or keep an inline affordance if the section isn't a simple save (e.g. file upload, list management), but normalize its button to `outline`/`sm`. BrandProfile + Templates are already wrapped — verify their inner components don't render a second header; demote if they do.
- [ ] **Step 2:** Verify each Content section shows exactly one header and a consistent save button. Update/extend the relevant tests.
- [ ] **Step 3:** `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects src/components` → green. Commit `refactor(web): content tab — migrate bespoke cards to SettingsSection`.

---

### Task 5: Integrations tab + final verification

**Files:** `apps/web/src/routes/projects/settings.tsx` + DevelopersSection / McpKeysSection / McpActivityTimeline, `settings.test.tsx`.

- [ ] **Step 1:** Wrap DevelopersSection, McpKeysSection, McpActivityTimeline in `SettingsSection` (eyebrow + title + description from their current headers). DevelopersSection embeds sub-panels (ApiKeysPanel, SdkQuickstartPanel) that have their own headings — demote those inner headings so only the `SettingsSection` header shows; unify any create/revoke buttons to the standard style (primary reserved for genuinely primary actions like "Create key"; secondary/outline for the rest).
- [ ] **Step 2:** Verify the tab: one header per section, consistent padding/spacing, no hero text.
- [ ] **Step 3: Full verification:**
```bash
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo check-types --filter=@ai-revenue-manager/web
pnpm turbo build --filter=@ai-revenue-manager/web
```
All green. Commit `refactor(web): integrations tab — migrate to SettingsSection`.

- [ ] **Step 4: Final cross-tab review (separate reviewer).** Render each of the four tabs; assert: one header per section, one save-button style/label everywhere, no global "Save settings", no hero serif in Settings, consistent card padding; CSV/wizard untouched; all settings save endpoints still hit with the right partial DTOs.

## Self-Review Notes
- Spec §1 (canonical section) → T1. §2 (per-section save) → T2 step 3. §3 (chromeless domain) → T2 steps 1–2. §4 (migrate bespoke) → T2 (sending), T3 (events), T4 (content), T5 (integrations). §5 (per-tab build+review) → the task-per-tab structure + T5 step 4.
- Risk center: T2 step 3 (form→per-section). The `dirty` object-compare caveat for Timing is called out. Per-section error isolation is the behavior change to verify.
- No new endpoints/DTOs — every `onSave` calls the existing `updateSettings` partial PATCH (or the section's existing client).
- BRANCH OFF MAIN AFTER STRIPE MERGES — `screen-domain.tsx`'s `showSenderFields`/embed dependency lives on the Stripe branch.
