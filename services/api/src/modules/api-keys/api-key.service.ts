import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiKey, ApiKeyStatus, ApiKeyType, Project } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { generateIngestKey, generateMcpKey } from './crypto/api-key-generator.js';
import { hashApiKey, last4 } from './crypto/api-key-hash.js';
import { IssueApiKeyDto } from './dto/issue-api-key.dto.js';

/** Valid scopes for MCP keys. */
export const MCP_SCOPES = [
  'drafts:read',
  'users:read',
  'users:read:pii',
  'metrics:read',
  'kb:read',
] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export interface IssuedApiKey {
  id: string;
  plaintext: string;
  last4: string;
  name: string;
  keyType: ApiKeyType;
  scopes: string[];
  createdAt: Date;
  status: ApiKeyStatus;
}

export interface ApiKeyListItem {
  id: string;
  name: string;
  last4: string;
  keyType: ApiKeyType;
  scopes: string[];
  status: ApiKeyStatus;
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}

@Injectable()
export class ApiKeyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issue a new API key of the given type.
   * For 'ingest' keys the legacy dto-based path is used; for 'mcp' keys, scopes are required.
   */
  async issue(
    projectId: string,
    dto: IssueApiKeyDto,
    type: ApiKeyType = ApiKeyType.ingest,
    scopes: string[] = [],
  ): Promise<IssuedApiKey> {
    const plaintext = type === ApiKeyType.mcp ? generateMcpKey() : generateIngestKey();
    const keyHash = hashApiKey(plaintext);
    const keyLast4 = last4(plaintext);
    const keyScopes = type === ApiKeyType.ingest && scopes.length === 0 ? ['ingest:write'] : scopes;

    const row = await this.prisma.apiKey.create({
      data: {
        projectId,
        name: dto.name,
        keyHash,
        last4: keyLast4,
        keyType: type,
        scopes: keyScopes,
      },
    });

    return {
      id: row.id,
      plaintext,
      last4: row.last4,
      name: row.name,
      keyType: row.keyType,
      scopes: row.scopes,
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
        keyType: true,
        scopes: true,
        status: true,
        lastUsedAt: true,
        createdAt: true,
        revokedAt: true,
      },
    });
  }

  /** List keys filtered by type. */
  async listByType(projectId: string, type: ApiKeyType): Promise<ApiKeyListItem[]> {
    return this.prisma.apiKey.findMany({
      where: { projectId, keyType: type },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        last4: true,
        keyType: true,
        scopes: true,
        status: true,
        lastUsedAt: true,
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

    // Debounced lastUsedAt update: only write if not updated in the last 60 seconds.
    void this.prisma.apiKey
      .updateMany({
        where: {
          id: apiKey.id,
          OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(Date.now() - 60_000) } }],
        },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {
        // Non-critical: ignore failures silently
      });

    return { apiKey, project: apiKey.project };
  }

  /**
   * Resolve an API key by plaintext AND enforce that its type matches expectedType.
   * Returns null on any mismatch (not found, revoked, wrong type).
   */
  async resolveByPlaintextForType(
    plaintext: string,
    expectedType: ApiKeyType,
  ): Promise<{ apiKey: ApiKey; project: Project } | null> {
    const resolved = await this.resolveByPlaintext(plaintext);
    if (!resolved) return null;
    if (resolved.apiKey.keyType !== expectedType) return null;
    return resolved;
  }
}
