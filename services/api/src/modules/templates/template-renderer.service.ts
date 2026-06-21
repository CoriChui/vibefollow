/**
 * TemplateRendererService — compiles a Draft into { html, text } using
 * the project's persisted Template and the v2 component pipeline.
 *
 * Resolution:
 *   1. If draft.templateId is set, use that Template; otherwise resolve
 *      the project's default Template.
 *   2. The Template's slot_defaults JSON carries a `composition` field
 *      (Composition shape) — that's the source of truth.
 *   3. Legacy rows that haven't been backfilled yet have `composition`
 *      missing; the renderer auto-converts via `legacyToComposition` and
 *      emits a warn-log so the backfill follow-up is visible.
 *   4. Build a FooterData record (brand name, postal address, unsubscribe
 *      URL). For production sends the caller (SendOrchestrator) supplies
 *      it; for previews/test sends a stub is fine.
 *   5. Inject draft body content into the Body component when a
 *      bodyText/bodyHtml is present on the draft.
 *   6. Substitute `{{first_name}}` etc. so previews don't show literals.
 *   7. Compose → mjml2html → { html, text } via ComponentComposerService.
 *
 * FAIL-CLOSED contract:
 *   compile* methods throw TemplateCompileError synchronously after
 *   their async DB reads complete, BEFORE the caller opens any DB
 *   transaction. SendOrchestrator's transactional ordering carries
 *   over unchanged.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Draft } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { TemplateCompileError } from './template-compile-error.js';
import type { DesignTokens } from './vibe-translations.js';
import { ComponentComposerService, type FooterData } from './components/mjml-composer.service.js';
import type {
  BodyComponent,
  BodyWithDropCapComponent,
  Component,
  Composition,
} from './components/types.js';
import { legacyToComposition, vibeFromLegacy } from './components/legacy-to-composition.js';
import { rewriteCompositionCtaUrls } from './components/rewrite-cta-urls.js';

/**
 * Footer ownership during the v1 → v2 transition:
 *   - When the caller (SendOrchestrator) passes real FooterData, the
 *     composer renders the Footer component inline. EmailRendererService
 *     should NOT also append its own footer in that case.
 *   - When the caller passes nothing (current production path,
 *     ReplySendOrchestrator), the composer skips footer rendering and
 *     EmailRendererService appends the footer post-render. This keeps
 *     production at exactly ONE footer per email through the transition;
 *     once SendOrchestrator + EmailRendererService land their cleanup,
 *     the omit-footer branch goes away.
 */

/**
 * Replace per-draft placeholders inside slot strings/arrays with sensible
 * defaults so test/preview renders don't leak `{{first_name}}` literally.
 * Real draft compiles substitute these with the tracked user's actual
 * data, then call this anyway as a defence-in-depth so any unsubstituted
 * placeholder still renders cleanly.
 */
const PLACEHOLDER_DEFAULTS: Record<string, string> = {
  '{{first_name}}': 'there',
  '{{last_name}}': '',
  '{{full_name}}': 'there',
  '{{email}}': '',
  '{{company}}': 'your team',
};

function substitutePlaceholdersInString(s: string, values: Record<string, string>): string {
  let out = s;
  for (const [needle, value] of Object.entries(values)) {
    out = out.split(needle).join(value);
  }
  // Collapse the doubled punctuation that often follows a stripped placeholder.
  return out.replace(/,,/g, ',').replace(/\s+,/g, ',').replace(/,\s+,/g, ',');
}

/**
 * Build the placeholder→value map for a compile. Starts from the
 * preview-safe defaults and overlays the real recipient's first name when
 * one is supplied (non-empty after trim) so the greeting renders e.g.
 * "Hi Igor," instead of the "there" fallback.
 */
function buildPlaceholderValues(recipientFirstName?: string | null): Record<string, string> {
  const trimmed = recipientFirstName?.trim();
  if (!trimmed) return PLACEHOLDER_DEFAULTS;
  return {
    ...PLACEHOLDER_DEFAULTS,
    '{{first_name}}': trimmed,
    '{{full_name}}': trimmed,
  };
}

