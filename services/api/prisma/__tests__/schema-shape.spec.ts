/**
 * Schema shape assertions — no DB connection required.
 *
 * Each test reads schema.prisma as a raw string and uses regex to assert that
 * every new model name and enum value introduced in the control-plane-schema
 * migration is present. This guards against accidental deletion or rename.
 */

import * as fs from 'fs';
import * as path from 'path';

const schemaPath = path.resolve(__dirname, '..', 'schema.prisma');
const schema = fs.readFileSync(schemaPath, 'utf8');

describe('schema.prisma — control-plane-schema shape', () => {
  // -------------------------------------------------------------------------
  // New models
  // -------------------------------------------------------------------------

  const newModels = [
    'BrandProfile',
    'Template',
    'TemplateVersion',
    'TriggerRuleConfig',
    'ChatSession',
    'ChatMessage',
    'ChatBudget',
    'AgentAction',
    'Audience',
    'Sequence',
    'SequenceStep',
    'SequenceEnrollment',
  ];

  test.each(newModels)('model %s is declared', (modelName) => {
    expect(schema).toMatch(new RegExp(`^model ${modelName}\\s*\\{`, 'm'));
  });

  // -------------------------------------------------------------------------
  // New enums
  // -------------------------------------------------------------------------

  const newEnums: [enumName: string, values: string[]][] = [
    ['AgentActionStatus', ['pending', 'confirmed', 'executed', 'failed', 'rolled_back']],
    ['ChatRole', ['user', 'assistant', 'tool_call', 'tool_result', 'system']],
    ['ChatModelTier', ['haiku', 'sonnet', 'opus']],
    ['ChatSurface', ['in_app_chat', 'mcp_stdio']],
    ['TemplateStatus', ['draft', 'active', 'archived']],
    ['SequenceStatus', ['draft', 'active', 'paused', 'archived']],
    [
      'TriggerRuleKind',
      [
        'welcome',
        'onboarding_stall',
        'activation_nudge',
        'conversion_push',
        'trial_expiring',
        'at_risk_winback',
        'payment_failed',
        'churned_reactivation',
        'custom_segment',
      ],
    ],
  ];

  describe.each(newEnums)('enum %s', (enumName, values) => {
    test('enum declaration exists', () => {
      expect(schema).toMatch(new RegExp(`^enum ${enumName}\\s*\\{`, 'm'));
    });

    test.each(values)('value %s is present', (value) => {
      expect(schema).toContain(value);
    });
  });

  // -------------------------------------------------------------------------
  // @@map directives for new models (snake_case DB table names)
  // -------------------------------------------------------------------------

  const tableMaps: [modelName: string, tableName: string][] = [
    ['BrandProfile', 'brand_profiles'],
    ['Template', 'templates'],
    ['TemplateVersion', 'template_versions'],
    ['TriggerRuleConfig', 'trigger_rule_configs'],
    ['ChatSession', 'chat_sessions'],
    ['ChatMessage', 'chat_messages'],
    ['ChatBudget', 'chat_budgets'],
    ['AgentAction', 'agent_actions'],
    ['Audience', 'audiences'],
    ['Sequence', 'sequences'],
    ['SequenceStep', 'sequence_steps'],
    ['SequenceEnrollment', 'sequence_enrollments'],
  ];

  test.each(tableMaps)('model %s has @@map("%s")', (_model, tableName) => {
    expect(schema).toContain(`@@map("${tableName}")`);
  });

  // -------------------------------------------------------------------------
  // Partial unique index comment block present
  // -------------------------------------------------------------------------

  test('schema contains comment about partial unique indexes', () => {
    expect(schema).toContain('PARTIAL UNIQUE INDEXES');
    expect(schema).toContain('one_default_per_project');
    expect(schema).toContain('trigger_rule_kind_unique_per_project');
    expect(schema).toContain('agent_actions_idempotency_per_founder');
  });
});
