/**
 * vibe-translator.ts — pure function that maps a natural-language vibe phrase
 * to a TemplatePatch (or a needs_clarification signal).
 *
 * Hand-tuned phrase → patch table. NO LLM calls. NO I/O. Deterministic output.
 *
 * Design decisions:
 * - HSL conversion and WCAG luminance are inlined — no new deps.
 * - Named-colour whitelist: only 11 common names + #RRGGBB / #RGB.
 * - Phrases that don't match any rule → needs_clarification.
 * - CTA/primary recolour MUST pass WCAG AA contrast (4.5:1) against bg.
 *   On failure → needs_clarification (never free-form CSS guess).
 * - Skeleton-swap to the current skeleton is still emitted; caller decides.
 */

import type { DesignTokens } from './vibe-translations.js';
import type { SkeletonName } from './skeletons/skeleton-registry.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type SlotMutationReprompt = { reprompt: { maxWordsRatio: number } };
export type SlotMutationOverride = { override: Record<string, unknown> };
export type SlotMutation = SlotMutationReprompt | SlotMutationOverride;

export type TemplatePatch =
  | { kind: 'brand_patch'; tokens: Partial<DesignTokens>; rationale: string }
  | { kind: 'slot_patch'; slotMutations: SlotMutation; rationale: string }
  | { kind: 'skeleton_swap'; targetSkeleton: SkeletonName; rationale: string };

export type TranslationResult =
  | { ok: true; patch: TemplatePatch }
  | { ok: false; reason: 'needs_clarification'; phrase: string };

// ---------------------------------------------------------------------------
// Phrase normalisation
// ---------------------------------------------------------------------------

function normalisePhrase(input: string): string {
  return input.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// HSL ↔ Hex conversions (inline, no deps)
// All hex values are uppercase #RRGGBB.
// ---------------------------------------------------------------------------

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace(/^#/, '');
  const full =
    clean.length === 3 ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2] : clean;
  const n = parseInt(full, 16);
  return {
    r: (n >> 16) & 0xff,
    g: (n >> 8) & 0xff,
    b: n & 0xff,
  };
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));

    if (max === rn) {
      h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
      h = (bn - rn) / delta + 2;
    } else {
      h = (rn - gn) / delta + 4;
    }

    h = h * 60;
    if (h < 0) h += 360;
  }

  return { h, s: s * 100, l: l * 100 };
}

