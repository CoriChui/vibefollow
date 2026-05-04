/**
 * DOM Token Extractor — pure function, no deps, no I/O.
 *
 * Extracts colour palette candidates and typography hints from raw HTML
 * by scanning inline `style="..."` attributes and `<style>...</style>` blocks.
 *
 * Used by BrandProfileService (task 2) as the first of three capture sources:
 *   1. DOM extract  ← this file
 *   2. Vision pass  (claude-haiku-4-5)
 *   3. Voice pass   (claude-haiku-4-5)
 *
 * If rawHexCount === 0 the orchestrator falls back to vision-derived palette
 * per business_rule 2 (BR-06-02).
 */

export type DomExtractorResult = {
  /** Up to 4 hex codes, frequency-ranked, '#RRGGBB' uppercase. */
  paletteCandidates: string[];
  typography: { display?: string; body?: string; mono?: string };
  rawHexCount: number;
};

// ── Constants ─────────────────────────────────────────────────────────────────

const MONOSPACE_FAMILIES = new Set([
  'monospace',
  'menlo',
  'consolas',
  'ui-monospace',
  'courier',
  'courier new',
  'lucida console',
  'monaco',
  'source code pro',
  'fira code',
  'jetbrains mono',
]);

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'inherit',
  'initial',
  'unset',
  'revert',
]);

// ── Hex normalisation ─────────────────────────────────────────────────────────

/** Expand 3-digit shorthand (#abc → #aabbcc) and normalise to uppercase #RRGGBB. */
function normaliseHex(raw: string): string {
  const clean = raw.replace('#', '').toUpperCase();
  if (clean.length === 3) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  // 6-digit: use directly; 8-digit: strip alpha (last 2 chars)
  return `#${clean.slice(0, 6)}`;
}

