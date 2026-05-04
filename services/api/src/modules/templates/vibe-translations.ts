/**
 * vibe-translations.ts — pure function that maps a BrandProfile row to a
 * flat DesignTokens object consumed by the Mustache template renderer.
 *
 * No side effects. No database calls. Lives in the templates module, not
 * packages/shared (design token shape is templates-internal).
 */

import type { BrandProfile, BrandVibe } from '@prisma/client';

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

function parseTypography(raw: unknown): {
  font_heading: string;
  font_body: string;
  font_mono: string;
} {
  const t = (raw as RawTypography | null) ?? {};
  return {
    font_heading: typeof t.display === 'string' && t.display ? t.display : DEFAULT_FONT_HEADING,
    font_body: typeof t.body === 'string' && t.body ? t.body : DEFAULT_FONT_BODY,
    font_mono: typeof t.mono === 'string' && t.mono ? t.mono : DEFAULT_FONT_MONO,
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

  return {
    ...palette,
    ...typography,
    bg: bgForVibe(vibe),
    text: DEFAULT_TEXT,
    vibe,
    hero_hint: heroHint,
    logo_url: '', // Logo URL not captured in feature 06; populated in a later feature.
  };
}
