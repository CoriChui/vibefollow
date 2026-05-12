/**
 * SenderIdentityCard unit tests.
 *
 * The card is shown on the DNS sub-screen so a founder past the domain-entry
 * screen can still edit the From prefix + reply-to while DNS propagates.
 *
 * TZ=UTC enforced by vitest.setup.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:54676/api' }),
}));

vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn().mockResolvedValue({ fromLocalPart: 'hello', replyTo: '' }),
  updateSettings: vi.fn().mockResolvedValue(undefined),
}));

const settingsClient = await import('@/lib/settings-client');
const { SenderIdentityCard } = await import('./sender-identity-card');

describe('SenderIdentityCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(settingsClient.getSettings).mockResolvedValue({
      fromLocalPart: 'hello',
      replyTo: '',
    } as unknown as Awaited<ReturnType<typeof settingsClient.getSettings>>);
    vi.mocked(settingsClient.updateSettings).mockResolvedValue(
      undefined as unknown as Awaited<ReturnType<typeof settingsClient.updateSettings>>,
    );
  });

  it('pre-fills both fields from getSettings on mount', async () => {
    vi.mocked(settingsClient.getSettings).mockResolvedValueOnce({
      fromLocalPart: 'aiagent',
      replyTo: 'founder@acme.io',
    } as unknown as Awaited<ReturnType<typeof settingsClient.getSettings>>);

    render(<SenderIdentityCard projectId="p-1" domainName="acme.io" />);

    const prefix = (await screen.findByLabelText('Sender address prefix')) as HTMLInputElement;
    const replyTo = (await screen.findByLabelText('Reply-to address')) as HTMLInputElement;
    expect(prefix.value).toBe('aiagent');
    expect(replyTo.value).toBe('founder@acme.io');
    // Inline preview reflects the loaded prefix.
    expect(await screen.findByText('aiagent@acme.io')).toBeInTheDocument();
  });

  it('disables the Save button when nothing has changed', async () => {
    render(<SenderIdentityCard projectId="p-1" domainName="acme.io" />);
    const save = (await screen.findByLabelText('Save sender details')) as HTMLButtonElement;
    expect(save).toBeDisabled();
  });

  it('saves the patched fields via updateSettings and shows a Saved confirmation', async () => {
    const user = userEvent.setup();
    render(<SenderIdentityCard projectId="p-1" domainName="acme.io" />);

    const prefix = await screen.findByLabelText('Sender address prefix');
    await user.clear(prefix);
    await user.type(prefix, 'aiagent');

    const replyTo = screen.getByLabelText('Reply-to address');
    await user.type(replyTo, 'founder@acme.io');

    await user.click(screen.getByLabelText('Save sender details'));

    await waitFor(() => {
      expect(settingsClient.updateSettings).toHaveBeenCalledWith('p-1', {
        fromLocalPart: 'aiagent',
        replyTo: 'founder@acme.io',
      });
    });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('shows an inline error and does not call updateSettings for a malformed reply-to', async () => {
    const user = userEvent.setup();
    render(<SenderIdentityCard projectId="p-1" domainName="acme.io" />);

    await screen.findByLabelText('Sender address prefix');
    const replyTo = screen.getByLabelText('Reply-to address');
    await user.type(replyTo, 'not-an-email');
    await user.click(screen.getByLabelText('Save sender details'));

    expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
    expect(settingsClient.updateSettings).not.toHaveBeenCalled();
  });

  it('shows an inline error for a sender prefix with consecutive dots (RFC 5321 §4.1.2)', async () => {
    const user = userEvent.setup();
    render(<SenderIdentityCard projectId="p-1" domainName="acme.io" />);

    const prefix = await screen.findByLabelText('Sender address prefix');
    await user.clear(prefix);
    await user.type(prefix, 'hel..lo');
    await user.click(screen.getByLabelText('Save sender details'));

    expect(
      screen.getByText(/Lowercase letters, digits, dots, underscores, or dashes/i),
    ).toBeInTheDocument();
    expect(settingsClient.updateSettings).not.toHaveBeenCalled();
  });
});
