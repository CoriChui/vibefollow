/**
 * McpResourcesRegistry
 *
 * Registers 6 af:// resource templates for the MCP loopback server.
 * Each handler validates that the requested project ID matches the caller's
 * project scope (ctx.projectId) — cross-project access returns a typed error.
 *
 * Templates registered:
 *   af://projects                    → single-project listing (scoped to ctx.projectId)
 *   af://project/{id}                → project detail
 *   af://project/{id}/drafts         → drafts in project
 *   af://draft/{id}                  → single draft
 *   af://user/{id}/profile           → user profile (PII masked unless users:read:pii)
 *   af://project/{id}/metrics/weekly → last 7 days metrics
 */

import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ResourceRegistry } from '@ai-revenue-manager/mcp-tools';
import type { ResourceContents, ResourceTemplate } from '@ai-revenue-manager/mcp-tools';
import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { applyPiiMaskToUser } from './pii-mask.js';

/** Typed error thrown when a URI references a project the MCP key is not scoped to. */
export class ForbiddenUriScopeError extends Error {
  readonly code = 'forbidden_uri_scope';
  constructor(uri: string) {
    super(`URI '${uri}' references a project that this MCP key does not have access to.`);
    this.name = 'ForbiddenUriScopeError';
  }
}

/**
 * Assert that a URI-embedded project ID matches the caller's project scope.
 * Throws ForbiddenUriScopeError (which the service maps to ForbiddenException) on mismatch.
 */
function assertProjectScope(uriProjectId: string, ctx: ToolHandlerCtx, uri: string): void {
  if (uriProjectId !== ctx.projectId) {
    throw new ForbiddenUriScopeError(uri);
  }
}

@Injectable()
export class McpResourcesRegistry implements OnModuleInit {
  readonly registry = new ResourceRegistry();

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.registerAll();
  }

  private registerAll(): void {
    // af://projects — returns a single-project listing scoped to the caller's project
    this.registry.register(this.projectsTemplate());
    // af://project/{id} — project detail
    this.registry.register(this.projectDetailTemplate());
    // af://project/{id}/drafts — drafts in project
    this.registry.register(this.projectDraftsTemplate());
    // af://draft/{id} — single draft
    this.registry.register(this.draftDetailTemplate());
    // af://user/{id}/profile — user profile (PII masked)
    this.registry.register(this.userProfileTemplate());
    // af://project/{id}/metrics/weekly — last 7 days metrics
    this.registry.register(this.weeklyMetricsTemplate());
  }

  getRegistry(): ResourceRegistry {
    return this.registry;
  }

  // -------------------------------------------------------------------------
  // Template definitions
  // -------------------------------------------------------------------------

  private projectsTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://projects',
      name: 'Projects',
      description: 'Returns the single project associated with this MCP key.',
      mimeType: 'application/json',
      handler: async (_params, ctx): Promise<ResourceContents> => {
        const project = await prisma.project.findUnique({ where: { id: ctx.projectId } });
        return {
          uri: 'af://projects',
          mimeType: 'application/json',
          text: JSON.stringify({ projects: project ? [project] : [] }),
        };
      },
    };
  }

  private projectDetailTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://project/{id}',
      name: 'Project detail',
      description: 'Returns full detail for a project.',
      mimeType: 'application/json',
      handler: async (params, ctx): Promise<ResourceContents> => {
        const uri = `af://project/${params['id']}`;
        assertProjectScope(params['id'], ctx, uri);

        const project = await prisma.project.findUnique({ where: { id: ctx.projectId } });
        if (!project) {
          throw new NotFoundException({
            errors: [{ code: 'project_not_found', message: 'Project not found.' }],
          });
        }
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ project }),
        };
      },
    };
  }

  private projectDraftsTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://project/{id}/drafts',
      name: 'Project drafts',
      description: 'Returns pending and recent drafts for a project.',
      mimeType: 'application/json',
      handler: async (params, ctx): Promise<ResourceContents> => {
        const uri = `af://project/${params['id']}/drafts`;
        assertProjectScope(params['id'], ctx, uri);

        const drafts = await prisma.draft.findMany({
          where: { projectId: ctx.projectId },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            status: true,
            subject: true,
            triggerRule: true,
            deadlineAt: true,
            sentAt: true,
            createdAt: true,
            trackedUserId: true,
          },
        });
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ drafts, total: drafts.length }),
        };
      },
    };
  }

  private draftDetailTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://draft/{id}',
      name: 'Draft detail',
      description: 'Returns full detail for a single draft.',
      mimeType: 'application/json',
      handler: async (params, ctx): Promise<ResourceContents> => {
        const uri = `af://draft/${params['id']}`;

        const draft = await prisma.draft.findFirst({
          where: { id: params['id'], projectId: ctx.projectId },
        });
        if (!draft) {
          throw new NotFoundException({
            errors: [{ code: 'draft_not_found', message: 'Draft not found.' }],
          });
        }
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ draft }),
        };
      },
    };
  }

  private userProfileTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://user/{id}/profile',
      name: 'User profile',
      description: 'Returns a tracked user profile (email masked unless users:read:pii scope).',
      mimeType: 'application/json',
      handler: async (params, ctx): Promise<ResourceContents> => {
        const uri = `af://user/${params['id']}/profile`;

        const user = await prisma.trackedUser.findFirst({
          where: { id: params['id'], projectId: ctx.projectId },
        });
        if (!user) {
          throw new NotFoundException({
            errors: [{ code: 'user_not_found', message: 'User not found.' }],
          });
        }

        const scopes = (ctx as ToolHandlerCtx & { scopes?: string[] }).scopes ?? [];
        const maskedUser = applyPiiMaskToUser({ ...user, email: user.email ?? null }, scopes);
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ user: maskedUser }),
        };
      },
    };
  }

  private weeklyMetricsTemplate(): ResourceTemplate {
    const prisma = this.prisma;
    return {
      uriPattern: 'af://project/{id}/metrics/weekly',
      name: 'Weekly metrics',
      description: 'Returns last 7 days of email, draft, and reply metrics.',
      mimeType: 'application/json',
      handler: async (params, ctx): Promise<ResourceContents> => {
        const uri = `af://project/${params['id']}/metrics/weekly`;
        assertProjectScope(params['id'], ctx, uri);

        const now = DateTime.utc();
        const from = now.minus({ days: 7 }).startOf('day').toJSDate();
        const to = now.endOf('day').toJSDate();

        const [emailCounts, draftCount, replyCount] = await Promise.all([
          prisma.emailSendLog.groupBy({
            by: ['status'],
            where: { projectId: ctx.projectId, sentAt: { gte: from, lte: to } },
            _count: { _all: true },
          }),
          prisma.draft.count({
            where: { projectId: ctx.projectId, createdAt: { gte: from, lte: to } },
          }),
          prisma.reply.count({
            where: { projectId: ctx.projectId, receivedAt: { gte: from, lte: to } },
          }),
        ]);

        const statusMap: Record<string, number> = {};
        for (const row of emailCounts) {
          statusMap[row.status] = row._count._all;
        }

        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({
            dateRange: {
              from: DateTime.utc().minus({ days: 7 }).startOf('day').toISO(),
              to: DateTime.utc().endOf('day').toISO(),
            },
            delivered: statusMap['delivered'] ?? 0,
            bounced: statusMap['bounced'] ?? 0,
            opened: statusMap['opened'] ?? 0,
            replied: replyCount,
            draftsCreated: draftCount,
          }),
        };
      },
    };
  }
}
