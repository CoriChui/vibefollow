import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { LifecycleService } from './lifecycle.service.js';

@Module({
  imports: [PrismaModule],
  providers: [LifecycleService],
  exports: [LifecycleService],
})
export class LifecycleModule {}
