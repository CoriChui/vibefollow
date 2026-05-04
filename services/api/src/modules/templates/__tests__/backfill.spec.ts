/**
 * TemplateBackfillService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * All Prisma calls are mocked — no DB or network I/O.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TemplateBackfillService } from '../backfill.js';
import { PrismaService } from '../../../database/prisma.service.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PROJECT_A = '00000000-0000-4000-8000-000000000001';
const FOUNDER_A = '00000000-0000-4000-8000-000000000010';

function makeProject(id: string, founderId: string, productName?: string) {
  return {
    id,
    name: 'Test SaaS',
    founderId,
    productFacts: productName ? { facts: { productName } } : null,
  };
}

function makeBrandProfile(projectId: string) {
  return {
    id: 'bp-uuid-' + projectId.slice(-1),
    projectId,
    capturedVersion: 1,
    palette: { primary: '#222222', secondary: '#666666', accent: '#888888', neutral: '#EEEEEE' },
    typography: { display: 'system-ui, sans-serif', body: 'system-ui, sans-serif' },
    voiceTokens: { tone: ['neutral'], voiceSamples: [] },
    vibe: 'plain' as const,
    imageHints: {},
    rawSnapshot: null,
    capturedFromUrl: null,
    capturedAt: new Date(),
    triggeredBy: 'auto',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Prisma mock
// ---------------------------------------------------------------------------

function makePrismaMock() {
  const templates: Array<Record<string, unknown>> = [];
  const brandProfiles: Map<string, ReturnType<typeof makeBrandProfile>> = new Map();
  const templateVersions: Array<Record<string, unknown>> = [];
  const agentActions: Array<Record<string, unknown>> = [];
  let idCounter = 0;

  function nextId() {
    return `generated-uuid-${++idCounter}`;
  }

  const txClient = {
    template: {
      create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        const t = { id: nextId(), ...args.data };
        templates.push(t);
        return Promise.resolve(t);
      }),
    },
    templateVersion: {
      create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        const tv = { id: nextId(), ...args.data };
        templateVersions.push(tv);
        return Promise.resolve(tv);
      }),
    },
    agentAction: {
      create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        const aa = { id: nextId(), ...args.data };
        agentActions.push(aa);
        return Promise.resolve(aa);
      }),
    },
  };

  return {
    project: {
      findMany: jest.fn(),
    },
    template: {
      count: jest.fn(),
    },
    brandProfile: {
      findFirst: jest.fn(),
      create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        const bp = { id: nextId(), ...args.data };
        brandProfiles.set(
          args.data['projectId'] as string,
          bp as unknown as ReturnType<typeof makeBrandProfile>,
        );
        return Promise.resolve(bp);
      }),
    },
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: typeof txClient) => Promise<unknown>) => {
        return cb(txClient);
      }),
    _templates: templates,
    _brandProfiles: brandProfiles,
    _templateVersions: templateVersions,
    _agentActions: agentActions,
    _txClient: txClient,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('TemplateBackfillService', () => {
  let service: TemplateBackfillService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [TemplateBackfillService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<TemplateBackfillService>(TemplateBackfillService);
  });

  // ── Case 1: skip projects that already have templates ──────────────────────

  describe('skips projects with existing templates', () => {
    it('returns skipped=1, created=0 when project already has a template', async () => {
      prisma.project.findMany.mockResolvedValue([makeProject(PROJECT_A, FOUNDER_A)]);
      prisma.template.count.mockResolvedValue(1); // Already has 1 template.

      const result = await service.backfillAllDefaults();

      expect(result).toEqual({ created: 0, skipped: 1, errors: 0 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 2: project without templates + existing BrandProfile → creates template ──

  describe('creates template when BrandProfile exists', () => {
    it('creates Template + TemplateVersion + AgentAction in one transaction', async () => {
      const project = makeProject(PROJECT_A, FOUNDER_A, 'AcmeSaaS');
      prisma.project.findMany.mockResolvedValue([project]);
      prisma.template.count.mockResolvedValue(0);
      prisma.brandProfile.findFirst.mockResolvedValue(makeBrandProfile(PROJECT_A));

      const result = await service.backfillAllDefaults();

      expect(result).toEqual({ created: 1, skipped: 0, errors: 0 });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma._txClient.template.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            name: 'plain-plain-v1',
            isDefault: true,
            status: 'active',
          }),
        }),
      );
      expect(prisma._txClient.templateVersion.create).toHaveBeenCalledTimes(1);
      expect(prisma._txClient.agentAction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({ toolName: 'af_backfill_default_template' }),
        }),
      );
    });
  });

  // ── Case 3: dry-run mode — no writes ──────────────────────────────────────

  describe('dry-run mode', () => {
    it('returns created=1 count but does not call prisma.$transaction', async () => {
      prisma.project.findMany.mockResolvedValue([makeProject(PROJECT_A, FOUNDER_A)]);
      prisma.template.count.mockResolvedValue(0);

      const result = await service.backfillAllDefaults({ dryRun: true });

      expect(result).toEqual({ created: 1, skipped: 0, errors: 0 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.brandProfile.create).not.toHaveBeenCalled();
    });
  });
});
