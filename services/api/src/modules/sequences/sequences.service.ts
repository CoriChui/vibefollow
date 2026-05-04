/**
 * SequencesService
 *
 * Business logic for Sequence CRUD + lifecycle transitions (activate/pause/resume).
 *
 * Business rules enforced here:
 *   - create(): validates each step's templateId is project-owned + status='active'.
 *   - activate(): status draft|paused → active.
 *   - pause(): status active → paused; bulk-null active enrollments' nextSendAt (preserves currentStep).
 *   - resume(): status paused → active; bulk-set nextSendAt=now() for paused enrollments.
 *   - Every write is wrapped in AgentActionWriter for the audit log.
 */

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Sequence, SequenceStep } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import type { CreateSequenceStepDto } from './dto/create-sequence.dto.js';

export const SEQUENCE_TOOL_NAME = 'af_create_sequence' as const;

export interface CreateSequenceOpts {
  projectId: string;
  founderId: string;
  name: string;
  audienceId?: string;
  steps: CreateSequenceStepDto[];
}

export type SequenceWithSteps = Sequence & { steps: SequenceStep[] };
export type SequenceDetail = SequenceWithSteps & { enrollmentCount: number };

@Injectable()
export class SequencesService {
  private readonly logger = new Logger(SequencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly agentActionWriter: AgentActionWriter,
  ) {}

  /**
   * Creates a new Sequence with its steps.
   *
   * Steps:
   *  1. Verify project ownership.
   *  2. Validate every step's templateId: must exist, be project-scoped, status='active'.
   *  3. Persist Sequence (status='draft') + SequenceSteps via AgentActionWriter.
   *  4. Return with steps included.
   */
  async create(opts: CreateSequenceOpts): Promise<SequenceWithSteps> {
    await this.projects.getOwned(opts.founderId, opts.projectId);

    // Validate all step templateIds
    for (const step of opts.steps) {
      if (step.templateId != null) {
        const tpl = await this.prisma.template.findFirst({
          where: { id: step.templateId, projectId: opts.projectId },
          select: { id: true, status: true },
        });
        if (!tpl) {
          throw new BadRequestException({
            code: 'template_not_found',
            message: `Template ${step.templateId} not found in project`,
          });
        }
        if (tpl.status !== 'active') {
          throw new UnprocessableEntityException({
            code: 'template_not_active',
            message: `Template ${step.templateId} must have status='active'`,
          });
        }
      }
    }

    const { after: sequence } = await this.agentActionWriter.execute<null, SequenceWithSteps>({
      surface: 'in_app_chat',
      projectId: opts.projectId,
      founderId: opts.founderId,
      sessionId: null,
      messageId: null,
      toolName: SEQUENCE_TOOL_NAME,
      args: { name: opts.name, audienceId: opts.audienceId, steps: opts.steps },
      beforeStateLoader: () => Promise.resolve(null),
      mutator: async (tx) => {
        const seq = await tx.sequence.create({
          data: {
            projectId: opts.projectId,
            name: opts.name,
            status: 'draft',
            audienceId: opts.audienceId ?? null,
          },
        });

        const createdSteps: SequenceStep[] = [];
        for (let i = 0; i < opts.steps.length; i++) {
          const s = opts.steps[i];
          const step = await tx.sequenceStep.create({
            data: {
              sequenceId: seq.id,
              position: i,
              templateId: s.templateId ?? null,
              delayHours: s.delayHours,
              variantKey: s.variantKey ?? 'A',
            },
          });
          createdSteps.push(step);
        }

        return { ...seq, steps: createdSteps };
      },
    });

    return sequence;
  }

