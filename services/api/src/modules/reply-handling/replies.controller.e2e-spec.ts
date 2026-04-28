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
import { ReplyState, ReplyTone } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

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

function resetStores() {
  founders.clear();
  projects.clear();
  replies.clear();
  drafts.clear();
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

    reply: {
      findFirst: jest.fn(({ where }: { where: { id?: string; projectId?: string } }) => {
        for (const row of replies.values()) {
          const idMatch = !where.id || row.id === where.id;
          const projectMatch = !where.projectId || row.projectId === where.projectId;
          if (idMatch && projectMatch) return Promise.resolve(row);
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
          // Sort by receivedAt
          if (orderBy?.receivedAt === 'desc') {
            rows = rows.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
          }
          const s = skip ?? 0;
          const t = take ?? 50;
          return Promise.resolve(rows.slice(s, s + t));
        },
      ),
      count: jest.fn(({ where }: { where: { projectId?: string; tone?: ReplyTone } }) => {
        let rows = [...replies.values()];
        if (where.projectId) rows = rows.filter((r) => r.projectId === where.projectId);
        if (where.tone) rows = rows.filter((r) => r.tone === where.tone);
        return Promise.resolve(rows.length);
      }),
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
      receivedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  beforeAll(async () => {
    mockPrisma = makeMockPrisma();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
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
});
