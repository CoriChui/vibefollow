/**
 * RepliesController e2e integration tests.
 *
 * Bootstraps the full NestJS application with a mocked PrismaService so HTTP
 * routing, validation, and envelope/error filters are exercised end-to-end
 * without needing a real DB.
 *
 * Covers:
 *  - GET /api/projects/:projectId/replies  — 200 list for owner; 401 unauthenticated; 404 non-owner
 *  - GET /api/projects/:projectId/replies/:id — 200 detail for owner; 401 unauthenticated; 404 non-owner
 *
 * Pattern mirrors:
 *   services/api/src/modules/drafts/drafts.e2e-spec.ts
 */

// Set env vars before module imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['GOOGLE_CLIENT_ID'] = 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] = 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] = 'http://localhost:4730/api/auth/google/callback';

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { ReplyState, ReplyTone, ReplyDraftStatus } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { SendOrchestrator } from '../email-sending/send-orchestrator.service.js';

// ─── Minimal stub types ───────────────────────────────────────────────────────

interface FounderRow {
  id: string;
  email: string;
  passwordHash: string | null;
  googleSub: string | null;
  name: string | null;
  avatarUrl: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ProjectRow {
  id: string;
  founderId: string;
  name: string;
  timezone: string;
  status: string;
}

interface ReplyRow {
  id: string;
  projectId: string;
  trackedUserId: string;
  draftId: string | null;
  providerMessageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  fromEmail: string;
  subject: string | null;
  bodyText: string;
  bodyHtml: string | null;
  headersRaw: unknown;
  state: ReplyState;
  tone: ReplyTone | null;
  toneReasoning: string | null;
  analysedAt: Date | null;
  dismissedDraftAt: Date | null;
  receivedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface DraftRow {
  id: string;
  subject: string | null;
  bodyText: string;
}

// ─── Mock strategy (bypass Google OAuth) ─────────────────────────────────────

@Injectable()
class MockGoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor() {
    super({
      clientID: process.env['GOOGLE_CLIENT_ID']!,
      clientSecret: process.env['GOOGLE_CLIENT_SECRET']!,
      callbackURL: process.env['GOOGLE_CALLBACK_URL']!,
      scope: ['email', 'profile'],
    });
  }

