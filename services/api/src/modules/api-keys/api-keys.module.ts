import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ApiKeyService } from './api-key.service.js';
import { ApiKeyController } from './api-key.controller.js';
import { McpKeyController } from './mcp-key.controller.js';

@Module({
  imports: [PrismaModule, ProjectsModule],
  providers: [ApiKeyService],
  controllers: [ApiKeyController, McpKeyController],
  exports: [ApiKeyService],
})
export class ApiKeysModule {}
