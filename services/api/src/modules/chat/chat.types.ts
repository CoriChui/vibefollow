/**
 * Shared types for the chat module.
 * Imported by orchestrator, session service, tool registry, and tools.
 */

import type Anthropic from '@anthropic-ai/sdk';
import type { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import type { KnowledgeRagService } from '../knowledge-base/index.js';
import type { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import type { PrismaService } from '../../database/prisma.service.js';

/**
 * Context passed to every in-process tool handler.
 * Extends ToolHandlerCtx with typed service container for in-process execution.
 */
export interface ChatToolServices {
  trackedUsers: TrackedUsersService;
  rag: KnowledgeRagService;
  embedding: EmbeddingAdapter;
  prisma: PrismaService;
}

/**
 * Input to the orchestrator's run() method.
 */
export interface ChatOrchestratorInput {
  sessionId: string;
  projectId: string;
  founderId: string;
  userMessage: string;
  pageContext?: string;
}

/**
 * Result from the orchestrator's run() method.
 */
export interface ChatOrchestratorResult {
  messages: Anthropic.Messages.MessageParam[];
  usage: AggregatedUsage;
}

/**
 * Aggregated token usage across all hops in an agent loop.
 */
export interface AggregatedUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * A window of messages loaded from the session, plus the running summary.
 */
export interface SessionWindow {
  messages: SessionMessage[];
  summarySoFar: string | null;
  projectId: string | null;
}

/**
 * A persisted chat message as stored in the DB.
 */
export interface SessionMessage {
  role: 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'system';
  content: unknown;
}
