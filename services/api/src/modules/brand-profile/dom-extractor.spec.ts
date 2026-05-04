/**
 * Unit tests for dom-extractor.ts
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { extractDomTokens } from './dom-extractor.js';

describe('extractDomTokens', () => {
  // ── Colour extraction ────────────────────────────────────────────────────

  describe('hex token extraction', () => {
    it('ranks inline + <style> hex tokens by frequency and emits up to 4 slots', () => {
      const html = `
        <style>
          .a { color: #FF0000; background: #FF0000; }
          .b { color: #00FF00; border: 1px solid #00FF00; background: #00FF00; }
          .c { color: #0000FF; background: #0000FF; }
          .d { color: #FFAA00; }
        </style>
        <div style="color: #00FF00;"></div>
      `;
      const result = extractDomTokens(html);

      // #00FF00 appears 4x → primary
      // #FF0000 appears 2x → secondary
      // #0000FF appears 2x → accent
      // #FFAA00 appears 1x → neutral
      expect(result.paletteCandidates).toHaveLength(4);
      expect(result.paletteCandidates[0]).toBe('#00FF00');
      expect(result.rawHexCount).toBeGreaterThanOrEqual(8);
    });

    it('normalises uppercase output', () => {
      const html = `<style>.x { color: #abcdef; }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#ABCDEF');
    });

    it('expands 3-digit hex shorthand to 6-digit (#fff → #FFFFFF, filtered; #abc → #AABBCC)', () => {
      const html = `<style>.x { color: #abc; background: #abc; }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#AABBCC');
    });

    it('strips alpha channel from 8-digit hex (#aabbccdd → #AABBCC)', () => {
      const html = `<style>.x { color: #aabbccdd; }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#AABBCC');
    });

    it('caps palette at 4 even when more unique tokens exist', () => {
      const html = `
        <style>
          .a { color: #111111; }
          .b { color: #222222; }
          .c { color: #333333; }
          .d { color: #444444; }
          .e { color: #555555; }
          .f { color: #666666; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates.length).toBeLessThanOrEqual(4);
    });
  });

  describe('rgb / rgba conversion', () => {
    it('converts rgb(247, 99, 12) → #F7630C', () => {
      const html = `<style>.x { color: rgb(247, 99, 12); }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#F7630C');
    });

    it('converts rgba(247, 99, 12, 0.5) → #F7630C (alpha dropped)', () => {
      const html = `<style>.x { color: rgba(247, 99, 12, 0.5); }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#F7630C');
    });

    it('converts rgb(0, 0, 0) and tracks rawHexCount', () => {
      const html = `<style>.x { color: rgb(0, 128, 255); }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#0080FF');
      expect(result.rawHexCount).toBeGreaterThan(0);
    });
  });

  describe('white / black filtering', () => {
    it('filters pure white (#fff) when other tokens exist', () => {
      const html = `
        <style>
          .a { color: #ffffff; background: #ffffff; }
          .b { color: #1A2B3C; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).not.toContain('#FFFFFF');
      expect(result.paletteCandidates).toContain('#1A2B3C');
    });

    it('filters pure black (#000) when other tokens exist', () => {
      const html = `
        <style>
          .a { color: #000000; }
          .b { color: #ABCDEF; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).not.toContain('#000000');
    });

    it('keeps pure white as the only token when it is the only token', () => {
      const html = `<style>.x { color: #ffffff; background: #fff; }</style>`;
      const result = extractDomTokens(html);
      expect(result.paletteCandidates).toContain('#FFFFFF');
    });
  });

  describe('empty / minimal input', () => {
    it('empty HTML → rawHexCount === 0 and empty palette (no throw)', () => {
      const result = extractDomTokens('');
      expect(result.rawHexCount).toBe(0);
      expect(result.paletteCandidates).toEqual([]);
      expect(result.typography).toEqual({});
    });

    it('HTML with no colour tokens → rawHexCount === 0', () => {
      const result = extractDomTokens('<html><body><p>Hello world</p></body></html>');
      expect(result.rawHexCount).toBe(0);
      expect(result.paletteCandidates).toEqual([]);
    });
  });

  // ── Typography extraction ─────────────────────────────────────────────────

  describe('typography stack parsing', () => {
    it("'Inter, ui-sans-serif, system-ui' → display === 'Inter'", () => {
      const html = `
        <style>
          h1 { font-family: 'Inter', ui-sans-serif, system-ui; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.typography.display).toBe('Inter');
    });

    it('body falls back to next font stack when a second distinct stack is present', () => {
      const html = `
        <style>
          h1 { font-family: 'Inter', sans-serif; }
          p  { font-family: 'Georgia', serif; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.typography.display).toBe('Inter');
      expect(result.typography.body).toBe('Georgia');
    });

    it('mono is undefined when no monospace family appears', () => {
      const html = `
        <style>
          body { font-family: 'Inter', sans-serif; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.typography.mono).toBeUndefined();
    });

    it('detects mono family when Menlo / Consolas / ui-monospace / monospace is present', () => {
      const html = `
        <style>
          code { font-family: 'Menlo', 'Consolas', monospace; }
        </style>
      `;
      const result = extractDomTokens(html);
      expect(result.typography.mono).toBeDefined();
    });

    it('strips quotes from font family names', () => {
      const html = `<style>body { font-family: "Roboto", sans-serif; }</style>`;
      const result = extractDomTokens(html);
      expect(result.typography.display).toBe('Roboto');
    });

    it('handles inline style font-family declaration', () => {
      const html = `<p style="font-family: 'Lato', sans-serif;">text</p>`;
      const result = extractDomTokens(html);
      expect(result.typography.display).toBe('Lato');
    });

    it('returns empty typography object when no font-family found', () => {
      const html = `<html><body><p>Hello</p></body></html>`;
      const result = extractDomTokens(html);
      expect(result.typography).toEqual({});
    });
  });

  // ── rawHexCount ───────────────────────────────────────────────────────────

  describe('rawHexCount', () => {
    it('counts total raw matches before dedupe (includes duplicates)', () => {
      const html = `
        <style>
          .a { color: #FF0000; }
          .b { color: #FF0000; }
        </style>
      `;
      const result = extractDomTokens(html);
      // Both occurrences of #FF0000 should be counted
      expect(result.rawHexCount).toBe(2);
    });
  });
});
