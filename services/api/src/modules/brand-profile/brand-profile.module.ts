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
 *
 * OnApplicationBootstrap runs the backfill if BRAND_PROFILE_BACKFILL_ON_BOOT=true.
 * backfillAll() is idempotent per-project (skips projects that already have a
 * BrandProfile), so running it on every boot is safe — re-runs only enqueue
 * jobs for newly added projects with no profile.
 */

import { Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import type { Env } from '@ai-revenue-manager/shared';
import { QueueName } from '../../queues/queue-names.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { BrandProfileService } from './brand-profile.service.js';
import { BrandProfileController } from './brand-profile.controller.js';
import { BrandCaptureProcessor } from './brand-capture.processor.js';
import { FooterScrapeService } from './footer-scrape.service.js';
import { VoiceFineTuneService } from './voice-fine-tune.service.js';
import { VoiceFineTuneController } from './voice-fine-tune.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.BrandCapture }),
    BullModule.registerQueue({ name: QueueName.TemplatePregenerate }),
    BullModule.registerQueue({ name: QueueName.OnboardingStarterEmail }),
    ProjectsModule,
    AiEngineModule,
  ],
  providers: [
    BrandProfileService,
    BrandCaptureProcessor,
    VoiceFineTuneService,
    FooterScrapeService,
  ],
  controllers: [BrandProfileController, VoiceFineTuneController],
  exports: [BrandProfileService, VoiceFineTuneService, FooterScrapeService],
})
export class BrandProfileModule implements OnApplicationBootstrap {
  private readonly logger = new Logger(BrandProfileModule.name);

  constructor(
    private readonly service: BrandProfileService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const shouldBackfill = this.config.get('BRAND_PROFILE_BACKFILL_ON_BOOT', { infer: true });
    if (!shouldBackfill) return;

    // backfillAll() is idempotent: it skips projects that already have a BrandProfile.
    // Running on every boot is safe — it only enqueues jobs for unprocessed projects.
    this.logger.log('BRAND_PROFILE_BACKFILL_ON_BOOT=true — running brand profile backfill');

    try {
      const result = await this.service.backfillAll();
      this.logger.log(result, 'brand profile bootstrap backfill complete');
    } catch (err) {
      this.logger.error({ err: String(err) }, 'brand profile bootstrap backfill failed');
    }
  }
}
