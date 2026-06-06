import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getStarterEmails, sendStarterSample } from './starter-emails-client';

describe('starter-emails-client', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('GET parses the { data: { items } } envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: {
            items: [
              {
                id: '1',
                moment: 'welcome',
                status: 'ready',
                subjectSamples: ['Hi'],
                html: '<p>x</p>',
                text: 'x',
                isFallback: false,
              },
            ],
          },
        }),
      })) as unknown as typeof fetch,
    );
    const items = await getStarterEmails('proj-1');
    expect(items).toHaveLength(1);
    expect(items[0].moment).toBe('welcome');
    expect(items[0].status).toBe('ready');
  });

  it('POST send-sample returns { ok, messageId }', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: { ok: true, messageId: 'm1' } }),
      })) as unknown as typeof fetch,
    );
    const res = await sendStarterSample('proj-1', 'welcome');
    expect(res.ok).toBe(true);
    expect(res.messageId).toBe('m1');
  });
});
