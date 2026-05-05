import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, SuppressionStatus } from '@prisma/client';
import { SuppressionService } from './suppression.service.js';
import { SuppressionRepository } from './suppression.repository.js';
import { PrismaService } from '../../../database/prisma.service.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';

function makeSuppressionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000002',
    projectId: FAKE_PROJECT_ID,
    emailLower: 'test@example.com',
    status: SuppressionStatus.hard_bounce,
    source: 'postmark_webhook',
    reason: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('SuppressionService', () => {
  let service: SuppressionService;
  let repository: {
    findByProjectAndEmail: jest.Mock;
    findOrCreate: jest.Mock;
    create: jest.Mock;
  };
  let prisma: { trackedUser: { updateMany: jest.Mock } };

  beforeEach(async () => {
    repository = {
      findByProjectAndEmail: jest.fn(),
      findOrCreate: jest.fn(),
      create: jest.fn(),
    };
    prisma = {
      trackedUser: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SuppressionService,
        { provide: SuppressionRepository, useValue: repository },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<SuppressionService>(SuppressionService);
  });

  // ── isSuppressed ──────────────────────────────────────────────────────────

  describe('isSuppressed', () => {
    it('returns true when a row exists for the (projectId, email) pair', async () => {
      repository.findByProjectAndEmail.mockResolvedValue(makeSuppressionRow());

      const result = await service.isSuppressed(FAKE_PROJECT_ID, 'TEST@EXAMPLE.COM');

      expect(result).toBe(true);
      // Must lowercase before passing to repository
      expect(repository.findByProjectAndEmail).toHaveBeenCalledWith(
        FAKE_PROJECT_ID,
        'test@example.com',
      );
    });

    it('returns false when no row exists', async () => {
      repository.findByProjectAndEmail.mockResolvedValue(null);

      const result = await service.isSuppressed(FAKE_PROJECT_ID, 'unknown@example.com');

      expect(result).toBe(false);
    });

    it('lower-cases mixed-case email input before lookup', async () => {
      repository.findByProjectAndEmail.mockResolvedValue(null);

      await service.isSuppressed(FAKE_PROJECT_ID, 'User+Tag@DOMAIN.ORG');

      expect(repository.findByProjectAndEmail).toHaveBeenCalledWith(
        FAKE_PROJECT_ID,
        'user+tag@domain.org',
      );
    });
  });

  // ── suppress ──────────────────────────────────────────────────────────────

  describe('suppress', () => {
    it('creates a new suppression row and returns it', async () => {
      const row = makeSuppressionRow();
      repository.findOrCreate.mockResolvedValue({ row, created: true });

      const result = await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'test@example.com',
        status: SuppressionStatus.hard_bounce,
        source: 'postmark_webhook',
      });

      expect(result).toEqual(row);
      expect(repository.findOrCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: FAKE_PROJECT_ID,
          email: 'test@example.com',
          status: SuppressionStatus.hard_bounce,
          source: 'postmark_webhook',
        }),
      );
    });

    it('idempotency: returns existing row when P2002 is caught (created=false)', async () => {
      const existingRow = makeSuppressionRow();
      repository.findOrCreate.mockResolvedValue({ row: existingRow, created: false });

      const result = await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'test@example.com',
        status: SuppressionStatus.hard_bounce,
      });

      expect(result).toEqual(existingRow);
    });

    it('idempotency path: repository.findOrCreate is called only once per suppress call', async () => {
      const row = makeSuppressionRow();
      repository.findOrCreate.mockResolvedValue({ row, created: false });

      await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'duplicate@example.com',
        status: SuppressionStatus.complaint,
      });

      expect(repository.findOrCreate).toHaveBeenCalledTimes(1);
    });

    it('propagates unexpected errors from the repository', async () => {
      const unexpectedError = new Error('DB connection lost');
      repository.findOrCreate.mockRejectedValue(unexpectedError);

      await expect(
        service.suppress({
          projectId: FAKE_PROJECT_ID,
          email: 'test@example.com',
          status: SuppressionStatus.hard_bounce,
        }),
      ).rejects.toThrow('DB connection lost');
    });

    it('promotes the matching TrackedUser to lifecycle=unsubscribed on an `unsubscribe` suppression', async () => {
      repository.findOrCreate.mockResolvedValue({
        row: makeSuppressionRow({ status: SuppressionStatus.unsubscribe }),
        created: true,
      });
      prisma.trackedUser.updateMany.mockResolvedValue({ count: 1 });

      await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'opted-out@example.com',
        status: SuppressionStatus.unsubscribe,
        source: 'one_click',
      });

      expect(prisma.trackedUser.updateMany).toHaveBeenCalledWith({
        where: {
          projectId: FAKE_PROJECT_ID,
          email: { equals: 'opted-out@example.com', mode: 'insensitive' },
          lifecycleStage: { not: 'unsubscribed' },
        },
        data: { lifecycleStage: 'unsubscribed' },
      });
    });

    it('promotes the matching TrackedUser to lifecycle=unsubscribed on a `complaint` suppression', async () => {
      repository.findOrCreate.mockResolvedValue({
        row: makeSuppressionRow({ status: SuppressionStatus.complaint }),
        created: true,
      });
      prisma.trackedUser.updateMany.mockResolvedValue({ count: 1 });

      await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'reporter@example.com',
        status: SuppressionStatus.complaint,
        source: 'postmark_webhook',
      });

      expect(prisma.trackedUser.updateMany).toHaveBeenCalledTimes(1);
    });

    it('does NOT touch lifecycle on a `hard_bounce` suppression (bounce ≠ opt-out)', async () => {
      repository.findOrCreate.mockResolvedValue({
        row: makeSuppressionRow({ status: SuppressionStatus.hard_bounce }),
        created: true,
      });

      await service.suppress({
        projectId: FAKE_PROJECT_ID,
        email: 'unreachable@example.com',
        status: SuppressionStatus.hard_bounce,
        source: 'postmark_webhook',
      });

      expect(prisma.trackedUser.updateMany).not.toHaveBeenCalled();
    });
  });

  // ── SuppressionRepository P2002 idempotency (unit-testing the repo path) ──

  describe('SuppressionRepository.findOrCreate (P2002 idempotency simulation)', () => {
    it('repository.create called twice with same args returns two calls to findOrCreate', async () => {
      const row = makeSuppressionRow();
      // First call creates, second simulates idempotent return
      repository.findOrCreate
        .mockResolvedValueOnce({ row, created: true })
        .mockResolvedValueOnce({ row, created: false });

      const input = {
        projectId: FAKE_PROJECT_ID,
        email: 'test@example.com',
        status: SuppressionStatus.hard_bounce,
      };

      const r1 = await service.suppress(input);
      const r2 = await service.suppress(input);

      expect(r1).toEqual(r2);
      expect(repository.findOrCreate).toHaveBeenCalledTimes(2);
    });
  });
});

