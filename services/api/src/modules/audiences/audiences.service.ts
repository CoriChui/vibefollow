/**
 * AudiencesService
 *
 * Business logic for Audience CRUD + DSL compilation + count helpers.
 *
 * Business rules enforced here:
 *   - BR-3: liveCount() bypasses cachedCount; always issues a live COUNT(*).
 *   - create() validates + compiles the predicate DSL before persisting.
 *   - delete() checks for enabled TriggerRuleConfig references (in_use → 409).
 *   - recompute() is called inline after create() so cachedCount is never null.
 */

import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Audience, Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { compilePredicate, NeedsIndexWarning, PredicateDsl } from '../trigger-rules/index.js';

export const AUDIENCE_TOOL_NAME = 'af_save_audience' as const;

export interface CreateAudienceOpts {
  projectId: string;
  founderId: string;
  name: string;
  predicateJson: Record<string, unknown>;
}

export interface DeleteAudienceOpts {
  projectId: string;
  founderId: string;
  audienceId: string;
}

@Injectable()
export class AudiencesService {
  private readonly logger = new Logger(AudiencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly agentActionWriter: AgentActionWriter,
  ) {}

  /**
   * Creates a new Audience row.
   *
   * Steps:
   *  1. Verify project ownership.
   *  2. Validate predicateJson via PredicateDsl Zod schema → 422 predicate_invalid.
   *  3. Compile to Prisma where clause → 422 predicate_no_index if no indexed field.
   *  4. Persist via AgentActionWriter (transactional AgentAction log).
   *  5. Inline recompute() to populate cachedCount + cachedAt immediately.
   */
  async create(opts: CreateAudienceOpts): Promise<Audience> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    // Step 2: DSL parse (Zod).
    try {
      PredicateDsl.parse(opts.predicateJson);
    } catch (err) {
      if (err instanceof ZodError) {
        throw new BadRequestException({
          code: 'predicate_invalid',
          message: 'Predicate JSON failed schema validation',
          details: err.errors,
        });
      }
      throw err;
    }

    // Step 3: compile (index check).
    try {
      compilePredicate(opts.predicateJson);
    } catch (err) {
      if (err instanceof NeedsIndexWarning) {
        throw new BadRequestException({
          code: 'predicate_no_index',
          message: err.message,
        });
      }
      throw err;
    }

    // Step 4: persist with AgentAction log.
    const { after: audience } = await this.agentActionWriter.execute<null, Audience>({
      surface: 'in_app_chat',
      projectId: opts.projectId,
      founderId: opts.founderId,
      sessionId: null,
      messageId: null,
      toolName: AUDIENCE_TOOL_NAME,
      args: { name: opts.name, predicateJson: opts.predicateJson },
      beforeStateLoader: () => Promise.resolve(null),
      mutator: async (tx) => {
        return tx.audience.create({
          data: {
            projectId: opts.projectId,
            name: opts.name,
            predicateJson: opts.predicateJson as Prisma.JsonObject,
          },
        });
      },
    });

    // Step 5: inline recompute so cachedCount is never null after create.
    try {
      await this.recompute(audience.id);
    } catch (err) {
      this.logger.warn({ audienceId: audience.id, err: String(err) }, 'inline recompute failed');
    }

    // Re-fetch to return updated cachedCount.
    const updated = await this.prisma.audience.findUniqueOrThrow({ where: { id: audience.id } });
    return updated;
  }

  /**
   * Lists all Audiences for the project, ordered by createdAt desc.
   */
  async list(opts: { projectId: string; founderId: string }): Promise<Audience[]> {
    await this.projects.getOwned(opts.founderId, opts.projectId);
    return this.prisma.audience.findMany({
      where: { projectId: opts.projectId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Deletes an Audience.
   *
   * Pre-check: if any enabled TriggerRuleConfig references this audienceId → 409 in_use.
   */
  async delete(opts: DeleteAudienceOpts): Promise<void> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    const inUse = await this.prisma.triggerRuleConfig.findFirst({
      where: { audienceId: opts.audienceId, enabled: true },
    });
    if (inUse) {
      throw new ConflictException({
        code: 'in_use',
        message: 'Audience is referenced by an enabled TriggerRuleConfig and cannot be deleted',
        triggerRuleConfigId: inUse.id,
      });
    }

    await this.prisma.audience.delete({
      where: { id: opts.audienceId, projectId: opts.projectId },
    });
  }

  /**
   * BR-3: Returns a live COUNT(*) for this audience, bypassing cachedCount.
   */
  async liveCount(projectId: string, audienceId: string): Promise<number> {
    const audience = await this.prisma.audience.findUniqueOrThrow({
      where: { id: audienceId },
    });

    const compiled = compilePredicate(audience.predicateJson);

    return this.prisma.trackedUser.count({
      where: {
        projectId,
        AND: compiled.where.AND as Prisma.TrackedUserWhereInput[],
      },
    });
  }

  /**
   * Composes the audience's compiled Prisma where clause with a caller-supplied
   * baseWhere via AND. Used by the trigger-engine evaluator.
   */
  async applyAudienceToWhere(
    projectId: string,
    audienceId: string,
    baseWhere: Prisma.TrackedUserWhereInput,
  ): Promise<Prisma.TrackedUserWhereInput> {
    const audience = await this.prisma.audience.findUniqueOrThrow({
      where: { id: audienceId },
    });

    const compiled = compilePredicate(audience.predicateJson);
    const audienceAnds = (compiled.where.AND as Prisma.TrackedUserWhereInput[]) ?? [];

    return {
      ...baseWhere,
      AND: [...((baseWhere.AND as Prisma.TrackedUserWhereInput[]) ?? []), ...audienceAnds],
    };
  }

  /**
   * Recomputes cachedCount + cachedAt for a single audience row.
   * Called inline after create() and by AudienceRecountProcessor.
   */
  async recompute(audienceId: string): Promise<{ count: number }> {
    const audience = await this.prisma.audience.findUniqueOrThrow({
      where: { id: audienceId },
    });

    const compiled = compilePredicate(audience.predicateJson);

    const count = await this.prisma.trackedUser.count({
      where: {
        projectId: audience.projectId,
        AND: compiled.where.AND as Prisma.TrackedUserWhereInput[],
      },
    });

    await this.prisma.audience.update({
      where: { id: audienceId },
      data: { cachedCount: count, cachedAt: new Date() },
    });

    return { count };
  }
}
