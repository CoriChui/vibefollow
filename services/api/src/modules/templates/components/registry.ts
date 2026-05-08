/**
 * Vibe registry — declares which component types each vibe allows, in
 * what order, and which are required vs. optional. Single source of
 * truth consumed by the composer (rendering), the validator
 * (correctness), and the chat tool surface (telling the agent what's
 * legal to add).
 *
 * Ordering policy:
 *   The CANONICAL_ORDER list defines a global sequence; per-vibe ordering
 *   is just CANONICAL_ORDER filtered to that vibe's allowlist. Founders
 *   cannot reorder — drag-to-reorder is not in the product. This is
 *   enforced both by the UI (toggle on/off only) and by the validator
 *   (rejects compositions whose component sequence does not match the
 *   vibe's filtered canonical order).
 *
 * Body-variant policy:
 *   Each vibe permits one or more body variants. The composition itself
 *   may contain at most one body-variant component — `editorial` allows
 *   founders to choose `body` OR `body_with_drop_cap`, but not both.
 *   The validator enforces.
 */

import {
  BODY_VARIANT_TYPES,
  type BodyVariantType,
  type Component,
  type ComponentType,
  type Composition,
  type Vibe,
  isBodyVariant,
} from './types.js';

// ── Canonical order ──────────────────────────────────────────────────────────
// The single global sequence. Per-vibe order is this list filtered.

const CANONICAL_ORDER: readonly ComponentType[] = [
  'preheader',
  'eyebrow',
  'title',
  'standfirst',
  'hero',
  'greeting',
  'body',
  'body_with_drop_cap',
  'bullet_list',
  'pull_quote',
  'cta',
  'signature',
  'ps',
  'footer',
];

// ── Per-vibe allowlists ──────────────────────────────────────────────────────

interface VibeSpec {
  /** Required types — every composition for this vibe must contain exactly one of each. */
  required: readonly ComponentType[];
  /** Optional types — composition may contain 0 or 1 of each. */
  optional: readonly ComponentType[];
  /**
   * Body variants the vibe permits. Composition picks AT MOST ONE.
   * If `body` is present in this list, plain body is permitted; the
   * other entries are vibe-specific alternatives.
   */
  bodyVariants: readonly BodyVariantType[];
  /** Max total components in render (sanity cap; exceeded → validation error). */
  maxComponents: number;
}

export const VIBE_REGISTRY: Record<Vibe, VibeSpec> = {
  editorial: {
    required: ['preheader', 'greeting', 'cta', 'signature', 'footer'],
    optional: ['eyebrow', 'title', 'standfirst', 'pull_quote', 'ps'],
    bodyVariants: ['body', 'body_with_drop_cap'],
    maxComponents: 11,
  },
  'branded-card': {
    required: ['preheader', 'greeting', 'cta', 'signature', 'footer'],
    optional: ['eyebrow', 'title', 'hero'],
    bodyVariants: ['body', 'bullet_list'],
    maxComponents: 10,
  },
  minimal: {
    required: ['preheader', 'greeting', 'cta', 'signature', 'footer'],
    optional: ['title', 'ps'],
    bodyVariants: ['body'],
    maxComponents: 8,
  },
  plain: {
    required: ['preheader', 'greeting', 'cta', 'signature', 'footer'],
    optional: ['title', 'ps'],
    bodyVariants: ['body'],
    maxComponents: 7,
  },
};

/** All component types a vibe accepts (required + optional + bodyVariants). */
export function allowedTypesForVibe(vibe: Vibe): ReadonlySet<ComponentType> {
  const spec = VIBE_REGISTRY[vibe];
  return new Set<ComponentType>([...spec.required, ...spec.optional, ...spec.bodyVariants]);
}

/** Canonical order filtered to the vibe's allowlist. */
export function canonicalOrderForVibe(vibe: Vibe): readonly ComponentType[] {
  const allowed = allowedTypesForVibe(vibe);
  return CANONICAL_ORDER.filter((t) => allowed.has(t));
}

// ── Validation ───────────────────────────────────────────────────────────────

export type ValidationErrorCode =
  | 'preheader_not_first'
  | 'footer_not_last'
  | 'missing_required'
  | 'forbidden_component'
  | 'multiple_body_variants'
  | 'no_body_variant'
  | 'duplicate_component_type'
  | 'secondary_link_on_non_card'
  | 'cta_link_variant_outside_plain'
  | 'cta_button_variant_in_plain'
  | 'exceeded_max_components'
  | 'wrong_order'
  | 'empty_required_slot';

export interface ValidationError {
  code: ValidationErrorCode;
  message: string;
  componentId?: string;
  componentType?: ComponentType;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}

