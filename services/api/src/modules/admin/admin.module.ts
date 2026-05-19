import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../database/prisma.module.js';
import { AdminController } from './admin.controller.js';
import { AdminGuard } from './admin.guard.js';
import { CogsService } from './cogs.service.js';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [AdminController],
  providers: [AdminGuard, CogsService],
})
export class AdminModule {}
