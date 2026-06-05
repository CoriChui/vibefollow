/**
 * StarterEmailRenderer — turns a generated email (Composition or raw
 * GeneratedSlots) into { html, text }, reusing the existing MJML
 * component composer and guaranteeing every CTA href is a real absolute
 * URL (never '#' or empty).
 *
 * Two entry points:
 *
 *   renderComposition(projectId, composition, subjectSamples)
 *     Called when the AI has already produced a Composition (normal path).
 *     Walks CTA components, rewrites any broken url through resolveCtaUrl,
 *     then compiles via ComponentComposerService.render.
 *
 *   renderFromSlots(projectId, vibe, tokens, slots)
 *     Called when only raw GeneratedSlots are available (fallback/offline path).
 *     Assembles a Composition via composeFromSlots, then delegates to the
 *     same CTA-safe compose path as renderComposition.
 *
 * CTA-safety invariant:
 *   resolveCtaUrl tries the component's current url first, then falls back to
 *   project.homepageUrl, then to the HARD_FALLBACK constant. The composer
 *   NEVER receives '#' or an empty url — broken CTAs are a silent deliverability
 *   issue (Gmail renders '#' as a same-page anchor).
 */

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { ComponentComposerService } from '../templates/components/mjml-composer.service.js';
import { resolveCtaUrl } from '../templates/components/resolve-cta-url.js';
import { composeFromSlots } from '../templates/components/component-data-generator.service.js';
import type { Composition, Vibe } from '../templates/components/types.js';
import type { DesignTokens } from '../templates/vibe-translations.js';
import type { GeneratedSlots } from '../templates/components/component-data-generator.service.js';

/**
 * Absolute URL used as the last-resort CTA fallback when neither the
 * composition's url nor the project's homepageUrl are valid.
 * RFC-5321 requires email CTAs to point somewhere real — this is better
 * than '#' and signals misconfiguration clearly in click-tracking.
 */
const HARD_FALLBACK_URL = 'https://example.com';

@Injectable()
export class StarterEmailRenderer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly composer: ComponentComposerService,
  ) {}

  /**
   * Compile a Composition into { html, text }, rewriting any broken
   * CTA url before passing to the MJML composer.
   *
   * The caller (StarterEmailService) computes brand tokens via
   * tokensFromBrandProfile and passes them in directly — the email renders
   * in the project's real brand, not grey defaults.
   *
   * @param projectId - Used to look up project.homepageUrl for CTA fallback.
   * @param composition - The Composition to compile.
   * @param tokens - Brand design tokens (from tokensFromBrandProfile).
   */
  async renderComposition(
    projectId: string,
    composition: Composition,
    tokens: DesignTokens,
  ): Promise<{ html: string; text: string }> {
    const homepageUrl = await this.fetchHomepageUrl(projectId);
    const safe = rewriteCtaUrls(composition, homepageUrl);
    // Defensive guard: the contract is that the caller passes real brand
    // tokens, but fall back to a neutral set rather than crashing the
    // composer if they are ever absent.
    return this.composer.render(safe, tokens ?? MINIMAL_TOKENS);
  }

  /**
   * Build a Composition from flat GeneratedSlots, then compile to
   * { html, text } with CTA-URL safety. Used for the fallback copy path
   * where generation is skipped.
   *
   * @param projectId - Used to look up project.homepageUrl for CTA fallback.
   * @param vibe - The brand vibe; determines which components are included.
   * @param tokens - Design tokens for MJML styling.
   * @param slots - Raw slot data from ComponentDataGenerator (or fallback copy).
   */
  async renderFromSlots(
    projectId: string,
    vibe: Vibe,
    tokens: DesignTokens,
    slots: GeneratedSlots,
  ): Promise<{ html: string; text: string }> {
    const composition = composeFromSlots(vibe, slots);
    const homepageUrl = await this.fetchHomepageUrl(projectId);
    const safe = rewriteCtaUrls(composition, homepageUrl);
    return this.composer.render(safe, tokens);
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private async fetchHomepageUrl(projectId: string): Promise<string | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { homepageUrl: true },
    });
    return project?.homepageUrl ?? null;
  }
}

// ── Minimal design tokens (defensive fallback only) ─────────────────────────
//
// Used solely as a last-resort guard when a caller fails to supply brand
// tokens. The contract is that StarterEmailService passes real
// tokensFromBrandProfile output — this neutral set is never expected on the
// happy path.

const MINIMAL_TOKENS: DesignTokens = {
  primary: '#222222',
  secondary: '#888888',
  accent: '#AAAAAA',
  neutral: '#EEEEEE',
  bg: '#FFFFFF',
  text: '#1F2937',
  font_heading: 'system-ui, -apple-system, sans-serif',
  font_body: 'system-ui, -apple-system, sans-serif',
  font_mono: 'ui-monospace, Menlo, monospace',
  vibe: 'minimal',
  hero_hint: 'none',
  logo_url: '',
};

// ── CTA-URL rewriting ────────────────────────────────────────────────────────

/**
 * Walk every CTA component in the composition and rewrite its `url` through
 * resolveCtaUrl. Also rewrites `secondaryLink.url` when present. Returns a
 * new composition object — does not mutate the input.
 */
function rewriteCtaUrls(composition: Composition, homepageUrl: string | null): Composition {
  const components = composition.components.map((c) => {
    if (c.type !== 'cta') return c;

    const resolvedUrl = resolveCtaUrl(c.url, homepageUrl) ?? HARD_FALLBACK_URL;

    // Rewrite secondaryLink.url if present and broken
    const secondaryLink = c.secondaryLink
      ? {
          ...c.secondaryLink,
          url: resolveCtaUrl(c.secondaryLink.url, homepageUrl) ?? HARD_FALLBACK_URL,
        }
      : c.secondaryLink;

    return { ...c, url: resolvedUrl, secondaryLink };
  });

  return { ...composition, components };
}
