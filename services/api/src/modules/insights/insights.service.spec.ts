/**
 * InsightsService unit tests.
 *
 * Three signals to exercise:
 *   1. drafts_bouncing — emitted when there's >=1 draft with a
 *      last_send_failure_code AND a mutable status.
 *   2. dkim_blocking — emitted when domain.dkimVerified is false AND
 *      there's >=1 pending draft.
 *   3. rules_no_matches — emitted when >=1 enabled rule has 0-result
 *      dry-run in the last 7d OR never dry-ran.
 *
 * Each is independent — the service does not gate one on another.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { InsightsService } from './insights.service.js';
import { PrismaService } from '../../database/prisma.service.js';

function makePrismaMock() {
  return {
    draft: { count: jest.fn() },
    domain: { findUnique: jest.fn() },
    triggerRuleConfig: { count: jest.fn() },
    // AI-narrated layer — these tests focus on the deterministic
    // checks, so the narrated table always returns an empty array.
    // The narration layer has its own dedicated tests.
    generatedInsight: { findMany: jest.fn().mockResolvedValue([]) },
    // bounce/complaint-throttle insight queries email_send_logs via
    // $queryRaw. Default to zero rows; per-test overrides flip
    // mockImplementationOnce when exercising the threshold logic.
    $queryRaw: jest.fn().mockResolvedValue([{ total: 0n, bounced: 0n, complained: 0n }]),
  };
}

describe('InsightsService', () => {
  let service: InsightsService;
  let prisma: ReturnType<typeof makePrismaMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    const module: TestingModule = await Test.createTestingModule({
      providers: [InsightsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(InsightsService);
  });

  describe('drafts_bouncing', () => {
    it('emits when at least one mutable draft has a last_send_failure_code', async () => {
      prisma.draft.count
        .mockResolvedValueOnce(3) // bouncing
        .mockResolvedValueOnce(0); // deferred for dkim check (not called — guard returns first)
      prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: true });
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

      const insights = await service.forProject('proj-1');

      const bouncing = insights.find((i) => i.kind === 'drafts_bouncing');
      expect(bouncing).toBeDefined();
      expect(bouncing?.severity).toBe('urgent');
      expect(bouncing?.title).toContain('3');
      expect(bouncing?.action).toEqual({
        kind: 'route',
        label: 'Open queue',
        route: '/projects/queue',
      });
    });

    it('does not emit when zero mutable drafts have a failure code', async () => {
      prisma.draft.count.mockResolvedValueOnce(0);
      prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: true });
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

      const insights = await service.forProject('proj-1');
      expect(insights.find((i) => i.kind === 'drafts_bouncing')).toBeUndefined();
    });
  });

  describe('dkim_blocking', () => {
    it('emits when DKIM is unverified AND there is at least one pending draft', async () => {
      prisma.draft.count
        .mockResolvedValueOnce(0) // no bouncing
        .mockResolvedValueOnce(5); // pending count for dkim
      prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: false });
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

      const insights = await service.forProject('proj-1');

      const dkim = insights.find((i) => i.kind === 'dkim_blocking');
      expect(dkim).toBeDefined();
      expect(dkim?.severity).toBe('urgent');
      expect(dkim?.title).toContain('5 drafts waiting');
    });

    it('does not emit when DKIM is verified, even with pending drafts', async () => {
      prisma.draft.count.mockResolvedValue(10);
      prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: true });
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

      const insights = await service.forProject('proj-1');
      expect(insights.find((i) => i.kind === 'dkim_blocking')).toBeUndefined();
    });

    it('does not emit when there is no Domain row', async () => {
      prisma.draft.count.mockResolvedValueOnce(0).mockResolvedValueOnce(5);
      prisma.domain.findUnique.mockResolvedValueOnce(null);
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

      const insights = await service.forProject('proj-1');
      expect(insights.find((i) => i.kind === 'dkim_blocking')).toBeUndefined();
    });
  });

  describe('rules_no_matches', () => {
    it('emits when at least one enabled rule has zero matches', async () => {
      prisma.draft.count.mockResolvedValue(0);
      prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: true });
      prisma.triggerRuleConfig.count.mockResolvedValueOnce(2);

      const insights = await service.forProject('proj-1');

      const rules = insights.find((i) => i.kind === 'rules_no_matches');
      expect(rules).toBeDefined();
      expect(rules?.severity).toBe('recommendation');
      expect(rules?.title).toContain('2 trigger rules');
    });
  });

  it('returns multiple insights when multiple signals fire', async () => {
    prisma.draft.count
      .mockResolvedValueOnce(2) // bouncing
      .mockResolvedValueOnce(4); // pending for dkim
    prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: false });
    prisma.triggerRuleConfig.count.mockResolvedValueOnce(1);

    const insights = await service.forProject('proj-1');
    expect(insights.map((i) => i.kind).sort()).toEqual([
      'dkim_blocking',
      'drafts_bouncing',
      'rules_no_matches',
    ]);
  });

  it('returns empty list when no signals fire', async () => {
    prisma.draft.count.mockResolvedValue(0);
    prisma.domain.findUnique.mockResolvedValueOnce({ dkimVerified: true });
    prisma.triggerRuleConfig.count.mockResolvedValueOnce(0);

    const insights = await service.forProject('proj-1');
    expect(insights).toEqual([]);
  });
});
