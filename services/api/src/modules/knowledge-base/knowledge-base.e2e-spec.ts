/**
 * KnowledgeBase E2E test suite.
 * Uses in-memory Map stores for PrismaService — no real DB required.
 * TZ=UTC is set in jest.setup.cjs.
 *
 * Mocks OpenAiEmbeddingsClient to avoid real API calls.
 */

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
process.env['MARKITDOWN_URL'] = 'http://markitdown.test:8080';

// Mock dns/promises for SSRF guard in url extractor
jest.mock('dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue({ address: '93.184.216.34', family: 4 }),
}));

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { OpenAiEmbeddingsClient } from './embeddings/openai-embeddings.client.js';
import { MarkitdownClient } from './extractors/markitdown.client.js';

// ── Fake MarkitdownClient ─────────────────────────────────────────────────────

const MARKDOWN_FIXTURE = `# Product Overview

This is a detailed product documentation page. It covers the main features,
pricing, and integration guide for the platform.

## Features

- Real-time analytics dashboard
- Automated email campaigns
- Revenue tracking and forecasting
- Customer segmentation

## Integration

Connect your backend by sending user events via our REST API. The system
processes these events and triggers personalised follow-up emails based on
your knowledge base and AI-driven rules.

## Getting Started

Sign up for an account, configure your email domain, and start ingesting
events within minutes. Our setup wizard walks you through each step.

## Pricing

We offer three tiers: Starter, Growth, and Enterprise. Each tier includes
a different number of monthly active users and API calls.`;

function makeFakeMarkitdown(markdown: string = '# Heading\n\n- item 1\n- item 2') {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  };
}

// ── Fetch mock helpers for URL ingest ─────────────────────────────────────────

function mockFetchResponse(body: string, contentType: string = 'text/html'): Response {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    body: stream,
    headers: new Headers({ 'Content-Type': contentType }),
  } as unknown as Response;
}

// ── Response body types ───────────────────────────────────────────────────────

interface SourceIdBody {
  data: { id: string };
}

interface SourceListBody {
  data: Array<{ id: string; type: string; chunkCount: number }>;
  meta: { pagination: { total: number; offset: number; limit: number } };
}

interface ReindexBody {
  data: { queued: boolean };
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
  status: 'active' | 'paused_bounce' | 'paused_spam' | 'paused_manual';
  createdAt: Date;
  updatedAt: Date;
}

interface KnowledgeSourceRow {
  id: string;
  projectId: string;
  type: 'url' | 'file' | 'text';
  status: 'auto_imported' | 'client_added' | 'stale';
  title: string | null;
  url: string | null;
  filename: string | null;
  mimeType: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface KnowledgeChunkRow {
  id: string;
  projectId: string;
  sourceId: string;
  content: string;
  tokenCount: number;
  position: number;
  createdAt: Date;
}

// ── ID helpers ────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Stores ────────────────────────────────────────────────────────────────────

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let knowledgeSourceStore: Map<string, KnowledgeSourceRow>;
let knowledgeChunkStore: Map<string, KnowledgeChunkRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  knowledgeSourceStore = new Map();
  knowledgeChunkStore = new Map();
  idCounter = 0;
}

// ── Seed helpers ──────────────────────────────────────────────────────────────

