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
import { ApiKeyService } from '../../api-keys/api-key.service.js';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeyService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { project?: Project; apiKey?: ApiKey }>();

    const auth = req.headers['authorization'];
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
      throw new UnauthorizedException({
        errors: [{ code: 'unauthorized', message: 'Bearer API key required.' }],
      });
    }

    const plaintext = auth.slice('Bearer '.length).trim();
    if (!plaintext.startsWith('sk_')) {
      throw new UnauthorizedException({
        errors: [{ code: 'unauthorized', message: 'Invalid API key format.' }],
      });
    }

    const resolved = await this.apiKeys.resolveByPlaintext(plaintext);
    if (!resolved) {
      throw new UnauthorizedException({
        errors: [{ code: 'unauthorized', message: 'API key not found or revoked.' }],
      });
    }

    // MCP keys cannot be used for event ingestion endpoints.
    if (resolved.apiKey.keyType !== ApiKeyType.ingest) {
      throw new ForbiddenException({
        errors: [
          {
            code: 'forbidden_key_type',
            message: 'MCP keys cannot be used for event ingestion. Use an ingest key (sk_...).',
          },
        ],
      });
    }

    if (resolved.project.status !== 'active') {
      throw new ForbiddenException({
        errors: [
          {
            code: 'project_paused',
            message: `Project status is ${resolved.project.status}.`,
          },
        ],
      });
    }

    req.project = resolved.project;
    req.apiKey = resolved.apiKey;
    return true;
  }
}
