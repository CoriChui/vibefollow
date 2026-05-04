/**
 * vibe-translations.spec.ts — unit tests for tokensFromBrandProfile().
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { tokensFromBrandProfile } from '../vibe-translations.js';
import type { BrandProfile } from '@prisma/client';

// ---------------------------------------------------------------------------
// Fixture factory
// ---------------------------------------------------------------------------

function makeBrandProfile(overrides: Partial<BrandProfile> = {}): BrandProfile {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    projectId: '00000000-0000-4000-8000-000000000002',
    capturedVersion: 1,
    palette: {
      primary: '#F7630C',
      secondary: '#FFA64D',
      accent: '#222222',
      neutral: '#666666',
    },
    typography: {
      display: 'Inter, ui-sans-serif, system-ui',
      body: 'Inter, ui-sans-serif, system-ui',
      mono: 'ui-monospace, Menlo, monospace',
    },
    voiceTokens: { tone: ['bold'], voiceSamples: ['Ship fast.'] },
    vibe: 'branded_card',
    imageHints: { hero: 'photo' },
    rawSnapshot: null,
    capturedFromUrl: 'https://example.com',
    capturedAt: new Date('2025-01-01T00:00:00Z'),
    triggeredBy: 'auto',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  } as unknown as BrandProfile;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('tokensFromBrandProfile', () => {
  describe('each vibe returns a complete DesignTokens record', () => {
    const vibes = ['minimal', 'branded_card', 'editorial', 'plain'] as const;

    it.each(vibes)('vibe=%s returns non-empty tokens', (vibe) => {
      const bp = makeBrandProfile({ vibe });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.primary).toBeTruthy();
      expect(tokens.secondary).toBeTruthy();
      expect(tokens.accent).toBeTruthy();
      expect(tokens.neutral).toBeTruthy();
      expect(tokens.bg).toBeTruthy();
      expect(tokens.text).toBeTruthy();
      expect(tokens.font_heading).toBeTruthy();
      expect(tokens.font_body).toBeTruthy();
      expect(tokens.font_mono).toBeTruthy();
      expect(tokens.vibe).toBe(vibe);
    });
  });

  describe('palette values are passed through', () => {
    it('maps palette fields correctly', () => {
      const bp = makeBrandProfile({ vibe: 'minimal' });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.primary).toBe('#F7630C');
      expect(tokens.secondary).toBe('#FFA64D');
      expect(tokens.accent).toBe('#222222');
      expect(tokens.neutral).toBe('#666666');
    });
  });

  describe('missing palette fields → safe greyscale fallback', () => {
    it('falls back to defaults when palette is empty', () => {
      const bp = makeBrandProfile({ palette: {} });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.primary).toBe('#222222');
      expect(tokens.secondary).toBe('#888888');
      expect(tokens.accent).toBe('#AAAAAA');
      expect(tokens.neutral).toBe('#EEEEEE');
    });

    it('falls back to defaults when palette is null', () => {
      const bp = makeBrandProfile({
        palette: null as unknown as import('@prisma/client').Prisma.JsonValue,
      });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.primary).toBe('#222222');
    });

    it('uses partial palette values and falls back for missing keys', () => {
      const bp = makeBrandProfile({ palette: { primary: '#FF0000' } });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.primary).toBe('#FF0000');
      expect(tokens.secondary).toBe('#888888'); // fallback
    });
  });

  describe('typography', () => {
    it('maps display → font_heading, body → font_body, mono → font_mono', () => {
      const bp = makeBrandProfile();
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.font_heading).toBe('Inter, ui-sans-serif, system-ui');
      expect(tokens.font_body).toBe('Inter, ui-sans-serif, system-ui');
      expect(tokens.font_mono).toBe('ui-monospace, Menlo, monospace');
    });

    it('falls back to system fonts when typography is empty', () => {
      const bp = makeBrandProfile({ typography: {} });
      const tokens = tokensFromBrandProfile(bp);

      expect(tokens.font_heading).toContain('system-ui');
      expect(tokens.font_body).toContain('system-ui');
      expect(tokens.font_mono).toContain('monospace');
    });
  });

  describe('background colour by vibe', () => {
    it('plain vibe → bg is #FAFAFA', () => {
      const bp = makeBrandProfile({ vibe: 'plain' });
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.bg).toBe('#FAFAFA');
    });

    it('non-plain vibes → bg is #FFFFFF', () => {
      for (const vibe of ['minimal', 'branded_card', 'editorial'] as const) {
        const bp = makeBrandProfile({ vibe });
        const tokens = tokensFromBrandProfile(bp);
        expect(tokens.bg).toBe('#FFFFFF');
      }
    });
  });

  describe('text colour', () => {
    it('always returns slate-800 #1F2937', () => {
      const bp = makeBrandProfile();
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.text).toBe('#1F2937');
    });
  });

  describe('hero_hint', () => {
    it('maps imageHints.hero to hero_hint', () => {
      const bp = makeBrandProfile({ imageHints: { hero: 'illustration' } });
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.hero_hint).toBe('illustration');
    });

    it('returns none when imageHints is empty', () => {
      const bp = makeBrandProfile({ imageHints: {} });
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.hero_hint).toBe('none');
    });

    it('returns none for unknown hero value', () => {
      const bp = makeBrandProfile({ imageHints: { hero: 'something-unknown' } });
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.hero_hint).toBe('none');
    });
  });

  describe('logo_url', () => {
    it('always returns empty string (no logo capture in feature 06)', () => {
      const bp = makeBrandProfile();
      const tokens = tokensFromBrandProfile(bp);
      expect(tokens.logo_url).toBe('');
    });
  });
});
