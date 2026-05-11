/**
 * AvatarService — handles avatar upload, resize, and retrieval for a project.
 *
 * Storage: Postgres BYTEA on Setting.avatarData + Setting.avatarMimeType.
 * Processing: sharp resizes to a square 200x200 PNG regardless of input format
 * (JPEG, PNG, WebP, GIF static frame). Forces an alpha-aware re-encode so the
 * stored bytes are predictable and small.
 *
 * Why server-side resize: founders upload phone photos (multi-MB) that bloat
 * the DB row and blow past sane email-client limits. A single canonical 200x200
 * PNG is portable across MUAs (Outlook is forgiving with PNG, less so with WebP).
 *
 * Why DB BYTEA over Spaces/S3: zero extra infra for MVP. ~30-80 KB per avatar.
 * If avatars grow beyond a few hundred projects, migrate to object storage.
 */

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { PrismaService } from '../../database/prisma.service.js';

const TARGET_SIZE = 200;
const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB — generous for phone photos.
const ALLOWED_INPUT_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export interface AvatarBytes {
  bytes: Buffer;
  mimeType: string;
  updatedAt: Date;
}

@Injectable()
export class AvatarService {
  private readonly logger = new Logger(AvatarService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upload(projectId: string, file: Express.Multer.File): Promise<{ updatedAt: Date }> {
    if (!file) {
      throw new BadRequestException({
        errors: [{ code: 'no_file', message: 'No file uploaded — send a single image as `file`.' }],
      });
    }

    if (file.size > MAX_INPUT_BYTES) {
      throw new BadRequestException({
        errors: [
          {
            code: 'file_too_large',
            message:
              `Avatar must be ≤ ${Math.round(MAX_INPUT_BYTES / 1024 / 1024)} MB. ` +
              `Got ${(file.size / 1024 / 1024).toFixed(1)} MB.`,
          },
        ],
      });
    }

    if (!ALLOWED_INPUT_MIME.has(file.mimetype)) {
      throw new BadRequestException({
        errors: [
          {
            code: 'unsupported_mime',
            message:
              'Avatar must be one of: PNG, JPEG, WebP, AVIF, GIF (first frame only). ' +
              `Got "${file.mimetype}".`,
          },
        ],
      });
    }

    let resized: Buffer;
    try {
      resized = await sharp(file.buffer)
        .resize(TARGET_SIZE, TARGET_SIZE, { fit: 'cover', position: 'attention' })
        .png({ compressionLevel: 9 })
        .toBuffer();
    } catch (err) {
      this.logger.warn(
        { projectId, err: err instanceof Error ? err.message : String(err) },
        'AvatarService.upload: sharp failed to process input',
      );
      throw new BadRequestException({
        errors: [
          {
            code: 'invalid_image',
            message: 'Could not decode the uploaded image — file may be corrupted or unsupported.',
          },
        ],
      });
    }

    const now = new Date();

    await this.prisma.setting.upsert({
      where: { projectId },
      create: {
        projectId,
        avatarData: resized,
        avatarMimeType: 'image/png',
        avatarUpdatedAt: now,
      },
      update: {
        avatarData: resized,
        avatarMimeType: 'image/png',
        avatarUpdatedAt: now,
      },
    });

    this.logger.log(
      { projectId, originalBytes: file.size, storedBytes: resized.length },
      'AvatarService.upload: avatar resized + persisted',
    );

    return { updatedAt: now };
  }

  async getForProject(projectId: string): Promise<AvatarBytes> {
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { avatarData: true, avatarMimeType: true, avatarUpdatedAt: true },
    });

    if (!setting || !setting.avatarData || !setting.avatarMimeType || !setting.avatarUpdatedAt) {
      throw new NotFoundException({
        errors: [{ code: 'no_avatar', message: 'No avatar uploaded for this project.' }],
      });
    }

    return {
      bytes: Buffer.from(setting.avatarData),
      mimeType: setting.avatarMimeType,
      updatedAt: setting.avatarUpdatedAt,
    };
  }

  async remove(projectId: string): Promise<void> {
    await this.prisma.setting.updateMany({
      where: { projectId },
      data: { avatarData: null, avatarMimeType: null, avatarUpdatedAt: null },
    });
    this.logger.log({ projectId }, 'AvatarService.remove: avatar cleared');
  }
}
