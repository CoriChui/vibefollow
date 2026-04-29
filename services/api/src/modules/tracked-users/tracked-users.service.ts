import { Injectable } from '@nestjs/common';
import { LifecycleStage, Prisma, TrackedUser } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

export interface ListTrackedUsersOptions {
  lifecycleStage?: LifecycleStage;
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
  constructor(private readonly prisma: PrismaService) {}

  async listForProject(
    projectId: string,
    opts: ListTrackedUsersOptions,
  ): Promise<ListTrackedUsersResult> {
    const where: Prisma.TrackedUserWhereInput = {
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
