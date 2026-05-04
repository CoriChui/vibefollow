/**
 * McpLoopbackService
 *
 * Core dispatcher for MCP loopback endpoints. Handles tool invocations and resource reads,
 * applying PII masking, enforcing project scope, and writing agent_actions audit rows.
 *
 * Write tools (confirmationRequired: true) follow a two-call flow:
 *   1. First call (no confirmationToken): creates a ConfirmationToken and returns
 *      { ok: false, code: 'confirmation_required', token, message }.
 *   2. Second call (with confirmationToken): consumes the token (single-use, 60s TTL),
 *      verifies toolName matches, then dispatches the tool handler.
 */

import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ChatSurface } from '@prisma/client';
import { ToolRegistry, UnknownToolError } from '@ai-revenue-manager/mcp-tools';
import type {
  ConfirmationStore,
  ConfirmationToken,
  PendingAction,
} from '@ai-revenue-manager/mcp-tools';
import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import type { ResourceContents } from '@ai-revenue-manager/mcp-tools';
import { PrismaService } from '../../database/prisma.service.js';
import { TrackedUsersService } from '../tracked-users/tracked-users.service.js';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { EmbeddingAdapter } from '../ai-engine/embedding.adapter.js';
import { afGetMetricsTool } from '../chat/tools/af-get-metrics.tool.js';
import { afGetUserProfileTool } from '../chat/tools/af-get-user-profile.tool.js';
import { afListUsersTool } from '../chat/tools/af-list-users.tool.js';
import { afSearchKbTool } from '../chat/tools/af-search-kb.tool.js';
import { applyPiiMaskToUser, applyPiiMaskToUserList } from './pii-mask.js';
import { McpResourcesRegistry, ForbiddenUriScopeError } from './mcp-resources.registry.js';
import { CONFIRMATION_STORE } from '../chat/confirmation/confirmation.module.js';
import type { ChatToolServices } from '../chat/chat.types.js';

export interface McpCallCtx {
  projectId: string;
  founderId: string;
  apiKeyId: string;
  scopes: string[];
  ipAddress: string;
  idempotencyKey?: string;
  confirmationToken?: string;
}

export interface InvokeToolResult {
  result: unknown;
  rowCount?: number;
}

/** Apply PII mask to tool results that contain user data. */
function applyPiiToResult(toolName: string, result: unknown, scopes: string[]): unknown {
  if (result == null || typeof result !== 'object') return result;

  // af_list_users returns { users: [...], rowCount: number }
  if (toolName === 'af_list_users') {
    const r = result as {
      users?: { email?: string | null; [k: string]: unknown }[];
      rowCount?: number;
    };
    if (Array.isArray(r.users)) {
      return { ...r, users: applyPiiMaskToUserList(r.users, scopes) };
    }
  }

  // af_get_user_profile returns { ok: true, user: {...}, ... } or { ok: false, ... }
  if (toolName === 'af_get_user_profile') {
    const r = result as { ok?: boolean; user?: { email?: string | null; [k: string]: unknown } };
    if (r.ok === true && r.user) {
      return { ...r, user: applyPiiMaskToUser(r.user, scopes) };
    }
  }

  return result;
}

@Injectable()
export class McpLoopbackService {
  private readonly logger = new Logger(McpLoopbackService.name);
  private readonly toolRegistry = new ToolRegistry();

  constructor(
    private readonly prisma: PrismaService,
    private readonly trackedUsers: TrackedUsersService,
    private readonly rag: KnowledgeRagService,
    private readonly embedding: EmbeddingAdapter,
    private readonly resourcesRegistry: McpResourcesRegistry,
    @Inject(CONFIRMATION_STORE) private readonly confirmationStore: ConfirmationStore,
  ) {
    this.toolRegistry.register(afGetMetricsTool);
    this.toolRegistry.register(afGetUserProfileTool);
    this.toolRegistry.register(afListUsersTool);
    this.toolRegistry.register(afSearchKbTool);
  }

