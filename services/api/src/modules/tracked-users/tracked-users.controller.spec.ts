import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TrackedUsersController } from './tracked-users.controller.js';
import { ProjectsService } from '../projects/projects.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { TrackedUsersService } from './tracked-users.service.js';
import type { TrackedUserProfile } from '../lifecycle/lifecycle.types.js';

describe('TrackedUsersController', () => {
  let controller: TrackedUsersController;
  let projectsService: jest.Mocked<ProjectsService>;
  let lifecycleService: jest.Mocked<LifecycleService>;

  const projectId = '00000000-0000-4000-8000-000000000001';
  const trackedUserId = '00000000-0000-4000-8000-000000000002';
  const founderId = '00000000-0000-4000-8000-000000000003';

  const mockProfile: TrackedUserProfile = {
    id: trackedUserId,
    externalUserId: 'ext-123',
    email: 'user@example.com',
    timezone: 'UTC',
    lifecycleStage: 'activated',
    engagementScore: 10,
    lastEventAt: '2025-01-01T00:00:00.000Z',
    daysSinceLastEvent: 5,
    keyActionsDone: [{ name: 'Signup', count: 1, requiredCount: 1, satisfied: true }],
    keyActionsMissing: [{ name: 'Purchase', count: 0, requiredCount: 1, satisfied: false }],
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z',
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TrackedUsersController],
      providers: [
        {
          provide: ProjectsService,
          useValue: {
            getOwned: jest.fn(),
          },
        },
        {
          provide: LifecycleService,
          useValue: {
            buildProfile: jest.fn(),
          },
        },
        {
          provide: TrackedUsersService,
          useValue: {
            listForProject: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<TrackedUsersController>(TrackedUsersController);
    projectsService = module.get(ProjectsService);
    lifecycleService = module.get(LifecycleService);
  });

  describe('profile()', () => {
    it('calls projectsService.getOwned before lifecycleService.buildProfile', async () => {
      const callOrder: string[] = [];
      projectsService.getOwned.mockImplementation(() => {
        callOrder.push('getOwned');
        return Promise.resolve({} as import('@prisma/client').Project);
      });
      lifecycleService.buildProfile.mockImplementation(() => {
        callOrder.push('buildProfile');
        return Promise.resolve(mockProfile);
      });

      await controller.profile({ id: founderId }, projectId, trackedUserId);

      expect(callOrder).toEqual(['getOwned', 'buildProfile']);
      expect(projectsService.getOwned).toHaveBeenCalledWith(founderId, projectId);
      expect(lifecycleService.buildProfile).toHaveBeenCalledWith(projectId, trackedUserId);
    });

    it('does not call buildProfile if getOwned throws (cross-founder 404)', async () => {
      projectsService.getOwned.mockRejectedValue(
        new NotFoundException({ code: 'project_not_found', message: 'Project not found' }),
      );

      await expect(controller.profile({ id: founderId }, projectId, trackedUserId)).rejects.toThrow(
        NotFoundException,
      );

      expect(lifecycleService.buildProfile).not.toHaveBeenCalled();
    });

    it('returns { data: TrackedUserProfile } envelope', async () => {
      projectsService.getOwned.mockResolvedValue({} as import('@prisma/client').Project);
      lifecycleService.buildProfile.mockResolvedValue(mockProfile);

      const result = await controller.profile({ id: founderId }, projectId, trackedUserId);

      expect(result).toEqual({ data: mockProfile });
    });
  });
});