// ── Direct SuppressionRepository P2002 path (isolated) ───────────────────────

describe('SuppressionRepository P2002 handling', () => {
  it('catches P2002 and falls back to findByProjectAndEmail', async () => {
    const existingRow = {
      id: '00000000-0000-4000-8000-000000000002',
      projectId: '00000000-0000-4000-8000-000000000001',
      emailLower: 'bounce@example.com',
      status: SuppressionStatus.hard_bounce,
      source: 'postmark_webhook',
      reason: null,
      createdAt: new Date(),
    };

    const prismaMock = {
      suppression: {
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(existingRow),
      },
      onModuleInit: jest.fn().mockResolvedValue(undefined),
      onModuleDestroy: jest.fn().mockResolvedValue(undefined),
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
    };

    // Simulate P2002 on first create call
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });
    prismaMock.suppression.create.mockRejectedValue(p2002);

    const { SuppressionRepository: Repo } = await import('./suppression.repository.js');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        Repo,
        {
          provide: (await import('../../../database/prisma.service.js')).PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    const repo = module.get<InstanceType<typeof Repo>>(Repo);

    const result = await repo.findOrCreate({
      projectId: '00000000-0000-4000-8000-000000000001',
      email: 'Bounce@example.com',
      status: SuppressionStatus.hard_bounce,
      source: 'postmark_webhook',
    });

    expect(result.created).toBe(false);
    expect(result.row).toEqual(existingRow);
    expect(prismaMock.suppression.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.suppression.findUnique).toHaveBeenCalledTimes(1);
  });
});
