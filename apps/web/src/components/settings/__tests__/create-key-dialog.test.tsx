import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/api-keys-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-keys-client')>();
  return {
    ...actual,
    listApiKeys: vi.fn(),
    issueApiKey: vi.fn(),
    revokeApiKey: vi.fn(),
  };
});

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

const apiMock = await import('@/lib/api-keys-client');
const { CreateKeyDialog } = await import('../create-key-dialog');

function makeIssued(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-new',
    plaintext: 'sk_live_supersecret_abc1234',
    last4: '1234',
    name: 'Production',
    keyType: 'ingest' as const,
    scopes: ['ingest:write'],
    createdAt: '2026-05-15T10:00:00.000Z',
    status: 'active' as const,
    ...overrides,
  };
}

describe('CreateKeyDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('disables submit while name is empty and enables it when typed', async () => {
    render(
      <CreateKeyDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={() => {}} />,
    );

    const submit = screen.getByRole('button', { name: 'Create API key' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByLabelText('API key name'), 'Production');
    expect(submit).toBeEnabled();
  });

  it('POSTs the trimmed name and forwards the issued key to onIssued', async () => {
    vi.mocked(apiMock.issueApiKey).mockResolvedValue(makeIssued());
    const onIssued = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateKeyDialog projectId="proj-1" open={true} onClose={onClose} onIssued={onIssued} />,
    );

    await userEvent.type(screen.getByLabelText('API key name'), '  Production  ');
    await userEvent.click(screen.getByRole('button', { name: 'Create API key' }));

    await waitFor(() => {
      expect(apiMock.issueApiKey).toHaveBeenCalledWith('proj-1', { name: 'Production' });
    });
    expect(onIssued).toHaveBeenCalledTimes(1);
    expect(onIssued.mock.calls[0][0].plaintext).toBe('sk_live_supersecret_abc1234');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('surfaces server-side validation errors inline without closing', async () => {
    vi.mocked(apiMock.issueApiKey).mockRejectedValue(new Error('name: must be unique'));
    const onIssued = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateKeyDialog projectId="proj-1" open={true} onClose={onClose} onIssued={onIssued} />,
    );

    await userEvent.type(screen.getByLabelText('API key name'), 'duplicate');
    await userEvent.click(screen.getByRole('button', { name: 'Create API key' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('name: must be unique');
    });
    expect(onIssued).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('rejects names longer than 64 characters by capping input length', async () => {
    render(
      <CreateKeyDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={() => {}} />,
    );

    const input = screen.getByLabelText('API key name') as HTMLInputElement;
    // maxLength={64} caps the value via the DOM; typing more is dropped.
    await userEvent.type(input, 'a'.repeat(70));
    expect(input.value.length).toBe(64);
  });

  it('cancel closes without calling the API', async () => {
    const onClose = vi.fn();
    render(
      <CreateKeyDialog projectId="proj-1" open={true} onClose={onClose} onIssued={() => {}} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(apiMock.issueApiKey).not.toHaveBeenCalled();
  });
});
