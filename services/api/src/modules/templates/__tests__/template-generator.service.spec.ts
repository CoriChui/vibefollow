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
import { ComponentDataGenerator } from '../components/component-data-generator.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { TemplateBudgetExceeded } from '../template-budget-exceeded.js';
import type { Composition } from '../components/types.js';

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
    voiceFineTune: null,
    voiceSampleCount: null,
    voiceAnalyzedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeFakeOutput(vibe: 'minimal' | 'branded-card' | 'editorial' | 'plain'): {
  composition: Composition;
  subjectSamples: [string, string, string];
} {
  const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    composition: {
      vibe,
      components: [
        { id: id(1), type: 'preheader', text: 'Preview text' },
        { id: id(2), type: 'greeting', text: 'Hi there,' },
        ...(vibe === 'editorial'
          ? [
              {
                id: id(3),
                type: 'body_with_drop_cap' as const,
                paragraphs: ['Para one.', 'Para two.'],
              },
            ]
          : [{ id: id(3), type: 'body' as const, paragraphs: ['Para one.', 'Para two.'] }]),
        {
          id: id(4),
          type: 'cta',
          variant: vibe === 'plain' ? 'link' : 'button',
          label: 'Get started',
          url: '#',
        },
        { id: id(5), type: 'signature', name: 'The team' },
        { id: id(6), type: 'footer' },
      ],
    },
    subjectSamples: ['Subject A', 'Subject B', 'Subject C'],
  };
}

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
      deleteMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, t] of templates) {
          if (!where.projectId || t.projectId === where.projectId) {
            templates.delete(id);
            count++;
          }
        }
        return Promise.resolve({ count });
      }),
    },
    setting: {
      // Phase 2: preGenerateForProject resolves setting.language. Default null ⇒ en.
      findUnique: jest.fn((): Promise<{ language: string | null } | null> => Promise.resolve(null)),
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
  let dataGeneratorMock: jest.Mocked<Pick<ComponentDataGenerator, 'generate'>>;

  beforeEach(async () => {
    prismaMock = makePrismaMock();
    brandProfileServiceMock = { findActive: jest.fn() };
    dataGeneratorMock = { generate: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateGeneratorService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: BrandProfileService, useValue: brandProfileServiceMock },
        { provide: ComponentDataGenerator, useValue: dataGeneratorMock },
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
      expect(dataGeneratorMock.generate).not.toHaveBeenCalled();
    });
  });

  describe('vibe=branded_card', () => {
    it('creates 1 template via the component data generator', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('branded-card'));

      const result = await service.preGenerateForProject(PROJECT_ID);

      expect(result.templateIds).toHaveLength(1);
      expect(dataGeneratorMock.generate).toHaveBeenCalledTimes(1);
      expect(dataGeneratorMock.generate.mock.calls[0][0].vibe).toBe('branded-card');
    });
  });

  describe('vibe=plain', () => {
    it('creates 1 template with vibe=plain composition', async () => {
      const bp = makeBrandProfile('plain');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('plain'));

      const result = await service.preGenerateForProject(PROJECT_ID);

      expect(result.templateIds).toHaveLength(1);
      expect(dataGeneratorMock.generate.mock.calls[0][0].vibe).toBe('plain');
    });
  });

  describe('cost cap exceeded', () => {
    it('throws TemplateBudgetExceeded and creates failure AgentAction when budget is exceeded', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);

      dataGeneratorMock.generate.mockRejectedValueOnce(new TemplateBudgetExceeded(0.11, 0.1));

      await expect(service.preGenerateForProject(PROJECT_ID)).rejects.toThrow(
        TemplateBudgetExceeded,
      );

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
    it('emits exactly one data-generator call per pre-generation', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('branded-card'));

      await service.preGenerateForProject(PROJECT_ID);

      expect(dataGeneratorMock.generate).toHaveBeenCalledTimes(1);
    });
  });

  describe('language + moment passthrough (Phase 2 / Task 3)', () => {
    it('resolves the project language and passes it (plus moment: welcome) to the generator', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('branded-card'));
      prismaMock.setting.findUnique.mockResolvedValue({ language: 'ru' });

      await service.preGenerateForProject(PROJECT_ID);

      const genArg = dataGeneratorMock.generate.mock.calls[0][0];
      expect(genArg.language).toBe('ru');
      expect(genArg.moment).toBe('welcome');
    });

    it('defaults to en when the project has no language set', async () => {
      const bp = makeBrandProfile('plain');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('plain'));
      // setting.findUnique defaults to null ⇒ en.

      await service.preGenerateForProject(PROJECT_ID);

      const genArg = dataGeneratorMock.generate.mock.calls[0][0];
      expect(genArg.language).toBe('en');
      expect(genArg.moment).toBe('welcome');
    });
  });

  describe('regenerateDefaultForProject (Phase 2 / Task 5)', () => {
    it('deletes existing templates then re-generates in the current language', async () => {
      const bp = makeBrandProfile('branded_card');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('branded-card'));
      prismaMock.setting.findUnique.mockResolvedValue({ language: 'ru' });

      await service.regenerateDefaultForProject(PROJECT_ID);

      // Old templates wiped so the idempotency guard doesn't no-op.
      expect(prismaMock.template.deleteMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
      });
      // Regenerated in the new language.
      const genArg = dataGeneratorMock.generate.mock.calls[0][0];
      expect(genArg.language).toBe('ru');
    });
  });

  describe('persisted shape', () => {
    it('writes slotDefaults.composition and snapshot.composition; no raw html', async () => {
      const bp = makeBrandProfile('plain');
      brandProfileServiceMock.findActive.mockResolvedValue(bp);
      prismaMock.template.count.mockResolvedValue(0);
      prismaMock.template.findMany.mockResolvedValue([]);
      dataGeneratorMock.generate.mockResolvedValue(makeFakeOutput('plain'));

      await service.preGenerateForProject(PROJECT_ID);

      for (const template of prismaMock._templates.values()) {
        expect(template).not.toHaveProperty('html');
        const slotDefaults = template.slotDefaults as Record<string, unknown>;
        expect(slotDefaults).toHaveProperty('composition');
      }
    });
  });
});
