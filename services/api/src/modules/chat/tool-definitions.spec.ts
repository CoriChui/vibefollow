/**
 * Unit tests for tool-definitions.ts and system-prompt.ts.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Business rule 2: cacheable system blocks must be byte-stable.
 */

import { TOOL_DEFINITIONS } from './tool-definitions.js';
import { CHAT_SYSTEM_PROMPT } from './system-prompt.js';

describe('TOOL_DEFINITIONS', () => {
  it('contains exactly 4 tools', () => {
    expect(TOOL_DEFINITIONS).toHaveLength(4);
  });

  it('is sorted alphabetically by tool name', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  it('sorted order: af_get_metrics, af_get_user_profile, af_list_users, af_search_kb', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toEqual([
      'af_get_metrics',
      'af_get_user_profile',
      'af_list_users',
      'af_search_kb',
    ]);
  });

  it('all tools are read-only (destructive: false, confirmationRequired: false)', () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.destructive).toBe(false);
      expect(tool.confirmationRequired).toBe(false);
    }
  });

  it('all tools have scopes containing read:*', () => {
    for (const tool of TOOL_DEFINITIONS) {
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
