import { Module } from '@nestjs/common';
import { ProjectsModule } from '../../projects/projects.module.js';
import { KnowledgeBaseModule } from '../knowledge-base.module.js';
import { BrandProfileModule } from '../../brand-profile/brand-profile.module.js';
import { OnboardingImportController } from './onboarding-import.controller.js';
import { OnboardingImportService } from './onboarding-import.service.js';
import { OnboardingImportProcessor } from './onboarding-import.processor.js';
import { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';
import { ClaudeExtractionClient } from './claude-extraction.client.js';
import { FounderProfileSynthesisService } from '../synthesis/founder-profile.service.js';

@Module({
  imports: [ProjectsModule, KnowledgeBaseModule, BrandProfileModule],
  controllers: [OnboardingImportController],
  providers: [
    OnboardingImportService,
    OnboardingImportProcessor,
    HomepagePricingFetcher,
    ClaudeExtractionClient,
    FounderProfileSynthesisService,
  ],
})
export class OnboardingImportModule {}