function substitutePlaceholdersInComposition(
  c: Composition,
  values: Record<string, string> = PLACEHOLDER_DEFAULTS,
): Composition {
  const sub = (s: string): string => substitutePlaceholdersInString(s, values);
  const next: Component[] = c.components.map((comp) => {
    switch (comp.type) {
      case 'preheader':
      case 'title':
      case 'standfirst':
      case 'greeting':
      case 'ps':
        return { ...comp, text: sub(comp.text) };
      case 'body':
      case 'body_with_drop_cap':
        return { ...comp, paragraphs: comp.paragraphs.map(sub) };
      case 'bullet_list':
        return {
          ...comp,
          items: comp.items.map(sub),
          intro: comp.intro ? sub(comp.intro) : undefined,
        };
      case 'pull_quote':
        return {
          ...comp,
          quote: sub(comp.quote),
          attribution: comp.attribution ? sub(comp.attribution) : undefined,
        };
      case 'cta':
        return {
          ...comp,
          label: sub(comp.label),
        };
      case 'signature':
        return {
          ...comp,
          name: sub(comp.name),
        };
      case 'eyebrow':
      case 'hero':
      case 'footer':
        return comp;
    }
  });
  return { ...c, components: next };
}

/**
 * Inject draft body content into the composition's body-variant
 * component. The draft's bodyText (or stripped bodyHtml) is split into
 * 1–4 paragraphs and replaces the body component's existing paragraphs
 * (or items, if the body variant is bullet_list — splits on lines).
 */
function injectDraftBody(c: Composition, draft: Draft): Composition {
  const raw = draft.bodyText ?? (draft.bodyHtml ? stripHtmlToText(draft.bodyHtml) : null);
  if (!raw) return c;
  // Defense-in-depth: the LLM is instructed not to emit a salutation, but
  // strip a leading greeting line if one slips through so it doesn't
  // duplicate the composition's GreetingComponent.
  const source = stripLeadingGreeting(raw);
  if (!source) return c;

  const next: Component[] = c.components.map((comp) => {
    if (comp.type === 'body' || comp.type === 'body_with_drop_cap') {
      const paragraphs = splitParagraphs(source);
      if (paragraphs.length === 0) return comp;
      const updated: BodyComponent | BodyWithDropCapComponent = { ...comp, paragraphs };
      return updated;
    }
    if (comp.type === 'bullet_list') {
      const items = source
        .split(/\n+/)
        .map((s) => s.replace(/^[-*]\s*/, '').trim())
        .filter((s) => s.length > 0);
      return items.length > 0 ? { ...comp, items } : comp;
    }
    return comp;
  });

  return { ...c, components: next };
}

const PREHEADER_MAX_CHARS = 120;

/**
 * Override the composition's preheader (inbox-preview text) with text
 * derived from the draft itself, so the stale template default — baked
 * into `Template.slotDefaults.composition` at template-creation and never
 * language/purpose-constrained — is never shipped on a send. Prefers the
 * draft's subject; falls back to the first sentence of the body; leaves
 * the existing preheader untouched when the draft carries neither.
 *
 * Returns a new composition (immutable map, same style as injectDraftBody).
 */
function overridePreheaderFromDraft(c: Composition, draft: Draft): Composition {
  const derived = derivePreheaderText(draft);
  if (!derived) return c;

  const next: Component[] = c.components.map((comp) =>
    comp.type === 'preheader' ? { ...comp, text: derived } : comp,
  );
  return { ...c, components: next };
}

function derivePreheaderText(draft: Draft): string | null {
  const subject = draft.subject?.trim();
  if (subject) return truncate(subject, PREHEADER_MAX_CHARS);

  const body = draft.bodyText ?? (draft.bodyHtml ? stripHtmlToText(draft.bodyHtml) : null);
  const firstSentence = body ? extractFirstSentence(body) : '';
  if (firstSentence) return truncate(firstSentence, PREHEADER_MAX_CHARS);

  return null;
}

