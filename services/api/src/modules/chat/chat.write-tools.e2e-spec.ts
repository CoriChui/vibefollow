/**
 * chat.write-tools.e2e-spec.ts
 *
 * Full round-trip e2e for the pause_user confirmation flow.
 *
 * Covers (success criteria 1, 4, 8):
 *   1. POST /sessions/:id/messages with "pause user" intent
 *   2. Mock Anthropic returns tool_use for af_pause_user (no token) →
 *      assert SSE emits confirmation_required with a token
 *   3. POST /sessions/:id/confirmations with the token
 *   4. Second message ("Yes, proceed") → Mock Anthropic returns tool_use
 *      with confirmationToken in args → tool executes → user is paused
 *   5. AgentAction row has beforeState + afterState
 *
 * Pattern: mirrors chat.lifecycle.e2e-spec.ts — in-memory Prisma mock,
 * AnthropicRecorder configurable responses, RedisConfirmationStore mocked.
 */

// Set env vars before module imports so ConfigModule validation passes.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';
process.env['GOOGLE_CLIENT_ID'] = 'test-client-id';
process.env['GOOGLE_CLIENT_SECRET'] = 'test-client-secret';
process.env['GOOGLE_CALLBACK_URL'] = 'http://localhost:4730/api/auth/google/callback';
process.env['REDIS_URL'] ??= 'redis://localhost:51663';
process.env['CONFIRMATION_HMAC_SECRET'] = 'b'.repeat(64);

import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'http';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { AppModule } from '../../app.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GoogleStrategy } from '../auth/strategies/google.strategy.js';
import { EnvelopeInterceptor } from '../../common/envelope.interceptor.js';
import { HttpErrorFilter } from '../../common/http-error.filter.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { createAnthropicRecorder } from '../../test/anthropic-recorder.test-util.js';
import IORedisMock from 'ioredis-mock';
import { CONFIRMATION_STORE } from './confirmation/confirmation.module.js';
import { REDIS_CLIENT } from '../../common/redis/redis.tokens.js';
import type { ConfirmationStore, PendingAction } from '@ai-revenue-manager/mcp-tools';

// ─── Mock Google strategy ─────────────────────────────────────────────────────

@Injectable()
class MockGoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor() {
    super({
      clientID: process.env['GOOGLE_CLIENT_ID']!,
      clientSecret: process.env['GOOGLE_CLIENT_SECRET']!,
      callbackURL: process.env['GOOGLE_CALLBACK_URL']!,
      scope: ['email', 'profile'],
    });
  }

  validate() {
    return { googleSub: 'gsub-wt', email: 'wt@x.com', name: 'WT', avatarUrl: undefined };
  }

  authenticate(req: import('express').Request, _options?: object) {
    if (req.path.includes('callback')) {
      this.success({ googleSub: 'gsub-wt', email: 'wt@x.com', name: 'WT', avatarUrl: undefined });
      return;
    }
    this.redirect('http://accounts.google.com/o/oauth2/auth?test=1');
  }
}

// ─── In-memory store types ─────────────────────────────────────────────────────

