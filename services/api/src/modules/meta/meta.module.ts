import { Global, Module } from '@nestjs/common';
import { MetaConversionsService } from './meta-conversions.service.js';

/**
 * Global so any module (auth, projects) can inject MetaConversionsService
 * without re-importing — it only depends on ConfigService and holds no
 * per-request state.
 */
@Global()
@Module({
  providers: [MetaConversionsService],
  exports: [MetaConversionsService],
})
export class MetaModule {}
