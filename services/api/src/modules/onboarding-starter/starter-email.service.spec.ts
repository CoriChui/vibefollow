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

function makeDeps(genThrows = false, renderFromSlotsThrows = false) {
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

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('StarterEmailService.generateAll', () => {
  it('writes a ready row for every moment', async () => {
    const d = makeDeps();
    const svc = new StarterEmailService(
      d.prisma as unknown as import('../../database/prisma.service.js').PrismaService,
      d.brandProfileService as unknown as import('../brand-profile/brand-profile.service.js').BrandProfileService,
      d.generator as unknown as import('../templates/components/component-data-generator.service.js').ComponentDataGenerator,
      d.renderer as unknown as import('./starter-email.renderer.js').StarterEmailRenderer,
    );
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out.map((r) => r.moment).sort()).toEqual([...STARTER_MOMENTS].sort());
    expect(out.every((r) => r.status === 'ready' && r.isFallback === false)).toBe(true);
  });

  it('falls back (ready + isFallback) when a moment generation throws', async () => {
    const d = makeDeps(true);
    const svc = new StarterEmailService(
      d.prisma as unknown as import('../../database/prisma.service.js').PrismaService,
      d.brandProfileService as unknown as import('../brand-profile/brand-profile.service.js').BrandProfileService,
      d.generator as unknown as import('../templates/components/component-data-generator.service.js').ComponentDataGenerator,
      d.renderer as unknown as import('./starter-email.renderer.js').StarterEmailRenderer,
    );
    await svc.generateAll('p1');
    const out = await d.prisma.onboardingStarterEmail.findMany();
    expect(out).toHaveLength(STARTER_MOMENTS.length);
    expect(out.every((r) => r.status === 'ready' && r.isFallback === true)).toBe(true);
    expect(out.every((r) => r.subjectSamples.length === 3)).toBe(true);
  });

  it('is idempotent — second run does not regenerate when all ready', async () => {
    const d = makeDeps();
    const svc = new StarterEmailService(
      d.prisma as unknown as import('../../database/prisma.service.js').PrismaService,
      d.brandProfileService as unknown as import('../brand-profile/brand-profile.service.js').BrandProfileService,
      d.generator as unknown as import('../templates/components/component-data-generator.service.js').ComponentDataGenerator,
      d.renderer as unknown as import('./starter-email.renderer.js').StarterEmailRenderer,
    );
    await svc.generateAll('p1');
    d.generator.generate.mockClear();
    await svc.generateAll('p1');
    expect(d.generator.generate).not.toHaveBeenCalled();
  });

  it('writes a minimal ready row when both generator AND renderer.renderFromSlots throw', async () => {
    const d = makeDeps(true, true);
    const svc = new StarterEmailService(
      d.prisma as unknown as import('../../database/prisma.service.js').PrismaService,
      d.brandProfileService as unknown as import('../brand-profile/brand-profile.service.js').BrandProfileService,
      d.generator as unknown as import('../templates/components/component-data-generator.service.js').ComponentDataGenerator,
      d.renderer as unknown as import('./starter-email.renderer.js').StarterEmailRenderer,
    );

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
