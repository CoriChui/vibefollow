# Email footer + signature

**Date:** 2026-05-27
**Owner:** kaonstudio
**Status:** spec — ready for build
**Trigger:** VibeSEO welcome email shipped with the bare default footer (just an avatar, brand name, and one-word "Unsubscribe"). Igor flagged it after the broken-CTA fix: "Looks all good, except for the signature." A founder-quality footer needs to land before more customers start sending real volume.

## Why

The current footer is a stop-gap rendered by the legacy email renderer:

```ts
// services/api/src/modules/email-sending/email-renderer.service.ts:184
const htmlFooter = usingCompiled
  ? ''
  : `<p style="color:#888;font-size:12px;margin-top:24px">Don't want these? <a href="${unsubscribeUrl}">Unsubscribe</a></p>`;
```

That's one line of grey text. The v2 template pipeline (`EMAIL_RENDERER_USE_TEMPLATES=true`) has a `Footer` component but it currently only carries an unsubscribe link plus the brand name — still nowhere near production quality.

Three things are wrong today:

1. **Aesthetic** — no logo, no tagline, no social block, no separating rule. Founders sending real customer email look unprofessional next to lifecycle messages from Calendly, Stripe, Notion, etc.
2. **Compliance** — CAN-SPAM § 7704(a)(5) requires the sender's **physical postal address** in every commercial email. We don't currently surface or persist one. Some sends are running without it. This is the legally load-bearing fix.
3. **Brand consistency** — every draft, regardless of trigger rule or template, should end with the same designed footer. Today it varies by render path (legacy 1-liner vs v2 component).

## Target render

Modeled on Calendly's lifecycle-email footer (screenshot from Igor 2026-05-27). Five stacked blocks, top to bottom:

```
                        ─── horizontal rule ───

                              [BRAND LOGO]
                       More than a scheduling link.

                       [fb] [ig] [yt] [x] [in]

                115 E. Main Street, Suite A1B, Buford, GA 30518

           This email was sent to {recipient_email}.
           Update your notification settings or unsubscribe.
