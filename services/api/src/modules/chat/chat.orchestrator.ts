/**
 * ChatOrchestrator — agent loop with hop limit.
 *
 * Builds a 4-block cacheable system array and drives the Anthropic Messages API.
 * Mirrors the pattern from claude-draft.service.ts for Anthropic SDK usage.
 *
 * System blocks:
 *   0: CHAT_SYSTEM_PROMPT       { type:'text', cache_control:{type:'ephemeral'} }
 *   1: project KB excerpt        { type:'text', cache_control:{type:'ephemeral'} }
 *   2: TOOL_CATALOG_VERSION_MARKER { type:'text' }
 *   3: dynamicSessionContext     { type:'text' } — page context + summary
 *
 * Confirmation flow (feature 05):
 *   When the LLM calls a tool with confirmationRequired: true:
 *   1. A ConfirmationToken is created via RedisConfirmationStore.create()
 *   2. A `confirmation_required` SSE event is emitted with the token
 *   3. A `tool_result` "pending" block is returned to the LLM, and the loop continues
 *   4. On the next user turn that includes the token in args (`confirmationToken` field),
 *      the orchestrator calls ConfirmationStore.consume(token) and invokes the real handler
 *
 * Model routing:
 *   - Default model: Haiku (fast, cheap)
 *   - Promoted model: Sonnet (used when write tools are detected in the conversation)
 *   - ChatModelRouterService is consulted at the start of every turn
 *   - A `model_switched` SSE event is emitted when the model changes
 */

