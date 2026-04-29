/**
 * Settings e2e integration tests.
 *
 * Uses an in-memory Map-based PrismaService mock — no real DB required.
 * TZ=UTC is set in jest.setup.cjs.
 *
 * Routes under test:
 *   GET  /api/projects/:projectId/settings
 *   PATCH /api/projects/:projectId/settings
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

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { FrequencyPreset } from '@prisma/client';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';

// ─── Row types ────────────────────────────────────────────────────────────────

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

interface SettingRow {
  id: string;
  projectId: string;
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  replyTo: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// ─── ID helpers ───────────────────────────────────────────────────────────────

let idCounter = 0;
function nextId(): string {
  const hex = (++idCounter).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ─── Stores ───────────────────────────────────────────────────────────────────

let founderStore: Map<string, FounderRow>;
let projectStore: Map<string, ProjectRow>;
let settingStore: Map<string, SettingRow>;

function resetStores() {
  founderStore = new Map();
  projectStore = new Map();
  settingStore = new Map();
  idCounter = 0;
}

// ─── Seed helpers ─────────────────────────────────────────────────────────────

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

function seedSetting(overrides: Partial<SettingRow> & { projectId: string }): SettingRow {
  const row: SettingRow = {
    id: nextId(),
    projectId: overrides.projectId,
    frequencyPreset: overrides.frequencyPreset ?? FrequencyPreset.balanced,
    deadlineHours: overrides.deadlineHours ?? 3,
    quietHoursStart: overrides.quietHoursStart ?? 22,
    quietHoursEnd: overrides.quietHoursEnd ?? 8,
    autoSendEnabled: overrides.autoSendEnabled ?? true,
    replyTo: overrides.replyTo ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  settingStore.set(row.projectId, row);
  return row;
}

// ─── Mock PrismaService factory ───────────────────────────────────────────────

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

    setting: {
      findUnique: jest.fn(({ where }: { where: { projectId: string } }) => {
        return Promise.resolve(settingStore.get(where.projectId) ?? null);
      }),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { projectId: string };
          create: Partial<SettingRow>;
          update: Partial<SettingRow>;
        }) => {
          const existing = settingStore.get(where.projectId);
          if (existing) {
            const updated: SettingRow = { ...existing, ...update, updatedAt: new Date() };
            settingStore.set(where.projectId, updated);
            return Promise.resolve(updated);
          }
          const created: SettingRow = {
            id: nextId(),
            projectId: where.projectId,
            frequencyPreset: FrequencyPreset.balanced,
            deadlineHours: 3,
            quietHoursStart: 22,
            quietHoursEnd: 8,
            autoSendEnabled: true,
            replyTo: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...create,
          };
          settingStore.set(where.projectId, created);
          return Promise.resolve(created);
        },
      ),
    },

    // Other models referenced by modules in AppModule:
    apiKey: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    keyAction: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    trackedUser: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    event: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    draft: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  };
}

// ─── Mock GoogleStrategy ──────────────────────────────────────────────────────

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

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('Settings (e2e)', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;

  beforeAll(async () => {
    resetStores();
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

  function rewireMocks() {
    mockPrisma.founder.findUnique.mockImplementation(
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
    );
    mockPrisma.founder.create.mockImplementation(({ data }: { data: Partial<FounderRow> }) => {
      const row = seedFounder({ email: data.email!, ...data });
      return Promise.resolve(row);
    });
    mockPrisma.founder.update.mockImplementation(
      ({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founderStore.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated: FounderRow = { ...existing, ...data, updatedAt: new Date() };
        founderStore.set(where.id, updated);
        return Promise.resolve(updated);
      },
    );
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
    mockPrisma.setting.findUnique.mockImplementation(
      ({ where }: { where: { projectId: string } }) => {
        return Promise.resolve(settingStore.get(where.projectId) ?? null);
      },
    );
    mockPrisma.setting.upsert.mockImplementation(
      ({
        where,
        create,
        update,
      }: {
        where: { projectId: string };
        create: Partial<SettingRow>;
        update: Partial<SettingRow>;
      }) => {
        const existing = settingStore.get(where.projectId);
        if (existing) {
          const updated: SettingRow = { ...existing, ...update, updatedAt: new Date() };
          settingStore.set(where.projectId, updated);
          return Promise.resolve(updated);
        }
        const created: SettingRow = {
          id: nextId(),
          projectId: where.projectId,
          frequencyPreset: FrequencyPreset.balanced,
          deadlineHours: 3,
          quietHoursStart: 22,
          quietHoursEnd: 8,
          autoSendEnabled: true,
          replyTo: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        settingStore.set(where.projectId, created);
        return Promise.resolve(created);
      },
    );
  }

  beforeEach(() => {
    resetStores();
    rewireMocks();
  });

  // ── GET /api/projects/:projectId/settings ─────────────────────────────────

  describe('GET /api/projects/:projectId/settings', () => {
    it('returns 200 with correct response shape for a project the founder owns', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      seedSetting({ projectId: project.id, frequencyPreset: FrequencyPreset.lite });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const body = res.body as {
        data: {
          frequencyPreset: string;
          deadlineHours: number;
          quietHoursStart: number;
          quietHoursEnd: number;
          autoSendEnabled: boolean;
        };
      };
      expect(body.data).toHaveProperty('frequencyPreset', 'lite');
      expect(body.data).toHaveProperty('deadlineHours');
      expect(body.data).toHaveProperty('quietHoursStart');
      expect(body.data).toHaveProperty('quietHoursEnd');
      expect(body.data).toHaveProperty('autoSendEnabled');
    });

    it('no_smtp_in_masked_summary — GET response has no smtp* or fromAddress fields', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      seedSetting({ projectId: project.id });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .get(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const data = (res.body as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty('smtpConfigured');
      expect(data).not.toHaveProperty('smtpHostMasked');
      expect(data).not.toHaveProperty('smtpUserMasked');
      expect(data).not.toHaveProperty('fromAddress');
    });

    it('returns 401 without auth token', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });
      const server = app.getHttpServer() as Server;

      await request(server).get(`/api/projects/${project.id}/settings`).expect(401);
    });

    it('returns 404 for cross-founder access', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });

      const tokenA = jwtService.sign({ sub: founderA.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .get(`/api/projects/${projectB.id}/settings`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
    });
  });

  // ── PATCH /api/projects/:projectId/settings ───────────────────────────────

  describe('PATCH /api/projects/:projectId/settings', () => {
    it('returns 200 and persists changes', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      const res = await request(server)
        .patch(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          frequencyPreset: 'aggressive',
          deadlineHours: 24,
          autoSendEnabled: false,
        })
        .expect(200);

      const body = res.body as {
        data: { frequencyPreset: string; deadlineHours: number; autoSendEnabled: boolean };
      };
      expect(body.data.frequencyPreset).toBe('aggressive');
      expect(body.data.deadlineHours).toBe(24);
      expect(body.data.autoSendEnabled).toBe(false);

      // Verify persistence: the setting was stored in the in-memory store
      const stored = settingStore.get(project.id);
      expect(stored).toBeDefined();
      expect(stored!.frequencyPreset).toBe(FrequencyPreset.aggressive);
      expect(stored!.deadlineHours).toBe(24);
    });

    it('returns 400 on invalid input (deadlineHours out of range)', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .send({ deadlineHours: 100 })
        .expect(400);
    });

    it('returns 400 on invalid frequencyPreset', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .send({ frequencyPreset: 'invalid_value' })
        .expect(400);
    });

    it('rejects_smtp_payload — PATCH with smtp: {...} returns 400 ValidationError', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          smtp: {
            host: 'smtp.example.com',
            port: 587,
            user: 'admin@example.com',
            pass: 'verysecretpassword',
            secure: true,
          },
        })
        .expect(400);
    });

    it('rejects_smtp_payload — PATCH with fromAddress field returns 400', async () => {
      const founder = seedFounder({ email: 'f@test.com' });
      const project = seedProject({ founderId: founder.id, name: 'P', timezone: 'UTC' });

      const token = jwtService.sign({ sub: founder.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${project.id}/settings`)
        .set('Authorization', `Bearer ${token}`)
        .send({ fromAddress: 'hello@example.com' })
        .expect(400);
    });

    it('returns 404 for cross-founder access', async () => {
      const founderA = seedFounder({ email: 'a@test.com' });
      const founderB = seedFounder({ email: 'b@test.com' });
      const projectB = seedProject({ founderId: founderB.id, name: 'B', timezone: 'UTC' });

      const tokenA = jwtService.sign({ sub: founderA.id });
      const server = app.getHttpServer() as Server;

      await request(server)
        .patch(`/api/projects/${projectB.id}/settings`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ deadlineHours: 5 })
        .expect(404);
    });
  });
});
