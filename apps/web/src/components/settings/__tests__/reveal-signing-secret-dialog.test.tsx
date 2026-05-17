import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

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
    for (const k of Object.keys(_store)) {
      delete _store[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText } },
  writable: true,
  configurable: true,
});

const { RevealSigningSecretDialog } = await import('../reveal-signing-secret-dialog');

function makeIssued(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wh-1',
    projectId: 'proj-1',
    url: 'https://example.com/webhooks',
    events: [] as string[],
    status: 'active' as const,
    createdAt: '2026-05-15T10:00:00.000Z',
    updatedAt: '2026-05-15T10:00:00.000Z',
    disabledAt: null,
    signingSecret: 'whsec_supersecretvalue_abc1234',
    ...overrides,
  };
}

describe('RevealSigningSecretDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    writeText.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the plaintext signing secret and the storage instruction', () => {
    render(<RevealSigningSecretDialog issued={makeIssued()} onClose={() => {}} />);

    expect(screen.getByLabelText('Plaintext signing secret')).toHaveTextContent(
      'whsec_supersecretvalue_abc1234',
    );
    // The description mentions the canonical env-var name + the SDK helper.
    expect(screen.getByText(/VIBEFOLLOW_WEBHOOK_SECRET/)).toBeInTheDocument();
    expect(screen.getByText(/constructEvent/)).toBeInTheDocument();
  });

  it('copies the plaintext when the copy button is clicked', async () => {
    render(<RevealSigningSecretDialog issued={makeIssued()} onClose={() => {}} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy signing secret to clipboard' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('whsec_supersecretvalue_abc1234');
    });
    // Button transitions to a "Copied!" confirmation.
    expect(
      screen.getByRole('button', { name: 'Copy signing secret to clipboard' }),
    ).toHaveTextContent('Copied!');
  });

  it('does NOT close on ESC keypress while the secret is visible', async () => {
    const onClose = vi.fn();
    render(<RevealSigningSecretDialog issued={makeIssued()} onClose={onClose} />);

    expect(screen.getByLabelText('Plaintext signing secret')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    // The dialog must remain visible and onClose must not have fired.
    expect(screen.getByLabelText('Plaintext signing secret')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only via the explicit "I\'ve saved it" button and emits the after-close warning', async () => {
    const onClose = vi.fn();
    const onAfterClose = vi.fn();
    render(
      <RevealSigningSecretDialog
        issued={makeIssued()}
        onClose={onClose}
        onAfterClose={onAfterClose}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: "I've saved the signing secret" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAfterClose).toHaveBeenCalledTimes(1);
    expect(onAfterClose.mock.calls[0][0]).toMatch(/recreate the endpoint/);
  });

  it('renders nothing when issued is null', () => {
    render(<RevealSigningSecretDialog issued={null} onClose={() => {}} />);
    // No dialog content is mounted in the portal.
    expect(screen.queryByLabelText('Plaintext signing secret')).not.toBeInTheDocument();
  });
});
