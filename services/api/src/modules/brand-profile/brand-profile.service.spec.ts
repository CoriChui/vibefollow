/**
 * BrandProfileService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BrandProfileService } from './brand-profile.service.js';
import { PrismaService } from '../../database/prisma.service.js';

function makePrismaMock() {
  return {
    brandProfile: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
  };
}

describe('BrandProfileService', () => {
  let service: BrandProfileService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [BrandProfileService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<BrandProfileService>(BrandProfileService);
  });

  it('bootstraps: service is injectable from NestJS Test harness', () => {
    expect(service).toBeDefined();
  });

  describe('capture()', () => {
    it('throws Error("not implemented") — placeholder until task 2', async () => {
      await expect(
        service.capture('project-id', 'https://example.com', { triggeredBy: 'manual' }),
      ).rejects.toThrow('not implemented');
    });
  });

  describe('findActive()', () => {
    it('throws Error("not implemented") — placeholder until task 2', async () => {
      await expect(service.findActive('project-id')).rejects.toThrow('not implemented');
    });
  });

  describe('backfillAll()', () => {
    it('throws Error("not implemented") — placeholder until task 3', async () => {
      await expect(service.backfillAll()).rejects.toThrow('not implemented');
    });
  });
});
