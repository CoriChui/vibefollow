/**
 * TriggerEvaluator unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerEvaluator } from './trigger.evaluator.js';
import { PrismaService } from '../../../database/prisma.service.js';

// Mock the rules barrel so we can control which users get matched.
jest.mock('./rules/index.js', () => ({
  STANDARD_RULE_MATCHERS: {
    welcome: jest.fn().mockResolvedValue([]),
    onboarding_stall: jest.fn().mockResolvedValue([]),
    activation_nudge: jest.fn().mockResolvedValue([]),
    feature_highlight: jest.fn().mockResolvedValue([]),
    trial_expiring: jest.fn().mockResolvedValue([]),
    at_risk_winback: jest.fn().mockResolvedValue([]),
    upsell_ready: jest.fn().mockResolvedValue([]),
    churned_reactivation: jest.fn().mockResolvedValue([]),
    custom_segment: jest.fn().mockResolvedValue([]),
  },
  // Keep TRIGGER_RULES as a legacy export so any accidental reference doesn't break.
  TRIGGER_RULES: [],
}));

// Mock gates to avoid env dependency and real prisma calls.
jest.mock('./do-not-send.gate.js', () => ({
  doNotSendGate: jest.fn().mockResolvedValue({ pass: true }),
}));

jest.mock('./frequency-preset.gate.js', () => ({
  frequencyPresetGate: jest.fn().mockResolvedValue({ pass: true }),
}));

import { STANDARD_RULE_MATCHERS } from './rules/index.js';
import { doNotSendGate } from './do-not-send.gate.js';
import { frequencyPresetGate } from './frequency-preset.gate.js';

/** Minimal TriggerRuleConfig rows returned by the mock prisma. */
function makeRuleConfigs(
  overrides: Array<{ kind: string; enabled?: boolean; priority?: number }> = [],
) {
  return overrides.map(({ kind, enabled = true, priority = 1 }, i) => ({
    id: `config-${i}`,
    kind,
    enabled,
    priority,
    predicateJson: {},
  }));
}

function makePrisma(
  ruleConfigs: Array<{
    id: string;
    kind: string;
    enabled: boolean;
    priority: number;
    predicateJson: object;
  }> = [],
) {
  return {
    setting: {
      findUnique: jest.fn().mockResolvedValue({ frequencyPreset: 'balanced', isPaused: false }),
    },
    triggerRuleConfig: {
      findMany: jest.fn().mockResolvedValue(ruleConfigs),
    },
    trackedUser: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'user-1',
        lifecycleStage: 'onboarding',
        traits: {},
        lastEventAt: new Date('2024-06-01T00:00:00.000Z'),
        manuallyDisabled: false,
      }),
    },
  };
}

