import { describe, it, expect } from 'vitest';
import { scoreMatch, rankItems } from './command-matcher';

describe('scoreMatch', () => {
  it('returns 100 for exact case-insensitive match', () => {
    expect(scoreMatch('dashboard', 'Dashboard')).toBe(100);
    expect(scoreMatch('Inbox', 'inbox')).toBe(100);
  });

  it('returns 80 when target starts with input', () => {
    expect(scoreMatch('dash', 'Dashboard')).toBe(80);
    expect(scoreMatch('queu', 'Queue')).toBe(80);
  });

  it('returns 50 when every input token appears as a substring', () => {
    expect(scoreMatch('drafts pending', 'Pending drafts')).toBe(50);
    expect(scoreMatch('settings nav', 'Workspace settings & navigation')).toBe(50);
  });

  it('returns 30 when input is a subsequence', () => {
    // "icbx" → i_n_b_o_x  → in-order chars: i, n, b, x — yes, that's a subsequence
    expect(scoreMatch('icbx', 'inbox')).toBe(0); // c is not in inbox
    expect(scoreMatch('inx', 'inbox')).toBe(30);
  });

  it('returns 0 with no signal', () => {
    expect(scoreMatch('xyz', 'dashboard')).toBe(0);
    expect(scoreMatch('', 'dashboard')).toBe(0);
    expect(scoreMatch('   ', 'dashboard')).toBe(0);
  });
});

describe('rankItems', () => {
  const items = [
    { item: 'queue', text: 'Queue', alias: 'pending drafts' },
    { item: 'inbox', text: 'Inbox', alias: 'replies' },
    { item: 'analytics', text: 'Analytics', alias: 'metrics charts' },
    { item: 'dashboard', text: 'Dashboard' },
  ];

  it('returns top matches sorted by score', () => {
    const top = rankItems('dash', items);
    expect(top[0]).toBe('dashboard');
  });

  it('uses alias as a fallback signal', () => {
    const top = rankItems('replies', items);
    expect(top[0]).toBe('inbox');
  });

  it('returns empty when no scores > 0', () => {
    expect(rankItems('zzz', items)).toEqual([]);
  });

  it('respects the limit', () => {
    const dense = Array.from({ length: 20 }, (_v, i) => ({
      item: `item-${i}`,
      text: 'matches',
    }));
    expect(rankItems('matches', dense, 5)).toHaveLength(5);
  });
});
