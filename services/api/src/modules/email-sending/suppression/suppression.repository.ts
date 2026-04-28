import { Injectable, Logger } from '@nestjs/common';
import { Prisma, Suppression, SuppressionStatus } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';

export interface CreateSuppressionInput {
  projectId: string;
  email: string;
  status: SuppressionStatus;
  source?: string;
  reason?: string | null;
}

@Injectable()
export class SuppressionRepository {
  private readonly logger = new Logger(SuppressionRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async findByProjectAndEmail(projectId: string, emailLower: string): Promise<Suppression | null> {
    return this.prisma.suppression.findUnique({
      where: {
        projectId_emailLower: { projectId, emailLower },
      },
    });
  }

  async create(input: CreateSuppressionInput): Promise<Suppression> {
    return this.prisma.suppression.create({
      data: {
        projectId: input.projectId,
        emailLower: input.email.toLowerCase(),
        status: input.status,
        source: input.source ?? null,
        reason: input.reason ?? null,
      },
    });
  }

  async findOrCreate(
    input: CreateSuppressionInput,
  ): Promise<{ row: Suppression; created: boolean }> {
    try {
      const row = await this.create(input);
      return { row, created: true };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.debug(
          `Suppression already exists for projectId=${input.projectId} email=${input.email.toLowerCase()} — returning existing row`,
        );
        const existing = await this.findByProjectAndEmail(
          input.projectId,
          input.email.toLowerCase(),
        );
        if (!existing) {
          // Extremely rare race between the catch and refetch — just re-throw
          throw err;
        }
        return { row: existing, created: false };
      }
      throw err;
    }
  }
}
