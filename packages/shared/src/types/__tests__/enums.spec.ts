import { AGENT_ACTION_STATUSES, CHAT_SURFACES } from '../agent-actions';
import { CHAT_ROLES, CHAT_MODEL_TIERS } from '../chat';
import { TEMPLATE_STATUSES } from '../templates';
import { SEQUENCE_STATUSES } from '../sequences';
import { TRIGGER_RULE_KINDS } from '../triggers';

describe('control-plane enums (lock-step with Prisma)', () => {
  it('AGENT_ACTION_STATUSES matches agent_action_status enum', () => {
    expect(AGENT_ACTION_STATUSES).toEqual([
      'pending',
      'confirmed',
      'executed',
      'failed',
      'rolled_back',
    ]);
  });

  it('AGENT_ACTION_STATUSES has exactly 5 values', () => {
    expect(AGENT_ACTION_STATUSES).toHaveLength(5);
  });

  it('CHAT_SURFACES matches chat_surface enum', () => {
    expect(CHAT_SURFACES).toEqual(['in_app_chat', 'mcp_stdio']);
  });

  it('CHAT_SURFACES has exactly 2 values', () => {
    expect(CHAT_SURFACES).toHaveLength(2);
  });

  it('CHAT_ROLES matches chat_role enum', () => {
    expect(CHAT_ROLES).toEqual(['user', 'assistant', 'tool_call', 'tool_result', 'system']);
  });

  it('CHAT_ROLES has exactly 5 values', () => {
    expect(CHAT_ROLES).toHaveLength(5);
  });

  it('CHAT_MODEL_TIERS matches chat_model_tier enum', () => {
    expect(CHAT_MODEL_TIERS).toEqual(['haiku', 'sonnet', 'opus']);
  });

  it('CHAT_MODEL_TIERS has exactly 3 values', () => {
    expect(CHAT_MODEL_TIERS).toHaveLength(3);
  });

  it('TEMPLATE_STATUSES matches template_status enum', () => {
    expect(TEMPLATE_STATUSES).toEqual(['draft', 'active', 'archived']);
  });

  it('TEMPLATE_STATUSES has exactly 3 values', () => {
    expect(TEMPLATE_STATUSES).toHaveLength(3);
  });

  it('SEQUENCE_STATUSES matches sequence_status enum', () => {
    expect(SEQUENCE_STATUSES).toEqual(['draft', 'active', 'paused', 'archived']);
  });

  it('SEQUENCE_STATUSES has exactly 4 values', () => {
    expect(SEQUENCE_STATUSES).toHaveLength(4);
  });

  it('TRIGGER_RULE_KINDS matches trigger_rule_kind enum (8 standard + custom_segment)', () => {
    expect(TRIGGER_RULE_KINDS).toEqual([
      'welcome',
      'onboarding_stall',
      'activation_nudge',
      'feature_highlight',
      'trial_expiring',
      'at_risk_winback',
      'upsell_ready',
      'churned_reactivation',
      'custom_segment',
    ]);
  });

  it('TRIGGER_RULE_KINDS has exactly 9 values (8 standard + custom_segment)', () => {
    expect(TRIGGER_RULE_KINDS).toHaveLength(9);
  });
});
