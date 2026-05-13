/**
 * InsightsSection unit tests.
 *
 * Three behaviours:
 *   1. Renders the empty-state copy when the API returns no insights.
 *   2. Renders each returned insight as a card with title + action button.
 *   3. Dismiss + snooze affordances persist to localStorage and hide the row.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Insight } from '@/lib/insights-client';

// localStorage shim (same pattern as dashboard.test.tsx).
const _store: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) delete _store[k];
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/insights-client', () => ({
  listInsights: vi.fn(),
}));

const insightsClient = await import('@/lib/insights-client');
const { InsightsSection } = await import('./insights-section');

function makeBouncingInsight(): Insight {
  return {
    id: 'proj-1:drafts_bouncing',
    kind: 'drafts_bouncing',
    severity: 'urgent',
    title: '3 drafts keep failing to send',
    body: 'The email provider is rejecting these recipients.',
    action: { kind: 'route', label: 'Open queue', route: '/projects/queue' },
    generatedAt: '2026-05-13T00:00:00Z',
  };
}

function makeSilentRulesInsight(): Insight {
  return {
    id: 'proj-1:rules_no_matches',
    kind: 'rules_no_matches',
    severity: 'recommendation',
    title: '2 trigger rules matching nobody',
    body: 'These rules are enabled but haven’t matched any user.',
    action: { kind: 'route', label: 'Open rules', route: '/projects/settings#trigger-rules' },
    generatedAt: '2026-05-13T00:00:00Z',
  };
}

describe('InsightsSection', () => {
  beforeEach(() => {
    _localStorageMock.clear();
    vi.clearAllMocks();
  });

  it('renders the empty-state copy when the API returns no insights', async () => {
    vi.mocked(insightsClient.listInsights).mockResolvedValueOnce([]);
    render(
      <MemoryRouter>
        <InsightsSection projectId="proj-1" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByText('Nothing flagged today. The AI is on top of things.'),
      ).toBeInTheDocument();
    });
  });

  it('renders each insight as a card with its action button', async () => {
    vi.mocked(insightsClient.listInsights).mockResolvedValueOnce([
      makeBouncingInsight(),
      makeSilentRulesInsight(),
    ]);
    render(
      <MemoryRouter>
        <InsightsSection projectId="proj-1" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('3 drafts keep failing to send')).toBeInTheDocument();
      expect(screen.getByText('2 trigger rules matching nobody')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open queue' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open rules' })).toBeInTheDocument();
    });
  });

  it('dismiss persists to localStorage and hides the row', async () => {
    vi.mocked(insightsClient.listInsights).mockResolvedValueOnce([makeBouncingInsight()]);
    render(
      <MemoryRouter>
        <InsightsSection projectId="proj-1" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('3 drafts keep failing to send')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('Dismiss insight'));
    expect(_store['arm.insights.dismissed.proj-1:drafts_bouncing']).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByText('3 drafts keep failing to send')).not.toBeInTheDocument();
    });
  });

  it('snooze writes a future timestamp to localStorage and hides the row', async () => {
    vi.mocked(insightsClient.listInsights).mockResolvedValueOnce([makeSilentRulesInsight()]);
    render(
      <MemoryRouter>
        <InsightsSection projectId="proj-1" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('2 trigger rules matching nobody')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('Snooze for 7 days'));
    const snoozedUntil = _store['arm.insights.snoozed.proj-1:rules_no_matches'];
    expect(snoozedUntil).toBeDefined();
    expect(Number(snoozedUntil)).toBeGreaterThan(Date.now());
    await waitFor(() => {
      expect(screen.queryByText('2 trigger rules matching nobody')).not.toBeInTheDocument();
    });
  });
});
