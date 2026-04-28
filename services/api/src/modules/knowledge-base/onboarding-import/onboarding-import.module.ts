import { Module } from '@nestjs/common';
import { ProjectsModule } from '../../projects/projects.module.js';
import { KnowledgeBaseModule } from '../knowledge-base.module.js';
import { OnboardingImportController } from './onboarding-import.controller.js';
import { OnboardingImportService } from './onboarding-import.service.js';
import { HomepagePricingFetcher } from './homepage-pricing.fetcher.js';
import { ClaudeExtractionClient } from './claude-extraction.client.js';

@Module({
  imports: [ProjectsModule, KnowledgeBaseModule],
  controllers: [OnboardingImportController],
  providers: [OnboardingImportService, HomepagePricingFetcher, ClaudeExtractionClient],
})
export class OnboardingImportModule {}
