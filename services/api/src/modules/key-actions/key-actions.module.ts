import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { KeyActionsService } from './key-actions.service.js';
import { KeyActionsController } from './key-actions.controller.js';

@Module({
  imports: [PrismaModule, ProjectsModule],
  providers: [KeyActionsService],
  controllers: [KeyActionsController],
  exports: [KeyActionsService],
})
export class KeyActionsModule {}
