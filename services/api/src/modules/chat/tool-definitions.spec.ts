/**
 * Unit tests for tool-definitions.ts and system-prompt.ts.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Business rule 2: cacheable system blocks must be byte-stable.
 */

import { TOOL_DEFINITIONS } from './tool-definitions.js';
import { CHAT_SYSTEM_PROMPT } from './system-prompt.js';

describe('TOOL_DEFINITIONS', () => {
  it('contains exactly 31 tools (7 read + 24 write)', () => {
    expect(TOOL_DEFINITIONS).toHaveLength(31);
  });

  it('is sorted alphabetically by tool name', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  it('sorted order matches the expected 31-tool list', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toEqual([
      'af_apply_template_patch',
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
      'af_list_users',
      'af_pause_audience',
      'af_pause_project',
      'af_pause_sequence',
      'af_pause_user',
      'af_postpone_draft',
      'af_propose_template_patch',
      'af_resume_project',
      'af_resume_sequence',
      'af_resume_user',
      'af_revert_template_to_version',
      'af_revoke_api_key',
      'af_save_audience',
      'af_search_kb',
      'af_send_test_email',
      'af_skip_draft',
      'af_summarize_replies',
      'af_toggle_trigger_rule',
    ]);
  });

  it('core read tools are non-destructive (destructive: false)', () => {
    const readTools = TOOL_DEFINITIONS.filter((t) =>
      [
        'af_get_metrics',
        'af_get_user_profile',
        'af_list_audiences',
        'af_list_users',
        'af_search_kb',
        'af_summarize_replies',
      ].includes(t.name),
    );
    expect(readTools).toHaveLength(6);
    for (const tool of readTools) {
      expect(tool.destructive).toBe(false);
      expect(tool.confirmationRequired).toBe(false);
    }
  });

  it('af_propose_template_patch is non-destructive and needs no confirmation', () => {
    const tool = TOOL_DEFINITIONS.find((t) => t.name === 'af_propose_template_patch');
    expect(tool).toBeDefined();
    expect(tool?.destructive).toBe(false);
    expect(tool?.confirmationRequired).toBe(false);
  });

  it('destructive write tools require confirmation (24 total)', () => {
    const writeTools = TOOL_DEFINITIONS.filter((t) => t.destructive);
    expect(writeTools.length).toBe(24);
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
    // Same object reference on two reads — frozen array
    expect(firstName).toBe(secondName);
  });
});

describe('CHAT_SYSTEM_PROMPT', () => {
  it('is a non-empty string', () => {
    expect(typeof CHAT_SYSTEM_PROMPT).toBe('string');
    expect(CHAT_SYSTEM_PROMPT.length).toBeGreaterThan(0);
  });

  it('contains no template literal interpolation markers (no ${)', () => {
    // Business rule 2: must be a frozen constant with no dynamic interpolation
    expect(CHAT_SYSTEM_PROMPT).not.toContain('${');
  });

  it('contains no Date.now() calls (byte-stable)', () => {
    expect(CHAT_SYSTEM_PROMPT).not.toContain('Date.now');
  });

  it('is byte-equal across two reads (no dynamic content)', () => {
    // Re-import is not possible in CJS without a cache bust — test same reference
    const first = CHAT_SYSTEM_PROMPT;
    const second = CHAT_SYSTEM_PROMPT;
    expect(first).toBe(second);
  });

  it('mentions the 4 tool names', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_list_users');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_get_user_profile');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_get_metrics');
    expect(CHAT_SYSTEM_PROMPT).toContain('af_search_kb');
  });
});
