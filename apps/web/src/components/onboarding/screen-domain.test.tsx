import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ScreenDomain } from './screen-domain';

const register = vi.fn();
const getSettings = vi.fn();
const updateSettings = vi.fn();

vi.mock('@/lib/email-domain-client', () => ({
  register: (...args: unknown[]) => register(...args),
}));
vi.mock('@/lib/settings-client', () => ({
  getSettings: (...args: unknown[]) => getSettings(...args),
  updateSettings: (...args: unknown[]) => updateSettings(...args),
}));

function renderTab(props: Partial<React.ComponentProps<typeof ScreenDomain>> = {}) {
  return render(
    <MemoryRouter>
      <ScreenDomain
        projectId="proj-1"
        onSuccess={vi.fn()}
        onAlreadyRegistered={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe('ScreenDomain — domain-only mode (showSenderFields=false)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSettings.mockResolvedValue({ replyTo: '', fromLocalPart: 'hello' });
    register.mockResolvedValue({ id: 'dom-1', name: 'acme.io', dkimVerified: false });
  });

  it('hides the Sender prefix and Reply-to inputs when showSenderFields is false', () => {
    renderTab({ showSenderFields: false });
    expect(screen.queryByLabelText(/sender address prefix/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/reply-to address/i)).not.toBeInTheDocument();
    // The domain field is still there.
    expect(screen.getByLabelText(/sending domain/i)).toBeInTheDocument();
  });

  it('registers the domain alone and never writes sender settings', async () => {
    const onSuccess = vi.fn();
    renderTab({ showSenderFields: false, onSuccess });

    await userEvent.type(screen.getByLabelText(/sending domain/i), 'acme.io');
    await userEvent.click(screen.getByRole('button', { name: /register domain/i }));

    await waitFor(() => expect(register).toHaveBeenCalledWith('proj-1', { domain: 'acme.io' }));
    expect(updateSettings).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalled();
  });

  it('still renders the sender fields in the default (wizard) mode', () => {
    renderTab();
    expect(screen.getByLabelText(/sender address prefix/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/reply-to address/i)).toBeInTheDocument();
  });
});
