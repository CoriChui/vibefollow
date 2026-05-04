import { Injectable } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';

export interface AgentActionListItem {
  id: string;
  toolName: string;
  createdAt: Date;
  status: string;
  apiKeyName: string;
  ipAddress: string | null;
}

export interface ListAgentActionsOpts {
  surface?: ChatSurface;
  limit?: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

@Injectable()
export class AgentActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  async listForProject(
    projectId: string,
    founderId: string,
    opts: ListAgentActionsOpts = {},
  ): Promise<AgentActionListItem[]> {
    await this.projectsService.getOwned(founderId, projectId);

    const limit = Math.min(opts.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

    const rows = await this.prisma.agentAction.findMany({
      where: {
        projectId,
        ...(opts.surface ? { surface: opts.surface } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        apiKey: {
          select: { name: true },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      toolName: row.toolName,
      createdAt: row.createdAt,
      status: row.status,
      apiKeyName: row.apiKey?.name ?? '(deleted)',
      ipAddress: row.ipAddress,
    }));
  }
}
