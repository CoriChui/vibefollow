# Settings UI Consistency Pass

**Date:** 2026-06-08
**Status:** Approved direction (per-section save · canonical SettingsSection · chromeless domain embed)
**Goal:** Make `/projects/settings` feel like one coherent surface. Today ~15 section components evolved independently — half use the shared `SettingsSection` (Eyebrow + 20px serif h2 + description, consistent padding), half are hand-rolled with their own headers, padding, and save buttons; and the Sending tab mixes three save models (a wizard "Save & continue →" domain card, an outline "Save name" card, and a global "Save settings" batching six fields). The screenshots the founder flagged — duplicate "Sending domain" headers and a hero "Send from your own domain." inside Settings — are the most visible symptom.

## Decisions

1. **One canonical section component** — every section renders through `SettingsSection`.
2. **Per-section save** — each section saves itself with a uniform secondary "Save" button + inline feedback. The global "Save settings" button is removed.
3. **Chromeless domain embed** — `ScreenDomain` in Settings renders the input + a "Register domain" button only; the section owns the single header.
4. **Migrate all bespoke cards** onto `SettingsSection`.
5. **Per-tab build + review** so each tab is verified before moving on.

Purely presentational + save-wiring. **No endpoint, DTO, or data-shape changes** — each section keeps calling its existing save API, just through the unified button.

## 1. `SettingsSection` — the canonical wrapper

Current shape (`settings.tsx:113`): `{ eyebrow, title, description?, children }` → `Card variant="paper" p-4 md:p-6 lg:p-7 space-y-5` with `Eyebrow tone="rust" prefix="arrow"` + serif h2 (20px, opsz/SOFT variation) + optional description + children.

Extend with an **optional save footer** (all optional — sections with no save just omit them):

```tsx
{
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  // Save footer — rendered only when onSave is provided.
  onSave?: () => void;
  saving?: boolean;        // disables the button + shows "Saving…"
  dirty?: boolean;         // when false, button is disabled (nothing to save)
  saved?: boolean;         // shows a transient "Saved" confirmation
  error?: string | null;   // shows an inline rust error
  saveLabel?: string;      // default "Save"
}
```

Footer markup (consistent everywhere): a top hairline (`border-t border-line pt-4`), then a right-aligned row — left side holds the "Saved"/error message (teal/rust, font-mono `text-[13px]`), right side the button: `<Button variant="outline" size="sm" disabled={saving || dirty === false} onClick={onSave}>{saving ? 'Saving…' : saveLabel}</Button>`. One button style (`outline`/`sm`), one label, one placement, in every section.

Card padding/spacing are the single source: `p-4 md:p-6 lg:p-7`, inner `space-y-5`, inter-card `space-y-6` (unchanged from today's SettingsSection — the bespoke cards adopt it).

## 2. Per-section save migration

The current Sending-tab `<form>` with one `handleSubmit` + global "Save settings" splits into independent sections, each owning its slice of `form` state, a `dirty` flag (current value ≠ loaded value), and a save handler that PATCHes only its fields via the existing `updateSettings` client. Sections: **Auto-send**, **Email frequency**, **Timing** (deadline + quiet hours), **Reply-to address**, **Sender address**, **Voice & tone notes**. The `<form>` wrapper and the global submit block are removed.

`updateSettings` already accepts a partial patch (it's used that way elsewhere), so each section sends only its keys. Load-time `settings` fetch is unchanged; each section derives its initial value + dirty from it.

`AssistantNameSection` (AI name) and `AvatarSection` already self-save — they just adopt the `SettingsSection` footer for visual consistency (AI name's "Save name" → the standard "Save"; avatar keeps its upload affordance but moves under the canonical header).

## 3. Domain embed — chromeless

`ScreenDomain` gains the behavior already started by `showSenderFields`: in Settings (`showSenderFields={false}`) it ALSO suppresses its own `Eyebrow`, hero heading, and description, and relabels the submit to **"Register domain"** (no "Save & continue →", no `WizardBackLink`). Cleanest implementation: a single `embedded?: boolean` prop (default false = wizard) that subsumes `showBackLink={false}` + `showSenderFields={false}` + chrome suppression + button relabel, so Settings passes one flag. The wizard path (no prop) is byte-unchanged. `SendingDomainSection` keeps its `SettingsSection` header ("Sending domain" / "No domain configured" / register description) — now the only header in that card.

The DNS-records display state (when a domain exists) also moves under `SettingsSection` (it currently has a bespoke header + a disabled "Re-check DNS" primary button → becomes the standard header + an outline action).

## 4. Bespoke cards to migrate

Wrap each in `SettingsSection` (header + padding + save footer where it saves), removing hand-rolled headers/hero text/oversized headings and non-standard buttons:
- Sending: `SendingDomainSection` (both no-domain + DNS-display states), `AssistantNameSection`, `AvatarSection`.
- Content: `EmailFooterSection`, `KnowledgeBaseSection`, `MemorySection`, `VoiceFineTuneSection` (BrandProfile + Templates already wrapped — verify their inner headers don't double up).
- Integrations: `DevelopersSection`, `McpKeysSection`, `McpActivityTimeline`.
- Events: `TriggerRulesSection` + `KeyActionsSection` (already wrapped — verify inner save buttons adopt the standard style; the key-add "Save"/"Save new key action" buttons unify).

Where a section embeds a sub-component with its own internal header (e.g. DevelopersSection's panels), the inner header is demoted so only the `SettingsSection` header shows — no nested duplicate titles.

## Out of scope

- Any backend/API/DTO change; new settings fields; behavior beyond batch→per-section save.
- Redesigning individual controls (radios, checkboxes, file upload) — only their containers/headers/save buttons normalize.
- The tab bar itself (already consistent).

## Failure paths / behavior

- Per-section save error → inline rust message in that section's footer; other sections unaffected (today a single field error blocks the whole batch save).
- `dirty` tracking: a section's Save is disabled until its value changes; after a successful save, `dirty` resets and a transient "Saved" shows.
- Unsaved changes across sections: per-section is actually safer — each save is atomic to its concern. No cross-section "you have unsaved changes" guard in this pass (noted as a possible follow-up).

## Testing

- `SettingsSection`: renders header always; renders footer only with `onSave`; button disabled when `!dirty` or `saving`; shows saved/error states; one consistent button style.
- Per-section saves (Sending tab): each section PATCHes only its keys; dirty gating; error isolation (one section's failure doesn't block others).
- Domain embed `embedded` mode: no eyebrow/hero/description/back-link, "Register domain" label, registers domain-only (existing screen-domain tests extended).
- Existing settings tests updated to the per-section model (the global "Save settings" assertions move to per-section).
- Per tab: smoke-render each tab, assert one header per section (no duplicate titles), uniform save buttons.
- Full web suite + typecheck + build green.
