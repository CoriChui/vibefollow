/**
 * Text chunker for knowledge-base ingestion.
 * Uses a word-count proxy for token estimation (~0.75 tokens/word for English).
 * Splits on paragraph boundaries; hard-splits oversized paragraphs.
 *
 * REQ-022: Chunks must be 500–1000 tokens. Last chunk may be shorter than 500.
 */

/** Approximate token count from word count. */
function wordsToTokens(words: number): number {
  return Math.ceil(words / 0.75);
}

/** Approximate word count from token count. */
function tokensToWords(tokens: number): number {
  return Math.ceil(tokens * 0.75);
}

/** Hard-split a paragraph into pieces that fit within maxTokens. */
function hardSplit(paragraph: string, maxTokens: number): string[] {
  const words = paragraph.split(/\s+/).filter(Boolean);
  const maxWords = tokensToWords(maxTokens);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}

/**
 * Splits input text into chunks respecting min/max token bounds.
 * @param input  Raw text to chunk.
 * @param opts   min and max token bounds (word-proxy).
 * @returns Array of chunk strings. Last chunk may be < min tokens.
 */
export function chunkText(input: string, opts: { min: number; max: number }): string[] {
  const { min, max } = opts;
  if (!input.trim()) return [];

  // Split on one or more blank lines (paragraph boundaries)
  const rawParagraphs = input
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Expand oversized paragraphs via hard-split
  const paragraphs: string[] = [];
  for (const p of rawParagraphs) {
    const words = p.split(/\s+/).filter(Boolean);
    const tokenEstimate = wordsToTokens(words.length);
    if (tokenEstimate > max) {
      paragraphs.push(...hardSplit(p, max));
    } else {
      paragraphs.push(p);
    }
  }

  const chunks: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const para of paragraphs) {
    const paraWords = para.split(/\s+/).filter(Boolean).length;
    const paraTokens = wordsToTokens(paraWords);

    if (currentTokens + paraTokens > max && current.length > 0) {
      // Flush current chunk
      chunks.push(current.join('\n\n'));
      current = [];
      currentTokens = 0;
    }

    current.push(para);
    currentTokens += paraTokens;

    if (currentTokens >= min) {
      chunks.push(current.join('\n\n'));
      current = [];
      currentTokens = 0;
    }
  }

  // Flush remainder (may be < min — that's allowed per REQ-022)
  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }

  return chunks.filter(Boolean);
}
