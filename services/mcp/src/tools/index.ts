import type { ToolDefinition } from '@ai-revenue-manager/mcp-tools';
import { afListUsersTool } from './af-list-users.tool.js';
import { afGetUserProfileTool } from './af-get-user-profile.tool.js';
import { afGetMetricsTool } from './af-get-metrics.tool.js';
import { afSearchKbTool } from './af-search-kb.tool.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: readonly ToolDefinition<any, any>[] = [
  afListUsersTool,
  afGetUserProfileTool,
  afGetMetricsTool,
  afSearchKbTool,
] as const;

export { afListUsersTool, afGetUserProfileTool, afGetMetricsTool, afSearchKbTool };
