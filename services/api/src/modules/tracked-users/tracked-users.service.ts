import { Injectable } from '@nestjs/common';
import { LifecycleStage, Prisma, TrackedUser } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AudiencesService } from '../audiences/audiences.service.js';

export interface ListTrackedUsersOptions {
  lifecycleStage?: LifecycleStage;
  audienceId?: string;
  offset: number;
  limit: number;
  search?: string;
}

export interface ListTrackedUsersResult {
  data: TrackedUser[];
  total: number;
}

@Injectable()
export class TrackedUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audiencesService: AudiencesService,
  ) {}

  async listForProject(
    projectId: string,
    opts: ListTrackedUsersOptions,
  ): Promise<ListTrackedUsersResult> {
    let where: Prisma.TrackedUserWhereInput = {
      projectId,
      ...(opts.lifecycleStage !== undefined && { lifecycleStage: opts.lifecycleStage }),
      ...(opts.search !== undefined &&
        opts.search.trim() !== '' && {
          email: {
            contains: opts.search,
            mode: 'insensitive',
          },
        }),
    };

    if (opts.audienceId !== undefined) {
      // Compose the audience predicate's compiled where with the existing
      // base where via AND. Matches the trigger-engine evaluator's pattern,
      // so chip-filtered list results align with audience membership.
      where = await this.audiencesService.applyAudienceToWhere(projectId, opts.audienceId, where);
    }

    const [data, total] = await Promise.all([
      this.prisma.trackedUser.findMany({
        where,
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.trackedUser.count({ where }),
    ]);

    return { data, total };
  }
}