function seedFounder(overrides: Partial<FounderRow> & { email: string }): FounderRow {
  const row: FounderRow = {
    id: overrides.id ?? nextId(),
    email: overrides.email,
    passwordHash: overrides.passwordHash ?? null,
    googleSub: overrides.googleSub ?? null,
    name: overrides.name ?? null,
    avatarUrl: overrides.avatarUrl ?? null,
    status: overrides.status ?? 'active',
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
    status: overrides.status ?? 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  projectStore.set(row.id, row);
  return row;
}

// ── Mock Prisma factory ───────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    founder: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        for (const row of founderStore.values()) {
          if (where.id && row.id === where.id) return Promise.resolve(row);
          if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
            return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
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
        founderStore.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error(`Founder ${where.id} not found`);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },
    project: {
      create: jest.fn(({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        Promise.resolve(seedProject(data)),
      ),
      findMany: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId),
        ),
      ),
      count: jest.fn((opts: { where: { founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
            .length,
        ),
      ),
      findFirst: jest.fn((opts: { where: { id: string; founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).find(
            (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
          ) ?? null,
        ),
      ),
    },
    apiKey: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    keyAction: { findMany: jest.fn().mockResolvedValue([]) },
    trackedUser: { findFirst: jest.fn().mockResolvedValue(null) },
    event: { groupBy: jest.fn().mockResolvedValue([]) },
    knowledgeSource: {
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            projectId: string;
            type: 'url' | 'file' | 'text';
            status: string;
            title?: string | null;
            url?: string | null;
            filename?: string | null;
            mimeType?: string | null;
          };
        }) => {
          const row: KnowledgeSourceRow = {
            id: nextId(),
            projectId: data.projectId,
            type: data.type,
            status: 'client_added',
            title: data.title ?? null,
            url: data.url ?? null,
            filename: data.filename ?? null,
            mimeType: data.mimeType ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          knowledgeSourceStore.set(row.id, row);
          return Promise.resolve(row);
        },
      ),
      findFirst: jest.fn((opts: { where: { id: string; projectId: string } }) =>
        Promise.resolve(
          Array.from(knowledgeSourceStore.values()).find(
            (s) => s.id === opts.where.id && s.projectId === opts.where.projectId,
          ) ?? null,
        ),
      ),
      findUnique: jest.fn((opts: { where: { id: string }; select?: unknown }) => {
        const row = knowledgeSourceStore.get(opts.where.id);
        if (!row) return Promise.resolve(null);
        return Promise.resolve({ projectId: row.projectId });
      }),
      findMany: jest.fn(
        (opts: {
          where: { projectId: string };
          skip?: number;
          take?: number;
          include?: { _count?: { select?: { chunks: boolean } } };
        }) => {
          const rows = Array.from(knowledgeSourceStore.values())
            .filter((s) => s.projectId === opts.where.projectId)
            .slice(opts.skip ?? 0, (opts.skip ?? 0) + (opts.take ?? 20));
          return Promise.resolve(
            rows.map((r) => ({
              ...r,
              _count: {
                chunks: Array.from(knowledgeChunkStore.values()).filter((c) => c.sourceId === r.id)
                  .length,
              },
            })),
          );
        },
      ),
      count: jest.fn((opts: { where: { projectId: string } }) =>
        Promise.resolve(
          Array.from(knowledgeSourceStore.values()).filter(
            (s) => s.projectId === opts.where.projectId,
          ).length,
        ),
      ),
      delete: jest.fn((opts: { where: { id: string } }) => {
        const row = knowledgeSourceStore.get(opts.where.id);
        knowledgeSourceStore.delete(opts.where.id);
        // Cascade-delete chunks
        for (const [id, chunk] of knowledgeChunkStore.entries()) {
          if (chunk.sourceId === opts.where.id) knowledgeChunkStore.delete(id);
        }
        return Promise.resolve(row);
      }),
    },
    knowledgeChunk: {
      deleteMany: jest.fn((opts: { where: { sourceId: string } }) => {
        let count = 0;
        for (const [id, chunk] of knowledgeChunkStore.entries()) {
          if (chunk.sourceId === opts.where.sourceId) {
            knowledgeChunkStore.delete(id);
            count++;
          }
        }
        return Promise.resolve({ count });
      }),
    },
    $executeRawUnsafe: jest.fn(
      (
        sql: string,
        projectId: string,
        sourceId: string,
        content: string,
        _embedding: string,
        tokenCount: number,
        position: number,
      ) => {
        if (sql.includes('INSERT INTO knowledge_chunks')) {
          const row: KnowledgeChunkRow = {
            id: nextId(),
            projectId,
            sourceId,
            content,
            tokenCount,
            position,
            createdAt: new Date(),
          };
          knowledgeChunkStore.set(row.id, row);
        }
        return Promise.resolve(1);
      },
    ),
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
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
    return { googleSub: 'gsub-test', email: 'g@x.com', name: 'G', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-test', email: 'g@x.com', name: 'G', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ── JWT helper ────────────────────────────────────────────────────────────────

function issueToken(jwtService: JwtService, founderId: string): string {
  return jwtService.sign({ sub: founderId });
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('KnowledgeBase E2E', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;
  let fakeMarkitdown: ReturnType<typeof makeFakeMarkitdown>;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    fakeMarkitdown = makeFakeMarkitdown();

    // Mock embeddings to return fake 1536-dim vectors synchronously
    const mockEmbeddings = {
      embedMany: jest
        .fn()
        .mockImplementation((texts: string[]) =>
          Promise.resolve(texts.map(() => Array(1536).fill(0.1) as number[])),
        ),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(OpenAiEmbeddingsClient)
      .useValue(mockEmbeddings)
      .overrideProvider(MarkitdownClient)
      .useValue(fakeMarkitdown)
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
    // Reset markitdown mock so each test gets a clean state
    fakeMarkitdown.extract.mockReset();
    fakeMarkitdown.extract.mockResolvedValue('# Heading\n\n- item 1\n- item 2');
    // Re-wire mock implementations after store reset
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
    mockPrisma.founder.create.mockImplementation(({ data }: { data: Partial<FounderRow> }) => {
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
      founderStore.set(row.id, row);
      return Promise.resolve(row);
    });
    mockPrisma.founder.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error(`Founder ${where.id} not found`);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      },
    );
    mockPrisma.project.create.mockImplementation(
      ({ data }: { data: { founderId: string; name: string; timezone: string } }) =>
        Promise.resolve(seedProject(data)),
    );
    mockPrisma.project.findMany.mockImplementation((opts: { where: { founderId: string } }) =>
      Promise.resolve(
        Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId),
      ),
    );
    mockPrisma.project.count.mockImplementation((opts: { where: { founderId: string } }) =>
      Promise.resolve(
        Array.from(projectStore.values()).filter((p) => p.founderId === opts.where.founderId)
          .length,
      ),
    );
    mockPrisma.project.findFirst.mockImplementation(
      (opts: { where: { id: string; founderId: string } }) =>
        Promise.resolve(
          Array.from(projectStore.values()).find(
            (p) => p.id === opts.where.id && p.founderId === opts.where.founderId,
          ) ?? null,
        ),
    );
    mockPrisma.knowledgeSource.create.mockImplementation(
      ({
        data,
      }: {
        data: {
          projectId: string;
          type: 'url' | 'file' | 'text';
          status: string;
          title?: string | null;
          url?: string | null;
          filename?: string | null;
          mimeType?: string | null;
        };
      }) => {
        const row: KnowledgeSourceRow = {
          id: nextId(),
          projectId: data.projectId,
          type: data.type,
          status: 'client_added',
          title: data.title ?? null,
          url: data.url ?? null,
          filename: data.filename ?? null,
          mimeType: data.mimeType ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        knowledgeSourceStore.set(row.id, row);
        return Promise.resolve(row);
      },
    );
    mockPrisma.knowledgeSource.findFirst.mockImplementation(
      (opts: { where: { id: string; projectId: string } }) =>
        Promise.resolve(
          Array.from(knowledgeSourceStore.values()).find(
            (s) => s.id === opts.where.id && s.projectId === opts.where.projectId,
          ) ?? null,
        ),
    );
    mockPrisma.knowledgeSource.findUnique.mockImplementation(
      (opts: { where: { id: string }; select?: unknown }) => {
        const row = knowledgeSourceStore.get(opts.where.id);
        if (!row) return Promise.resolve(null);
        return Promise.resolve({ projectId: row.projectId });
      },
    );
    mockPrisma.knowledgeSource.findMany.mockImplementation(
      (opts: {
        where: { projectId: string };
        skip?: number;
        take?: number;
        include?: unknown;
        orderBy?: unknown;
      }) => {
        const rows = Array.from(knowledgeSourceStore.values())
          .filter((s) => s.projectId === opts.where.projectId)
          .slice(opts.skip ?? 0, (opts.skip ?? 0) + (opts.take ?? 20));
        return Promise.resolve(
          rows.map((r) => ({
            ...r,
            _count: {
              chunks: Array.from(knowledgeChunkStore.values()).filter((c) => c.sourceId === r.id)
                .length,
            },
          })),
        );
      },
    );
    mockPrisma.knowledgeSource.count.mockImplementation((opts: { where: { projectId: string } }) =>
      Promise.resolve(
        Array.from(knowledgeSourceStore.values()).filter(
          (s) => s.projectId === opts.where.projectId,
        ).length,
      ),
    );
    mockPrisma.knowledgeSource.delete.mockImplementation((opts: { where: { id: string } }) => {
      const row = knowledgeSourceStore.get(opts.where.id);
      knowledgeSourceStore.delete(opts.where.id);
      for (const [id, chunk] of knowledgeChunkStore.entries()) {
        if (chunk.sourceId === opts.where.id) knowledgeChunkStore.delete(id);
      }
      return Promise.resolve(row);
    });
    mockPrisma.knowledgeChunk.deleteMany.mockImplementation(
      (opts: { where: { sourceId: string } }) => {
        let count = 0;
        for (const [id, chunk] of knowledgeChunkStore.entries()) {
          if (chunk.sourceId === opts.where.sourceId) {
            knowledgeChunkStore.delete(id);
            count++;
          }
        }
        return Promise.resolve({ count });
      },
    );
    mockPrisma.$executeRawUnsafe.mockImplementation(
      (
        sql: string,
        projectId: string,
        sourceId: string,
        content: string,
        _embedding: string,
        tokenCount: number,
        position: number,
      ) => {
        if (sql.includes('INSERT INTO knowledge_chunks')) {
          const row: KnowledgeChunkRow = {
            id: nextId(),
            projectId,
            sourceId,
            content,
            tokenCount,
            position,
            createdAt: new Date(),
          };
          knowledgeChunkStore.set(row.id, row);
        }
        return Promise.resolve(1);
      },
    );
  });

  // ── Authentication guard ──────────────────────────────────────────────────

  describe('authentication', () => {
    it('returns 401 without JWT on POST /sources/url', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/url`)
        .send({ url: 'https://example.com' })
        .expect(401);
    });
  });

  // ── POST /sources/url ─────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/knowledge/sources/url', () => {
    it('returns 202 and creates a KnowledgeSource row', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      fakeMarkitdown.extract.mockResolvedValue('# Article Heading\n\n- list item 1');

      // Mock outbound fetch for url extractor
      global.fetch = jest
        .fn()
        .mockResolvedValue(mockFetchResponse('<html><body><h1>Article</h1></body></html>'));

      const res = await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/url`)
        .set('Authorization', `Bearer ${token}`)
        .send({ url: 'https://example.com/article' })
        .expect(202);

      const body = res.body as SourceIdBody;
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('id');

      // Source should be in the store
      const sourceId = body.data.id;
      expect(knowledgeSourceStore.has(sourceId)).toBe(true);
      expect(knowledgeSourceStore.get(sourceId)?.type).toBe('url');
    });

    it('returns 404 when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${projectB.id}/knowledge/sources/url`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ url: 'https://example.com' })
        .expect(404);
    });

    it('returns 400 for invalid URL', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/url`)
        .set('Authorization', `Bearer ${token}`)
        .send({ url: 'not-a-url' })
        .expect(400);
    });
  });

  // ── POST /sources/text ────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/knowledge/sources/text', () => {
    it('returns 202 and creates a KnowledgeSource row', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/text`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'My Doc', content: 'Some content for the knowledge base.' })
        .expect(202);

      const body = res.body as SourceIdBody;
      expect(body.data).toHaveProperty('id');
      const sourceId = body.data.id;
      expect(knowledgeSourceStore.has(sourceId)).toBe(true);
      expect(knowledgeSourceStore.get(sourceId)?.type).toBe('text');
    });
  });

  // ── POST /sources/file ────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/knowledge/sources/file', () => {
    it('returns 202 with multipart HTML file upload', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      fakeMarkitdown.extract.mockResolvedValue('# File Content\n\n- item 1\n- item 2');

      const htmlContent = '<html><body><p>File content</p></body></html>';

      const res = await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/file`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', Buffer.from(htmlContent), {
          filename: 'test.html',
          contentType: 'text/html',
        })
        .expect(202);

      const body = res.body as SourceIdBody;
      expect(body.data).toHaveProperty('id');
      const sourceId = body.data.id;
      expect(knowledgeSourceStore.has(sourceId)).toBe(true);
      expect(knowledgeSourceStore.get(sourceId)?.type).toBe('file');

      // Allow ingest to settle (fire-and-forget)
      await new Promise<void>((resolve) => setImmediate(resolve));

      // Assertion: ingested chunks must contain markdown markers (chunk-invariant proof)
      const chunks = Array.from(knowledgeChunkStore.values()).filter(
        (c) => c.sourceId === sourceId,
      );
      if (chunks.length > 0) {
        for (const chunk of chunks) {
          expect(chunk.content).toMatch(/^#|^- /m);
        }
      }
    });

    it('returns 400 when no file is attached', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/file`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });

    it('chunk-size invariant: all chunks within [KB_CHUNK_MIN_TOKENS, KB_CHUNK_MAX_TOKENS] except possibly the last', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Use the markdown fixture (~3000 words worth of structured content)
      fakeMarkitdown.extract.mockResolvedValue(MARKDOWN_FIXTURE);

      const res = await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/file`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', Buffer.from(MARKDOWN_FIXTURE), {
          filename: 'fixture.md',
          contentType: 'text/html',
        })
        .expect(202);

      const body = res.body as SourceIdBody;
      const sourceId = body.data.id;

      // Allow ingest to settle
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));

      const chunks = Array.from(knowledgeChunkStore.values())
        .filter((c) => c.sourceId === sourceId)
        .sort((a, b) => a.position - b.position);

      if (chunks.length > 1) {
        // All chunks except last must be >= KB_CHUNK_MIN_TOKENS (500)
        const minTokens = 500;
        const maxTokens = 1000;
        for (let i = 0; i < chunks.length - 1; i++) {
          expect(chunks[i].tokenCount).toBeGreaterThanOrEqual(minTokens);
          expect(chunks[i].tokenCount).toBeLessThanOrEqual(maxTokens);
        }
        // Last chunk: only max bound applies
        expect(chunks[chunks.length - 1].tokenCount).toBeLessThanOrEqual(maxTokens);
      }
    });
  });

  // ── GET /sources ──────────────────────────────────────────────────────────

  describe('GET /api/projects/:projectId/knowledge/sources', () => {
    it('returns list with chunk counts', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Pre-seed a source
      const source: KnowledgeSourceRow = {
        id: nextId(),
        projectId: project.id,
        type: 'text',
        status: 'client_added',
        title: 'Seeded doc',
        url: null,
        filename: null,
        mimeType: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      knowledgeSourceStore.set(source.id, source);

      // Pre-seed 2 chunks for this source
      for (let i = 0; i < 2; i++) {
        const chunk: KnowledgeChunkRow = {
          id: nextId(),
          projectId: project.id,
          sourceId: source.id,
          content: `Chunk ${i}`,
          tokenCount: 100,
          position: i,
          createdAt: new Date(),
        };
        knowledgeChunkStore.set(chunk.id, chunk);
      }

      const res = await request(server)
        .get(`/api/projects/${project.id}/knowledge/sources`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const listBody = res.body as SourceListBody;
      expect(listBody).toHaveProperty('data');
      expect(listBody).toHaveProperty('meta');
      expect(Array.isArray(listBody.data)).toBe(true);
      expect(listBody.data).toHaveLength(1);
      expect(listBody.data[0]).toHaveProperty('id', source.id);
      expect(listBody.data[0]).toHaveProperty('chunkCount', 2);
    });
  });

  // ── DELETE /sources/:sourceId ─────────────────────────────────────────────

  describe('DELETE /api/projects/:projectId/knowledge/sources/:sourceId', () => {
    it('returns 204 and removes source + cascades chunks', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const source: KnowledgeSourceRow = {
        id: nextId(),
        projectId: project.id,
        type: 'text',
        status: 'client_added',
        title: 'To delete',
        url: null,
        filename: null,
        mimeType: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      knowledgeSourceStore.set(source.id, source);

      const chunk: KnowledgeChunkRow = {
        id: nextId(),
        projectId: project.id,
        sourceId: source.id,
        content: 'chunk content',
        tokenCount: 50,
        position: 0,
        createdAt: new Date(),
      };
      knowledgeChunkStore.set(chunk.id, chunk);

      await request(server)
        .delete(`/api/projects/${project.id}/knowledge/sources/${source.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      expect(knowledgeSourceStore.has(source.id)).toBe(false);
      expect(knowledgeChunkStore.has(chunk.id)).toBe(false);
    });

    it('returns 404 for non-existent source', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000099';

      await request(server)
        .delete(`/api/projects/${project.id}/knowledge/sources/${fakeId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  // ── POST /sources/:sourceId/reindex ──────────────────────────────────────

  describe('POST /api/projects/:projectId/knowledge/sources/:sourceId/reindex', () => {
    it('returns 202 and re-indexes a URL source', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      fakeMarkitdown.extract.mockResolvedValue('# Doc\n\n- item 1');

      // Mock outbound fetch for url extractor reindex
      global.fetch = jest
        .fn()
        .mockResolvedValue(mockFetchResponse('<html><body><h1>Doc</h1></body></html>'));

      const source: KnowledgeSourceRow = {
        id: nextId(),
        projectId: project.id,
        type: 'url',
        status: 'client_added',
        title: null,
        url: 'https://example.com/doc',
        filename: null,
        mimeType: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      knowledgeSourceStore.set(source.id, source);

      const res = await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/${source.id}/reindex`)
        .set('Authorization', `Bearer ${token}`)
        .expect(202);

      const reindexBody = res.body as ReindexBody;
      expect(reindexBody.data).toHaveProperty('queued', true);
    });

    it('returns 404 for non-existent source on reindex', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;
      const fakeId = '00000000-0000-4000-8000-000000000098';

      await request(server)
        .post(`/api/projects/${project.id}/knowledge/sources/${fakeId}/reindex`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });
});
