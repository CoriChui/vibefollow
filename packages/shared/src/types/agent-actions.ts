export const AGENT_ACTION_STATUSES = [
  'pending',
  'confirmed',
  'executed',
  'failed',
  'rolled_back',
] as const;
export type AgentActionStatus = (typeof AGENT_ACTION_STATUSES)[number];

export const CHAT_SURFACES = ['in_app_chat', 'mcp_stdio'] as const;
export type ChatSurface = (typeof CHAT_SURFACES)[number];
