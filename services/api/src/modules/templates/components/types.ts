/**
 * Component model for v2 templates.
 *
 * Replaces the hand-authored MJML skeleton + slot-fill pipeline with a
 * structured `Composition` of `Component` instances. The composer
 * (mjml-composer.service.ts) renders a Composition to MJML by emitting
 * one fragment per component, in vibe-locked order.
 *
 * Why this shape:
 *   - Discriminated union by `type` lets the composer dispatch via
 *     exhaustive switch without runtime typeof checks.
 *   - Every component carries an `id` (UUID v4) so the chat agent can
 *     target a specific instance: "make component X smaller" instead of
 *     guessing which `role-heading` it should patch.
 *   - Slot data lives on the component itself (not a sibling slot map)
 *     so add/remove/reorder operations don't need a parallel mutation.
 *   - Body comes in three mutually-exclusive variants: plain `body`,
 *     `body_with_drop_cap` (editorial-only), `bullet_list`
 *     (branded-card-only). Only ONE body-variant is allowed per
 *     composition; the validator enforces. Drop-cap and bullets are
 *     structurally different MJML (wrapped span vs. <ul> list), so
 *     they don't collapse into a render-mode flag.
 *   - CTA carries an optional `secondaryLink` slot; the validator
 *     rejects it for vibes other than branded-card.
 *
 * Slot keys use camelCase here (TypeScript convention). The composer
 * translates to snake_case Mustache placeholders for skeleton rendering
 * compatibility with the legacy MJML compiler.
 */

export const VIBES = ['editorial', 'branded-card', 'minimal', 'plain'] as const;
export type Vibe = (typeof VIBES)[number];

export const COMPONENT_TYPES = [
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
] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

/** Body-variant components are mutually exclusive within one composition. */
export const BODY_VARIANT_TYPES = ['body', 'body_with_drop_cap', 'bullet_list'] as const;
export type BodyVariantType = (typeof BODY_VARIANT_TYPES)[number];

// ── Component shapes ──────────────────────────────────────────────────────────

interface ComponentBase<T extends ComponentType> {
  /** UUID v4. Stable across edits to the component's slot data. */
  id: string;
  type: T;
  /**
   * Per-component style overrides — bounded `StyleAllowlist` (font-size,
   * color, padding, border, etc.). Composed over the component's
   * baseline inline styles after mjml2html. The allowlist is the same
   * one the legacy DSL used; closed-set values keep email-client
   * compatibility predictable.
   *
   * Empty/undefined ⇒ baseline only.
   */
  styleOverrides?: ComponentStyleOverrides;
}

/**
 * Style fields a component may carry as overrides. Imported as a
 * structural type so this module doesn't have to depend on Zod at
 * compile time. See `style-edit-patch.ts` for the canonical schema +
 * `resolveStyles` mapper, both of which the composer reuses.
 */
export interface ComponentStyleOverrides {
  fontSize?: '12px' | '14px' | '16px' | '18px' | '22px' | '28px' | '32px' | '40px';
  fontStyle?: 'normal' | 'italic';
  fontWeight?: '400' | '500' | '600' | '700';
  color?: string;
  lineHeight?: '1.2' | '1.4' | '1.6' | '1.8' | '2.0';
  textAlign?: 'left' | 'center' | 'right';
  textTransform?: 'none' | 'uppercase';
  letterSpacing?: 'normal' | '0.05em' | '0.1em' | '0.18em';
  paddingTop?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  paddingRight?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  paddingBottom?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  paddingLeft?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  paddingX?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  paddingY?: '0' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  borderTop?: 'none' | 'hairline' | 'thin' | 'medium';
  borderRight?: 'none' | 'hairline' | 'thin' | 'medium';
  borderBottom?: 'none' | 'hairline' | 'thin' | 'medium';
  borderLeft?: 'none' | 'hairline' | 'thin' | 'medium';
  borderColor?: string;
  borderStyle?: 'none' | 'solid' | 'dashed';
  borderRadius?: 'none' | 'sm' | 'md' | 'lg';
  backgroundColor?: string;
}

export interface PreheaderComponent extends ComponentBase<'preheader'> {
  /** Inbox-preview text. 40–90 chars per deliverability best practice. */
  text: string;
}

