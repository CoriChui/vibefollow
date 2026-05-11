import { chunkText, countTokens } from './chunker.js';

/**
 * Build a paragraph that tokenizes (cl100k_base) to approximately `target`
 * tokens. The synthetic tokens "word{i}" each encode to ~3 tokens; we pad
 * until we reach the target.
 */
function makeParaOfTokens(targetTokens: number): string {
  const words: string[] = [];
  let i = 0;
  while (countTokens(words.join(' ')) < targetTokens) {
    words.push(`word${i}`);
    i++;
  }
  return words.join(' ');
}

describe('chunkText (tiktoken)', () => {
  const MIN = 350;
  const MAX = 700;
  const OVERLAP = 75;
  const opts = { min: MIN, max: MAX, overlap: OVERLAP };
  const optsNoOverlap = { min: MIN, max: MAX, overlap: 0 };

  // ── Basic behaviour ─────────────────────────────────────────────────────

  it('returns empty array for empty string', () => {
    expect(chunkText('', opts)).toEqual([]);
  });

  it('returns empty array for whitespace-only string', () => {
    expect(chunkText('   \n\n  ', opts)).toEqual([]);
  });

  it('returns a single chunk for input below min tokens', () => {
    const text = 'This is a short paragraph with a few words.';
    const chunks = chunkText(text, opts);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain('short paragraph');
  });

  it('is idempotent: chunking the same input twice gives identical results', () => {
    const text = Array.from({ length: 30 }, () => makeParaOfTokens(40)).join('\n\n');
    const first = chunkText(text, opts);
    const second = chunkText(text, opts);
    expect(first).toEqual(second);
  });

  // ── Token-count contract ────────────────────────────────────────────────

  it('no chunk exceeds max tokens', () => {
    const text = Array.from({ length: 12 }, () => makeParaOfTokens(180)).join('\n\n');
    const chunks = chunkText(text, optsNoOverlap);
    for (const chunk of chunks) {
      expect(countTokens(chunk)).toBeLessThanOrEqual(MAX);
    }
  });

  it('each non-last chunk has token count >= min (overlap excluded)', () => {
    const text = Array.from({ length: 12 }, () => makeParaOfTokens(180)).join('\n\n');
    const chunks = chunkText(text, optsNoOverlap);
    for (let i = 0; i < chunks.length - 1; i++) {
      expect(countTokens(chunks[i])).toBeGreaterThanOrEqual(MIN);
    }
  });

  it('last chunk may be shorter than min tokens', () => {
    const big = makeParaOfTokens(450); // over min, below max
    const small = 'tiny end piece';
    const text = `${big}\n\n${small}`;
    const chunks = chunkText(text, optsNoOverlap);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(countTokens(chunks[chunks.length - 1])).toBeLessThan(MIN);
  });

  // ── Hard-split for oversized paragraphs ─────────────────────────────────

  it('hard-splits a single paragraph that exceeds max tokens', () => {
    const huge = makeParaOfTokens(1500);
    const chunks = chunkText(huge, optsNoOverlap);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(countTokens(chunk)).toBeLessThanOrEqual(MAX);
    }
  });

  // ── Overlap behaviour ──────────────────────────────────────────────────

  it('with overlap, each chunk after the first begins with the tail of the previous', () => {
    const text = Array.from({ length: 8 }, () => makeParaOfTokens(180)).join('\n\n');
    const chunks = chunkText(text, opts);
    if (chunks.length < 2) return; // not enough content to assert
    // Overlap implementation: the tail of chunk[i-1] is seeded into chunk[i].
    // Pull the last OVERLAP tokens of chunk[i-1] and assert chunk[i] starts with it.
    for (let i = 1; i < chunks.length; i++) {
      const prevTokens = countTokens(chunks[i - 1]);
      const overlapWindow = Math.min(OVERLAP, prevTokens);
      const tail = chunks[i - 1]
        .split(/\s+/)
        .slice(-Math.ceil(overlapWindow / 2))
        .join(' ');
      // The seeded bridge is the last `overlap` tokens; the bridge text WILL
      // appear at the head of chunk[i] (after the tiktoken decode round-trip
      // any whitespace normalises). Loose containment is the right assertion.
      const headOfNext = chunks[i].slice(0, tail.length + 20);
      expect(headOfNext).toContain(tail.split(' ').slice(-3).join(' '));
    }
  });

  it('with overlap=0, no chunk shares content with its neighbour', () => {
    const text = Array.from({ length: 6 }, () => makeParaOfTokens(180)).join('\n\n');
    const chunks = chunkText(text, optsNoOverlap);
    if (chunks.length < 2) return;
    for (let i = 1; i < chunks.length; i++) {
      const firstWordOfNext = chunks[i].split(/\s+/)[0];
      const lastWordOfPrev = chunks[i - 1].split(/\s+/).pop();
      // Distinct content boundary — last word of prev ≠ first word of next.
      expect(firstWordOfNext).not.toBe(lastWordOfPrev);
    }
  });
});
