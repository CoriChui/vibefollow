import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';

const FAKE_PROJECT = {
  id: 'proj-uuid-1',
  founderId: 'founder-uuid-1',
  name: 'Test Project',
  timezone: 'UTC',
  status: 'active' as const,
  firstEventReceivedAt: null,
  onboardingCompletedStep: 0,
  homepageUrl: null,
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-01T00:00:00Z'),
};

describe('ProjectsService', () => {
  let service: ProjectsService;
  let prisma: {
    project: {
      create: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    triggerRuleConfig: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
    sequence: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
    founder: {
      findUniqueOrThrow: jest.Mock;
    };
    productFacts?: { findUnique: jest.Mock };
    domain?: { findUnique: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      project: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      // Seed-related mocks: no existing rule configs, so create is called for each kind.
      // The seed function selects `{ id: true }` on triggerRuleConfig.create — the mock
      // must therefore return an object with an `id` so the downstream
      // ensureDefaultSequenceForRuleConfig call has a valid ruleConfig id to use.
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'rule-config-stub' }),
      },
      // Per-rule default Sequence + steps are seeded alongside each ruleConfig.
      sequence: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'sequence-stub' }),
      },
      founder: {
        // Default: trial plan (cap = 1). Tests can override per-case.
        findUniqueOrThrow: jest.fn().mockResolvedValue({ plan: 'trial' }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: MetaConversionsService,
          useValue: { sendCustomEvent: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  describe('create', () => {
    it('creates a project with founderId, name, and timezone when under cap', async () => {
      prisma.project.create.mockResolvedValue(FAKE_PROJECT);
      // Trial cap = 1, current count = 0 → allowed
      prisma.project.count.mockResolvedValueOnce(0);

      const result = await service.create('founder-uuid-1', {
        name: 'Test Project',
        timezone: 'UTC',
      });

      expect(prisma.project.create).toHaveBeenCalledWith({
        data: {
          founderId: 'founder-uuid-1',
          name: 'Test Project',
          timezone: 'UTC',
        },
      });
      expect(result).toEqual(FAKE_PROJECT);
    });

    it('throws 402 project_limit_reached when at trial cap (1)', async () => {
      prisma.project.count.mockResolvedValueOnce(1); // already 1 → cap hit

      await expect(
        service.create('founder-uuid-1', { name: 'Second', timezone: 'UTC' }),
      ).rejects.toThrow(HttpException);
      expect(prisma.project.create).not.toHaveBeenCalled();
    });

    it('allows multiple projects on growing (cap 3)', async () => {
      prisma.founder.findUniqueOrThrow.mockResolvedValueOnce({ plan: 'growing' });
      prisma.project.count.mockResolvedValueOnce(2); // 2 existing, cap is 3
      prisma.project.create.mockResolvedValue(FAKE_PROJECT);

      await expect(
        service.create('founder-uuid-1', { name: 'Third', timezone: 'UTC' }),
      ).resolves.toEqual(FAKE_PROJECT);
    });

    it('blocks growing founder at 3 projects', async () => {
      prisma.founder.findUniqueOrThrow.mockResolvedValueOnce({ plan: 'growing' });
      prisma.project.count.mockResolvedValueOnce(3);

      try {
        await service.create('founder-uuid-1', { name: 'Fourth', timezone: 'UTC' });
        fail('expected throw');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        const body = (err as HttpException).getResponse() as {
          errors: Array<{ code: string; message: string }>;
        };
        expect(body.errors[0].code).toBe('project_limit_reached');
        expect(body.errors[0].message).toMatch(/up to 3 projects/);
      }
    });

    it('never blocks enterprise (unlimited)', async () => {
      prisma.founder.findUniqueOrThrow.mockResolvedValueOnce({ plan: 'enterprise' });
      // count is not even checked for enterprise — skip mocking it
      prisma.project.create.mockResolvedValue(FAKE_PROJECT);

      await expect(
        service.create('founder-uuid-1', { name: 'Big', timezone: 'UTC' }),
      ).resolves.toEqual(FAKE_PROJECT);
    });
  });

  describe('listForFounder', () => {
    it('scopes findMany to founderId', async () => {
      prisma.project.findMany.mockResolvedValue([FAKE_PROJECT]);
      prisma.project.count.mockResolvedValue(1);

      await service.listForFounder('founder-uuid-1', { offset: 0, limit: 20 });

      expect(prisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { founderId: 'founder-uuid-1' } }),
      );
    });

    it('returns {rows, total} shape', async () => {
      prisma.project.findMany.mockResolvedValue([FAKE_PROJECT]);
      prisma.project.count.mockResolvedValue(5);

      const result = await service.listForFounder('founder-uuid-1', { offset: 0, limit: 20 });

      expect(result).toHaveProperty('rows');
      expect(result).toHaveProperty('total', 5);
      expect(result.rows).toEqual([FAKE_PROJECT]);
    });

    it('passes offset and limit to findMany', async () => {
      prisma.project.findMany.mockResolvedValue([]);
      prisma.project.count.mockResolvedValue(0);

      await service.listForFounder('founder-uuid-1', { offset: 10, limit: 5 });

      expect(prisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 5 }),
      );
    });
  });

  describe('getOwned', () => {
    it('throws NotFoundException for a project belonging to another founder (findFirst returns null)', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.getOwned('founder-uuid-1', 'proj-uuid-other')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException with code project_not_found', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.getOwned('founder-uuid-1', 'proj-uuid-other')).rejects.toMatchObject({
        response: { code: 'project_not_found' },
      });
    });

    it('returns the project when found and owned', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);

      const result = await service.getOwned('founder-uuid-1', 'proj-uuid-1');

      expect(prisma.project.findFirst).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1', founderId: 'founder-uuid-1' },
      });
      expect(result).toEqual(FAKE_PROJECT);
    });
  });

  describe('updateStatus', () => {
    it('flips an active project to paused_manual', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);
      prisma.project.update.mockResolvedValue({ ...FAKE_PROJECT, status: 'paused_manual' });

      const result = await service.updateStatus('founder-uuid-1', 'proj-uuid-1', 'paused_manual');

      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1' },
        data: { status: 'paused_manual' },
      });
      expect(result.status).toBe('paused_manual');
    });

    it('is a no-op when status already matches', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);

      const result = await service.updateStatus('founder-uuid-1', 'proj-uuid-1', 'active');

      expect(prisma.project.update).not.toHaveBeenCalled();
      expect(result).toEqual(FAKE_PROJECT);
    });

    it('refuses to mutate a project owned by another founder', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(
        service.updateStatus('founder-uuid-1', 'proj-uuid-other', 'paused_manual'),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.project.update).not.toHaveBeenCalled();
    });
  });

  describe('updateDetails', () => {
    it('renames a project when the new name differs', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);
      prisma.project.update.mockResolvedValue({ ...FAKE_PROJECT, name: 'Renamed' });

      const result = await service.updateDetails('founder-uuid-1', 'proj-uuid-1', {
        name: 'Renamed',
      });

      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1' },
        data: { name: 'Renamed', timezone: FAKE_PROJECT.timezone, homepageUrl: null },
      });
      expect(result.name).toBe('Renamed');
    });

    it('updates timezone when only timezone is patched', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);
      prisma.project.update.mockResolvedValue({ ...FAKE_PROJECT, timezone: 'Asia/Tashkent' });

      const result = await service.updateDetails('founder-uuid-1', 'proj-uuid-1', {
        timezone: 'Asia/Tashkent',
      });

      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1' },
        data: { name: FAKE_PROJECT.name, timezone: 'Asia/Tashkent', homepageUrl: null },
      });
      expect(result.timezone).toBe('Asia/Tashkent');
    });

    it('is a no-op when both fields already match', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);

      const result = await service.updateDetails('founder-uuid-1', 'proj-uuid-1', {
        name: FAKE_PROJECT.name,
        timezone: FAKE_PROJECT.timezone,
      });

      expect(prisma.project.update).not.toHaveBeenCalled();
      expect(result).toEqual(FAKE_PROJECT);
    });

    it('trims whitespace and ignores empty-string patches', async () => {
      prisma.project.findFirst.mockResolvedValue(FAKE_PROJECT);
      prisma.project.update.mockResolvedValue({ ...FAKE_PROJECT, name: 'Trimmed' });

      const result = await service.updateDetails('founder-uuid-1', 'proj-uuid-1', {
        name: '   Trimmed   ',
        timezone: '   ', // empty after trim → keep existing
      });

      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1' },
        data: { name: 'Trimmed', timezone: FAKE_PROJECT.timezone, homepageUrl: null },
      });
      expect(result.name).toBe('Trimmed');
    });

    it('refuses to mutate a project owned by another founder', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(
        service.updateDetails('founder-uuid-1', 'proj-uuid-other', { name: 'Hijack' }),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.project.update).not.toHaveBeenCalled();
    });
  });

  describe('advanceOnboarding', () => {
    it('bumps onboardingCompletedStep when the new step is higher', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...FAKE_PROJECT, onboardingCompletedStep: 1 });
      prisma.project.update.mockResolvedValue({ ...FAKE_PROJECT, onboardingCompletedStep: 3 });

      const result = await service.advanceOnboarding('founder-uuid-1', 'proj-uuid-1', 3);

      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj-uuid-1' },
        data: { onboardingCompletedStep: 3 },
      });
      expect(result.onboardingCompletedStep).toBe(3);
    });

    it('is a no-op when the requested step is not higher', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...FAKE_PROJECT, onboardingCompletedStep: 4 });

      const result = await service.advanceOnboarding('founder-uuid-1', 'proj-uuid-1', 2);

      expect(prisma.project.update).not.toHaveBeenCalled();
      expect(result.onboardingCompletedStep).toBe(4);
    });

    it('refuses to advance a project owned by another founder', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(
        service.advanceOnboarding('founder-uuid-1', 'proj-uuid-other', 3),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.project.update).not.toHaveBeenCalled();
    });
  });

  describe('getOnboardingState', () => {
    it('returns project + step + productFacts + domain', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...FAKE_PROJECT, onboardingCompletedStep: 2 });
      // Wire up the new prisma calls in the mock.
      prisma.productFacts = { findUnique: jest.fn().mockResolvedValue({ facts: { foo: 'bar' } }) };
      prisma.domain = {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'dom-1', name: 'acme.io', dkimVerified: true }),
      };

      const result = await service.getOnboardingState('founder-uuid-1', 'proj-uuid-1');

      expect(result.onboardingCompletedStep).toBe(2);
      expect(result.productFacts).toEqual({ facts: { foo: 'bar' } });
      expect(result.domain).toEqual({ id: 'dom-1', name: 'acme.io', dkimVerified: true });
    });

    it('returns null productFacts and domain when neither row exists', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...FAKE_PROJECT, onboardingCompletedStep: 0 });
      prisma.productFacts = { findUnique: jest.fn().mockResolvedValue(null) };
      prisma.domain = { findUnique: jest.fn().mockResolvedValue(null) };

      const result = await service.getOnboardingState('founder-uuid-1', 'proj-uuid-1');

      expect(result.productFacts).toBeNull();
      expect(result.domain).toBeNull();
      expect(result.onboardingCompletedStep).toBe(0);
    });
  });

  describe('delete', () => {
    it('deletes an owned project and returns its id', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'proj-1', founderId: 'f1', name: 'X' });
      prisma.project.delete.mockResolvedValue({ id: 'proj-1' });

      const result = await service.delete('f1', 'proj-1');

      expect(prisma.project.delete).toHaveBeenCalledWith({ where: { id: 'proj-1' } });
      expect(result).toEqual({ id: 'proj-1' });
    });

    it('throws project_not_found and does not delete when the founder does not own it', async () => {
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.delete('f1', 'proj-x')).rejects.toMatchObject({
        response: { code: 'project_not_found' },
      });
      expect(prisma.project.delete).not.toHaveBeenCalled();
    });
  });
});
