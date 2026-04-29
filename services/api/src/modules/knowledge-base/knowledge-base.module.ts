import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { KnowledgeBaseController } from './knowledge-base.controller.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';
import { KnowledgeRagService } from './rag/knowledge-rag.service.js';
import { OpenAiEmbeddingsClient } from './embeddings/openai-embeddings.client.js';
import { MarkitdownClient } from './extractors/markitdown.client.js';

@Module({
  imports: [ProjectsModule],
  controllers: [KnowledgeBaseController],
  providers: [KnowledgeBaseService, KnowledgeRagService, OpenAiEmbeddingsClient, MarkitdownClient],
  exports: [KnowledgeBaseService, KnowledgeRagService, MarkitdownClient],
})
export class KnowledgeBaseModule {}
