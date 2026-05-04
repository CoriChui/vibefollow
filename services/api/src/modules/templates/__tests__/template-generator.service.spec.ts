/**
 * TemplateGeneratorService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * All Anthropic and Prisma calls are mocked — no DB or network I/O.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TemplateGeneratorService } from '../template-generator.service.js';
import { BrandProfileService } from '../../brand-profile/brand-profile.service.js';
import { SlotFillerService } from '../slot-filler.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { TemplateBudgetExceeded } from '../template-budget-exceeded.js';
import type { Slots } from '../slot-filler.service.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const BRAND_PROFILE_ID = '00000000-0000-4000-8000-000000000010';

function makeBrandProfile(
  vibe: 'minimal' | 'branded_card' | 'editorial' | 'plain' = 'branded_card',
  version = 1,
) {
  return {
    id: BRAND_PROFILE_ID,
    projectId: PROJECT_ID,
    capturedVersion: version,
    palette: { primary: '#FF5500', secondary: '#888888', accent: '#AAAAAA', neutral: '#EEEEEE' },
    typography: { display: 'Inter', body: 'Inter', mono: 'monospace' },
    voiceTokens: { tone: ['bold'], voiceSamples: ['Ship fast.'] },
    vibe,
    imageHints: { hero: 'photo' },
    rawSnapshot: null,
    capturedFromUrl: 'https://example.com',
    capturedAt: new Date(),
    triggeredBy: 'auto',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const FAKE_SLOTS: Slots = {
  subjectSamples: ['Subject A', 'Subject B', 'Subject C'],
  preheader: 'Preview text',
  greeting: 'Hi there,',
  bodyParagraphs: ['Para one.', 'Para two.'],
  ctaText: 'Get started',
};

// ── Prisma mock ───────────────────────────────────────────────────────────────

function makePrismaMock() {
  const templates: Map<string, Record<string, unknown>> = new Map();
  const templateVersions: Map<string, Record<string, unknown>> = new Map();
  const agentActions: Map<string, Record<string, unknown>> = new Map();
  let idCounter = 0;

  const nextId = () => `00000000-0000-4000-8000-0000000000${String(++idCounter).padStart(2, '0')}`;

  return {
    template: {
      count: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const t of templates.values()) {
          const matchProject = where.projectId ? t.projectId === where.projectId : true;
          const matchBrand =
            where.brandProfileId !== undefined ? t.brandProfileId === where.brandProfileId : true;
          const matchDefault =
            where.isDefault !== undefined ? t.isDefault === where.isDefault : true;
          if (matchProject && matchBrand && matchDefault) count++;
        }
        return Promise.resolve(count);
      }),
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const results: Record<string, unknown>[] = [];
        for (const t of templates.values()) {
          if (where.projectId && t.projectId !== where.projectId) continue;
          if (where.brandProfileId !== undefined && t.brandProfileId !== where.brandProfileId)
            continue;
          results.push(t);
        }
        return Promise.resolve(results);
      }),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const id = nextId();
        const row = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
        templates.set(id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          const id = where.id as string;
          const existing = templates.get(id);
          if (!existing) throw new Error('Template not found');
          const updated = { ...existing, ...data };
          templates.set(id, updated);
          return Promise.resolve(updated);
        },
      ),
    },
    templateVersion: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const id = nextId();
        const row = { id, ...data, createdAt: new Date() };
        templateVersions.set(id, row);
        return Promise.resolve(row);
      }),
    },
    agentAction: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const id = nextId();
        const row = { id, ...data, createdAt: new Date() };
        agentActions.set(id, row);
        return Promise.resolve(row);
      }),
    },
    project: {
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        if (where.id === PROJECT_ID) {
          return Promise.resolve({ id: PROJECT_ID, founderId: FOUNDER_ID });
        }
        return Promise.resolve(null);
      }),
    },
    brandProfile: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => {
      // Execute the transaction callback with the same mock
      return fn({
        template: {
          create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
            const id = nextId();
            const row = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
            templates.set(id, row);
            return Promise.resolve(row);
          }),
          update: jest.fn(
            ({
              where,
              data,
            }: {
              where: Record<string, unknown>;
              data: Record<string, unknown>;
            }) => {
              const id = where.id as string;
              const existing = templates.get(id);
              if (!existing) throw new Error('Template not found');
              const updated = { ...existing, ...data };
              templates.set(id, updated);
              return Promise.resolve(updated);
            },
          ),
        },
        templateVersion: {
          create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
            const id = nextId();
            const row = { id, ...data, createdAt: new Date() };
            templateVersions.set(id, row);
            return Promise.resolve(row);
          }),
        },
        agentAction: {
          create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
            const id = nextId();
            const row = { id, ...data, createdAt: new Date() };
            agentActions.set(id, row);
            return Promise.resolve(row);
          }),
        },
      });
    }),
    _templates: templates,
    _agentActions: agentActions,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TemplateGeneratorService', () => {
  let service: TemplateGeneratorService;
  let prismaMock: ReturnType<typeof makePrismaMock>;
  let brandProfileServiceMock: jest.Mocked<Pick<BrandProfileService, 'findActive'>>;
  let slotFillerMock: jest.Mocked<Pick<SlotFillerService, 'generateSlots'>>;

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    brandProfileServiceMock = { findActive: jest.fn() };
    slotFillerMock = { generateSlots: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateGeneratorService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: BrandProfileService, useValue: brandProfileServiceMock },
        { provide: SlotFillerService, useValue: slotFillerMock },
      ],
    }).compile();

    service = module.get(TemplateGeneratorService);
  });

  describe('missing BrandProfile', () => {
    it('throws NotFoundException when no active BrandProfile exists', async () => {
      brandProfileServiceMock.findActive.mockResolvedValue(null);

      await expect(service.preGenerateForProject(PROJECT_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('idempotency', () => {
    it('returns existing IDs when templates already exist for (projectId, brandProfileId)', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);

      // Seed existing templates
      prismaMock.template.count.mockResolvedValue(2);
      prismaMock.template.findMany.mockResolvedValue([
        { id: 'existing-id-1' },
        { id: 'existing-id-2' },
      ] as never);

      const result = await service.preGenerateForProject(PROJECT_ID);

      expect(result.templateIds).toEqual(['existing-id-1', 'existing-id-2']);
      expect(slotFillerMock.generateSlots).not.toHaveBeenCalled();
    });
  });

  describe('vibe=branded_card', () => {
    it('creates 3 templates (branded-card, minimal, editorial)', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      slotFillerMock.generateSlots.mockResolvedValue(FAKE_SLOTS);

      const result = await service.preGenerateForProject(PROJECT_ID);

      expect(result.templateIds).toHaveLength(3);
      expect(slotFillerMock.generateSlots).toHaveBeenCalledTimes(3);
    });
  });

  describe('vibe=plain', () => {
    it('creates 2 templates (plain, minimal)', async () => {
      const bp = makeBrandProfile('plain');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      slotFillerMock.generateSlots.mockResolvedValue(FAKE_SLOTS);

      const result = await service.preGenerateForProject(PROJECT_ID);

      expect(result.templateIds).toHaveLength(2);
      expect(slotFillerMock.generateSlots).toHaveBeenCalledTimes(2);
    });
  });

  describe('cost cap exceeded', () => {
    it('throws TemplateBudgetExceeded and creates failure AgentAction when budget is exceeded', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);

      // First slot call succeeds; second throws budget exceeded
      slotFillerMock.generateSlots
        .mockResolvedValueOnce(FAKE_SLOTS)
        .mockRejectedValueOnce(new TemplateBudgetExceeded(0.11, 0.1));

      await expect(service.preGenerateForProject(PROJECT_ID)).rejects.toThrow(
        TemplateBudgetExceeded,
      );

      // Best-effort failure AgentAction should have been written

      expect(prismaMock.agentAction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            toolName: 'af_pregenerate_templates_failed',
            status: 'failed',
          }),
        }),
      );
    });
  });

  describe('AgentAction emission', () => {
    it('emits slot-filler calls equal to skeleton count for branded_card', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      slotFillerMock.generateSlots.mockResolvedValue(FAKE_SLOTS);

      await service.preGenerateForProject(PROJECT_ID);

      // 3 templates → 3 slot-filler calls
      expect(slotFillerMock.generateSlots).toHaveBeenCalledTimes(3);
    });
  });

  describe('snapshot MJML-only invariant', () => {
    it('template rows do not contain a raw html field', async () => {
      const bp = makeBrandProfile('plain');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      slotFillerMock.generateSlots.mockResolvedValue(FAKE_SLOTS);

      await service.preGenerateForProject(PROJECT_ID);

      // Verify that created template rows do NOT have an 'html' field
      for (const template of prismaMock._templates.values()) {
        expect(template).not.toHaveProperty('html');
      }
    });
  });
});
