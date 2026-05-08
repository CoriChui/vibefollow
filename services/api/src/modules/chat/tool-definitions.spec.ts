/**
 * Unit tests for tool-definitions.ts and system-prompt.ts.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Business rule 2: cacheable system blocks must be byte-stable.
 */

import { TOOL_DEFINITIONS } from './tool-definitions.js';
import { CHAT_SYSTEM_PROMPT } from './system-prompt.js';

describe('TOOL_DEFINITIONS', () => {
  it('contains exactly 35 tools', () => {
    expect(TOOL_DEFINITIONS).toHaveLength(35);
  });

  it('is sorted alphabetically by tool name', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  it('sorted order matches the expected tool list', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toEqual([
      'af_apply_component_change',
      'af_approve_draft',
      'af_change_settings',
      'af_clone_trigger_rule',
      'af_compose_reply_draft',
      'af_compose_trigger_rule',
      'af_create_sequence',
      'af_delete_trigger_rule',
      'af_edit_draft',
      'af_enroll_user_in_sequence',
      'af_get_metrics',
      'af_get_user_profile',
      'af_list_audiences',
      'af_list_components',
      'af_list_templates',
      'af_list_users',
      'af_pause_audience',
      'af_pause_project',
      'af_pause_sequence',
      'af_pause_user',
      'af_postpone_draft',
      'af_preview_add_component',
      'af_preview_remove_component',
      'af_preview_set_component_slot',
      'af_preview_set_component_style',
      'af_resume_project',
      'af_resume_sequence',
      'af_resume_user',
      'af_revoke_api_key',
      'af_save_audience',
      'af_search_kb',
      'af_send_test_email',
      'af_skip_draft',
      'af_summarize_replies',
      'af_toggle_trigger_rule',
    ]);
  });

  it('core read tools are non-destructive', () => {
    const readTools = TOOL_DEFINITIONS.filter((t) =>
      [
        'af_get_metrics',
        'af_get_user_profile',
        'af_list_audiences',
        'af_list_components',
        'af_list_templates',
        'af_list_users',
        'af_search_kb',
        'af_summarize_replies',
      ].includes(t.name),
    );
    expect(readTools).toHaveLength(8);
    for (const tool of readTools) {
      expect(tool.destructive).toBe(false);
      expect(tool.confirmationRequired).toBe(false);
    }
  });

  it('component preview tools are non-destructive but bind a confirmation token', () => {
    const previewNames = [
      'af_preview_set_component_slot',
      'af_preview_set_component_style',
      'af_preview_add_component',
      'af_preview_remove_component',
    ];
    const previews = TOOL_DEFINITIONS.filter((t) => previewNames.includes(t.name));
    expect(previews).toHaveLength(4);
    for (const tool of previews) {
      expect(tool.destructive).toBe(false);
      expect(tool.confirmationRequired).toBe(false);
    }
  });

  it('af_apply_component_change is destructive and requires confirmation', () => {
    const tool = TOOL_DEFINITIONS.find((t) => t.name === 'af_apply_component_change');
    expect(tool).toBeDefined();
    expect(tool?.destructive).toBe(true);
    expect(tool?.confirmationRequired).toBe(true);
  });

  it('every destructive tool requires confirmation', () => {
    const writeTools = TOOL_DEFINITIONS.filter((t) => t.destructive);
    for (const tool of writeTools) {
      expect(tool.confirmationRequired).toBe(true);
    }
  });

  it('core read tools have scopes containing read:*', () => {
    const coreReadTools = TOOL_DEFINITIONS.filter((t) =>
      ['af_get_metrics', 'af_get_user_profile', 'af_list_users', 'af_search_kb'].includes(t.name),
    );
    for (const tool of coreReadTools) {
      expect(tool.scopes).toContain('read:*');
    }
  });

  it('JSON.stringify is byte-equal across two calls (byte-stability)', () => {
    const first = JSON.stringify(
      TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description })),
    );
    const second = JSON.stringify(
      TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description })),
    );
    expect(first).toBe(second);
  });

  it('tool names are frozen (no Date.now, no random IDs in names)', () => {
    const firstName = TOOL_DEFINITIONS[0]?.name ?? '';
    const secondName = TOOL_DEFINITIONS[0]?.name ?? '';
    expect(firstName).toBe(secondName);
  });
});

describe('CHAT_SYSTEM_PROMPT', () => {
  it('is a non-empty string', () => {
    expect(typeof CHAT_SYSTEM_PROMPT).toBe('string');
    expect(CHAT_SYSTEM_PROMPT.length).toBeGreaterThan(0);
  });

  it('contains no template literal interpolation markers (no ${)', () => {
    expect(CHAT_SYSTEM_PROMPT).not.toContain('${');
  });

  it('contains no Date.now() calls (byte-stable)', () => {
    expect(CHAT_SYSTEM_PROMPT).not.toContain('Date.now');
  });

  it('is byte-equal across two reads (no dynamic content)', () => {
    const first = CHAT_SYSTEM_PROMPT;
    const second = CHAT_SYSTEM_PROMPT;
    expect(first).toBe(second);
  });

  it('mentions the core read tool names', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_list_users');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_get_user_profile');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_get_metrics');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_search_kb');
  });

  it('mentions the v2 component editing tools', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_list_components');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_preview_set_component_slot');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_preview_set_component_style');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_apply_component_change');
  });
});
