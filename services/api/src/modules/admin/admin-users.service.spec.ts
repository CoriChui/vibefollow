import { NotFoundException } from '@nestjs/common';
import { AdminUsersService } from './admin-users.service.js';
import type { PrismaService } from '../../database/prisma.service.js';

interface MockFounder {
  id: string;
  email: string;
  name: string | null;
  plan: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
  status: 'active' | 'disabled';
  googleSub: string | null;
  createdAt: Date;
  lastLoginAt: Date | null;
  planExpiresAt?: Date | null;
}

interface ListMockData {
  founders?: MockFounder[];
  total?: number;
  projects?: Array<{ id: string; founderId: string }>;
  eventCounts?: Array<{ projectId: string; _count: { _all: number } }>;
  draftCounts?: Array<{ projectId: string; _count: { _all: number } }>;
  sentCounts?: Array<{ projectId: string; _count: { _all: number } }>;
  demoEmails?: string[];
}

function makeListPrismaMock(d: ListMockData = {}): {
  prisma: PrismaService;
  founderFindMany: jest.Mock;
  founderCount: jest.Mock;
} {
  const founderFindMany = jest.fn().mockResolvedValue(d.founders ?? []);
  const founderCount = jest.fn().mockResolvedValue(d.total ?? d.founders?.length ?? 0);
  const prisma = {
    founder: { findMany: founderFindMany, count: founderCount },
    project: { findMany: jest.fn().mockResolvedValue(d.projects ?? []) },
    event: { groupBy: jest.fn().mockResolvedValue(d.eventCounts ?? []) },
    draft: { groupBy: jest.fn().mockResolvedValue(d.draftCounts ?? []) },
    emailSendLog: { groupBy: jest.fn().mockResolvedValue(d.sentCounts ?? []) },
    demoLead: {
      findMany: jest.fn().mockResolvedValue((d.demoEmails ?? []).map((email) => ({ email }))),
    },
  } as unknown as PrismaService;
  return { prisma, founderFindMany, founderCount };
}

const baseFounder = (over: Partial<MockFounder> = {}): MockFounder => ({
  id: 'f1',
  email: 'a@x.com',
  name: 'Alice',
  plan: 'startup',
  status: 'active',
  googleSub: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  lastLoginAt: null,
  ...over,
});

