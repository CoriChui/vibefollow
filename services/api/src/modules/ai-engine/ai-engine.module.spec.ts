/**
 * AiEngineModule wiring test.
 *
 * Asserts that:
 *  - All providers resolve (no "can't resolve dependency" errors).
 *  - KnowledgeRagService is injectable (via KnowledgeBaseModule import).
 *  - The BullMQ queue 'trigger-rules' is registered.
 *  - AI_ENGINE_DRAFT_ORCHESTRATOR token resolves to DraftOrchestrator (not NoOp).
 *
 * Strategy: use ConfigModule.forRoot with a stub validate function to satisfy
 * ConfigService providers deep in the dependency tree (KnowledgeBaseModule →
 * KnowledgeBaseService → ConfigService). PrismaService and the BullMQ queue
 * are overridden with stubs.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

// Mock IngestModule to prevent its Redis-dependent providers (RateLimitModule,
// IdempotencyModule) from loading in the wiring test. The mock module provides
// and exports a stub IngestService under the real IngestService class token.
// jest.mock factories must use require() — eslint-disable is intentional for this block.
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('../ingest/ingest.module.js', () => {
  const nestCommon = require('@nestjs/common') as typeof import('@nestjs/common');
  const { IngestService } =
    require('../ingest/ingest.service.js') as typeof import('../ingest/ingest.service.js');

  @nestCommon.Module({
    providers: [
      {
        provide: IngestService,
        useValue: { listRecentEventsForUser: jest.fn().mockResolvedValue([]) },
      },
    ],
    exports: [IngestService],
  })
  class IngestModule {}

  return { IngestModule };
});
/* eslint-enable @typescript-eslint/no-require-imports */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import { AiEngineModule } from './ai-engine.module.js';
import { DraftOrchestrator } from './draft-orchestrator.service.js';
import { ClaudeDraftService } from './claude-draft.service.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { IngestService } from '../ingest/ingest.service.js';
import { AI_ENGINE_DRAFT_ORCHESTRATOR } from './trigger-engine/trigger-engine.constants.js';
import { QueueName } from '../../queues/queue-names.js';
import { PrismaService } from '../../database/prisma.service.js';

// Mock shared parseEnv to avoid real env requirement.
jest.mock('@ai-revenue-manager/shared', () => ({
  parseEnv: jest.fn().mockReturnValue({
    AI_ENGINE_HOURLY_CRON: '0 * * * *',
    ANTHROPIC_API_KEY: 'test-key',
    OPENAI_API_KEY: 'test-key',
    EMBEDDING_MODEL: 'text-embedding-ada-002',
    KB_RAG_TOP_K: 5,
    ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
    ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
    DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: 0.7,
    AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: 4,
  }),
}));

const prismaServiceMock = {
  setting: { findUnique: jest.fn() },
  project: { findMany: jest.fn(), findUniqueOrThrow: jest.fn() },
  trackedUser: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
  draft: { create: jest.fn(), findMany: jest.fn() },
  triggerRuleRun: { create: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(),
};

const queueMock = {
  add: jest.fn().mockResolvedValue({}),
};

/** Stub validate that returns a minimal env config accepted by ConfigService. */
function stubValidate(_config: Record<string, unknown>) {
  return {
    ANTHROPIC_API_KEY: 'test-key',
    OPENAI_API_KEY: 'test-key',
    EMBEDDING_MODEL: 'text-embedding-ada-002',
    KB_RAG_TOP_K: 5,
    ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
    ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
    DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: 0.7,
    AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: 4,
    AI_ENGINE_HOURLY_CRON: '0 * * * *',
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    JWT_SECRET: 'test-jwt-secret',
    ENCRYPTION_KEY: 'test-encryption-key-32chars-!!!!!!',
    REDIS_URL: 'redis://localhost:6379',
  };
}

describe('AiEngineModule', () => {
  let moduleRef: TestingModule;

  beforeEach(async () => {
    jest.clearAllMocks();

    const ingestServiceMock = {
      listRecentEventsForUser: jest.fn().mockResolvedValue([]),
    };

    moduleRef = await Test.createTestingModule({
      imports: [
        // ConfigModule.forRoot provides ConfigService globally, satisfying the
        // transitive dependency chain KnowledgeBaseModule → ConfigService.
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: stubValidate,
        }),
        AiEngineModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaServiceMock)
      .overrideProvider(getQueueToken(QueueName.TriggerRules))
      .useValue(queueMock)
      .overrideProvider(IngestService)
      .useValue(ingestServiceMock)
      .compile();
  });

  afterEach(async () => {
    await moduleRef?.close();
  });

  it('resolves DraftOrchestrator', () => {
    const orchestrator = moduleRef.get(DraftOrchestrator);
    expect(orchestrator).toBeDefined();
    expect(orchestrator).toBeInstanceOf(DraftOrchestrator);
  });

  it('resolves ClaudeDraftService', () => {
    const service = moduleRef.get(ClaudeDraftService);
    expect(service).toBeDefined();
    expect(service).toBeInstanceOf(ClaudeDraftService);
  });

  it('resolves KnowledgeRagService (via KnowledgeBaseModule import)', () => {
    const ragService = moduleRef.get(KnowledgeRagService);
    expect(ragService).toBeDefined();
    expect(ragService).toBeInstanceOf(KnowledgeRagService);
  });

  it('resolves AI_ENGINE_DRAFT_ORCHESTRATOR token to DraftOrchestrator (not NoOp)', () => {
    const tokenProvider = moduleRef.get<DraftOrchestrator>(AI_ENGINE_DRAFT_ORCHESTRATOR);
    expect(tokenProvider).toBeDefined();
    expect(tokenProvider).toBeInstanceOf(DraftOrchestrator);
    // Verify it has the _run method (real implementation), not a NoOp
    expect(typeof tokenProvider._run).toBe('function');
  });

  it('BullMQ queue trigger-rules is registered and injectable', () => {
    const queue: unknown = moduleRef.get(getQueueToken(QueueName.TriggerRules));
    expect(queue).toBeDefined();
  });
});
