/**
 * vibe-translations.ts — pure function that maps a BrandProfile row to a
 * flat DesignTokens object consumed by the Mustache template renderer.
 *
 * No side effects. No database calls. Lives in the templates module, not
 * packages/shared (design token shape is templates-internal).
 */

import type { BrandProfile, BrandVibe } from '@prisma/client';
import type { Vibe } from './components/types.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DesignTokens = {
  /** Hex colour — primary brand accent */
  primary: string;
  /** Hex colour — secondary accent */
  secondary: string;
  /** Hex colour — tertiary highlight */
  accent: string;
  /** Hex colour — neutral / muted */
  neutral: string;
  /**
   * Hex colour — `secondary` mixed 60% toward `bg`. Used for editorial
   * decorations (kicker text, hairlines) where the saturated brand colour
   * would dominate. Saturated `secondary` stays for emphasis (CTA, masthead
   * rule); `secondary_soft` carries structural detail.
   *
   * Optional because tests construct `DesignTokens` literals; the production
   * `tokensFromBrandProfile()` always populates this. The compiler falls
   * back to `secondary` when undefined.
   */
  secondary_soft?: string;
  /**
   * Hex colour — `text` mixed 80% toward `bg`. A 20%-opacity-equivalent
   * hairline divider, computed as a real hex for email-client compatibility
   * (CSS rgba on borders is unreliable across Outlook + dark-mode Gmail).
   *
   * Optional for the same reason as `secondary_soft`.
   */
  text_hairline?: string;
  /** Hex colour — email background */
  bg: string;
  /** Hex colour — foreground text */
  text: string;
  /** CSS font-family stack for headings */
  font_heading: string;
  /** CSS font-family stack for body copy */
  font_body: string;
  /** CSS font-family stack for monospace / CTA buttons in plain skeleton */
  font_mono: string;
  /** Brand vibe (mirrors BrandVibe enum) */
  vibe: 'minimal' | 'branded_card' | 'editorial' | 'plain';
  /** Hero image style hint for LLM slot-filler guidance */
  hero_hint: 'photo' | 'illustration' | 'abstract' | 'none';
  /** Logo URL — empty string when no logo is known */
  logo_url: string;
};

// ---------------------------------------------------------------------------
// Color utilities — produce derived tints/shades as real hex strings so the
// MJML pipeline doesn't depend on email-client CSS support for rgba/color-mix.
// ---------------------------------------------------------------------------

/**
 * Linear blend of two hex colours in sRGB space. Returns "#RRGGBB".
 *
 * `mix` is the proportion of `b` (0 = pure a, 1 = pure b). The blend is
 * computed in 8-bit channel space — gamma-correct enough for the 60–80%
 * mixes we use, and avoids any dependency on Web APIs that aren't safe to
 * import server-side.
 *
 * Returns `a` when either input is malformed (e.g. "&quot" stub) so the
 * caller never has to defend against bad data; the safeFontFamily-style
 * sanitization elsewhere will already have replaced obvious garbage with
 * a sensible default by the time this runs.
 */
