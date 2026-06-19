import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

// ── settings hook stub ────────────────────────────────────────────────────────
let mockSettings: { data?: { mailingAddress: string | null } } = { data: undefined };
vi.mock('@/lib/hooks/settings', () => ({
  useSettings: () => mockSettings,
}));

import { MailingAddressBanner } from './mailing-address-banner';

function renderBanner() {
  return render(
    <MemoryRouter>
      <MailingAddressBanner projectId="p1" />
    </MemoryRouter>,
  );
}

describe('MailingAddressBanner', () => {
  it('renders null while settings are loading', () => {
    mockSettings = { data: undefined };
    const { container } = renderBanner();
    expect(container.firstChild).toBeNull();
  });

  it('renders null when mailingAddress is a non-empty string', () => {
    mockSettings = { data: { mailingAddress: '123 Main St, Springfield' } };
    const { container } = renderBanner();
    expect(container.firstChild).toBeNull();
  });

  it('renders the warning banner when mailingAddress is whitespace only', () => {
    mockSettings = { data: { mailingAddress: '   ' } };
    renderBanner();
    expect(screen.getByTestId('mailing-address-global-banner')).toBeInTheDocument();
  });

  it('renders the warning banner when mailingAddress is null', () => {
    mockSettings = { data: { mailingAddress: null } };
    renderBanner();
    expect(screen.getByTestId('mailing-address-global-banner')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/required by CAN-SPAM/i)).toBeInTheDocument();
  });

  it('renders the warning banner when mailingAddress is an empty string', () => {
    mockSettings = { data: { mailingAddress: '' } };
    renderBanner();
    expect(screen.getByTestId('mailing-address-global-banner')).toBeInTheDocument();
  });

  it('the "Add it in Settings" link points to /projects/settings', () => {
    mockSettings = { data: { mailingAddress: null } };
    renderBanner();
    expect(screen.getByRole('link', { name: /add it in settings/i })).toHaveAttribute(
      'href',
      '/projects/settings',
    );
  });
});