describe('TriggerEvaluator', () => {
  let evaluator: TriggerEvaluator;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(async () => {
    // resetAllMocks clears both calls AND implementations, preventing bleed between tests.
    jest.resetAllMocks();
    // Re-establish default gate mocks after reset.
    (doNotSendGate as jest.Mock).mockResolvedValue({ pass: true });
    (frequencyPresetGate as jest.Mock).mockResolvedValue({ pass: true });
    // Re-establish default rule mocks (return empty by default).
    Object.values(STANDARD_RULE_MATCHERS).forEach((m) => (m as jest.Mock).mockResolvedValue([]));

    // Default: two enabled rules in priority order.
    prisma = makePrisma(
      makeRuleConfigs([
        { kind: 'welcome', priority: 1 },
        { kind: 'onboarding_stall', priority: 2 },
      ]),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [TriggerEvaluator, { provide: PrismaService, useValue: prisma }],
    }).compile();

    evaluator = module.get<TriggerEvaluator>(TriggerEvaluator);
  });

  it('returns survivors that pass both gates', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-1', ruleName: 'welcome' },
    ]);

    const survivors = await evaluator.evaluateProject('project-1');

    expect(survivors).toHaveLength(1);
    expect(survivors[0]).toEqual({ trackedUserId: 'user-1', rule: 'welcome' });
  });

  it('blocks users that fail the do-not-send gate', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-blocked', ruleName: 'welcome' },
    ]);
    (doNotSendGate as jest.Mock).mockResolvedValueOnce({
      pass: false,
      reason: 'manually_disabled',
    });

    const survivors = await evaluator.evaluateProject('project-1');

    expect(survivors).toHaveLength(0);
  });

  it('blocks users that fail the frequency-preset gate', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-freq-blocked', ruleName: 'welcome' },
    ]);
    (doNotSendGate as jest.Mock).mockResolvedValueOnce({ pass: true });
    (frequencyPresetGate as jest.Mock).mockResolvedValueOnce({
      pass: false,
      reason: 'weekly_limit_reached',
    });

    const survivors = await evaluator.evaluateProject('project-1');

    expect(survivors).toHaveLength(0);
  });

  it('deduplicates users matched by multiple rules — only highest priority rule wins', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-1', ruleName: 'welcome' },
    ]);
    (STANDARD_RULE_MATCHERS.onboarding_stall as jest.Mock).mockResolvedValue([
      { trackedUserId: 'user-1', ruleName: 'onboarding_stall' },
    ]);

    const survivors = await evaluator.evaluateProject('project-1');

    // user-1 should only appear once (from the welcome rule, which has higher priority).
    expect(survivors).toHaveLength(1);
    expect(survivors[0].rule).toBe('welcome');
  });

  it('continues evaluation when a rule matcher throws', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockRejectedValueOnce(new Error('matcher error'));
    (STANDARD_RULE_MATCHERS.onboarding_stall as jest.Mock).mockResolvedValueOnce([
      { trackedUserId: 'user-2', ruleName: 'onboarding_stall' },
    ]);

    const survivors = await evaluator.evaluateProject('project-1');

    // Only the second rule's match should appear.
    expect(survivors).toHaveLength(1);
    expect(survivors[0].rule).toBe('onboarding_stall');
  });

  it('skips users not found in prisma (trackedUser.findUnique returns null)', async () => {
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'ghost-user', ruleName: 'welcome' },
    ]);
    prisma.trackedUser.findUnique.mockResolvedValueOnce(null);

    const survivors = await evaluator.evaluateProject('project-1');

    expect(survivors).toHaveLength(0);
  });

  it('evaluates 8 standard + 1 custom_segment rule in priority order', async () => {
    // Re-create the evaluator with a full 9-rule project.
    const fullRuleConfigs = [
      { kind: 'welcome', priority: 1 },
      { kind: 'onboarding_stall', priority: 2 },
      { kind: 'activation_nudge', priority: 3 },
      { kind: 'feature_highlight', priority: 4 },
      { kind: 'trial_expiring', priority: 5 },
      { kind: 'at_risk_winback', priority: 6 },
      { kind: 'upsell_ready', priority: 7 },
      { kind: 'churned_reactivation', priority: 8 },
      { kind: 'custom_segment', priority: 9, templateId: 'tmpl-1' },
    ].map(({ kind, priority, ...rest }, i) => ({
      id: `config-${i}`,
      kind,
      enabled: true,
      priority,
      predicateJson: {},
      templateId: (rest as Record<string, unknown>).templateId ?? null,
    }));

    prisma.triggerRuleConfig.findMany.mockResolvedValue(fullRuleConfigs);

    // Return one unique match per rule so no deduplication occurs.
    (STANDARD_RULE_MATCHERS.welcome as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-welcome', ruleName: 'welcome' },
    ]);
    (STANDARD_RULE_MATCHERS.onboarding_stall as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-onboarding', ruleName: 'onboarding_stall' },
    ]);
    (STANDARD_RULE_MATCHERS.activation_nudge as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-activation', ruleName: 'activation_nudge' },
    ]);
    (STANDARD_RULE_MATCHERS.feature_highlight as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-feature', ruleName: 'feature_highlight' },
    ]);
    (STANDARD_RULE_MATCHERS.trial_expiring as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-trial', ruleName: 'trial_expiring' },
    ]);
    (STANDARD_RULE_MATCHERS.at_risk_winback as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-atrisk', ruleName: 'at_risk_winback' },
    ]);
    (STANDARD_RULE_MATCHERS.upsell_ready as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-upsell', ruleName: 'upsell_ready' },
    ]);
    (STANDARD_RULE_MATCHERS.churned_reactivation as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-churned', ruleName: 'churned_reactivation' },
    ]);
    (STANDARD_RULE_MATCHERS.custom_segment as jest.Mock).mockResolvedValue([
      { trackedUserId: 'u-custom', ruleName: 'custom_segment' },
    ]);

    // findUnique returns a valid user for each id
    prisma.trackedUser.findUnique.mockImplementation((args: { where: { id: string } }) =>
      Promise.resolve({
        id: args.where.id,
        email: `${args.where.id}@test.com`,
        lifecycleStage: 'trial',
        traits: {},
        lastEventAt: new Date('2024-06-01T00:00:00.000Z'),
        manuallyDisabled: false,
        negativelyRepliedAt: null,
      }),
    );

    const survivors = await evaluator.evaluateProject('project-all-rules');

    // All 9 rules should produce 9 survivors (all pass both gates via global mock).
    expect(survivors).toHaveLength(9);

    // Verify custom_segment survivor carries the templateId from the config.
    const customSurvivor = survivors.find((s) => s.rule === 'custom_segment');
    expect(customSurvivor).toBeDefined();
    expect(customSurvivor?.templateId).toBe('tmpl-1');

    // Verify DNS and frequency gates were invoked for each survivor.
    expect(doNotSendGate).toHaveBeenCalledTimes(9);
    expect(frequencyPresetGate).toHaveBeenCalledTimes(9);
  });
});
