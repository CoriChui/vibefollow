/**
 * AdminUsersService — admin-only roster of founders (the `users` table) with
 * per-founder rollups for the list view and a full per-founder profile for the
 * detail view. Replaces the manual DB spelunking we previously did by hand.
 *
 * N+1 avoidance: the list aggregates with a fixed, small number of queries
 * regardless of page size — one page query + one count for founders, one
 * project lookup for the page's founders, three grouped `groupBy` counts
 * (events / drafts / sends) keyed by projectId, and one demo-lead lookup keyed
 * by the page's emails. Everything is merged in JS, so the query count does NOT
 * grow with the number of founders on the page.
 */

import { Injectable, NotFoundException } from '@nestjs/common';
import type { FounderStatus, Plan } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';

export type AuthMethod = 'google' | 'password';

export interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  plan: Plan;
  createdAt: Date;
  lastLoginAt: Date | null;
  authMethod: AuthMethod;
  status: FounderStatus;
  projectCount: number;
  totalEvents: number;
  totalDrafts: number;
  totalSent: number;
  viaDemo: boolean;
}

export interface AdminUserListResult {
  rows: AdminUserRow[];
  total: number;
}

export interface AdminUserProjectDetail {
  id: string;
  name: string;
  homepageUrl: string | null;
  status: string;
  onboardingCompletedStep: number;
  draftGenerationStrategy: string | null;
  language: string | null;
  createdAt: Date;
  vibe: string | null;
  brandScrapedAt: Date | null;
  kbSources: number;
  kbChunks: number;
  trackedUsers: number;
  events: number;
  drafts: { total: number; byStatus: Record<string, number> };
  emailsSent: number;
  domain: { name: string; dkimVerified: boolean } | null;
  activeEnrollments: number;
  mailingAddressSet: boolean;
}

export interface AdminUserDetail {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
  lastLoginAt: Date | null;
  plan: Plan;
  planExpiresAt: Date | null;
  status: FounderStatus;
  authMethod: AuthMethod;
  viaDemo: boolean;
  demoDomain: string | null;
  projects: AdminUserProjectDetail[];
}

export interface AdminUserListParams {
  offset: number;
  limit: number;
  search?: string;
}

@Injectable()
export class AdminUsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list({ offset, limit, search }: AdminUserListParams): Promise<AdminUserListResult> {
    const trimmed = search?.trim();
    const where = trimmed
      ? {
          OR: [
            { email: { contains: trimmed, mode: 'insensitive' as const } },
            { name: { contains: trimmed, mode: 'insensitive' as const } },
          ],
        }
      : undefined;

