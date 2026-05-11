import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AvatarController } from './avatar.controller.js';
import { AvatarService } from './avatar.service.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Module({
  imports: [PrismaModule, ProjectsModule],
  controllers: [SettingsController, AvatarController],
  providers: [SettingsService, AvatarService],
  exports: [SettingsService, AvatarService],
})
export class SettingsModule {}
