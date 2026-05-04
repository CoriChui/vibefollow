/**
 * TemplatesModule — MJML skeleton compilation pipeline.
 *
 * Provides:
 *   MjmlCompilerService — synchronous MJML compile (no DB, no network).
 *
 * Subsequent tasks (pre-generation-service, renderer-cutover-and-backfill)
 * will add TemplateGeneratorService, SlotFillerService, TemplateRendererService,
 * and TemplatesController to this module.
 */

import { Module } from '@nestjs/common';
import { MjmlCompilerService } from './mjml-compiler.service.js';

@Module({
  providers: [MjmlCompilerService],
  exports: [MjmlCompilerService],
})
export class TemplatesModule {}
