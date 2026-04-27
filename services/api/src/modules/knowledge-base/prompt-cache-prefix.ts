/**
 * Prompt-cache prefix builder.
 *
 * Produces a stable, deterministic string that begins with the static system
 * instruction, followed by a structured <project_facts> block.  Feature 06
 * (AI engine) and Feature 07 (draft queue) prepend this to their system
 * prompts so that Anthropic prompt-caching can hit on the longer, static
 * portion of the message.
 *
 * Constraints:
 * - Pure and deterministic: identical input → byte-identical output.
 * - No Date.now(), Math.random(), or process.env reads.
 * - No imports from @anthropic-ai/sdk or any heavyweight dependency.
 */

const DEFAULT_MAX_BYTES = 8000;
const DIVIDER = '\n\n---\n\n';

export interface PromptCachePrefixInput {
  /** The static system instruction for the agent. */
  readonly systemInstruction: string;
  /** e.g. ProductFacts.facts.product_name */
  readonly projectName: string;
  /** KB facts header, already pre-formatted by caller. */
  readonly productFacts: string;
  /** Truncation ceiling in bytes. Default: 8000. Truncates productFacts if exceeded. */
  readonly maxBytes?: number;
}

/**
 * Builds the cacheable prefix string.
 *
 * The returned string has the shape:
 *
 * ```
 * {systemInstruction}
 *
 * ---
 *
 * <project_facts project="{projectName}">
 * {productFacts}[truncated; original was {N} bytes]?
 * </project_facts>
 * ```
 *
 * If the combined byte length of the prefix exceeds `maxBytes`, `productFacts`
 * is trimmed on a UTF-8 grapheme-cluster-friendly boundary (code-point boundary
 * — avoids splitting surrogate pairs) until the total fits, then the truncation
 * notice is appended.  `systemInstruction` is never truncated.
 */
export function buildPromptCachePrefix(input: PromptCachePrefixInput): string {
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_BYTES;

  const openTag = `<project_facts project="${input.projectName}">`;
  const closeTag = `</project_facts>`;

  // Compute the fixed parts that are never truncated.
  // Template: {systemInstruction}{DIVIDER}{openTag}\n{productFacts}\n{closeTag}
  const fixedPrefix = `${input.systemInstruction}${DIVIDER}${openTag}\n`;
  const fixedSuffix = `\n${closeTag}`;

  const fixedPrefixBytes = byteLength(fixedPrefix);
  const fixedSuffixBytes = byteLength(fixedSuffix);
  const fixedBytes = fixedPrefixBytes + fixedSuffixBytes;

  const factsBytes = byteLength(input.productFacts);
  const totalBytes = fixedBytes + factsBytes;

  if (totalBytes <= maxBytes) {
    // No truncation needed.
    return `${fixedPrefix}${input.productFacts}${fixedSuffix}`;
  }

  // Truncation required.  Determine how many bytes of productFacts fit.
  const truncationNotice = `[truncated; original was ${factsBytes} bytes]`;
  const truncationNoticeBytes = byteLength(truncationNotice);

  // Available bytes for the actual facts content (after reserving space for notice).
  const availableForFacts = maxBytes - fixedBytes - truncationNoticeBytes;

  const truncatedFacts =
    availableForFacts <= 0 ? '' : truncateToBytes(input.productFacts, availableForFacts);

  return `${fixedPrefix}${truncatedFacts}${truncationNotice}${fixedSuffix}`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Returns the UTF-8 byte length of a string without allocating a Buffer.
 * Uses TextEncoder when available (Node 16+); falls back to Buffer.
 */
function byteLength(str: string): number {
  // Buffer.byteLength is available in Node and is the fastest path.
  return Buffer.byteLength(str, 'utf8');
}

/**
 * Truncates `str` so that its UTF-8 byte encoding is at most `maxBytes`.
 * Truncates on a code-point boundary to avoid splitting surrogate pairs.
 */
function truncateToBytes(str: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;

  // Iterate over code points (handles surrogates correctly).
  // We build up to maxBytes by accumulating code points.
  let byteCount = 0;
  let charIndex = 0;

  while (charIndex < str.length) {
    const codePoint = str.codePointAt(charIndex);
    if (codePoint === undefined) break;

    // A supplementary code point (> U+FFFF) occupies 2 JS chars and 4 UTF-8 bytes.
    const charWidth = codePoint > 0xffff ? 2 : 1;
    const utf8Width = codePoint > 0xffff ? 4 : codePoint > 0x7ff ? 3 : codePoint > 0x7f ? 2 : 1;

    if (byteCount + utf8Width > maxBytes) break;

    byteCount += utf8Width;
    charIndex += charWidth;
  }

  return str.slice(0, charIndex);
}
