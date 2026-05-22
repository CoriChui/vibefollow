/**
 * Unit tests for ImportsService.
 *
 * These exercise the lifecycle methods (create → preview → confirm →
 * cancel) against a mock Prisma + queue. The CSV parsing, AI mapping,
 * and processor logic have their own dedicated specs; here we focus on
 * the orchestration: file-size enforcement, in-flight gating,
 * status-transition validation, error envelopes.
 */

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { CSV_IMPORT_LIMITS } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { ImportsService } from './imports.service.js';
import { CsvColumnMapperService } from './csv-column-mapper.service.js';

function makePrismaMock() {
  const importJob = {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn(),
    update: jest.fn(),
  };
  const importJobBlob = {
    create: jest.fn(),
  };
  const importRowError = {
    findMany: jest.fn().mockResolvedValue([]),
  };
  return {
    importJob,
    importJobBlob,
    importRowError,
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: unknown) => Promise<unknown>) =>
        cb({ importJob, importJobBlob }),
      ),
  };
}

function makeFile(
  csv: string,
  opts: { name?: string; size?: number; mimetype?: string } = {},
): Express.Multer.File {
  const buf = Buffer.from(csv, 'utf-8');
  return {
    fieldname: 'file',
    originalname: opts.name ?? 'test.csv',
    encoding: '7bit',
    mimetype: opts.mimetype ?? 'text/csv',
    size: opts.size ?? buf.length,
    buffer: buf,
    stream: undefined as never,
    destination: '',
    filename: '',
    path: '',
  };
}

function makeJobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    projectId: 'proj-1',
    founderId: 'founder-1',
    status: 'mapping_pending',
    filename: 'test.csv',
    sizeBytes: 100,
    detectedHeaders: ['Email', 'Name'],
    aiMappingJson: null,
    columnMappingJson: null,
    fireWelcomeEmails: false,
    rowsTotal: 0,
    rowsCreated: 0,
    rowsUpdated: 0,
    rowsSkipped: 0,
    rowsErrored: 0,
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    createdAt: new Date('2026-05-22T10:00:00Z'),
    updatedAt: new Date('2026-05-22T10:00:00Z'),
    ...overrides,
  };
}

