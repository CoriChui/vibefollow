import { Module } from '@nestjs/common';
import { RedisConfirmationStore } from './redis-confirmation-store.js';

export const CONFIRMATION_STORE = 'CONFIRMATION_STORE';

@Module({
  providers: [
    RedisConfirmationStore,
    {
      provide: CONFIRMATION_STORE,
      useExisting: RedisConfirmationStore,
    },
  ],
  exports: [CONFIRMATION_STORE, RedisConfirmationStore],
})
export class ConfirmationModule {}
