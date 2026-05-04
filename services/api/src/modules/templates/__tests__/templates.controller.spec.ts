/**
 * TemplatesController e2e integration tests.
 *
 * Uses in-memory Map-based PrismaService mock — no real DB required.
 * All Anthropic calls and BullMQ queues are mocked.
 *
 * Routes under test:
 *   GET  /api/projects/:projectId/templates
 *   GET  /api/projects/:projectId/templates/:templateId/preview
 *   POST /api/projects/:projectId/templates/regenerate
 */

// Mock BullMQ Worker to prevent Redis connection attempts in tests (no Redis in CI/test env).
jest.mock('bullmq', () => {
  const actual = jest.requireActual<typeof import('bullmq')>('bullmq');
  class MockWorker {
    constructor() {}
    on() {
      return this;
    }
    close() {
      return Promise.resolve();
    }
  }
  return { ...actual, Worker: MockWorker };
});

// Set env vars BEFORE NestJS module imports so ConfigModule.forRoot validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['GOOGLE_CLIENT_ID'] = 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] = 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] = 'http://localhost:4730/api/auth/google/callback';
process.env['POSTMARK_ACCOUNT_TOKEN'] = 'test-postmark-token';
process.env['EMAIL_TRIAL_PARENT_DOMAIN'] = 'test.send.example.com';
process.env['EMAIL_FROM_FALLBACK'] = 'noreply@example.com';
process.env['CONFIRMATION_HMAC_SECRET'] = 'a'.repeat(32);

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { getQueueToken } from '@nestjs/bullmq';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { GoogleStrategy } from '../../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../../common/http-error.filter.js';
import { QueueName } from '../../../queues/queue-names.js';
import { BrandCaptureProcessor } from '../../brand-profile/brand-capture.processor.js';

// ── API response types ────────────────────────────────────────────────────────

interface TemplateListResponse {
  data: Array<{
    id: string;
    name: string;
    isDefault: boolean;
    brandSnapshot: Record<string, unknown>;
    slotDefaults: Record<string, unknown>;
    latestVersion: { html: string; text: string };
  }>;
}

interface TemplatePreviewResponse {
  data: { html: string; text: string };
}

interface RegenerateResponse {
  data: { jobId: string };
}

// ── Row types ─────────────────────────────────────────────────────────────────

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

interface TemplateRow {
  id: string;
  projectId: string;
  name: string;
  status: string;
  isDefault: boolean;
  brandProfileId: string | null;
  brandSnapshot: Record<string, unknown>;
  slotDefaults: Record<string, unknown>;
  mjmlSkeleton: string;
  createdAt: Date;
  updatedAt: Date;
}

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId(): string {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Stores ────────────────────────────────────────────────────────────────────

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let templateStore: Map<string, TemplateRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  templateStore = new Map();
  idCounter = 0;
}

// ── Seed helpers ──────────────────────────────────────────────────────────────

