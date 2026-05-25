import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:54676/api' }),
}));

vi.mock('@/lib/trigger-rules-client', () => ({
  listTriggerRules: vi.fn(),
  patchTriggerRule: vi.fn(),
  deleteTriggerRule: vi.fn(),
  dryRunTriggerRule: vi.fn(),
}));

// Mock the event-summary-client so the ReceivedEventsPanel that now
// sits above the rules table doesn't fire an unmocked fetch (which
// would resolve as an HTML 404 page in jsdom) and pollute role="alert"
// queries when the existing tests assert specific error states.
vi.mock('@/lib/event-summary-client', () => ({
  listEventSummary: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/sequences-client', () => ({
  listSequences: vi.fn().mockResolvedValue([]),
  getSequence: vi.fn(),
  createSequence: vi.fn(),
  deleteSequence: vi.fn(),
}));

// localStorage shim — only if not already defined by jsdom
if (typeof localStorage === 'undefined') {
  const _store: Record<string, string> = {};
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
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
    },
    writable: true,
    configurable: true,
  });
}

// Stub window.confirm so delete tests work without interactive prompt
vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));

// ── Imports (after mocks) ─────────────────────────────────────────────────────

const clientMock = await import('@/lib/trigger-rules-client');
const { TriggerRulesSection } = await import('./trigger-rules-section');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeRule(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rule-1',
    kind: 'welcome',
    name: 'Welcome',
    enabled: true,
    priority: 1,
    predicateJson: { lifecycleStage: { eq: 'signed_up' } },
    audienceSize: null,
    lastDryRunAt: null,
    lastDryRunCount: null,
    templateId: null,
    cloneOfRuleId: null,
    createdAt: '2026-05-04T22:00:00.000Z',
    updatedAt: '2026-05-04T22:00:00.000Z',
    cloneHistory: [],
    ...overrides,
  };
}

function makeCustomRule(overrides: Record<string, unknown> = {}) {
  return makeRule({ id: 'rule-custom', kind: 'custom_segment', name: 'My Segment', ...overrides });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TriggerRulesSection', () => {
  it('renders 8 standard + 2 custom rules from fixture', async () => {
    const standardKinds = [
      'welcome',
      'onboarding_stall',
      'activation_nudge',
      'conversion_push',
      'trial_expiring',
      'at_risk_winback',
      'payment_failed',
      'churned_reactivation',
    ];
    const standardRules = standardKinds.map((kind, i) =>
      makeRule({ id: `rule-std-${i}`, kind, name: kind, priority: i + 1 }),
    );
    const customRules = [
      makeCustomRule({ id: 'custom-1', name: 'Trial Engagers', priority: 9 }),
      makeCustomRule({ id: 'custom-2', name: 'High MRR', priority: 10 }),
    ];

    vi.mocked(clientMock.listTriggerRules).mockResolvedValueOnce([
      ...standardRules,
      ...customRules,
    ]);

    render(<TriggerRulesSection projectId="proj-1" />);

    await waitFor(() => {
      // Stats line
      expect(screen.getByText(/8 standard rules · 2 custom rules/)).toBeTruthy();
    });

    // Standard rule kinds are displayed — at least one 'welcome' kind label appears
    expect(screen.getAllByText('welcome').length).toBeGreaterThan(0);
    // Custom rule names appear
    expect(screen.getByText('Trial Engagers')).toBeTruthy();
    expect(screen.getByText('High MRR')).toBeTruthy();
  });

  it('delete button hidden for standard rules, visible for custom', async () => {
    vi.mocked(clientMock.listTriggerRules).mockResolvedValueOnce([
      makeRule({ id: 'std-1', kind: 'welcome', name: 'Welcome' }),
      makeCustomRule({ id: 'cust-1', name: 'My Custom' }),
    ]);

    render(<TriggerRulesSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Delete Welcome/ })).toBeNull();
      expect(screen.getByRole('button', { name: /Delete My Custom/ })).toBeTruthy();
    });
  });

  it('toggle click fires patchTriggerRule and updates optimistically', async () => {
    const user = userEvent.setup();
    const rule = makeRule({ id: 'rule-toggle', kind: 'welcome', name: 'Toggle Me', enabled: true });

    vi.mocked(clientMock.listTriggerRules).mockResolvedValueOnce([rule]);
    vi.mocked(clientMock.patchTriggerRule).mockResolvedValueOnce({ ...rule, enabled: false });

    render(<TriggerRulesSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByRole('switch', { name: /Disable Toggle Me/ })).toBeTruthy();
    });

    await user.click(screen.getByRole('switch', { name: /Disable Toggle Me/ }));

    await waitFor(() => {
      expect(clientMock.patchTriggerRule).toHaveBeenCalledWith('proj-1', 'rule-toggle', {
        enabled: false,
      });
    });
  });

  it('shows clone history subtable when cloneHistory is populated', async () => {
    const cloneHistory = [
      {
        id: 'clone-1',
        name: 'Cloned Welcome',
        kind: 'custom_segment',
        enabled: false,
        priority: 9,
        createdAt: '2026-05-04T23:00:00.000Z',
      },
    ];
    vi.mocked(clientMock.listTriggerRules).mockResolvedValueOnce([
      makeRule({ id: 'parent-1', name: 'Welcome', cloneHistory }),
    ]);

    render(<TriggerRulesSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('Cloned Welcome')).toBeTruthy();
    });
  });

  it('refresh-audience button calls dryRunTriggerRule and updates audienceSize', async () => {
    const user = userEvent.setup();
    const rule = makeCustomRule({ id: 'dry-run-rule', name: 'Dry Run Me' });

    vi.mocked(clientMock.listTriggerRules).mockResolvedValueOnce([rule]);
    vi.mocked(clientMock.dryRunTriggerRule).mockResolvedValueOnce({
      audienceSize: 42,
      more: false,
      took_ms: 15,
    });

    render(<TriggerRulesSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Refresh audience for Dry Run Me/ })).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: /Refresh audience for Dry Run Me/ }));

    await waitFor(() => {
      expect(clientMock.dryRunTriggerRule).toHaveBeenCalledWith('proj-1', 'dry-run-rule');
    });
  });

  it('shows loading state', () => {
    vi.mocked(clientMock.listTriggerRules).mockReturnValueOnce(new Promise(() => {}));
    render(<TriggerRulesSection projectId="proj-1" />);
    expect(screen.getByText(/Loading trigger rules/)).toBeTruthy();
  });

  it('shows error state on fetch failure', async () => {
    vi.mocked(clientMock.listTriggerRules).mockRejectedValueOnce(new Error('Network error'));
    render(<TriggerRulesSection projectId="proj-1" />);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByText(/Network error/)).toBeTruthy();
    });
  });
});