interface FounderRow {
  id: string;
  email: string;
  passwordHash: string | null;
  googleSub: string | null;
  name: string | null;
  avatarUrl: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ProjectRow {
  id: string;
  founderId: string;
  name: string;
  timezone: string;
  status: string;
}

interface TrackedUserRow {
  id: string;
  projectId: string;
  externalUserId: string;
  manuallyDisabled: boolean;
  lifecycleStage: string;
  engagementScore: number;
  createdAt: Date;
  updatedAt: Date;
}

interface ChatSessionRow {
  id: string;
  founderId: string;
  projectId: string | null;
  surface: string;
  title: string | null;
  summarySoFar: string | null;
  summaryUpToMsgId: string | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalCostMicroUsd: bigint;
  createdAt: Date;
  updatedAt: Date;
  lastActiveAt: Date;
  messages: ChatMessageRow[];
}

interface ChatMessageRow {
  id: string;
  sessionId: string;
  role: string;
  content: unknown;
  pageContext: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costMicroUsd: bigint | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ChatBudgetRow {
  id: string;
  founderId: string;
  yearMonth: string;
  monthlyCapMicroUsd: bigint;
  spentMicroUsd: bigint;
  messagesToday: number;
  messagesDayKey: string;
  createdAt: Date;
  updatedAt: Date;
}

interface AgentActionRow {
  id: string;
  founderId: string;
  projectId: string | null;
  sessionId: string | null;
  toolName: string;
  status: string;
  requiresApproval: boolean;
  argsJson: unknown;
  beforeState: unknown;
  afterState: unknown;
  idempotencyKey: string | null;
  surface: string;
  createdAt: Date;
}

// ─── In-memory stores ─────────────────────────────────────────────────────────

let idSeq = 0;
function nextId(): string {
  idSeq++;
  return `00000000-0000-4000-b000-${String(idSeq).padStart(12, '0')}`;
}

const founders = new Map<string, FounderRow>();
const projects = new Map<string, ProjectRow>();
const trackedUsers = new Map<string, TrackedUserRow>();
const sessions = new Map<string, ChatSessionRow>();
const messages = new Map<string, ChatMessageRow>();
const budgets = new Map<string, ChatBudgetRow>();
const agentActions = new Map<string, AgentActionRow>();

function resetStores() {
  founders.clear();
  projects.clear();
  trackedUsers.clear();
  sessions.clear();
  messages.clear();
  budgets.clear();
  agentActions.clear();
  idSeq = 0;
}

// ─── Mock ConfirmationStore (in-memory) ───────────────────────────────────────

type ConfirmationToken = import('@ai-revenue-manager/mcp-tools').ConfirmationToken;

class InMemoryConfirmationStore implements ConfirmationStore {
  private store = new Map<string, PendingAction>();
  private counter = 0;

  create(action: PendingAction): Promise<ConfirmationToken> {
    const tok = `testtoken.${++this.counter}` as ConfirmationToken;
    this.store.set(tok, action);
    return Promise.resolve(tok);
  }

  consume(token: string): Promise<PendingAction | null> {
    const action = this.store.get(token) ?? null;
    if (action) this.store.delete(token);
    return Promise.resolve(action);
  }

  revoke(token: string): Promise<void> {
    this.store.delete(token);
    return Promise.resolve();
  }

  reset() {
    this.store.clear();
    this.counter = 0;
  }

  /** Peek at a token without consuming it (for tests) */
  peek(token: string): PendingAction | undefined {
    return this.store.get(token);
  }

  /** Store a token (for tests that want to pre-seed a specific token) */
  seed(token: string, action: PendingAction): void {
    this.store.set(token, action);
  }
}

// ─── Mock Prisma ──────────────────────────────────────────────────────────────

function makeMockPrisma() {
  return {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),

    founder: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        for (const row of founders.values()) {
          if (where.id && row.id === where.id) return Promise.resolve(row);
          if (where.email && row.email.toLowerCase() === where.email.toLowerCase())
            return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Partial<FounderRow> }) => {
        const row: FounderRow = {
          id: data.id ?? nextId(),
          email: data.email!,
          passwordHash: data.passwordHash ?? null,
          googleSub: data.googleSub ?? null,
          name: data.name ?? null,
          avatarUrl: data.avatarUrl ?? null,
          status: data.status ?? 'active',
          lastLoginAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        founders.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Partial<FounderRow> }) => {
        const existing = founders.get(where.id);
        if (!existing) throw new Error('founder not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        founders.set(where.id, updated);
        return Promise.resolve(updated);
      }),
    },

    project: {
      findFirst: jest.fn(({ where }: { where: { id?: string; founderId?: string } }) => {
        for (const row of projects.values()) {
          const idMatch = !where.id || row.id === where.id;
          const founderMatch = !where.founderId || row.founderId === where.founderId;
          if (idMatch && founderMatch) return Promise.resolve({ id: row.id });
        }
        return Promise.resolve(null);
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const row = projects.get(where.id);
        return Promise.resolve(row ?? null);
      }),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    },