  /**
   * Lists all Sequences for the project, ordered by createdAt desc.
   */
  async list(projectId: string): Promise<Sequence[]> {
    return this.prisma.sequence.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Returns a single Sequence with its steps and enrollment count.
   */
  async getDetail(projectId: string, sequenceId: string): Promise<SequenceDetail> {
    const seq = await this.prisma.sequence.findFirst({
      where: { id: sequenceId, projectId },
      include: { steps: { orderBy: { position: 'asc' } } },
    });

    if (!seq) {
      throw new NotFoundException({ code: 'sequence_not_found', message: 'Sequence not found' });
    }

    const enrollmentCount = await this.prisma.sequenceEnrollment.count({
      where: { sequenceId, projectId },
    });

    return { ...seq, enrollmentCount };
  }

  /**
   * Activates a Sequence (draft|paused → active).
   */
  async activate(projectId: string, founderId: string, sequenceId: string): Promise<void> {
    await this.projects.getOwned(founderId, projectId);
    const seq = await this._getOwned(projectId, sequenceId);

    await this.agentActionWriter.execute<{ status: string }, { status: string }>({
      surface: 'in_app_chat',
      projectId,
      founderId,
      sessionId: null,
      messageId: null,
      toolName: 'af_activate_sequence',
      args: { sequenceId },
      beforeStateLoader: () => Promise.resolve({ status: seq.status }),
      mutator: async (tx) => {
        await tx.sequence.update({
          where: { id: sequenceId },
          data: { status: 'active' },
        });
        return { status: 'active' };
      },
    });
  }

  /**
   * Pauses a Sequence (active → paused).
   * Bulk-nulls nextSendAt on active enrollments; preserves currentStep.
   */
  async pause(projectId: string, founderId: string, sequenceId: string): Promise<void> {
    await this.projects.getOwned(founderId, projectId);
    const seq = await this._getOwned(projectId, sequenceId);

    await this.agentActionWriter.execute<{ status: string }, { status: string }>({
      surface: 'in_app_chat',
      projectId,
      founderId,
      sessionId: null,
      messageId: null,
      toolName: 'af_pause_sequence',
      args: { sequenceId },
      beforeStateLoader: () => Promise.resolve({ status: seq.status }),
      mutator: async (tx) => {
        await tx.sequence.update({
          where: { id: sequenceId },
          data: { status: 'paused' },
        });
        // Pause all active enrollments by nulling nextSendAt
        await tx.sequenceEnrollment.updateMany({
          where: { sequenceId, projectId, exitedAt: null, nextSendAt: { not: null } },
          data: { nextSendAt: null },
        });
        return { status: 'paused' };
      },
    });
  }

  /**
   * Resumes a paused Sequence (paused → active).
   * Sets nextSendAt=now() for all paused enrollments (those with nextSendAt=NULL).
   */
  async resume(projectId: string, founderId: string, sequenceId: string): Promise<void> {
    await this.projects.getOwned(founderId, projectId);
    const seq = await this._getOwned(projectId, sequenceId);

    await this.agentActionWriter.execute<{ status: string }, { status: string }>({
      surface: 'in_app_chat',
      projectId,
      founderId,
      sessionId: null,
      messageId: null,
      toolName: 'af_resume_sequence',
      args: { sequenceId },
      beforeStateLoader: () => Promise.resolve({ status: seq.status }),
      mutator: async (tx) => {
        await tx.sequence.update({
          where: { id: sequenceId },
          data: { status: 'active' },
        });
        // Resume all paused enrollments by setting nextSendAt to now
        await tx.sequenceEnrollment.updateMany({
          where: { sequenceId, projectId, exitedAt: null, nextSendAt: null },
          data: { nextSendAt: new Date() },
        });
        return { status: 'active' };
      },
    });

    this.logger.log({ projectId, sequenceId }, 'Sequence resumed');
  }

  private async _getOwned(projectId: string, sequenceId: string): Promise<Sequence> {
    const seq = await this.prisma.sequence.findFirst({ where: { id: sequenceId, projectId } });
    if (!seq) {
      throw new NotFoundException({ code: 'sequence_not_found', message: 'Sequence not found' });
    }
    return seq;
  }
}
