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

describe('ScreenDomain — embedded mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSettings.mockResolvedValue({ replyTo: '', fromLocalPart: 'hello' });
    register.mockResolvedValue({ id: 'dom-1', name: 'acme.io', dkimVerified: false });
  });

  it('suppresses eyebrow, hero heading, and description when embedded', () => {
    renderTab({ embedded: true });
    // No "Sending domain" eyebrow div (the field label <label> still renders,
    // so we scope to the Eyebrow's <div> wrapper to avoid a false positive).
    expect(screen.queryByText(/^sending domain$/i, { selector: 'div' })).not.toBeInTheDocument();
    expect(screen.queryByText(/send from.*your.*own.*domain/i)).not.toBeInTheDocument();
    // No hero description paragraph
    expect(screen.queryByText(/enter the domain.*we'll generate the dns/i)).not.toBeInTheDocument();
  });

  it('hides sender prefix and reply-to inputs when embedded', () => {
    renderTab({ embedded: true });
    expect(screen.queryByLabelText(/sender address prefix/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/reply-to address/i)).not.toBeInTheDocument();
    // Domain field still present
    expect(screen.getByLabelText(/sending domain/i)).toBeInTheDocument();
  });

  it('labels the submit button "Register domain" when embedded', () => {
    renderTab({ embedded: true });
    expect(screen.getByRole('button', { name: /^register domain$/i })).toBeInTheDocument();
  });

  it('registers domain-only without calling updateSettings when embedded', async () => {
    const onSuccess = vi.fn();
    renderTab({ embedded: true, onSuccess });

    await userEvent.type(screen.getByLabelText(/sending domain/i), 'acme.io');
    await userEvent.click(screen.getByRole('button', { name: /^register domain$/i }));

    await waitFor(() => expect(register).toHaveBeenCalledWith('proj-1', { domain: 'acme.io' }));
    expect(updateSettings).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalled();
  });

  it('does not render a back-link when embedded', () => {
    renderTab({ embedded: true });
    expect(screen.queryByRole('link', { name: /knowledge base/i })).not.toBeInTheDocument();
  });

  it('wizard mode (no embedded) still renders eyebrow, hero, and sender fields', () => {
    renderTab();
    expect(screen.getByText(/send from/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/sender address prefix/i)).toBeInTheDocument();
  });
});
