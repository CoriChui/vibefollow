/**
 * DraftOrchestrator unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Mocks:
 *   - PrismaService  — in-memory stubs
 *   - ClaudeDraftService — returns controlled LLM output
 *   - doNotSendGate — controlled pass/fail
 *   - validateDraftContent — controlled ok/violation
 *   - tagEscalation — controlled escalation result
 *   - pushOutOfQuietHours — real implementation used for test (e); fake for others
 */

import { DateTime, Settings } from 'luxon';

// Mock module-level dependencies before importing the SUT.
jest.mock('@ai-revenue-manager/shared', () => ({
  parseEnv: jest.fn().mockReturnValue({
    DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: 0.7,
    AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: 4,
    ANTHROPIC_DRAFT_MODEL: 'claude-sonnet-4-5-20250929',
    ANTHROPIC_DRAFT_MAX_TOKENS: 1024,
    KB_RAG_TOP_K: 5,
  }),
}));

jest.mock('./trigger-engine/do-not-send.gate.js', () => ({
  doNotSendGate: jest.fn().mockResolvedValue({ pass: true }),
}));

jest.mock('./validators/index.js', () => ({
  validateDraftContent: jest.fn().mockReturnValue({ ok: true, violations: [] }),
  tagEscalation: jest.fn().mockReturnValue({ escalate: false, reason: null }),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { DraftOrchestrator } from './draft-orchestrator.service.js';
import type {
  DraftPersistedResult,
  DraftSkippedResult,
  DraftRejectedResult,
} from './draft-orchestrator.service.js';
import { ClaudeDraftService } from './claude-draft.service.js';
import { SubjectVariantService } from './subject-variant.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { DraftGenerationError } from './claude-draft.errors.js';
import { doNotSendGate } from './trigger-engine/do-not-send.gate.js';
import { validateDraftContent, tagEscalation } from './validators/index.js';

// ── Shared fixtures ───────────────────────────────────────────────────────────

const PROJECT_ID = 'project-uuid-1';
const TRACKED_USER_ID = 'user-uuid-1';
const TRIGGER_RULE = 'welcome';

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

const MOCK_RETRIEVED_CHUNKS = [{ chunkId: 'c1', sourceId: 's1', content: 'fact', score: 0.85 }];

function makeClaudeMock() {
  return {
    generateDraft: jest.fn().mockResolvedValue({
      parsed: MOCK_PARSED,
      rawResponse: {},
      retrievedChunks: MOCK_RETRIEVED_CHUNKS,
    }),
  };
}

function makeTrackedUser(overrides: Record<string, unknown> = {}) {
  return {
    id: TRACKED_USER_ID,
    lifecycleStage: 'signed_up',
    traits: {},
    lastEventAt: new Date('2024-06-01T00:00:00.000Z'),
    manuallyDisabled: false,
    ...overrides,
  };
}

function makeProject(settingOverrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    name: 'My SaaS',
    timezone: 'UTC',
    setting: {
      frequencyPreset: 'balanced',
      deadlineHours: 3,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      ...settingOverrides,
    },
    productFacts: { facts: { product: 'My SaaS description' } },
    // A/B subject variant feature is plan-gated. Default to trial so the
    // orchestrator skips variant generation in these specs; tests that
    // exercise the variant path can override per-case.
    founder: { plan: 'trial' as const },
    // Voice fine-tune (Scale tier) — empty array means no BrandProfile yet,
    // orchestrator's renderForPrompt returns "" → no voice block injected.
    brandProfiles: [] as Array<{ voiceFineTune: unknown }>,
  };
}

function makePrisma(trackedUserOverrides = {}, settingOverrides = {}) {
  const trackedUser = makeTrackedUser(trackedUserOverrides);
  const project = makeProject(settingOverrides);
  return {
    trackedUser: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(trackedUser),
    },
    project: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(project),
    },
    draft: {
      create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }),
      // Pre-flight dedup probe in step 2.5 — null = no in-flight draft.
      findFirst: jest.fn().mockResolvedValue(null),
    },
    // key_actions_done is computed by the orchestrator from
    // KeyAction.eventNames + Event group-by — see step 3b in
    // draft-orchestrator.service.ts (added 2026-05-27 to replace the
    // unset `traits.key_actions_done` read). Default to empty arrays
    // so the count is 0; tests that exercise key-action context
    // override per-case.
    keyAction: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    event: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        draft: {
          create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }),
        },
      };
      return fn(tx);
    }),
  };
}

