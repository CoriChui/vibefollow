import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { KeyActionsService } from './key-actions.service.js';
import { PrismaService } from '../../database/prisma.service.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_KEY_ACTION_ID = '00000000-0000-4000-8000-000000000002';

function makeKeyActionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: FAKE_KEY_ACTION_ID,
    projectId: FAKE_PROJECT_ID,
    name: 'Test Action',
    eventNames: ['event_a'],
    requiredCount: 1,
    weight: 1,
    position: 0,
    isConversion: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('KeyActionsService', () => {
  let service: KeyActionsService;
  let prisma: {
    keyAction: {
      create: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      keyAction: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [KeyActionsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<KeyActionsService>(KeyActionsService);
  });

  // ── create ────────────────────────────────────────────────────────────────

  describe('create', () => {
    it('applies default values when optional fields are omitted', async () => {
      let capturedData: Record<string, unknown> = {};
      prisma.keyAction.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        capturedData = data;
        return Promise.resolve(makeKeyActionRow(data));
      });

      await service.create(FAKE_PROJECT_ID, { name: 'Action', eventNames: ['ev'] });

      expect(capturedData['requiredCount']).toBe(1);
      expect(capturedData['weight']).toBe(1);
      expect(capturedData['position']).toBe(0);
      expect(capturedData['isConversion']).toBe(false);
    });

    it('uses provided values when all optional fields are supplied', async () => {
      let capturedData: Record<string, unknown> = {};
      prisma.keyAction.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        capturedData = data;
        return Promise.resolve(makeKeyActionRow(data));
      });

      await service.create(FAKE_PROJECT_ID, {
        name: 'Full Action',
        eventNames: ['ev1', 'ev2'],
        requiredCount: 3,
        weight: 5,
        position: 2,
        isConversion: true,
      });

      expect(capturedData['requiredCount']).toBe(3);
      expect(capturedData['weight']).toBe(5);
      expect(capturedData['position']).toBe(2);
      expect(capturedData['isConversion']).toBe(true);
      expect(capturedData['eventNames']).toEqual(['ev1', 'ev2']);
    });

    it('throws ConflictException with code key_action_name_taken on P2002', async () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.0.0',
      });
      prisma.keyAction.create.mockRejectedValue(p2002);

      await expect(
        service.create(FAKE_PROJECT_ID, { name: 'Duplicate', eventNames: ['ev'] }),
      ).rejects.toMatchObject({
        response: {
          errors: expect.arrayContaining([
            expect.objectContaining({ code: 'key_action_name_taken' }),
          ]) as unknown[],
        },
      });

      await expect(
        service.create(FAKE_PROJECT_ID, { name: 'Duplicate', eventNames: ['ev'] }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws BadRequestException with code reserved_event_name when name is a standard event', async () => {
      await expect(
        service.create(FAKE_PROJECT_ID, { name: 'user_signed_up', eventNames: ['user_signed_up'] }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.create(FAKE_PROJECT_ID, { name: 'user_signed_up', eventNames: ['user_signed_up'] }),
      ).rejects.toMatchObject({
        response: {
          errors: expect.arrayContaining([
            expect.objectContaining({ code: 'reserved_event_name', field: 'name' }),
          ]) as unknown[],
        },
      });
    });

    it('rejects all 8 standard event names in create', async () => {
      const reserved = [
        'user_signed_up',
        'trial_started',
        'feature_used',
        'onboarding_step',
        'subscription_changed',
        'payment_failed',
        'trial_expiring',
        'user_invited',
      ];

      for (const name of reserved) {
        await expect(
          service.create(FAKE_PROJECT_ID, { name, eventNames: [name] }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });

  // ── listForProject ────────────────────────────────────────────────────────

  describe('listForProject', () => {
    it('orders by position asc then createdAt asc', async () => {
      prisma.keyAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID);

      expect(prisma.keyAction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: FAKE_PROJECT_ID },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        }),
      );
    });
  });

  // ── get ───────────────────────────────────────────────────────────────────

  describe('get', () => {
    it('returns the key action row when found', async () => {
      const row = makeKeyActionRow();
      prisma.keyAction.findFirst.mockResolvedValue(row);

      const result = await service.get(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID);

      expect(result).toEqual(row);
      expect(prisma.keyAction.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: FAKE_KEY_ACTION_ID, projectId: FAKE_PROJECT_ID } }),
      );
    });

    it('throws NotFoundException with code key_action_not_found when null', async () => {
      prisma.keyAction.findFirst.mockResolvedValue(null);

      await expect(service.get(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      await expect(service.get(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID)).rejects.toMatchObject({
        response: {
          errors: expect.arrayContaining([
            expect.objectContaining({ code: 'key_action_not_found' }),
          ]) as unknown[],
        },
      });
    });
  });

  // ── update ────────────────────────────────────────────────────────────────

  describe('update', () => {
    it('returns the updated row when count >= 1', async () => {
      const updatedRow = makeKeyActionRow({ name: 'Updated Name' });
      prisma.keyAction.updateMany.mockResolvedValue({ count: 1 });
      prisma.keyAction.findFirst.mockResolvedValue(updatedRow);

      const result = await service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, {
        name: 'Updated Name',
      });

      expect(result).toEqual(updatedRow);
    });

    it('throws NotFoundException when count is 0', async () => {
      prisma.keyAction.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { name: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ConflictException with code key_action_name_taken on P2002', async () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.0.0',
      });
      prisma.keyAction.updateMany.mockRejectedValue(p2002);

      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { name: 'Taken' }),
      ).rejects.toBeInstanceOf(ConflictException);

      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { name: 'Taken' }),
      ).rejects.toMatchObject({
        response: {
          errors: expect.arrayContaining([
            expect.objectContaining({ code: 'key_action_name_taken' }),
          ]) as unknown[],
        },
      });
    });

    it('throws BadRequestException with code reserved_event_name when updated name is a standard event', async () => {
      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { name: 'payment_failed' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { name: 'payment_failed' }),
      ).rejects.toMatchObject({
        response: {
          errors: expect.arrayContaining([
            expect.objectContaining({ code: 'reserved_event_name', field: 'name' }),
          ]) as unknown[],
        },
      });
    });

    it('does not throw reserved_event_name when dto.name is undefined', async () => {
      const updatedRow = makeKeyActionRow({ weight: 9 });
      prisma.keyAction.updateMany.mockResolvedValue({ count: 1 });
      prisma.keyAction.findFirst.mockResolvedValue(updatedRow);

      await expect(
        service.update(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID, { weight: 9 }),
      ).resolves.toEqual(updatedRow);
    });
  });

  // ── delete ────────────────────────────────────────────────────────────────

  describe('delete', () => {
    it('resolves (returns void) when count >= 1', async () => {
      prisma.keyAction.deleteMany.mockResolvedValue({ count: 1 });

      await expect(service.delete(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID)).resolves.toBeUndefined();
    });

    it('throws NotFoundException when count is 0', async () => {
      prisma.keyAction.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.delete(FAKE_PROJECT_ID, FAKE_KEY_ACTION_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
