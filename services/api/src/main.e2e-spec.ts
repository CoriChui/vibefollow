import { parseEnv } from '@ai-revenue-manager/shared';

// validEnv is for the parseEnv-validation unit test only. The e2e block
// below uses whatever env was loaded by the test runner (typically
// `set -a; source .env; set +a` before pnpm test:e2e) so DATABASE_URL +
// REDIS_URL resolve to the project's actual docker host ports.
const validEnv: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '4730',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/testdb',
  JWT_SECRET: 'a-very-long-secret-that-is-at-least-32-characters',
  ANTHROPIC_API_KEY: 'sk-ant-test',
  OPENAI_API_KEY: 'sk-openai-test',
  ENCRYPTION_KEY: 'a'.repeat(64),
  CONFIRMATION_HMAC_SECRET: 'b'.repeat(64),
};

// Set env before NestJS module imports that trigger ConfigModule
// initialization. Only merge keys that are missing from process.env so we
// don't clobber DATABASE_URL / REDIS_URL that the developer sourced from
// .env for the real-Postgres / real-Redis e2e path.
for (const [key, value] of Object.entries(validEnv)) {
  if (!process.env[key]) process.env[key] = value;
}

import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { AppModule } from './app.module.js';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { HttpErrorFilter } from './common/http-error.filter.js';

describe('parseEnv validation (unit)', () => {
  it('throws synchronously when required env vars are missing', () => {
    expect(() => parseEnv({})).toThrow();
  });

  it('succeeds with valid env', () => {
    const result = parseEnv(validEnv);
    expect(result.PORT).toBe(4730);
    expect(result.NODE_ENV).toBe('test');
  });
});

describe('GET /api/health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ bufferLogs: true });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());

    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns 200 with envelope { data: { status, uptime_s, version } }', async () => {
    const server = app.getHttpServer() as Server;
    const res = await request(server).get('/api/health').expect(200);
    const body = res.body as { data: { status: string; uptime_s: number; version: string } };

    expect(body.data.status).toBe('ok');
    expect(typeof body.data.uptime_s).toBe('number');
    expect(typeof body.data.version).toBe('string');
  });
});