/** Convert r,g,b integers (0-255) to uppercase #RRGGBB. */
function rgbToHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, '0').toUpperCase()}${g
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()}${b.toString(16).padStart(2, '0').toUpperCase()}`;
}

// ── Colour extraction ─────────────────────────────────────────────────────────

/**
 * Collect all colour tokens from the CSS text (inline styles + style blocks).
 * Returns an array of normalised '#RRGGBB' strings (may contain duplicates for
 * frequency counting).
 */
function extractColourTokens(cssText: string): string[] {
  const tokens: string[] = [];

  // Match #NNN, #NNNNNN, #NNNNNNNN hex literals
  const hexRe = /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
  let m: RegExpExecArray | null;
  while ((m = hexRe.exec(cssText)) !== null) {
    tokens.push(normaliseHex(m[0]));
  }

  // Match rgb(r, g, b) and rgba(r, g, b, a)
  const rgbRe = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)/gi;
  while ((m = rgbRe.exec(cssText)) !== null) {
    const r = parseInt(m[1], 10);
    const g = parseInt(m[2], 10);
    const b = parseInt(m[3], 10);
    if (r <= 255 && g <= 255 && b <= 255) {
      tokens.push(rgbToHex(r, g, b));
    }
  }

  return tokens;
}

/** Frequency-rank tokens; return top-N, filtering pure white/black unless only tokens. */
function rankPalette(tokens: string[], topN: number): string[] {
  const freq = new Map<string, number>();
  for (const t of tokens) {
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }

  const PURE_WHITE = '#FFFFFF';
  const PURE_BLACK = '#000000';

  // If the only unique tokens are white/black, return them as-is
  const uniqueKeys = Array.from(freq.keys());
  const allBW = uniqueKeys.every((k) => k === PURE_WHITE || k === PURE_BLACK);
  if (!allBW) {
    freq.delete(PURE_WHITE);
    freq.delete(PURE_BLACK);
  }

  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([hex]) => hex);
}

// ── Typography extraction ─────────────────────────────────────────────────────

/**
 * Extract font-family stacks from CSS text.
 * Returns an array of raw stacks (comma-separated families), preserving duplicates
 * for frequency counting.
 */
function extractFontStacks(cssText: string): string[][] {
  const stacks: string[][] = [];

  // Match font-family: ... declarations (value up to ; or })
  const re = /font-family\s*:\s*([^;}{]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cssText)) !== null) {
    const raw = m[1].trim();
    const families = raw
      .split(',')
      .map((f) =>
        f
          .trim()
          .replace(/^['"]|['"]$/g, '')
          .trim(),
      )
      .filter(Boolean);
    if (families.length > 0) {
      stacks.push(families);
    }
  }

  return stacks;
}

/** First non-generic family in a stack, or undefined if none found. */
function firstSignificant(stack: string[]): string | undefined {
  return stack.find((f) => !GENERIC_FAMILIES.has(f.toLowerCase()));
}

/** Detect if a font stack contains a monospace family. */
function hasMonospace(stack: string[]): boolean {
  return stack.some((f) => MONOSPACE_FAMILIES.has(f.toLowerCase()));
}

function buildTypography(stacks: string[][]): DomExtractorResult['typography'] {
  if (stacks.length === 0) return {};

  // Frequency-rank by stringified stack representation
  const freq = new Map<string, { stack: string[]; count: number }>();
  for (const stack of stacks) {
    const key = stack.join(',').toLowerCase();
    const existing = freq.get(key);
    if (existing) {
      existing.count++;
    } else {
      freq.set(key, { stack, count: 1 });
    }
  }

  const ranked = Array.from(freq.values()).sort((a, b) => b.count - a.count);

  // Find mono from any stack that explicitly contains a monospace family
  let mono: string | undefined;
  for (const { stack } of ranked) {
    if (hasMonospace(stack)) {
      mono = stack.find((f) => MONOSPACE_FAMILIES.has(f.toLowerCase()));
      break;
    }
  }

  // Find display + body from top non-mono stacks
  const nonMonoRanked = ranked.filter(({ stack }) => !hasMonospace(stack));

  const displayStack = nonMonoRanked[0]?.stack;
  const bodyStack = nonMonoRanked[1]?.stack;

  let display: string | undefined;
  let body: string | undefined;

  if (displayStack) {
    display = firstSignificant(displayStack);
  }

  if (bodyStack) {
    body = firstSignificant(bodyStack);
    // If same as display, try second family in display stack
    if (body === display && displayStack) {
      const second = displayStack.slice(1).find((f) => !GENERIC_FAMILIES.has(f.toLowerCase()));
      body = second;
    }
  }

  const result: DomExtractorResult['typography'] = {};
  if (display !== undefined) result.display = display;
  if (body !== undefined) result.body = body;
  if (mono !== undefined) result.mono = mono;

  return result;
}

// ── CSS source extraction from HTML ──────────────────────────────────────────

/** Extract all inline style attribute values from HTML. */
function extractInlineStyles(html: string): string {
  const parts: string[] = [];
  const re = /style\s*=\s*(?:"([^"]*?)"|'([^']*?)')/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    parts.push(m[1] ?? m[2] ?? '');
  }
  return parts.join(' ');
}

/** Extract all <style>...</style> block contents from HTML. */
function extractStyleBlocks(html: string): string {
  const parts: string[] = [];
  const re = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    parts.push(m[1]);
  }
  return parts.join('\n');
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Extract colour palette candidates and typography hints from raw HTML.
 *
 * - Pure function: no I/O, no side effects.
 * - Fail-soft: never throws; empty HTML returns rawHexCount=0 and empty results.
 */
export function extractDomTokens(html: string): DomExtractorResult {
  if (!html || html.trim() === '') {
    return { paletteCandidates: [], typography: {}, rawHexCount: 0 };
  }

  const inlineStyles = extractInlineStyles(html);
  const styleBlocks = extractStyleBlocks(html);
  const allCss = `${inlineStyles}\n${styleBlocks}`;

  const colourTokens = extractColourTokens(allCss);
  const rawHexCount = colourTokens.length;

  const paletteCandidates = rawHexCount > 0 ? rankPalette(colourTokens, 4) : [];

  const fontStacks = extractFontStacks(allCss);
  const typography = buildTypography(fontStacks);

  return { paletteCandidates, typography, rawHexCount };
}