function mixHex(a: string, b: string, mix: number): string {
  const re = /^#([0-9a-f]{6})$/i;
  const ma = re.exec(a);
  const mb = re.exec(b);
  if (!ma || !mb) return a;
  const ia = parseInt(ma[1], 16);
  const ib = parseInt(mb[1], 16);
  const ra = (ia >> 16) & 0xff;
  const ga = (ia >> 8) & 0xff;
  const ba = ia & 0xff;
  const rb = (ib >> 16) & 0xff;
  const gb = (ib >> 8) & 0xff;
  const bb = ib & 0xff;
  const m = Math.max(0, Math.min(1, mix));
  const blend = (x: number, y: number) => Math.round(x * (1 - m) + y * m);
  const r = blend(ra, rb);
  const g = blend(ga, gb);
  const b2 = blend(ba, bb);
  return `#${[r, g, b2]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// Fallback constants
// ---------------------------------------------------------------------------

const DEFAULT_PRIMARY = '#222222';
const DEFAULT_SECONDARY = '#888888';
const DEFAULT_ACCENT = '#AAAAAA';
const DEFAULT_NEUTRAL = '#EEEEEE';
const DEFAULT_TEXT = '#1F2937'; // Tailwind slate-800
const DEFAULT_FONT_HEADING = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
const DEFAULT_FONT_BODY = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
const DEFAULT_FONT_MONO = 'ui-monospace, Menlo, monospace';

// ---------------------------------------------------------------------------
// Palette parsing
// ---------------------------------------------------------------------------

type RawPalette = {
  primary?: unknown;
  secondary?: unknown;
  accent?: unknown;
  neutral?: unknown;
};

function parsePalette(raw: unknown): {
  primary: string;
  secondary: string;
  accent: string;
  neutral: string;
} {
  const p = (raw as RawPalette | null) ?? {};
  return {
    primary: typeof p.primary === 'string' && p.primary ? p.primary : DEFAULT_PRIMARY,
    secondary: typeof p.secondary === 'string' && p.secondary ? p.secondary : DEFAULT_SECONDARY,
    accent: typeof p.accent === 'string' && p.accent ? p.accent : DEFAULT_ACCENT,
    neutral: typeof p.neutral === 'string' && p.neutral ? p.neutral : DEFAULT_NEUTRAL,
  };
}

// ---------------------------------------------------------------------------
// Typography parsing
// ---------------------------------------------------------------------------

type RawTypography = {
  display?: unknown;
  body?: unknown;
  mono?: unknown;
};

/**
 * A font-family value is "safe" when it doesn't render as a broken CSS token.
 * The DOM extractor occasionally captures HTML entities (`&quot;`, `&amp;`)
 * from CSS strings without decoding them; left in place, the entity-only
 * value bombs the entire `style` attribute in Gmail's CSS sanitizer and the
 * surrounding font-size/color get dropped — making the body invisible.
 */
function safeFontFamily(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value) return fallback;
  // Reject pure-entity fragments and stripped-entity remnants like "&quot".
  if (/^&[a-z]+;?$/i.test(value.trim())) return fallback;
  // If a string contains entities, attempt a minimal decode; bail to fallback
  // if anything remains entity-shaped after decoding.
  if (value.includes('&')) {
    const decoded = value
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
    if (/&[a-z]+;?/i.test(decoded)) return fallback;
    // After decoding, strip surrounding quotes so the value composes cleanly
    // into a font-family stack.
    return decoded.replace(/^["']|["']$/g, '').trim() || fallback;
  }
  return value;
}

function parseTypography(raw: unknown): {
  font_heading: string;
  font_body: string;
  font_mono: string;
} {
  const t = (raw as RawTypography | null) ?? {};
  return {
    font_heading: safeFontFamily(t.display, DEFAULT_FONT_HEADING),
    font_body: safeFontFamily(t.body, DEFAULT_FONT_BODY),
    font_mono: safeFontFamily(t.mono, DEFAULT_FONT_MONO),
  };
}

// ---------------------------------------------------------------------------
// Image hints parsing
// ---------------------------------------------------------------------------

type RawImageHints = {
  hero?: unknown;
};

function parseHeroHint(raw: unknown): 'photo' | 'illustration' | 'abstract' | 'none' {
  const hints = (raw as RawImageHints | null) ?? {};
  const hero = hints.hero;
  if (hero === 'photo' || hero === 'illustration' || hero === 'abstract') {
    return hero;
  }
  return 'none';
}

// ---------------------------------------------------------------------------
// Background colour by vibe
// ---------------------------------------------------------------------------

function bgForVibe(vibe: string): string {
  if (vibe === 'plain') return '#FAFAFA';
  return '#FFFFFF';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function tokensFromBrandProfile(brandProfile: BrandProfile): DesignTokens {
  const palette = parsePalette(brandProfile.palette);
  const typography = parseTypography(brandProfile.typography);
  const heroHint = parseHeroHint(brandProfile.imageHints);

  const vibe: BrandVibe = brandProfile.vibe;
  const bg = bgForVibe(vibe);

  return {
    ...palette,
    ...typography,
    bg,
    text: DEFAULT_TEXT,
    // Editorial decorations need a muted version of the saturated accent
    // (kicker text, hairlines) so the saturated colour can be reserved for
    // emphasis (CTA, masthead rule). Mixing 60% toward bg pulls the chroma
    // out without changing hue, giving "ink-on-cream" rather than "neon".
    secondary_soft: mixHex(palette.secondary, bg, 0.6),
    // Hairline rule colour — text mixed 80% toward bg. Roughly equivalent
    // to text at 20% opacity, but expressed as a real hex so Outlook and
    // Gmail dark-mode render it consistently.
    text_hairline: mixHex(DEFAULT_TEXT, bg, 0.8),
    vibe,
    hero_hint: heroHint,
    logo_url: '', // Logo URL not captured in feature 06; populated in a later feature.
  };
}

/** Map BrandProfile.vibe (Prisma enum) to the component-model Vibe string. */
export function vibeFromBrandProfile(input: string): Vibe {
  if (input === 'branded_card') return 'branded-card';
  if (input === 'editorial' || input === 'minimal' || input === 'plain') return input;
  return 'minimal';
}
