/**
 * BrandProfileService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * All Anthropic and HTTP calls are mocked — no network I/O in tests.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BrandProfileService } from './brand-profile.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { BrandCaptureBudgetExceeded } from './cost-tracker.js';
import { getQueueToken } from '@nestjs/bullmq';
import { QueueName } from '../../queues/queue-names.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const FAKE_URL = 'https://example.com';

const FAKE_BRAND_PROFILE = {
  id: '00000000-0000-4000-8000-000000000010',
  projectId: PROJECT_ID,
  capturedVersion: 1,
  palette: { primary: '#FF5500', secondary: '#888888', accent: '#AAAAAA', neutral: '#EEEEEE' },
  typography: { display: 'Inter' },
  voiceTokens: { tone: ['bold'], voiceSamples: ['Ship fast.'] },
  vibe: 'minimal',
  imageHints: {},
  rawSnapshot: { headline: 'Hello', subHeadline: '', cta: 'Get Started', rawHexCount: 5 },
  capturedFromUrl: FAKE_URL,
  capturedAt: new Date(),
  triggeredBy: 'manual',
  createdAt: new Date(),
  updatedAt: new Date(),
};

// ── Anthropic mock helpers ─────────────────────────────────────────────────────

function makeVisionResponse(brandColorIndex = 0, vibe = 'minimal') {
  return {
    content: [
      {
        type: 'tool_use',
        input: { brandColorIndex, vibe, imageHints: {} },
      },
    ],
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}

function makeVoiceResponse(tone: string[], voiceSamples: string[]) {
  return {
    content: [
      {
        type: 'tool_use',
        input: { tone, voiceSamples },
      },
    ],
    usage: {
      input_tokens: 80,
      output_tokens: 40,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}

// ── Prisma mock ───────────────────────────────────────────────────────────────

function makePrismaMock(initialVersion = 0) {
  const store: Map<string, typeof FAKE_BRAND_PROFILE> = new Map();
  let versionCounter = initialVersion;

  return {
    brandProfile: {
      aggregate: jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve({ _max: { capturedVersion: versionCounter || null } }),
        ),
      findFirst: jest
        .fn()
        .mockImplementation((_args: { orderBy?: { capturedVersion: 'desc' } }) => {
          if (store.size === 0) return Promise.resolve(null);
          const sorted = Array.from(store.values()).sort(
            (a, b) => b.capturedVersion - a.capturedVersion,
          );
          return Promise.resolve(sorted[0] ?? null);
        }),
      findMany: jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            Array.from(store.values()).sort((a, b) => b.capturedVersion - a.capturedVersion),
          ),
        ),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        const row: typeof FAKE_BRAND_PROFILE = {
          ...FAKE_BRAND_PROFILE,
          id: `00000000-0000-4000-8000-00000000000${store.size + 10}`,
          capturedVersion: data['capturedVersion'] as number,
          capturedFromUrl:
            (data['capturedFromUrl'] as string | null) ?? FAKE_BRAND_PROFILE.capturedFromUrl,
          triggeredBy: (data['triggeredBy'] as string) ?? FAKE_BRAND_PROFILE.triggeredBy,
        };
        store.set(row.id, row);
        versionCounter = row.capturedVersion;
        return Promise.resolve(row);
      }),
    },
    agentAction: {
      create: jest.fn().mockResolvedValue({ id: 'action-id' }),
    },
    template: {
      // Default: zero templates exist for the project (first-activation case).
      // Tests that need a populated count override via prismaMock.template.count.mockResolvedValue.
      count: jest.fn().mockResolvedValue(0),
    },
    onboardingStarterEmail: {
      // Default: zero starter rows (first-activation / self-heal case).
      // Tests that need existing rows override via
      // prismaMock.onboardingStarterEmail.count.mockResolvedValue.
      count: jest.fn().mockResolvedValue(0),
    },
    setting: {
      // Email-language detection (Phase 2): capture() reads setting.language and,
      // when null, detects + upserts it. Default: no row (language null) so
      // detection runs. Tests that assert no-overwrite set language here.
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ language: 'en' }),
    },
    $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      // Pass a mock tx that proxies to the store
      const tx = {
        brandProfile: {
          create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
            const row: typeof FAKE_BRAND_PROFILE = {
              ...FAKE_BRAND_PROFILE,
              id: `00000000-0000-4000-8000-00000000000${store.size + 10}`,
              capturedVersion: data['capturedVersion'] as number,
              capturedFromUrl:
                (data['capturedFromUrl'] as string | null) ?? FAKE_BRAND_PROFILE.capturedFromUrl,
              triggeredBy: (data['triggeredBy'] as string) ?? FAKE_BRAND_PROFILE.triggeredBy,
            };
            store.set(row.id, row);
            versionCounter = row.capturedVersion;
            return Promise.resolve(row);
          }),
        },
        agentAction: {
          create: jest.fn().mockResolvedValue({ id: 'action-id' }),
        },
      };
      return fn(tx);
    }),
    _getStore: () => store,
    _getVersionCounter: () => versionCounter,
  };
}

// ── Anthropic provider mock ───────────────────────────────────────────────────

function makeAnthropicMock(
  visionResponse: ReturnType<typeof makeVisionResponse>,
  voiceResponse: ReturnType<typeof makeVoiceResponse>,
) {
  const createMock = jest
    .fn()
    .mockResolvedValueOnce(visionResponse)
    .mockResolvedValueOnce(voiceResponse)
    // Any subsequent call is the email-language detection (Phase 2): a
    // text-only reply with the BCP-47 code. Defaults to "en".
    .mockResolvedValue({
      content: [{ type: 'text', text: 'en' }],
      usage: {
        input_tokens: 20,
        output_tokens: 2,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });

  return {
    getClient: () => ({
      messages: {
        create: createMock,
      },
    }),
    _createMock: createMock,
  };
}

// ── Fetch mock ────────────────────────────────────────────────────────────────

// Suppress real network calls
const MOCK_HTML = `
<html>
<head><style>body { color: #FF5500; background: #FFFFFF; font-family: Inter, sans-serif; }</style></head>
<body>
  <header><h1>Hello World</h1><a href="/signup">Get Started</a></header>
  <h2>The best tool</h2>
</body>
</html>
`;

function mockDnsLookup(hostname: string) {
  void hostname;
  return Promise.resolve({ address: '93.184.216.34', family: 4 });
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('BrandProfileService', () => {
  let service: BrandProfileService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let anthropicMock: ReturnType<typeof makeAnthropicMock>;
  let brandCaptureQueue: { add: jest.Mock };
  let pregenerateQueue: { add: jest.Mock };
  let starterEmailQueue: { add: jest.Mock };

  // Patch dns.lookup and fetch at module level
  const originalFetch = global.fetch;

  afterAll(() => {
    global.fetch = originalFetch;
  });

  function setupMocks(
    opts: {
      visionBrandColorIndex?: number;
      rawHexCount?: number;
      voiceSamples?: string[];
      initialVersion?: number;
      budgetExceeded?: boolean;
    } = {},
  ) {
    prisma = makePrismaMock(opts.initialVersion ?? 0);
    const visionResponse = makeVisionResponse(opts.visionBrandColorIndex ?? 0, 'minimal');
    const voiceResponse = makeVoiceResponse(
      ['bold'],
      opts.voiceSamples ?? ['Ship fast.', 'No bloat.', 'Pure focus.'],
    );

    if (opts.budgetExceeded) {
      // Inflate the FIRST queued response's tokens to bust the $0.02 cap.
      // NOTE: MOCK_HTML has no hero image, so runVisionPass short-circuits with
      // NO API call — the voice pass is the only Anthropic call and it consumes
      // this first queued response. So the over-cost actually lands on the voice
      // pass call, not the vision pass. Either way the accumulated CostTracker
      // total exceeds the cap and capture() throws BrandCaptureBudgetExceeded.
      visionResponse.usage.input_tokens = 100_000_000; // ~$100
    }

    anthropicMock = makeAnthropicMock(visionResponse, voiceResponse);

    // Mock fetch to return MOCK_HTML (for HTML) and empty for images
    global.fetch = jest.fn().mockImplementation((_url: string) => {
      const htmlBody = Buffer.from(opts.rawHexCount === 0 ? '<html></html>' : MOCK_HTML, 'utf-8');
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        body: {
          getReader: () => {
            let done = false;
            return {
              read: () => {
                if (!done) {
                  done = true;
                  return Promise.resolve({ done: false, value: new Uint8Array(htmlBody) });
                }
                return Promise.resolve({ done: true, value: undefined });
              },
              releaseLock: () => undefined,
              cancel: () => Promise.resolve(),
            };
          },
        },
      });
    });
  }

  async function buildService() {
    // Patch dns.lookup used by ssrfFetch
    jest.mock('dns/promises', () => ({
      lookup: mockDnsLookup,
    }));

    brandCaptureQueue = { add: jest.fn().mockResolvedValue({ id: 'job-id' }) };
    pregenerateQueue = { add: jest.fn().mockResolvedValue({ id: 'job-id' }) };
    starterEmailQueue = { add: jest.fn().mockResolvedValue({ id: 'job-id' }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BrandProfileService,
        { provide: PrismaService, useValue: prisma },
        { provide: AnthropicProvider, useValue: anthropicMock },
        {
          provide: getQueueToken(QueueName.BrandCapture),
          useValue: brandCaptureQueue,
        },
        {
          provide: getQueueToken(QueueName.TemplatePregenerate),
          useValue: pregenerateQueue,
        },
        {
          provide: getQueueToken(QueueName.OnboardingStarterEmail),
          useValue: starterEmailQueue,
        },
      ],
    }).compile();

    service = module.get<BrandProfileService>(BrandProfileService);
  }

  it('bootstraps: service is injectable from NestJS Test harness', async () => {
    setupMocks();
    await buildService();
    expect(service).toBeDefined();
  });

  describe('capture()', () => {
    it('returns BrandProfile v1 on first capture', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      const result = await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });

      expect(result).toBeDefined();
      expect(result.capturedVersion).toBe(1);
      expect(result.projectId).toBe(PROJECT_ID);
    });

    it('returns capturedVersion = 2 on second capture', async () => {
      setupMocks({ initialVersion: 1 });
      await buildService();

      const result = await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'auto',
        founderId: FOUNDER_ID,
      });

      expect(result.capturedVersion).toBe(2);
    });

    it('succeeds when rawHexCount === 0 (falls back to vision/neutral palette)', async () => {
      setupMocks({ rawHexCount: 0 });
      await buildService();

      // Should NOT throw
      const result = await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });

      expect(result).toBeDefined();
    });

    it('throws BrandCaptureBudgetExceeded and emits failure AgentAction when over $0.02', async () => {
      setupMocks({ budgetExceeded: true });
      await buildService();

      await expect(
        service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'manual',
          founderId: FOUNDER_ID,
        }),
      ).rejects.toThrow(BrandCaptureBudgetExceeded);

      // AgentAction with failure reason should have been created
      const agentActionCreate: jest.Mock = prisma.agentAction.create;
      expect(agentActionCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          data: expect.objectContaining({
            toolName: 'brand_profile_capture_failed',
            status: 'failed',
          }),
        }),
      );
    });

    it('truncates voiceSamples > 120 chars', async () => {
      const longSample = 'A'.repeat(200);
      setupMocks({ voiceSamples: [longSample, longSample, longSample] });
      await buildService();

      const result = await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });

      // voiceTokens is JsonValue — cast via unknown for safe access
      const voiceTokens = result.voiceTokens as unknown as { voiceSamples: string[] };
      for (const sample of voiceTokens.voiceSamples) {
        expect(sample.length).toBeLessThanOrEqual(120);
      }
    });

    describe('enqueue wiring (single authority)', () => {
      it('enqueues BOTH template-pregenerate and starter-email exactly once on capturedVersion 1', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        // template-pregenerate enqueued once
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);
        expect(pregenerateQueue.add).toHaveBeenCalledWith(
          'template-pregenerate',
          expect.objectContaining({ projectId: PROJECT_ID, triggeredBy: 'first_activation' }),
          expect.objectContaining({ attempts: 3 }),
        );

        // starter-email enqueued once with exact options
        expect(starterEmailQueue.add).toHaveBeenCalledTimes(1);
        expect(starterEmailQueue.add).toHaveBeenCalledWith(
          'onboarding-starter-email',
          { projectId: PROJECT_ID },
          {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );
      });

      it('self-heals: enqueues starter-email on capturedVersion > 1 when zero starter rows exist (crash-retry / deploy-window recovery)', async () => {
        setupMocks({ initialVersion: 1 });
        await buildService();
        // template.count defaults to 0 (zero templates → shouldEnqueue true via pregen gate)
        // onboardingStarterEmail.count defaults to 0 (zero starter rows → self-heal)
        // capturedVersion will be 2

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        // pregen still enqueued (auto_recovery)
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);
        expect(pregenerateQueue.add).toHaveBeenCalledWith(
          'template-pregenerate',
          expect.objectContaining({ triggeredBy: 'auto_recovery' }),
          expect.objectContaining({ attempts: 3 }),
        );

        // Starter IS enqueued — recovery path (zero starter rows).
        expect(starterEmailQueue.add).toHaveBeenCalledTimes(1);
        expect(starterEmailQueue.add).toHaveBeenCalledWith(
          'onboarding-starter-email',
          { projectId: PROJECT_ID },
          {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );
      });

      it('does NOT re-enqueue starter-email on capturedVersion > 1 when starter rows already exist', async () => {
        setupMocks({ initialVersion: 1 });
        await buildService();
        // Zero templates → shouldEnqueue true (pregen self-heals), but starter rows
        // exist → starter must NOT re-send.
        prisma.onboardingStarterEmail.count.mockResolvedValue(4);

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        // pregen still enqueued (templates absent)
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);
        // Starter NOT enqueued — rows already present.
        expect(starterEmailQueue.add).not.toHaveBeenCalled();
      });

      it('enqueues NEITHER job when capturedVersion > 1 and templates exist', async () => {
        setupMocks({ initialVersion: 1 });
        await buildService();
        // Override template count to non-zero so shouldEnqueue is false
        prisma.template.count.mockResolvedValue(2);

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        expect(pregenerateQueue.add).not.toHaveBeenCalled();
        expect(starterEmailQueue.add).not.toHaveBeenCalled();
      });

      it('isolates failures: starter-email add rejects → pregen still enqueued, error logged, capture() still resolves', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();

        starterEmailQueue.add.mockRejectedValueOnce(new Error('redis down'));
        const errorSpy = jest
          .spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error')
          .mockImplementation(() => undefined);

        // capture() must still resolve with the profile despite the starter enqueue failure.
        const result = await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });
        expect(result.capturedVersion).toBe(1);

        // Starter add was attempted (and rejected); pregen still enqueued.
        expect(starterEmailQueue.add).toHaveBeenCalledTimes(1);
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);

        // The failure was logged with projectId and a starter-specific message.
        expect(errorSpy).toHaveBeenCalledWith(
          expect.objectContaining({ projectId: PROJECT_ID }),
          expect.stringContaining('starter-email enqueue failed'),
        );
      });

      it('isolates failures: pregen add rejects → starter still enqueued (order-independent isolation)', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();

        pregenerateQueue.add.mockRejectedValueOnce(new Error('redis down'));
        const errorSpy = jest
          .spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error')
          .mockImplementation(() => undefined);

        const result = await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });
        expect(result.capturedVersion).toBe(1);

        // Starter still enqueued despite pregen failure.
        expect(starterEmailQueue.add).toHaveBeenCalledTimes(1);
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);

        expect(errorSpy).toHaveBeenCalledWith(
          expect.objectContaining({ projectId: PROJECT_ID }),
          expect.stringContaining('template-pregenerate enqueue failed'),
        );
      });
    });

    describe('email-language detection (Phase 2)', () => {
      it('detects + writes setting.language when it is null, BEFORE the pregen enqueue', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();
        // Reset the Anthropic mock: voice pass gets a voice payload, the
        // language-detection call replies "ru". (Vision short-circuits — no hero
        // image in MOCK_HTML — so the detection is the only text-reply call.)
        anthropicMock._createMock.mockReset();
        anthropicMock._createMock
          .mockResolvedValueOnce(makeVoiceResponse(['bold'], ['Ship fast.']))
          .mockResolvedValue({
            content: [{ type: 'text', text: 'ru' }],
            usage: {
              input_tokens: 20,
              output_tokens: 2,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
            },
          });

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        // setting.language was upserted with the detected code.
        expect(prisma.setting.upsert).toHaveBeenCalledTimes(1);
        const upsertCalls = prisma.setting.upsert.mock.calls as Array<
          [{ create: { language: string }; update: { language: string } }]
        >;
        const upsertArg = upsertCalls[0][0];
        expect(upsertArg.create.language).toBe('ru');
        expect(upsertArg.update.language).toBe('ru');
        // Detection runs on the same path that enqueues the pregen job.
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);
      });

      it('does NOT overwrite a founder-set setting.language', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();
        // Founder already chose Spanish.
        prisma.setting.findUnique.mockResolvedValue({ language: 'es' });

        await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        // No write — the existing value is preserved.
        expect(prisma.setting.upsert).not.toHaveBeenCalled();
      });

      it('isolates failures: detection throw → capture() still resolves and pregen still enqueued', async () => {
        setupMocks({ initialVersion: 0 });
        await buildService();
        prisma.setting.upsert.mockRejectedValueOnce(new Error('db down'));
        const errorSpy = jest
          .spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error')
          .mockImplementation(() => undefined);

        const result = await service.capture(PROJECT_ID, FAKE_URL, {
          triggeredBy: 'auto',
          founderId: FOUNDER_ID,
        });

        expect(result.capturedVersion).toBe(1);
        expect(pregenerateQueue.add).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.objectContaining({ projectId: PROJECT_ID }),
          expect.stringContaining('email-language detection failed'),
        );
      });
    });

    it('invokes both vision pass and voice pass via Promise.all; voiceTokens reflect the voice pass output', async () => {
      // MOCK_HTML has no <img> in <section>/<header> and no og:image, so runVisionPass
      // short-circuits with NO API call and returns defaults synchronously. runVoicePass
      // makes the only Anthropic call. Because vision skips, the FIRST queued mock
      // response is consumed by the voice pass — so the mock must queue the VOICE
      // response first, otherwise the voice pass silently receives a report_brand_design
      // payload (no tone/voiceSamples) and falls back to ['neutral'], masking a
      // degraded voice pass. We queue voiceResponse first and assert the persisted
      // BrandProfile data carries the real voice tokens (tone 'bold', sample 'Ship fast.').
      prisma = makePrismaMock(0);
      const voiceResponse = makeVoiceResponse(['bold'], ['Ship fast.', 'No bloat.', 'Pure focus.']);
      const visionResponse = makeVisionResponse(0, 'minimal');
      // Voice pass is the only API call (vision short-circuits) — queue voice first.
      const createMock = jest
        .fn()
        .mockResolvedValueOnce(voiceResponse)
        .mockResolvedValueOnce(visionResponse)
        // Subsequent call: Phase-2 email-language detection (text reply "en").
        .mockResolvedValue({
          content: [{ type: 'text', text: 'en' }],
          usage: {
            input_tokens: 20,
            output_tokens: 2,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        });
      anthropicMock = {
        getClient: () => ({ messages: { create: createMock } }),
        _createMock: createMock,
      };

      // Mock fetch to return MOCK_HTML (no hero image) so vision short-circuits.
      global.fetch = jest.fn().mockImplementation(() => {
        const htmlBody = Buffer.from(MOCK_HTML, 'utf-8');
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/html' }),
          body: {
            getReader: () => {
              let done = false;
              return {
                read: () => {
                  if (!done) {
                    done = true;
                    return Promise.resolve({ done: false, value: new Uint8Array(htmlBody) });
                  }
                  return Promise.resolve({ done: true, value: undefined });
                },
                releaseLock: () => undefined,
                cancel: () => Promise.resolve(),
              };
            },
          },
        });
      });

      // Capture the data passed to the transactional create — the mock tx echoes
      // back FAKE_BRAND_PROFILE for non-overridden fields, so we must inspect the
      // create() argument rather than the returned row.
      let capturedData: Record<string, unknown> | undefined;
      prisma.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
        return fn({
          brandProfile: {
            create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
              capturedData = data;
              return Promise.resolve({ ...FAKE_BRAND_PROFILE, capturedVersion: 1 });
            }),
          },
          agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-id' }) },
        });
      });

      await buildService();

      const result = await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'auto',
        founderId: FOUNDER_ID,
      });

      // Two Anthropic calls on this path: (1) the voice pass — vision
      // short-circuits with no hero image — then (2) the Phase-2 email-language
      // detection. The voice pass is the FIRST call and uses the voice tool.
      expect(createMock).toHaveBeenCalledTimes(2);
      const firstCall = (createMock.mock.calls as Array<[{ tools?: Array<{ name: string }> }]>)[0];
      expect(firstCall?.[0]?.tools?.[0]?.name).toBe('report_brand_voice');

      // The persisted voiceTokens come from the voice pass output — NOT the
      // ['neutral'] fallback. This catches a degraded voice pass.
      const voiceTokens = capturedData?.['voiceTokens'] as {
        tone: string[];
        voiceSamples: string[];
      };
      expect(voiceTokens.tone).toContain('bold');
      expect(voiceTokens.voiceSamples).toContain('Ship fast.');
      expect(voiceTokens.tone).not.toContain('neutral');

      expect(result.capturedVersion).toBe(1);
    });
  });

  describe('findActive()', () => {
    it('returns the row with the highest capturedVersion after a capture', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      // Capture populates the store; findActive should then return it
      await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'auto',
        founderId: FOUNDER_ID,
      });

      const result = await service.findActive(PROJECT_ID);
      expect(result).not.toBeNull();
      expect(result?.capturedVersion).toBe(1);
    });

    it('returns null when no profiles exist', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      const result = await service.findActive(PROJECT_ID);
      expect(result).toBeNull();
    });
  });

  describe('enqueueCaptureIfNeeded()', () => {
    it('enqueues with jobId dedup options (jobId, removeOnComplete/Fail) when no profile exists', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      const enqueued = await service.enqueueCaptureIfNeeded(PROJECT_ID, FAKE_URL, FOUNDER_ID);

      expect(enqueued).toBe(true);
      expect(brandCaptureQueue.add).toHaveBeenCalledTimes(1);
      const addCall = brandCaptureQueue.add.mock.calls[0] as [
        string,
        unknown,
        { jobId?: string; removeOnComplete?: boolean; removeOnFail?: boolean },
      ];
      // A fixed jobId collapses concurrent double-submits onto one capture job.
      // removeOnComplete/Fail must be true so a finished id does not linger and
      // swallow future legitimate re-captures.
      expect(addCall[2]).toEqual({
        jobId: PROJECT_ID,
        removeOnComplete: true,
        removeOnFail: true,
      });
    });

    it('does NOT enqueue when an active profile already exists (idempotent)', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      // Create a v1 profile so findActive returns non-null
      await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });
      brandCaptureQueue.add.mockClear();

      const enqueued = await service.enqueueCaptureIfNeeded(PROJECT_ID, FAKE_URL, FOUNDER_ID);

      expect(enqueued).toBe(false);
      expect(brandCaptureQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('manualUpdate()', () => {
    it('throws NotFoundException when no active brand profile exists', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      // findFirst mock returns null when store is empty
      await expect(
        service.manualUpdate(
          PROJECT_ID,
          { palette: { primary: '#FF5500' } },
          { founderId: FOUNDER_ID },
        ),
      ).rejects.toThrow('No active brand profile to override');
    });

    it('creates new BrandProfile with capturedVersion = active + 1 and capturedFromUrl = manual_edit', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      // First, run capture to create v1 in the store
      await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });

      // Now manually update
      const result = await service.manualUpdate(
        PROJECT_ID,
        { palette: { primary: '#AABB00' } },
        { founderId: FOUNDER_ID },
      );

      expect(result.capturedVersion).toBe(2);
      expect(result.capturedFromUrl).toBe('manual_edit');
    });

    it('merges patch fields with active version (missing patch fields fall back to active values)', async () => {
      setupMocks({ initialVersion: 0 });
      await buildService();

      // Capture v1
      await service.capture(PROJECT_ID, FAKE_URL, {
        triggeredBy: 'manual',
        founderId: FOUNDER_ID,
      });

      // Spy on the $transaction create to verify the merged data is correct
      const txCreateSpy = jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) => {
          return Promise.resolve({
            ...FAKE_BRAND_PROFILE,
            id: 'merged-bp-id',
            capturedVersion: data['capturedVersion'] as number,
            capturedFromUrl: data['capturedFromUrl'] as string,
            palette: data['palette'],
          });
        });
      prisma.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
        return fn({
          brandProfile: { create: txCreateSpy },
          agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-id' }) },
        });
      });

      // Patch only primary color — secondary, accent, neutral should remain from active
      await service.manualUpdate(
        PROJECT_ID,
        { palette: { primary: '#112233' } },
        { founderId: FOUNDER_ID },
      );

      // Verify the create was called with the merged palette (primary overridden, others preserved)
      type CreateArg = { data: { palette: Record<string, string> } };
      const firstCall: CreateArg | undefined = (
        txCreateSpy.mock.calls as Array<[CreateArg]>
      )[0]?.[0];
      expect(firstCall?.data.palette.primary).toBe('#112233');
      expect(firstCall?.data.palette.secondary).toBeDefined();
    });
  });

  describe('backfillAll()', () => {
    it('returns { enqueued: 0, skipped: 0 } when no active projects exist', async () => {
      setupMocks();
      await buildService();

      // Patch prisma.project.findMany to return empty
      (prisma as unknown as { project: { findMany: jest.Mock } }).project = {
        findMany: jest.fn().mockResolvedValue([]),
      };

      const result = await service.backfillAll();
      expect(result).toEqual({ enqueued: 0, skipped: 0 });
    });
  });
});
