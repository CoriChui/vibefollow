import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Project, ProjectStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import {
  STANDARD_RULE_PRIORITY_ORDER,
  defaultPredicateFor,
} from '../ai-engine/trigger-engine/rules/index.js';
import { TriggerRuleKind } from '@ai-revenue-manager/shared';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(founderId: string, dto: CreateProjectDto): Promise<Project> {
    const project = await this.prisma.project.create({
      data: {
        founderId,
        name: dto.name,
        timezone: dto.timezone,
      },
    });

    // Seed 8 default TriggerRuleConfig rows for the new project.
    await this.seedDefaultRuleConfigs(project.id);

    return project;
  }

  async listForFounder(
    founderId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ rows: Project[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.project.findMany({
        where: { founderId },
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.project.count({ where: { founderId } }),
    ]);
    return { rows, total };
  }

  async getOwned(founderId: string, projectId: string): Promise<Project> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    return project;
  }

  /**
   * Manual pause / resume by the founder. Allowed transitions: active ↔ paused_manual.
   * `paused_bounce` and `paused_spam` are reserved for webhook handlers and cannot be
   * set via this path; this is enforced by `UpdateProjectStatusDto`.
   *
   * The trigger-rules processor filters on `status='active'`, so flipping to
   * paused_manual stops new drafts within the next tick.
   */
  async updateStatus(
    founderId: string,
    projectId: string,
    status: typeof ProjectStatus.active | typeof ProjectStatus.paused_manual,
  ): Promise<Project> {
    const before = await this.getOwned(founderId, projectId);

    if (before.status === status) {
      return before;
    }

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { status },
    });

    this.logger.log(
      { projectId, founderId, from: before.status, to: status },
      'project status changed via REST',
    );

    return updated;
  }

  /**
   * Seeds one TriggerRuleConfig row per standard kind for the given project.
   * Idempotent — checks for existing rows before inserting; does NOT overwrite
   * predicateJson if a row already exists (preserves founder customisations).
   *
   * Exported so the backfill script can call it per-project without going through NestJS DI.
   */
  async seedDefaultRuleConfigs(projectId: string): Promise<void> {
    await seedDefaultRuleConfigsForProject(projectId, this.prisma);
  }
}

/**
 * Pure helper — seeds 8 default TriggerRuleConfig rows for a project.
 * Accepts a raw PrismaService so it can be called from the backfill script as well.
 * Idempotent: existing rows are left untouched (predicateJson preserved).
 */
export async function seedDefaultRuleConfigsForProject(
  projectId: string,
  prisma: PrismaService,
): Promise<Array<{ kind: TriggerRuleKind; action: 'created' | 'skipped' }>> {
  const results: Array<{ kind: TriggerRuleKind; action: 'created' | 'skipped' }> = [];

  for (let i = 0; i < STANDARD_RULE_PRIORITY_ORDER.length; i++) {
    const kind = STANDARD_RULE_PRIORITY_ORDER[i] as TriggerRuleKind;
    const priority = i + 1;

    const existing = await prisma.triggerRuleConfig.findFirst({
      where: { projectId, kind },
      select: { id: true },
    });

    if (existing) {
      results.push({ kind, action: 'skipped' });
      continue;
    }

    const predicate = defaultPredicateFor(kind as Exclude<TriggerRuleKind, 'custom_segment'>);

    await prisma.triggerRuleConfig.create({
      data: {
        projectId,
        kind,
        enabled: true,
        priority,
        predicateJson: predicate as unknown as Prisma.InputJsonValue,
      },
    });

    results.push({ kind, action: 'created' });
  }

  return results;
}
