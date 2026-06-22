/**
 * DemoController — controller-level tests (all dependencies mocked).
 *
 * Covers:
 *  /start  — createLead + analyze, returns demoSessionId; analyze failure → needsDescription
 *  /describe — delegates to extraction.analyzeFromDescription
 *  /generate — valid session emits email + insights + calls recordRun; invalid session → 401;
 *              over-cap → 429; CAPI gated on email presence; senderName wired from lead
 *
 * A fake Response object captures SSE writes so assertions can inspect the
 * event stream without starting a real HTTP server.
 */

process.env.TZ = 'UTC';

import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TriggerRule } from '@prisma/client';

import { DemoController } from './demo.controller.js';
import { DemoLeadService } from './demo-lead.service.js';
import { DemoBudgetService } from './demo-budget.service.js';
import { DemoExtractionService } from './demo-extraction.service.js';
import { DemoGenerationService } from './demo-generation.service.js';
import { DemoMetricsService } from './demo-metrics.service.js';
import { DemoTimingService } from './demo-timing.service.js';
import { DemoRateLimitGuard } from './demo-rate-limit.guard.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service.js';
import { signDemoSession, verifyDemoSession } from './demo-session.js';
import type { DemoStartDto } from './dto/demo-start.dto.js';
import type { DemoDescribeDto } from './dto/demo-describe.dto.js';
import type { DemoGenerateDto } from './dto/demo-generate.dto.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const SECRET = 'a'.repeat(32);

const PRODUCT_CONTEXT = {
  productName: 'AcmeSaaS',
  oneLiner: 'Automate customer onboarding.',
  audience: 'B2B SaaS founders',
  keyActions: ['Sign up', 'Connect CRM'],
  domain: 'acmesaas.com',
};

const EVENT = {
  key: 'user_signed_up',
  label: 'User Signed Up',
  triggerRule: TriggerRule.welcome,
};

const DEMO_EMAIL = {
  subject: 'Welcome aboard!',
  bodyHtml: '<p>Hello</p>',
  bodyText: 'Hello',
  ctaLabel: 'Get started',
  ctaUrl: 'https://acmesaas.com/',
  reasoning: 'Welcome hook.',
};

const DEMO_ESTIMATE = { openRatePct: 57, ctaRatePct: 4.5, basis: 'welcome lifecycle benchmarks' };
const DEMO_SEND_DAY = { day: 0, copy: 'sends immediately when they sign up' };

// ── Fake Response ─────────────────────────────────────────────────────────────

function makeFakeRes() {
  const writes: string[] = [];
  const headers: Record<string, string> = {};
  let ended = false;

  const res = {
    setHeader: jest.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    flushHeaders: jest.fn(),
    write: jest.fn((chunk: string) => {
      writes.push(chunk);
    }),
    end: jest.fn(() => {
      ended = true;
    }),
    get writableEnded() {
      return ended;
    },
    _writes: writes,
    _headers: headers,
  };
  return res;
}

// Parse SSE events from captured write() calls.
function parseSseEvents(writes: string[]): Array<{ event: string; data: Record<string, unknown> }> {
  return writes.map((chunk) => {
    const lines = chunk.trim().split('\n');
    const eventLine = lines.find((l) => l.startsWith('event:')) ?? '';
    const dataLine = lines.find((l) => l.startsWith('data:')) ?? '';
    const data = JSON.parse(dataLine.replace('data:', '').trim()) as Record<string, unknown>;
    return {
      event: eventLine.replace('event:', '').trim(),
      data,
    };
  });
}

// ── Test setup ────────────────────────────────────────────────────────────────

