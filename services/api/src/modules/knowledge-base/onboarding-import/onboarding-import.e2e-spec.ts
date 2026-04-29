/**
 * OnboardingImport E2E test suite.
 * Uses in-memory Map stores for PrismaService — no real DB required.
 * Mocks Claude SDK and outbound HTTP.
 * TZ=UTC set by jest.setup.cjs.
 *
 * Pattern mirrors knowledge-base.e2e-spec.ts.
 */

// Set env vars BEFORE NestJS module imports.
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

// Mock dns/promises for SSRF guard in url extractor.
jest.mock('dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue({ address: '93.184.216.34', family: 4 }),
}));

// Mock @anthropic-ai/sdk to avoid real API calls.
const mockMessagesCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    messages: { create: mockMessagesCreate },
  })),
}));

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { GoogleStrategy } from '../../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../../common/http-error.filter.js';
import { OpenAiEmbeddingsClient } from '../embeddings/openai-embeddings.client.js';
import { MarkitdownClient } from '../extractors/markitdown.client.js';

// ── Fake MarkitdownClient ─────────────────────────────────────────────────────

function makeFakeMarkitdown(markdown: string = '# Heading\n\n- item 1\n- item 2') {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  };
}

// ── Row types ──────────────────────────────────────────────────────────────────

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

interface ProductFactsRow {
  id: string;
  projectId: string;
  facts: Record<string, unknown>;
  lastEditedAt: Date;
}

// ── HTTP response body types ───────────────────────────────────────────────────

interface AutoImportResponseBody {
  data: {
    product_name: string;
    value_prop: string;
    tariffs: Array<{ name: string; price?: string; summary: string }>;
    features: Array<{ name: string; summary: string }>;
  };
  meta: {
    productFactsId: string;
    sourceIds: string[];
  };
}

interface UpdateProductFactsResponseBody {
  data: {
    product_name: string;
    value_prop: string;
    tariffs: Array<{ name: string; price?: string; summary: string }>;
    features: Array<{ name: string; summary: string }>;
  };
}

// ── ID helpers ─────────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId() {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ── Stores ─────────────────────────────────────────────────────────────────────

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let knowledgeSourceStore: Map<string, KnowledgeSourceRow>;
let knowledgeChunkStore: Map<string, KnowledgeChunkRow>;
let productFactsStore: Map<string, ProductFactsRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  knowledgeSourceStore = new Map();
  knowledgeChunkStore = new Map();
  productFactsStore = new Map();
  idCounter = 0;
}

// ── Seed helpers ───────────────────────────────────────────────────────────────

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

// ── Claude response fixture ────────────────────────────────────────────────────

const CLAUDE_EXTRACTION = {
  product_name: 'Acme SaaS',
  value_prop: 'The best tool for automating revenue',
  tariffs: [{ name: 'Starter', price: '$9/month', summary: 'Good for small teams' }],
  features: [{ name: 'Auto emails', summary: 'Send emails automatically' }],
};

function makeMockClaudeResponse() {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [
      {
        type: 'tool_use',
        id: 'tu_01',
        name: 'extract_product_info',
        input: CLAUDE_EXTRACTION,
      },
    ],
    usage: { input_tokens: 100, output_tokens: 200 },
  };
}

// ── Mock Prisma factory ────────────────────────────────────────────────────────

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
            status: (data.status as KnowledgeSourceRow['status']) ?? 'client_added',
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
    productFacts: {
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { projectId: string };
          create: { projectId: string; facts: Record<string, unknown>; lastEditedAt: Date };
          update: { facts: Record<string, unknown>; lastEditedAt: Date };
        }) => {
          const existing = Array.from(productFactsStore.values()).find(
            (r) => r.projectId === where.projectId,
          );
          if (existing) {
            const updated = { ...existing, ...update };
            productFactsStore.set(existing.id, updated);
            return Promise.resolve(updated);
          }
          const row: ProductFactsRow = {
            id: nextId(),
            projectId: create.projectId,
            facts: create.facts,
            lastEditedAt: create.lastEditedAt,
          };
          productFactsStore.set(row.id, row);
          return Promise.resolve(row);
        },
      ),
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

