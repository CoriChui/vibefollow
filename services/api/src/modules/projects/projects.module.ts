import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { MetaModule } from '../meta/meta.module.js';
import { ProjectsService } from './projects.service.js';
import { ProjectsController } from './projects.controller.js';

@Module({
  imports: [PrismaModule, MetaModule],
  providers: [ProjectsService],
  controllers: [ProjectsController],
  exports: [ProjectsService],
})
export class ProjectsModule {}
