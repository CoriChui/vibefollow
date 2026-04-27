import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiKey, ApiKeyStatus, Project } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { generateApiKey } from './crypto/api-key-generator.js';
import { hashApiKey, last4 } from './crypto/api-key-hash.js';
import { IssueApiKeyDto } from './dto/issue-api-key.dto.js';

export interface IssuedApiKey {
  id: string;
  plaintext: string;
  last4: string;
  name: string;
  createdAt: Date;
  status: ApiKeyStatus;
}

export interface ApiKeyListItem {
  id: string;
  name: string;
  last4: string;
  status: ApiKeyStatus;
  createdAt: Date;
  revokedAt: Date | null;
}

@Injectable()
export class ApiKeyService {
  constructor(private readonly prisma: PrismaService) {}

  async issue(projectId: string, dto: IssueApiKeyDto): Promise<IssuedApiKey> {
    const plaintext = generateApiKey();
    const keyHash = hashApiKey(plaintext);
    const keyLast4 = last4(plaintext);

    const row = await this.prisma.apiKey.create({
      data: {
        projectId,
        name: dto.name,
        keyHash,
        last4: keyLast4,
      },
    });

    return {
      id: row.id,
      plaintext,
      last4: row.last4,
      name: row.name,
      createdAt: row.createdAt,
      status: row.status,
    };
  }

  async listForProject(projectId: string): Promise<ApiKeyListItem[]> {
    return this.prisma.apiKey.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        last4: true,
        status: true,
        createdAt: true,
        revokedAt: true,
      },
    });
  }

  async revoke(projectId: string, apiKeyId: string): Promise<void> {
    const result = await this.prisma.apiKey.updateMany({
      where: { id: apiKeyId, projectId },
      data: { status: ApiKeyStatus.revoked, revokedAt: new Date() },
    });

    if (result.count === 0) {
      throw new NotFoundException({
        errors: [{ code: 'api_key_not_found', message: 'API key not found' }],
      });
    }
  }

  async resolveByPlaintext(
    plaintext: string,
  ): Promise<{ apiKey: ApiKey; project: Project } | null> {
    const keyHash = hashApiKey(plaintext);

    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      include: { project: true },
    });

    if (!apiKey || apiKey.status !== ApiKeyStatus.active || !apiKey.project) {
      return null;
    }

    return { apiKey, project: apiKey.project };
  }
}
