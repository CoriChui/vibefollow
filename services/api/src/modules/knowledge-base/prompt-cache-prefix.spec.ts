/**
 * Unit tests for buildPromptCachePrefix.
 * Pure function — no mocks needed.
 * TZ=UTC set by jest.setup.cjs.
 */

import { buildPromptCachePrefix, type PromptCachePrefixInput } from './prompt-cache-prefix.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const SYSTEM_INSTRUCTION = 'You are a helpful revenue assistant.';
const PROJECT_NAME = 'Acme SaaS';
const PRODUCT_FACTS = 'Product: Acme SaaS\nValue prop: Automate revenue lifecycle emails.';

function makeInput(overrides?: Partial<PromptCachePrefixInput>): PromptCachePrefixInput {
  return {
    systemInstruction: SYSTEM_INSTRUCTION,
    projectName: PROJECT_NAME,
    productFacts: PRODUCT_FACTS,
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('buildPromptCachePrefix', () => {
  // ── Determinism ─────────────────────────────────────────────────────────────

  describe('determinism', () => {
    it('returns byte-identical output for repeated calls with the same input', () => {
      const input = makeInput();
      const first = buildPromptCachePrefix(input);
      const second = buildPromptCachePrefix(input);
      expect(first).toBe(second);
    });

    it('returns identical output regardless of call order', () => {
      const inputA = makeInput({ projectName: 'Alpha' });
      const inputB = makeInput({ projectName: 'Beta' });

      // Interleave calls
      const a1 = buildPromptCachePrefix(inputA);
      const b1 = buildPromptCachePrefix(inputB);
      const a2 = buildPromptCachePrefix(inputA);
      const b2 = buildPromptCachePrefix(inputB);

      expect(a1).toBe(a2);
      expect(b1).toBe(b2);
    });
  });

  // ── Structure ────────────────────────────────────────────────────────────────

  describe('output structure', () => {
    it('begins with the system instruction', () => {
      const result = buildPromptCachePrefix(makeInput());
      expect(result.startsWith(SYSTEM_INSTRUCTION)).toBe(true);
    });

    it('contains a <project_facts> block with the correct project attribute', () => {
      const result = buildPromptCachePrefix(makeInput());
      expect(result).toContain(`<project_facts project="${PROJECT_NAME}">`);
      expect(result).toContain('</project_facts>');
    });

    it('includes the productFacts inside the <project_facts> block', () => {
      const result = buildPromptCachePrefix(makeInput());
      // productFacts should appear between the open and close tags
      const openIdx = result.indexOf(`<project_facts project="${PROJECT_NAME}">`);
      const closeIdx = result.indexOf('</project_facts>');
      expect(openIdx).toBeGreaterThanOrEqual(0);
      expect(closeIdx).toBeGreaterThan(openIdx);
      const inner = result.slice(openIdx, closeIdx);
      expect(inner).toContain(PRODUCT_FACTS);
    });

    it('separates systemInstruction from the facts block with a divider', () => {
      const result = buildPromptCachePrefix(makeInput());
      // System instruction comes before the divider
      const dividerIdx = result.indexOf('\n\n---\n\n');
      expect(dividerIdx).toBeGreaterThan(0);
      const beforeDivider = result.slice(0, dividerIdx);
      expect(beforeDivider).toBe(SYSTEM_INSTRUCTION);
    });
  });

  // ── No truncation ────────────────────────────────────────────────────────────

  describe('no truncation (within maxBytes)', () => {
    it('includes the full productFacts when under the byte limit', () => {
      const result = buildPromptCachePrefix(makeInput({ maxBytes: 100_000 }));
      expect(result).toContain(PRODUCT_FACTS);
      expect(result).not.toContain('[truncated;');
    });

    it('uses 8000 bytes as the default maxBytes (small input passes without truncation)', () => {
      // Default maxBytes is 8000; our fixture is well under that.
      const result = buildPromptCachePrefix(makeInput());
      expect(result).toContain(PRODUCT_FACTS);
      expect(result).not.toContain('[truncated;');
    });
  });

  // ── Truncation ───────────────────────────────────────────────────────────────

  describe('truncation', () => {
    it('truncates productFacts (not systemInstruction) when combined length exceeds maxBytes', () => {
      // Use a very small maxBytes to force truncation.
      const result = buildPromptCachePrefix(makeInput({ maxBytes: 80 }));
      // System instruction must be present and intact.
      expect(result).toContain(SYSTEM_INSTRUCTION);
      // Truncation notice must be appended.
      expect(result).toContain('[truncated; original was');
      // The full productFacts must NOT be present (it was truncated).
      expect(result).not.toContain(PRODUCT_FACTS);
    });

    it('appends the truncation suffix with the original byte count', () => {
      const facts = 'A'.repeat(500); // 500 ASCII bytes
      const result = buildPromptCachePrefix(makeInput({ productFacts: facts, maxBytes: 100 }));
      expect(result).toContain('[truncated; original was 500 bytes]');
    });

    it('total byte length stays at or below maxBytes after truncation', () => {
      const facts = 'B'.repeat(10_000);
      const maxBytes = 500;
      const result = buildPromptCachePrefix(makeInput({ productFacts: facts, maxBytes }));
      const actualBytes = Buffer.byteLength(result, 'utf8');
      expect(actualBytes).toBeLessThanOrEqual(maxBytes);
    });

    it('does not truncate the system instruction even under severe byte constraints', () => {
      // maxBytes is large enough for system instruction + fixed parts but not productFacts
      const facts = 'C'.repeat(5000);
      const maxBytes = Buffer.byteLength(SYSTEM_INSTRUCTION, 'utf8') + 200;
      const result = buildPromptCachePrefix(makeInput({ productFacts: facts, maxBytes }));
      expect(result.startsWith(SYSTEM_INSTRUCTION)).toBe(true);
    });

    it('handles multi-byte (emoji) productFacts without splitting mid-codepoint', () => {
      // Each emoji is 4 bytes in UTF-8.  A naive byte-slice could split a surrogate pair.
      const emoji = '\u{1F600}'; // 😀 — 4 UTF-8 bytes, 2 JS chars
      const facts = emoji.repeat(100); // 400 bytes
      const maxBytes = 150; // forces truncation partway through emojis
      const result = buildPromptCachePrefix(makeInput({ productFacts: facts, maxBytes }));

      // Result must be valid UTF-16 (no unpaired surrogates).
      expect(() => encodeURIComponent(result)).not.toThrow();
      // Truncation notice must be appended.
      expect(result).toContain('[truncated;');
    });
  });

  // ── Edge cases ───────────────────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles empty productFacts without error', () => {
      const result = buildPromptCachePrefix(makeInput({ productFacts: '' }));
      expect(result).toContain('<project_facts');
      expect(result).toContain('</project_facts>');
    });

    it('handles empty systemInstruction', () => {
      const result = buildPromptCachePrefix(makeInput({ systemInstruction: '' }));
      expect(result).toContain('<project_facts');
    });

    it('handles a projectName containing double-quotes in the attribute value', () => {
      // Characters like " in the project name should not break the XML-like tag structure
      // in a way that causes the test to diverge from expectations — just verify no throw.
      const result = buildPromptCachePrefix(makeInput({ projectName: 'Acme "Pro" SaaS' }));
      expect(result).toContain(`project="Acme "Pro" SaaS"`);
    });
  });
});
