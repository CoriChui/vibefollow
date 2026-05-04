/**
 * TemplateRendererService — compiles a Draft into { html, text } using the
 * project's persisted Template + TemplateVersion hierarchy.
 *
 * Resolution logic (controlled by EMAIL_RENDERER_USE_TEMPLATES flag):
 *
 *  1. draft.templateId set → load Template + latest TemplateVersion.
 *     Merge slotDefaults (JSON) with draft.templateSlots (JSON, may be null).
 *     Draft values win. Parse skeletonName from template.name (format: {vibe}-{skeleton}-v1).
 *     Build tokens from template.brandSnapshot. Compile → { html, text }.
 *
 *  2. draft.templateId null → find project's default Template.
 *     If found: inject draft body content into bodyParagraphs slot. Compile.
 *     If not found AND flag=true: throw TemplateCompileError('no_default_template').
 *     If not found AND flag=false: return null (caller falls back to legacy bodyHtml/bodyText).
 *
 * FAIL-CLOSED invariant:
 *  compileDraft() throws TemplateCompileError BEFORE any DB tx is opened.
 *  All DB reads are done before the caller opens a transaction.
 *
 * Note: compileDraft() is async because of DB reads, but no DB writes happen here.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Draft } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { MjmlCompilerService, type SlotMap } from './mjml-compiler.service.js';
import { TemplateCompileError } from './template-compile-error.js';
import type { DesignTokens } from './vibe-translations.js';
import type { SkeletonName } from './skeletons/skeleton-registry.js';

// ---------------------------------------------------------------------------
// Inline strip-HTML for body text extraction (no extra dep)
// ---------------------------------------------------------------------------

function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Split a body string (text or stripped HTML) into 2–4 paragraphs suitable
 * for the bodyParagraphs slot array.
 */
function splitBodyParagraphs(body: string): string[] {
  // Split on blank lines or line breaks between sentences.
  const raw = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter((p) => p.length > 0);

  if (raw.length === 0) return [''];
  if (raw.length <= 4) return raw;
  // Merge trailing paragraphs to cap at 4.
  return [...raw.slice(0, 3), raw.slice(3).join(' ')];
}

/**
 * Parse the skeleton name out of a template name formatted as "{vibe}-{skeleton}-v{N}".
 * e.g. "branded_card-branded-card-v1" → "branded-card"
 *      "plain-plain-v1"               → "plain"
 *      "minimal-minimal-v1"           → "minimal"
 *      "editorial-editorial-v1"       → "editorial"
 */
function parseSkeletonName(templateName: string): SkeletonName {
  // Template names are stored as "{vibe}-{skeleton}-v{n}".
  // Vibe is one of: minimal, branded_card, editorial, plain.
  // Remove the trailing "-v{n}" version suffix first.
  const withoutVersion = templateName.replace(/-v\d+$/, '');

  // Known vibes (with their prefix including trailing dash):
  const vibesPrefixes = ['branded_card-', 'editorial-', 'minimal-', 'plain-'];
  for (const prefix of vibesPrefixes) {
    if (withoutVersion.startsWith(prefix)) {
      const skeleton = withoutVersion.slice(prefix.length) as SkeletonName;
      // Validate it's a known skeleton name.
      const knownSkeletons: SkeletonName[] = ['minimal', 'branded-card', 'editorial', 'plain'];
      if (knownSkeletons.includes(skeleton)) {
        return skeleton;
      }
    }
  }

  throw new TemplateCompileError('skeleton_name_unparseable', { templateName });
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class TemplateRendererService {
  private readonly logger = new Logger(TemplateRendererService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mjmlCompiler: MjmlCompilerService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Compile a draft into { html, text } using the project's Template hierarchy.
   *
   * Returns null when:
   *  - No default Template exists for the project AND the flag is off.
   *  - In that case the caller (SendOrchestrator) falls back to legacy bodyHtml/bodyText.
   *
   * Throws TemplateCompileError BEFORE any DB transaction (FAIL-CLOSED).
   */
  async compileDraft(draft: Draft): Promise<{ html: string; text: string } | null> {
    const useTemplates = this.config.get('EMAIL_RENDERER_USE_TEMPLATES', { infer: true });

    // ── Path 1: draft has an explicit templateId ───────────────────────────
    if (draft.templateId) {
      return this.compileFromExplicitTemplate(draft);
    }

    // ── Path 2: resolve project's default template ─────────────────────────
    const defaultTemplate = await this.prisma.template.findFirst({
      where: { projectId: draft.projectId, isDefault: true },
    });

    if (!defaultTemplate) {
      if (useTemplates) {
        throw new TemplateCompileError('no_default_template', { projectId: draft.projectId });
      }
      // Flag is off: return null so caller falls back to legacy path.
      return null;
    }

    // Load latest TemplateVersion for the default template.
    const version = await this.prisma.templateVersion.findFirst({
      where: { templateId: defaultTemplate.id },
      orderBy: { version: 'desc' },
    });

    this.logger.debug(
      { projectId: draft.projectId, templateId: defaultTemplate.id, hasVersion: !!version },
      'compiling draft from default template',
    );

    const skeletonName = parseSkeletonName(defaultTemplate.name);
    const tokens = defaultTemplate.brandSnapshot as unknown as DesignTokens;

    // Use slotDefaults as base, then inject draft body content.
    const baseSlots = (defaultTemplate.slotDefaults ?? {}) as Record<string, unknown>;

    // Extract body content from draft.
    const bodySource = draft.bodyText ?? (draft.bodyHtml ? stripHtmlToText(draft.bodyHtml) : '');
    const bodyParagraphs = splitBodyParagraphs(bodySource);

    const slots: SlotMap = {
      ...(baseSlots as SlotMap),
      // Inject draft-specific content — draft wins over slotDefaults.
      subject: draft.subject ?? (baseSlots['subject'] as string | undefined),
      body_paragraphs:
        bodyParagraphs.length > 0
          ? bodyParagraphs
          : (baseSlots['body_paragraphs'] as string[] | undefined),
    };

    // TemplateCompileError thrown synchronously inside compile() — FAIL-CLOSED.
    return this.mjmlCompiler.compile(skeletonName, slots, tokens);
  }

  // ---------------------------------------------------------------------------
  // Private: compile from an explicitly-linked template
  // ---------------------------------------------------------------------------

  private async compileFromExplicitTemplate(draft: Draft): Promise<{ html: string; text: string }> {
    const template = await this.prisma.template.findUnique({
      where: { id: draft.templateId! },
    });

    if (!template) {
      throw new TemplateCompileError('skeleton_name_unparseable', {
        reason: 'template_not_found',
        templateId: draft.templateId,
      });
    }

    // Load latest TemplateVersion.
    await this.prisma.templateVersion.findFirst({
      where: { templateId: template.id },
      orderBy: { version: 'desc' },
    });

    const skeletonName = parseSkeletonName(template.name);
    const tokens = template.brandSnapshot as unknown as DesignTokens;

    // Merge slotDefaults with draft.templateSlots — draft values win.
    const baseSlots = (template.slotDefaults ?? {}) as Record<string, unknown>;
    const draftSlots = (draft.templateSlots ?? {}) as Record<string, unknown>;
    const slots: SlotMap = {
      ...(baseSlots as SlotMap),
      ...(draftSlots as SlotMap),
    };

    this.logger.debug(
      { projectId: draft.projectId, templateId: template.id, skeletonName },
      'compiling draft from explicit template',
    );

    // TemplateCompileError thrown synchronously inside compile() — FAIL-CLOSED.
    return this.mjmlCompiler.compile(skeletonName, slots, tokens);
  }
}
