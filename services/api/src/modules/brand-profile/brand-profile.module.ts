/**
 * BrandProfileModule — captures visual + voice DNA of the founder's landing page.
 *
 * Three-source pipeline:
 *   1. DOM extract  — palette + typography from raw HTML (task 1)
 *   2. Vision pass  — claude-haiku-4-5 on hero image (task 2)
 *   3. Voice pass   — claude-haiku-4-5 on headline/CTA copy (task 2)
 *
 * PrismaService is provided globally via PrismaModule (@Global), so it does
 * not need to be listed in imports here.
 *
 * AnthropicProvider is provided by AiEngineModule (also exported globally).
 * ProjectsModule is imported to expose ProjectsService for controller ownership checks.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { BrandProfileService } from './brand-profile.service.js';
import { BrandProfileController } from './brand-profile.controller.js';
import { BrandCaptureProcessor } from './brand-capture.processor.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.BrandCapture }),
    ProjectsModule,
    AiEngineModule,
  ],
  providers: [BrandProfileService, BrandCaptureProcessor],
  controllers: [BrandProfileController],
  exports: [BrandProfileService],
})
export class BrandProfileModule {}
