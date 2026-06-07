# Reveal Step — Spotlight Email Preview

**Date:** 2026-06-07
**Status:** Approved by founder (option A of three mockups, visual companion session)
**Replaces:** the 3-card grid with scaled-down iframes on `/onboarding/reveal`

## Problem

Founder walked the live reveal step and reported four defects:

1. Email body text is too small to read — the 600px-wide email is rendered inside a ~200–430px card via a 50%-scaled iframe.
2. Alternate subject chips are unlabeled; they read as mystery content ("What are these?").
3. Long send labels ("Send me the upgrade nudge") overflow the button.
4. Overall the step looks unpolished.

Root cause is structural, not cosmetic: the wizard shell card is `max-w-[760px]` (~650px of content after padding), and starter emails are designed at 600px width. Three side-by-side cards can never show readable email text inside that shell. The layout must change.

## Decision

**Spotlight layout** — one email at a time at its natural width, selected via moment tabs. The reveal becomes an email-client reading pane: the strongest sales asset on this step is the real, branded, full-size email, and Spotlight is the only layout that shows it inline with zero extra clicks.

Rejected alternatives (mockups B and C from the session):

- **B — Inbox rows + accordion:** compact, but the designed email still needs an expand step and the accordion adds state.
- **C — Grid + modal reader:** keeps the "three at once" panorama but readable email is behind a modal; most code.

## Components

### `reveal-step.tsx` (modified)

Keeps its existing frame unchanged: `WizardBackLink` to `/onboarding/project`, `StepDots current=2 total=7`, header copy ("Your AI got to work" / "Here's what it'll send your users" / "Branded, in your voice — ready to go live. Writing usually takes about a minute."), the empty/stall state, the sent-confirmation line, the error line, and the Continue button to `/onboarding/kb`.

Swaps the `md:grid-cols-3` card grid for:

```
<MomentTabs …/>
<EmailPane …/>
```

New state:

- `activeMoment: StarterMoment | null` — `null` means "user has not chosen; auto-select".
- Derived `displayMoment`: if `activeMoment` is set, use it; otherwise the **first ready** email in `MOMENT_ORDER`; if none ready, `MOMENT_ORDER[0]`.
- Clicking a tab sets `activeMoment` and permanently disables auto-switching (no yanked selection while generation completes in the background).

Polling, `useStarterEmails`, `useSendStarterSample`, the `placeholder()` helper, the `STALL_TIMEOUT_MS` empty-state logic — all unchanged.

### `MomentTabs` (new — `apps/web/src/components/onboarding/moment-tabs.tsx`)

Three pill tabs in a row (wrap on narrow screens), one per `MOMENT_ORDER` entry, labeled with the existing `MOMENT_META[moment].eyebrow` text.

- Status glyph per tab: `✓` when `status === 'ready'`, an animated/pulsing dot while pending. No third glyph: `failed` rows are guaranteed by the backend to carry fallback content and `ready` status; if a literal `failed` status ever appears, treat it as pending (writing) in the UI.
- Active tab: charcoal fill, cream text. Inactive: paper background, line border (mid-century pill styling consistent with the design system).
- All tabs are always clickable, including still-writing moments.
- Accessible: render as `<button>` elements with `aria-pressed` on the active tab (keyboard-operable for free; no Radix tablist needed for three static pills).

### `EmailPane` (rewrite of `starter-email-card.tsx`)

An email-client reading pane for the `displayMoment`'s email. Top to bottom:

1. **Subject row** — small uppercase "Subject" label, primary subject (`subjectSamples[0]`) in serif, `fillSample` applied. Bordered bottom.
2. **Email body** — sandboxed iframe (`sandbox=""`, `title="Email preview"`), `srcDoc={fillSample(email.html)}`, rendered at **natural width**: `w-full h-[26rem]`, internal scrolling allowed, no CSS transform scaling. The 600px email fits the ~650px pane on desktop; on narrower screens responsive email CSS applies, and horizontal scroll is the acceptable worst case.
3. **Alternates list** — only when `subjectSamples.length > 1`. Small uppercase label **"It also rotates these subject lines"**, then one line per alternate subject (`fillSample` applied), dashed/soft separators. Replaces the unlabeled mono chips.
4. **Send button** — single label for all moments: **"Send this email to my inbox"**. Disabled unless `status === 'ready' && html.length > 0`, or while the mutation is pending ("Sending…"). Sized `w-full max-w-xs mx-auto` so it cannot overflow on any width.

Pane states:

- `ready` + html → full pane as above.
- `ready` + empty html (text fallback) → plain `email.text` rendered readable (`whitespace-pre-wrap`, sans, sm) inside the pane body; send disabled.
- `pending` (or missing row → `placeholder()`) → existing "Writing your email…" pulse centered in the pane; send disabled.

`fillSample` (`{{first_name}}` → "Alex") moves with the pane and continues to cover subject, alternates, iframe srcDoc, and text fallback.

### `moment-meta.ts` (modified)

`sendLabel` is no longer used (single shared label). Remove it or leave `eyebrow` as the only field — implementer cleans up rather than leaving dead fields.

## Out of scope

- Backend generation latency (sequential crawl → brand → template → starters chain) — known follow-up, separate piece of work.
- The wizard shell width, other onboarding steps, Templates page.
- Email HTML responsiveness improvements.

## Testing

- **`starter-email-pane.test.tsx`** (replaces `starter-email-card.test.tsx`): subject row renders primary subject with sample name; alternates section labeled and listing remaining subjects with sample name; iframe present at ready+html with `srcdoc` containing filled name and no transform-scaling classes; text fallback rendered and send disabled; pending shows writing pulse and no iframe; send button disabled on empty html, label "Send this email to my inbox", "Sending…" while pending.
- **`reveal-step.test.tsx`** (updated): three tabs render with eyebrow labels; ready tabs show ✓ and pending tabs show writing indicator; auto-selects first ready moment in `MOMENT_ORDER` (e.g. welcome pending + stall ready → stall's email shown); clicking a tab pins it (selection survives a later data change that makes an earlier moment ready); all-pending shows writing pane; existing tests stay: back link, StepDots 2/7, empty state when import failed, skeleton during warm-up gap, send-error line, Continue button.
- All web tests, typecheck, and build green before ship.
