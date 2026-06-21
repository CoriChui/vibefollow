/**
 * StarterEmailService unit tests.
 *
 * All dependencies are mocked — no live AI calls, no DB.
 * The in-memory `rows` map simulates the onboardingStarterEmail table.
 */

import { StarterEmailService } from './starter-email.service.js';
import { STARTER_MOMENTS } from '../templates/components/starter-email-moments.js';
import type { BrandProfile } from '@prisma/client';
import type { GenerateOutput } from '../templates/components/component-data-generator.service.js';
import type { Composition } from '../templates/components/types.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { BrandProfileService } from '../brand-profile/brand-profile.service.js';
import type { ComponentDataGenerator } from '../templates/components/component-data-generator.service.js';
import type { StarterEmailRenderer } from './starter-email.renderer.js';

// ── Types mirroring the DB row shape we care about in assertions ─────────────

interface StarterEmailRow {
  projectId: string;
  moment: string;
  status: string;
  isFallback: boolean;
  subjectSamples: string[];
  html: string;
  text: string;
}

// ── Fixture ───────────────────────────────────────────────────────────────────

const BRAND_PROFILE: Pick<BrandProfile, 'id' | 'vibe' | 'projectId'> = {
  id: 'bp1',
  vibe: 'minimal',
  projectId: 'p1',
};

const MOCK_COMPOSITION: Composition = { vibe: 'minimal', components: [] };

const MOCK_GENERATE_OUTPUT: GenerateOutput = {
  composition: MOCK_COMPOSITION,
  subjectSamples: ['a', 'b', 'c'],
};

// ── Mock factory ──────────────────────────────────────────────────────────────

function makeDeps(
  genThrows = false,
  renderFromSlotsThrows = false,
  productFactsRow: Record<string, unknown> | null = { id: 'pf1' },
) {
  const rows = new Map<string, StarterEmailRow>();

  const prisma = {
    onboardingStarterEmail: {
      upsert: jest.fn(
        ({
          where,
          create,
        }: {
          where: { projectId_moment: { projectId: string; moment: string } };
          create: StarterEmailRow;
        }) => {
          if (!rows.has(where.projectId_moment.moment)) {
            rows.set(where.projectId_moment.moment, { ...create });
          }
          return Promise.resolve();
        },
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { projectId_moment: { projectId: string; moment: string } };
          data: Partial<StarterEmailRow>;
        }) => {
          const existing = rows.get(where.projectId_moment.moment);
          if (existing) {
            rows.set(where.projectId_moment.moment, { ...existing, ...data });
          }
          return Promise.resolve();
        },
      ),
      findMany: jest.fn(() => Promise.resolve([...rows.values()])),
    },
    productFacts: {
      findUnique: jest.fn(() => Promise.resolve(productFactsRow)),
    },
    setting: {
      // Phase 2: starter generation resolves setting.language. Default null ⇒ en.
      findUnique: jest.fn(() => Promise.resolve(null)),
    },
  };

  const brandProfileService = {
    findActive: jest.fn(() => Promise.resolve(BRAND_PROFILE as BrandProfile)),
  };

  const generator = {
    generate: genThrows
      ? jest.fn(() => Promise.reject(new Error('haiku down')))
      : jest.fn(() => Promise.resolve(MOCK_GENERATE_OUTPUT)),
  };

  const renderer = {
    renderComposition: jest.fn(() => Promise.resolve({ html: '<x>', text: 'x' })),
    renderFromSlots: renderFromSlotsThrows
      ? jest.fn(() => Promise.reject(new Error('renderer down')))
      : jest.fn(() => Promise.resolve({ html: '<f>', text: 'f' })),
  };

  return { prisma, brandProfileService, generator, renderer };
}

