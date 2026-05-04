/**
 * TemplatesModule — MJML skeleton compilation pipeline + pre-generation service.
 *
 * Provides:
 *   MjmlCompilerService        — synchronous MJML compile (no DB, no network).
 *   SlotFillerService          — Haiku-driven slot generation with cost tracking.
 *   TemplateGeneratorService   — orchestrates per-project pre-generation.
 *   TemplatePregenerateProcessor — BullMQ worker for the Template-Pregenerate queue.
 *   TemplatesController        — CRUD endpoints (list, preview, regenerate).
 *
 * Subsequent task (renderer-cutover-and-backfill) will add TemplateRendererService
 * and TemplatesService (setDefault) to this module.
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
    TemplatePregenerateProcessor,
  ],
  controllers: [TemplatesController],
  exports: [MjmlCompilerService, TemplateGeneratorService],
})
export class TemplatesModule {}
