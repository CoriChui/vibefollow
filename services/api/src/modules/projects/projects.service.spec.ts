import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';

const FAKE_PROJECT = {
  id: 'proj-uuid-1',
  founderId: 'founder-uuid-1',
  name: 'Test Project',
  timezone: 'UTC',
  status: 'active' as const,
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
    };
    triggerRuleConfig: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
    sequence: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      project: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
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
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [ProjectsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  describe('create', () => {
    it('creates a project with founderId, name, and timezone', async () => {
      prisma.project.create.mockResolvedValue(FAKE_PROJECT);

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
});