function seedFounder(overrides: Partial<FounderRow> & { email: string }): FounderRow {
  const row: FounderRow = {
    id: overrides.id ?? nextId(),
    email: overrides.email,
    passwordHash: null,
    googleSub: null,
    name: null,
    avatarUrl: null,
    status: 'active',
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  founderStore.set(row.id, row);
  return row;
}

function seedProject(
  overrides: Partial<ProjectRow> & { founderId: string; name: string; timezone: string },
): ProjectRow {
  const row: ProjectRow = {
    id: overrides.id ?? nextId(),
    founderId: overrides.founderId,
    name: overrides.name,
    timezone: overrides.timezone,
    status: 'active',
  };
  projectStore.set(row.id, row);
  return row;
}

const MOCK_TOKENS = {
  primary: '#FF5500',
  secondary: '#888',
  accent: '#AAA',
  neutral: '#EEE',
  bg: '#FFF',
  text: '#1F2937',
  font_heading: 'Inter, sans-serif',
  font_body: 'Inter, sans-serif',
  font_mono: 'monospace',
  vibe: 'minimal',
  hero_hint: 'none',
  logo_url: '',
};

const MOCK_SLOTS = {
  subjectSamples: ['Subject A', 'Subject B', 'Subject C'],
  preheader: 'Preview text here.',
  greeting: 'Hi there,',
  bodyParagraphs: ['Para one.', 'Para two.'],
  ctaText: 'Get started',
};

// Read a minimal MJML skeleton to use in tests
const MINIMAL_MJML = `<mjml><mj-body><mj-section><mj-column><mj-text>{{greeting}}</mj-text></mj-column></mj-section></mj-body></mjml>`;

function seedTemplate(overrides: Partial<TemplateRow> & { projectId: string }): TemplateRow {
  const row: TemplateRow = {
    id: overrides.id ?? nextId(),
    projectId: overrides.projectId,
    name: overrides.name ?? 'minimal-minimal-v1',
    status: 'active',
    isDefault: overrides.isDefault ?? false,
    brandProfileId: null,
    brandSnapshot: overrides.brandSnapshot ?? MOCK_TOKENS,
    slotDefaults: overrides.slotDefaults ?? MOCK_SLOTS,
    mjmlSkeleton: overrides.mjmlSkeleton ?? MINIMAL_MJML,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  templateStore.set(row.id, row);
  return row;
}

// ── Mock PrismaService ────────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),

    founder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; email?: string; googleSub?: string } }) => {
          for (const row of founderStore.values()) {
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
        const row = seedFounder({ email: data.email!, ...data });
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    project: {
      findFirst: jest.fn(({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of projectStore.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    template: {
      findMany: jest.fn(({ where }: { where: { projectId: string } }) => {
        const results = Array.from(templateStore.values()).filter(
          (t) => t.projectId === where.projectId,
        );
        return Promise.resolve(results);
      }),
      findFirst: jest.fn(({ where }: { where: { id: string; projectId: string } }) => {
        for (const row of templateStore.values()) {
          if (row.id === where.id && row.projectId === where.projectId) {
            return Promise.resolve(row);
          }
        }
        return Promise.resolve(null);
      }),
      count: jest.fn(() => Promise.resolve(0)),
      create: jest.fn(({ data }: { data: Partial<TemplateRow> & { projectId: string } }) => {
        const row = seedTemplate({ ...data, projectId: data.projectId });
        return Promise.resolve(row);
      }),
      deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },

    brandProfile: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },

    productFacts: {
      findUnique: jest.fn(() => Promise.resolve(null)),
    },

    agentAction: {
      create: jest.fn(() => Promise.resolve({ id: nextId() })),
    },

    // Other models referenced by AppModule
    apiKey: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    keyAction: { findMany: jest.fn().mockResolvedValue([]) },
    trackedUser: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    event: { groupBy: jest.fn().mockResolvedValue([]) },
    draft: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    setting: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },

    $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      return fn({
        template: {
          create: jest.fn(({ data }: { data: Partial<TemplateRow> & { projectId: string } }) => {
            const row = seedTemplate({ ...data, projectId: data.projectId });
            return Promise.resolve(row);
          }),
          deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
        },
        agentAction: {
          create: jest.fn(() => Promise.resolve({ id: nextId() })),
        },
      });
    }),
  };
}

