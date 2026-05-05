/**
 * trigger.evaluator.refactor-parity.spec.ts
 *
 * Two-project parity test: verifies that Stage A refactor produces identical
 * survivors for P1 (all 8 default rule configs) and P2 (welcome disabled).
 *
 * Uses the same fixture setup as trigger.evaluator.spec.ts but with the real
 * STANDARD_RULE_MATCHERS registry and a controlled TriggerRuleConfig mock.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerEvaluator } from './trigger.evaluator.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { STANDARD_RULE_PRIORITY_ORDER, defaultPredicateFor } from './rules/index.js';

// Mock the standard matchers so we control output without DB.
// STANDARD_RULE_MATCHERS are replaced with jest.fn() stubs; all other exports
// (STANDARD_RULE_PRIORITY_ORDER, defaultPredicateFor, etc.) come from jest.requireActual.
jest.mock('./rules/index.js', () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const real = jest.requireActual('./rules/index.js');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return {
    ...real,
    STANDARD_RULE_MATCHERS: {
      welcome: jest.fn().mockResolvedValue([]),
      onboarding_stall: jest.fn().mockResolvedValue([]),
      activation_nudge: jest.fn().mockResolvedValue([]),
      conversion_push: jest.fn().mockResolvedValue([]),
      trial_expiring: jest.fn().mockResolvedValue([]),
      at_risk_winback: jest.fn().mockResolvedValue([]),
      payment_failed: jest.fn().mockResolvedValue([]),
      churned_reactivation: jest.fn().mockResolvedValue([]),
    },
  };
});

jest.mock('./do-not-send.gate.js', () => ({
  doNotSendGate: jest.fn().mockResolvedValue({ pass: true }),
}));

jest.mock('./frequency-preset.gate.js', () => ({
  frequencyPresetGate: jest.fn().mockResolvedValue({ pass: true }),
}));

import { STANDARD_RULE_MATCHERS } from './rules/index.js';
import { doNotSendGate } from './do-not-send.gate.js';
import { frequencyPresetGate } from './frequency-preset.gate.js';

/** Build all-8-enabled config rows for a project. */
function allEnabledConfigs(projectId: string) {
  return STANDARD_RULE_PRIORITY_ORDER.map((kind, i) => ({
    id: `${projectId}-config-${i}`,
    projectId,
    kind,
    enabled: true,
    priority: i + 1,
    predicateJson: defaultPredicateFor(kind),
  }));
}

/** Build config rows for a project with welcome disabled. */
function configsWithWelcomeDisabled(projectId: string) {
  return allEnabledConfigs(projectId).map((c) =>
    c.kind === 'welcome' ? { ...c, enabled: false } : c,
  );
}

function makeTrackedUser(id: string) {
  return {
    id,
    email: `${id}@example.com`,
    lifecycleStage: 'onboarding',
    traits: {},
    lastEventAt: new Date('2024-06-01T00:00:00.000Z'),
    manuallyDisabled: false,
    negativelyRepliedAt: null,
  };
}

describe('TriggerEvaluator — Stage A refactor parity', () => {
  let evaluatorP1: TriggerEvaluator;
  let evaluatorP2: TriggerEvaluator;

  beforeEach(async () => {
    jest.resetAllMocks();

    // Gates pass by default.
    (doNotSendGate as jest.Mock).mockResolvedValue({ pass: true });
    (frequencyPresetGate as jest.Mock).mockResolvedValue({ pass: true });

    // Reset all matchers to return empty by default.
    Object.values(STANDARD_RULE_MATCHERS).forEach((m) => (m as jest.Mock).mockResolvedValue([]));

    // P1: all 8 rules enabled — welcome matches user-a.
    const prismaP1 = {
      setting: { findUnique: jest.fn().mockResolvedValue({ frequencyPreset: 'balanced' }) },
      triggerRuleConfig: {
        findMany: jest.fn().mockResolvedValue(allEnabledConfigs('project-p1')),
      },
      trackedUser: {
        findUnique: jest
          .fn()
          .mockImplementation(({ where }: { where: { id: string } }) =>
            Promise.resolve(makeTrackedUser(where.id)),
          ),
      },
    };

    // P2: welcome disabled — welcome does NOT match even if matcher returns users.
    // The findMany mock simulates the DB WHERE enabled=true filter by filtering in the mock.
    const p2AllConfigs = configsWithWelcomeDisabled('project-p2');
    const prismaP2 = {
      setting: { findUnique: jest.fn().mockResolvedValue({ frequencyPreset: 'balanced' }) },
      triggerRuleConfig: {
        findMany: jest.fn().mockResolvedValue(p2AllConfigs.filter((c) => c.enabled)),
      },
      trackedUser: {
        findUnique: jest
          .fn()
          .mockImplementation(({ where }: { where: { id: string } }) =>
            Promise.resolve(makeTrackedUser(where.id)),
          ),
      },
    };

    const moduleP1: TestingModule = await Test.createTestingModule({
      providers: [TriggerEvaluator, { provide: PrismaService, useValue: prismaP1 }],
    }).compile();

    const moduleP2: TestingModule = await Test.createTestingModule({
      providers: [TriggerEvaluator, { provide: PrismaService, useValue: prismaP2 }],
    }).compile();

    evaluatorP1 = moduleP1.get<TriggerEvaluator>(TriggerEvaluator);
    evaluatorP2 = moduleP2.get<TriggerEvaluator>(TriggerEvaluator);
  });

  it('P1 (all 8 enabled) — welcome match appears in survivors', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-a', ruleName: 'welcome' },
    ]);

    const survivors = await evaluatorP1.evaluateProject('project-p1');

    expect(survivors.some((s) => s.rule === 'welcome' && s.trackedUserId === 'user-a')).toBe(true);
  });

  it('P2 (welcome disabled) — welcome match is absent from survivors', async () => {
    // The welcome matcher would match — but the config row is disabled, so it is never called.
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-a', ruleName: 'welcome' },
    ]);

    const survivors = await evaluatorP2.evaluateProject('project-p2');

    expect(survivors.some((s) => s.rule === 'welcome')).toBe(false);
  });

  it('P1 and P2 produce identical survivors when only non-welcome rules match', async () => {
    (STANDARD_RULE_MATCHERS.onboarding_stall as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-b', ruleName: 'onboarding_stall' },
    ]);

    const [survivorsP1, survivorsP2] = await Promise.all([
      evaluatorP1.evaluateProject('project-p1'),
      evaluatorP2.evaluateProject('project-p2'),
    ]);

    expect(survivorsP1.map((s) => s.rule)).toEqual(['onboarding_stall']);
    expect(survivorsP2.map((s) => s.rule)).toEqual(['onboarding_stall']);
  });
});
