/**
 * ImportsModule — founder-facing CSV import surface.
 *
 *   Controller: REST endpoints under /api/projects/:projectId/imports
 *   Service:    job lifecycle (create, get, confirm, cancel, errors)
 *   Mapper:     Claude Haiku column-mapper service
 *   Processor:  BullMQ worker that runs the import to completion
 *
 * The Anthropic client comes from AiEngineModule. We reuse the same
 * provider pattern InsightsModule uses to avoid re-exporting the
 * provider token across module boundaries.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/ai-engine.module.js';
import { ANTHROPIC_CLIENT, AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { IngestModule } from '../ingest/ingest.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import { CsvColumnMapperService } from './csv-column-mapper.service.js';
import { CsvImportProcessor } from './csv-import.processor.js';

@Module({
  imports: [
    PrismaModule,
    ProjectsModule,
    AiEngineModule,
    IngestModule,
    BullModule.registerQueue({ name: QueueName.CsvImport }),
  ],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    CsvColumnMapperService,
    CsvImportProcessor,
    AnthropicProvider,
    {
      provide: ANTHROPIC_CLIENT,
      useFactory: (p: AnthropicProvider) => p.getClient(),
      inject: [AnthropicProvider],
    },
  ],
  exports: [ImportsService],
})
export class ImportsModule {}