  validate() {
    return { googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request, _options?: object) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ─── Stub type for ReplyDraft rows ───────────────────────────────────────────

interface ReplyDraftRow {
  id: string;
  replyId: string;
  projectId: string;
  bodyText: string;
  bodyHtml: string | null;
  status: ReplyDraftStatus;
  generatedAt: Date;
  approvedAt: Date | null;
  approvedByFounderId: string | null;
  agentActionId: string | null;
  providerMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// ─── In-memory store ──────────────────────────────────────────────────────────

let idSeq = 0;

function nextId(): string {
  const n = ++idSeq;
  const hex = n.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const founders = new Map<string, FounderRow>();
const projects = new Map<string, ProjectRow>();
const replies = new Map<string, ReplyRow>();
const drafts = new Map<string, DraftRow>();
const replyDrafts = new Map<string, ReplyDraftRow>();

function resetStores() {
  founders.clear();
  projects.clear();
  replies.clear();
  drafts.clear();
  replyDrafts.clear();
  idSeq = 0;
}

function makeMockPrisma() {
  return {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),

    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) => {
          for (const row of founders.values()) {
            if (where.id && row.id === where.id) return Promise.resolve(row);
            if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
              return Promise.resolve(row);
            if (where.googleSub !== undefined && row.googleSub === where.googleSub)
              return Promise.resolve(row);
          }
          return Promise.resolve(null);
        },
      ),
      create: jest.fn(({ data }: { data: Partial<FounderRow> }) => {
        const row: FounderRow = {
          id: data.id ?? nextId(),
          email: data.email!,
          passwordHash: data.passwordHash ?? null,
          googleSub: data.googleSub ?? null,
          name: data.name ?? null,
          avatarUrl: data.avatarUrl ?? null,
          status: data.status ?? 'active',
          lastLoginAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        founders.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founders.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        founders.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    project: {
      findFirst: jest.fn(({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of projects.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve({ id: row.id });
        }
        return Promise.resolve(null);
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const row = projects.get(where.id);
        if (!row) return Promise.resolve(null);
        return Promise.resolve({ id: row.id, founderId: row.founderId });
      }),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    draft: {
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: { id: string };
          select?: { id: boolean; subject: boolean; bodyText: boolean };
        }) => {
          const row = drafts.get(where.id);
          return Promise.resolve(row ?? null);
        },
      ),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    replyDraft: {
      findFirst: jest.fn(({ where }: { where: { id?: string; projectId?: string } }) => {
        for (const row of replyDrafts.values()) {
          const idMatch = !where.id || row.id === where.id;
          const projectMatch = !where.projectId || row.projectId === where.projectId;
          if (idMatch && projectMatch) return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
      findMany: jest.fn(({ where }: { where: { replyId?: string; projectId?: string } }) => {
        let rows = [...replyDrafts.values()];
        if (where.replyId) rows = rows.filter((r) => r.replyId === where.replyId);
        if (where.projectId) rows = rows.filter((r) => r.projectId === where.projectId);
        return Promise.resolve(rows);
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Partial<ReplyDraftRow> }) => {
          const existing = replyDrafts.get(where.id);
          if (!existing) throw new Error('reply draft not found');
          const updated = { ...existing, ...data, updatedAt: new Date() };
          replyDrafts.set(where.id, updated);
          return Promise.resolve(updated);
        },
      ),
      updateMany: jest.fn(
        ({ where, data }: { where: { id?: { in: string[] } }; data: Partial<ReplyDraftRow> }) => {
          let count = 0;
          for (const [id, row] of replyDrafts.entries()) {
            if (!where.id || where.id.in.includes(id)) {
              replyDrafts.set(id, { ...row, ...data, updatedAt: new Date() });
              count++;
            }
          }
          return Promise.resolve({ count });
        },
      ),
      create: jest.fn(({ data }: { data: Partial<ReplyDraftRow> }) => {
        const row: ReplyDraftRow = {
          id: nextId(),
          replyId: data.replyId!,
          projectId: data.projectId!,
          bodyText: data.bodyText ?? '',
          bodyHtml: data.bodyHtml ?? null,
          status: data.status ?? ReplyDraftStatus.pending,
          generatedAt: new Date(),
          approvedAt: null,
          approvedByFounderId: null,
          agentActionId: null,
          providerMessageId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        replyDrafts.set(row.id, row);
        return Promise.resolve(row);
      }),
    },

    agentAction: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        return Promise.resolve({ id: nextId(), ...data });
      }),
      findFirst: jest.fn(() => Promise.resolve(null)),
    },

    reply: {
      findFirst: jest.fn(({ where }: { where: { id?: string; projectId?: string } }) => {
        for (const row of replies.values()) {
          const idMatch = !where.id || row.id === where.id;
          const projectMatch = !where.projectId || row.projectId === where.projectId;
          if (idMatch && projectMatch) {
            // Attach replyDrafts include (non-superseded, newest first, take 1)
            const draftsForReply = [...replyDrafts.values()]
              .filter((d) => d.replyId === row.id && d.status !== ReplyDraftStatus.superseded)
              .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime())
              .slice(0, 1);
            return Promise.resolve({ ...row, replyDrafts: draftsForReply });
          }
        }
        return Promise.resolve(null);
      }),
      findMany: jest.fn(
        ({
          where,
          skip,
          take,
          orderBy,
        }: {
          where: { projectId?: string; tone?: ReplyTone };
          skip?: number;
          take?: number;
          orderBy?: { receivedAt: 'asc' | 'desc' };
        }) => {
          let rows = [...replies.values()];
          if (where.projectId) rows = rows.filter((r) => r.projectId === where.projectId);
          if (where.tone) rows = rows.filter((r) => r.tone === where.tone);
          if (orderBy?.receivedAt === 'desc') {
            rows = rows.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
          }
          const s = skip ?? 0;
          const t = take ?? 50;
          return Promise.resolve(
            rows.slice(s, s + t).map((r) => {
              const draftsForReply = [...replyDrafts.values()]
                .filter((d) => d.replyId === r.id && d.status !== ReplyDraftStatus.superseded)
                .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime())
                .slice(0, 1);
              return { ...r, replyDrafts: draftsForReply };
            }),
          );
        },
      ),
      count: jest.fn(({ where }: { where: { projectId?: string; tone?: ReplyTone } }) => {
        let rows = [...replies.values()];
        if (where.projectId) rows = rows.filter((r) => r.projectId === where.projectId);
        if (where.tone) rows = rows.filter((r) => r.tone === where.tone);
        return Promise.resolve(rows.length);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<ReplyRow> }) => {
        const existing = replies.get(where.id);
        if (!existing) throw new Error('reply not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        replies.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    $transaction: jest.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      // Pass through a tx-shaped client that delegates to the mock store methods above
      const self = makeMockPrisma();
      return cb(self);
    }),
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('RepliesController (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

  let founderId: string;
  let otherFounderId: string;
  let projectId: string;
  let trackedUserId: string;
  let token: string;
  let _otherToken: string;

  function makeReplyRow(overrides: Partial<ReplyRow> = {}): ReplyRow {
    return {
      id: nextId(),
      projectId,
      trackedUserId,
      draftId: null,
      providerMessageId: null,
      inReplyTo: null,
      references: null,
      fromEmail: 'user@example.com',
      subject: 'Re: Hello',
      bodyText: 'Thanks for the email!',
      bodyHtml: null,
      headersRaw: {},
      state: ReplyState.received,
      tone: null,
      toneReasoning: null,
      analysedAt: null,
      dismissedDraftAt: null,
      receivedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  const mockSendOrchestrator = {
    sendDraft: jest.fn().mockResolvedValue({ skipped: false, messageId: 'msg-id-mock' }),
    sendReplyDraft: jest.fn().mockResolvedValue({
      providerMessageId: 'mock-provider-msg-id',
      emailSendLogId: 'mock-log-id',
    }),
  };

  beforeAll(async () => {
    mockPrisma = makeMockPrisma();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(SendOrchestrator)
      .useValue(mockSendOrchestrator)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();

    jwtService = moduleRef.get<JwtService>(JwtService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    resetStores();

    founderId = nextId();
    otherFounderId = nextId();
    projectId = nextId();
    trackedUserId = nextId();

    const founderRow: FounderRow = {
      id: founderId,
      email: 'test@example.com',
      passwordHash: null,
      googleSub: null,
      name: 'Test Founder',
      avatarUrl: null,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    founders.set(founderId, founderRow);

    const otherFounderRow: FounderRow = {
      id: otherFounderId,
      email: 'other@example.com',
      passwordHash: null,
      googleSub: null,
      name: 'Other Founder',
      avatarUrl: null,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    founders.set(otherFounderId, otherFounderRow);

    const projectRow: ProjectRow = {
      id: projectId,
      founderId,
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
    };
    projects.set(projectId, projectRow);

    token = jwtService.sign({ sub: founderId });
    _otherToken = jwtService.sign({ sub: otherFounderId });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // GET /api/projects/:projectId/replies
  // ───────────────────────────────────────────────────────────────────────────

  describe('GET /api/projects/:projectId/replies', () => {
    it('returns 200 with paginated envelope for a project the founder owns', async () => {
      const r1 = makeReplyRow();
      const r2 = makeReplyRow();
      replies.set(r1.id, r1);
      replies.set(r2.id, r2);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/replies`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: unknown[];
        meta: { pagination: { total: number; offset: number; limit: number } };
      };
      expect(body.data).toHaveLength(2);
      expect(body.meta.pagination.total).toBe(2);
      expect(body.meta.pagination.offset).toBe(0);
      expect(body.meta.pagination.limit).toBe(50);
    });

    it('filters by tone=positive', async () => {
      const positive = makeReplyRow({ tone: ReplyTone.positive });
      const negative = makeReplyRow({ tone: ReplyTone.negative });
      replies.set(positive.id, positive);
      replies.set(negative.id, negative);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/replies?tone=positive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: unknown[]; meta: { pagination: { total: number } } };
      expect(body.data).toHaveLength(1);
      expect(body.meta.pagination.total).toBe(1);
    });

    it('returns 401 without auth token', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get(`/api/projects/${projectId}/replies`).expect(401);
    });

    it('returns 404 when founder does not own the project', async () => {
      mockPrisma.project.findFirst.mockResolvedValueOnce(null);

      const server = app.getHttpServer() as Server;
      await request(server)
        .get(`/api/projects/${projectId}/replies`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // GET /api/projects/:projectId/replies/:id
  // ───────────────────────────────────────────────────────────────────────────

  describe('GET /api/projects/:projectId/replies/:id', () => {
    it('returns 200 with reply and null draftExcerpt when draftId is null', async () => {
      const reply = makeReplyRow({ draftId: null });
      replies.set(reply.id, reply);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/replies/${reply.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: { reply: { id: string }; draftExcerpt: null };
      };
      expect(body.data.reply.id).toBe(reply.id);
      expect(body.data.draftExcerpt).toBeNull();
    });

    it('returns 200 with draftExcerpt when draftId is set', async () => {
      const draftId = nextId();
      const draftRow: DraftRow = {
        id: draftId,
        subject: 'Hello World',
        bodyText: 'This is the draft body text.',
      };
      drafts.set(draftId, draftRow);

      const reply = makeReplyRow({ draftId });
      replies.set(reply.id, reply);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/replies/${reply.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: {
          reply: { id: string };
          draftExcerpt: { id: string; subject: string; bodyExcerpt: string };
        };
      };
      expect(body.data.reply.id).toBe(reply.id);
      expect(body.data.draftExcerpt).not.toBeNull();
      expect(body.data.draftExcerpt.id).toBe(draftId);
      expect(body.data.draftExcerpt.subject).toBe('Hello World');
    });

    it('returns 401 without auth token', async () => {
      const reply = makeReplyRow();
      replies.set(reply.id, reply);

      const server = app.getHttpServer() as Server;
      await request(server).get(`/api/projects/${projectId}/replies/${reply.id}`).expect(401);
    });

    it('returns 404 when founder does not own the project', async () => {
      const reply = makeReplyRow();
      replies.set(reply.id, reply);

      mockPrisma.project.findFirst.mockResolvedValueOnce(null);

      const server = app.getHttpServer() as Server;
      await request(server)
        .get(`/api/projects/${projectId}/replies/${reply.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('returns 404 when reply does not exist', async () => {
      const nonExistentId = '00000000-0000-4000-8000-000000000099';

      const server = app.getHttpServer() as Server;
      await request(server)
        .get(`/api/projects/${projectId}/replies/${nonExistentId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/approve
  // ───────────────────────────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/approve', () => {
    it('returns 201 and captures outbound email via mock sender', async () => {
      const reply = makeReplyRow({ providerMessageId: 'inbound-msg-id' });
      replies.set(reply.id, reply);

      const replyDraftId = nextId();
      const pendingDraft: ReplyDraftRow = {
        id: replyDraftId,
        replyId: reply.id,
        projectId,
        bodyText: 'Great, thanks!',
        bodyHtml: null,
        status: ReplyDraftStatus.pending,
        generatedAt: new Date(),
        approvedAt: null,
        approvedByFounderId: null,
        agentActionId: null,
        providerMessageId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      replyDrafts.set(replyDraftId, pendingDraft);

      // Stub agentAction.findFirst for the REQ-072 guard inside sendReplyDraft
      // (SendOrchestrator is mocked so this isn't called directly)

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/projects/${projectId}/replies/${reply.id}/drafts/${replyDraftId}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(201);

      const body = res.body as { data: { replyDraftId: string; providerMessageId: string } };
      expect(body.data.replyDraftId).toBe(replyDraftId);
      expect(body.data.providerMessageId).toBe('mock-provider-msg-id');
      expect(mockSendOrchestrator.sendReplyDraft).toHaveBeenCalledWith(
        replyDraftId,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        expect.objectContaining({ agentActionId: expect.any(String) }),
      );
    });

    it('returns 401 without auth token', async () => {
      const replyId = nextId();
      const draftId = nextId();
      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/projects/${projectId}/replies/${replyId}/drafts/${draftId}/approve`)
        .expect(401);
    });

    it('returns 404 when ReplyDraft is not found', async () => {
      const reply = makeReplyRow();
      replies.set(reply.id, reply);
      const nonExistentDraftId = '00000000-0000-4000-8000-000000000098';

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/projects/${projectId}/replies/${reply.id}/drafts/${nonExistentDraftId}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/skip
  // ───────────────────────────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/skip', () => {
    it('returns 201 and sets dismissedDraftAt on the Reply; sender NOT called', async () => {
      const reply = makeReplyRow();
      replies.set(reply.id, reply);

      const replyDraftId = nextId();
      const pendingDraft: ReplyDraftRow = {
        id: replyDraftId,
        replyId: reply.id,
        projectId,
        bodyText: 'Draft text',
        bodyHtml: null,
        status: ReplyDraftStatus.pending,
        generatedAt: new Date(),
        approvedAt: null,
        approvedByFounderId: null,
        agentActionId: null,
        providerMessageId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      replyDrafts.set(replyDraftId, pendingDraft);

      mockSendOrchestrator.sendReplyDraft.mockClear();

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/projects/${projectId}/replies/${reply.id}/drafts/${replyDraftId}/skip`)
        .set('Authorization', `Bearer ${token}`)
        .expect(201);

      const body = res.body as { data: { replyDraftId: string } };
      expect(body.data.replyDraftId).toBe(replyDraftId);
      expect(mockSendOrchestrator.sendReplyDraft).not.toHaveBeenCalled();

      // dismissedDraftAt should be set on the reply
      const updatedReply = replies.get(reply.id);
      expect(updatedReply?.dismissedDraftAt).toBeInstanceOf(Date);

      // draft status should be skipped
      const updatedDraft = replyDrafts.get(replyDraftId);
      expect(updatedDraft?.status).toBe(ReplyDraftStatus.skipped);
    });

    it('returns 401 without auth token', async () => {
      const replyId = nextId();
      const draftId = nextId();
      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/projects/${projectId}/replies/${replyId}/drafts/${draftId}/skip`)
        .expect(401);
    });
  });
});
