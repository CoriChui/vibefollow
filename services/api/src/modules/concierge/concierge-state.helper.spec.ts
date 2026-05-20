/**
 * Unit tests for ConciergeStateHelper. The classify() pure function
 * gets exhaustive boundary coverage; listForFounder() is exercised
 * with a mocked Prisma client to confirm it threads founderId +
 * status='active' through the query.
 */

import { ConciergeStateHelper } from './concierge-state.helper.js';
import type { PrismaService } from '../../database/prisma.service.js';

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const FIXED_NOW = new Date('2026-05-21T12:00:00Z').getTime();

describe('ConciergeStateHelper.classify', () => {
  const prisma = {
    project: { findMany: jest.fn() },
  } as unknown as PrismaService;
  const helper = new ConciergeStateHelper(prisma);

  it('returns pre_event when firstEventReceivedAt is null', () => {
    const result = helper.classify('p-1', null, FIXED_NOW);
    expect(result).toEqual({
      projectId: 'p-1',
      state: 'pre_event',
      firstEventReceivedAt: null,
    });
  });

  it('returns first_event_seen for events inside the 7-day window', () => {
    const at = new Date(FIXED_NOW - 6 * 24 * 60 * 60 * 1000);
    const result = helper.classify('p-1', at, FIXED_NOW);
    expect(result.state).toBe('first_event_seen');
    expect(result.firstEventReceivedAt).toBe(at.toISOString());
  });

  it('returns first_event_seen exactly at the 7-day boundary', () => {
    const at = new Date(FIXED_NOW - SEVEN_DAYS);
    const result = helper.classify('p-1', at, FIXED_NOW);
    expect(result.state).toBe('first_event_seen');
  });

  it('returns active just past the 7-day boundary', () => {
    const at = new Date(FIXED_NOW - SEVEN_DAYS - 1);
    const result = helper.classify('p-1', at, FIXED_NOW);
    expect(result.state).toBe('active');
  });

  it('returns first_event_seen when the timestamp matches now exactly', () => {
    const at = new Date(FIXED_NOW);
    const result = helper.classify('p-1', at, FIXED_NOW);
    expect(result.state).toBe('first_event_seen');
  });

  it('treats a future timestamp (clock skew) as active — never pre_event', () => {
    // Defence-in-depth: if a client clock or backfill writes a future
    // value, we should not show the celebration banner because the age
    // is negative. We classify as `active` instead.
    const at = new Date(FIXED_NOW + 1000);
    const result = helper.classify('p-1', at, FIXED_NOW);
    expect(result.state).toBe('active');
  });
});

describe('ConciergeStateHelper.listForFounder', () => {
  it('queries active projects for the founder and classifies each row', async () => {
    // Use real Date.now() rather than FIXED_NOW — listForFounder calls
    // Date.now() internally so the assertions need to be relative to the
    // same epoch.
    const now = Date.now();
    const findMany = jest.fn().mockResolvedValue([
      { id: 'p-1', firstEventReceivedAt: null },
      { id: 'p-2', firstEventReceivedAt: new Date(now - 1000) },
      { id: 'p-3', firstEventReceivedAt: new Date(now - SEVEN_DAYS - 60_000) },
    ]);
    const prisma = { project: { findMany } } as unknown as PrismaService;
    const helper = new ConciergeStateHelper(prisma);

    const result = await helper.listForFounder('f-1');

    expect(findMany).toHaveBeenCalledWith({
      where: { founderId: 'f-1', status: 'active' },
      select: { id: true, firstEventReceivedAt: true },
    });
    expect(result.map((r) => r.state)).toEqual(['pre_event', 'first_event_seen', 'active']);
  });

  it('returns [] when the founder has no projects', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { project: { findMany } } as unknown as PrismaService;
    const helper = new ConciergeStateHelper(prisma);
    const result = await helper.listForFounder('f-1');
    expect(result).toEqual([]);
  });
});
