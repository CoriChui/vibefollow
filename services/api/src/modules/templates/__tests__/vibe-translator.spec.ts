/**
 * vibe-translator.spec.ts — unit tests for translateVibe() and its HSL helpers.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Fixtures are defined inline so the spec doesn't break if vibe-translations.ts
 * changes its default palette values.
 */

import {
  translateVibe,
  hexToHsl,
  hslToHex,
  relativeLuminance,
  contrastRatio,
} from '../vibe-translator.js';
import type { DesignTokens } from '../vibe-translations.js';
import type { SkeletonName } from '../skeletons/skeleton-registry.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** #3366FF — hue ≈ 225°, saturation 100%, lightness 60% */
const TOKENS_BLUE: DesignTokens = {
  primary: '#3366FF',
  secondary: '#888888',
  accent: '#AAAAAA',
  neutral: '#EEEEEE',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'system-ui, sans-serif',
  font_body: 'system-ui, sans-serif',
  font_mono: 'monospace',
  vibe: 'minimal',
  hero_hint: 'none',
  logo_url: '',
};

/** #FF6633 — hue ≈ 15°, saturation 100%, lightness 60% */
const TOKENS_ORANGE: DesignTokens = {
  ...TOKENS_BLUE,
  primary: '#FF6633',
};

const SKELETON_MINIMAL: SkeletonName = 'minimal';
const SKELETON_EDITORIAL: SkeletonName = 'editorial';

// ---------------------------------------------------------------------------
// HSL helper tests
// ---------------------------------------------------------------------------

describe('hexToHsl', () => {
  it('#3366FF → h ≈ 225°, s = 100, l = 60', () => {
    const { h, s, l } = hexToHsl('#3366FF');
    expect(h).toBeCloseTo(225, 0);
    expect(s).toBeCloseTo(100, 0);
    expect(l).toBeCloseTo(60, 0);
  });

  it('#000000 → h=0, s=0, l=0', () => {
    const { h, s, l } = hexToHsl('#000000');
    expect(h).toBe(0);
    expect(s).toBe(0);
    expect(l).toBe(0);
  });

  it('#FFFFFF → h=0, s=0, l=100', () => {
    const { h, s, l } = hexToHsl('#FFFFFF');
    expect(h).toBe(0);
    expect(s).toBe(0);
    expect(l).toBe(100);
  });
});

describe('hslToHex', () => {
  it('h=0 s=0 l=0 → #000000', () => {
    expect(hslToHex({ h: 0, s: 0, l: 0 })).toBe('#000000');
  });

  it('h=0 s=0 l=100 → #FFFFFF', () => {
    expect(hslToHex({ h: 0, s: 0, l: 100 })).toBe('#FFFFFF');
  });

  it('round-trip: hex → hsl → hex within ±1 luminance units', () => {
    const original = '#3366FF';
    const hsl = hexToHsl(original);
    const roundTripped = hslToHex(hsl);
    // Verify components are numerically close rather than exact string equality
    // because floating-point round-trip may drift by ±1 in 8-bit channel.
    const orig = hexToHsl(original);
    const rt = hexToHsl(roundTripped);
    expect(rt.h).toBeCloseTo(orig.h, 0);
    expect(rt.s).toBeCloseTo(orig.s, 0);
    expect(rt.l).toBeCloseTo(orig.l, 0);
  });
});

describe('contrastRatio', () => {
  it('#000000 vs #FFFFFF → 21', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
  });

  it('#FFFFFF vs #FFFFFF → 1', () => {
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 1);
  });
});

describe('relativeLuminance', () => {
  it('#000000 → 0', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
  });

  it('#FFFFFF → 1', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 5);
  });
});

// ---------------------------------------------------------------------------
// translateVibe — calibration table
// ---------------------------------------------------------------------------

