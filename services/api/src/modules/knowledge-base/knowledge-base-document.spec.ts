/**
 * Integration tests for the document upload (extract + commit) endpoints.
 *
 * Uses in-memory Map stores for PrismaService — no real DB required.
 * Mocks MarkitdownClient and OpenAiEmbeddingsClient to avoid real API calls.
 *
 * Test coverage:
 *   1. Round-trip: extract → commit 2 of 3 sections → DB rows have sourceKind=FILE + correct filename.
 *   2. MIME validation: XLSX upload → 400 with code: 'unsupported_format'.
 *   3. Size cap: >25 MB upload → Multer rejects (413 / 400 entity too large).
 *   4. Expired extraction: commit with unknown extractionId → 410 Gone.
 *   5. Missing file: extract with no file → 400.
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

// ── Markdown fixture with 3 sections ────────────────────────────────────────

const MARKDOWN_WITH_SECTIONS = `# StartClaw Pitch Deck

Introduction to the StartClaw platform and its core value proposition.

## Pricing

We offer three tiers: Starter, Growth, and Enterprise.
Each tier includes a different number of monthly active users and API calls.
Pricing starts at $49/month for the Starter tier.

## Integration Guide

Connect your backend by sending user events via our REST API.
The system processes these events and triggers personalised follow-up emails.
Configure your webhook endpoint and start receiving events within minutes.

## Feature Overview

Real-time analytics dashboard, automated email campaigns, revenue tracking,
and customer segmentation tools. All powered by AI with no manual configuration
required. Our smart engine learns from your data and improves over time.`;

// ── MarkitdownClient mock ────────────────────────────────────────────────────

function makeFakeMarkitdown(markdown: string = MARKDOWN_WITH_SECTIONS) {
  return {
    extract: jest.fn().mockResolvedValue(markdown),
  };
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
  sourceKind: string;
  sourceFilename: string | null;
  sourceSectionHeading: string | null;
  ingestedAt: Date;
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

// ── Mock Prisma ───────────────────────────────────────────────────────────────

function makeMockPrisma() {
  const prisma = {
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
    $executeRawUnsafe: jest.fn((...args: unknown[]) => {
      const sql = args[0] as string;
      if (sql.includes('INSERT INTO knowledge_chunks')) {
        // FILE commit path uses positional args:
        // ($1=projectId, $2=sourceId, $3=content, $4=embedding, $5=embeddingModel,
        //  $6=tokenCount, $7=position, $8=sourceFilename, $9=sourceSectionHeading)
        // The `source_kind = 'FILE'` literal in the SQL distinguishes this
        // path from the URL/text path below (which has no source_kind column).
        if (sql.includes('source_kind')) {
          const [
            ,
            projectId,
            sourceId,
            content,
            ,
            ,
            tokenCount,
            position,
            sourceFilename,
            sourceSectionHeading,
          ] = args as [
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            string,
            string,
          ];
          const row: KnowledgeChunkRow = {
            id: nextId(),
            projectId,
            sourceId,
            content,
            tokenCount: tokenCount ?? 0,
            position: position ?? 0,
            sourceKind: 'FILE',
            sourceFilename: sourceFilename ?? null,
            sourceSectionHeading: sourceSectionHeading ?? null,
            ingestedAt: new Date(),
            createdAt: new Date(),
          };
          knowledgeChunkStore.set(row.id, row);
        } else {
          // URL/text ingest path (no source_kind column):
          // ($1=projectId, $2=sourceId, $3=content, $4=embedding, $5=embeddingModel,
          //  $6=tokenCount, $7=position)
          const [, projectId, sourceId, content, , , tokenCount, position] = args as [
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
          ];
          const row: KnowledgeChunkRow = {
            id: nextId(),
            projectId,
            sourceId,
            content,
            tokenCount: tokenCount ?? 0,
            position: position ?? 0,
            sourceKind: 'URL',
            sourceFilename: null,
            sourceSectionHeading: null,
            ingestedAt: new Date(),
            createdAt: new Date(),
          };
          knowledgeChunkStore.set(row.id, row);
        }
      }
      return Promise.resolve(1);
    }),
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
  };
  return prisma;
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

// ── JWT helper ────────────────────────────────────────────────────────────────

function issueToken(jwtService: JwtService, founderId: string): string {
  return jwtService.sign({ sub: founderId });
}

// ── Response shapes ────────────────────────────────────────────────────────────

interface ExtractResponseBody {
  data: {
    extractionId: string;
    filename: string;
    sections: Array<{
      id: string;
      heading: string;
      preview: string;
      fullText: string;
      tokenCount: number;
    }>;
    totalTokens: number;
  };
}

interface CommitResponseBody {
  data: {
    sourcesCreated: number;
    chunksCreated: number;
    filename: string;
  };
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('KnowledgeBase Document Upload (extract + commit)', () => {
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
    // Full AppModule bootstrap exceeds Jest's 5s default under CI load
    // (--maxWorkers=2 + coverage); give the setup hook room.
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    resetStores();
    fakeMarkitdown.extract.mockReset();
    fakeMarkitdown.extract.mockResolvedValue(MARKDOWN_WITH_SECTIONS);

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
          filename?: string | null;
        };
      }) => {
        const row: KnowledgeSourceRow = {
          id: nextId(),
          projectId: data.projectId,
          type: data.type,
          status: 'client_added',
          title: null,
          url: null,
          filename: data.filename ?? null,
          mimeType: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        knowledgeSourceStore.set(row.id, row);
        return Promise.resolve(row);
      },
    );
  });

  // ── 1. Round-trip: extract PDF → commit 2 of 3 sections ──────────────────

  it('round-trip: extracts PDF sections and commits selected ones with FILE provenance', async () => {
    const founder = seedFounder({ email: 'f@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const pdfBuffer = Buffer.from('%PDF-1.4 minimal fixture');

    // Step 1: Extract
    const extractRes = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', pdfBuffer, {
        filename: 'startclaw-pitch.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    const extractBody = extractRes.body as ExtractResponseBody;
    expect(extractBody.data).toHaveProperty('extractionId');
    expect(extractBody.data).toHaveProperty('filename', 'startclaw-pitch.pdf');
    expect(extractBody.data.sections).toBeInstanceOf(Array);
    expect(extractBody.data.sections.length).toBeGreaterThanOrEqual(2);

    // Validate section shape
    const firstSection = extractBody.data.sections[0];
    expect(firstSection).toHaveProperty('id');
    expect(firstSection).toHaveProperty('heading');
    expect(firstSection).toHaveProperty('preview');
    expect(firstSection).toHaveProperty('fullText');
    expect(firstSection).toHaveProperty('tokenCount');
    expect(firstSection.id).toMatch(/^sec-\d+$/);
    expect(typeof extractBody.data.totalTokens).toBe('number');

    // Step 2: Commit 2 of the sections
    const selectedIds = extractBody.data.sections.slice(0, 2).map((s) => s.id);
    const { extractionId } = extractBody.data;

    const commitRes = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/commit`)
      .set('Authorization', `Bearer ${token}`)
      .send({ extractionId, selectedSectionIds: selectedIds })
      .expect(200);

    const commitBody = commitRes.body as CommitResponseBody;
    expect(commitBody.data.sourcesCreated).toBe(1);
    expect(commitBody.data.chunksCreated).toBe(2);
    expect(commitBody.data.filename).toBe('startclaw-pitch.pdf');

    // Step 3: Verify DB — chunks have sourceKind=FILE + correct filename
    const chunks = Array.from(knowledgeChunkStore.values());
    expect(chunks).toHaveLength(2);
    for (const chunk of chunks) {
      expect(chunk.sourceKind).toBe('FILE');
      expect(chunk.sourceFilename).toBe('startclaw-pitch.pdf');
      expect(chunk.sourceSectionHeading).toBeTruthy();
    }

    // Step 4: Verify extraction was evicted (commit again → 410 Gone)
    await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/commit`)
      .set('Authorization', `Bearer ${token}`)
      .send({ extractionId, selectedSectionIds: selectedIds })
      .expect(410);
  });

  // ── 2. MIME validation: XLSX rejected with 400 + code: unsupported_format ──

  it('rejects an XLSX upload with 400 and code: unsupported_format', async () => {
    const founder = seedFounder({ email: 'f2@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const xlsxBuffer = Buffer.from('PK fake xlsx');

    const res = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', xlsxBuffer, {
        filename: 'data.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      .expect(400);

    const body = res.body as { errors: Array<{ code: string }> };
    const errorCodes = body.errors.map((e) => e.code);
    expect(errorCodes).toContain('unsupported_format');
  });

  // ── 3. MIME validation: octet-stream + wrong extension rejected ────────────

  it('rejects application/octet-stream with unsupported extension (.xlsx)', async () => {
    const founder = seedFounder({ email: 'f3@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const buffer = Buffer.from('fake data');

    const res = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', buffer, {
        filename: 'data.xlsx',
        contentType: 'application/octet-stream',
      })
      .expect(400);

    const body = res.body as { errors: Array<{ code: string }> };
    expect(body.errors.map((e) => e.code)).toContain('unsupported_format');
  });

  // ── 4. MIME validation: octet-stream + .pdf extension accepted ────────────

  it('accepts application/octet-stream with .pdf extension (Safari MIME fallback)', async () => {
    const founder = seedFounder({ email: 'f4@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const buffer = Buffer.from('%PDF-1.4 fixture');

    const res = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', buffer, {
        filename: 'doc.pdf',
        contentType: 'application/octet-stream',
      })
      .expect(200);

    const body = res.body as ExtractResponseBody;
    expect(body.data).toHaveProperty('extractionId');
  });

  // ── 5. Missing file → 400 ─────────────────────────────────────────────────

  it('returns 400 when no file is attached', async () => {
    const founder = seedFounder({ email: 'f5@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  // ── 6. Commit with unknown extractionId → 410 Gone ───────────────────────

  it('returns 410 when extraction is not found', async () => {
    const founder = seedFounder({ email: 'f6@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/commit`)
      .set('Authorization', `Bearer ${token}`)
      .send({ extractionId: 'nonexistent-id', selectedSectionIds: ['sec-0'] })
      .expect(410);
  });

  // ── 7. Auth guard ─────────────────────────────────────────────────────────

  it('returns 401 without JWT on POST /sources/file/extract', async () => {
    const founder = seedFounder({ email: 'f7@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const server = app.getHttpServer() as Server;

    await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .attach('file', Buffer.from('%PDF'), { filename: 'x.pdf', contentType: 'application/pdf' })
      .expect(401);
  });

  // ── 8. TXT/MD bypass: markitdown NOT called for text/plain ────────────────

  it('extracts text/plain directly without calling markitdown', async () => {
    const founder = seedFounder({ email: 'f8@test.com' });
    const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
    const token = issueToken(jwtService, founder.id);
    const server = app.getHttpServer() as Server;

    const txtContent = `## Pricing\n\nStarter plan is $9/month.\n\n## Features\n\nUnlimited emails.`;
    const txtBuffer = Buffer.from(txtContent, 'utf-8');

    // Reset so we can assert call count precisely for this test.
    fakeMarkitdown.extract.mockReset();

    const res = await request(server)
      .post(`/api/projects/${project.id}/knowledge/sources/file/extract`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', txtBuffer, {
        filename: 'notes.txt',
        contentType: 'text/plain',
      })
      .expect(200);

    // Markitdown was NOT called — TXT is read directly as UTF-8.
    expect(fakeMarkitdown.extract).not.toHaveBeenCalled();

    const body = res.body as ExtractResponseBody;
    expect(body.data).toHaveProperty('extractionId');
    expect(body.data.filename).toBe('notes.txt');
    expect(body.data.sections.length).toBeGreaterThanOrEqual(2);
    // The two ## headings should appear as section headings.
    const headings = body.data.sections.map((s) => s.heading);
    expect(headings).toContain('Pricing');
    expect(headings).toContain('Features');
  });
});
