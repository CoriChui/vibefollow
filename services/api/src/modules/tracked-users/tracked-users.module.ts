import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { LifecycleModule } from '../lifecycle/lifecycle.module.js';
import { TrackedUsersController } from './tracked-users.controller.js';

@Module({
  imports: [PrismaModule, ProjectsModule, LifecycleModule],
  controllers: [TrackedUsersController],
})
export class TrackedUsersModule {}
