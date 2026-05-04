/**
 * TemplatesService — business-logic operations on Template rows.
 *
 * setDefault():
 *   Atomically demotes the current default template (if any) and promotes a new
 *   one within a single prisma.$transaction, respecting the partial-unique index
 *   `one_default_per_project` by demoting before promoting.
 *   Emits AgentAction inside the same transaction.
 *   Idempotent: if the requested template is already the default, returns immediately.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Set `templateId` as the default template for `projectId`.
   * Idempotent — if already default, returns without writing.
   * Order matters: demote first, then promote (partial-unique index safety).
   */
  async setDefault(projectId: string, templateId: string, founderId: string): Promise<void> {
    // ── Verify template exists and belongs to the project ──────────────────
    const template = await this.prisma.template.findUnique({ where: { id: templateId } });
    if (!template || template.projectId !== projectId) {
      throw new NotFoundException({
        code: 'template_not_found',
        message: `Template ${templateId} not found in project ${projectId}`,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      // Find current default.
      const currentDefault = await tx.template.findFirst({
        where: { projectId, isDefault: true },
      });

      // Idempotent: already the default — nothing to do.
      if (currentDefault?.id === templateId) {
        this.logger.debug({ projectId, templateId }, 'template is already the default — no-op');
        return;
      }

      // Demote prior default (if any) BEFORE promoting new one.
      if (currentDefault) {
        await tx.template.update({
          where: { id: currentDefault.id },
          data: { isDefault: false },
        });
      }

      // Promote the new default.
      await tx.template.update({
        where: { id: templateId },
        data: { isDefault: true },
      });

      // Emit AgentAction in the same transaction.
      await tx.agentAction.create({
        data: {
          founderId,
          projectId,
          surface: ChatSurface.in_app_chat,
          toolName: 'af_set_default_template',
          status: 'executed',
          argsJson: { projectId, templateId },
          beforeState: { templateId: currentDefault?.id ?? null },
          afterState: { templateId },
        },
      });
    });

    this.logger.log({ projectId, templateId }, 'default template updated');
  }
}