describe('AdminUsersService.list', () => {
  it('returns empty rows + zero total when no founders exist', async () => {
    const { prisma } = makeListPrismaMock();
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    expect(result.rows).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('passes pagination slice + createdAt DESC ordering to findMany', async () => {
    const { prisma, founderFindMany } = makeListPrismaMock({
      founders: [baseFounder()],
    });
    const svc = new AdminUsersService(prisma);
    await svc.list({ offset: 50, limit: 10 });
    expect(founderFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 50,
        take: 10,
        orderBy: { createdAt: 'desc' },
      }),
    );
  });

  it('filters by search on email/name case-insensitively', async () => {
    const { prisma, founderFindMany, founderCount } = makeListPrismaMock({
      founders: [baseFounder()],
    });
    const svc = new AdminUsersService(prisma);
    await svc.list({ offset: 0, limit: 25, search: '  Ali  ' });
    const expectedWhere = {
      OR: [
        { email: { contains: 'Ali', mode: 'insensitive' } },
        { name: { contains: 'Ali', mode: 'insensitive' } },
      ],
    };
    expect(founderFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expectedWhere }));
    expect(founderCount).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it('omits the where clause when search is empty/whitespace', async () => {
    const { prisma, founderFindMany, founderCount } = makeListPrismaMock({
      founders: [baseFounder()],
    });
    const svc = new AdminUsersService(prisma);
    await svc.list({ offset: 0, limit: 25, search: '   ' });
    expect(founderFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: undefined }));
    expect(founderCount).toHaveBeenCalledWith({ where: undefined });
  });

  it('derives authMethod from googleSub', async () => {
    const { prisma } = makeListPrismaMock({
      founders: [
        baseFounder({ id: 'g', googleSub: 'sub-123' }),
        baseFounder({ id: 'p', googleSub: null }),
      ],
    });
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    const byId = Object.fromEntries(result.rows.map((r) => [r.id, r.authMethod]));
    expect(byId['g']).toBe('google');
    expect(byId['p']).toBe('password');
  });

  it('rolls up projectCount + summed events/drafts/sent across the founder projects', async () => {
    const { prisma } = makeListPrismaMock({
      founders: [baseFounder({ id: 'f1' })],
      projects: [
        { id: 'p1', founderId: 'f1' },
        { id: 'p2', founderId: 'f1' },
      ],
      eventCounts: [
        { projectId: 'p1', _count: { _all: 10 } },
        { projectId: 'p2', _count: { _all: 5 } },
      ],
      draftCounts: [
        { projectId: 'p1', _count: { _all: 3 } },
        { projectId: 'p2', _count: { _all: 4 } },
      ],
      sentCounts: [{ projectId: 'p1', _count: { _all: 2 } }],
    });
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    const row = result.rows[0];
    expect(row.projectCount).toBe(2);
    expect(row.totalEvents).toBe(15);
    expect(row.totalDrafts).toBe(7);
    expect(row.totalSent).toBe(2);
  });

  it('reports viaDemo when a demo_lead exists for the founder email (case-insensitive)', async () => {
    const { prisma } = makeListPrismaMock({
      founders: [
        baseFounder({ id: 'demo', email: 'Demo@X.com' }),
        baseFounder({ id: 'organic', email: 'organic@x.com' }),
      ],
      demoEmails: ['demo@x.com'],
    });
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    const byId = Object.fromEntries(result.rows.map((r) => [r.id, r.viaDemo]));
    expect(byId['demo']).toBe(true);
    expect(byId['organic']).toBe(false);
  });

  it('returns total from founder.count (independent of the page slice)', async () => {
    const { prisma } = makeListPrismaMock({
      founders: [baseFounder()],
      total: 137,
    });
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    expect(result.total).toBe(137);
  });

  it('defaults rollups to zero when a founder has no projects', async () => {
    const { prisma } = makeListPrismaMock({
      founders: [baseFounder({ id: 'lonely' })],
    });
    const svc = new AdminUsersService(prisma);
    const result = await svc.list({ offset: 0, limit: 25 });
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        projectCount: 0,
        totalEvents: 0,
        totalDrafts: 0,
        totalSent: 0,
        viaDemo: false,
      }),
    );
  });
});

// ── detail ────────────────────────────────────────────────────────────────

function makeDetailPrismaMock(opts: {
  founder: unknown;
  projects?: unknown[];
  demoLead?: { domain: string } | null;
}): PrismaService {
  return {
    founder: { findUnique: jest.fn().mockResolvedValue(opts.founder) },
    project: { findMany: jest.fn().mockResolvedValue(opts.projects ?? []) },
    demoLead: { findFirst: jest.fn().mockResolvedValue(opts.demoLead ?? null) },
  } as unknown as PrismaService;
}

