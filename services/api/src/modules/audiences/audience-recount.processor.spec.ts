/**
 * Unit tests for AudienceRecountProcessor.
 * PrismaService and AudiencesService are mocked.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { AudienceRecountProcessor } from './audience-recount.processor.js';
import type { AudiencesService } from './audiences.service.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const NOW = new Date('2026-05-04T12:00:00.000Z');
const STALE_DATE = new Date('2026-05-04T11:00:00.000Z'); // >15min ago

function makeAudienceRow(id: string, cachedAt: Date | null = null) {
  return {
    id,
    projectId: 'project-uuid-1',
    name: `Audience ${id}`,
    predicateJson: { lifecycleStage: { eq: 'trial' } },
    cachedCount: null,
    cachedAt,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makePrisma(rows: ReturnType<typeof makeAudienceRow>[]) {
  return {
    audience: {
      findMany: jest.fn().mockResolvedValue(rows),
    },
  };
}

function makeAudiencesService(recomputeImpl?: (id: string) => Promise<{ count: number }>) {
  return {
    recompute: recomputeImpl
      ? jest.fn().mockImplementation(recomputeImpl)
      : jest.fn().mockResolvedValue({ count: 5 }),
  } as unknown as AudiencesService;
}

function makeProcessor(prismaOverride?: unknown, audiencesSvcOverride?: AudiencesService) {
  const prisma = prismaOverride ?? makePrisma([makeAudienceRow('aud-1', STALE_DATE)]);
  const audiencesSvc = audiencesSvcOverride ?? makeAudiencesService();
  return {
    processor: new AudienceRecountProcessor(prisma as never, audiencesSvc),
    prisma: prisma as ReturnType<typeof makePrisma>,
    audiencesSvc,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('AudienceRecountProcessor.process', () => {
  it('selects only audiences with cachedAt < now-15min (stale)', async () => {
    const staleRows = [makeAudienceRow('aud-1', null), makeAudienceRow('aud-2', STALE_DATE)];
    const { processor, prisma } = makeProcessor(makePrisma(staleRows));

    const result = await processor.process({} as never);

    expect(result.recountedCount).toBe(2);
    expect(prisma.audience.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({ OR: expect.arrayContaining([{ cachedAt: null }]) }),
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        orderBy: expect.objectContaining({ cachedAt: expect.anything() }),
        take: 200,
      }),
    );
  });

  it('returns recountedCount equal to number of rows processed', async () => {
    const rows = [makeAudienceRow('a1'), makeAudienceRow('a2'), makeAudienceRow('a3')];
    const { processor } = makeProcessor(makePrisma(rows));

    const result = await processor.process({} as never);

    expect(result.recountedCount).toBe(3);
  });

  it('is resilient: one row error does not abort the rest of the batch', async () => {
    const rows = [makeAudienceRow('fail-1'), makeAudienceRow('ok-2'), makeAudienceRow('ok-3')];

    let callCount = 0;
    const audiencesSvc = makeAudiencesService((id) => {
      callCount++;
      if (id === 'fail-1') return Promise.reject(new Error('DB error'));
      return Promise.resolve({ count: 10 });
    });

    const { processor } = makeProcessor(makePrisma(rows), audiencesSvc);
    const result = await processor.process({} as never);

    // fail-1 threw, ok-2 + ok-3 succeeded
    expect(result.recountedCount).toBe(2);
    expect(callCount).toBe(3);
  });

  it('returns recountedCount=0 when no stale audiences found', async () => {
    const { processor } = makeProcessor(makePrisma([]));

    const result = await processor.process({} as never);

    expect(result.recountedCount).toBe(0);
  });

  it('passes orderBy cachedAt NULLS FIRST so null rows are processed earliest', async () => {
    const { processor, prisma } = makeProcessor(makePrisma([makeAudienceRow('aud-1', null)]));

    await processor.process({} as never);

    expect(prisma.audience.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { cachedAt: { sort: 'asc', nulls: 'first' } },
      }),
    );
  });
});