function extractFirstSentence(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const match = collapsed.match(/^.*?[.!?](?=\s|$)/);
  return (match ? match[0] : collapsed).trim();
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}

/** Salutation openers we recognise across the languages we currently send in. */
// `\b` is ASCII-only in JS, so it never matches a boundary next to a
// Cyrillic letter ("Привет,"). A lookahead for whitespace/punctuation/end
// works for both Latin and Cyrillic openers.
const GREETING_LINE_RE =
  /^(hi|hey|hello|dear|hallo|privet|привет|здравствуйте)(?=[\s,!.]|$).*?[,!.]?\s*$/iu;
const MAX_GREETING_LINE_CHARS = 40;

/**
 * Strip a leading salutation line ("Hi Igor,", "Hey there!", "Привет,")
 * from the draft body so it doesn't duplicate the composition's
 * GreetingComponent. Only the FIRST non-empty line is considered, and only
 * when it is short (≤ MAX_GREETING_LINE_CHARS) — so a real sentence that
 * happens to begin with a greeting word ("Hi everyone who signed up…") is
 * left untouched. Returns the body unchanged when no salutation is found.
 */
export function stripLeadingGreeting(text: string): string {
  const newlineIdx = text.search(/\r?\n/);
  const firstLine = (newlineIdx === -1 ? text : text.slice(0, newlineIdx)).trim();
  if (firstLine.length === 0 || firstLine.length > MAX_GREETING_LINE_CHARS) return text;
  if (!GREETING_LINE_RE.test(firstLine)) return text;
  if (newlineIdx === -1) return '';
  return text.slice(newlineIdx + 1).replace(/^\s+/, '');
}

