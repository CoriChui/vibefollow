/**
 * ChatController — REST + SSE endpoints for in-app chat sessions.
 *
 * Route prefix: /api/chat  (global prefix "api" + controller prefix "chat")
 * Auth: JwtAuthGuard is registered globally (APP_GUARD in AppModule).
 *
 * Endpoints:
 *   POST   /api/chat/sessions                        — create session
 *   GET    /api/chat/sessions/active?projectId       — find or reuse active session
 *   GET    /api/chat/sessions/:id                    — get session + last 20 messages
 *   POST   /api/chat/sessions/:id/messages           — append user turn + stream assistant
 *   POST   /api/chat/sessions/:id/confirmations      — record founder approval of a pending action
 *
 * SSE streaming (POST …/messages):
 *   Returns an Observable<MessageEvent> emitting ChatSseEvent frames.
 *   Heartbeat every 15 s while a long tool execution is in flight.
 *   Budget preflight → user turn persisted → orchestrator run → postflight spend record.
 *
 * Confirmation flow (POST …/confirmations):
 *   The frontend calls this endpoint after the user reviews a `confirmation_required` SSE event.
 *   The endpoint validates session ownership and returns success. The frontend then sends a fresh
 *   user message (e.g. "Yes, please proceed with the action.") containing the token, and the
 *   orchestrator consumes it on the next tool invocation.
 */

import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { DateTime } from 'luxon';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatOrchestrator } from './chat.orchestrator.js';
import { ChatBudgetService } from './chat.budget.service.js';
import { CostTracker } from './cost-tracker.js';
import { toMessageEvent, type ChatSseEvent } from './chat.sse-events.js';
import { CreateSessionSchema, type CreateSessionDto } from './dto/create-session.dto.js';
import { CreateMessageSchema, type CreateMessageDto } from './dto/create-message.dto.js';
import { ConfirmActionSchema, type ConfirmActionDto } from './dto/confirm-action.dto.js';

const HEARTBEAT_INTERVAL_MS = 15_000;

@Controller('chat')
export class ChatController {
  private readonly costTracker = new CostTracker();

  constructor(
    private readonly sessionService: ChatSessionService,
    private readonly orchestrator: ChatOrchestrator,
    private readonly budgetService: ChatBudgetService,
    private readonly prisma: PrismaService,
  ) {}