    const [founders, total] = await Promise.all([
      this.prisma.founder.findMany({
        where,
        select: {
          id: true,
          email: true,
          name: true,
          plan: true,
          createdAt: true,
          lastLoginAt: true,
          googleSub: true,
          status: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
      }),
      this.prisma.founder.count({ where }),
    ]);

    if (founders.length === 0) {
      return { rows: [], total };
    }

    const founderIds = founders.map((f) => f.id);

    // One lookup of every project belonging to the page's founders, so we can
    // map projectId → founderId for the grouped count rollups below.
    const projects = await this.prisma.project.findMany({
      where: { founderId: { in: founderIds } },
      select: { id: true, founderId: true },
    });
    const projectFounder = new Map<string, string>();
    const projectCount = new Map<string, number>();
    for (const p of projects) {
      projectFounder.set(p.id, p.founderId);
      projectCount.set(p.founderId, (projectCount.get(p.founderId) ?? 0) + 1);
    }
    const projectIds = projects.map((p) => p.id);

    // Grouped counts keyed by projectId — three queries total, NOT one per
    // founder. Empty when the page's founders own no projects.
    const [eventCounts, draftCounts, sentCounts, demoLeads] = await Promise.all([
      projectIds.length
        ? this.prisma.event.groupBy({
            by: ['projectId'],
            where: { projectId: { in: projectIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as Array<{ projectId: string; _count: { _all: number } }>),
      projectIds.length
        ? this.prisma.draft.groupBy({
            by: ['projectId'],
            where: { projectId: { in: projectIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as Array<{ projectId: string; _count: { _all: number } }>),
      projectIds.length
        ? this.prisma.emailSendLog.groupBy({
            by: ['projectId'],
            where: { projectId: { in: projectIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as Array<{ projectId: string; _count: { _all: number } }>),
      this.prisma.demoLead.findMany({
        where: { email: { in: founders.map((f) => f.email) } },
        select: { email: true },
      }),
    ]);

    const sumByFounder = (
      rows: Array<{ projectId: string; _count: { _all: number } }>,
    ): Map<string, number> => {
      const acc = new Map<string, number>();
      for (const row of rows) {
        const founderId = projectFounder.get(row.projectId);
        if (!founderId) continue;
        acc.set(founderId, (acc.get(founderId) ?? 0) + row._count._all);
      }
      return acc;
    };

    const eventsByFounder = sumByFounder(eventCounts);
    const draftsByFounder = sumByFounder(draftCounts);
    const sentByFounder = sumByFounder(sentCounts);

    const demoEmails = new Set(
      demoLeads.map((d) => d.email?.toLowerCase()).filter((e): e is string => Boolean(e)),
    );

    const rows: AdminUserRow[] = founders.map((founder) => ({
      id: founder.id,
      email: founder.email,
      name: founder.name,
      plan: founder.plan,
      createdAt: founder.createdAt,
      lastLoginAt: founder.lastLoginAt,
      authMethod: founder.googleSub != null ? 'google' : 'password',
      status: founder.status,
      projectCount: projectCount.get(founder.id) ?? 0,
      totalEvents: eventsByFounder.get(founder.id) ?? 0,
      totalDrafts: draftsByFounder.get(founder.id) ?? 0,
      totalSent: sentByFounder.get(founder.id) ?? 0,
      viaDemo: demoEmails.has(founder.email.toLowerCase()),
    }));

    return { rows, total };
  }

  async detail(founderId: string): Promise<AdminUserDetail> {
    const founder = await this.prisma.founder.findUnique({
      where: { id: founderId },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        plan: true,
        planExpiresAt: true,
        status: true,
        googleSub: true,
      },
    });

    if (!founder) {
      throw new NotFoundException({
        errors: [{ code: 'user_not_found', message: 'User not found.' }],
      });
    }

    const [projects, demoLead] = await Promise.all([
      this.prisma.project.findMany({
        where: { founderId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          homepageUrl: true,
          status: true,
          onboardingCompletedStep: true,
          createdAt: true,
          setting: {
            select: {
              draftGenerationStrategy: true,
              language: true,
              mailingAddress: true,
            },
          },
          brandProfiles: {
            orderBy: { capturedVersion: 'desc' },
            take: 1,
            select: { vibe: true, capturedAt: true },
          },
          domain: { select: { name: true, dkimVerified: true } },
          drafts: { select: { status: true } },
          sequenceEnrollments: {
            where: { exitedAt: null },
            select: { id: true },
          },
          _count: {
            select: {
              trackedUsers: true,
              events: true,
              knowledgeSources: true,
              knowledgeChunks: true,
              emailSendLogs: true,
            },
          },
        },
      }),
      this.prisma.demoLead.findFirst({
        where: { email: founder.email },
        orderBy: { createdAt: 'desc' },
        select: { domain: true },
      }),
    ]);

    const projectDetails: AdminUserProjectDetail[] = projects.map((project) => {
      const byStatus: Record<string, number> = {};
      for (const draft of project.drafts) {
        byStatus[draft.status] = (byStatus[draft.status] ?? 0) + 1;
      }
      const brand = project.brandProfiles[0] ?? null;
      return {
        id: project.id,
        name: project.name,
        homepageUrl: project.homepageUrl,
        status: project.status,
        onboardingCompletedStep: project.onboardingCompletedStep,
        draftGenerationStrategy: project.setting?.draftGenerationStrategy ?? null,
        language: project.setting?.language ?? null,
        createdAt: project.createdAt,
        vibe: brand?.vibe ?? null,
        brandScrapedAt: brand?.capturedAt ?? null,
        kbSources: project._count.knowledgeSources,
        kbChunks: project._count.knowledgeChunks,
        trackedUsers: project._count.trackedUsers,
        events: project._count.events,
        drafts: { total: project.drafts.length, byStatus },
        emailsSent: project._count.emailSendLogs,
        domain: project.domain
          ? { name: project.domain.name, dkimVerified: project.domain.dkimVerified }
          : null,
        activeEnrollments: project.sequenceEnrollments.length,
        mailingAddressSet: Boolean(project.setting?.mailingAddress),
      };
    });

    return {
      id: founder.id,
      email: founder.email,
      name: founder.name,
      createdAt: founder.createdAt,
      lastLoginAt: founder.lastLoginAt,
      plan: founder.plan,
      planExpiresAt: founder.planExpiresAt,
      status: founder.status,
      authMethod: founder.googleSub != null ? 'google' : 'password',
      viaDemo: demoLead != null,
      demoDomain: demoLead?.domain ?? null,
      projects: projectDetails,
    };
  }
}