// ── Mock GoogleStrategy ───────────────────────────────────────────────────────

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

  authenticate(req: import('express').Request) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-1', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('Templates (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let mockQueue: { add: jest.Mock };
  let jwtService: JwtService;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    mockQueue = { add: jest.fn().mockResolvedValue({ id: 'job-test-1' }) };

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(getQueueToken(QueueName.TemplatePregenerate))
      .useValue(mockQueue)
      .overrideProvider(BrandCaptureProcessor)
      .useValue({ process: jest.fn() })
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
    jest.clearAllMocks();

    // Re-wire store-based lookups after reset
    mockPrisma.project.findFirst.mockImplementation(
      ({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of projectStore.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve(row);
        }
        return Promise.resolve(null);
      },
    );
    mockPrisma.founder.findUnique.mockImplementation(
      ({ where }: { where: { id?: string; email?: string } }) => {
        for (const row of founderStore.values()) {
          if (where.id && row.id === where.id) return Promise.resolve(row);
          if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
            return Promise.resolve(row);
        }
        return Promise.resolve(null);
      },
    );
    mockPrisma.template.findMany.mockImplementation(
      ({ where }: { where: { projectId: string } }) => {
        const results = Array.from(templateStore.values()).filter(
          (t) => t.projectId === where.projectId,
        );
        return Promise.resolve(results);
      },
    );
    mockPrisma.template.findFirst.mockImplementation(
      ({ where }: { where: { id: string; projectId: string } }) => {
        for (const row of templateStore.values()) {
          if (row.id === where.id && row.projectId === where.projectId) {
            return Promise.resolve(row);
          }
        }
        return Promise.resolve(null);
      },
    );
    mockQueue.add.mockResolvedValue({ id: 'job-test-1' });
  });

  // ── GET /api/projects/:projectId/templates ────────────────────────────────

  describe('GET /api/projects/:projectId/templates', () => {
    it('returns 401 without JWT', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      const res = await request(server).get(`/api/projects/${project.id}/templates`).expect(401);

      expect(res.status).toBe(401);
    });

    it('returns 404 when project belongs to another founder', async () => {
      const founder1 = seedFounder({ email: 'f1@test.com' });
      const founder2 = seedFounder({ email: 'f2@test.com' });
      const project = seedProject({ founderId: founder1.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder2.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/templates`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(res.status).toBe(404);
    });

    it('returns empty array when no templates exist', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/templates`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as TemplateListResponse;
      expect(body.data).toEqual([]);
    });

    it('returns templates with preview data when templates exist', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      seedTemplate({
        projectId: project.id,
        name: 'minimal-minimal-v1',
        isDefault: true,
        brandSnapshot: MOCK_TOKENS,
        slotDefaults: MOCK_SLOTS,
      });

      seedTemplate({
        projectId: project.id,
        name: 'plain-plain-v1',
        isDefault: false,
        brandSnapshot: MOCK_TOKENS,
        slotDefaults: MOCK_SLOTS,
      });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/templates`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as TemplateListResponse;
      expect(body.data).toHaveLength(2);
      expect(body.data[0]).toHaveProperty('id');
      expect(body.data[0]).toHaveProperty('name');
      expect(body.data[0]).toHaveProperty('isDefault');
      expect(body.data[0]).toHaveProperty('latestVersion');
    });
  });

  // ── GET /api/projects/:projectId/templates/:templateId/preview ────────────

  describe('GET /api/projects/:projectId/templates/:templateId/preview', () => {
    it('returns 404 for unknown template', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const fakeId = '00000000-0000-4000-8000-000000000099';
      const res = await request(server)
        .get(`/api/projects/${project.id}/templates/${fakeId}/preview`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(res.status).toBe(404);
    });

    it('returns { data: { html, text } } for a valid template', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const tmpl = seedTemplate({
        projectId: project.id,
        name: 'minimal-minimal-v1',
        isDefault: true,
        brandSnapshot: MOCK_TOKENS,
        slotDefaults: MOCK_SLOTS,
        mjmlSkeleton: MINIMAL_MJML,
      });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/templates/${tmpl.id}/preview`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as TemplatePreviewResponse;
      expect(body.data).toHaveProperty('html');
      expect(body.data).toHaveProperty('text');
    });

    it('returns 404 when templateId belongs to a different project (cross-project isolation)', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project1 = seedProject({ founderId: founder.id, name: 'P1', timezone: 'UTC' });
      const project2 = seedProject({ founderId: founder.id, name: 'P2', timezone: 'UTC' });

      const tmpl = seedTemplate({
        projectId: project2.id,
        name: 'minimal-minimal-v1',
        isDefault: false,
        brandSnapshot: MOCK_TOKENS,
        slotDefaults: MOCK_SLOTS,
      });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      // Request template from project2 via project1's endpoint
      const res = await request(server)
        .get(`/api/projects/${project1.id}/templates/${tmpl.id}/preview`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(res.status).toBe(404);
    });
  });

  // ── POST /api/projects/:projectId/templates/regenerate ────────────────────

  describe('POST /api/projects/:projectId/templates/regenerate', () => {
    it('returns 401 without JWT', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server).post(`/api/projects/${project.id}/templates/regenerate`).expect(401);
    });

    it('enqueues Template-Pregenerate job and returns 202 with jobId', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${project.id}/templates/regenerate`)
        .set('Authorization', `Bearer ${token}`)
        .expect(202);

      const body = res.body as RegenerateResponse;
      expect(body.data).toHaveProperty('jobId');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'template-pregenerate',
        expect.objectContaining({ projectId: project.id, triggeredBy: 'manual_regen' }),
        expect.any(Object),
      );
    });

    it('returns 404 for a project owned by another founder', async () => {
      const founder1 = seedFounder({ email: 'f1@test.com' });
      const founder2 = seedFounder({ email: 'f2@test.com' });
      const project = seedProject({ founderId: founder1.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder2.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/templates/regenerate`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });
});