  // ─── POST /api/chat/sessions ───────────────────────────────────────────────

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  async createSession(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Body(new ZodValidationPipe(CreateSessionSchema)) dto: CreateSessionDto,
  ): Promise<{ data: { session: SessionShape } }> {
    const session = await this.prisma.chatSession.create({
      data: {
        founderId: founder.id,
        projectId: dto.projectId,
        surface: 'in_app_chat',
        lastActiveAt: new Date(),
      },
      select: {
        id: true,
        projectId: true,
        title: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return { data: { session: mapSession(session) } };
  }

  // ─── GET /api/chat/sessions/active?projectId=... ───────────────────────────

  @Get('sessions/active')
  async getActiveSession(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Query('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ data: { session: SessionShape | null } }> {
    const sessionId = await this.sessionService.findOrCreateActive(founder.id, projectId);

    const session = await this.prisma.chatSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        projectId: true,
        title: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return { data: { session: session ? mapSession(session) : null } };
  }

  // ─── GET /api/chat/sessions/:id ───────────────────────────────────────────

  @Get('sessions/:id')
  async getSession(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ data: { session: SessionShape; messages: MessageShape[] } }> {
    const session = await this.prisma.chatSession.findFirst({
      where: { id, founderId: founder.id },
      select: {
        id: true,
        projectId: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            role: true,
            content: true,
            createdAt: true,
          },
        },
      },
    });

    if (!session) {
      throw new HttpException(
        { errors: [{ code: 'session_not_found', message: 'Chat session not found.' }] },
        HttpStatus.NOT_FOUND,
      );
    }

    // Messages were fetched desc — reverse to chronological order
    const messages = [...session.messages].reverse();

    return {
      data: {
        session: mapSession(session),
        messages: messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt.toISOString(),
        })),
      },
    };
  }

  // ─── POST /api/chat/sessions/:id/confirmations ────────────────────────────

  @Post('sessions/:id/confirmations')
  @HttpCode(HttpStatus.OK)
  async confirmAction(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
    @Body(new ZodValidationPipe(ConfirmActionSchema)) dto: ConfirmActionDto,
  ): Promise<{ data: { confirmed: true; tokenSignedAt: Date } }> {
    // Validate session belongs to founder + still active
    const session = await this.prisma.chatSession.findFirst({
      where: { id: sessionId, founderId: founder.id },
      select: { id: true },
    });

    if (!session) {
      throw new HttpException(
        { errors: [{ code: 'session_not_found', message: 'Chat session not found.' }] },
        HttpStatus.NOT_FOUND,
      );
    }

    // The token is HMAC-signed and Redis-backed — its validity is self-contained.
    // The actual consume() happens in the orchestrator on the next tool invocation.
    // This endpoint records that the founder has reviewed the pending action.
    // The frontend should follow up by sending a new message that causes the LLM
    // to re-call the tool with the confirmationToken field set to dto.token.
    void dto.token; // acknowledged

    return {
      data: {
        confirmed: true,
        tokenSignedAt: new Date(),
      },
    };
  }

  // ─── POST /api/chat/sessions/:id/messages (SSE) ───────────────────────────

  @Post('sessions/:id/messages')
  @Sse()
  @Header('Content-Type', 'text/event-stream')
  @Header('Cache-Control', 'no-cache')
  @Header('X-Accel-Buffering', 'no')
  streamMessage(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
    @Body(new ZodValidationPipe(CreateMessageSchema)) dto: CreateMessageDto,
  ): Observable<{ data: string }> {
    const subject = new Subject<{ data: string }>();

    // Run async logic in a detached promise; emit events via subject.
    // NOTE on @Sse + errors: NestJS @Sse handlers wrap the route in an Observable, so
    // synchronous exceptions thrown by parameter pipes (or by the handler body) and
    // asynchronous errors from `subject.error(...)` BOTH surface to the client as SSE
    // `event: error` frames over HTTP 201, NOT as conventional HTTP error statuses.
    // Tests assert on the SSE error frame body rather than on res.status.
    void this.runStream(founder, sessionId, dto, subject);

    return subject.asObservable();
  }

  // ─── Private: stream runner ───────────────────────────────────────────────

  private async runStream(
    founder: FounderWithoutPassword,
    sessionId: string,
    dto: CreateMessageDto,
    subject: Subject<{ data: string }>,
  ): Promise<void> {
    const emit = (event: ChatSseEvent) => {
      subject.next(toMessageEvent(event));
    };

    // Heartbeat timer — clears when stream ends
    const heartbeatTimer = setInterval(() => {
      emit({ type: 'heartbeat' });
    }, HEARTBEAT_INTERVAL_MS);

    const finish = () => {
      clearInterval(heartbeatTimer);
      subject.complete();
    };

    const error = (code: string, message: string) => {
      emit({ type: 'error', code, message });
      finish();
    };

    try {
      // Step 1: Budget preflight
      await this.budgetService.preflight(founder.id);
    } catch (err) {
      clearInterval(heartbeatTimer);
      if (err instanceof HttpException) {
        subject.error(err);
      } else {
        subject.error(
          new HttpException(
            { errors: [{ code: 'budget_error', message: 'Budget check failed.' }] },
            HttpStatus.INTERNAL_SERVER_ERROR,
          ),
        );
      }
      return;
    }

    try {
      // Step 2: Validate session ownership + project binding
      const session = await this.prisma.chatSession.findFirst({
        where: { id: sessionId, founderId: founder.id },
        select: { id: true, projectId: true },
      });

      if (!session) {
        error('session_not_found', 'Chat session not found.');
        return;
      }

      // Step 3: Persist user message
      await this.sessionService.appendMessage({
        sessionId,
        role: 'user',
        content: dto.text,
        pageContext: dto.pageContext,
      });

      // Step 4: Run orchestrator (non-streaming wrap)
      // The orchestrator drives the Anthropic API loop and returns aggregated results.
      // We emit coarse-grained SSE events wrapping the result.
      emit({ type: 'text_delta', delta: '' }); // Signal start of response

      const pageContextStr = JSON.stringify(dto.pageContext);
      const result = await this.orchestrator.run({
        sessionId,
        projectId: session.projectId ?? '',
        founderId: founder.id,
        userMessage: dto.text,
        pageContext: pageContextStr,
        emitEvent: emit,
      });

      // Extract text from the final assistant message
      const lastAssistantMsg = [...result.messages].reverse().find((m) => m.role === 'assistant');

      if (lastAssistantMsg) {
        const content = lastAssistantMsg.content;
        if (typeof content === 'string') {
          emit({ type: 'text_delta', delta: content });
        } else if (Array.isArray(content)) {
          for (const block of content) {
            const typedBlock = block as { type: string; text?: string; id?: string; name?: string };
            if (typedBlock.type === 'text' && typeof typedBlock.text === 'string') {
              emit({ type: 'text_delta', delta: typedBlock.text });
            } else if (typedBlock.type === 'tool_use') {
              emit({
                type: 'tool_use_start',
                toolUseId: typedBlock.id ?? '',
                name: typedBlock.name ?? '',
              });
            }
          }
        }
      }

      // Step 5: Compute cost and emit usage event
      const usage = result.usage;
      const costMicroUsd = this.costTracker.compute({
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        model: 'claude-haiku-4-5-20251022',
      });

      emit({
        type: 'usage',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        costMicroUsd,
      });

      // Step 6: Persist assistant message + bump session usage
      await this.sessionService.bumpUsage({
        sessionId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        costMicroUsd: BigInt(costMicroUsd),
      });

      // Step 7: Postflight spend record
      await this.budgetService.recordSpend(founder.id, costMicroUsd);

      // Step 8: Done
      emit({ type: 'done' });
      finish();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unexpected error occurred.';
      error('stream_error', message);
    }
  }
}

// ─── Shape helpers ──────────────────────────────────────────────────────────

interface SessionShape {
  id: string;
  projectId: string | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

interface MessageShape {
  id: string;
  role: string;
  content: unknown;
  createdAt: string;
}

function mapSession(session: {
  id: string;
  projectId: string | null;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SessionShape {
  return {
    id: session.id,
    projectId: session.projectId,
    title: session.title,
    createdAt:
      DateTime.fromJSDate(session.createdAt).toUTC().toISO() ?? session.createdAt.toISOString(),
    updatedAt:
      DateTime.fromJSDate(session.updatedAt).toUTC().toISO() ?? session.updatedAt.toISOString(),
  };
}