describe('DemoController', () => {
  let controller: DemoController;

  const mockConfig = { get: jest.fn().mockReturnValue(SECRET) };
  const mockLead = { createLead: jest.fn(), recordRun: jest.fn(), findById: jest.fn() };
  const mockBudget = { assertWithinDailyCap: jest.fn() };
  const mockExtraction = { analyze: jest.fn(), analyzeFromDescription: jest.fn() };
  const mockGeneration = { generate: jest.fn() };
  const mockMetrics = { estimate: jest.fn() };
  const mockTiming = { sendDayFor: jest.fn() };
  const mockMetaConversions = { sendCustomEvent: jest.fn() };
  const mockTelegram = { notifyLead: jest.fn(), notifyGenerated: jest.fn() };
  // Guard: allow all by default
  const mockGuard = { canActivate: jest.fn().mockReturnValue(true) };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DemoController],
      providers: [
        { provide: ConfigService, useValue: mockConfig },
        { provide: DemoLeadService, useValue: mockLead },
        { provide: DemoBudgetService, useValue: mockBudget },
        { provide: DemoExtractionService, useValue: mockExtraction },
        { provide: DemoGenerationService, useValue: mockGeneration },
        { provide: DemoMetricsService, useValue: mockMetrics },
        { provide: DemoTimingService, useValue: mockTiming },
        { provide: MetaConversionsService, useValue: mockMetaConversions },
        { provide: TelegramNotifierService, useValue: mockTelegram },
      ],
    })
      .overrideGuard(DemoRateLimitGuard)
      .useValue(mockGuard)
      .compile();

    controller = module.get(DemoController);
    jest.clearAllMocks();

    // Reset defaults
    mockConfig.get.mockReturnValue(SECRET);
    mockLead.createLead.mockResolvedValue({ id: 'lead-abc' });
    mockLead.recordRun.mockResolvedValue(undefined);
    mockLead.findById.mockResolvedValue({ id: 'lead-abc', email: 'user@example.com', name: null });
    mockBudget.assertWithinDailyCap.mockResolvedValue(undefined);
    mockGeneration.generate.mockResolvedValue(DEMO_EMAIL);
    mockMetrics.estimate.mockReturnValue(DEMO_ESTIMATE);
    mockTiming.sendDayFor.mockReturnValue(DEMO_SEND_DAY);
    mockMetaConversions.sendCustomEvent.mockResolvedValue('event-id');
    mockTelegram.notifyLead.mockResolvedValue(undefined);
    mockTelegram.notifyGenerated.mockResolvedValue(undefined);
  });

  // ── /start ─────────────────────────────────────────────────────────────────

  describe('POST /start', () => {
    const startDtoWithEmail: DemoStartDto = {
      email: 'user@example.com',
      productUrl: 'https://acmesaas.com',
    };

    const startDtoNoEmail: DemoStartDto = {
      productUrl: 'https://acmesaas.com',
    };

    it('returns demoSessionId + events on a successful analyze (with email)', async () => {
      const analyzeResult = {
        needsDescription: false,
        productContext: PRODUCT_CONTEXT,
        events: [EVENT],
      };
      mockExtraction.analyze.mockResolvedValue(analyzeResult);

      const response = await controller.start(startDtoWithEmail);

      expect(mockLead.createLead).toHaveBeenCalledWith({
        email: 'user@example.com',
        name: undefined,
        domain: 'acmesaas.com',
        utm: null,
      });
      expect(response.data).toMatchObject({
        needsDescription: false,
        productContext: PRODUCT_CONTEXT,
        events: [EVENT],
      });
      // demoSessionId must be a valid token.
      const { demoSessionId } = response.data as { demoSessionId: string };
      expect(typeof demoSessionId).toBe('string');
      const verified = verifyDemoSession(demoSessionId, SECRET, 2 * 60 * 60 * 1000);
      expect(verified).toEqual({ leadId: 'lead-abc' });
    });

    it('creates the lead without email when email is omitted', async () => {
      mockExtraction.analyze.mockResolvedValue({ needsDescription: true });

      await controller.start(startDtoNoEmail);

      expect(mockLead.createLead).toHaveBeenCalledWith({
        email: undefined,
        name: undefined,
        domain: 'acmesaas.com',
        utm: null,
      });
    });

    it('passes name when provided', async () => {
      mockExtraction.analyze.mockResolvedValue({ needsDescription: true });
      await controller.start({ ...startDtoWithEmail, name: 'Konstantin' });
      expect(mockLead.createLead).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Konstantin' }),
      );
    });

    it('returns needsDescription:true when analyze fails to fetch the homepage', async () => {
      mockExtraction.analyze.mockResolvedValue({ needsDescription: true });

      const response = await controller.start(startDtoWithEmail);

      expect((response.data as { needsDescription: boolean }).needsDescription).toBe(true);
      // Lead was still created.
      expect(mockLead.createLead).toHaveBeenCalled();
    });

    it('throws 502 demo_analyze_failed when extraction throws', async () => {
      mockExtraction.analyze.mockRejectedValue(new Error('network error'));

      await expect(controller.start(startDtoWithEmail)).rejects.toThrow(HttpException);

      try {
        await controller.start(startDtoWithEmail);
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_analyze_failed');
      }
    });

    it('passes utm when provided', async () => {
      mockExtraction.analyze.mockResolvedValue({ needsDescription: true });
      await controller.start({ ...startDtoWithEmail, utm: { source: 'twitter' } });
      expect(mockLead.createLead).toHaveBeenCalledWith(
        expect.objectContaining({ utm: { source: 'twitter' } }),
      );
    });

    it('creates the lead BEFORE checking the daily cap', async () => {
      // Track call order
      const callOrder: string[] = [];
      mockLead.createLead.mockImplementation(() => {
        callOrder.push('createLead');
        return Promise.resolve({ id: 'lead-abc' });
      });
      mockBudget.assertWithinDailyCap.mockImplementation(() => {
        callOrder.push('assertWithinDailyCap');
        return Promise.resolve();
      });
      mockExtraction.analyze.mockResolvedValue({
        needsDescription: false,
        productContext: PRODUCT_CONTEXT,
        events: [EVENT],
      });

      await controller.start(startDtoWithEmail);

      expect(callOrder).toEqual(['createLead', 'assertWithinDailyCap']);
    });

    it('returns 429 and still has created the lead when daily cap is exceeded', async () => {
      mockBudget.assertWithinDailyCap.mockRejectedValue(
        new HttpException(
          { errors: [{ code: 'demo_over_capacity', message: 'At capacity.' }] },
          HttpStatus.TOO_MANY_REQUESTS,
        ),
      );
      mockExtraction.analyze.mockResolvedValue({
        needsDescription: false,
        productContext: PRODUCT_CONTEXT,
        events: [],
      });

      await expect(controller.start(startDtoWithEmail)).rejects.toThrow(HttpException);

      // Lead must still have been created before the cap threw.
      expect(mockLead.createLead).toHaveBeenCalled();

      try {
        await controller.start(startDtoWithEmail);
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_over_capacity');
      }
    });

    it('calls assertWithinDailyCap before extraction.analyze', async () => {
      const callOrder: string[] = [];
      mockBudget.assertWithinDailyCap.mockImplementation(() => {
        callOrder.push('assertWithinDailyCap');
        return Promise.resolve();
      });
      mockExtraction.analyze.mockImplementation(() => {
        callOrder.push('analyze');
        return Promise.resolve({
          needsDescription: false,
          productContext: PRODUCT_CONTEXT,
          events: [EVENT],
        });
      });

      await controller.start(startDtoWithEmail);

      expect(callOrder).toEqual(['assertWithinDailyCap', 'analyze']);
    });

    it('calls notifyLead with correct domain and email on needsDescription:false', async () => {
      mockExtraction.analyze.mockResolvedValue({
        needsDescription: false,
        productContext: PRODUCT_CONTEXT,
        events: [EVENT],
      });

      await controller.start(startDtoWithEmail);

      // Allow the fire-and-forget promise to settle.
      await new Promise<void>((r) => setImmediate(r));

      expect(mockTelegram.notifyLead).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'user@example.com',
          domain: PRODUCT_CONTEXT.domain,
        }),
      );
    });

    it('does NOT call notifyLead when needsDescription:true', async () => {
      mockExtraction.analyze.mockResolvedValue({ needsDescription: true });

      await controller.start(startDtoWithEmail);

      await new Promise<void>((r) => setImmediate(r));

      expect(mockTelegram.notifyLead).not.toHaveBeenCalled();
    });
  });

  // ── /describe ─────────────────────────────────────────────────────────────

  describe('POST /describe', () => {
    function makeDescribeDto(leadId = 'lead-abc'): DemoDescribeDto {
      const demoSessionId = signDemoSession(leadId, SECRET);
      return {
        demoSessionId,
        productUrl: 'https://acmesaas.com',
        description: 'AcmeSaaS automates customer onboarding for B2B SaaS products.',
      };
    }

    it('returns 401 with demo_session_invalid for an invalid session', async () => {
      const dto: DemoDescribeDto = {
        demoSessionId: 'invalid.token',
        productUrl: 'https://acmesaas.com',
        description: 'Some description.',
      };

      await expect(controller.describe(dto)).rejects.toThrow(HttpException);

      try {
        await controller.describe(dto);
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_session_invalid');
      }

      // Budget and extraction must NOT have been called.
      expect(mockBudget.assertWithinDailyCap).not.toHaveBeenCalled();
      expect(mockExtraction.analyzeFromDescription).not.toHaveBeenCalled();
    });

    it('returns 401 when demoSessionId is missing/empty', async () => {
      const dto: DemoDescribeDto = {
        demoSessionId: '',
        productUrl: 'https://acmesaas.com',
        description: 'Some description.',
      };

      await expect(controller.describe(dto)).rejects.toThrow(HttpException);

      try {
        await controller.describe(dto);
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_session_invalid');
      }
    });

    it('returns the extraction result on a valid session', async () => {
      const result = { needsDescription: false, productContext: PRODUCT_CONTEXT, events: [EVENT] };
      mockExtraction.analyzeFromDescription.mockResolvedValue(result);

      const response = await controller.describe(makeDescribeDto());

      expect(mockExtraction.analyzeFromDescription).toHaveBeenCalledWith(
        'https://acmesaas.com',
        'AcmeSaaS automates customer onboarding for B2B SaaS products.',
      );
      expect(response).toEqual({ data: result });
    });

    it('calls assertWithinDailyCap before analyzeFromDescription on a valid session', async () => {
      const callOrder: string[] = [];
      mockBudget.assertWithinDailyCap.mockImplementation(() => {
        callOrder.push('assertWithinDailyCap');
        return Promise.resolve();
      });
      mockExtraction.analyzeFromDescription.mockImplementation(() => {
        callOrder.push('analyzeFromDescription');
        return Promise.resolve({
          needsDescription: false,
          productContext: PRODUCT_CONTEXT,
          events: [EVENT],
        });
      });

      await controller.describe(makeDescribeDto());

      expect(callOrder).toEqual(['assertWithinDailyCap', 'analyzeFromDescription']);
    });

    it('session check runs BEFORE the budget check', async () => {
      const callOrder: string[] = [];
      mockBudget.assertWithinDailyCap.mockImplementation(() => {
        callOrder.push('assertWithinDailyCap');
        return Promise.resolve();
      });

      const dto: DemoDescribeDto = {
        demoSessionId: 'invalid.token',
        productUrl: 'https://acmesaas.com',
        description: 'Some description.',
      };

      try {
        await controller.describe(dto);
      } catch {
        // expected
      }

      // Budget must not have been reached.
      expect(callOrder).toEqual([]);
    });

    it('returns 429 when daily cap is exceeded in /describe', async () => {
      mockBudget.assertWithinDailyCap.mockRejectedValue(
        new HttpException(
          { errors: [{ code: 'demo_over_capacity', message: 'At capacity.' }] },
          HttpStatus.TOO_MANY_REQUESTS,
        ),
      );

      await expect(controller.describe(makeDescribeDto())).rejects.toThrow(HttpException);

      try {
        await controller.describe(makeDescribeDto());
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_over_capacity');
      }
    });
  });

  // ── /generate ─────────────────────────────────────────────────────────────

  describe('POST /generate', () => {
    function makeGenerateDto(leadId = 'lead-abc'): DemoGenerateDto {
      const demoSessionId = signDemoSession(leadId, SECRET);
      return {
        demoSessionId,
        event: { key: 'user_signed_up', label: 'User Signed Up', triggerRule: TriggerRule.welcome },
        productContext: PRODUCT_CONTEXT,
      };
    }

    it('emits email + insights + done events and calls recordRun', async () => {
      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      const events = parseSseEvents(fakeRes._writes);
      const eventNames = events.map((e) => e.event);

      expect(eventNames).toContain('email');
      expect(eventNames).toContain('insights');
      expect(eventNames).toContain('done');

      const emailEvent = events.find((e) => e.event === 'email')!;
      expect(emailEvent.data).toMatchObject({
        subject: DEMO_EMAIL.subject,
        bodyHtml: DEMO_EMAIL.bodyHtml,
        ctaLabel: DEMO_EMAIL.ctaLabel,
        reasoning: DEMO_EMAIL.reasoning,
      });

      const insightsEvent = events.find((e) => e.event === 'insights')!;
      expect(insightsEvent.data).toMatchObject({
        estimate: DEMO_ESTIMATE,
        sendDay: DEMO_SEND_DAY,
      });

      // res.end() must be called.
      expect(fakeRes.end).toHaveBeenCalled();

      // recordRun must eventually be called (async, micro-task).
      await new Promise<void>((r) => setImmediate(r));
      expect(mockLead.recordRun).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-abc',
          triggerRule: TriggerRule.welcome,
          subject: DEMO_EMAIL.subject,
        }),
      );
    });

    it('returns 401 with demo_session_invalid for an invalid session (before headers)', async () => {
      const fakeRes = makeFakeRes();
      const dto: DemoGenerateDto = {
        demoSessionId: 'invalid.token',
        event: { key: 'k', label: 'l', triggerRule: TriggerRule.welcome },
        productContext: PRODUCT_CONTEXT,
      };

      await expect(
        controller.generate(dto, fakeRes as unknown as import('express').Response),
      ).rejects.toThrow(HttpException);

      try {
        await controller.generate(dto, fakeRes as unknown as import('express').Response);
      } catch (err: unknown) {
        const ex = err as HttpException;
        expect(ex.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
        const body = ex.getResponse() as { errors: Array<{ code: string }> };
        expect(body.errors[0].code).toBe('demo_session_invalid');
      }

      // SSE headers must NOT have been sent.
      expect(fakeRes.flushHeaders).not.toHaveBeenCalled();
    });

    it('returns 429 when budget cap is exceeded (before headers)', async () => {
      mockBudget.assertWithinDailyCap.mockRejectedValue(
        new HttpException(
          { errors: [{ code: 'demo_over_capacity', message: 'At capacity.' }] },
          HttpStatus.TOO_MANY_REQUESTS,
        ),
      );

      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await expect(
        controller.generate(dto, fakeRes as unknown as import('express').Response),
      ).rejects.toThrow(HttpException);

      // SSE headers must NOT have been sent.
      expect(fakeRes.flushHeaders).not.toHaveBeenCalled();
    });

    it('emits an error SSE event and ends when generation throws after headers', async () => {
      mockGeneration.generate.mockRejectedValue(new Error('Anthropic timeout'));
      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      const events = parseSseEvents(fakeRes._writes);
      expect(events.some((e) => e.event === 'error')).toBe(true);
      expect(fakeRes.end).toHaveBeenCalled();
    });

    it('fires sendCustomEvent("GenerateDemoEmail", ...) with email + firstName when lead has email', async () => {
      const leadId = 'lead-abc';
      const leadEmail = 'user@example.com';
      mockLead.findById.mockResolvedValue({ id: leadId, email: leadEmail, name: 'Konstantin' });

      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto(leadId);

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      // Allow the fire-and-forget promise chain to resolve.
      await new Promise<void>((r) => setImmediate(r));

      expect(mockLead.findById).toHaveBeenCalledWith(leadId);
      expect(mockMetaConversions.sendCustomEvent).toHaveBeenCalledWith(
        'GenerateDemoEmail',
        expect.objectContaining({ email: leadEmail, userId: leadId, firstName: 'Konstantin' }),
        expect.objectContaining({ trigger_rule: dto.event.triggerRule }),
      );
    });

    it('does NOT fire CAPI when lead has no email', async () => {
      mockLead.findById.mockResolvedValue({ id: 'lead-abc', email: null, name: null });

      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      await new Promise<void>((r) => setImmediate(r));

      expect(mockMetaConversions.sendCustomEvent).not.toHaveBeenCalled();

      // SSE stream must still complete normally.
      const events = parseSseEvents(fakeRes._writes);
      expect(events.map((e) => e.event)).toContain('done');
    });

    it('passes senderName from lead.name into generation.generate', async () => {
      mockLead.findById.mockResolvedValue({
        id: 'lead-abc',
        email: 'user@example.com',
        name: 'Konstantin',
      });

      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      expect(mockGeneration.generate).toHaveBeenCalledWith(
        expect.objectContaining({ senderName: 'Konstantin' }),
      );
    });

    it('passes senderName: undefined when lead.name is null', async () => {
      mockLead.findById.mockResolvedValue({
        id: 'lead-abc',
        email: 'user@example.com',
        name: null,
      });

      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      expect(mockGeneration.generate).toHaveBeenCalledWith(
        expect.objectContaining({ senderName: undefined }),
      );
    });

    it('does not break the SSE stream when CAPI fails', async () => {
      mockMetaConversions.sendCustomEvent.mockRejectedValue(new Error('Meta API down'));
      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      await new Promise<void>((r) => setImmediate(r));

      // SSE stream must still complete normally.
      const events = parseSseEvents(fakeRes._writes);
      expect(events.map((e) => e.event)).toContain('done');
      expect(fakeRes.end).toHaveBeenCalled();
    });

    it('calls notifyGenerated with correct args after generation completes', async () => {
      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      await new Promise<void>((r) => setImmediate(r));

      expect(mockTelegram.notifyGenerated).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'user@example.com',
          domain: PRODUCT_CONTEXT.domain,
          eventLabel: EVENT.label,
          subject: DEMO_EMAIL.subject,
          openRatePct: DEMO_ESTIMATE.openRatePct,
          ctaRatePct: DEMO_ESTIMATE.ctaRatePct,
          sendDayCopy: DEMO_SEND_DAY.copy,
        }),
      );
    });

    it('does not break the SSE stream when notifyGenerated fails', async () => {
      mockTelegram.notifyGenerated.mockRejectedValue(new Error('Telegram down'));
      const fakeRes = makeFakeRes();
      const dto = makeGenerateDto();

      await controller.generate(dto, fakeRes as unknown as import('express').Response);

      await new Promise<void>((r) => setImmediate(r));

      const events = parseSseEvents(fakeRes._writes);
      expect(events.map((e) => e.event)).toContain('done');
      expect(fakeRes.end).toHaveBeenCalled();
    });
  });
});