describe('ImportsService', () => {
  let service: ImportsService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let mapper: { suggest: jest.Mock };
  let queue: { add: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    mapper = { suggest: jest.fn().mockResolvedValue(null) };
    queue = { add: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ImportsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CsvColumnMapperService, useValue: mapper },
        { provide: getQueueToken(QueueName.CsvImport), useValue: queue },
      ],
    }).compile();

    service = module.get(ImportsService);
  });

  // ── create ───────────────────────────────────────────────────────────

  describe('create', () => {
    const validCsv = 'Email,Name\nuser1@example.com,User One\nuser2@example.com,User Two\n';

    it('throws BadRequest when file is missing', async () => {
      await expect(
        service.create('founder-1', 'proj-1', undefined as unknown as Express.Multer.File),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws BadRequest when file exceeds the size cap', async () => {
      const file = makeFile(validCsv, { size: CSV_IMPORT_LIMITS.maxFileBytes + 1 });
      await expect(service.create('founder-1', 'proj-1', file)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('throws Conflict when another import is in flight', async () => {
      prisma.importJob.count.mockResolvedValueOnce(1);
      const file = makeFile(validCsv);
      await expect(service.create('founder-1', 'proj-1', file)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('throws BadRequest for empty CSV', async () => {
      const file = makeFile('');
      await expect(service.create('founder-1', 'proj-1', file)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('throws BadRequest when headers row is empty', async () => {
      const file = makeFile(',,,\n');
      await expect(service.create('founder-1', 'proj-1', file)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('creates a mapping_pending job with detected headers and stored blob', async () => {
      const file = makeFile(validCsv);
      prisma.importJob.create.mockResolvedValue(
        makeJobRow({
          filename: 'test.csv',
          sizeBytes: file.size,
          detectedHeaders: ['Email', 'Name'],
        }),
      );

      const result = await service.create('founder-1', 'proj-1', file);

      expect(result.status).toBe('mapping_pending');
      expect(result.detectedHeaders).toEqual(['Email', 'Name']);
      const createArg = (
        prisma.importJob.create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect(createArg.data.projectId).toBe('proj-1');
      expect(createArg.data.founderId).toBe('founder-1');
      expect(createArg.data.status).toBe('mapping_pending');
      expect(prisma.importJobBlob.create).toHaveBeenCalledTimes(1);
    });

    it('persists the AI mapping suggestion when the mapper succeeds', async () => {
      mapper.suggest.mockResolvedValueOnce({
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Name'],
      });
      prisma.importJob.create.mockResolvedValue(makeJobRow());

      const file = makeFile(validCsv);
      await service.create('founder-1', 'proj-1', file);

      const createArg = (
        prisma.importJob.create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect((createArg.data.aiMappingJson as Record<string, unknown>).email).toBe('Email');
    });

    it('degrades gracefully when the AI mapper throws', async () => {
      mapper.suggest.mockRejectedValueOnce(new Error('anthropic down'));
      prisma.importJob.create.mockResolvedValue(makeJobRow({ aiMappingJson: null }));

      const file = makeFile(validCsv);
      const result = await service.create('founder-1', 'proj-1', file);

      // Should still succeed — wizard falls back to a blank mapping.
      expect(result.status).toBe('mapping_pending');
      expect(result.aiMapping).toBeNull();
    });
  });

  // ── get ──────────────────────────────────────────────────────────────

  describe('get', () => {
    it('throws NotFound when the job does not exist or belongs to a different project', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(null);
      await expect(service.get('proj-1', 'job-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns the DTO when the job exists', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow());
      const result = await service.get('proj-1', 'job-1');
      expect(result.id).toBe('job-1');
      expect(result.status).toBe('mapping_pending');
    });
  });

  // ── confirm ──────────────────────────────────────────────────────────

  describe('confirm', () => {
    const baseDto = {
      columnMapping: {
        email: 'Email',
        external_user_id: 'Name',
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: [],
      },
      fireWelcomeEmails: false,
    };

    it('throws NotFound when the job is missing', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(null);
      await expect(service.confirm('proj-1', 'job-1', baseDto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('throws BadRequest when the job is not in mapping_pending state', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow({ status: 'importing' }));
      await expect(service.confirm('proj-1', 'job-1', baseDto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('throws BadRequest when both email and external_user_id are unmapped', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow());
      await expect(
        service.confirm('proj-1', 'job-1', {
          ...baseDto,
          columnMapping: { ...baseDto.columnMapping, email: null, external_user_id: null },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('flips to queued and enqueues the worker on a valid confirm', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow());
      prisma.importJob.update.mockResolvedValueOnce(makeJobRow({ status: 'queued' }));

      const result = await service.confirm('proj-1', 'job-1', baseDto);

      expect(result.status).toBe('queued');
      expect(queue.add).toHaveBeenCalledWith(
        'csv-import.run',
        { importJobId: 'job-1' },
        expect.objectContaining({ removeOnComplete: true }),
      );
    });
  });

  // ── cancel ───────────────────────────────────────────────────────────

  describe('cancel', () => {
    it('throws NotFound when the job is missing', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(null);
      await expect(service.cancel('proj-1', 'job-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws BadRequest when the job is already completed', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow({ status: 'completed' }));
      await expect(service.cancel('proj-1', 'job-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('flips to cancelled on an in-flight job', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(makeJobRow({ status: 'importing' }));
      prisma.importJob.update.mockResolvedValueOnce(makeJobRow({ status: 'cancelled' }));

      const result = await service.cancel('proj-1', 'job-1');

      expect(result.status).toBe('cancelled');
      const updateArg = (
        prisma.importJob.update.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect(updateArg.data.status).toBe('cancelled');
      expect(updateArg.data.finishedAt).toBeInstanceOf(Date);
    });
  });

  // ── list ─────────────────────────────────────────────────────────────

  describe('list', () => {
    it('returns recent jobs for a project, capped at the limit', async () => {
      prisma.importJob.findMany.mockResolvedValueOnce([
        makeJobRow({ id: 'job-1' }),
        makeJobRow({ id: 'job-2' }),
      ]);
      const result = await service.list('proj-1', 20);
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('job-1');
    });
  });

  // ── getErrors / getErrorCsvBytes ──────────────────────────────────────

  describe('getErrors', () => {
    it('throws NotFound when the job is missing', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(null);
      await expect(service.getErrors('proj-1', 'job-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns the row errors when the job exists', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce({ id: 'job-1' });
      prisma.importRowError.findMany.mockResolvedValueOnce([
        {
          rowNumber: 3,
          code: 'validation',
          message: 'Invalid email',
          field: 'email',
          rawRow: { Email: 'bad', Name: 'X' },
        },
      ]);
      const result = await service.getErrors('proj-1', 'job-1');
      expect(result).toHaveLength(1);
      expect(result[0].code).toBe('validation');
    });
  });

  describe('getErrorCsvBytes', () => {
    it('throws NotFound when the job is missing', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce(null);
      await expect(service.getErrorCsvBytes('proj-1', 'job-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('throws NotFound when the job has no error CSV (rows_errored=0)', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce({
        id: 'job-1',
        filename: 'test.csv',
        blob: { errorCsv: null },
      });
      await expect(service.getErrorCsvBytes('proj-1', 'job-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('returns the bytes + a downloadable filename', async () => {
      prisma.importJob.findFirst.mockResolvedValueOnce({
        id: 'job-1',
        filename: 'users.csv',
        blob: { errorCsv: Buffer.from('row,code\n3,validation\n', 'utf-8') },
      });
      const result = await service.getErrorCsvBytes('proj-1', 'job-1');
      expect(result.filename).toBe('users.errors.csv');
      expect(result.bytes.toString('utf-8')).toContain('validation');
    });
  });
});
