/**
 * McpKeyAuthGuard
 *
 * Authenticates requests to MCP loopback endpoints using MCP API keys (AF_MCP_ prefix).
 * Validates key existence, type, and project status; populates req.apiKey, req.project,
 * req.scopes, and req.ipAddress on success.
 */

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiKey, Project } from '@prisma/client';
import { ApiKeyType } from '@prisma/client';
import type { Request } from 'express';
import { ApiKeyService } from '../api-keys/api-key.service.js';

function errorEnvelope(
  code: string,
  message: string,
): { errors: { code: string; message: string }[] } {
  return { errors: [{ code, message }] };
}

@Injectable()
export class McpKeyAuthGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeyService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<
      Request & {
        apiKey?: ApiKey;
        project?: Project;
        scopes?: string[];
        ipAddress?: string;
      }
    >();

    const auth = req.headers['authorization'];
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
      throw new UnauthorizedException(errorEnvelope('missing_bearer', 'Bearer token is required.'));
    }

    const plaintext = auth.slice('Bearer '.length).trim();
    if (!plaintext.startsWith('AF_MCP_')) {
      throw new UnauthorizedException(
        errorEnvelope('wrong_prefix', 'MCP keys must start with AF_MCP_.'),
      );
    }

    const resolved = await this.apiKeys.resolveByPlaintextForType(plaintext, ApiKeyType.mcp);
    if (!resolved) {
      throw new UnauthorizedException(
        errorEnvelope('invalid_or_revoked', 'MCP key is invalid or has been revoked.'),
      );
    }

    const { apiKey, project } = resolved;

    if (project.status !== 'active') {
      throw new ForbiddenException(
        errorEnvelope('project_inactive', `Project is not active (status: ${project.status}).`),
      );
    }

    req.apiKey = apiKey;
    req.project = project;
    req.scopes = apiKey.scopes ?? [];
    req.ipAddress =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ??
      req.socket?.remoteAddress ??
      '';

    return true;
  }
}
