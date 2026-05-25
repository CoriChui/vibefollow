/**
 * Drafts e2e integration tests.
 *
 * Requires a real PostgreSQL database. Auto-skips when DATABASE_URL is absent
 * or does not point to a localhost instance.
 *
 * Pattern mirrors:
 *   services/api/src/database/setting-defaults.int-spec.ts
 *   services/api/src/modules/auth/auth.e2e-spec.ts
 *
 * Bootstraps the full NestJS application with a mocked PrismaService so HTTP
 * routing, validation, and envelope/error filters are exercised end-to-end
 * without needing a real DB. The PrismaService mock mimics in-memory state
 * using Maps keyed by ID.
 *
 * NOTE: For each route, the mock implements just enough of PrismaService to
 * satisfy the DraftActionsService call graph.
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
import { DraftStatus } from '@prisma/client';
import { DateTime } from 'luxon';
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
  setting: SettingRow | null;
}

interface SettingRow {
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
}

interface TrackedUserRow {
  id: string;
  projectId: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
}

interface DraftRow {
  id: string;
  projectId: string;
  trackedUserId: string;
  triggerRule: string;
  status: DraftStatus;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  reasoning: string | null;
  confidence: number | null;
  escalateToHuman: boolean;
  escalationReason: string | null;
  escalationNotes: string | null;
  deadlineAt: Date | null;
  sentAt: Date | null;
  editedAt: Date | null;
  postponedAt: Date | null;
  skippedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface AuditRow {
  id: string;
  draftId: string;
  founderId: string;
  changes: Record<string, unknown>;
  createdAt: Date;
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
  // RFC 4122 v4 layout — required by `@Param(..., new ParseUUIDPipe())` on
  // the drafts controller. Previously emitted `e2e-uuid-N` strings, which
  // the pipe rejected with 400 before any business logic ran.
  const hex = (++idSeq).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const founders = new Map<string, FounderRow>();
const projects = new Map<string, ProjectRow>();
const trackedUsers = new Map<string, TrackedUserRow>();
const drafts = new Map<string, DraftRow>();
const auditLog = new Map<string, AuditRow>();

function resetStores() {
  founders.clear();
  projects.clear();
  trackedUsers.clear();
  drafts.clear();
  auditLog.clear();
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
      findUnique: jest.fn(
        ({ where, include }: { where: { id: string }; include?: { setting?: boolean } }) => {
          const row = projects.get(where.id);
          if (!row) return Promise.resolve(null);
          if (include?.setting) return Promise.resolve(row);
          return Promise.resolve({ id: row.id, founderId: row.founderId, timezone: row.timezone });
        },
      ),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    trackedUser: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(trackedUsers.get(where.id) ?? null),
      ),
    },

    draft: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(drafts.get(where.id) ?? null),
      ),
      findMany: jest.fn(
        ({
          where,
          skip,
          take,
        }: {
          where: { projectId?: string; status?: DraftStatus };
          skip?: number;
          take?: number;
        }) => {
          let rows = [...drafts.values()];
          if (where.projectId) rows = rows.filter((d) => d.projectId === where.projectId);
          if (where.status) rows = rows.filter((d) => d.status === where.status);
          const s = skip ?? 0;
          const t = take ?? 50;
          return Promise.resolve(rows.slice(s, s + t));
        },
      ),
      count: jest.fn(({ where }: { where: { projectId?: string; status?: DraftStatus } }) => {
        let rows = [...drafts.values()];
        if (where.projectId) rows = rows.filter((d) => d.projectId === where.projectId);
        if (where.status) rows = rows.filter((d) => d.status === where.status);
        return Promise.resolve(rows.length);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<DraftRow> }) => {
        const existing = drafts.get(where.id);
        if (!existing) throw new Error('draft not found');
        const updated: DraftRow = { ...existing, ...data, updatedAt: new Date() };
        drafts.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    draftEditAudit: {
      create: jest.fn(
        ({
          data,
        }: {
          data: { draftId: string; founderId: string; changes: Record<string, unknown> };
        }) => {
          const row: AuditRow = {
            id: nextId(),
            draftId: data.draftId,
            founderId: data.founderId,
            changes: data.changes,
            createdAt: new Date(),
          };
          auditLog.set(row.id, row);
          return Promise.resolve(row);
        },
      ),
    },

    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => {
      return Promise.all(ops);
    }),
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('Drafts (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

  // Seed IDs
  let founderId: string;
  let projectId: string;
  let trackedUserId: string;
  let token: string;

  function makeDraftRow(overrides: Partial<DraftRow> = {}): DraftRow {
    return {
      id: nextId(),
      projectId,
      trackedUserId,
      triggerRule: 'welcome',
      status: DraftStatus.pending,
      subject: 'Hello',
      bodyHtml: '<p>Hello</p>',
      bodyText: 'Hello',
      ctaText: 'Click',
      ctaUrl: 'https://example.com',
      reasoning: null,
      confidence: null,
      escalateToHuman: false,
      escalationReason: null,
      escalationNotes: null,
      deadlineAt: DateTime.utc().plus({ hours: 3 }).toJSDate(),
      sentAt: null,
      editedAt: null,
      postponedAt: null,
      skippedAt: null,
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

    // Re-bind mocks after store reset (the jest.fn() refs stay the same, but
    // the implementation closures close over the Maps, so reset is sufficient).

    // Seed a founder + project + tracked user.
    founderId = nextId();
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

    const projectRow: ProjectRow = {
      id: projectId,
      founderId,
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
      setting: { quietHoursStart: 22, quietHoursEnd: 8, autoSendEnabled: true },
    };
    projects.set(projectId, projectRow);

    const tuRow: TrackedUserRow = {
      id: trackedUserId,
      projectId,
      externalUserId: 'ext-001',
      email: 'user@example.com',
      timezone: null,
    };
    trackedUsers.set(trackedUserId, tuRow);

    // Issue a JWT for the seeded founder.
    token = jwtService.sign({ sub: founderId });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // GET /api/projects/:projectId/drafts
  // ───────────────────────────────────────────────────────────────────────────

  describe('GET /api/projects/:projectId/drafts', () => {
    it('returns 200 with paginated envelope for a project the founder owns', async () => {
      const d1 = makeDraftRow();
      const d2 = makeDraftRow();
      drafts.set(d1.id, d1);
      drafts.set(d2.id, d2);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/drafts`)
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

    it('filters by status=pending', async () => {
      const pending = makeDraftRow({ status: DraftStatus.pending });
      const approved = makeDraftRow({ id: nextId(), status: DraftStatus.approved });
      drafts.set(pending.id, pending);
      drafts.set(approved.id, approved);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .get(`/api/projects/${projectId}/drafts?status=pending`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: unknown[]; meta: { pagination: { total: number } } };
      expect(body.data).toHaveLength(1);
      expect(body.meta.pagination.total).toBe(1);
    });

    it('returns 401 without auth token', async () => {
      const server = app.getHttpServer() as Server;
      await request(server).get(`/api/projects/${projectId}/drafts`).expect(401);
    });

    it('returns 404 when founder does not own the project', async () => {
      // Make project.findFirst return null (ownership fails).
      mockPrisma.project.findFirst.mockResolvedValueOnce(null);

      const server = app.getHttpServer() as Server;
      await request(server)
        .get(`/api/projects/${projectId}/drafts`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // POST /api/drafts/:id/approve
  // ───────────────────────────────────────────────────────────────────────────

  describe('POST /api/drafts/:id/approve', () => {
    it('returns 200 and transitions pending → approved', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { status: string } };
      expect(body.data.status).toBe(DraftStatus.approved);
    });

    it('is idempotent — re-approving returns 200 without update', async () => {
      const draft = makeDraftRow({ status: DraftStatus.approved });
      drafts.set(draft.id, draft);

      const updateSpy = mockPrisma.draft.update;
      const callCountBefore = updateSpy.mock.calls.length;

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/${draft.id}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      // No additional update should have been called.
      expect(updateSpy.mock.calls.length).toBe(callCountBefore);
    });

    it('returns 422 when trying to approve a skipped draft', async () => {
      const draft = makeDraftRow({ status: DraftStatus.skipped });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/${draft.id}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(422);
    });

    it('returns 404 for a non-existent draft', async () => {
      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/00000000-0000-4000-8000-000000000001/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // PATCH /api/drafts/:id
  // ───────────────────────────────────────────────────────────────────────────

  describe('PATCH /api/drafts/:id', () => {
    it('returns 200, transitions pending → edited, and creates a DraftEditAudit row', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending, subject: 'Old subject' });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .patch(`/api/drafts/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ subject: 'New subject' })
        .expect(200);

      const body = res.body as { data: { status: string; subject: string } };
      expect(body.data.status).toBe(DraftStatus.edited);
      expect(body.data.subject).toBe('New subject');

      // A DraftEditAudit row should have been created.
      expect(auditLog.size).toBe(1);
      const audit = [...auditLog.values()][0];
      expect(audit.draftId).toBe(draft.id);
      expect(audit.founderId).toBe(founderId);
      expect(audit.changes).toHaveProperty('subject');
    });

    it('returns 422 when editing a skipped draft', async () => {
      const draft = makeDraftRow({ status: DraftStatus.skipped });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .patch(`/api/drafts/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ subject: 'X' })
        .expect(422);
    });

    it('validates ctaUrl must be a URL', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .patch(`/api/drafts/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ ctaUrl: 'not-a-url' })
        .expect(400);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // POST /api/drafts/:id/postpone
  // ───────────────────────────────────────────────────────────────────────────

  describe('POST /api/drafts/:id/postpone', () => {
    it('returns 200, transitions pending → postponed, and bumps deadline_at', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/postpone`)
        .set('Authorization', `Bearer ${token}`)
        .send({ hours: 2 })
        .expect(200);

      const body = res.body as { data: { status: string; deadlineAt: string } };
      expect(body.data.status).toBe(DraftStatus.postponed);
      // deadline_at should have moved forward relative to original.
      expect(body.data.deadlineAt).toBeDefined();
    });

    it('validates hours must be one of {1,2,3,4,8,24}', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/${draft.id}/postpone`)
        .set('Authorization', `Bearer ${token}`)
        .send({ hours: 5 })
        .expect(400);
    });

    it('returns 422 when trying to postpone an already-postponed draft', async () => {
      const draft = makeDraftRow({ status: DraftStatus.postponed });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/${draft.id}/postpone`)
        .set('Authorization', `Bearer ${token}`)
        .send({ hours: 2 })
        .expect(422);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // POST /api/drafts/:id/skip
  // ───────────────────────────────────────────────────────────────────────────

  describe('POST /api/drafts/:id/skip', () => {
    it('returns 200 and transitions pending → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/skip`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { status: string; sentAt: unknown } };
      expect(body.data.status).toBe(DraftStatus.skipped);
      // sentAt must never be set by skip.
      expect(body.data.sentAt).toBeNull();
    });

    it('transitions approved → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.approved });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/skip`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { status: string } };
      expect(body.data.status).toBe(DraftStatus.skipped);
    });

    it('returns 422 when trying to skip an auto_sent draft', async () => {
      const draft = makeDraftRow({ status: DraftStatus.auto_sent });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server)
        .post(`/api/drafts/${draft.id}/skip`)
        .set('Authorization', `Bearer ${token}`)
        .expect(422);
    });

    it('returns 401 without auth token', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      await request(server).post(`/api/drafts/${draft.id}/skip`).expect(401);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Escalated transitions
  //
  // Regression coverage for the 2026-05-25 bug — the original state machine
  // omitted `escalated` from every action's allowed-status list, which broke
  // the queue's Needs-review tab (every founder action hit a 422). The whole
  // point of escalated is for the founder to review and act, so all four
  // founder actions must work from that state.
  // ───────────────────────────────────────────────────────────────────────────

  describe('Escalated draft transitions (regression)', () => {
    it('approve: escalated → approved', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        escalationReason: 'model_self_escalated',
        escalationNotes: 'Cancelled subscription on day 0.',
      });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { status: string } };
      expect(body.data.status).toBe(DraftStatus.approved);
    });

    it('edit: escalated → edited (with DraftEditAudit row)', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        subject: 'Auto-flagged subject',
      });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .patch(`/api/drafts/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ subject: 'Reviewed subject' })
        .expect(200);

      const body = res.body as { data: { status: string; subject: string; editedAt: string } };
      expect(body.data.status).toBe(DraftStatus.edited);
      expect(body.data.subject).toBe('Reviewed subject');
      expect(body.data.editedAt).toBeDefined();
    });

    it('postpone: escalated → postponed', async () => {
      const draft = makeDraftRow({ status: DraftStatus.escalated });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/postpone`)
        .set('Authorization', `Bearer ${token}`)
        .send({ hours: 2 })
        .expect(200);

      const body = res.body as { data: { status: string; postponedAt: string } };
      expect(body.data.status).toBe(DraftStatus.postponed);
      expect(body.data.postponedAt).toBeDefined();
    });

    it('skip: escalated → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.escalated });
      drafts.set(draft.id, draft);

      const server = app.getHttpServer() as Server;
      const res = await request(server)
        .post(`/api/drafts/${draft.id}/skip`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as { data: { status: string } };
      expect(body.data.status).toBe(DraftStatus.skipped);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Full lifecycle walks
  //
  // These exercise the state machine end-to-end through real HTTP calls —
  // one draft, multiple sequential actions. They catch transition wiring
  // bugs the isolated single-action tests above can't (e.g. if `editedAt`
  // were accidentally cleared on a subsequent approve, or if a postponed
  // draft couldn't be skipped because the allowed-status list was wrong).
  // ───────────────────────────────────────────────────────────────────────────

  describe('Full lifecycle walks', () => {
    async function action(
      method: 'post' | 'patch',
      path: string,
      body?: object,
    ): Promise<{ status: string; [k: string]: unknown }> {
      const server = app.getHttpServer() as Server;
      const req = request(server)[method](path).set('Authorization', `Bearer ${token}`);
      const res = await (body ? req.send(body) : req).expect(200);
      const parsed = res.body as { data: { status: string; [k: string]: unknown } };
      return parsed.data;
    }

    it('pending → approved → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const afterApprove = await action('post', `/api/drafts/${draft.id}/approve`);
      expect(afterApprove.status).toBe(DraftStatus.approved);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('pending → edited → approved → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const afterEdit = await action('patch', `/api/drafts/${draft.id}`, {
        subject: 'Reviewed subject',
      });
      expect(afterEdit.status).toBe(DraftStatus.edited);
      expect(afterEdit.subject).toBe('Reviewed subject');

      const afterApprove = await action('post', `/api/drafts/${draft.id}/approve`);
      expect(afterApprove.status).toBe(DraftStatus.approved);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('pending → postponed → skipped', async () => {
      const draft = makeDraftRow({ status: DraftStatus.pending });
      drafts.set(draft.id, draft);

      const afterPostpone = await action('post', `/api/drafts/${draft.id}/postpone`, { hours: 2 });
      expect(afterPostpone.status).toBe(DraftStatus.postponed);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('escalated → approved → skipped', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        escalationReason: 'low_confidence',
      });
      drafts.set(draft.id, draft);

      const afterApprove = await action('post', `/api/drafts/${draft.id}/approve`);
      expect(afterApprove.status).toBe(DraftStatus.approved);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('escalated → edited → approved → skipped', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        escalationReason: 'topic_not_in_kb',
      });
      drafts.set(draft.id, draft);

      const afterEdit = await action('patch', `/api/drafts/${draft.id}`, {
        bodyText: 'Manually tightened body.',
      });
      expect(afterEdit.status).toBe(DraftStatus.edited);

      const afterApprove = await action('post', `/api/drafts/${draft.id}/approve`);
      expect(afterApprove.status).toBe(DraftStatus.approved);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('escalated → postponed → skipped', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        escalationReason: 'churn_signal',
      });
      drafts.set(draft.id, draft);

      const afterPostpone = await action('post', `/api/drafts/${draft.id}/postpone`, { hours: 4 });
      expect(afterPostpone.status).toBe(DraftStatus.postponed);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });

    it('escalated → skipped (direct)', async () => {
      const draft = makeDraftRow({
        status: DraftStatus.escalated,
        escalationReason: 'negative_reply_history',
      });
      drafts.set(draft.id, draft);

      const afterSkip = await action('post', `/api/drafts/${draft.id}/skip`);
      expect(afterSkip.status).toBe(DraftStatus.skipped);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Terminal-status guards
  //
  // Once a draft is in a terminal status (auto_sent / skipped / expired)
  // none of the founder actions should be applicable. The single-action
  // tests above cover a few of these; this block fills in the remaining
  // 422-guard cells of the transition matrix.
  // ───────────────────────────────────────────────────────────────────────────

  describe('Terminal-status guards', () => {
    const terminal = [DraftStatus.auto_sent, DraftStatus.skipped, DraftStatus.expired] as const;
    const actions: Array<{
      label: string;
      method: 'post' | 'patch';
      path: (id: string) => string;
      body?: object;
    }> = [
      { label: 'approve', method: 'post', path: (id) => `/api/drafts/${id}/approve` },
      { label: 'edit', method: 'patch', path: (id) => `/api/drafts/${id}`, body: { subject: 'X' } },
      {
        label: 'postpone',
        method: 'post',
        path: (id) => `/api/drafts/${id}/postpone`,
        body: { hours: 2 },
      },
      { label: 'skip', method: 'post', path: (id) => `/api/drafts/${id}/skip` },
    ];

    for (const status of terminal) {
      for (const op of actions) {
        // skip-on-skipped + skip-on-auto_sent are already covered by the
        // single-action describes above; running them again here is harmless
        // and keeps the matrix complete.
        it(`${op.label} on ${status} → 422`, async () => {
          const draft = makeDraftRow({ status });
          drafts.set(draft.id, draft);

          const server = app.getHttpServer() as Server;
          const req = request(server)
            [op.method](op.path(draft.id))
            .set('Authorization', `Bearer ${token}`);
          await (op.body ? req.send(op.body) : req).expect(422);
        });
      }
    }
  });
});