function splitParagraphs(body: string): string[] {
  const raw = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter((p) => p.length > 0);
  if (raw.length === 0) return [];
  if (raw.length <= 4) return raw;
  // Cap at 4 — merge the trailing paragraphs.
  return [...raw.slice(0, 3), raw.slice(3).join(' ')];
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

@Injectable()
export class TemplateRendererService {
  private readonly logger = new Logger(TemplateRendererService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly composer: ComponentComposerService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Compile the project's default template using its `slot_defaults`
   * only — no draft involved. Used for onboarding test sends.
   *
   * Returns null when no default template exists for the project — the
   * caller should fall back to its own boilerplate path.
   */
  async compileDefaultForProject(
    projectId: string,
    footer?: FooterData,
  ): Promise<{ html: string; text: string; subject: string } | null> {
    const defaultTemplate = await this.prisma.template.findFirst({
      where: { projectId, isDefault: true },
    });
    if (!defaultTemplate) return null;

    const composition = this.resolveComposition(
      defaultTemplate.slotDefaults as Record<string, unknown> | null,
      defaultTemplate.name,
    );
    const tokens = defaultTemplate.brandSnapshot as unknown as DesignTokens;
    const subject = this.resolveSubject(
      defaultTemplate.slotDefaults as Record<string, unknown> | null,
    );

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { homepageUrl: true },
    });
    const homepageUrl = project?.homepageUrl ?? null;

    const withPlaceholders = substitutePlaceholdersInComposition(composition);
    const final = rewriteCompositionCtaUrls(withPlaceholders, homepageUrl, () => {
      throw new TemplateCompileError('unresolvable_cta_url', {
        projectId,
        templateId: defaultTemplate.id,
      });
    });
    const { html, text } = this.composer.render(final, tokens, footer);
    return { html, text, subject };
  }

  /**
   * Compile a draft into { html, text } using the project's Template
   * hierarchy. Returns null when the project has no default template
   * AND the EMAIL_RENDERER_USE_TEMPLATES flag is off — the caller
   * falls back to legacy bodyHtml/bodyText.
   *
   * Throws TemplateCompileError BEFORE any DB transaction (FAIL-CLOSED).
   */
  async compileDraft(
    draft: Draft,
    footer?: FooterData,
    recipientFirstName?: string | null,
  ): Promise<{ html: string; text: string } | null> {
    const useTemplates = this.config.get('EMAIL_RENDERER_USE_TEMPLATES', { infer: true });

    const template = draft.templateId
      ? await this.prisma.template.findUnique({ where: { id: draft.templateId } })
      : await this.prisma.template.findFirst({
          where: { projectId: draft.projectId, isDefault: true },
        });

    if (!template) {
      if (draft.templateId) {
        throw new TemplateCompileError('skeleton_name_unparseable', {
          reason: 'template_not_found',
          templateId: draft.templateId,
        });
      }
      if (useTemplates) {
        throw new TemplateCompileError('no_default_template', { projectId: draft.projectId });
      }
      return null;
    }

    const composition = this.resolveComposition(
      template.slotDefaults as Record<string, unknown> | null,
      template.name,
    );
    const tokens = template.brandSnapshot as unknown as DesignTokens;

    // Merge draft.templateSlots overrides if present (only `composition`
    // overrides supported in v2; legacy slot keys are ignored).
    const draftOverride = (draft.templateSlots ?? {}) as Record<string, unknown>;
    const composedWithOverrides = mergeCompositionOverride(composition, draftOverride);

    // Inject draft body content into the body component if the draft has
    // its own bodyText/bodyHtml.
    const composedWithBody = injectDraftBody(composedWithOverrides, draft);

    // Override the preheader from the draft's own content so the stale
    // template default (e.g. a Russian winback preheader baked into
    // slot_defaults) never ships on an unrelated English send.
    const composedWithPreheader = overridePreheaderFromDraft(composedWithBody, draft);

    const withPlaceholders = substitutePlaceholdersInComposition(
      composedWithPreheader,
      buildPlaceholderValues(recipientFirstName),
    );

    // Resolve CTA urls against the project's homepageUrl (ground truth).
    // This runs BEFORE composer.render so a bad url throws TemplateCompileError
    // before any DB transaction is opened — FAIL-CLOSED invariant preserved.
    const project = await this.prisma.project.findUnique({
      where: { id: draft.projectId },
      select: { homepageUrl: true },
    });
    const homepageUrl = project?.homepageUrl ?? null;
    const final = rewriteCompositionCtaUrls(withPlaceholders, homepageUrl, () => {
      throw new TemplateCompileError('unresolvable_cta_url', {
        projectId: draft.projectId,
        templateId: template.id,
      });
    });

    this.logger.debug(
      { projectId: draft.projectId, templateId: template.id, vibe: final.vibe },
      'compiling draft via component pipeline',
    );

    return this.composer.render(final, tokens, footer);
  }

  /**
   * Pull a Composition out of the slot_defaults JSON. Prefers the
   * `composition` field; falls back to legacy slot fields with a
   * warn-log so the backfill follow-up stays visible.
   */
  private resolveComposition(
    slotDefaults: Record<string, unknown> | null,
    templateName: string,
  ): Composition {
    const sd = slotDefaults ?? {};
    if (sd.composition && typeof sd.composition === 'object') {
      return sd.composition as Composition;
    }
    this.logger.warn(
      { templateName },
      'TemplateRenderer: legacy slot_defaults — converting to composition at runtime; backfill required',
    );
    return legacyToComposition(sd, vibeFromLegacy(templateName));
  }

  private resolveSubject(slotDefaults: Record<string, unknown> | null): string {
    const sd = slotDefaults ?? {};
    const samples = sd.subjectSamples as string[] | undefined;
    if (Array.isArray(samples) && samples.length > 0) return samples[0];
    if (typeof sd.subject === 'string' && sd.subject.length > 0) return sd.subject;
    return 'Sample email';
  }
}

/**
 * Apply draft-level overrides to the composition. v2 supports a single
 * override shape: `{ composition: Composition }` — the entire
 * composition is replaced. Anything else (including the legacy slot
 * key/value shape) is ignored to avoid silently mixing pipelines.
 */
function mergeCompositionOverride(
  base: Composition,
  override: Record<string, unknown>,
): Composition {
  if (override.composition && typeof override.composition === 'object') {
    return override.composition as Composition;
  }
  return base;
}