  /**
   * Dispatch a tool call by name, apply PII masking, and write an audit row.
   *
   * For write tools (confirmationRequired: true):
   *   - No token → returns confirmation_required envelope with a fresh token.
   *   - With token → consumes the token, verifies toolName, then dispatches.
   */
  async invokeTool(toolName: string, args: unknown, ctx: McpCallCtx): Promise<InvokeToolResult> {
    const tool = this.toolRegistry.get(toolName);

    if (!tool) {
      await this.writeAgentAction(toolName, args, ctx, 'failed', `Unknown tool: ${toolName}`);
      throw new NotFoundException({
        errors: [{ code: 'unknown_tool', message: `Tool '${toolName}' is not registered.` }],
      });
    }

    // ── Confirmation gate for destructive tools ────────────────────────────────
    if (tool.confirmationRequired) {
      if (!ctx.confirmationToken) {
        // First call: mint a confirmation token and return early
        const pendingAction: PendingAction = {
          toolName,
          args: args as Record<string, unknown>,
          founderId: ctx.founderId,
          projectId: ctx.projectId,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        };
        const token: ConfirmationToken = await this.confirmationStore.create(pendingAction);
        return {
          result: {
            ok: false,
            code: 'confirmation_required',
            token,
            message: 'This action requires confirmation. Re-call with confirmationToken in body.',
          },
          rowCount: undefined,
        };
      }

      // Second call: consume and verify the token
      const action = await this.confirmationStore.consume(ctx.confirmationToken);
      if (!action) {
        return {
          result: {
            ok: false,
            code: 'invalid_token',
            message: 'Confirmation token invalid or expired.',
          },
          rowCount: undefined,
        };
      }

      if (action.toolName !== toolName) {
        return {
          result: {
            ok: false,
            code: 'token_tool_mismatch',
            message: `Token was issued for '${action.toolName}', not '${toolName}'.`,
          },
          rowCount: undefined,
        };
      }
    }

    // ── Dispatch ────────────────────────────────────────────────────────────────
    const services: ChatToolServices = {
      trackedUsers: this.trackedUsers,
      rag: this.rag,
      embedding: this.embedding,
      prisma: this.prisma,
    };

    const handlerCtx: ToolHandlerCtx & { scopes?: string[] } = {
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      executorKind: 'in-process',
      services,
      idempotencyKey: ctx.idempotencyKey,
      scopes: ctx.scopes,
    };

    let result: unknown;
    let status: 'executed' | 'failed' = 'executed';
    let errorMessage: string | null = null;

    try {
      result = await this.toolRegistry.execute(toolName, args, handlerCtx);
      result = applyPiiToResult(toolName, result, ctx.scopes);
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : String(err);

      if (err instanceof UnknownToolError) {
        await this.writeAgentAction(toolName, args, ctx, 'failed', errorMessage);
        throw new NotFoundException({
          errors: [{ code: 'unknown_tool', message: `Tool '${toolName}' is not registered.` }],
        });
      }

      await this.writeAgentAction(toolName, args, ctx, status, errorMessage);
      throw err;
    }

    await this.writeAgentAction(toolName, args, ctx, status, errorMessage);

    const resultObj = result as Record<string, unknown> | null;
    return {
      result,
      rowCount:
        resultObj && typeof resultObj['rowCount'] === 'number' ? resultObj['rowCount'] : undefined,
    };
  }

  /**
   * Read a resource by URI, validate project scope, apply PII masking, and write an audit row.
   */
  async readResource(uri: string, ctx: McpCallCtx): Promise<ResourceContents> {
    const toolName = `resource:${uri}`;

    const match = this.resourcesRegistry.registry.match(uri);
    if (!match) {
      await this.writeAgentAction(toolName, { uri }, ctx, 'failed', 'unknown_resource');
      throw new NotFoundException({
        errors: [{ code: 'unknown_resource', message: `Resource URI '${uri}' is not recognised.` }],
      });
    }

    const handlerCtx: ToolHandlerCtx & { scopes?: string[] } = {
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      executorKind: 'in-process',
      services: {
        trackedUsers: this.trackedUsers,
        rag: this.rag,
        embedding: this.embedding,
        prisma: this.prisma,
      },
      scopes: ctx.scopes,
    };

    let result: ResourceContents;
    let status: 'executed' | 'failed' = 'executed';
    let errorMessage: string | null = null;

    try {
      result = await match.template.handler(match.params, handlerCtx);
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : String(err);

      if (err instanceof ForbiddenUriScopeError) {
        await this.writeAgentAction(toolName, { uri }, ctx, status, errorMessage);
        throw new ForbiddenException({
          errors: [{ code: 'forbidden_uri_scope', message: err.message }],
        });
      }

      await this.writeAgentAction(toolName, { uri }, ctx, status, errorMessage);
      throw err;
    }

    await this.writeAgentAction(toolName, { uri }, ctx, status, errorMessage);
    return result;
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private async writeAgentAction(
    toolName: string,
    args: unknown,
    ctx: McpCallCtx,
    status: 'executed' | 'failed',
    errorMessage: string | null,
  ): Promise<void> {
    try {
      await this.prisma.agentAction.create({
        data: {
          surface: ChatSurface.mcp_stdio,
          apiKeyId: ctx.apiKeyId,
          projectId: ctx.projectId,
          founderId: ctx.founderId,
          toolName,
          argsJson: args as never,
          status,
          idempotencyKey: ctx.idempotencyKey ?? null,
          ipAddress: ctx.ipAddress,
          errorMessage,
        },
      });
    } catch (err) {
      // Agent action logging failure must NOT bubble up to the caller.
      this.logger.error(
        { err, toolName, projectId: ctx.projectId },
        'Failed to write agent_action row',
      );
    }
  }
}
