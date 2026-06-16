/**
 * Convert a legacy slot-based TemplateVersion snapshot into a Composition
 * matching the equivalent vibe defaults. Used by:
 *   - the backfill script (one-shot DB rewrite),
 *   - dev seeders/fixtures that haven't been updated to author Composition
 *     literals yet,
 *   - test helpers.
 *
 * NOT used at runtime by the renderer — once backfill has written
 * snapshot.composition for every row, the renderer requires it; legacy
 * conversion is a transition tool, not a fallback.
 *
 * Mapping (loose, defaults-friendly):
 *   slots.preheader              → PreheaderComponent
 *   slots.kicker                 → EyebrowComponent (variant: 'label')
 *   slots.subject                → TitleComponent (editorial only — masthead)
 *   slots.preheader (italic dek) → StandfirstComponent (editorial only;
 *                                  legacy stored both preheader inbox-text
 *                                  AND a body standfirst in same field —
 *                                  we keep just one and let the founder
 *                                  edit the other afterwards)
 *   slots.greeting               → GreetingComponent
 *   slots.body_paragraphs        → BodyComponent / BodyWithDropCapComponent
 *                                  (drop-cap chosen for editorial)
 *   slots.cta_label, cta_url     → CtaComponent
 *   slots.signature              → SignatureComponent
 *
 * Anything we can't map cleanly (e.g. body_paragraphs_pull_quote, logo URL
 * on branded-card) gets ignored on first pass; founders edit those in the
 * new editor.
 */

import { randomUUID } from 'node:crypto';
import { resolveCtaUrl } from './resolve-cta-url.js';
import type { Component, Composition, Vibe } from './types.js';

/**
 * Recognises the four legacy skeleton names + the vibe values used by
 * BrandVibe. Returns the matching component-model Vibe.
 */
export function vibeFromLegacy(input: string | undefined | null): Vibe {
  if (!input) return 'minimal';
  const n = input.toLowerCase();
  if (n.includes('editorial')) return 'editorial';
  if (n.includes('branded')) return 'branded-card';
  if (n.includes('plain')) return 'plain';
  return 'minimal';
}

/**
 * Walk a legacy slots object and produce a default Composition for the
 * given vibe. The result is always validator-clean — any missing required
 * slot gets a sensible placeholder so the founder sees something rather
 * than a render error.
 */
export function legacyToComposition(slots: Record<string, unknown>, vibe: Vibe): Composition {
  const components: Component[] = [];
  const id = (): string => randomUUID();

  const preheaderText =
    typeof slots.preheader === 'string' && slots.preheader.trim().length > 0
      ? slots.preheader
      : 'A note from us';
  components.push({ id: id(), type: 'preheader', text: preheaderText });

  // Eyebrow — only if a kicker slot exists. Editorial uses label-style
  // kickers; branded-card historically used logo or brand_name. Without
  // the URL/name in legacy slots we can only emit a label-style eyebrow,
  // and we skip entirely on vibes that don't allow it.
  if (vibe === 'editorial' || vibe === 'branded-card') {
    const kicker =
      typeof slots.kicker === 'string' && slots.kicker.trim().length > 0 ? slots.kicker : null;
    if (kicker) {
      components.push({ id: id(), type: 'eyebrow', variant: 'label', label: kicker });
    }
  }

  // Title — editorial repurposes subject as masthead title; other vibes only
  // get a Title if there's a non-empty `title` slot.
  if (vibe === 'editorial') {
    const subject = typeof slots.subject === 'string' ? slots.subject : '';
    if (subject.trim().length > 0) {
      components.push({ id: id(), type: 'title', text: subject });
    }
  } else if (vibe === 'minimal' || vibe === 'plain' || vibe === 'branded-card') {
    const title = typeof slots.title === 'string' ? slots.title : '';
    if (title.trim().length > 0) {
      components.push({ id: id(), type: 'title', text: title });
    }
  }

  // Standfirst — editorial only. Look for an explicit standfirst slot;
  // skip the legacy preheader-as-dek hack.
  if (vibe === 'editorial') {
    const standfirst = typeof slots.standfirst === 'string' ? slots.standfirst : '';
    if (standfirst.trim().length > 0) {
      components.push({ id: id(), type: 'standfirst', text: standfirst });
    }
  }

  // Greeting — required. Provide a sane default when missing.
  const greeting =
    typeof slots.greeting === 'string' && slots.greeting.trim().length > 0
      ? slots.greeting
      : 'Hi {{first_name}},';
  components.push({ id: id(), type: 'greeting', text: greeting });

  // Body — required. Editorial gets drop-cap; others get plain body.
  const bodyParagraphs = pickParagraphs(slots);
  if (vibe === 'editorial') {
    components.push({ id: id(), type: 'body_with_drop_cap', paragraphs: bodyParagraphs });
  } else {
    components.push({ id: id(), type: 'body', paragraphs: bodyParagraphs });
  }

  // CTA — required. Plain uses link variant; others use button.
  const ctaLabel =
    typeof slots.cta_label === 'string' && slots.cta_label.trim().length > 0
      ? slots.cta_label
      : 'Open';
  // Validate, don't just check non-empty: a legacy "#"/relative/empty cta_url
  // would otherwise survive as a dead same-page anchor (the VibeSEO failure
  // mode). No project context available here — leave the url empty so the
  // TemplateRendererService resolves it against the project's homepageUrl at
  // send time (fail-closed invariant). Empty string is strictly safer than
  // shipping 'https://example.com' as a live CTA.
  const ctaUrl = resolveCtaUrl(typeof slots.cta_url === 'string' ? slots.cta_url : null) ?? '';
  components.push({
    id: id(),
    type: 'cta',
    variant: vibe === 'plain' ? 'link' : 'button',
    label: ctaLabel,
    url: ctaUrl,
  });

  // Signature — required.
  const sigName =
    typeof slots.signature === 'string' && slots.signature.trim().length > 0
      ? slots.signature
      : 'The team';
  components.push({ id: id(), type: 'signature', name: sigName });

  // Footer — required, owns no slot data.
  components.push({ id: id(), type: 'footer' });

  return { vibe, components };
}

/**
 * Pull body paragraphs out of legacy slot shapes. The slot has been
 * spelled `body_paragraphs` (snake_case) for skeletons and `bodyParagraphs`
 * (camelCase) for some test fixtures. Both supported. Falls back to a
 * single placeholder paragraph if the slot is missing or empty.
 */
function pickParagraphs(slots: Record<string, unknown>): string[] {
  const candidates = [slots.body_paragraphs, slots.bodyParagraphs];
  for (const c of candidates) {
    if (Array.isArray(c)) {
      const cleaned = c.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
      if (cleaned.length > 0) return cleaned;
    }
  }
  if (typeof slots.body === 'string' && slots.body.trim().length > 0) {
    return [slots.body];
  }
  return ['Replace this paragraph with the message you want to send.'];
}
