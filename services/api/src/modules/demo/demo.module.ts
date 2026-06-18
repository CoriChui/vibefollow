/**
 * DemoModule — public demo API.
 *
 * Provides: session signing, lead persistence, budget enforcement,
 * IP rate limiting, product extraction, email generation, metrics, timing.
 *
 * HomepagePricingFetcher is provided directly here because
 * OnboardingImportModule does not export it.  Its only dependency is
 * ConfigService (global) + MarkitdownClient (exported by KnowledgeBaseModule).
 *
 * AnthropicProvider is exported by AiEngineModule.
 */

import { Module } from '@nestjs/common';
import { KnowledgeBaseModule } from '../knowledge-base/knowledge-base.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { RateLimitModule } from '../../common/rate-limit/rate-limit.module.js';
import { HomepagePricingFetcher } from '../knowledge-base/onboarding-import/homepage-pricing.fetcher.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { DemoTelegramNotifier } from './demo-telegram-notifier.service.js';
import { DemoController } from './demo.controller.js';
import { DemoLeadService } from './demo-lead.service.js';
import { DemoBudgetService } from './demo-budget.service.js';
import { DemoExtractionService } from './demo-extraction.service.js';
import { DemoGenerationService } from './demo-generation.service.js';
import { DemoMetricsService } from './demo-metrics.service.js';
import { DemoTimingService } from './demo-timing.service.js';
import { DemoRateLimitGuard } from './demo-rate-limit.guard.js';

@Module({
  imports: [
    // KnowledgeBaseModule exports MarkitdownClient (required by HomepagePricingFetcher)
    KnowledgeBaseModule,
    // AiEngineModule exports AnthropicProvider (required by DemoExtractionService + DemoGenerationService)
    AiEngineModule,
    // RateLimitModule exports RateLimitService (required by DemoRateLimitGuard)
    RateLimitModule,
  ],
  providers: [
    // HomepagePricingFetcher is not exported by OnboardingImportModule —
    // provide it directly here; its deps (ConfigService, MarkitdownClient) are available.
    HomepagePricingFetcher,
    // MetaConversionsService is provided directly; it only depends on ConfigService (global).
    MetaConversionsService,
    // DemoTelegramNotifier is provided directly; it only depends on ConfigService (global).
    DemoTelegramNotifier,
    DemoLeadService,
    DemoBudgetService,
    DemoExtractionService,
    DemoGenerationService,
    DemoMetricsService,
    DemoTimingService,
    DemoRateLimitGuard,
  ],
  controllers: [DemoController],
})
export class DemoModule {}
