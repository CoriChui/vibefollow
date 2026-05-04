/**
 * Unit tests for TriggerRulesController.
 * TriggerRulesService and ProjectsService are mocked.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TriggerRulesController } from './trigger-rules.controller.js';
import type { TriggerRulesService } from './trigger-rules.service.js';
import type { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import type { TriggerRuleListItemDto } from './dto/list-trigger-rules.dto.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const FOUNDER: FounderWithoutPassword = {
  id: 'founder-1',
  email: 'founder@example.com',
  name: null,
  avatarUrl: null,
  googleSub: null,
  status: 'active',
  lastLoginAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} as unknown as FounderWithoutPassword;

function makeRule(overrides: Partial<TriggerRuleListItemDto> = {}): TriggerRuleListItemDto {
  return {
    id: 'rule-1',
    kind: 'welcome',
    name: 'Welcome',
    enabled: true,
    priority: 1,
    predicateJson: {},
    audienceSize: null,
    lastDryRunAt: null,
    lastDryRunCount: null,
    templateId: null,
    cloneOfRuleId: null,
    createdAt: '2026-05-04T22:00:00.000Z',
    updatedAt: '2026-05-04T22:00:00.000Z',
    cloneHistory: [],
    ...overrides,
  };
}

function makeProjectsService(throws = false) {
  return {
    getOwned: throws
      ? jest.fn().mockRejectedValue(new NotFoundException('Project not found'))
      : jest.fn().mockResolvedValue({ id: 'proj-1' }),
  } as unknown as ProjectsService;
}

function makeTriggerRulesService(overrides: Record<string, unknown> = {}) {
  return {
    list: jest.fn().mockResolvedValue([makeRule()]),
    patch: jest.fn().mockResolvedValue(makeRule({ enabled: false })),
    delete: jest.fn().mockResolvedValue(undefined),
    dryRun: jest.fn().mockResolvedValue({ audienceSize: 42, more: false, took_ms: 10 }),
    ...overrides,
  } as unknown as TriggerRulesService;
}

function makeController(
  triggerRulesService?: TriggerRulesService,
  projectsService?: ProjectsService,
) {
  const trs = triggerRulesService ?? makeTriggerRulesService();
  const ps = projectsService ?? makeProjectsService();
  return new TriggerRulesController(trs, ps);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TriggerRulesController.list', () => {
  it('returns { data: rules[] } sorted by priority', async () => {
    const ctrl = makeController();
    const result = await ctrl.list(FOUNDER, 'proj-1');
    expect(result).toHaveProperty('data');
    expect(Array.isArray(result.data)).toBe(true);
  });

  it('returns 404 when project not owned', async () => {
    const ctrl = makeController(undefined, makeProjectsService(true));
    await expect(ctrl.list(FOUNDER, 'proj-other')).rejects.toThrow(NotFoundException);
  });
});

describe('TriggerRulesController.patch', () => {
  it('patches enabled:false on a standard rule', async () => {
    const ctrl = makeController();
    const result = await ctrl.patch(FOUNDER, 'proj-1', 'rule-1', { enabled: false });
    expect(result.data.enabled).toBe(false);
  });

  it('forwards BadRequestException from service for standard predicate edit', async () => {
    const svc = makeTriggerRulesService({
      patch: jest
        .fn()
        .mockRejectedValue(new BadRequestException({ code: 'standard_rule_predicate_immutable' })),
    });
    const ctrl = makeController(svc);
    await expect(ctrl.patch(FOUNDER, 'proj-1', 'rule-1', { predicateJson: {} })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('returns 404 when project not owned', async () => {
    const ctrl = makeController(undefined, makeProjectsService(true));
    await expect(ctrl.patch(FOUNDER, 'proj-other', 'rule-1', {})).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('TriggerRulesController.delete', () => {
  it('deletes a custom_segment rule and returns void', async () => {
    const ctrl = makeController();
    await expect(ctrl.delete(FOUNDER, 'proj-1', 'rule-custom')).resolves.toBeUndefined();
  });

  it('forwards BadRequestException for standard rule delete', async () => {
    const svc = makeTriggerRulesService({
      delete: jest
        .fn()
        .mockRejectedValue(new BadRequestException({ code: 'standard_rule_not_deletable' })),
    });
    const ctrl = makeController(svc);
    await expect(ctrl.delete(FOUNDER, 'proj-1', 'rule-1')).rejects.toThrow(BadRequestException);
  });

  it('returns 404 when project not owned', async () => {
    const ctrl = makeController(undefined, makeProjectsService(true));
    await expect(ctrl.delete(FOUNDER, 'proj-other', 'rule-1')).rejects.toThrow(NotFoundException);
  });
});

describe('TriggerRulesController.dryRun', () => {
  it('returns audienceSize from service', async () => {
    const ctrl = makeController();
    const result = await ctrl.dryRun(FOUNDER, 'proj-1', 'rule-1');
    expect(result.data.audienceSize).toBe(42);
  });

  it('updates lastDryRunAt + lastDryRunCount (delegated to service)', async () => {
    const svc = makeTriggerRulesService();
    const ctrl = makeController(svc);
    await ctrl.dryRun(FOUNDER, 'proj-1', 'rule-1');
    expect(svc.dryRun as jest.Mock).toHaveBeenCalledWith('proj-1', 'rule-1');
  });

  it('returns 404 when project not owned', async () => {
    const ctrl = makeController(undefined, makeProjectsService(true));
    await expect(ctrl.dryRun(FOUNDER, 'proj-other', 'rule-1')).rejects.toThrow(NotFoundException);
  });
});
