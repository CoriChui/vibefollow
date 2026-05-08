/**
 * ComponentPatchService — application-layer service for editing a
 * Template's persisted Composition. v2 replacement for the legacy
 * TemplatePatchService (vibe phrase translation + style-edit DSL).
 *
 * Surface (each writer creates exactly one new TemplateVersion):
 *   listComponents(opts)    — read-only, returns the head composition.
 *   preview(opts)           — applies a mutator in memory, composes
 *                             before/after HTML, persists nothing.
 *   setComponentSlot(opts)  — patches slot data on one component.
 *   setComponentStyle(opts) — replaces or merges styleOverrides on one
 *                             component.
 *   addComponent(opts)      — adds an optional component (vibe-checked).
 *   removeComponent(opts)   — removes an optional component.
 *
 * Invariants:
 *   - TemplateVersion is APPEND-ONLY — no UPDATE on existing rows.
 *   - Every write runs validateComposition; rejection ⇒ BadRequestException
 *     with the failing error code(s).
 *   - Concurrency guard: head version id must match the value loaded at
 *     the start of the mutation; race ⇒ ConflictException.
 *   - AgentAction emission lives in the chat-tool layer (task #38),
 *     NOT here.
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type TemplateEditKind } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { ProjectsService } from '../../projects/projects.service.js';
import { ComponentComposerService, type FooterData } from './mjml-composer.service.js';
import { validateComposition, VIBE_REGISTRY, canonicalOrderForVibe } from './registry.js';
import type { Component, ComponentStyleOverrides, ComponentType, Composition } from './types.js';
import { isBodyVariant } from './types.js';
import type { DesignTokens } from '../vibe-translations.js';

// ── Public types ─────────────────────────────────────────────────────────────

export interface PatchResult {
  templateId: string;
  newVersionId: string;
  parentVersionId: string;
  composition: Composition;
}

export interface PreviewResult {
  beforeHtml: string;
  afterHtml: string;
  beforeText: string;
  afterText: string;
  composition: Composition;
}

/**
 * Slot patch — partial component data scoped to a single component type.
 * Caller passes the same type as the matched component; mismatched types
 * raise BadRequestException.
 */
export type SlotPatch =
  | { type: 'preheader'; text?: string }
  | {
      type: 'eyebrow';
      variant?: 'label' | 'logo' | 'brand_name';
      label?: string;
      logoUrl?: string;
      logoAlt?: string;
      brandName?: string;
    }
  | { type: 'title'; text?: string }
  | { type: 'standfirst'; text?: string }
  | { type: 'hero'; imageUrl?: string; alt?: string; linkUrl?: string }
  | { type: 'greeting'; text?: string }
  | { type: 'body'; paragraphs?: string[] }
  | { type: 'body_with_drop_cap'; paragraphs?: string[] }
  | { type: 'bullet_list'; items?: string[]; intro?: string }
  | { type: 'pull_quote'; quote?: string; attribution?: string }
  | {
      type: 'cta';
      variant?: 'button' | 'link';
      label?: string;
      url?: string;
      secondaryLink?: { label: string; url: string } | null;
    }
  | { type: 'signature'; name?: string; role?: string; photoUrl?: string }
  | { type: 'ps'; text?: string }
  | { type: 'footer' };

export interface AddComponentSpec {
  type: ComponentType;
  /** Slot data minus the auto-generated id + type. */
  data?: Record<string, unknown>;
}

// ── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class ComponentPatchService {
  private readonly logger = new Logger(ComponentPatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly composer: ComponentComposerService,
  ) {}

  // ── List ──────────────────────────────────────────────────────────────────

  async listComponents(opts: {
    projectId: string;
    templateId: string;
    founderId: string;
  }): Promise<{ composition: Composition; headVersionId: string }> {
    await this.projects.getOwned(opts.founderId, opts.projectId);
    const { template, headVersion } = await this.loadTemplateAndHead(opts);
    return {
      composition: this.compositionFrom(template, headVersion),
      headVersionId: headVersion.id,
    };
  }

  // ── Preview ───────────────────────────────────────────────────────────────

  async preview(opts: {
    projectId: string;
    templateId: string;
    founderId: string;
    mutate: (current: Composition) => Composition;
    footer?: FooterData;
  }): Promise<PreviewResult> {
    await this.projects.getOwned(opts.founderId, opts.projectId);
    const { template, headVersion } = await this.loadTemplateAndHead(opts);
    const tokens = template.brandSnapshot as DesignTokens;
    const before = this.compositionFrom(template, headVersion);
    const after = opts.mutate(before);

    const validation = validateComposition(after);
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_composition',
        errors: validation.errors,
      });
    }

    const beforeRender = this.composer.render(before, tokens, opts.footer);
    const afterRender = this.composer.render(after, tokens, opts.footer);
    return {
      beforeHtml: beforeRender.html,
      beforeText: beforeRender.text,
      afterHtml: afterRender.html,
      afterText: afterRender.text,
      composition: after,
    };
  }

  // ── setComponentSlot ──────────────────────────────────────────────────────

  async setComponentSlot(opts: {
    projectId: string;
    templateId: string;
    componentId: string;
    founderId: string;
    patch: SlotPatch;
  }): Promise<PatchResult> {
    return this.applyMutation(opts, 'slot_patch', (current) =>
      mapComponent(current, opts.componentId, (c) => mergeSlotPatch(c, opts.patch)),
    );
  }

  // ── setComponentStyle ─────────────────────────────────────────────────────

  async setComponentStyle(opts: {
    projectId: string;
    templateId: string;
    componentId: string;
    founderId: string;
    overrides: ComponentStyleOverrides;
    /** When true, merge with existing overrides (default). When false, replace. */
    merge?: boolean;
  }): Promise<PatchResult> {
    const merge = opts.merge ?? true;
    return this.applyMutation(opts, 'slot_patch', (current) =>
      mapComponent(current, opts.componentId, (c) => ({
        ...c,
        styleOverrides: merge ? { ...(c.styleOverrides ?? {}), ...opts.overrides } : opts.overrides,
      })),
    );
  }

  // ── addComponent ──────────────────────────────────────────────────────────

  async addComponent(opts: {
    projectId: string;
    templateId: string;
    founderId: string;
    spec: AddComponentSpec;
  }): Promise<PatchResult> {
    return this.applyMutation(opts, 'slot_patch', (current) => {
      const built = buildComponent(opts.spec);
      // Vibe-allowlist gate is in validateComposition; here we just ensure
      // the new component goes in canonical position so the order check
      // passes without asking the caller to do the math.
      const inserted = insertInCanonicalOrder(current, built);
      return inserted;
    });
  }

  // ── removeComponent ───────────────────────────────────────────────────────

  async removeComponent(opts: {
    projectId: string;
    templateId: string;
    componentId: string;
    founderId: string;
  }): Promise<PatchResult> {
    return this.applyMutation(opts, 'slot_patch', (current) => {
      const target = current.components.find((c) => c.id === opts.componentId);
      if (!target) {
        throw new NotFoundException({
          code: 'component_not_found',
          message: `Component ${opts.componentId} not found in template ${opts.templateId}`,
        });
      }
      const spec = VIBE_REGISTRY[current.vibe];
      if (spec.required.includes(target.type)) {
        throw new BadRequestException({
          code: 'cannot_remove_required',
          message: `Cannot remove required component "${target.type}" from vibe "${current.vibe}".`,
        });
      }
      // Body variants are required (one of the bodyVariants set must remain).
      if (isBodyVariant(target)) {
        throw new BadRequestException({
          code: 'cannot_remove_required',
          message: 'A body component is required; replace via setComponentSlot instead.',
        });
      }
      return {
        ...current,
        components: current.components.filter((c) => c.id !== opts.componentId),
      };
    });
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * Apply a mutation transactionally with a head-version concurrency
   * guard. Validates the new composition, writes a new TemplateVersion,
   * updates the Template's denormalised head fields.
   */
  private async applyMutation(
    opts: {
      projectId: string;
      templateId: string;
      founderId: string;
    },
    editKind: TemplateEditKind,
    mutate: (c: Composition) => Composition,
  ): Promise<PatchResult> {
    await this.projects.getOwned(opts.founderId, opts.projectId);
    const { template, headVersion } = await this.loadTemplateAndHead(opts);
    const before = this.compositionFrom(template, headVersion);
    const after = mutate(before);

    const validation = validateComposition(after);
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_composition',
        errors: validation.errors,
      });
    }

    const tokens = template.brandSnapshot as DesignTokens;
    const subjectSamples = ((template.slotDefaults as Record<string, unknown> | null)
      ?.subjectSamples ?? []) as string[];

    const slotDefaults = {
      composition: after,
      subjectSamples,
    } as unknown as Prisma.InputJsonValue;
    const snapshot = {
      composition: after,
      designTokens: tokens,
      subjectSamples,
      brandProfileId: template.brandProfileId ?? undefined,
    } as unknown as Prisma.InputJsonValue;

    const result = await this.prisma.$transaction(async (tx) => {
      const headInTx = await tx.templateVersion.findFirst({
        where: { templateId: opts.templateId },
        orderBy: { version: 'desc' },
      });
      if (!headInTx || headInTx.id !== headVersion.id) {
        throw new ConflictException({
          code: 'template_version_changed',
          message: 'Template was modified concurrently — retry',
        });
      }

      const newVersion = await tx.templateVersion.create({
        data: {
          templateId: opts.templateId,
          version: headInTx.version + 1,
          parentVersionId: headVersion.id,
          createdById: opts.founderId,
          snapshot,
        },
      });

      await tx.templateEdit.create({
        data: {
          templateId: opts.templateId,
          versionId: newVersion.id,
          parentVersionId: headVersion.id,
          founderId: opts.founderId,
          kind: editKind,
          patchJson: { mutation: 'composition_replace' },
          rationale: null,
        },
      });

      await tx.template.update({
        where: { id: opts.templateId },
        data: {
          brandSnapshot: tokens,
          slotDefaults,
        },
      });

      return { newVersionId: newVersion.id };
    });

    this.logger.log(
      { templateId: opts.templateId, newVersionId: result.newVersionId, editKind },
      'component patch applied',
    );

    return {
      templateId: opts.templateId,
      newVersionId: result.newVersionId,
      parentVersionId: headVersion.id,
      composition: after,
    };
  }

  /**
   * Load the Template + its head TemplateVersion. Throws NotFound when
   * either is missing; throws when the head has no composition (legacy
   * row that hasn't been backfilled — caller shouldn't reach here in
   * production once the backfill ships, but the renderer's runtime
   * legacyToComposition fallback covers reads).
   */
  private async loadTemplateAndHead(opts: { templateId: string; projectId: string }): Promise<{
    template: {
      id: string;
      projectId: string;
      brandSnapshot: unknown;
      brandProfileId: string | null;
      slotDefaults: unknown;
    };
    headVersion: { id: string; version: number; snapshot: unknown };
  }> {
    const template = await this.prisma.template.findFirst({
      where: { id: opts.templateId, projectId: opts.projectId },
    });
    if (!template) {
      throw new NotFoundException({
        code: 'template_not_found',
        message: `Template ${opts.templateId} not found`,
      });
    }
    const headVersion = await this.prisma.templateVersion.findFirst({
      where: { templateId: opts.templateId },
      orderBy: { version: 'desc' },
    });
    if (!headVersion) {
      throw new NotFoundException({
        code: 'template_not_found',
        message: `Template ${opts.templateId} has no versions`,
      });
    }
    return { template, headVersion };
  }

  private compositionFrom(
    template: { slotDefaults: unknown },
    headVersion: { snapshot: unknown },
  ): Composition {
    const fromSlot = (template.slotDefaults as Record<string, unknown> | null)?.composition;
    if (fromSlot && typeof fromSlot === 'object') return fromSlot as Composition;
    const fromSnap = (headVersion.snapshot as Record<string, unknown> | null)?.composition;
    if (fromSnap && typeof fromSnap === 'object') return fromSnap as Composition;
    throw new BadRequestException({
      code: 'no_composition',
      message: 'Template has no composition; backfill required',
    });
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function mapComponent(
  current: Composition,
  componentId: string,
  fn: (c: Component) => Component,
): Composition {
  const found = current.components.find((c) => c.id === componentId);
  if (!found) {
    throw new NotFoundException({
      code: 'component_not_found',
      message: `Component ${componentId} not found`,
    });
  }
  return {
    ...current,
    components: current.components.map((c) => (c.id === componentId ? fn(c) : c)),
  };
}

function mergeSlotPatch(c: Component, patch: SlotPatch): Component {
  if (c.type !== patch.type) {
    throw new BadRequestException({
      code: 'slot_patch_type_mismatch',
      message: `Slot patch type "${patch.type}" does not match component type "${c.type}".`,
    });
  }
  // Type-safe merge — both `c` and `patch` share `type`, so spreading the
  // patch into `c` only touches that variant's slot fields.
  return { ...c, ...patch } as Component;
}

function buildComponent(spec: AddComponentSpec): Component {
  const id = randomUUID();
  const base = { id, type: spec.type } as Component;
  if (!spec.data) return withTypeDefaults(base);
  return withTypeDefaults({ ...base, ...spec.data });
}

/**
 * Fill in mandatory fields with safe placeholders so a freshly added
 * component passes the empty-required-slot validator. The caller's
 * subsequent setComponentSlot fills in real values.
 */
function withTypeDefaults(c: Component): Component {
  switch (c.type) {
    case 'preheader':
      return { ...c, text: c.text ?? 'A note from us' };
    case 'eyebrow':
      return {
        ...c,
        variant: c.variant ?? 'label',
        label: c.label ?? (c.variant === 'label' || !c.variant ? 'KICKER' : c.label),
      };
    case 'title':
      return { ...c, text: c.text ?? 'Headline' };
    case 'standfirst':
      return { ...c, text: c.text ?? 'A short italic dek goes here.' };
    case 'hero':
      return { ...c, imageUrl: c.imageUrl ?? '', alt: c.alt ?? '' };
    case 'greeting':
      return { ...c, text: c.text ?? 'Hi {{first_name}},' };
    case 'body':
    case 'body_with_drop_cap':
      return { ...c, paragraphs: c.paragraphs ?? ['Replace with your message.'] };
    case 'bullet_list':
      return { ...c, items: c.items ?? ['Replace with a bullet point.'] };
    case 'pull_quote':
      return { ...c, quote: c.quote ?? 'A pull quote.' };
    case 'cta':
      return {
        ...c,
        variant: c.variant ?? 'button',
        label: c.label ?? 'Continue',
        url: c.url ?? '#',
      };
    case 'signature':
      return { ...c, name: c.name ?? 'The team' };
    case 'ps':
      return { ...c, text: c.text ?? 'Ping me with questions.' };
    case 'footer':
      return c;
  }
}

function insertInCanonicalOrder(current: Composition, newComp: Component): Composition {
  const order = canonicalOrderForVibe(current.vibe);
  const idx = order.indexOf(newComp.type);
  // Insert at the correct canonical position; if the type isn't in the
  // vibe's allowlist the validator will reject it next.
  const result: Component[] = [];
  let inserted = false;
  for (const c of current.components) {
    const cIdx = order.indexOf(c.type);
    if (!inserted && idx !== -1 && cIdx > idx) {
      result.push(newComp);
      inserted = true;
    }
    result.push(c);
  }
  if (!inserted) result.push(newComp);
  return { ...current, components: result };
}

// ── Local UUID helper (avoid leaking node:crypto throughout tests) ──────────

import { randomUUID } from 'node:crypto';
