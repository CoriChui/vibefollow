import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';
import { BrandProfileModule } from '../brand-profile/brand-profile.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { StarterEmailService } from './starter-email.service.js';
import { StarterEmailRenderer } from './starter-email.renderer.js';
import { StarterEmailProcessor } from './starter-email.processor.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.OnboardingStarterEmail }),
    TemplatesModule,
    BrandProfileModule,
  ],
  providers: [StarterEmailService, StarterEmailRenderer, StarterEmailProcessor],
  exports: [StarterEmailService],
})
export class OnboardingStarterModule {}
