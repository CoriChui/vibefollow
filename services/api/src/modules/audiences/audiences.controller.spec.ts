/**
 * Unit tests for AudiencesController.
 * AudiencesService is mocked; no DI container spun up.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { ConflictException } from '@nestjs/common';
import { AudiencesController } from './audiences.controller.js';
import type { AudiencesService } from './audiences.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const NOW = new Date('2026-05-04T12:00:00.000Z');
const PROJECT_ID = 'project-uuid-1';
const AUDIENCE_ID = 'audience-uuid-1';

const FOUNDER: FounderWithoutPassword = {
  id: 'founder-uuid-1',
  email: 'founder@example.com',
  name: null,
  avatarUrl: null,
  googleSub: null,
  status: 'active',
  lastLoginAt: null,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as FounderWithoutPassword;

function makeAudienceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: AUDIENCE_ID,
    projectId: PROJECT_ID,
    name: 'Trial Users',
    predicateJson: { lifecycleStage: { eq: 'trial' } },
    cachedCount: 42,
    cachedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeAudiencesService(overrides: Record<string, unknown> = {}) {
  return {
    list: jest.fn().mockResolvedValue([makeAudienceRow()]),
    create: jest.fn().mockResolvedValue(makeAudienceRow()),
    delete: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as AudiencesService;
}

function makeController(svc?: AudiencesService) {
  return new AudiencesController(svc ?? makeAudiencesService());
}

// ── list ──────────────────────────────────────────────────────────────────────

describe('AudiencesController.list', () => {
  it('returns { data: audiences[] }', async () => {
    const ctrl = makeController();
    const result = await ctrl.list(FOUNDER, PROJECT_ID);

    expect(result).toEqual({ data: [makeAudienceRow()] });
  });

  it('delegates to audiencesService.list with correct args', async () => {
    const svc = makeAudiencesService();
    const ctrl = makeController(svc);

    await ctrl.list(FOUNDER, PROJECT_ID);

    expect(svc.list).toHaveBeenCalledWith({ projectId: PROJECT_ID, founderId: FOUNDER.id });
  });
});

// ── create ────────────────────────────────────────────────────────────────────

describe('AudiencesController.create', () => {
  it('POST happy path → returns row + emits AgentAction via service', async () => {
    const svc = makeAudiencesService();
    const ctrl = makeController(svc);

    const dto = { name: 'Trial Users', predicateJson: { lifecycleStage: { eq: 'trial' } } };
    const result = await ctrl.create(FOUNDER, PROJECT_ID, dto);

    expect(result).toEqual({ data: makeAudienceRow() });
    expect(svc.create).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      founderId: FOUNDER.id,
      name: dto.name,
      predicateJson: dto.predicateJson,
    });
  });

  it('propagates BadRequestException from service (predicate_invalid)', async () => {
    const svc = makeAudiencesService({
      create: jest
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('bad'), { status: 400, response: { code: 'predicate_invalid' } }),
        ),
    });
    const ctrl = makeController(svc);

    await expect(
      ctrl.create(FOUNDER, PROJECT_ID, { name: 'x', predicateJson: { bad: true } }),
    ).rejects.toMatchObject({ response: { code: 'predicate_invalid' } });
  });
});

// ── delete ────────────────────────────────────────────────────────────────────

describe('AudiencesController.delete', () => {
  it('delegates to audiencesService.delete', async () => {
    const svc = makeAudiencesService();
    const ctrl = makeController(svc);

    await ctrl.delete(FOUNDER, PROJECT_ID, AUDIENCE_ID);

    expect(svc.delete).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      founderId: FOUNDER.id,
      audienceId: AUDIENCE_ID,
    });
  });

  it('propagates 409 ConflictException when audience is in use', async () => {
    const svc = makeAudiencesService({
      delete: jest
        .fn()
        .mockRejectedValue(
          new ConflictException({ code: 'in_use', message: 'Audience is in use' }),
        ),
    });
    const ctrl = makeController(svc);

    await expect(ctrl.delete(FOUNDER, PROJECT_ID, AUDIENCE_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
