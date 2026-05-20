/**
 * ConciergeModule — small leaf module that exports the
 * ConciergeStateHelper. AuthModule imports it so /api/auth/me can
 * include the per-project concierge state in its response. When M2.2
 * adds the concierge greeting injection to the chat orchestrator,
 * ChatModule will import this same module rather than duplicating
 * the provider.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ConciergeStateHelper } from './concierge-state.helper.js';

@Module({
  imports: [PrismaModule],
  providers: [ConciergeStateHelper],
  exports: [ConciergeStateHelper],
})
export class ConciergeModule {}
