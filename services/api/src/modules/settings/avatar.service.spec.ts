/* eslint-disable @typescript-eslint/no-unsafe-member-access */
// Mock-call inspection (`prisma.setting.upsert.mock.calls[0][0]`) returns `any`
// from Jest's typings — file-level disable keeps the assertions readable.

/**
 * AvatarService unit tests.
 *
 * Validates input gating (size, MIME), sharp resize, upsert payload shape,
 * and the get/remove paths.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { AvatarService } from './avatar.service.js';
import { PrismaService } from '../../database/prisma.service.js';

function makePrismaMock() {
  return {
    setting: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  };
}

async function makePngBytes(size = 600): Promise<Buffer> {
  // sharp can synthesize a solid-color PNG, no fixture file needed.
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 255, g: 100, b: 50, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function makeFile(buffer: Buffer, mimetype = 'image/png'): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'avatar.png',
    encoding: '7bit',
    mimetype,
    size: buffer.length,
    buffer,
    destination: '',
    filename: '',
    path: '',
    stream: null as unknown as Express.Multer.File['stream'],
  };
}

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';

describe('AvatarService', () => {
  let service: AvatarService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    const module: TestingModule = await Test.createTestingModule({
      providers: [AvatarService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(AvatarService);
  });

  describe('upload — input gating', () => {
    it('throws BadRequest when no file is provided', async () => {
      await expect(
        service.upload(PROJECT_ID, undefined as unknown as Express.Multer.File),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.setting.upsert).not.toHaveBeenCalled();
    });

    it('rejects files larger than 5 MB', async () => {
      const buf = Buffer.alloc(6 * 1024 * 1024, 0);
      await expect(service.upload(PROJECT_ID, makeFile(buf))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.setting.upsert).not.toHaveBeenCalled();
    });

    it('rejects unsupported MIME types', async () => {
      const buf = await makePngBytes(100);
      await expect(
        service.upload(PROJECT_ID, makeFile(buf, 'application/pdf')),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.setting.upsert).not.toHaveBeenCalled();
    });

    it('throws BadRequest when sharp fails to decode the input', async () => {
      const corrupt = Buffer.from('not a real image');
      await expect(service.upload(PROJECT_ID, makeFile(corrupt))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.setting.upsert).not.toHaveBeenCalled();
    });
  });

  describe('upload — happy path', () => {
    it('resizes input to 200x200 PNG and upserts as image/png', async () => {
      const input = await makePngBytes(800);
      prisma.setting.upsert.mockResolvedValue({});

      const result = await service.upload(PROJECT_ID, makeFile(input));

      expect(result.updatedAt).toBeInstanceOf(Date);
      expect(prisma.setting.upsert).toHaveBeenCalledTimes(1);

      const args = prisma.setting.upsert.mock.calls[0][0] as {
        where: { projectId: string };
        create: { avatarMimeType: string; avatarData: Buffer };
        update: { avatarMimeType: string; avatarData: Buffer };
      };

      expect(args.where.projectId).toBe(PROJECT_ID);
      expect(args.create.avatarMimeType).toBe('image/png');
      expect(args.update.avatarMimeType).toBe('image/png');

      // Verify the stored bytes are actually a 200x200 PNG.
      const meta = await sharp(args.create.avatarData).metadata();
      expect(meta.width).toBe(200);
      expect(meta.height).toBe(200);
      expect(meta.format).toBe('png');
    });

    it('forces re-encode to PNG even when input is JPEG', async () => {
      const jpegInput = await sharp({
        create: { width: 400, height: 400, channels: 3, background: { r: 0, g: 255, b: 0 } },
      })
        .jpeg()
        .toBuffer();
      prisma.setting.upsert.mockResolvedValue({});

      await service.upload(PROJECT_ID, makeFile(jpegInput, 'image/jpeg'));

      const args = prisma.setting.upsert.mock.calls[0][0] as {
        create: { avatarMimeType: string; avatarData: Buffer };
      };
      expect(args.create.avatarMimeType).toBe('image/png');
      const meta = await sharp(args.create.avatarData).metadata();
      expect(meta.format).toBe('png');
    });

    it('accepts AVIF input and re-encodes to PNG', async () => {
      const avifInput = await sharp({
        create: { width: 400, height: 400, channels: 3, background: { r: 0, g: 0, b: 255 } },
      })
        .avif()
        .toBuffer();
      prisma.setting.upsert.mockResolvedValue({});

      await service.upload(PROJECT_ID, makeFile(avifInput, 'image/avif'));

      const args = prisma.setting.upsert.mock.calls[0][0] as {
        create: { avatarMimeType: string; avatarData: Buffer };
      };
      expect(args.create.avatarMimeType).toBe('image/png');
      const meta = await sharp(args.create.avatarData).metadata();
      expect(meta.format).toBe('png');
      expect(meta.width).toBe(200);
      expect(meta.height).toBe(200);
    });
  });

  describe('getForProject', () => {
    it('throws NotFound when project has no Setting row', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);
      await expect(service.getForProject(PROJECT_ID)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFound when avatarData is null', async () => {
      prisma.setting.findUnique.mockResolvedValue({
        avatarData: null,
        avatarMimeType: null,
        avatarUpdatedAt: null,
      });
      await expect(service.getForProject(PROJECT_ID)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns the bytes + mimeType + updatedAt when avatar exists', async () => {
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
      const ts = new Date('2026-05-11T12:00:00Z');
      prisma.setting.findUnique.mockResolvedValue({
        avatarData: bytes,
        avatarMimeType: 'image/png',
        avatarUpdatedAt: ts,
      });
      const result = await service.getForProject(PROJECT_ID);
      expect(result.bytes.equals(bytes)).toBe(true);
      expect(result.mimeType).toBe('image/png');
      expect(result.updatedAt).toBe(ts);
    });
  });

  describe('remove', () => {
    it('clears all avatar fields via updateMany', async () => {
      prisma.setting.updateMany.mockResolvedValue({ count: 1 });
      await service.remove(PROJECT_ID);
      expect(prisma.setting.updateMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT_ID },
        data: { avatarData: null, avatarMimeType: null, avatarUpdatedAt: null },
      });
    });
  });
});
