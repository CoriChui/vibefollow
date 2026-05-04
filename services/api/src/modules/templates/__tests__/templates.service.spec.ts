/**
 * TemplatesService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TemplatesService } from '../templates.service.js';
import { PrismaService } from '../../../database/prisma.service.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEMPLATE_A = '00000000-0000-4000-8000-000000000010';
const TEMPLATE_B = '00000000-0000-4000-8000-000000000011';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000020';

function makeTemplate(id: string, isDefault: boolean, projectId = PROJECT_ID) {
  return {
    id,
    projectId,
    name: `plain-plain-v1`,
    status: 'active',
    isDefault,
    brandProfileId: null,
    brandSnapshot: {},
    slotDefaults: {},
    mjmlSkeleton: '',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Prisma mock
// ---------------------------------------------------------------------------

function makePrismaMock(opts: { defaultId: string | null; targetId: string }) {
  const templates: Map<string, ReturnType<typeof makeTemplate>> = new Map();

  if (opts.defaultId) {
    templates.set(opts.defaultId, makeTemplate(opts.defaultId, true));
  }
  if (!templates.has(opts.targetId)) {
    templates.set(opts.targetId, makeTemplate(opts.targetId, false));
  }

  const agentActions: Array<Record<string, unknown>> = [];

  const txClient = {
    template: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: { projectId: string; isDefault: boolean } }) => {
          if (!where.isDefault) return Promise.resolve(null);
          for (const t of templates.values()) {
            if (t.projectId === where.projectId && t.isDefault) {
              return Promise.resolve({ ...t });
            }
          }
          return Promise.resolve(null);
        }),
      update: jest
        .fn()
        .mockImplementation(
          ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<ReturnType<typeof makeTemplate>>;
          }) => {
            const t = templates.get(where.id);
            if (t) {
              Object.assign(t, data);
            }
            return Promise.resolve(t ?? null);
          },
        ),
    },
    agentAction: {
      create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
        agentActions.push(args.data);
        return Promise.resolve({ id: 'aa-uuid-1', ...args.data });
      }),
    },
  };

  return {
    template: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        return Promise.resolve(templates.get(where.id) ?? null);
      }),
    },
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: typeof txClient) => Promise<unknown>) => {
        return cb(txClient);
      }),
    _templates: templates,
    _agentActions: agentActions,
    _txClient: txClient,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('TemplatesService', () => {
  let service: TemplatesService;
  let prisma: ReturnType<typeof makePrismaMock>;

  async function buildModule(opts: { defaultId: string | null; targetId: string }) {
    prisma = makePrismaMock(opts);

    const module: TestingModule = await Test.createTestingModule({
      providers: [TemplatesService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<TemplatesService>(TemplatesService);
  }

  // ── Case 1: template not found → NotFoundException ────────────────────────

  describe('template not found', () => {
    it('throws NotFoundException when templateId does not exist in project', async () => {
      await buildModule({ defaultId: null, targetId: TEMPLATE_A });
      prisma.template.findUnique.mockResolvedValueOnce(null);

      await expect(service.setDefault(PROJECT_ID, 'nonexistent-uuid', FOUNDER_ID)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ── Case 2: already the default → idempotent (no writes) ──────────────────

  describe('idempotent — already default', () => {
    it('does not call template.update when the template is already default', async () => {
      await buildModule({ defaultId: TEMPLATE_A, targetId: TEMPLATE_A });

      await service.setDefault(PROJECT_ID, TEMPLATE_A, FOUNDER_ID);

      // The tx inner client's update should NOT have been called (idempotent path).
      expect(prisma._txClient.template.update).not.toHaveBeenCalled();
    });
  });

  // ── Case 3: swap default — demote A, promote B, emit AgentAction ──────────

  describe('swap default', () => {
    it('demotes prior default, promotes new default, and emits AgentAction', async () => {
      await buildModule({ defaultId: TEMPLATE_A, targetId: TEMPLATE_B });

      await service.setDefault(PROJECT_ID, TEMPLATE_B, FOUNDER_ID);

      // A should be demoted.
      const templateA = prisma._templates.get(TEMPLATE_A);
      expect(templateA?.isDefault).toBe(false);

      // B should be promoted.
      const templateB = prisma._templates.get(TEMPLATE_B);
      expect(templateB?.isDefault).toBe(true);

      // AgentAction should have been emitted.
      expect(prisma._agentActions).toHaveLength(1);
      expect(prisma._agentActions[0]).toMatchObject({
        toolName: 'af_set_default_template',
        beforeState: { templateId: TEMPLATE_A },
        afterState: { templateId: TEMPLATE_B },
      });
    });
  });
});
