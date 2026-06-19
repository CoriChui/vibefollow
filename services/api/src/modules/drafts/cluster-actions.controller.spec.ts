/**
 * ClusterActionsController unit tests.
 *
 * Verifies that the HTTP layer correctly delegates to ClusterActionsService
 * and wraps the result in the { data } envelope. The service itself is mocked.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerRule, DraftStatus } from '@prisma/client';
import { ClusterActionsController } from './cluster-actions.controller.js';
import { ClusterActionsService } from './cluster-actions.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import type {
  BulkClusterActionDto,
  BulkClusterPostponeDto,
} from './dto/bulk-cluster-action.dto.js';

const FOUNDER_ID = 'founder-1';
const PROJECT_ID = '00000000-0000-4000-a000-000000000001';

// Minimal stub that satisfies FounderWithoutPassword for controller tests.
// Only `id` is consumed by controller methods; the other fields are required
// by the type but irrelevant to the delegation assertions here.
const FOUNDER_STUB = { id: FOUNDER_ID } as FounderWithoutPassword;

function makeServiceMock() {
  return {
    approveCluster: jest.fn(),
    skipCluster: jest.fn(),
    postponeCluster: jest.fn(),
    sendNowCluster: jest.fn(),
  };
}

describe('ClusterActionsController', () => {
  let controller: ClusterActionsController;
  let service: ReturnType<typeof makeServiceMock>;

  beforeEach(async () => {
    jest.clearAllMocks();
    service = makeServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ClusterActionsController],
      providers: [{ provide: ClusterActionsService, useValue: service }],
    }).compile();

    controller = module.get(ClusterActionsController);
  });

  describe('approve', () => {
    it('delegates to approveCluster and wraps result in { data }', async () => {
      const expected = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
        affected: 5,
      };
      service.approveCluster.mockResolvedValue(expected);

      const dto: BulkClusterActionDto = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
      };
      const result = await controller.approve(FOUNDER_STUB, PROJECT_ID, dto);

      expect(service.approveCluster).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID, dto);
      expect(result).toEqual({ data: expected });
    });
  });

  describe('skip', () => {
    it('delegates to skipCluster and wraps result in { data }', async () => {
      const expected = {
        triggerRule: TriggerRule.welcome,
        status: DraftStatus.pending,
        affected: 2,
      };
      service.skipCluster.mockResolvedValue(expected);

      const dto: BulkClusterActionDto = {
        triggerRule: TriggerRule.welcome,
        status: DraftStatus.pending,
      };
      const result = await controller.skip(FOUNDER_STUB, PROJECT_ID, dto);

      expect(service.skipCluster).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID, dto);
      expect(result).toEqual({ data: expected });
    });
  });

  describe('postpone', () => {
    it('delegates to postponeCluster and wraps result in { data }', async () => {
      const expected = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
        affected: 10,
      };
      service.postponeCluster.mockResolvedValue(expected);

      const dto: BulkClusterPostponeDto = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
        hours: 2,
      };
      const result = await controller.postpone(FOUNDER_STUB, PROJECT_ID, dto);

      expect(service.postponeCluster).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID, dto);
      expect(result).toEqual({ data: expected });
    });
  });

  describe('sendNow', () => {
    it('delegates to sendNowCluster and wraps result in { data }', async () => {
      const expected = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
        affected: 7,
      };
      service.sendNowCluster.mockResolvedValue(expected);

      const dto: BulkClusterActionDto = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
      };
      const result = await controller.sendNow(FOUNDER_STUB, PROJECT_ID, dto);

      expect(service.sendNowCluster).toHaveBeenCalledWith(FOUNDER_ID, PROJECT_ID, dto);
      expect(result).toEqual({ data: expected });
    });

    it('passes through errors from sendNowCluster without swallowing them', async () => {
      service.sendNowCluster.mockRejectedValue(new Error('project_not_found'));

      const dto: BulkClusterActionDto = {
        triggerRule: TriggerRule.onboarding_stall,
        status: DraftStatus.pending,
      };
      await expect(controller.sendNow(FOUNDER_STUB, PROJECT_ID, dto)).rejects.toThrow(
        'project_not_found',
      );
    });
  });
});
