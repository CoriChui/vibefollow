/**
 * CompositionController — direct-edit REST surface for a template's
 * Composition. Wraps ComponentPatchService for founders editing
 * outside the chat flow (e.g. the Templates page sidebar).
 *
 * No confirmation tokens are required at this layer — the founder is
 * the actor; the chat-tool layer is the path where confirmation tokens
 * mediate AI-driven mutations.
 *
 * Routes (all JWT-guarded; ownership enforced by ProjectsService.getOwned
 * inside ComponentPatchService):
 *
 *   GET    /api/projects/:projectId/templates/:templateId/composition
 *   POST   /api/projects/:projectId/templates/:templateId/composition/components
 *   PATCH  /api/projects/:projectId/templates/:templateId/composition/components/:componentId
 *   DELETE /api/projects/:projectId/templates/:templateId/composition/components/:componentId
 */

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import {
  ComponentPatchService,
  type AddComponentSpec,
  type SlotPatch,
} from './components/component-patch.service.js';
import type { Composition } from './components/types.js';

// ── Request body schemas ─────────────────────────────────────────────────────
//
// Loose at the controller boundary; the patch service runs the strict
// validator (validateComposition) after applying the mutation. Anything
// the validator rejects surfaces as 400 with the typed error code list.

const AddComponentBody = z.object({
  type: z.enum(['eyebrow', 'title', 'standfirst', 'hero', 'pull_quote', 'ps']),
  data: z.record(z.unknown()).optional(),
});

const PatchComponentBody = z
  .object({
    slot: z
      .object({
        type: z.string(),
      })
      .passthrough()
      .optional(),
    style: z
      .object({
        overrides: z.record(z.unknown()),
        merge: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((v) => Boolean(v.slot) !== Boolean(v.style), {
    message: 'Body must contain exactly one of {slot, style}',
  });

@Controller('projects/:projectId/templates/:templateId/composition')
export class CompositionController {
  constructor(private readonly componentPatch: ComponentPatchService) {}

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<{ data: { composition: Composition; headVersionId: string } }> {
    const result = await this.componentPatch.listComponents({
      projectId,
      templateId,
      founderId: founder.id,
    });
    return { data: result };
  }

  @Post('components')
  @HttpCode(201)
  async addComponent(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() body: unknown,
  ): Promise<{
    data: { templateId: string; newVersionId: string; composition: Composition };
  }> {
    const parsed = AddComponentBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_body',
        errors: parsed.error.issues,
      });
    }
    const spec: AddComponentSpec = parsed.data;
    const result = await this.componentPatch.addComponent({
      projectId,
      templateId,
      founderId: founder.id,
      spec,
    });
    return {
      data: {
        templateId: result.templateId,
        newVersionId: result.newVersionId,
        composition: result.composition,
      },
    };
  }

  @Patch('components/:componentId')
  async patchComponent(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Param('componentId') componentId: string,
    @Body() body: unknown,
  ): Promise<{
    data: { templateId: string; newVersionId: string; composition: Composition };
  }> {
    const parsed = PatchComponentBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_body',
        errors: parsed.error.issues,
      });
    }
    if (parsed.data.slot) {
      const slotPatch = parsed.data.slot as unknown as SlotPatch;
      const result = await this.componentPatch.setComponentSlot({
        projectId,
        templateId,
        componentId,
        founderId: founder.id,
        patch: slotPatch,
      });
      return {
        data: {
          templateId: result.templateId,
          newVersionId: result.newVersionId,
          composition: result.composition,
        },
      };
    }
    // style branch (refine() guarantees one of slot/style is set)
    const { overrides, merge } = parsed.data.style!;
    const result = await this.componentPatch.setComponentStyle({
      projectId,
      templateId,
      componentId,
      founderId: founder.id,
      overrides: overrides,
      merge,
    });
    return {
      data: {
        templateId: result.templateId,
        newVersionId: result.newVersionId,
        composition: result.composition,
      },
    };
  }

  @Delete('components/:componentId')
  @HttpCode(200)
  async removeComponent(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Param('componentId') componentId: string,
  ): Promise<{
    data: { templateId: string; newVersionId: string; composition: Composition };
  }> {
    const result = await this.componentPatch.removeComponent({
      projectId,
      templateId,
      componentId,
      founderId: founder.id,
    });
    return {
      data: {
        templateId: result.templateId,
        newVersionId: result.newVersionId,
        composition: result.composition,
      },
    };
  }
}
