import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/ai-engine.module.js';
import { ANTHROPIC_CLIENT, AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { QueueName } from '../../queues/queue-names.js';
import { InsightsController } from './insights.controller.js';
import { InsightsService } from './insights.service.js';
import { ProjectSnapshotCollector } from './project-snapshot.collector.js';
import { InsightsNarrationService } from './insights-narration.service.js';
import { InsightsNarrationScheduler } from './insights-narration.scheduler.js';
import { InsightsNarrationProcessor } from './insights-narration.processor.js';

/**
 * InsightsModule — owns the two-layer insights surface for the
 * dashboard.
 *
 *   Layer 1 (deterministic): InsightsService.forProject computes
 *     DKIM blocking / bouncing drafts / dead rules on read.
 *   Layer 2 (AI-narrated): InsightsNarrationService runs hourly via
 *     BullMQ (scheduler + processor below), populates the
 *     `generated_insights` table with grounded LLM observations.
 *     InsightsService merges both layers in `forProject`.
 *
 * The Anthropic provider injection token comes from AiEngineModule.
 * We import the provider class directly + alias the symbol so we
 * don't have to re-export from AiEngineModule.
 */
@Module({
  imports: [
    PrismaModule,
    ProjectsModule,
    AiEngineModule,
    BullModule.registerQueue({ name: QueueName.InsightsNarration }),
  ],
  controllers: [InsightsController],
  providers: [
    InsightsService,
    ProjectSnapshotCollector,
    InsightsNarrationService,
    InsightsNarrationScheduler,
    InsightsNarrationProcessor,
    // Reuse the existing Anthropic client wiring from AiEngineModule.
    AnthropicProvider,
    {
      provide: ANTHROPIC_CLIENT,
      useFactory: (p: AnthropicProvider) => p.getClient(),
      inject: [AnthropicProvider],
    },
  ],
  exports: [InsightsService, InsightsNarrationService],
})
export class InsightsModule {}