    trackedUser: {
      findFirst: jest.fn(({ where }: { where: { id?: string; projectId?: string } }) => {
        for (const row of trackedUsers.values()) {
          const idMatch = !where.id || row.id === where.id;
          const projMatch = !where.projectId || row.projectId === where.projectId;
          if (idMatch && projMatch) return Promise.resolve(row);
        }
        return Promise.resolve(null);
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id?: string; projectId?: string };
          data: Partial<TrackedUserRow>;
        }) => {
          let count = 0;
          for (const [k, row] of trackedUsers.entries()) {
            const idMatch = !where.id || row.id === where.id;
            const projMatch = !where.projectId || row.projectId === where.projectId;
            if (idMatch && projMatch) {
              trackedUsers.set(k, { ...row, ...data, updatedAt: new Date() });
              count++;
            }
          }
          return Promise.resolve({ count });
        },
      ),
      count: jest.fn(({ where }: { where: { projectId?: string } }) => {
        let count = 0;
        for (const row of trackedUsers.values()) {
          if (!where.projectId || row.projectId === where.projectId) count++;
        }
        return Promise.resolve(count);
      }),
    },

    chatSession: {
      create: jest.fn(
        ({ data, select }: { data: Partial<ChatSessionRow>; select?: Record<string, boolean> }) => {
          const row: ChatSessionRow = {
            id: nextId(),
            founderId: data.founderId!,
            projectId: data.projectId ?? null,
            surface: data.surface ?? 'in_app_chat',
            title: data.title ?? null,
            summarySoFar: null,
            summaryUpToMsgId: null,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            totalCacheReadTokens: 0,
            totalCacheWriteTokens: 0,
            totalCostMicroUsd: 0n,
            createdAt: new Date(),
            updatedAt: new Date(),
            lastActiveAt: new Date(),
            messages: [],
          };
          sessions.set(row.id, row);
          if (!select) return Promise.resolve(row);
          const result: Partial<ChatSessionRow> = {};
          for (const key of Object.keys(select)) {
            if (select[key])
              (result as unknown as Record<string, unknown>)[key] = (
                row as unknown as Record<string, unknown>
              )[key];
          }
          return Promise.resolve(result);
        },
      ),

      findFirst: jest.fn(
        ({
          where,
          select,
        }: {
          where: { id?: string; founderId?: string; projectId?: string; lastActiveAt?: unknown };
          select?: Record<string, boolean | object>;
        }) => {
          for (const row of sessions.values()) {
            const idMatch = !where.id || row.id === where.id;
            const founderMatch = !where.founderId || row.founderId === where.founderId;
            const projectMatch = !where.projectId || row.projectId === where.projectId;
            let timeMatch = true;
            if (where.lastActiveAt && typeof where.lastActiveAt === 'object') {
              const gte = (where.lastActiveAt as { gte?: Date }).gte;
              if (gte) timeMatch = row.lastActiveAt >= gte;
            }
            if (idMatch && founderMatch && projectMatch && timeMatch) {
              if (!select) return Promise.resolve(row);
              const result: Partial<ChatSessionRow & { messages: ChatMessageRow[] }> = {};
              for (const key of Object.keys(select)) {
                if (key === 'messages') {
                  result.messages = row.messages.slice(-20);
                } else if (select[key]) {
                  (result as unknown as Record<string, unknown>)[key] = (
                    row as unknown as Record<string, unknown>
                  )[key];
                }
              }
              return Promise.resolve(result);
            }
          }
          return Promise.resolve(null);
        },
      ),

      findUnique: jest.fn(
        ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
          const row = sessions.get(where.id);
          if (!row) return Promise.resolve(null);
          if (!select) return Promise.resolve(row);
          const result: Partial<ChatSessionRow & { messages: ChatMessageRow[] }> = {};
          for (const key of Object.keys(select)) {
            if (key === 'messages') {
              result.messages = row.messages.slice(-20);
            } else if (select[key]) {
              (result as unknown as Record<string, unknown>)[key] = (
                row as unknown as Record<string, unknown>
              )[key];
            }
          }
          return Promise.resolve(result);
        },
      ),

      findUniqueOrThrow: jest.fn(
        ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
          const row = sessions.get(where.id);
          if (!row) throw new Error(`Session ${where.id} not found`);
          if (!select) return Promise.resolve(row);
          const result: Partial<ChatSessionRow & { messages: ChatMessageRow[] }> = {};
          for (const key of Object.keys(select)) {
            if (key === 'messages') {
              result.messages = row.messages.slice(-20);
            } else if (select[key]) {
              (result as unknown as Record<string, unknown>)[key] = (
                row as unknown as Record<string, unknown>
              )[key];
            }
          }
          return Promise.resolve(result);
        },
      ),

      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const existing = sessions.get(where.id);
          if (!existing) throw new Error('session not found');
          const updated = { ...existing };

          const applyBigint = (field: keyof ChatSessionRow, key: string) => {
            const val = data[key];
            if (val && typeof val === 'object' && 'increment' in val) {
              (updated as unknown as Record<string, bigint>)[field as string] =
                (existing as unknown as Record<string, bigint>)[field as string] +
                (val as { increment: bigint }).increment;
            } else if (val !== undefined) {
              (updated as unknown as Record<string, unknown>)[field as string] = val;
            }
          };
          const applyNumber = (field: keyof ChatSessionRow, key: string) => {
            const val = data[key];
            if (val && typeof val === 'object' && 'increment' in val) {
              (updated as unknown as Record<string, number>)[field as string] =
                (existing as unknown as Record<string, number>)[field as string] +
                (val as { increment: number }).increment;
            } else if (val !== undefined) {
              (updated as unknown as Record<string, unknown>)[field as string] = val;
            }
          };

          applyBigint('totalCostMicroUsd', 'totalCostMicroUsd');
          applyNumber('totalInputTokens', 'totalInputTokens');
          applyNumber('totalOutputTokens', 'totalOutputTokens');
          applyNumber('totalCacheReadTokens', 'totalCacheReadTokens');
          applyNumber('totalCacheWriteTokens', 'totalCacheWriteTokens');

          if (data['lastActiveAt']) updated.lastActiveAt = data['lastActiveAt'] as Date;
          if ('title' in data) updated.title = data['title'] as string | null;
          updated.updatedAt = new Date();
          sessions.set(where.id, updated);
          return Promise.resolve(updated);
        },
      ),
    },

    chatMessage: {
      create: jest.fn(
        ({ data, select }: { data: Partial<ChatMessageRow>; select?: Record<string, boolean> }) => {
          const row: ChatMessageRow = {
            id: nextId(),
            sessionId: data.sessionId!,
            role: data.role ?? 'user',
            content: data.content ?? null,
            pageContext: data.pageContext ?? null,
            inputTokens: data.inputTokens ?? null,
            outputTokens: data.outputTokens ?? null,
            cacheReadTokens: data.cacheReadTokens ?? null,
            cacheWriteTokens: data.cacheWriteTokens ?? null,
            costMicroUsd: data.costMicroUsd ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          messages.set(row.id, row);
          const session = sessions.get(data.sessionId!);
          if (session) session.messages.push(row);
          if (!select) return Promise.resolve(row);
          const result: Partial<ChatMessageRow> = {};
          for (const key of Object.keys(select)) {
            if (select[key])
              (result as unknown as Record<string, unknown>)[key] = (
                row as unknown as Record<string, unknown>
              )[key];
          }
          return Promise.resolve(result);
        },
      ),
      count: jest.fn(({ where }: { where: { sessionId: string; createdAt?: unknown } }) => {
        let count = 0;
        for (const row of messages.values()) {
          if (row.sessionId === where.sessionId) {
            if (where.createdAt) {
              const lte = (where.createdAt as { lte?: Date }).lte;
              if (lte && row.createdAt <= lte) count++;
              else if (!lte) count++;
            } else {
              count++;
            }
          }
        }
        return Promise.resolve(count);
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(messages.get(where.id) ?? null);
      }),
    },

    chatBudget: {
      findUnique: jest.fn(({ where }: { where: { founderId?: string; id?: string } }) => {
        if (where.founderId) {
          for (const row of budgets.values()) {
            if (row.founderId === where.founderId) return Promise.resolve(row);
          }
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Partial<ChatBudgetRow> }) => {
        const row: ChatBudgetRow = {
          id: nextId(),
          founderId: data.founderId!,
          yearMonth: data.yearMonth ?? new Date().toISOString().slice(0, 7),
          monthlyCapMicroUsd: data.monthlyCapMicroUsd ?? 500_000n,
          spentMicroUsd: data.spentMicroUsd ?? 0n,
          messagesToday: data.messagesToday ?? 0,
          messagesDayKey: data.messagesDayKey ?? new Date().toISOString().slice(0, 10),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        budgets.set(row.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({ where, data }: { where: { founderId?: string }; data: Partial<ChatBudgetRow> }) => {
          for (const row of budgets.values()) {
            if (where.founderId && row.founderId === where.founderId) {
              const updated = { ...row, ...data, updatedAt: new Date() };
              budgets.set(row.id, updated);
              return Promise.resolve(updated);
            }
          }
          throw new Error('budget not found');
        },
      ),
    },

    agentAction: {
      create: jest.fn(({ data }: { data: Partial<AgentActionRow> }) => {
        const row: AgentActionRow = {
          id: nextId(),
          founderId: data.founderId!,
          projectId: data.projectId ?? null,
          sessionId: data.sessionId ?? null,
          toolName: data.toolName!,
          status: data.status ?? 'executed',
          requiresApproval: data.requiresApproval ?? false,
          argsJson: data.argsJson ?? {},
          beforeState: data.beforeState ?? null,
          afterState: data.afterState ?? null,
          idempotencyKey: data.idempotencyKey ?? null,
          surface: data.surface ?? 'in_app_chat',
          createdAt: new Date(),
        };
        agentActions.set(row.id, row);
        return Promise.resolve(row);
      }),
    },

    $transaction: jest.fn(async (fn: unknown) => {
      if (typeof fn === 'function') {
        const txStub = {
          chatBudget: {
            findUnique: jest.fn(({ where }: { where: { founderId?: string } }) => {
              for (const row of budgets.values()) {
                if (where.founderId && row.founderId === where.founderId)
                  return Promise.resolve(row);
              }
              return Promise.resolve(null);
            }),
            create: jest.fn(({ data }: { data: Partial<ChatBudgetRow> }) => {
              const row: ChatBudgetRow = {
                id: nextId(),
                founderId: data.founderId!,
                yearMonth: data.yearMonth ?? new Date().toISOString().slice(0, 7),
                monthlyCapMicroUsd: data.monthlyCapMicroUsd ?? 500_000n,
                spentMicroUsd: data.spentMicroUsd ?? 0n,
                messagesToday: data.messagesToday ?? 0,
                messagesDayKey: data.messagesDayKey ?? new Date().toISOString().slice(0, 10),
                createdAt: new Date(),
                updatedAt: new Date(),
              };
              budgets.set(row.id, row);
              return Promise.resolve(row);
            }),
            update: jest.fn(
              ({
                where,
                data,
              }: {
                where: { founderId?: string };
                data: Partial<ChatBudgetRow>;
              }) => {
                for (const row of budgets.values()) {
                  if (where.founderId && row.founderId === where.founderId) {
                    const updated = { ...row, ...data, updatedAt: new Date() };
                    budgets.set(row.id, updated);
                    return Promise.resolve(updated);
                  }
                }
                throw new Error('budget not found in tx');
              },
            ),
          },
          trackedUser: {
            findFirst: jest.fn(({ where }: { where: { id?: string; projectId?: string } }) => {
              for (const row of trackedUsers.values()) {
                const idMatch = !where.id || row.id === where.id;
                const projMatch = !where.projectId || row.projectId === where.projectId;
                if (idMatch && projMatch) return Promise.resolve(row);
              }
              return Promise.resolve(null);
            }),
            updateMany: jest.fn(
              ({
                where,
                data,
              }: {
                where: { id?: string; projectId?: string };
                data: Partial<TrackedUserRow>;
              }) => {
                let count = 0;
                for (const [k, row] of trackedUsers.entries()) {
                  const idMatch = !where.id || row.id === where.id;
                  const projMatch = !where.projectId || row.projectId === where.projectId;
                  if (idMatch && projMatch) {
                    trackedUsers.set(k, { ...row, ...data, updatedAt: new Date() });
                    count++;
                  }
                }
                return Promise.resolve({ count });
              },
            ),
          },
          agentAction: {
            create: jest.fn(({ data }: { data: Partial<AgentActionRow> }) => {
              const row: AgentActionRow = {
                id: nextId(),
                founderId: data.founderId!,
                projectId: data.projectId ?? null,
                sessionId: data.sessionId ?? null,
                toolName: data.toolName!,
                status: data.status ?? 'executed',
                requiresApproval: data.requiresApproval ?? false,
                argsJson: data.argsJson ?? {},
                beforeState: data.beforeState ?? null,
                afterState: data.afterState ?? null,
                idempotencyKey: data.idempotencyKey ?? null,
                surface: data.surface ?? 'in_app_chat',
                createdAt: new Date(),
              };
              agentActions.set(row.id, row);
              return Promise.resolve(row);
            }),
          },
        };
        return (fn as (tx: unknown) => Promise<unknown>)(txStub);
      }
      return Promise.all(fn as Promise<unknown>[]);
    }),
  };
}

// ─── Canned response builders ─────────────────────────────────────────────────

function makeToolUseResponse(
  toolUseId: string,
  toolName: string,
  input: Record<string, unknown>,
): Partial<Anthropic.Messages.Message> {
  return {
    content: [
      {
        type: 'tool_use',
        id: toolUseId,
        name: toolName,
        input,
      },
    ],
    stop_reason: 'tool_use',
    usage: { input_tokens: 100, output_tokens: 30 } as Anthropic.Messages.Usage,
  };
}

function makeTextResponse(text: string): Partial<Anthropic.Messages.Message> {
  return {
    content: [],
    stop_reason: 'end_turn',
    // We intentionally emit no content blocks here to avoid TextBlock.citations
    // strictness in the Anthropic SDK types. The orchestrator handles empty content.
    usage: { input_tokens: 120, output_tokens: 50 } as Anthropic.Messages.Usage,
    // Attach text as a metadata field for logging purposes only
    _testText: text,
  } as unknown as Partial<Anthropic.Messages.Message>;
}

// ─── SSE parser helper ────────────────────────────────────────────────────────

interface SseParsedEvent {
  type: string;
  [key: string]: unknown;
}

function parseSseBody(body: string): SseParsedEvent[] {
  const frames = body.split('\n\n');
  const events: SseParsedEvent[] = [];
  for (const frame of frames) {
    if (!frame.trim()) continue;
    const lines = frame.split('\n');
    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const json = line.slice(6).trim();
        try {
          const parsed = JSON.parse(json) as SseParsedEvent;
          events.push(parsed);
        } catch {
          // not JSON, skip
        }
      }
    }
  }
  return events;
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('chat write-tools e2e — pause_user confirmation round-trip', () => {
  let app: INestApplication;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;
  let jwtService: JwtService;
  let recorder: ReturnType<typeof createAnthropicRecorder>;
  let confirmStore: InMemoryConfirmationStore;

  let founderId: string;
  let projectId: string;
  let trackedUserId: string;
  let token: string;

  beforeAll(async () => {
    mockPrisma = makeMockPrisma();
    recorder = createAnthropicRecorder();
    confirmStore = new InMemoryConfirmationStore();

    const redisMock = new IORedisMock();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(GoogleStrategy)
      .useClass(MockGoogleStrategy)
      .overrideProvider(AnthropicProvider)
      .useValue({
        getClient: jest.fn().mockReturnValue(recorder.client),
      })
      .overrideProvider(REDIS_CLIENT)
      .useValue(redisMock)
      .overrideProvider(CONFIRMATION_STORE)
      .useValue(confirmStore)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalInterceptors(new EnvelopeInterceptor());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();

    jwtService = moduleRef.get<JwtService>(JwtService);
  }, 60_000);

  afterAll(async () => {
    if (app) await app.close();
  }, 30_000);

  beforeEach(() => {
    resetStores();
    recorder.reset();
    confirmStore.reset();

    founderId = randomUUID();
    projectId = randomUUID();
    trackedUserId = randomUUID();

    founders.set(founderId, {
      id: founderId,
      email: 'wt-test@example.com',
      passwordHash: null,
      googleSub: null,
      name: 'WT Test Founder',
      avatarUrl: null,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    projects.set(projectId, {
      id: projectId,
      founderId,
      name: 'WT Test Project',
      timezone: 'UTC',
      status: 'active',
    });

    trackedUsers.set(trackedUserId, {
      id: trackedUserId,
      projectId,
      externalUserId: 'ext-user-1',
      manuallyDisabled: false,
      lifecycleStage: 'active',
      engagementScore: 50,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    token = jwtService.sign({ sub: founderId });
  });

  // ── Scenario 1: confirmation_required emitted on first af_pause_user call ─────

  it('emits confirmation_required SSE event when LLM calls af_pause_user without token', async () => {
    const server = app.getHttpServer() as Server;

    // Create session
    const createRes = await request(server)
      .post('/api/chat/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId })
      .expect(HttpStatus.CREATED);

    const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

    // Call 1: LLM returns tool_use for af_pause_user without confirmationToken
    // Call 2: LLM returns end_turn after receiving the "pending" tool result
    const localRecorder = createAnthropicRecorder({
      responses: [
        makeToolUseResponse('tu-pause-1', 'af_pause_user', {
          mode: 'single',
          userId: trackedUserId,
        }),
        makeTextResponse('Action pending confirmation.'),
      ],
    });

    // Rebind the client the orchestrator uses to this test's recorder
    (recorder.client.messages.create as jest.Mock).mockImplementation(
      localRecorder.client.messages.create as jest.Mock,
    );

    const msgRes = await request(server)
      .post(`/api/chat/sessions/${sessionId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'text/event-stream')
      .send({
        text: `Pause user ${trackedUserId} for 7 days because of negative reply`,
        pageContext: { kind: 'none' },
      });

    expect([200, 201]).toContain(msgRes.status);

    const sseEvents = parseSseBody(msgRes.text ?? '');
    const confirmEvent = sseEvents.find((e) => e.type === 'confirmation_required');

    // The confirmation_required event should be present with a non-empty token
    expect(confirmEvent).toBeDefined();
    if (confirmEvent) {
      expect(confirmEvent['toolName']).toBe('af_pause_user');
      expect(typeof confirmEvent['token']).toBe('string');
      expect((confirmEvent['token'] as string).length).toBeGreaterThan(0);
    }
  });

  // ── Scenario 2: POST /confirmations accepts a valid session ───────────────────

  it('POST /sessions/:id/confirmations returns confirmed:true for a valid session', async () => {
    const server = app.getHttpServer() as Server;

    const createRes = await request(server)
      .post('/api/chat/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId })
      .expect(HttpStatus.CREATED);

    const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

    // Pre-create a token in the in-memory store
    const pendingAction: PendingAction = {
      toolName: 'af_pause_user',
      args: { mode: 'single', userId: trackedUserId },
      founderId,
      projectId,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const confirmToken = await confirmStore.create(pendingAction);

    const confirmRes = await request(server)
      .post(`/api/chat/sessions/${sessionId}/confirmations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ token: confirmToken })
      .expect(HttpStatus.OK);

    const body = confirmRes.body as { data: { confirmed: boolean; tokenSignedAt: string } };
    expect(body.data.confirmed).toBe(true);
    expect(body.data.tokenSignedAt).toBeDefined();
  });

  // ── Scenario 3: full round-trip — user is paused + AgentAction row created ────

  it('full round-trip: user is paused and AgentAction has beforeState/afterState', async () => {
    const server = app.getHttpServer() as Server;

    // Step 1: Create session
    const createRes = await request(server)
      .post('/api/chat/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId })
      .expect(HttpStatus.CREATED);

    const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

    // Step 2: Pre-seed a confirmation token in the store (simulating what
    // the orchestrator does on the first call before the token is consumed)
    const pendingAction: PendingAction = {
      toolName: 'af_pause_user',
      args: { mode: 'single', userId: trackedUserId },
      founderId,
      projectId,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const realToken = await confirmStore.create(pendingAction);

    // Step 3: Configure mock for the SECOND message (the "yes, proceed" turn)
    //   LLM re-calls af_pause_user WITH confirmationToken — orchestrator consumes and executes
    const localRecorder2 = createAnthropicRecorder({
      responses: [
        // Call 1: tool_use WITH confirmationToken → orchestrator consumes + executes tool
        makeToolUseResponse('tu-pause-confirmed', 'af_pause_user', {
          mode: 'single',
          userId: trackedUserId,
          confirmationToken: realToken,
        }),
        // Call 2: end_turn after tool result
        makeTextResponse('User paused successfully.'),
      ],
    });

    (recorder.client.messages.create as jest.Mock).mockImplementation(
      localRecorder2.client.messages.create as jest.Mock,
    );

    // Step 4: POST confirmation (controller validates session + returns confirmed)
    // NOTE: The controller does NOT consume the token — that happens in the orchestrator
    // when the LLM re-calls the tool with confirmationToken in the next message.
    await request(server)
      .post(`/api/chat/sessions/${sessionId}/confirmations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ token: realToken })
      .expect(HttpStatus.OK);

    // Step 5: Send "Yes, proceed" — the orchestrator loop will re-call the mock LLM
    // which returns tool_use WITH the realToken. Orchestrator consumes it → executes tool.
    const secondMsgRes = await request(server)
      .post(`/api/chat/sessions/${sessionId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'text/event-stream')
      .send({
        text: 'Yes, please proceed with the action.',
        pageContext: { kind: 'none' },
      });

    expect([200, 201]).toContain(secondMsgRes.status);

    // Step 6: Assert user is now paused in the in-memory store
    const pausedUser = trackedUsers.get(trackedUserId);
    expect(pausedUser).toBeDefined();
    expect(pausedUser!.manuallyDisabled).toBe(true);

    // Step 7: Assert AgentAction row created with beforeState and afterState
    const actionRows = Array.from(agentActions.values()).filter(
      (a) => a.toolName === 'af_pause_user',
    );
    expect(actionRows.length).toBeGreaterThan(0);
    const actionRow = actionRows[0];
    expect(actionRow.beforeState).toBeDefined();
    expect(actionRow.afterState).toBeDefined();
    expect(actionRow.founderId).toBe(founderId);
    expect(actionRow.projectId).toBe(projectId);
  });

  // ── Scenario 4: POST /confirmations returns 404 for unknown session ───────────

  it('POST /confirmations returns 404 for a session not owned by the founder', async () => {
    const server = app.getHttpServer() as Server;

    const fakeSessionId = randomUUID();

    const res = await request(server)
      .post(`/api/chat/sessions/${fakeSessionId}/confirmations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ token: 'tok.anything' })
      .expect(HttpStatus.NOT_FOUND);

    const body = res.body as { errors: { code: string }[] };
    expect(body.errors[0]?.code).toBe('session_not_found');
  });

  // ── Scenario 5: af_compose_reply_draft emits confirmation_required ────────────

  it('emits confirmation_required SSE event when LLM calls af_compose_reply_draft without token', async () => {
    const server = app.getHttpServer() as Server;

    // Create session
    const createRes = await request(server)
      .post('/api/chat/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId })
      .expect(HttpStatus.CREATED);

    const sessionId = (createRes.body as { data: { session: { id: string } } }).data.session.id;

    const replyId = randomUUID();

    // LLM returns tool_use for af_compose_reply_draft without confirmationToken;
    // then returns end_turn after receiving the "pending" tool result.
    const localRecorder = createAnthropicRecorder({
      responses: [
        makeToolUseResponse('tu-compose-reply-1', 'af_compose_reply_draft', {
          replyId,
        }),
        makeTextResponse('Action pending confirmation.'),
      ],
    });

    (recorder.client.messages.create as jest.Mock).mockImplementation(
      localRecorder.client.messages.create as jest.Mock,
    );

    const msgRes = await request(server)
      .post(`/api/chat/sessions/${sessionId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'text/event-stream')
      .send({
        text: `Compose a reply draft for reply ${replyId}`,
        pageContext: { kind: 'none' },
      });

    expect([200, 201]).toContain(msgRes.status);

    const sseEvents = parseSseBody(msgRes.text ?? '');
    const confirmEvent = sseEvents.find((e) => e.type === 'confirmation_required');

    // The confirmation_required event must be present with the correct tool name
    expect(confirmEvent).toBeDefined();
    if (confirmEvent) {
      expect(confirmEvent['toolName']).toBe('af_compose_reply_draft');
      expect(typeof confirmEvent['token']).toBe('string');
      expect((confirmEvent['token'] as string).length).toBeGreaterThan(0);
    }
  });
});
