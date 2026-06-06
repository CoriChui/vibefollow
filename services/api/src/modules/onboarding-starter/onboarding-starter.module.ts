import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { BrandProfileModule } from '../brand-profile/brand-profile.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { EmailSendingModule } from '../email-sending/email-sending.module.js';
import { StarterEmailService } from './starter-email.service.js';
import { StarterEmailRenderer } from './starter-email.renderer.js';
import { StarterEmailProcessor } from './starter-email.processor.js';
import { OnboardingStarterController } from './onboarding-starter.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.OnboardingStarterEmail }),
    TemplatesModule,
    BrandProfileModule,
    ProjectsModule,
    EmailSendingModule,
  ],
  controllers: [OnboardingStarterController],
  providers: [StarterEmailService, StarterEmailRenderer, StarterEmailProcessor],
  exports: [StarterEmailService],
})
export class OnboardingStarterModule {}
