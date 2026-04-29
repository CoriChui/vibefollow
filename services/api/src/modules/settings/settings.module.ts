import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { CryptoModule } from '../../common/crypto/crypto.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Module({
  imports: [PrismaModule, CryptoModule, ProjectsModule],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
