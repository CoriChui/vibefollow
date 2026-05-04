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
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatToolRegistry } from './chat.tool-registry.js';
import { CHAT_SYSTEM_PROMPT } from './system-prompt.js';
import { ANTHROPIC_TOOL_PARAMS } from './tool-definitions.js';
import { CostTracker } from './cost-tracker.js';
import type {
  ChatOrchestratorInput,
  ChatOrchestratorResult,
  AggregatedUsage,
  ChatToolServices,
} from './chat.types.js';

const TOOL_CATALOG_VERSION_MARKER = 'TOOLS@v1';
const MAX_TOKENS = 4096;

@Injectable()
export class ChatOrchestrator {
  private readonly logger = new Logger(ChatOrchestrator.name);
  private readonly costTracker = new CostTracker();

  constructor(
    private readonly anthropicProvider: AnthropicProvider,
    private readonly sessionService: ChatSessionService,
    private readonly toolRegistry: ChatToolRegistry,
    private readonly rag: KnowledgeRagService,
    private readonly embedding: EmbeddingAdapter,
    private readonly trackedUsers: TrackedUsersService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async run(input: ChatOrchestratorInput): Promise<ChatOrchestratorResult> {
    const { sessionId, projectId, founderId, userMessage, pageContext } = input;
    const model = this.config.get('ANTHROPIC_CHAT_MODEL', { infer: true });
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
    };

    let hops = 0;
    let finalMessages: Anthropic.Messages.MessageParam[] = [];

    while (hops <= hopLimit) {
      let response: Anthropic.Message;
      try {
        response = await client.messages.create({
          model,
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

          let toolResult: unknown;
          let isError = false;

          try {
            toolResult = await this.toolRegistry.execute(block.name, block.input, {
              projectId,
              founderId,
              executorKind: 'in-process',
              services: toolServices,
            });
          } catch (err) {
            this.logger.warn({ tool: block.name, error: String(err) }, 'Tool execution failed');
            toolResult = { error: String(err) };
            isError = true;
          }

          toolResultBlocks.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: JSON.stringify(toolResult),
            is_error: isError,
          });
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