function makeIngestServiceMock() {
  return {
    listRecentEventsForUser: jest.fn().mockResolvedValue([]),
  };
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('DraftOrchestrator._run()', () => {
  let orchestrator: DraftOrchestrator;
  let claudeMock: ReturnType<typeof makeClaudeMock>;
  let prisma: ReturnType<typeof makePrisma>;
  let ingestMock: ReturnType<typeof makeIngestServiceMock>;

  const input = {
    projectId: PROJECT_ID,
    trackedUserId: TRACKED_USER_ID,
    triggerRule: TRIGGER_RULE,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    (doNotSendGate as jest.Mock).mockResolvedValue({ pass: true });
    (validateDraftContent as jest.Mock).mockReturnValue({ ok: true, violations: [] });
    (tagEscalation as jest.Mock).mockReturnValue({ escalate: false, reason: null });

    claudeMock = makeClaudeMock();
    prisma = makePrisma();
    ingestMock = makeIngestServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DraftOrchestrator,
        { provide: PrismaService, useValue: prisma },
        { provide: ClaudeDraftService, useValue: claudeMock },
        { provide: IngestService, useValue: ingestMock },
        {
          provide: SubjectVariantService,
          // Default: returns null (no alt), matches trial/startup plan path.
          // Tests that need a variant can override per-case.
          useValue: { generateAlternative: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    orchestrator = module.get<DraftOrchestrator>(DraftOrchestrator);
  });

  afterEach(() => {
    // Restore Luxon's real clock if any test overrode it.
    Settings.now = () => Date.now();
  });

  // (a) Happy path → persisted, status=pending
  it('(a) happy path — persists a pending draft and returns action=persisted', async () => {
    const result = await orchestrator._run(input);

    expect(result.action).toBe('persisted');
    expect((result as DraftPersistedResult).status).toBe('pending');
    expect((result as DraftPersistedResult).draftId).toBe('draft-id-1');

    // Verify the transaction created a draft
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  // (b) Escalation path → persisted, status=escalated, reason=low_confidence
  it('(b) escalation path — persists escalated draft when Claude returns low confidence', async () => {
    const lowConfidenceParsed = { ...MOCK_PARSED, confidence: 0.5 };
    claudeMock.generateDraft.mockResolvedValue({
      parsed: lowConfidenceParsed,
      rawResponse: {},
      retrievedChunks: MOCK_RETRIEVED_CHUNKS,
    });
    (tagEscalation as jest.Mock).mockReturnValue({ escalate: true, reason: 'low_confidence' });

    const result = await orchestrator._run(input);

    expect(result.action).toBe('persisted');
    expect((result as DraftPersistedResult).status).toBe('escalated');

    // Verify escalation_reason is passed to prisma by re-invoking the transaction function.
    const txFn = (
      prisma.$transaction.mock.calls[0] as [
        (tx: { draft: { create: jest.Mock } }) => Promise<unknown>,
      ]
    )[0];
    const txMock = { draft: { create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }) } };
    await txFn(txMock);
    const createArgs = (
      txMock.draft.create.mock.calls[0] as [{ data: { status: string; escalationReason: string } }]
    )[0];
    expect(createArgs.data.status).toBe('escalated');
    expect(createArgs.data.escalationReason).toBe('low_confidence');
  });

  // (c) Validator violation → rejected, no Draft row
  it('(c) validator-violation path — returns rejected without writing a Draft row', async () => {
    (validateDraftContent as jest.Mock).mockReturnValue({
      ok: false,
      violations: [{ code: 'competitor_mention', message: 'Mentions a competitor.' }],
    });

    const result = await orchestrator._run(input);

    expect(result.action).toBe('rejected');
    expect((result as DraftRejectedResult).violations).toHaveLength(1);
    // No Draft written
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // (c.5) Pre-flight dedup → returns deduplicated, NO Claude call, NO Draft write.
  //
  // Regression for the May-2026 prod leak: SequenceTick was retrying stuck
  // enrollments every 5 min, paying for a Sonnet call each time before the
  // post-LLM P2002 catch fired. The pre-flight probe in step 2.5 must short-
  // circuit BEFORE `claude.generateDraft()`.
  it('(c.5) pre-flight dedup — in-flight draft exists, returns deduplicated without calling Claude', async () => {
    prisma.draft.findFirst.mockResolvedValue({ id: 'existing-draft-id' });

    const result = await orchestrator._run(input);

    expect(result.action).toBe('deduplicated');
    expect((result as { reason: string }).reason).toBe('inflight_draft_exists');
    expect(claudeMock.generateDraft).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // (d) Do-not-send re-check fails → skipped, no Claude call, no Draft row
  it('(d) do-not-send re-check fails — returns skipped, no LLM call', async () => {
    (doNotSendGate as jest.Mock).mockResolvedValue({ pass: false, reason: 'manually_disabled' });

    const result = await orchestrator._run(input);

    expect(result.action).toBe('skipped');
    expect((result as DraftSkippedResult).reason).toBe('manually_disabled');
    expect(claudeMock.generateDraft).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // (e) Deadline pushed past quiet hours
  it('(e) deadline pushed past quiet hours — NY tz, eval at 21:30 NY → deadline = 08:00 next day NY', async () => {
    // Pin Luxon's clock: 2024-06-01 21:30 NY = 2024-06-02T01:30:00Z
    const evalUtc = DateTime.fromObject(
      { year: 2024, month: 6, day: 2, hour: 1, minute: 30, second: 0 },
      { zone: 'UTC' },
    );
    Settings.now = () => evalUtc.toMillis();

    // Project: NY timezone, deadline=3h, quiet=22-8
    const nyProject = {
      ...makeProject({ deadlineHours: 3, quietHoursStart: 22, quietHoursEnd: 8 }),
      timezone: 'America/New_York',
    };

    prisma = makePrisma();
    prisma.project.findUniqueOrThrow.mockResolvedValue(nyProject);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DraftOrchestrator,
        { provide: PrismaService, useValue: prisma },
        { provide: ClaudeDraftService, useValue: claudeMock },
        { provide: IngestService, useValue: makeIngestServiceMock() },
        {
          provide: SubjectVariantService,
          useValue: { generateAlternative: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    orchestrator = module.get<DraftOrchestrator>(DraftOrchestrator);

    await orchestrator._run(input);

    // Extract the deadlineAt from the transaction
    const txFn = (
      prisma.$transaction.mock.calls[0] as [
        (tx: { draft: { create: jest.Mock } }) => Promise<unknown>,
      ]
    )[0];
    const txMock = { draft: { create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }) } };
    await txFn(txMock);
    const createArgs = (txMock.draft.create.mock.calls[0] as [{ data: { deadlineAt: Date } }])[0];

    const deadlineAt = DateTime.fromJSDate(createArgs.data.deadlineAt, { zone: 'UTC' });
    const deadlineNY = deadlineAt.setZone('America/New_York');

    // candidate = 01:30 UTC + 3h = 04:30 UTC = 00:30 NY (June 2) → inside [22,8)
    // → pushed to 08:00 NY June 2
    expect(deadlineNY.hour).toBe(8);
    expect(deadlineNY.minute).toBe(0);
    // June 2 in NY
    expect(deadlineNY.day).toBe(2);
    expect(deadlineNY.month).toBe(6);
  });

  // DraftGenerationError → rejected
  it('returns action=rejected when Claude throws DraftGenerationError', async () => {
    claudeMock.generateDraft.mockRejectedValue(
      new DraftGenerationError({ code: 'INVALID_JSON', cause: new Error('bad json') }),
    );

    const result = await orchestrator._run(input);

    expect(result.action).toBe('rejected');
    expect((result as DraftRejectedResult).code).toBe('INVALID_JSON');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // ── CTA ground-truth guard (Task 3) ──────────────────────────────────────────

  // (f1) Model URL is off-domain → ctaUrl is replaced with the homepage origin root.
  it('(f1) cta guard — model off-domain URL replaced with homepage origin root', async () => {
    // Model says https://example.com/start, homepage is https://acme.io
    claudeMock.generateDraft.mockResolvedValue({
      parsed: { ...MOCK_PARSED, cta_url: 'https://example.com/start' },
      rawResponse: {},
      retrievedChunks: MOCK_RETRIEVED_CHUNKS,
    });
    const projectWithHomepage = {
      ...makeProject(),
      homepageUrl: 'https://acme.io',
    };
    prisma.project.findUniqueOrThrow.mockResolvedValue(projectWithHomepage);

    await orchestrator._run(input);

    // Re-invoke the captured transaction callback against a fresh tx mock.
    const txFn = (
      prisma.$transaction.mock.calls[0] as [
        (tx: { draft: { create: jest.Mock } }) => Promise<unknown>,
      ]
    )[0];
    const txMock = { draft: { create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }) } };
    await txFn(txMock);
    const createArgs = (txMock.draft.create.mock.calls[0] as [{ data: { ctaUrl: string } }])[0];

    expect(createArgs.data.ctaUrl).toBe('https://acme.io/');
  });

  // (f2) Model URL is same-origin as homepage → rooted to origin (path discarded).
  it('(f2) cta guard — same-origin model path rooted to homepage origin', async () => {
    // Policy: even a same-domain path is discarded; the model can hallucinate a
    // plausible path that 404s. Only the domain root is guaranteed to resolve.
    claudeMock.generateDraft.mockResolvedValue({
      parsed: { ...MOCK_PARSED, cta_url: 'https://acme.io/invite' },
      rawResponse: {},
      retrievedChunks: MOCK_RETRIEVED_CHUNKS,
    });
    const projectWithHomepage = {
      ...makeProject(),
      homepageUrl: 'https://acme.io',
    };
    prisma.project.findUniqueOrThrow.mockResolvedValue(projectWithHomepage);

    await orchestrator._run(input);

    const txFn = (
      prisma.$transaction.mock.calls[0] as [
        (tx: { draft: { create: jest.Mock } }) => Promise<unknown>,
      ]
    )[0];
    const txMock = { draft: { create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }) } };
    await txFn(txMock);
    const createArgs = (txMock.draft.create.mock.calls[0] as [{ data: { ctaUrl: string } }])[0];

    expect(createArgs.data.ctaUrl).toBe('https://acme.io/');
  });

  // (f3) homepageUrl is null → model URL is used but ROOTED (last resort).
  it('(f3) cta guard — null homepageUrl uses model URL origin root', async () => {
    // No ground-truth: model URL is the only option, but still rooted.
    claudeMock.generateDraft.mockResolvedValue({
      parsed: { ...MOCK_PARSED, cta_url: 'https://example.com/start' },
      rawResponse: {},
      retrievedChunks: MOCK_RETRIEVED_CHUNKS,
    });
    const projectWithNoHomepage = {
      ...makeProject(),
      homepageUrl: null,
    };
    prisma.project.findUniqueOrThrow.mockResolvedValue(projectWithNoHomepage);

    await orchestrator._run(input);

    const txFn = (
      prisma.$transaction.mock.calls[0] as [
        (tx: { draft: { create: jest.Mock } }) => Promise<unknown>,
      ]
    )[0];
    const txMock = { draft: { create: jest.fn().mockResolvedValue({ id: 'draft-id-1' }) } };
    await txFn(txMock);
    const createArgs = (txMock.draft.create.mock.calls[0] as [{ data: { ctaUrl: string } }])[0];

    expect(createArgs.data.ctaUrl).toBe('https://example.com/');
  });
});
