/**
 * TemplatesModule — v2 component pipeline.
 *
 * Provides:
 *   ComponentComposerService     — Composition → MJML → { html, text }.
 *   ComponentDataGenerator       — Haiku-driven slot text generator.
 *   ComponentPatchService        — typed component-level mutations
 *                                  (set_slot / set_style / add / remove).
 *   TemplateGeneratorService     — orchestrates per-project pre-generation.
 *   TemplatePregenerateProcessor — BullMQ worker for Template-Pregenerate queue.
 *   TemplatesController          — CRUD endpoints (list, preview, regenerate).
 *   TemplateRendererService      — compiles Draft → { html, text } via composer.
 *   TemplatesService             — business-logic operations (setDefault).
 *   TemplateBackfillService      — seeds plain default Templates for legacy projects.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AiEngineModule } from '../ai-engine/index.js';
import { BrandProfileModule } from '../brand-profile/index.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { TemplateGeneratorService } from './template-generator.service.js';
import { TemplatePregenerateProcessor } from './template-pregenerate.processor.js';
import { TemplatesController } from './templates.controller.js';
import { CompositionController } from './composition.controller.js';
import { TemplateRendererService } from './template-renderer.service.js';
import { TemplatesService } from './templates.service.js';
import { TemplateBackfillService } from './backfill.js';
import { ComponentComposerService } from './components/mjml-composer.service.js';
import { ComponentDataGenerator } from './components/component-data-generator.service.js';
import { ComponentPatchService } from './components/component-patch.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.TemplatePregenerate }),
    AiEngineModule,
    BrandProfileModule,
    ProjectsModule,
    SettingsModule,
  ],
  providers: [
    ComponentComposerService,
    ComponentDataGenerator,
    ComponentPatchService,
    TemplateGeneratorService,
    TemplatePregenerateProcessor,
    TemplateRendererService,
    TemplatesService,
    TemplateBackfillService,
  ],
  controllers: [TemplatesController, CompositionController],
  exports: [
    ComponentComposerService,
    ComponentDataGenerator,
    ComponentPatchService,
    TemplateGeneratorService,
    TemplateRendererService,
    TemplatesService,
    TemplateBackfillService,
  ],
})
export class TemplatesModule {}
