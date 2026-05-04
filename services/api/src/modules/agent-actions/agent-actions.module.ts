import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AgentActionsService } from './agent-actions.service.js';
import { AgentActionsController } from './agent-actions.controller.js';

@Module({
  imports: [PrismaModule, ProjectsModule],
  providers: [AgentActionsService],
  controllers: [AgentActionsController],
  exports: [AgentActionsService],
})
export class AgentActionsModule {}
