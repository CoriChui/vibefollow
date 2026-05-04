import type { ToolDefinition } from '@ai-revenue-manager/mcp-tools';
import { afListUsersTool } from './af-list-users.tool.js';
import { afGetUserProfileTool } from './af-get-user-profile.tool.js';
import { afGetMetricsTool } from './af-get-metrics.tool.js';
import { afSearchKbTool } from './af-search-kb.tool.js';
import { afPauseUserTool } from './af-pause-user.tool.js';
import { afResumeUserTool } from './af-resume-user.tool.js';
import { afEditDraftTool } from './af-edit-draft.tool.js';
import { afApproveDraftTool } from './af-approve-draft.tool.js';
import { afSkipDraftTool } from './af-skip-draft.tool.js';
import { afPostponeDraftTool } from './af-postpone-draft.tool.js';
import { afChangeSettingsTool } from './af-change-settings.tool.js';
import { afSendTestEmailTool } from './af-send-test-email.tool.js';
import { afRevokeApiKeyTool } from './af-revoke-api-key.tool.js';
import { afPauseProjectTool } from './af-pause-project.tool.js';
import { afResumeProjectTool } from './af-resume-project.tool.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: readonly ToolDefinition<any, any>[] = [
  afListUsersTool,
  afGetUserProfileTool,
  afGetMetricsTool,
  afSearchKbTool,
  afPauseUserTool,
  afResumeUserTool,
  afEditDraftTool,
  afApproveDraftTool,
  afSkipDraftTool,
  afPostponeDraftTool,
  afChangeSettingsTool,
  afSendTestEmailTool,
  afRevokeApiKeyTool,
  afPauseProjectTool,
  afResumeProjectTool,
] as const;

export {
  afListUsersTool,
  afGetUserProfileTool,
  afGetMetricsTool,
  afSearchKbTool,
  afPauseUserTool,
  afResumeUserTool,
  afEditDraftTool,
  afApproveDraftTool,
  afSkipDraftTool,
  afPostponeDraftTool,
  afChangeSettingsTool,
  afSendTestEmailTool,
  afRevokeApiKeyTool,
  afPauseProjectTool,
  afResumeProjectTool,
};
