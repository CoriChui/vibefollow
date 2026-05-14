/**
 * DraftOrchestrator integration test.
 *
 * Requires a local Postgres database (DATABASE_URL pointing to localhost or 127.0.0.1).
 * Skipped automatically in CI environments without a local DB.
 *
 * Seeds: Founder → Project (with Setting) → TrackedUser matching the welcome rule.
 * Runs:  DraftOrchestrator.run() with a mocked ClaudeDraftService.
 * Asserts: A Draft row exists with status='pending', deadline_at within expected window.
 *
 * TZ=UTC (enforced by jest.setup.cjs).
 */

import { execSync } from 'child_process';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { DraftOrchestrator } from './draft-orchestrator.service.js';
import { ClaudeDraftService } from './claude-draft.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { IngestService } from '../ingest/ingest.service.js';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

// Mock shared parseEnv to avoid dependency on full env, while preserving the
// rest of the @ai-revenue-manager/shared module surface (LlmDraftOutputSchema,
// bodyTextWordCount, lifecycle constants, etc.) that downstream code paths
// like content-validator pull in. Without the requireActual spread the
// validator's `bodyTextWordCount` import resolves to undefined and the
// test dies past the DI layer with `not a function`.
//
// jest.mock() is hoisted above all top-level code, so the requireActual call
// MUST happen inside the factory (where it's evaluated lazily on first
// import) rather than at module top-level.
jest.mock('@ai-revenue-manager/shared', () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const actual = jest.requireActual('@ai-revenue-manager/shared');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return {
    ...actual,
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
  };
});

const MOCK_PARSED = {
  subject: 'Welcome aboard',
  body_html: '<p>Hello</p>',
  body_text: 'Hello there friend, welcome to the product.',
  cta_text: 'Get started',
  cta_url: 'https://example.com/start',
  reasoning: 'User just signed up.',
  confidence: 0.9,
  escalate_to_human: false,
  escalation_reason: null,
};

describeOrSkip('DraftOrchestrator integration (requires local DATABASE_URL)', () => {
  let prismaClient: PrismaClient;
  let moduleRef: TestingModule;
  let orchestrator: DraftOrchestrator;

  let founderId: string;
  let projectId: string;
  let trackedUserId: string;

  beforeAll(async () => {
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });

    prismaClient = new PrismaClient();
    await prismaClient.$connect();
  });

  afterAll(async () => {
    await prismaClient?.$disconnect();
  });

  beforeEach(async () => {
    // Seed data
    const founder = await prismaClient.founder.create({
      data: { email: 'orchestrator-int-test@example.com' },
    });
    founderId = founder.id;

    const project = await prismaClient.project.create({
      data: {
        founderId,
        name: 'Int Test SaaS',
        timezone: 'UTC',
      },
    });
    projectId = project.id;

    // Create setting with deadlineHours=3
    await prismaClient.setting.create({
      data: {
        projectId,
        deadlineHours: 3,
        quietHoursStart: 22,
        quietHoursEnd: 8,
        frequencyPreset: 'balanced',
      },
    });

    const trackedUser = await prismaClient.trackedUser.create({
      data: {
        projectId,
        externalUserId: 'int-test-user-001',
        email: 'int-user@example.com',
        lifecycleStage: 'signed_up',
      },
    });
    trackedUserId = trackedUser.id;

    // Build NestJS testing module with the real PrismaService (wrapping the test client).
    const claudeMock = {
      generateDraft: jest.fn().mockResolvedValue({
        parsed: MOCK_PARSED,
        rawResponse: {},
        retrievedChunks: [{ chunkId: 'c1', sourceId: 's1', content: 'fact', score: 0.85 }],
      }),
    };

    // We inject PrismaService using a stub that delegates to the real prismaClient.
    // The real PrismaService constructor requires DatabaseModule/config — simplest to
    // override it with a proxy wrapping the test PrismaClient.
    const prismaServiceProxy = Object.assign(
      Object.create(prismaClient as object),
      prismaClient,
    ) as PrismaClient;

    moduleRef = await Test.createTestingModule({
      providers: [
        DraftOrchestrator,
        { provide: PrismaService, useValue: prismaServiceProxy },
        { provide: ClaudeDraftService, useValue: claudeMock },
        // DraftOrchestrator pulls recent-event history via IngestService; this
        // int test seeds events directly via Prisma and doesn't exercise the
        // ingest pipeline, so a stub returning [] is the correct surface.
        {
          provide: IngestService,
          useValue: { listRecentEventsForUser: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    orchestrator = moduleRef.get<DraftOrchestrator>(DraftOrchestrator);
  });

  afterEach(async () => {
    await moduleRef?.close();

    // Clean up in FK-safe order
    await prismaClient.draft.deleteMany({ where: { projectId } });
    await prismaClient.setting.deleteMany({ where: { projectId } });
    await prismaClient.trackedUser.deleteMany({ where: { projectId } });
    await prismaClient.project.deleteMany({ where: { id: projectId } });
    await prismaClient.founder.deleteMany({ where: { id: founderId } });
  });

  it('seeds a matching user and persists a Draft row with status=pending', async () => {
    const before = DateTime.utc();

    const result = await orchestrator.run({
      projectId,
      trackedUserId,
      triggerRule: 'welcome',
    });

    const after = DateTime.utc();

    expect(result.action).toBe('persisted');

    const draft = await prismaClient.draft.findFirst({
      where: { projectId, trackedUserId, triggerRule: 'welcome' },
    });

    expect(draft).not.toBeNull();
    expect(draft!.status).toBe('pending');
    expect(draft!.triggerRule).toBe('welcome');

    // deadline_at should be within the window: now + 3h (possibly pushed past quiet hours)
    const deadlineAt = DateTime.fromJSDate(draft!.deadlineAt!, { zone: 'UTC' });
    const deadlineAtMs = deadlineAt.toMillis();

    // Minimum: at least 3h from before the call
    expect(deadlineAtMs).toBeGreaterThanOrEqual(before.plus({ hours: 3 }).toMillis() - 60_000);
    // Maximum: bounded — at most 30h from now (covers worst-case quiet-hours push)
    expect(deadlineAtMs).toBeLessThanOrEqual(after.plus({ hours: 30 }).toMillis());
  });
});
