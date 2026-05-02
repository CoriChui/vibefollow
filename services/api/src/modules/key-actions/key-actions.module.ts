import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { KeyActionsService } from './key-actions.service.js';
import { KeyActionsController, OnboardingSuggestController } from './key-actions.controller.js';
import { SuggestKeyActionsService } from './suggest-key-actions.service.js';

@Module({
  imports: [PrismaModule, ProjectsModule, AiEngineModule],
  providers: [KeyActionsService, SuggestKeyActionsService],
  controllers: [KeyActionsController, OnboardingSuggestController],
  exports: [KeyActionsService],
})
export class KeyActionsModule {}
