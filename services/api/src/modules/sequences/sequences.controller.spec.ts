import { Test, TestingModule } from '@nestjs/testing';
import { SequencesController } from './sequences.controller.js';
import { SequencesService } from './sequences.service.js';
import { SequenceEnrollmentService } from './sequence-enrollment.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

const mockSequencesService = {
  list: jest.fn(),
  getDetail: jest.fn(),
  create: jest.fn(),
  activate: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
};

const mockEnrollmentService = {
  enroll: jest.fn(),
  reEnroll: jest.fn(),
};

const mockProjectsService = {
  getOwned: jest.fn(),
};

const fakeFounder: FounderWithoutPassword = {
  id: 'founder-1',
  email: 'founder@example.com',
  name: 'Test Founder',
  googleSub: null,
  avatarUrl: null,
  status: 'active',
  lastLoginAt: null,
  plan: 'trial',
  planExpiresAt: null,
  planAnniversary: null,
  stripeCustomerId: null,
  chatFirstUiMode: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('SequencesController', () => {
  let controller: SequencesController;

  beforeEach(async () => {
    jest.clearAllMocks();

    mockProjectsService.getOwned.mockResolvedValue({ id: 'proj-1' });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SequencesController],
      providers: [
        { provide: ProjectsService, useValue: mockProjectsService },
        { provide: SequencesService, useValue: mockSequencesService },
        { provide: SequenceEnrollmentService, useValue: mockEnrollmentService },
      ],
    }).compile();

    controller = module.get<SequencesController>(SequencesController);
  });

  it('list() returns wrapped sequences', async () => {
    const sequences = [{ id: 'seq-1' }, { id: 'seq-2' }];
    mockSequencesService.list.mockResolvedValue(sequences);

    const result = await controller.list(fakeFounder, 'proj-1');

    expect(result).toEqual({ data: sequences });
    expect(mockProjectsService.getOwned).toHaveBeenCalledWith('founder-1', 'proj-1');
    expect(mockSequencesService.list).toHaveBeenCalledWith('proj-1');
  });

  it('getDetail() returns wrapped sequence detail', async () => {
    const detail = { id: 'seq-1', steps: [], enrollmentCount: 10 };
    mockSequencesService.getDetail.mockResolvedValue(detail);

    const result = await controller.getDetail(fakeFounder, 'proj-1', 'seq-1');

    expect(result).toEqual({ data: detail });
    expect(mockProjectsService.getOwned).toHaveBeenCalledWith('founder-1', 'proj-1');
  });

  it('create() with audienceId + 3 steps → Sequence created', async () => {
    const dto = {
      name: 'Onboarding',
      audienceId: 'aud-1',
      steps: [
        { templateId: 'tpl-1', delayHours: 2 },
        { templateId: 'tpl-2', delayHours: 24 },
        { templateId: 'tpl-3', delayHours: 72 },
      ],
    };
    const created = { id: 'seq-new', name: 'Onboarding', steps: dto.steps };
    mockSequencesService.create.mockResolvedValue(created);

    const result = await controller.create(fakeFounder, 'proj-1', dto);

    expect(result).toEqual({ data: created });
    expect(mockSequencesService.create).toHaveBeenCalledWith({
      projectId: 'proj-1',
      founderId: 'founder-1',
      name: 'Onboarding',
      audienceId: 'aud-1',
      steps: dto.steps,
    });
  });

  it('pause() → all enrollments paused; calls AgentAction via service', async () => {
    mockSequencesService.pause.mockResolvedValue(undefined);

    await controller.pause(fakeFounder, 'proj-1', 'seq-1');

    expect(mockSequencesService.pause).toHaveBeenCalledWith('proj-1', 'founder-1', 'seq-1');
  });

  it('resume() calls service.resume', async () => {
    mockSequencesService.resume.mockResolvedValue(undefined);

    await controller.resume(fakeFounder, 'proj-1', 'seq-1');

    expect(mockSequencesService.resume).toHaveBeenCalledWith('proj-1', 'founder-1', 'seq-1');
  });

  it('enroll() without confirmationToken calls enroll service', async () => {
    const enrollResult = { result: 'enrolled', enrollmentId: 'enroll-1', firstSendAt: new Date() };
    mockEnrollmentService.enroll.mockResolvedValue(enrollResult);

    const dto = { trackedUserId: 'user-1' };
    const result = await controller.enroll(fakeFounder, 'proj-1', 'seq-1', dto);

    expect(result).toEqual({ data: enrollResult });
    expect(mockProjectsService.getOwned).toHaveBeenCalledWith('founder-1', 'proj-1');
    expect(mockEnrollmentService.enroll).toHaveBeenCalledWith({
      projectId: 'proj-1',
      sequenceId: 'seq-1',
      trackedUserId: 'user-1',
    });
  });

  it('enroll() with confirmationToken calls reEnroll service', async () => {
    const enrollResult = {
      result: 'enrolled',
      enrollmentId: 'enroll-new',
      firstSendAt: new Date(),
    };
    mockEnrollmentService.reEnroll.mockResolvedValue(enrollResult);

    const dto = { trackedUserId: 'user-1', confirmationToken: 'token-xyz' };
    const result = await controller.enroll(fakeFounder, 'proj-1', 'seq-1', dto);

    expect(result).toEqual({ data: enrollResult });
    expect(mockProjectsService.getOwned).toHaveBeenCalledWith('founder-1', 'proj-1');
    expect(mockEnrollmentService.reEnroll).toHaveBeenCalledWith({
      projectId: 'proj-1',
      sequenceId: 'seq-1',
      trackedUserId: 'user-1',
      confirmationToken: 'token-xyz',
    });
  });
});