function hslToHex(hsl: { h: number; s: number; l: number }): string {
  // Normalise h to [0, 360)
  let h = hsl.h % 360;
  if (h < 0) h += 360;

  const s = hsl.s / 100;
  const l = hsl.l / 100;

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (h < 60) {
    r1 = c;
    g1 = x;
    b1 = 0;
  } else if (h < 120) {
    r1 = x;
    g1 = c;
    b1 = 0;
  } else if (h < 180) {
    r1 = 0;
    g1 = c;
    b1 = x;
  } else if (h < 240) {
    r1 = 0;
    g1 = x;
    b1 = c;
  } else if (h < 300) {
    r1 = x;
    g1 = 0;
    b1 = c;
  } else {
    r1 = c;
    g1 = 0;
    b1 = x;
  }

  const toHex = (v: number): string =>
    Math.round(Math.min(255, Math.max(0, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

// ---------------------------------------------------------------------------
// WCAG 2.1 luminance + contrast ratio (inline)
// ---------------------------------------------------------------------------

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linearise = (v: number): number => {
    const srgb = v / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearise(r) + 0.7152 * linearise(g) + 0.0722 * linearise(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Named-colour whitelist → uppercase hex
// ---------------------------------------------------------------------------

const NAMED_COLORS: Record<string, string> = {
  red: '#FF0000',
  orange: '#CC4400', // dark burnt orange — passes WCAG AA 4.5:1 on white (#CC4400 ≈ 4.87:1)
  yellow: '#FFFF00',
  green: '#008000',
  blue: '#0000FF',
  purple: '#800080',
  pink: '#FF69B4',
  black: '#000000',
  white: '#FFFFFF',
  grey: '#808080',
  gray: '#808080',
};

/**
 * Resolves a colour token string to an uppercase #RRGGBB hex string.
 * Returns null for anything not in the whitelist or not a valid #RGB / #RRGGBB.
 */
function resolveColor(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();

  // Named whitelist
  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, trimmed)) {
    return NAMED_COLORS[trimmed];
  }

  // #RRGGBB
  if (/^#[0-9a-f]{6}$/i.test(raw)) {
    return `#${raw.slice(1).toUpperCase()}`;
  }

  // #RGB → expand to #RRGGBB
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    return `#${(r + r + g + g + b + b).toUpperCase()}`;
  }

  return null;
}

// ---------------------------------------------------------------------------
// HSL hue / saturation shift with clamping
// ---------------------------------------------------------------------------

function shiftHsl(hex: string, deltaH: number, deltaSPp: number): string {
  const hsl = hexToHsl(hex);
  let h = (hsl.h + deltaH) % 360;
  if (h < 0) h += 360;
  const s = Math.min(100, Math.max(0, hsl.s + deltaSPp));
  return hslToHex({ h, s, l: hsl.l });
}

// ---------------------------------------------------------------------------
// Calibration table
// ---------------------------------------------------------------------------

type PatternEntry = {
  pattern: RegExp;
  build: (
    phrase: string,
    matched: RegExpMatchArray,
    currentTokens: DesignTokens,
    currentSkeleton: SkeletonName,
  ) => TemplatePatch | null;
};

const CALIBRATION_TABLE: PatternEntry[] = [
  // warm(er) → shift primary hue +45°, sat +5pp
  {
    pattern: /\bwarm(er)?\b/i,
    build: (phrase, matched, tokens) => ({
      kind: 'brand_patch',
      tokens: { primary: shiftHsl(tokens.primary, +45, +5) },
      rationale: matched[0].toLowerCase(),
    }),
  },

  // cool(er) / cold → shift primary hue -45°, sat -5pp
  {
    pattern: /\bcool(er)?\b|\bcold\b/i,
    build: (phrase, matched, tokens) => ({
      kind: 'brand_patch',
      tokens: { primary: shiftHsl(tokens.primary, -45, -5) },
      rationale: matched[0].toLowerCase(),
    }),
  },

  // more minimal / cleaner → skeleton swap: minimal
  {
    pattern: /more minimal|cleaner/i,
    build: (phrase, matched) => ({
      kind: 'skeleton_swap',
      targetSkeleton: 'minimal',
      rationale: matched[0].toLowerCase(),
    }),
  },

  // more editorial / editorial → skeleton swap: editorial
  {
    pattern: /more editorial|editorial/i,
    build: (phrase, matched) => ({
      kind: 'skeleton_swap',
      targetSkeleton: 'editorial',
      rationale: matched[0].toLowerCase(),
    }),
  },

  // branded card / card-y → skeleton swap: branded-card
  {
    pattern: /branded.{0,3}card|card-y/i,
    build: (phrase, matched) => ({
      kind: 'skeleton_swap',
      targetSkeleton: 'branded-card',
      rationale: matched[0].toLowerCase(),
    }),
  },

  // shorter copy / shorter → slot_patch reprompt 0.7
  {
    pattern: /shorter copy|shorter\b/i,
    build: (phrase, matched) => ({
      kind: 'slot_patch',
      slotMutations: { reprompt: { maxWordsRatio: 0.7 } },
      rationale: matched[0].toLowerCase(),
    }),
  },

  // longer copy / longer → slot_patch reprompt 1.4
  {
    pattern: /longer copy|longer\b/i,
    build: (phrase, matched) => ({
      kind: 'slot_patch',
      slotMutations: { reprompt: { maxWordsRatio: 1.4 } },
      rationale: matched[0].toLowerCase(),
    }),
  },

  // CTA should be X / CTA = X → brand_patch: recolor accent
  {
    pattern: /cta.{1,30}(?:should be|=)\s*([\w#]+)/i,
    build: (phrase, matched, tokens) => {
      const colorRaw = matched[1];
      const resolved = resolveColor(colorRaw);
      if (resolved === null) return null;
      const ratio = contrastRatio(resolved, tokens.bg);
      if (ratio < 4.5) return null;
      return {
        kind: 'brand_patch',
        tokens: { accent: resolved },
        rationale: matched[0].toLowerCase(),
      };
    },
  },

  // primary should be X / primary = X → brand_patch: recolor primary
  {
    pattern: /primary.{1,15}(?:should be|=)\s*([\w#]+)/i,
    build: (phrase, matched, tokens) => {
      const colorRaw = matched[1];
      const resolved = resolveColor(colorRaw);
      if (resolved === null) return null;
      const ratio = contrastRatio(resolved, tokens.bg);
      if (ratio < 4.5) return null;
      return {
        kind: 'brand_patch',
        tokens: { primary: resolved },
        rationale: matched[0].toLowerCase(),
      };
    },
  },
];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function translateVibe(
  phrase: string,
  currentTokens: DesignTokens,
  currentSkeleton: SkeletonName,
): TranslationResult {
  const normalised = normalisePhrase(phrase);

  if (normalised.length === 0) {
    return { ok: false, reason: 'needs_clarification', phrase };
  }

  for (const entry of CALIBRATION_TABLE) {
    const matched = normalised.match(entry.pattern);
    if (matched !== null) {
      const patch = entry.build(normalised, matched, currentTokens, currentSkeleton);
      if (patch !== null) {
        return { ok: true, patch };
      }
      // patch === null means a colour resolution or contrast failure
      return { ok: false, reason: 'needs_clarification', phrase };
    }
  }

  return { ok: false, reason: 'needs_clarification', phrase };
}

// ---------------------------------------------------------------------------
// Internal helper exports (for unit-testing; not part of the public module API)
// ---------------------------------------------------------------------------

export { hexToHsl, hslToHex, relativeLuminance, contrastRatio };
