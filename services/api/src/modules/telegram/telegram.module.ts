import { Global, Module } from '@nestjs/common';
import { TelegramNotifierService } from './telegram-notifier.service.js';

/**
 * Global so any module (auth, demo) can inject TelegramNotifierService
 * without re-importing — it only depends on ConfigService and holds no
 * per-request state.
 */
@Global()
@Module({
  providers: [TelegramNotifierService],
  exports: [TelegramNotifierService],
})
export class TelegramModule {}