export interface EyebrowComponent extends ComponentBase<'eyebrow'> {
  variant: 'label' | 'logo' | 'brand_name';
  /** Required when variant === 'label'. Uppercase mono treatment in editorial. */
  label?: string;
  /** Required when variant === 'logo'. Public https URL. */
  logoUrl?: string;
  /** Optional alt for the logo image. */
  logoAlt?: string;
  /** Required when variant === 'brand_name'. Plain text brand name. */
  brandName?: string;
}

export interface TitleComponent extends ComponentBase<'title'> {
  text: string;
}

export interface StandfirstComponent extends ComponentBase<'standfirst'> {
  /** Italic dek paragraph. Editorial-only. */
  text: string;
}

export interface HeroComponent extends ComponentBase<'hero'> {
  imageUrl: string;
  alt: string;
  /** Optional click-through; wraps the image in an anchor when present. */
  linkUrl?: string;
}

export interface GreetingComponent extends ComponentBase<'greeting'> {
  /** Whole salutation, including punctuation. e.g. "Hi {{first_name}}," */
  text: string;
}

export interface BodyComponent extends ComponentBase<'body'> {
  paragraphs: string[];
}

export interface BodyWithDropCapComponent extends ComponentBase<'body_with_drop_cap'> {
  /**
   * Same shape as Body. The first character of paragraphs[0] renders as
   * an oversized drop-cap; the rest of the lead and subsequent paragraphs
   * render normally. Editorial-only.
   */
  paragraphs: string[];
}

export interface BulletListComponent extends ComponentBase<'bullet_list'> {
  items: string[];
  /** Optional intro paragraph rendered above the list. */
  intro?: string;
}

export interface PullQuoteComponent extends ComponentBase<'pull_quote'> {
  quote: string;
  attribution?: string;
}

export interface CtaComponent extends ComponentBase<'cta'> {
  /** Plain CTA renders as a text link; all other vibes render a button. */
  variant: 'button' | 'link';
  label: string;
  url: string;
  /**
   * Optional secondary text-link rendered below/beside the primary CTA.
   * Validator REJECTS this on every vibe except branded-card — the
   * primary-only vibes lack the visual container that subordinates the
   * secondary path, so it would compete for attention.
   */
  secondaryLink?: { label: string; url: string };
}

export interface SignatureComponent extends ComponentBase<'signature'> {
  name: string;
  /** Optional title/role rendered under the name. */
  role?: string;
  /** Optional small avatar; public https URL. */
  photoUrl?: string;
}

export interface PsComponent extends ComponentBase<'ps'> {
  /** Postscript hook. Single sentence, italic in most vibes. */
  text: string;
}

/**
 * FooterComponent has no member fields — slots are auto-rendered from
 * project metadata at compose time. Declared as a type alias rather than
 * an empty interface (the empty-interface form trips
 * `@typescript-eslint/no-empty-object-type`).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FooterComponent extends ComponentBase<'footer'> {
  /**
   * Footer slots are auto-rendered from project metadata at compose time
   * (brand name, postal address, list-unsubscribe URL). The component
   * itself carries no founder-edited slot data — toggling it on/off is
   * the only allowed operation, and "off" is forbidden by the validator
   * because RFC 8058 requires it.
   */
  // Intentionally empty.
}

export type Component =
  | PreheaderComponent
  | EyebrowComponent
  | TitleComponent
  | StandfirstComponent
  | HeroComponent
  | GreetingComponent
  | BodyComponent
  | BodyWithDropCapComponent
  | BulletListComponent
  | PullQuoteComponent
  | CtaComponent
  | SignatureComponent
  | PsComponent
  | FooterComponent;

// ── Composition ───────────────────────────────────────────────────────────────

export interface Composition {
  vibe: Vibe;
  /**
   * In vibe-locked order. The validator enforces that the order matches
   * the vibe's canonical sequence (Eyebrow → Title → Standfirst → Hero →
   * Greeting → Body → PullQuote → Cta → Signature → Ps → Footer; skip
   * non-allowlist items). Founders cannot reorder — that's what keeps
   * a vibe coherent.
   */
  components: Component[];
}

// ── Type-narrowing helpers ────────────────────────────────────────────────────

export function isBodyVariant(component: Component): boolean {
  return (BODY_VARIANT_TYPES as readonly ComponentType[]).includes(component.type);
}
