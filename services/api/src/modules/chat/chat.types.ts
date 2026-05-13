/**
 * Shared types for the chat module.
 * Imported by orchestrator, session service, tool registry, and tools.
 */

import type Anthropic from '@anthropic-ai/sdk';
import type { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import type { KnowledgeRagService } from '../knowledge-base/index.js';
import type { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { DraftActionsService } from '../drafts/drafts.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { ApiKeyService } from '../api-keys/api-key.service.js';
import type { ProjectsService } from '../projects/projects.service.js';
import type { ComponentPatchService } from '../templates/components/component-patch.service.js';
import type { DryRunCountService } from '../trigger-rules/dry-run-count.service.js';
import type { AgentActionWriter } from './agent-action-writer.service.js';
import type { ReplyDraftService } from '../reply-handling/reply-draft.service.js';
import type { AudiencesService } from '../audiences/audiences.service.js';
import type { SequencesService } from '../sequences/sequences.service.js';
import type { SequenceEnrollmentService } from '../sequences/sequence-enrollment.service.js';
import type { TestEmailService } from '../email-sending/test-email.service.js';
import type { InsightsService } from '../insights/insights.service.js';
import type { MetricsCatalogueService } from './metrics-catalogue.service.js';
import type { ConfirmationStore } from '@ai-revenue-manager/mcp-tools';
import type { ChatSseEvent } from './chat.sse-events.js';

/**
 * Context passed to every in-process tool handler.
 * Extends ToolHandlerCtx with typed service container for in-process execution.
 */
export interface ChatToolServices {
  trackedUsers: TrackedUsersService;
  rag: KnowledgeRagService;
  embedding: EmbeddingAdapter;
  prisma: PrismaService;
  /** Write-tool services (present when write tools are registered). */
  drafts?: DraftActionsService;
  settings?: SettingsService;
  apiKeys?: ApiKeyService;
  projects?: ProjectsService;
  componentPatch?: ComponentPatchService;
  /** DryRunCountService — present when trigger-rule tools are registered. */
  dryRunCount?: DryRunCountService;
  agentActionWriter?: AgentActionWriter;
  /** ReplyDraftService — present when reply-copilot tools are registered. */
  replyDraftService?: ReplyDraftService;
  /** AudiencesService — present when audience tools are registered. */
  audiencesService?: AudiencesService;
  /** SequencesService — present when sequence tools are registered. */
  sequencesService?: SequencesService;
  /** SequenceEnrollmentService — present when sequence enrollment tools are registered. */
  sequenceEnrollmentService?: SequenceEnrollmentService;
  /** TestEmailService — present when af_send_test_email is registered. */
  testEmailService?: TestEmailService;
  /** InsightsService — present when af_list_insights is registered. */
  insightsService?: InsightsService;
  /** MetricsCatalogueService — present when af_list_metrics / af_query_metric are registered. */
  metricsCatalogue?: MetricsCatalogueService;
  /**
   * ConfirmationStore — exposed so non-destructive preview tools (e.g.
   * af_preview_set_component_slot, af_preview_set_component_style) can
   * pre-create a confirmation token bound to af_apply_component_change.
   * Lets the founder confirm via UI button without forcing the agent
   * to interpret natural-language "yes".
   */
  confirmationStore?: ConfirmationStore;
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
  /** Optional event emitter for streaming SSE events mid-run (e.g. confirmation_required, model_switched). */
  emitEvent?: (event: ChatSseEvent) => void;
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
