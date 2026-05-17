import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/webhooks-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/webhooks-client')>();
  return {
    ...actual,
    createWebhookEndpoint: vi.fn(),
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

const webhooksMock = await import('@/lib/webhooks-client');
const { CreateWebhookDialog } = await import('../create-webhook-dialog');

function makeIssued(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wh-new',
    projectId: 'proj-1',
    url: 'https://example.com/webhooks',
    events: [],
    status: 'active' as const,
    createdAt: '2026-05-15T10:00:00.000Z',
    updatedAt: '2026-05-15T10:00:00.000Z',
    disabledAt: null,
    signingSecret: 'whsec_abc123def456',
    ...overrides,
  };
}

describe('CreateWebhookDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('disables submit while the URL is empty and enables it when a valid https URL is typed', async () => {
    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={() => {}} />,
    );

    const submit = screen.getByRole('button', { name: 'Create webhook endpoint' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Webhook endpoint URL'), 'https://example.com/hook');
    expect(submit).toBeEnabled();
  });

  it('rejects non-https URLs and surfaces an inline validation message', async () => {
    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={() => {}} />,
    );

    const input = screen.getByLabelText('Webhook endpoint URL');
    await userEvent.type(input, 'http://insecure.example.com/hook');
    // Trigger the on-blur validation gate the spec requires.
    input.blur();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/https/);
    });
    expect(screen.getByRole('button', { name: 'Create webhook endpoint' })).toBeDisabled();
  });

  it('submits with empty events[] when the "Subscribe to all" toggle stays on', async () => {
    vi.mocked(webhooksMock.createWebhookEndpoint).mockResolvedValue(makeIssued());
    const onIssued = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={onClose} onIssued={onIssued} />,
    );

    await userEvent.type(screen.getByLabelText('Webhook endpoint URL'), 'https://example.com/hook');
    await userEvent.click(screen.getByRole('button', { name: 'Create webhook endpoint' }));

    await waitFor(() => {
      expect(webhooksMock.createWebhookEndpoint).toHaveBeenCalledWith('proj-1', {
        url: 'https://example.com/hook',
        events: [],
      });
    });
    expect(onIssued).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('submits the explicit subset when the "Subscribe to all" toggle is OFF', async () => {
    vi.mocked(webhooksMock.createWebhookEndpoint).mockResolvedValue(
      makeIssued({ events: ['email.opened', 'email.replied'] }),
    );
    const onIssued = vi.fn();

    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={onIssued} />,
    );

    await userEvent.type(screen.getByLabelText('Webhook endpoint URL'), 'https://example.com/hook');

    // Turn off the subscribe-all toggle so the explicit checkboxes become
    // editable. All five per-event boxes start checked (mirrors the visual
    // "all selected" state). Uncheck the three we don't want so only two
    // remain: email.opened and email.replied.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Subscribe to all events' }));

    await userEvent.click(screen.getByRole('checkbox', { name: 'Subscribe to email.clicked' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Subscribe to email.bounced' }));
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Subscribe to email.unsubscribed' }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Create webhook endpoint' }));

    await waitFor(() => {
      expect(webhooksMock.createWebhookEndpoint).toHaveBeenCalledTimes(1);
    });
    const call = vi.mocked(webhooksMock.createWebhookEndpoint).mock.calls[0];
    expect(call[0]).toBe('proj-1');
    expect(call[1].url).toBe('https://example.com/hook');
    expect(call[1].events.sort()).toEqual(['email.opened', 'email.replied'].sort());
    expect(onIssued).toHaveBeenCalledTimes(1);
  });

  it('blocks submission when subscribe-all is off and no events are selected', async () => {
    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={() => {}} onIssued={() => {}} />,
    );

    await userEvent.type(screen.getByLabelText('Webhook endpoint URL'), 'https://example.com/hook');
    // Flip subscribe-all off, then uncheck every pre-checked event to land at
    // zero selected events. The submit button must guard against this state.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Subscribe to all events' }));

    for (const event of [
      'email.opened',
      'email.clicked',
      'email.bounced',
      'email.replied',
      'email.unsubscribed',
    ]) {
      await userEvent.click(screen.getByRole('checkbox', { name: `Subscribe to ${event}` }));
    }

    const submit = screen.getByRole('button', { name: 'Create webhook endpoint' });
    expect(submit).toBeDisabled();
  });

  it('surfaces server-side errors inline without closing', async () => {
    vi.mocked(webhooksMock.createWebhookEndpoint).mockRejectedValue(new Error('url: not allowed'));
    const onIssued = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={onClose} onIssued={onIssued} />,
    );

    await userEvent.type(screen.getByLabelText('Webhook endpoint URL'), 'https://example.com/hook');
    await userEvent.click(screen.getByRole('button', { name: 'Create webhook endpoint' }));

    await waitFor(() => {
      expect(screen.getByText('url: not allowed')).toBeInTheDocument();
    });
    expect(onIssued).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cancel closes without calling the API', async () => {
    const onClose = vi.fn();
    render(
      <CreateWebhookDialog projectId="proj-1" open={true} onClose={onClose} onIssued={() => {}} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(webhooksMock.createWebhookEndpoint).not.toHaveBeenCalled();
  });
});
