import { chunkText } from './chunker.js';

// Token proxy: ~1 token per 0.75 words, or ~0.75 words per token
// So 500 tokens ≈ 375 words, 1000 tokens ≈ 750 words
function makeWords(count: number): string {
  const words: string[] = [];
  for (let i = 0; i < count; i++) {
    words.push(`word${i}`);
  }
  return words.join(' ');
}

function makeParagraphs(paragraphCount: number, wordsEach: number): string {
  const paras: string[] = [];
  for (let i = 0; i < paragraphCount; i++) {
    paras.push(makeWords(wordsEach));
  }
  return paras.join('\n\n');
}

describe('chunkText', () => {
  const MIN = 500;
  const MAX = 1000;
  const opts = { min: MIN, max: MAX };

  // ── Basic behaviour ───────────────────────────────────────────────────────

  it('returns empty array for empty string', () => {
    expect(chunkText('', opts)).toEqual([]);
  });

  it('returns empty array for whitespace-only string', () => {
    expect(chunkText('   \n\n  ', opts)).toEqual([]);
  });

  it('returns a single chunk for input below min tokens', () => {
    // ~10 words ≈ 14 tokens — well below min=500
    const text = 'This is a short paragraph with a few words.';
    const chunks = chunkText(text, opts);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain('short paragraph');
  });

  it('is idempotent: chunking the same input twice gives identical results', () => {
    const text = makeParagraphs(30, 20); // ~30 paras of ~20 words each
    const first = chunkText(text, opts);
    const second = chunkText(text, opts);
    expect(first).toEqual(second);
  });

  // ── Paragraph-boundary chunking ───────────────────────────────────────────

  it('splits across paragraph boundaries respecting min tokens', () => {
    // Each paragraph has ~300 words ≈ 400 tokens (below min=500)
    // Two consecutive paragraphs = ~800 tokens — should form one chunk ≥ min
    const text = makeParagraphs(4, 300);
    const chunks = chunkText(text, opts);
    // Should not have more chunks than paragraphs
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.length).toBeLessThanOrEqual(4);
  });

  it('each chunk (except the last) has estimated token count >= min', () => {
    // Paragraphs of ~200 words ≈ 267 tokens — need 2+ to hit min=500
    const text = makeParagraphs(20, 200);
    const chunks = chunkText(text, opts);

    for (let i = 0; i < chunks.length - 1; i++) {
      const wordCount = chunks[i].split(/\s+/).filter(Boolean).length;
      const tokenEstimate = Math.ceil(wordCount / 0.75);
      expect(tokenEstimate).toBeGreaterThanOrEqual(MIN);
    }
  });

  it('no chunk exceeds max tokens', () => {
    const text = makeParagraphs(20, 200);
    const chunks = chunkText(text, opts);

    for (const chunk of chunks) {
      const wordCount = chunk.split(/\s+/).filter(Boolean).length;
      const tokenEstimate = Math.ceil(wordCount / 0.75);
      expect(tokenEstimate).toBeLessThanOrEqual(MAX);
    }
  });

  it('last chunk may be shorter than min tokens', () => {
    // Input: exactly 1 large paragraph (600 tokens) + 1 tiny paragraph (~5 tokens)
    const big = makeWords(450); // ~600 tokens
    const small = 'tiny end piece';
    const text = `${big}\n\n${small}`;
    const chunks = chunkText(text, opts);
    // There will be 2 chunks: the big one (flushed at ≥min), and the small remainder
    expect(chunks.length).toBe(2);
    // Last chunk is the small one — shorter than min
    const lastWords = chunks[chunks.length - 1].split(/\s+/).filter(Boolean).length;
    const lastTokens = Math.ceil(lastWords / 0.75);
    expect(lastTokens).toBeLessThan(MIN);
  });

  // ── Oversized paragraph hard-splitting ───────────────────────────────────

  it('hard-splits a single paragraph that exceeds max tokens', () => {
    // One paragraph of ~900 words ≈ 1200 tokens (> max=1000)
    const hugeParaWords = 900;
    const text = makeWords(hugeParaWords);
    const chunks = chunkText(text, opts);
    // Must produce at least 2 chunks
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    // No chunk should exceed max
    for (const chunk of chunks) {
      const wordCount = chunk.split(/\s+/).filter(Boolean).length;
      const tokenEstimate = Math.ceil(wordCount / 0.75);
      expect(tokenEstimate).toBeLessThanOrEqual(MAX);
    }
  });

  it('covers all words when hard-splitting an oversized paragraph', () => {
    const hugeParaWords = 1200;
    const words = Array.from({ length: hugeParaWords }, (_, i) => `w${i}`);
    const text = words.join(' ');
    const chunks = chunkText(text, opts);

    const allWords = chunks.flatMap((c) => c.split(/\s+/).filter(Boolean));
    expect(allWords.length).toBe(hugeParaWords);
  });
});