function buildSvc(d: ReturnType<typeof makeDeps>): StarterEmailService {
  return new StarterEmailService(
    d.prisma as unknown as PrismaService,
    d.brandProfileService as unknown as BrandProfileService,
    d.generator as unknown as ComponentDataGenerator,
    d.renderer as unknown as StarterEmailRenderer,
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('StarterEmailService.generateAll', () => {
  it('writes a ready row for every moment', async () => {
    const d = makeDeps();
    const svc = buildSvc(d);
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out.map((r) => r.moment).sort()).toEqual([...STARTER_MOMENTS].sort());
    expect(out.every((r) => r.status === 'ready' && r.isFallback === false)).toBe(true);
  });

  it('falls back (ready + isFallback) when a moment generation throws', async () => {
    const d = makeDeps(true);
    const svc = buildSvc(d);
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
    expect(out.every((r) => r.status === 'ready' && r.isFallback === true)).toBe(true);
    expect(out.every((r) => r.subjectSamples.length === 3)).toBe(true);
  });

  it('is idempotent — second run does not regenerate when all ready', async () => {
    const d = makeDeps();
    const svc = buildSvc(d);
    await svc.generateAll('p1');
    d.generator.generate.mockClear();
    await svc.generateAll('p1');
    expect(d.generator.generate).not.toHaveBeenCalled();
  });

  it('writes a minimal ready row when both generator AND renderer.renderFromSlots throw', async () => {
    const d = makeDeps(true, true);
    const svc = buildSvc(d);

    // Must not reject — the double-fallback guarantees no row stays pending.
    await expect(svc.generateAll('p1')).resolves.toBeUndefined();

    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
    // Every row must have reached 'ready' — none left 'pending'.
    expect(out.every((r) => r.status === 'ready')).toBe(true);
    // All rows are marked as fallback.
    expect(out.every((r) => r.isFallback === true)).toBe(true);
    // The minimal path writes subjectSamples from fallbackSlotsFor (3 samples per moment).
    expect(out.every((r) => r.subjectSamples.length === 3)).toBe(true);
  });
});

// ── Welcome-first ordering specs ─────────────────────────────────────────────
//
// Proves that welcome's generator.generate RESOLVES before the other two
// moments' generator.generate calls BEGIN.
//
// Mechanism: welcome's generate returns a deferred promise; it also records
// its own resolution by setting `welcomeResolved = true` on the `.then` chain.
// The remaining moments record whether `welcomeResolved` was already true when
// they were called. After generateAll settles, every non-welcome moment must
// have seen `welcomeResolved === true` — which is only possible if the
// implementation awaited welcome before starting them.

describe('StarterEmailService.generateAll — welcome-first ordering', () => {
  it('resolves welcome before the other moments begin', async () => {
    let welcomeResolved = false;
    const nonWelcomeSeenResolved: boolean[] = [];

    // Deferred barrier: welcome's generate will not resolve until we call this.
    let resolveWelcomeBarrier!: () => void;
    const welcomeBarrier = new Promise<void>((res) => {
      resolveWelcomeBarrier = res;
    });

    const rows = new Map<
      string,
      {
        projectId: string;
        moment: string;
        status: string;
        isFallback: boolean;
        subjectSamples: string[];
        html: string;
        text: string;
      }
    >();

    const prisma = {
      onboardingStarterEmail: {
        upsert: jest.fn(
          ({
            where,
            create,
          }: {
            where: { projectId_moment: { projectId: string; moment: string } };
            create: { projectId: string; moment: string; status: string };
          }) => {
            if (!rows.has(where.projectId_moment.moment)) {
              rows.set(where.projectId_moment.moment, {
                ...(create as {
                  projectId: string;
                  moment: string;
                  status: string;
                  isFallback: boolean;
                  subjectSamples: string[];
                  html: string;
                  text: string;
                }),
              });
            }
            return Promise.resolve();
          },
        ),
        update: jest.fn(
          ({
            where,
            data,
          }: {
            where: { projectId_moment: { projectId: string; moment: string } };
            data: Record<string, unknown>;
          }) => {
            const existing = rows.get(where.projectId_moment.moment);
            if (existing) {
              rows.set(where.projectId_moment.moment, { ...existing, ...data });
            }
            return Promise.resolve();
          },
        ),
        findMany: jest.fn(() => Promise.resolve([...rows.values()])),
      },
      productFacts: {
        findUnique: jest.fn(() => Promise.resolve({ id: 'pf1' })),
      },
      setting: {
        findUnique: jest.fn(() => Promise.resolve(null)),
      },
    };

    const brandProfileService = {
      findActive: jest.fn(() =>
        Promise.resolve({ id: 'bp1', vibe: 'minimal', projectId: 'p1' } as BrandProfile),
      ),
    };

    const generator = {
      generate: jest.fn(({ moment }: { moment: string }) => {
        if (moment === 'welcome') {
          // Block until the test explicitly unblocks; mark resolved only after
          // the barrier is lifted.
          return welcomeBarrier.then(() => {
            welcomeResolved = true;
            return MOCK_GENERATE_OUTPUT;
          });
        }
        // Non-welcome: record whether welcome had already resolved when we started.
        nonWelcomeSeenResolved.push(welcomeResolved);
        return Promise.resolve(MOCK_GENERATE_OUTPUT);
      }),
    };

    const renderer = {
      renderComposition: jest.fn(() => Promise.resolve({ html: '<x>', text: 'x' })),
      renderFromSlots: jest.fn(() => Promise.resolve({ html: '<f>', text: 'f' })),
    };

    const svc = new StarterEmailService(
      prisma as unknown as PrismaService,
      brandProfileService as unknown as BrandProfileService,
      generator as unknown as ComponentDataGenerator,
      renderer as unknown as StarterEmailRenderer,
    );

    // Start generateAll but DO NOT await yet; welcome is blocked at the barrier.
    const allDone = svc.generateAll('p1');

    // Unblock welcome — its generate resolves and sets welcomeResolved = true.
    resolveWelcomeBarrier();
    await allDone;

    // Each non-welcome moment must have seen welcomeResolved === true when called.
    expect(nonWelcomeSeenResolved).toHaveLength(STARTER_MOMENTS.length - 1);
    expect(nonWelcomeSeenResolved.every(Boolean)).toBe(true);

    // All three rows must be ready.
    const out = await prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
    expect(out.every((r: { status: string }) => r.status === 'ready')).toBe(true);
  });
});

// ── waitForProductFacts specs ─────────────────────────────────────────────────
//
// Uses jest fake timers to control the poll loop.
// Pattern: jest.useFakeTimers() + jest.runAllTimersAsync() to flush the setTimeout
// in each poll iteration.

describe('StarterEmailService.waitForProductFacts (via generateAll)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('proceeds immediately when ProductFacts is already present (zero waits)', async () => {
    jest.useFakeTimers();
    // productFactsRow present on first poll
    const d = makeDeps(false, false, { id: 'pf1' });
    const svc = buildSvc(d);

    const generatePromise = svc.generateAll('p1');
    // Run any pending timers; since facts are present immediately, there should be
    // no setTimeout delay registered.
    await jest.runAllTimersAsync();
    await generatePromise;

    // findUnique called exactly once (first poll found the row, no retry)
    expect(d.prisma.productFacts.findUnique).toHaveBeenCalledTimes(1);
  });

  it('polls until facts appear and then proceeds (facts absent on first 2 polls, present on 3rd)', async () => {
    jest.useFakeTimers();

    const d = makeDeps(false, false, null);
    // Override: first two calls return null, third returns the row
    d.prisma.productFacts.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'pf1' });

    const svc = buildSvc(d);
    const generatePromise = svc.generateAll('p1');

    // Advance time enough to flush poll iterations (each poll sleeps FACTS_POLL_MS = 1000ms)
    await jest.runAllTimersAsync();
    await generatePromise;

    // 3 polls: null, null, present
    expect(d.prisma.productFacts.findUnique).toHaveBeenCalledTimes(3);
    // generateAll should have completed (all moments written)
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
  });

  it('proceeds after FACTS_WAIT_MS timeout and logs a warning when facts never appear', async () => {
    jest.useFakeTimers();

    const d = makeDeps(false, false, null);
    // Facts never arrive
    d.prisma.productFacts.findUnique.mockResolvedValue(null);

    const svc = buildSvc(d);
    const loggerWarnSpy = jest.spyOn(
      (svc as unknown as { logger: { warn: jest.Mock } }).logger,
      'warn',
    );

    const generatePromise = svc.generateAll('p1');

    // Advance past the 10s deadline (FACTS_WAIT_MS) to exhaust all poll iterations
    await jest.runAllTimersAsync();
    await generatePromise;

    // Exactly 10 polls (FACTS_WAIT_MS 10s / FACTS_POLL_MS 1s) — deterministic
    // under fake timers — then proceeds without facts.
    expect(d.prisma.productFacts.findUnique).toHaveBeenCalledTimes(10);

    // Warning logged
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1' }),
      'product facts not ready after wait — generating without them',
    );

    // generateAll still completed successfully
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
  });
});