import { Injectable, Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';
import type { ConfirmationStore, PendingAction } from '@ai-revenue-manager/mcp-tools';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { DraftActionsService } from '../drafts/drafts.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ApiKeyService } from '../api-keys/api-key.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { TemplatePatchService } from '../templates/template-patch.service.js';
import { DryRunCountService } from '../trigger-rules/dry-run-count.service.js';
import { ReplyDraftService } from '../reply-handling/reply-draft.service.js';
import { AudiencesService } from '../audiences/audiences.service.js';
import { SequencesService } from '../sequences/sequences.service.js';
import { SequenceEnrollmentService } from '../sequences/sequence-enrollment.service.js';
import { AgentActionWriter } from './agent-action-writer.service.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatToolRegistry } from './chat.tool-registry.js';
import { ChatModelRouterService } from './model-router/chat-model-router.service.js';
import { CONFIRMATION_STORE } from './confirmation/confirmation.module.js';
import { CHAT_SYSTEM_PROMPT } from './system-prompt.js';
import { ANTHROPIC_TOOL_PARAMS, TOOL_DEFINITIONS } from './tool-definitions.js';
import { CostTracker } from './cost-tracker.js';
import type {
  ChatOrchestratorInput,
  ChatOrchestratorResult,
  AggregatedUsage,
  ChatToolServices,
} from './chat.types.js';

const TOOL_CATALOG_VERSION_MARKER = 'TOOLS@v1';
const MAX_TOKENS = 4096;

/** Field name in LLM args carrying the confirmation token on a retry call. */
const CONFIRMATION_TOKEN_FIELD = 'confirmationToken';

@Injectable()
export class ChatOrchestrator {
  private readonly logger = new Logger(ChatOrchestrator.name);
  private readonly costTracker = new CostTracker();

  constructor(
    private readonly anthropicProvider: AnthropicProvider,
    private readonly sessionService: ChatSessionService,
    private readonly toolRegistry: ChatToolRegistry,
    private readonly modelRouter: ChatModelRouterService,
    @Inject(CONFIRMATION_STORE) private readonly confirmationStore: ConfirmationStore,
    private readonly rag: KnowledgeRagService,
    private readonly embedding: EmbeddingAdapter,
    private readonly trackedUsers: TrackedUsersService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    // Write-tool services — optional in tests but required in production
    private readonly drafts: DraftActionsService,
    private readonly settings: SettingsService,
    private readonly apiKeys: ApiKeyService,
    private readonly projects: ProjectsService,
    private readonly templatePatch: TemplatePatchService,
    private readonly dryRunCount: DryRunCountService,
    private readonly agentActionWriter: AgentActionWriter,
    private readonly replyDraftService: ReplyDraftService,
    private readonly audiencesService: AudiencesService,
    private readonly sequencesService: SequencesService,
    private readonly sequenceEnrollmentService: SequenceEnrollmentService,
  ) {}

  async run(input: ChatOrchestratorInput): Promise<ChatOrchestratorResult> {
    const { sessionId, projectId, founderId, userMessage, pageContext, emitEvent } = input;
    const hopLimit = this.config.get('CHAT_TOOL_HOP_LIMIT', { infer: true });

    // 1. Load session window
    const window = await this.sessionService.loadWindow(sessionId);
    const summarySoFar = window.summarySoFar ?? '';

    // 2. Load project KB excerpt (top-3 chunks for general context)
    const projectKbExcerpt = await this.loadProjectKbExcerpt(projectId);

    // 3. Build 4-block system array
    const system: Anthropic.Messages.TextBlockParam[] = [
      {
        type: 'text',
        text: CHAT_SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'text',
        text: projectKbExcerpt,
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'text',
        text: TOOL_CATALOG_VERSION_MARKER,
      },
      {
        type: 'text',
        text: `Page: ${pageContext ?? 'unknown'}\nSummary: ${summarySoFar}`,
      },
    ];

    // 4. Build message history from window
    const priorMessages: Anthropic.Messages.MessageParam[] = this.buildMessageHistory(
      window.messages,
    );

    // 5. Agent loop
    const allMessages: Anthropic.Messages.MessageParam[] = [...priorMessages];
    allMessages.push({ role: 'user', content: userMessage });

    const aggregatedUsage: AggregatedUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };

    const client = this.anthropicProvider.getClient();
    const toolServices: ChatToolServices = {
      trackedUsers: this.trackedUsers,
      rag: this.rag,
      embedding: this.embedding,
      prisma: this.prisma,
      // Write-tool services
      drafts: this.drafts,
      settings: this.settings,
      apiKeys: this.apiKeys,
      projects: this.projects,
      templatePatch: this.templatePatch,
      dryRunCount: this.dryRunCount,
      agentActionWriter: this.agentActionWriter,
      replyDraftService: this.replyDraftService,
      audiencesService: this.audiencesService,
      sequencesService: this.sequencesService,
      sequenceEnrollmentService: this.sequenceEnrollmentService,
    };

    let hops = 0;
    let finalMessages: Anthropic.Messages.MessageParam[] = [];

    // Track the active model for this run (starts at Haiku by default)
    let currentModel = this.modelRouter.haikuModel;

    while (hops <= hopLimit) {
      // ── Model routing: detect if write tools are needed for this turn ──
      const willInvokeWriteTools = this.detectWriteToolNeed(allMessages);
      const resolution = this.modelRouter.resolveModel({
        willInvokeWriteTools,
        currentModel,
      });

      if (resolution.switched && emitEvent) {
        emitEvent({
          type: 'model_switched',
          from: resolution.from ?? currentModel,
          to: resolution.model,
        });
      }
      currentModel = resolution.model;

      let response: Anthropic.Message;
      try {
        response = await client.messages.create({
          model: currentModel,
          max_tokens: MAX_TOKENS,
          system,
          tools: ANTHROPIC_TOOL_PARAMS as Anthropic.Messages.Tool[],
          messages: allMessages,
        });
      } catch (err) {
        this.logger.error({ error: String(err) }, 'Anthropic API call failed in chat orchestrator');
        throw err;
      }

      // Accumulate usage
      const usage = response.usage;
      aggregatedUsage.inputTokens += usage.input_tokens;
      aggregatedUsage.outputTokens += usage.output_tokens;
      aggregatedUsage.cacheReadTokens +=
        (usage as { cache_read_input_tokens?: number | null }).cache_read_input_tokens ?? 0;
      aggregatedUsage.cacheWriteTokens +=
        (usage as { cache_creation_input_tokens?: number | null }).cache_creation_input_tokens ?? 0;

      // Append assistant response to message list
      const assistantMessage: Anthropic.Messages.MessageParam = {
        role: 'assistant',
        content: response.content,
      };
      allMessages.push(assistantMessage);
      finalMessages = [...allMessages];

      if (response.stop_reason === 'end_turn') {
        break;
      }

      if (response.stop_reason === 'tool_use') {
        // Dispatch tool calls
        const toolResultBlocks: Anthropic.Messages.ToolResultBlockParam[] = [];

        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;

          const toolName = block.name;
          const toolArgs = block.input as Record<string, unknown>;
          const toolUseId = block.id;

          // Look up the tool definition to check confirmationRequired
          const toolDef = TOOL_DEFINITIONS.find((t) => t.name === toolName);

          if (toolDef?.confirmationRequired) {
            const suppliedToken = toolArgs[CONFIRMATION_TOKEN_FIELD];

            if (suppliedToken && typeof suppliedToken === 'string') {
              // Second call: token present — attempt to consume it
              const pendingAction = await this.confirmationStore.consume(suppliedToken);

              if (!pendingAction) {
                // Token invalid, expired, or already consumed
                this.logger.warn(
                  { tool: toolName, toolUseId },
                  'Confirmation token invalid or expired',
                );
                toolResultBlocks.push({
                  type: 'tool_result',
                  tool_use_id: toolUseId,
                  content: JSON.stringify({
                    ok: false,
                    code: 'invalid_token',
                    message: 'Confirmation token is invalid or expired.',
                  }),
                  is_error: true,
                });
              } else {
                // Token valid — invoke the tool handler with original args + idempotency key
                const originalArgs = { ...pendingAction.args };
                let toolResult: unknown;
                let isError = false;

                try {
                  toolResult = await this.toolRegistry.execute(toolName, originalArgs, {
                    projectId,
                    founderId,
                    executorKind: 'in-process',
                    services: toolServices,
                    idempotencyKey: suppliedToken,
                  });
                } catch (err) {
                  this.logger.warn(
                    { tool: toolName, error: String(err) },
                    'Tool execution failed after confirmation',
                  );
                  toolResult = { error: String(err) };
                  isError = true;
                }

                toolResultBlocks.push({
                  type: 'tool_result',
                  tool_use_id: toolUseId,
                  content: JSON.stringify(toolResult),
                  is_error: isError,
                });
              }
            } else {
              // First call: no token — create pending action and emit SSE
              const pendingAction: PendingAction = {
                toolName,
                args: toolArgs,
                founderId,
                projectId,
                createdAt: new Date(),
                expiresAt: new Date(Date.now() + 60_000),
              };

              const token = await this.confirmationStore.create(pendingAction);

              if (emitEvent) {
                emitEvent({
                  type: 'confirmation_required',
                  toolUseId,
                  toolName,
                  args: toolArgs,
                  token,
                });
              }

              // Return a "pending" tool result so the LLM can continue the conversation
              toolResultBlocks.push({
                type: 'tool_result',
                tool_use_id: toolUseId,
                content:
                  `Confirmation required. The action has been queued with token. ` +
                  `POST /api/chat/sessions/:id/confirmations with the token, then resend your message ` +
                  `including the confirmationToken field to execute this action.`,
                is_error: false,
              });
            }
          } else {
            // No confirmation required — invoke directly
            let toolResult: unknown;
            let isError = false;

            try {
              toolResult = await this.toolRegistry.execute(toolName, toolArgs, {
                projectId,
                founderId,
                executorKind: 'in-process',
                services: toolServices,
              });
            } catch (err) {
              this.logger.warn({ tool: toolName, error: String(err) }, 'Tool execution failed');
              toolResult = { error: String(err) };
              isError = true;
            }

            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: toolUseId,
              content: JSON.stringify(toolResult),
              is_error: isError,
            });
          }
        }

        // Append tool results
        allMessages.push({
          role: 'user',
          content: toolResultBlocks,
        });

        hops++;
        continue;
      }

      // Unknown stop reason — break out
      this.logger.warn(
        { stop_reason: response.stop_reason },
        'Unexpected stop_reason, ending loop',
      );
      break;
    }

    if (hops > hopLimit) {
      this.logger.warn({ hops, hopLimit }, 'Chat hop limit exceeded');
      // Append a tool_result error message for hop limit
      allMessages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'hop_limit_exceeded',
            content: JSON.stringify({ error: 'Hop limit exceeded', hops }),
            is_error: true,
          },
        ],
      });
    }

    return {
      messages: finalMessages,
      usage: aggregatedUsage,
    };
  }

  /**
   * Detect if the current message history contains any write tool invocations
   * (i.e. tool_use blocks whose tool has confirmationRequired: true or destructive: true).
   * Used to decide whether to promote to Sonnet for the next turn.
   */
  private detectWriteToolNeed(messages: Anthropic.Messages.MessageParam[]): boolean {
    const writeToolNames = new Set(
      TOOL_DEFINITIONS.filter((t) => t.destructive || t.confirmationRequired).map((t) => t.name),
    );

    for (const msg of messages) {
      if (msg.role !== 'assistant') continue;
      const content = msg.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        const typedBlock = block as { type: string; name?: string };
        if (
          typedBlock.type === 'tool_use' &&
          typedBlock.name &&
          writeToolNames.has(typedBlock.name)
        ) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Load a brief KB excerpt for project context (top-3 generic chunks).
   * Falls back to empty string if no KB content exists.
   */
  private async loadProjectKbExcerpt(projectId: string): Promise<string> {
    try {
      // Use a generic embedding query to retrieve the most general KB content
      const genericQuery = 'product overview features';
      const embedding = await this.embedding.embedOne(genericQuery);
      const chunks = await this.rag.queryTopK(projectId, embedding, 3);

      if (chunks.length === 0) return '';

      return chunks.map((c) => c.content).join('\n\n');
    } catch {
      // KB may be empty for new projects — not an error
      return '';
    }
  }

  /**
   * Build Anthropic MessageParam array from stored session messages.
   * Stored messages have role: user|assistant|tool_call|tool_result|system.
   * Anthropic API only accepts user|assistant roles in messages array.
   */
  private buildMessageHistory(
    messages: Array<{ role: string; content: unknown }>,
  ): Anthropic.Messages.MessageParam[] {
    const result: Anthropic.Messages.MessageParam[] = [];

    for (const msg of messages) {
      if (msg.role === 'user' || msg.role === 'assistant') {
        result.push({
          role: msg.role,
          content:
            typeof msg.content === 'string'
              ? msg.content
              : (msg.content as Anthropic.Messages.ContentBlock[]),
        });
      }
      // Skip tool_call, tool_result, system — these are handled separately
    }

    return result;
  }
}
