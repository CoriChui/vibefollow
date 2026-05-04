/**
 * AgentActionWriter — transactional wrapper that persists AgentAction rows
 * alongside every write-tool mutation.
 *
 * Usage: call execute() from a tool handler. The mutator function receives a
 * Prisma transaction client. beforeState is captured BEFORE the mutator runs;
 * afterState AFTER.  The AgentAction row is written in the SAME transaction as
 * the mutation, so a crash between commit and log is impossible.
 */

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

export interface AgentActionWriterOpts<TBefore, TAfter> {
  surface: 'in_app_chat' | 'mcp_stdio';
  apiKeyId?: string | null;
  projectId: string;
  founderId: string;
  sessionId?: string | null;
  messageId?: string | null;
  toolName: string;
  args: Record<string, unknown>;
  idempotencyKey?: string | null;
  beforeStateLoader: (tx: Prisma.TransactionClient) => Promise<TBefore>;
  mutator: (tx: Prisma.TransactionClient, before: TBefore) => Promise<TAfter>;
}

export interface AgentActionWriterResult<TBefore, TAfter> {
  before: TBefore;
  after: TAfter;
  agentActionId: string;
}

@Injectable()
export class AgentActionWriter {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Executes a write op atomically with the AgentAction row.
   * beforeState is captured BEFORE the mutator runs; afterState AFTER.
   * If the mutator throws, the transaction rolls back (no AgentAction row created).
   */
  async execute<TBefore, TAfter>(
    opts: AgentActionWriterOpts<TBefore, TAfter>,
  ): Promise<AgentActionWriterResult<TBefore, TAfter>> {
    return this.prisma.$transaction(async (tx) => {
      const before = await opts.beforeStateLoader(tx);
      const after = await opts.mutator(tx, before);
      const agentAction = await tx.agentAction.create({
        data: {
          surface: opts.surface,
          apiKeyId: opts.apiKeyId ?? null,
          projectId: opts.projectId,
          founderId: opts.founderId,
          sessionId: opts.sessionId ?? null,
          messageId: opts.messageId ?? null,
          toolName: opts.toolName,
          status: 'executed',
          requiresApproval: true,
          idempotencyKey: opts.idempotencyKey ?? null,
          argsJson: opts.args as Prisma.JsonObject,
          beforeState: before as Prisma.JsonObject,
          afterState: after as Prisma.JsonObject,
        },
      });
      return { before, after, agentActionId: agentAction.id };
    });
  }
}