export function validateComposition(composition: Composition): ValidationResult {
  const { vibe, components } = composition;
  const spec = VIBE_REGISTRY[vibe];
  const errors: ValidationError[] = [];

  const allowed = allowedTypesForVibe(vibe);
  const presentTypes = components.map((c) => c.type);

  // 1. Forbidden components.
  for (const c of components) {
    if (!allowed.has(c.type)) {
      errors.push({
        code: 'forbidden_component',
        message: `Component type "${c.type}" is not allowed in vibe "${vibe}".`,
        componentId: c.id,
        componentType: c.type,
      });
    }
  }

  // 2. Body variants — exactly one (across the bodyVariants set).
  const bodyVariantInstances = components.filter(isBodyVariant);
  if (bodyVariantInstances.length > 1) {
    errors.push({
      code: 'multiple_body_variants',
      message: `Composition contains ${bodyVariantInstances.length} body variants; exactly one is allowed.`,
    });
  }
  if (bodyVariantInstances.length === 0) {
    errors.push({
      code: 'no_body_variant',
      message: 'Composition is missing a body component.',
    });
  }
  for (const bv of bodyVariantInstances) {
    if (!(spec.bodyVariants as readonly ComponentType[]).includes(bv.type)) {
      errors.push({
        code: 'forbidden_component',
        message: `Body variant "${bv.type}" is not allowed in vibe "${vibe}".`,
        componentId: bv.id,
        componentType: bv.type,
      });
    }
  }

  // 3. Required components — each present at least once.
  for (const req of spec.required) {
    if (!presentTypes.includes(req)) {
      errors.push({
        code: 'missing_required',
        message: `Vibe "${vibe}" requires a "${req}" component.`,
        componentType: req,
      });
    }
  }

  // 4. Duplicate-type detection. Each non-body type may appear at most once.
  // (Body variants are handled in rule 2; we exclude them here.)
  const counts = new Map<ComponentType, number>();
  for (const c of components) {
    if (isBodyVariant(c)) continue;
    counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  }
  for (const [type, count] of counts) {
    if (count > 1) {
      errors.push({
        code: 'duplicate_component_type',
        message: `Component type "${type}" appears ${count} times; max one per composition.`,
        componentType: type,
      });
    }
  }

  // 5. CTA variant rules.
  const cta = components.find((c) => c.type === 'cta');
  if (cta) {
    if (vibe === 'plain' && cta.variant !== 'link') {
      errors.push({
        code: 'cta_button_variant_in_plain',
        message: 'Plain vibe requires CTA variant "link" (text link, no button).',
        componentId: cta.id,
        componentType: 'cta',
      });
    }
    if (vibe !== 'plain' && cta.variant === 'link') {
      errors.push({
        code: 'cta_link_variant_outside_plain',
        message: `CTA variant "link" is only allowed in vibe "plain"; "${vibe}" requires "button".`,
        componentId: cta.id,
        componentType: 'cta',
      });
    }
    if (cta.secondaryLink && vibe !== 'branded-card') {
      errors.push({
        code: 'secondary_link_on_non_card',
        message: `secondaryLink is only allowed in vibe "branded-card"; "${vibe}" rejects it.`,
        componentId: cta.id,
        componentType: 'cta',
      });
    }
  }

  // 6. Preheader first, footer last (when present).
  if (presentTypes.length > 0 && presentTypes[0] !== 'preheader') {
    errors.push({
      code: 'preheader_not_first',
      message: 'Preheader must be the first component.',
    });
  }
  if (presentTypes.length > 0 && presentTypes[presentTypes.length - 1] !== 'footer') {
    errors.push({
      code: 'footer_not_last',
      message: 'Footer must be the last component.',
    });
  }

  // 7. Order matches the vibe's canonical sequence (filtered to the
  //    types actually present). Anchors the layout so the AI tool surface
  //    can rely on stable positions.
  const expectedOrder = canonicalOrderForVibe(vibe).filter((t) => presentTypes.includes(t));
  if (presentTypes.length === expectedOrder.length) {
    for (let i = 0; i < expectedOrder.length; i++) {
      if (presentTypes[i] !== expectedOrder[i]) {
        errors.push({
          code: 'wrong_order',
          message: `Component at index ${i} has type "${presentTypes[i]}" but expected "${expectedOrder[i]}".`,
        });
        break; // First mismatch is enough to communicate the problem.
      }
    }
  }

  // 8. Max-components cap.
  if (components.length > spec.maxComponents) {
    errors.push({
      code: 'exceeded_max_components',
      message: `Composition has ${components.length} components; vibe "${vibe}" allows max ${spec.maxComponents}.`,
    });
  }

  // 9. Required-slot non-emptiness for components that own user-edited text.
  for (const c of components) {
    const empty = isComponentTextSlotEmpty(c);
    if (empty) {
      errors.push({
        code: 'empty_required_slot',
        message: `Component "${c.type}" has an empty required text slot: ${empty}.`,
        componentId: c.id,
        componentType: c.type,
      });
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Returns the name of the empty required slot, or null if all required
 * slots are populated. Used by rule 9 in validateComposition.
 *
 * Slot-emptiness rules per component type are codified here rather than
 * via Zod so we can return slot-name-level feedback to the founder UI
 * and the AI agent ("greeting.text is empty"), not just a generic
 * "validation failed".
 */
function isComponentTextSlotEmpty(c: Component): string | null {
  switch (c.type) {
    case 'preheader':
      return c.text.trim() === '' ? 'text' : null;
    case 'eyebrow':
      if (c.variant === 'label') return (c.label ?? '').trim() === '' ? 'label' : null;
      if (c.variant === 'logo') return (c.logoUrl ?? '').trim() === '' ? 'logoUrl' : null;
      return (c.brandName ?? '').trim() === '' ? 'brandName' : null;
    case 'title':
    case 'standfirst':
    case 'greeting':
    case 'ps':
      return c.text.trim() === '' ? 'text' : null;
    case 'hero':
      return c.imageUrl.trim() === '' ? 'imageUrl' : null;
    case 'body':
    case 'body_with_drop_cap':
      return c.paragraphs.length === 0 || c.paragraphs.every((p) => p.trim() === '')
        ? 'paragraphs'
        : null;
    case 'bullet_list':
      return c.items.length === 0 || c.items.every((i) => i.trim() === '') ? 'items' : null;
    case 'pull_quote':
      return c.quote.trim() === '' ? 'quote' : null;
    case 'cta':
      if (c.label.trim() === '') return 'label';
      if (c.url.trim() === '') return 'url';
      return null;
    case 'signature':
      return c.name.trim() === '' ? 'name' : null;
    case 'footer':
      return null; // No founder-edited slots.
  }
}

// ── Re-exports for downstream importers ──────────────────────────────────────

export { BODY_VARIANT_TYPES };
