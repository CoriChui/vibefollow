import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { RateLimitModule } from '../../common/rate-limit/rate-limit.module.js';
import { IdempotencyModule } from '../../common/idempotency/idempotency.module.js';
import { GeoIpModule } from '../../common/geoip/geoip.module.js';
import { LifecycleModule } from '../lifecycle/lifecycle.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { IngestController } from './ingest.controller.js';
import { IngestService } from './ingest.service.js';
import { IngestProcessor } from './ingest.processor.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';

@Module({
  imports: [
    ApiKeysModule,
    RateLimitModule,
    IdempotencyModule,
    GeoIpModule,
    LifecycleModule,
    BullModule.registerQueue({ name: QueueName.Ingest }),
  ],
  controllers: [IngestController],
  providers: [IngestService, IngestProcessor, ApiKeyGuard],
  exports: [IngestService],
})
export class IngestModule {}
