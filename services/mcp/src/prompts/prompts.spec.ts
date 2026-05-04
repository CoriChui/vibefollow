/**
 * prompts.spec.ts
 *
 * Tests:
 * 1. Render with all args — messages are returned correctly
 * 2. Missing required arg throws MissingPromptArgError
 * 3. Optional args are silently omitted (no throw)
 * 4. Both prompts are exported in the prompts array
 */

import { MissingPromptArgError } from '@ai-revenue-manager/mcp-tools';
import { prompts, afSummarizeMyWeekPrompt, afAuditUserLifecyclePrompt } from './index.js';

describe('prompts index', () => {
  it('exports exactly 2 prompts', () => {
    expect(prompts).toHaveLength(2);
  });

  it('includes af_summarize_my_week and af_audit_user_lifecycle', () => {
    const names = prompts.map((p) => p.name);
    expect(names).toContain('af_summarize_my_week');
    expect(names).toContain('af_audit_user_lifecycle');
  });
});

describe('af_summarize_my_week', () => {
  it('renders a user message containing the projectId and resource URI', () => {
    const messages = afSummarizeMyWeekPrompt.render({ projectId: 'proj-123' });
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('user');
    expect(messages[0].content).toContain('af://project/proj-123/metrics/weekly');
  });

  it('renders correctly with optional weeks arg', () => {
    const messages = afSummarizeMyWeekPrompt.render({ projectId: 'proj-123', weeks: '4' });
    expect(messages[0].content).toContain('4 week(s)');
  });

  it('defaults to 1 week label when weeks is omitted', () => {
    const messages = afSummarizeMyWeekPrompt.render({ projectId: 'proj-123' });
    expect(messages[0].content).toContain('1 week');
  });

  it('throws MissingPromptArgError when projectId is missing', () => {
    expect(() => afSummarizeMyWeekPrompt.render({})).toThrow(MissingPromptArgError);
  });

  it('MissingPromptArgError carries the missing arg name', () => {
    try {
      afSummarizeMyWeekPrompt.render({});
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(MissingPromptArgError);
      expect((e as MissingPromptArgError).missingArgs).toContain('projectId');
    }
  });
});

describe('af_audit_user_lifecycle', () => {
  it('renders a user message containing both the userId and projectId resource URIs', () => {
    const messages = afAuditUserLifecyclePrompt.render({
      projectId: 'proj-abc',
      userId: 'user-xyz',
    });
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('user');
    expect(messages[0].content).toContain('af://user/user-xyz/profile');
    expect(messages[0].content).toContain('af://project/proj-abc');
  });

  it('throws MissingPromptArgError when projectId is missing', () => {
    expect(() => afAuditUserLifecyclePrompt.render({ userId: 'user-xyz' })).toThrow(
      MissingPromptArgError,
    );
  });

  it('throws MissingPromptArgError when userId is missing', () => {
    expect(() => afAuditUserLifecyclePrompt.render({ projectId: 'proj-abc' })).toThrow(
      MissingPromptArgError,
    );
  });

  it('throws MissingPromptArgError listing all missing required args', () => {
    try {
      afAuditUserLifecyclePrompt.render({});
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(MissingPromptArgError);
      const missing = (e as MissingPromptArgError).missingArgs;
      expect(missing).toContain('projectId');
      expect(missing).toContain('userId');
    }
  });
});
