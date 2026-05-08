import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { LifecycleModule } from '../lifecycle/lifecycle.module.js';
import { AudiencesModule } from '../audiences/audiences.module.js';
import { TrackedUsersController } from './tracked-users.controller.js';
import { TrackedUsersService } from './tracked-users.service.js';

@Module({
  imports: [PrismaModule, ProjectsModule, LifecycleModule, AudiencesModule],
  controllers: [TrackedUsersController],
  providers: [TrackedUsersService],
  exports: [TrackedUsersService],
})
export class TrackedUsersModule {}