```

Block-by-block render rules:

| Block | Source | Renders when |
|---|---|---|
| Horizontal rule | static | always |
| Brand logo | `Setting.brandLogoUrl` | URL is set + reachable |
| Tagline | `Setting.brandTagline` | string is set (≤ 80 chars) |
| Social icons | `Setting.brandSocials` JSONB | at least one platform URL is set |
| Mailing address | `Setting.mailingAddress` | always (compliance — see below) |
| Recipient + unsubscribe row | `trackedUser.email` + RFC 8058 one-click URL | always |

Each missing-but-optional block (logo, tagline, socials) drops out silently — no placeholder, no empty row. The address + unsubscribe row are non-negotiable.

## Data model

New columns on `Setting` (the per-project row already loaded on every render). All nullable so existing rows don't need a backfill migration to keep sending.

```prisma
model Setting {
  // … existing fields

  /// Brand logo URL — used in email footer. Should resolve to a publicly
  /// reachable PNG/SVG; we don't proxy or rehost. Founders enter this via
  /// settings UI; pre-filled from homepage scrape when available.
  brandLogoUrl    String? @map("brand_logo_url")

  /// Short brand tagline shown under the logo in the email footer.
  /// Max 80 chars enforced in the API DTO + a CHECK constraint in SQL.
  brandTagline    String? @map("brand_tagline")

  /// Social platform URLs. JSONB so we can grow the platform list without
  /// migrations. Shape:
  /// {
  ///   facebook?: string,
  ///   instagram?: string,
  ///   x?: string,        // formerly twitter
  ///   linkedin?: string,
  ///   youtube?: string,
  ///   tiktok?: string,
  /// }
  /// All values are validated as absolute http(s) URLs in the DTO.
  brandSocials    Json?   @map("brand_socials") @db.JsonB

  /// Founder's mailing address, rendered in every email footer for
  /// CAN-SPAM compliance. Free-text — we don't try to structure into
  /// street/city/state because international addresses vary too much.
  /// Max 200 chars enforced in the API DTO.
  mailingAddress  String? @map("mailing_address")
}
```

One migration: `20260528_setting_email_footer_fields/migration.sql`. Idempotent column adds (`ADD COLUMN IF NOT EXISTS`) so re-running against a half-migrated environment is safe.

## Per-field scrape strategy + founder review

The homepage scrape that already runs in onboarding step 1 (`BrandProfileExtractor` / `BrandCaptureService`) gets three new extractors. Results land in a pre-fill staging area, NOT directly in `Setting` — the founder reviews on a `/settings/email-footer` page and clicks "Use this" per field. Auto-apply nothing: bad data shipped is worse than empty fields.

| Field | Extraction method | Confidence | Fallback |
|---|---|---|---|
| `brandLogoUrl` | `<link rel="icon" sizes="192x192">` → `<meta property="og:image">` → header `<img>` with the largest area, in that priority order. Skip favicons under 64×64 (too small for email). | medium | founder pastes URL |
| `brandTagline` | `<meta property="og:description">` truncated to 80 chars → `<meta name="description">` first sentence | medium | founder types it |
| `brandSocials` | Footer-scoped `a[href]` matching the host patterns (`facebook.com`, `instagram.com`, `x.com`/`twitter.com`, `linkedin.com`, `youtube.com`, `tiktok.com`). Normalize `twitter.com` → `x` slot. | high | founder pastes each URL |
| `mailingAddress` | **Not from homepage.** Try `/contact`, `/privacy`, `/terms`, `/about` (in order, first hit wins) and regex against `[A-Z][a-z]+ [A-Z]{2} \d{5}` (US ZIP) or country-aware patterns. | low | founder types it (this is the compliance-critical field — never assume) |

The `mailingAddress` scrape is best-effort *suggestion only*. The settings UI shows the candidate with "We found this — does it look right?" and the founder must explicitly confirm. If the scrape returns nothing, the field is blank and required before the project can send any draft. This is the only field whose absence blocks autopilot.

## Render order

Both the legacy renderer and the v2 templates pipeline render this footer block. The implementation is one shared helper:

```ts
// services/api/src/modules/email-sending/render-brand-footer.ts
function renderBrandFooter(input: {
  brandLogoUrl: string | null;
  brandTagline: string | null;
  brandSocials: BrandSocials | null;
  mailingAddress: string | null; // required at send-gate, but renderer is null-safe
  recipientEmail: string;
  unsubscribeUrl: string;
  brandName: string;             // fallback when logo is missing
}): { html: string; text: string };
```

- HTML uses MJML-equivalent inline styles (table-based for Outlook compat — same constraints as the rest of the template pipeline).
- Text version mirrors the visible content with bullet separators (`Logo · Tagline\n\nFB · IG · X · LinkedIn\n\nAddress\n\nSent to email — unsubscribe at: url`).
- Social icons: 20×20 PNG sprites hosted at `assets.vibefollow.com/footer-icons/{platform}.png`. SVG would be cleaner but Outlook 2007-2019 doesn't render SVG.
- Logo render uses `max-width: 160px; max-height: 40px; height: auto;` so big logos don't blow up the footer.

## Compliance

Two non-negotiable rules in `services/api/src/modules/email-sending/send-orchestrator.service.ts`:

1. **`mailingAddress` required to send.** If `Setting.mailingAddress` is null/blank, the draft is deferred (`deadline_at += 24h`, status stays pending) and logged with reason `missing_mailing_address`. The dashboard surfaces a banner: "Add your mailing address before drafts can send (CAN-SPAM § 7704)." Mirrors the existing DKIM-not-verified gate.
2. **Unsubscribe row is always rendered.** Cannot be hidden by founder config. The recipient email + unsubscribe link is hardcoded into `renderBrandFooter` and not gated by any field check.

## Legacy renderer vs templates pipeline

The new footer ships in both paths because we can't gate it behind the v2 cutover — VibeSEO and other production projects are still on the legacy path and need the fix today.

| Path | When | Footer source |
|---|---|---|
| Legacy (`EMAIL_RENDERER_USE_TEMPLATES=false`, default) | Today, all customers | `EmailRendererService` calls `renderBrandFooter` after `rawHtml` instead of the current 1-liner |
| v2 templates (`EMAIL_RENDERER_USE_TEMPLATES=true`) | Post-cutover | The `Footer` component in `component-data-generator.service.ts` calls the same `renderBrandFooter` helper |

Single source of truth for the rendering so we never ship two versions of the footer.

## Implementation order

1. **Schema + migration** (`Setting.brandLogoUrl`, `brandTagline`, `brandSocials`, `mailingAddress`). Idempotent migration.
2. **`renderBrandFooter` helper** + unit tests covering each block's render-when-set / drop-when-empty logic, social-icon ordering, address-row always-renders, html + text parity.
3. **Wire into legacy `EmailRendererService.render`** — keep the 1-liner as a fallback if `renderBrandFooter` throws (defence in depth, footers should never block sends).
4. **Wire into v2 Footer component** — replaces the current placeholder.
5. **Send-orchestrator compliance gate** — defer drafts with `missing_mailing_address`.
6. **Settings UI** — `/projects/:id/settings/email-footer` page with fields + live preview of the rendered footer.
7. **Homepage scrape extractors** — logo / tagline / socials / mailing address candidates surfaced into the settings UI's "We found this" pre-fill.
8. **Onboarding step** — slot the email-footer step in after domain verification, before the first send. Pre-filled from step 7.

Order 1-5 is the production-safety MVP. Order 6-8 is the founder-facing polish that makes the field set easy to populate.

### Step 8 status (2026-05-28): deferred to a follow-up

Steps 1-7 shipped (commits `f4c0548` and the sweep commit that lands the rest). Step 8 (a dedicated wizard step) is deferred because the same UX is already reachable in two clicks via Settings → Email footer → "Suggest from website" (added in step 7). Slotting a new wizard step requires:

- a new `step-7-email-footer.tsx` route component,
- a `_wizard-shell.tsx` step-counter bump from 6 → 7 (with all the stepper UI math), and
- a server-side bump of `Project.onboardingCompletedStep` semantics from 0-6 to 0-7, plus a backfill so resuming founders don't get pushed back through the wizard.

The cost of that touchwork didn't pencil out against the existing settings flow handling the same field set. We'll revisit if onboarding-completion telemetry shows founders skipping the footer setup (the `mailingAddress` compliance gate makes this visible — drafts deferred with reason `missing_mailing_address`).

## Open questions

- **Logo hosting** — do we proxy founder logos through a CDN of ours (avoids hotlink protection, makes them image-only-safe) or trust the URL as-is? Trust for v1; revisit if we see broken-image rates climb.
- **Per-project signature override per founder?** Multi-project founders may want different footers per project (current `Setting` is per-project, so this works by default).
- **Personalized signature line** ("— Konstantin, founder" with the founder's name/photo above the address block)? Common pattern in early-stage SaaS lifecycle email but more brand-personality than compliance. Deferred to a follow-up.
- **Dark-mode handling** — the new footer needs a `prefers-color-scheme: dark` block matching the rest of the template suite. The horizontal rule + grey text need explicit dark-mode colours.

## Out of scope

- Multi-language footers (the address row stays in whatever language the founder typed it).
- Founder photo / personalized "sent from {name}" header — separate spec.
- Custom HTML footer override — deliberately omitted (Option B in the brainstorm). Re-considered only if the structured fields prove too restrictive.
