/**
 * StarterEmailRenderer — turns a generated email (Composition or raw
 * GeneratedSlots) into { html, text }, reusing the existing MJML
 * component composer and guaranteeing every CTA href is a real absolute
 * URL on the founder's domain (never '#', empty, or a placeholder).
 *
 * Two entry points:
 *
 *   renderComposition(projectId, composition, tokens)
 *     Called when the AI has already produced a Composition (normal path).
 *     Walks CTA components, rewrites any broken or cross-origin url via
 *     pickGroundTruthCtaUrl, then compiles via ComponentComposerService.render.
 *
 *   renderFromSlots(projectId, vibe, tokens, slots)
 *     Called when only raw GeneratedSlots are available (fallback/offline path).
 *     Assembles a Composition via composeFromSlots, then delegates to the
 *     same CTA-safe compose path as renderComposition.
 *
 * CTA-safety invariant:
 *   pickGroundTruthCtaUrl honours the model's url only when it is on the same
 *   host as the project's homepageUrl (i.e. a real deep link). Any cross-origin
 *   or broken url is replaced with homepageUrl. If homepageUrl is also absent,
 *   the renderer THROWS rather than shipping a placeholder — fail closed.
 *   Secondary CTAs are optional: an unresolvable secondary link is silently
 *   dropped (set to undefined) rather than causing a throw.
 */

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { ComponentComposerService } from '../templates/components/mjml-composer.service.js';
import {
  pickGroundTruthCtaUrl,
  isUsableCandidateUrl,
} from '../templates/components/resolve-cta-url.js';
import { composeFromSlots } from '../templates/components/component-data-generator.service.js';
import type { Composition, Vibe } from '../templates/components/types.js';
import type { DesignTokens } from '../templates/vibe-translations.js';
import type { GeneratedSlots } from '../templates/components/component-data-generator.service.js';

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
 * pickGroundTruthCtaUrl. Also rewrites `secondaryLink.url` when present.
 * Returns a new composition object — does not mutate the input.
 *
 * Primary CTA: fail closed — throws if neither the component url nor
 * homepageUrl resolves to a usable absolute URL. Never ships a placeholder.
 *
 * Secondary CTA: non-fatal — if the secondary link cannot be resolved it is
 * silently dropped (set to undefined) since secondary CTAs are optional.
 */
function rewriteCtaUrls(composition: Composition, homepageUrl: string | null): Composition {
  const components = composition.components.map((c) => {
    if (c.type !== 'cta') return c;

    const resolvedUrl = pickGroundTruthCtaUrl(c.url, homepageUrl) ?? homepageUrl ?? c.url;
    if (!isUsableCandidateUrl(resolvedUrl)) {
      throw new Error('starter-email: no usable CTA url for component');
    }

    // Secondary link: the model url must be a usable, same-host absolute URL
    // (or pass the ground-truth check). If it can't be resolved to something
    // better than a placeholder, drop the secondary link entirely — it is
    // optional, and we must not pollute it with the homepage fallback (that
    // would make two identical CTAs pointing to the same page).
    let secondaryLink = c.secondaryLink;
    if (secondaryLink) {
      const resolvedSecondary = isUsableCandidateUrl(secondaryLink.url)
        ? pickGroundTruthCtaUrl(secondaryLink.url, homepageUrl)
        : null;
      secondaryLink = resolvedSecondary ? { ...secondaryLink, url: resolvedSecondary } : undefined;
    }

    return { ...c, url: resolvedUrl, secondaryLink };
  });

  return { ...composition, components };
}
