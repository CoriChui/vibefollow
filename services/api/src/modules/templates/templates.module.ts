/**
 * TemplatesModule — MJML skeleton compilation pipeline + pre-generation service.
 *
 * Provides:
 *   MjmlCompilerService          — synchronous MJML compile (no DB, no network).
 *   SlotFillerService            — Haiku-driven slot generation with cost tracking.
 *   TemplateGeneratorService     — orchestrates per-project pre-generation.
 *   TemplatePatchService         — propose/apply/revert template patches.
 *   TemplatePregenerateProcessor — BullMQ worker for the Template-Pregenerate queue.
 *   TemplatesController          — CRUD endpoints (list, preview, regenerate).
 *   TemplateRendererService      — compiles Draft → { html, text } from Template hierarchy.
 *   TemplatesService             — business-logic operations (setDefault).
 *   TemplateBackfillService      — seeds plain default Templates for legacy projects.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AiEngineModule } from '../ai-engine/index.js';
import { BrandProfileModule } from '../brand-profile/index.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { MjmlCompilerService } from './mjml-compiler.service.js';
import { SlotFillerService } from './slot-filler.service.js';
import { TemplateGeneratorService } from './template-generator.service.js';
import { TemplatePregenerateProcessor } from './template-pregenerate.processor.js';
import { TemplatesController } from './templates.controller.js';
import { TemplateRendererService } from './template-renderer.service.js';
import { TemplatesService } from './templates.service.js';
import { TemplateBackfillService } from './backfill.js';
import { TemplatePatchService } from './template-patch.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.TemplatePregenerate }),
    AiEngineModule,
    BrandProfileModule,
    ProjectsModule,
  ],
  providers: [
    MjmlCompilerService,
    SlotFillerService,
    TemplateGeneratorService,
    TemplatePatchService,
    TemplatePregenerateProcessor,
    TemplateRendererService,
    TemplatesService,
    TemplateBackfillService,
  ],
  controllers: [TemplatesController],
  exports: [
    MjmlCompilerService,
    TemplateGeneratorService,
    TemplatePatchService,
    TemplateRendererService,
    TemplatesService,
    TemplateBackfillService,
  ],
})
export class TemplatesModule {}