describe('AdminUsersService.detail', () => {
  it('throws NotFoundException with user_not_found code when founder missing', async () => {
    const svc = new AdminUsersService(makeDetailPrismaMock({ founder: null }));
    await expect(svc.detail('missing')).rejects.toBeInstanceOf(NotFoundException);

    let captured: NotFoundException | undefined;
    try {
      await svc.detail('missing');
    } catch (err) {
      captured = err as NotFoundException;
    }
    expect(captured).toBeInstanceOf(NotFoundException);
    const response = captured?.getResponse() as {
      errors: Array<{ code: string; message: string }>;
    };
    expect(response.errors[0].code).toBe('user_not_found');
    expect(typeof response.errors[0].message).toBe('string');
  });

  it('returns the full founder + projects profile shape', async () => {
    const founder = {
      id: 'f1',
      email: 'a@x.com',
      name: 'Alice',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastLoginAt: new Date('2026-02-01T00:00:00Z'),
      plan: 'startup',
      planExpiresAt: null,
      status: 'active',
      googleSub: 'sub-1',
    };
    const project = {
      id: 'p1',
      name: 'Proj',
      homepageUrl: 'https://x.com',
      status: 'active',
      onboardingCompletedStep: 4,
      createdAt: new Date('2026-01-02T00:00:00Z'),
      setting: {
        draftGenerationStrategy: 'cohort_with_opener',
        language: 'en',
        mailingAddress: '123 Main St',
      },
      brandProfiles: [
        { vibe: 'bold', capturedAt: new Date('2026-01-03T00:00:00Z'), capturedVersion: 2 },
      ],
      domain: { name: 'mail.x.com', dkimVerified: true },
      _count: {
        trackedUsers: 12,
        events: 100,
        knowledgeSources: 3,
        knowledgeChunks: 42,
        emailSendLogs: 7,
      },
      drafts: [{ status: 'pending' }, { status: 'pending' }, { status: 'auto_sent' }],
      sequenceEnrollments: [{ id: 'e1' }, { id: 'e2' }],
    };
    const svc = new AdminUsersService(
      makeDetailPrismaMock({ founder, projects: [project], demoLead: { domain: 'x.com' } }),
    );
    const result = await svc.detail('f1');

    expect(result.id).toBe('f1');
    expect(result.authMethod).toBe('google');
    expect(result.viaDemo).toBe(true);
    expect(result.demoDomain).toBe('x.com');
    expect(result.projects).toHaveLength(1);

    const p = result.projects[0];
    expect(p).toEqual({
      id: 'p1',
      name: 'Proj',
      homepageUrl: 'https://x.com',
      status: 'active',
      onboardingCompletedStep: 4,
      draftGenerationStrategy: 'cohort_with_opener',
      language: 'en',
      createdAt: project.createdAt,
      vibe: 'bold',
      brandScrapedAt: project.brandProfiles[0].capturedAt,
      kbSources: 3,
      kbChunks: 42,
      trackedUsers: 12,
      events: 100,
      drafts: { total: 3, byStatus: { pending: 2, auto_sent: 1 } },
      emailsSent: 7,
      domain: { name: 'mail.x.com', dkimVerified: true },
      activeEnrollments: 2,
      mailingAddressSet: true,
    });
  });

  it('falls back to nulls/zero when project sub-records are absent', async () => {
    const founder = {
      id: 'f1',
      email: 'a@x.com',
      name: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastLoginAt: null,
      plan: 'trial',
      planExpiresAt: null,
      status: 'active',
      googleSub: null,
    };
    const project = {
      id: 'p1',
      name: 'Proj',
      homepageUrl: null,
      status: 'active',
      onboardingCompletedStep: 0,
      createdAt: new Date('2026-01-02T00:00:00Z'),
      setting: null,
      brandProfiles: [],
      domain: null,
      _count: {
        trackedUsers: 0,
        events: 0,
        knowledgeSources: 0,
        knowledgeChunks: 0,
        emailSendLogs: 0,
      },
      drafts: [],
      sequenceEnrollments: [],
    };
    const svc = new AdminUsersService(
      makeDetailPrismaMock({ founder, projects: [project], demoLead: null }),
    );
    const result = await svc.detail('f1');
    expect(result.authMethod).toBe('password');
    expect(result.viaDemo).toBe(false);
    expect(result.demoDomain).toBeNull();
    const p = result.projects[0];
    expect(p.vibe).toBeNull();
    expect(p.brandScrapedAt).toBeNull();
    expect(p.language).toBeNull();
    expect(p.draftGenerationStrategy).toBeNull();
    expect(p.domain).toBeNull();
    expect(p.mailingAddressSet).toBe(false);
    expect(p.drafts).toEqual({ total: 0, byStatus: {} });
    expect(p.activeEnrollments).toBe(0);
  });
});