// ── Mock GoogleStrategy ────────────────────────────────────────────────────────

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

// ── HTML mock helpers ──────────────────────────────────────────────────────────

function makeFetchResponse(html: string): Response {
  const bytes = new TextEncoder().encode(html);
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
    headers: new Headers({ 'Content-Type': 'text/html' }),
  } as unknown as Response;
}

function makeNotFoundResponse(): Response {
  return {
    ok: false,
    status: 404,
    statusText: 'Not Found',
    body: null,
  } as unknown as Response;
}

// ── JWT helper ─────────────────────────────────────────────────────────────────

function issueToken(jwtService: JwtService, founderId: string): string {
  return jwtService.sign({ sub: founderId });
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('OnboardingImport E2E', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;
  let fakeMarkitdown: ReturnType<typeof makeFakeMarkitdown>;

  beforeAll(async () => {
    resetStores();
    mockPrisma = makeMockPrisma();
    fakeMarkitdown = makeFakeMarkitdown();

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
    mockMessagesCreate.mockReset();
    // Reset markitdown mock
    fakeMarkitdown.extract.mockReset();
    fakeMarkitdown.extract.mockResolvedValue('# Heading\n\n- item 1\n- item 2');
    // Re-wire implementations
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
          status: (data.status as KnowledgeSourceRow['status']) ?? 'client_added',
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
    mockPrisma.knowledgeSource.findUnique.mockImplementation(
      (opts: { where: { id: string }; select?: unknown }) => {
        const row = knowledgeSourceStore.get(opts.where.id);
        if (!row) return Promise.resolve(null);
        return Promise.resolve({ projectId: row.projectId });
      },
    );
    mockPrisma.productFacts.upsert.mockImplementation(
      ({
        where,
        create,
        update,
      }: {
        where: { projectId: string };
        create: { projectId: string; facts: Record<string, unknown>; lastEditedAt: Date };
        update: { facts: Record<string, unknown>; lastEditedAt: Date };
      }) => {
        const existing = Array.from(productFactsStore.values()).find(
          (r) => r.projectId === where.projectId,
        );
        if (existing) {
          const updated = { ...existing, ...update };
          productFactsStore.set(existing.id, updated);
          return Promise.resolve(updated);
        }
        const row: ProductFactsRow = {
          id: nextId(),
          projectId: create.projectId,
          facts: create.facts,
          lastEditedAt: create.lastEditedAt,
        };
        productFactsStore.set(row.id, row);
        return Promise.resolve(row);
      },
    );
  });

  // ── Authentication guard ────────────────────────────────────────────────────

  describe('authentication', () => {
    it('returns 401 without JWT on POST /auto-import', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/onboarding/auto-import`)
        .send({ homepageUrl: 'https://acme.example.com' })
        .expect(401);
    });
  });

  // ── POST /auto-import ───────────────────────────────────────────────────────

  describe('POST /api/projects/:projectId/onboarding/auto-import', () => {
    it('returns 200 with extraction data, seeds KB sources and product-facts row', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Mock markitdown to return markdown for homepage and pricing
      fakeMarkitdown.extract
        .mockResolvedValueOnce('# Acme SaaS\n\n- Main product feature')
        .mockResolvedValueOnce('# Pricing\n\n- Starter $9/mo');

      // Mock outbound HTTP for homepage + pricing page
      const homepageHtml = '<html><body><h1>Acme SaaS</h1></body></html>';
      const pricingHtml = '<html><body><p>Starter $9/mo</p></body></html>';
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(makeFetchResponse(homepageHtml))
        .mockResolvedValueOnce(makeFetchResponse(pricingHtml));

      // Mock Claude response
      mockMessagesCreate.mockResolvedValueOnce(makeMockClaudeResponse());

      const res = await request(server)
        .post(`/api/projects/${project.id}/onboarding/auto-import`)
        .set('Authorization', `Bearer ${token}`)
        .send({ homepageUrl: 'https://acme.example.com' })
        .expect(200);

      const body = res.body as AutoImportResponseBody;
      // Response envelope
      expect(body).toHaveProperty('data');
      expect(body.data).toHaveProperty('product_name', 'Acme SaaS');
      expect(body.data).toHaveProperty('value_prop');
      expect(body).toHaveProperty('meta');
      expect(body.meta).toHaveProperty('productFactsId');
      expect(body.meta).toHaveProperty('sourceIds');
      expect(Array.isArray(body.meta.sourceIds)).toBe(true);

      // ProductFacts row should be written
      expect(productFactsStore.size).toBe(1);
      const [pf] = Array.from(productFactsStore.values());
      expect(pf.projectId).toBe(project.id);
      expect((pf.facts as { product_name: string }).product_name).toBe('Acme SaaS');

      // KnowledgeSource rows should be auto_imported
      const sources = Array.from(knowledgeSourceStore.values());
      expect(sources.length).toBeGreaterThanOrEqual(1);
      for (const source of sources) {
        expect(source.status).toBe('auto_imported');
      }
    });

    it('succeeds with homepage-only when /pricing returns 404', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      // Markitdown only called for homepage (pricing returns 404 before reaching markitdown)
      fakeMarkitdown.extract.mockResolvedValueOnce('# Acme SaaS\n\n- Main product');

      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(makeFetchResponse('<html><body><h1>Acme SaaS</h1></body></html>'))
        .mockResolvedValueOnce(makeNotFoundResponse());

      mockMessagesCreate.mockResolvedValueOnce(makeMockClaudeResponse());

      const res = await request(server)
        .post(`/api/projects/${project.id}/onboarding/auto-import`)
        .set('Authorization', `Bearer ${token}`)
        .send({ homepageUrl: 'https://acme.example.com' })
        .expect(200);

      const body2 = res.body as AutoImportResponseBody;
      expect(body2.data).toHaveProperty('product_name');
      // Only homepage source
      expect(body2.meta.sourceIds).toHaveLength(1);
    });

    it('returns 400 for invalid homepageUrl', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${project.id}/onboarding/auto-import`)
        .set('Authorization', `Bearer ${token}`)
        .send({ homepageUrl: 'not-a-url' })
        .expect(400);
    });

    it('returns 404 when project belongs to another founder', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });
      const tokenA = issueToken(jwtService, founderA.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .post(`/api/projects/${projectB.id}/onboarding/auto-import`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ homepageUrl: 'https://acme.example.com' })
        .expect(404);
    });
  });

  // ── PATCH /product-facts ────────────────────────────────────────────────────

  describe('PATCH /api/projects/:projectId/onboarding/product-facts', () => {
    const validBody = {
      product_name: 'Acme Corrected',
      value_prop: 'Updated value prop',
      tariffs: [{ name: 'Pro', price: '$29/mo', summary: 'Power users' }],
      features: [{ name: 'Analytics', summary: 'Deep insights into usage' }],
    };

    it('returns 200 with updated facts data', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .patch(`/api/projects/${project.id}/onboarding/product-facts`)
        .set('Authorization', `Bearer ${token}`)
        .send(validBody)
        .expect(200);

      const patchBody = res.body as UpdateProductFactsResponseBody;
      expect(patchBody).toHaveProperty('data');
      expect(patchBody.data).toHaveProperty('product_name', 'Acme Corrected');
    });

    it('upserts product-facts row in the store', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/onboarding/product-facts`)
        .set('Authorization', `Bearer ${token}`)
        .send(validBody)
        .expect(200);

      expect(productFactsStore.size).toBe(1);
      const [row] = Array.from(productFactsStore.values());
      expect(row.projectId).toBe(project.id);
    });

    it('returns 400 for missing required fields', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const token = issueToken(jwtService, founder.id);
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/onboarding/product-facts`)
        .set('Authorization', `Bearer ${token}`)
        .send({ product_name: 'X' }) // missing value_prop, tariffs, features
        .expect(400);
    });
  });
});
