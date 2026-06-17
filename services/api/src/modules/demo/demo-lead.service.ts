import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

export interface CreateLeadInput {
  email?: string;
  name?: string;
  domain: string;
  utm?: Record<string, unknown> | null;
}

export interface RecordRunInput {
  leadId: string;
  triggerRule: string;
  subject: string;
  bodyText: string;
  openRatePct: number;
  ctaRatePct: number;
  reasoning: string;
}

@Injectable()
export class DemoLeadService {
  constructor(private readonly prisma: PrismaService) {}

  async createLead(input: CreateLeadInput): Promise<{ id: string }> {
    const { email, name, domain, utm } = input;
    const lead = await this.prisma.demoLead.create({
      data: {
        email: email ?? null,
        name: name ?? null,
        domain,
        utm: utm ? (utm as Prisma.InputJsonValue) : undefined,
      },
      select: { id: true },
    });
    return { id: lead.id };
  }

  async findById(
    id: string,
  ): Promise<{ id: string; email: string | null; name: string | null } | null> {
    return this.prisma.demoLead.findUnique({
      where: { id },
      select: { id: true, email: true, name: true },
    });
  }

  async recordRun(input: RecordRunInput): Promise<void> {
    const { leadId, triggerRule, subject, bodyText, openRatePct, ctaRatePct, reasoning } = input;
    await this.prisma.demoRun.create({
      data: { leadId, triggerRule, subject, bodyText, openRatePct, ctaRatePct, reasoning },
    });
  }
}
