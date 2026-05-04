export const CHAT_ROLES = ['user', 'assistant', 'tool_call', 'tool_result', 'system'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export const CHAT_MODEL_TIERS = ['haiku', 'sonnet', 'opus'] as const;
export type ChatModelTier = (typeof CHAT_MODEL_TIERS)[number];
