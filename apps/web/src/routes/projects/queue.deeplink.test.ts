import { describe, it, expect } from 'vitest';
import { tabFromParam } from './queue';

describe('tabFromParam', () => {
  it('returns the tab for a valid status param', () => {
    expect(tabFromParam('escalated')).toBe('escalated');
    expect(tabFromParam('auto_sent')).toBe('auto_sent');
    expect(tabFromParam('skipped')).toBe('skipped');
  });
  it('falls back to "pending" for null/invalid params', () => {
    expect(tabFromParam(null)).toBe('pending');
    expect(tabFromParam('')).toBe('pending');
    expect(tabFromParam('nonsense')).toBe('pending');
    expect(tabFromParam('Pending')).toBe('pending'); // case-sensitive: not a valid key
  });
});
