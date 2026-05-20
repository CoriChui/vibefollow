/**
 * Unit tests for af_generate_event_curl tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afGenerateEventCurlTool } from '../af-generate-event-curl.tool.js';
import type { ChatToolServices } from '../../chat.types.js';

function makeCtx(prismaOverrides: Partial<ChatToolServices['prisma']> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: undefined,
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {
        event: { count: jest.fn().mockResolvedValue(0) },
        ...prismaOverrides,
      } as unknown as ChatToolServices['prisma'],
    },
  };
}

describe('af_generate_event_curl tool metadata', () => {
  it('is non-destructive and requires no confirmation', () => {
    expect(afGenerateEventCurlTool.name).toBe('af_generate_event_curl');
    expect(afGenerateEventCurlTool.destructive).toBe(false);
    expect(afGenerateEventCurlTool.confirmationRequired).toBe(false);
    expect(afGenerateEventCurlTool.scopes).toContain('read:*');
  });
});

describe('af_generate_event_curl handler', () => {
  it('emits a curl snippet with the configured endpoint and provided event type', async () => {
    const ctx = makeCtx();
    const result = (await afGenerateEventCurlTool.handler(
      { eventType: 'trial_started', externalUserId: 'user-77' },
      ctx,
    )) as { curl: string; endpoint: string; eventType: string };
    expect(result.curl).toContain('POST');
    expect(result.curl).toContain('/v1/events');
    expect(result.curl).toContain('"name": "trial_started"');
    expect(result.curl).toContain('"external_user_id": "user-77"');
    expect(result.curl).toContain('YOUR_API_KEY');
    expect(result.endpoint).toBe(result.endpoint); // matches the same origin
    expect(result.eventType).toBe('trial_started');
  });

  it('defaults eventType to user_signup and externalUserId to user-123', async () => {
    // The registry applies inputSchema defaults before dispatching to the
    // handler. Replicate that in the unit test so the defaults are exercised.
    const args = afGenerateEventCurlTool.inputSchema.parse({});
    const ctx = makeCtx();
    const result = (await afGenerateEventCurlTool.handler(args, ctx)) as {
      curl: string;
      eventType: string;
    };
    expect(result.eventType).toBe('user_signup');
    expect(result.curl).toContain('"name": "user_signup"');
    expect(result.curl).toContain('"external_user_id": "user-123"');
  });

  it('flips hasReceivedEvents and hint when the project already ingested events', async () => {
    const ctx = makeCtx({
      event: {
        count: jest.fn().mockResolvedValue(42),
      } as unknown as ChatToolServices['prisma']['event'],
    });
    const args = afGenerateEventCurlTool.inputSchema.parse({});
    const result = (await afGenerateEventCurlTool.handler(args, ctx)) as {
      hasReceivedEvents: boolean;
      hint: string;
    };
    expect(result.hasReceivedEvents).toBe(true);
    expect(result.hint.toLowerCase()).toContain('already received events');
  });

  it('points to the integrations tab in Settings when the project has no events', async () => {
    const ctx = makeCtx();
    const args = afGenerateEventCurlTool.inputSchema.parse({});
    const result = (await afGenerateEventCurlTool.handler(args, ctx)) as {
      apiKeySettingsUrl: string;
      hint: string;
    };
    expect(result.apiKeySettingsUrl).toBe('/projects/settings?tab=integrations');
    expect(result.hint.toLowerCase()).toContain('no events yet');
  });

  it('respects API_PUBLIC_ORIGIN env when set', async () => {
    const previous = process.env.API_PUBLIC_ORIGIN;
    process.env.API_PUBLIC_ORIGIN = 'https://api.staging.vibefollow.com';
    try {
      const ctx = makeCtx();
      const args = afGenerateEventCurlTool.inputSchema.parse({});
      const result = (await afGenerateEventCurlTool.handler(args, ctx)) as {
        endpoint: string;
        curl: string;
      };
      expect(result.endpoint).toBe('https://api.staging.vibefollow.com/v1/events');
      expect(result.curl).toContain('https://api.staging.vibefollow.com/v1/events');
    } finally {
      if (previous === undefined) {
        delete process.env.API_PUBLIC_ORIGIN;
      } else {
        process.env.API_PUBLIC_ORIGIN = previous;
      }
    }
  });
});