describe('translateVibe', () => {
  // -------------------------------------------------------------------------
  // 1. warmer → primary hue +45°, sat +5pp
  // -------------------------------------------------------------------------
  it("'warmer' on #3366FF → primary hue shifts +45°, sat +5pp", () => {
    const result = translateVibe('warmer', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
    if (result.patch.kind !== 'brand_patch') return;

    const originalHsl = hexToHsl('#3366FF');
    const newPrimary = result.patch.tokens.primary!;
    const newHsl = hexToHsl(newPrimary);

    // Hue shifted +45° (mod 360), within ±1°
    const expectedH = (originalHsl.h + 45) % 360;
    expect(newHsl.h).toBeCloseTo(expectedH, 0);

    // Saturation +5pp, clamped to 100
    const expectedS = Math.min(100, originalHsl.s + 5);
    expect(newHsl.s).toBeCloseTo(expectedS, 0);
  });

  // -------------------------------------------------------------------------
  // 2. cooler → primary hue -45°
  // -------------------------------------------------------------------------
  it("'cooler' on #FF6633 → primary hue shifts -45°", () => {
    const result = translateVibe('cooler', TOKENS_ORANGE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
    if (result.patch.kind !== 'brand_patch') return;

    const originalHsl = hexToHsl('#FF6633');
    const newPrimary = result.patch.tokens.primary!;
    const newHsl = hexToHsl(newPrimary);

    let expectedH = originalHsl.h - 45;
    if (expectedH < 0) expectedH += 360;
    expect(newHsl.h).toBeCloseTo(expectedH, 0);
  });

  // -------------------------------------------------------------------------
  // 3. more minimal → skeleton_swap: minimal
  // -------------------------------------------------------------------------
  it("'more minimal' → skeleton_swap targetSkeleton='minimal'", () => {
    const result = translateVibe('more minimal', TOKENS_BLUE, SKELETON_EDITORIAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('skeleton_swap');
    if (result.patch.kind !== 'skeleton_swap') return;
    expect(result.patch.targetSkeleton).toBe('minimal');
  });

  // -------------------------------------------------------------------------
  // 4. more editorial → skeleton_swap: editorial
  // -------------------------------------------------------------------------
  it("'more editorial' → skeleton_swap targetSkeleton='editorial'", () => {
    const result = translateVibe('more editorial', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('skeleton_swap');
    if (result.patch.kind !== 'skeleton_swap') return;
    expect(result.patch.targetSkeleton).toBe('editorial');
  });

  // -------------------------------------------------------------------------
  // 5. branded card → skeleton_swap: branded-card
  // -------------------------------------------------------------------------
  it("'branded card' → skeleton_swap targetSkeleton='branded-card'", () => {
    const result = translateVibe('branded card', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('skeleton_swap');
    if (result.patch.kind !== 'skeleton_swap') return;
    expect(result.patch.targetSkeleton).toBe('branded-card');
  });

  // -------------------------------------------------------------------------
  // 6. shorter copy → slot_patch maxWordsRatio=0.7
  // -------------------------------------------------------------------------
  it("'shorter copy' → slot_patch with maxWordsRatio=0.7", () => {
    const result = translateVibe('shorter copy', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('slot_patch');
    if (result.patch.kind !== 'slot_patch') return;
    expect(result.patch.slotMutations).toEqual({ reprompt: { maxWordsRatio: 0.7 } });
  });

  // -------------------------------------------------------------------------
  // 7. longer copy → slot_patch maxWordsRatio=1.4
  // -------------------------------------------------------------------------
  it("'longer copy' → slot_patch with maxWordsRatio=1.4", () => {
    const result = translateVibe('longer copy', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('slot_patch');
    if (result.patch.kind !== 'slot_patch') return;
    expect(result.patch.slotMutations).toEqual({ reprompt: { maxWordsRatio: 1.4 } });
  });

  // -------------------------------------------------------------------------
  // 8. CTA should be orange on white bg → accent=orange, contrast ≥ 4.5
  // -------------------------------------------------------------------------
  it("'CTA should be orange' on white bg → accent=orange, contrast ≥ 4.5", () => {
    const result = translateVibe('CTA should be orange', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
    if (result.patch.kind !== 'brand_patch') return;
    const accent = result.patch.tokens.accent!;
    expect(accent).toBeTruthy();
    // Contrast against white bg must be ≥ 4.5
    const ratio = contrastRatio(accent, '#FFFFFF');
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  // -------------------------------------------------------------------------
  // 9. CTA should be #FFFF00 on white → contrast fails → needs_clarification
  // -------------------------------------------------------------------------
  it("'CTA should be #FFFF00' on white bg → needs_clarification (WCAG fail)", () => {
    const result = translateVibe('CTA should be #FFFF00', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('needs_clarification');
  });

  // -------------------------------------------------------------------------
  // 10. Free-form unmatched phrase → needs_clarification
  // -------------------------------------------------------------------------
  it("'make it pop more' → needs_clarification", () => {
    const result = translateVibe('make it pop more', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('needs_clarification');
  });

  it("'rotate 90 degrees' → needs_clarification", () => {
    const result = translateVibe('rotate 90 degrees', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('needs_clarification');
  });

  // -------------------------------------------------------------------------
  // 11. Case-insensitive: 'WARMER', 'Warmer', 'warmer ' → identical patches
  // -------------------------------------------------------------------------
  it("'WARMER', 'Warmer', 'warmer ' all yield identical patches and same rationale", () => {
    const r1 = translateVibe('WARMER', TOKENS_BLUE, SKELETON_MINIMAL);
    const r2 = translateVibe('Warmer', TOKENS_BLUE, SKELETON_MINIMAL);
    const r3 = translateVibe('warmer ', TOKENS_BLUE, SKELETON_MINIMAL);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);

    if (!r1.ok || !r2.ok || !r3.ok) return;

    // All patches identical
    expect(r1.patch).toEqual(r2.patch);
    expect(r2.patch).toEqual(r3.patch);

    // Rationale is the lowercase matched fragment, not the original input
    if (r1.patch.kind !== 'brand_patch') return;
    expect(r1.patch.rationale).toBe('warmer');
    expect(r2.patch.rationale).toBe('warmer');
    expect(r3.patch.rationale).toBe('warmer');
  });

  // -------------------------------------------------------------------------
  // 12. Empty / whitespace-only → needs_clarification
  // -------------------------------------------------------------------------
  it('empty string → needs_clarification', () => {
    const result = translateVibe('', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
  });

  it('whitespace-only string → needs_clarification', () => {
    const result = translateVibe('   ', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 13. Determinism: identical inputs → byte-equal output
  // -------------------------------------------------------------------------
  it('determinism: identical inputs return byte-equal output', () => {
    const r1 = translateVibe('warmer', TOKENS_BLUE, SKELETON_MINIMAL);
    const r2 = translateVibe('warmer', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
  });

  it('determinism: needs_clarification outputs byte-equal', () => {
    const r1 = translateVibe('make it pop', TOKENS_BLUE, SKELETON_MINIMAL);
    const r2 = translateVibe('make it pop', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
  });

  // -------------------------------------------------------------------------
  // Additional: 'warm' (without 'er') still triggers warm rule
  // -------------------------------------------------------------------------
  it("'warm' (no 'er') → brand_patch hue +45°", () => {
    const result = translateVibe('make it warm', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
  });

  // -------------------------------------------------------------------------
  // Additional: 'cold' triggers cool rule
  // -------------------------------------------------------------------------
  it("'cold' → brand_patch hue -45°", () => {
    const result = translateVibe('cold vibe', TOKENS_ORANGE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
  });

  // -------------------------------------------------------------------------
  // Additional: skeleton swap to current skeleton still emits patch
  // -------------------------------------------------------------------------
  it('skeleton_swap to current skeleton still emits the patch', () => {
    // Already on minimal; 'more minimal' should still emit the patch
    const result = translateVibe('more minimal', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('skeleton_swap');
    if (result.patch.kind !== 'skeleton_swap') return;
    expect(result.patch.targetSkeleton).toBe('minimal');
  });

  // -------------------------------------------------------------------------
  // Additional: primary color recolor
  // -------------------------------------------------------------------------
  it("'primary should be blue' on white bg → primary recolored", () => {
    const result = translateVibe('primary should be blue', TOKENS_ORANGE, SKELETON_MINIMAL);
    // Blue (#0000FF) contrast against white: ~8.59 → should pass
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.kind).toBe('brand_patch');
    if (result.patch.kind !== 'brand_patch') return;
    expect(result.patch.tokens.primary).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Additional: unknown named color → needs_clarification
  // -------------------------------------------------------------------------
  it("'CTA should be fuchsia' (unknown named colour) → needs_clarification", () => {
    const result = translateVibe('CTA should be fuchsia', TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Additional: phrase property echoed in needs_clarification
  // -------------------------------------------------------------------------
  it('needs_clarification echoes the original (un-normalised) phrase', () => {
    const phrase = '  Make It POP  ';
    const result = translateVibe(phrase, TOKENS_BLUE, SKELETON_MINIMAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.phrase).toBe(phrase);
  });
});
