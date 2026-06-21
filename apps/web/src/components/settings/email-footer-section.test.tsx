/**
 * EmailFooterSection — render + interaction smoke.
 *
 * Mounts the component against a mocked settings client and confirms the
 * form fields, mailing-address banner, live preview, and the "Suggest
 * from website" pre-fill flow all wire through. The end-to-end backend
 * path (PATCH /settings, GET /footer-suggestions) is covered by api
 * specs; this test only asserts the React surface.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';
import type { ProjectSettings } from '@/lib/settings-client';

vi.mock('@/lib/settings-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/settings-client')>();
  return {
    ...actual,
    updateSettings: vi.fn(),
    getFooterSuggestions: vi.fn(),
  };
});

const { updateSettings, getFooterSuggestions } = await import('@/lib/settings-client');
const { EmailFooterSection } = await import('./email-footer-section');

const baseSettings: ProjectSettings = {
  frequencyPreset: 'balanced',
  deadlineHours: 3,
  quietHoursStart: 22,
  quietHoursEnd: 8,
  autoSendEnabled: true,
  replyTo: null,
  voiceInstructions: null,
  fromLocalPart: 'hello',
  draftGenerationStrategy: 'cohort_with_opener',
  hasAvatar: false,
  avatarUpdatedAt: null,
  brandLogoUrl: null,
  brandTagline: null,
  brandSocials: null,
  mailingAddress: null,
  language: null,
};

function renderSection(overrides: Partial<ProjectSettings> = {}) {
  const settings = { ...baseSettings, ...overrides };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<EmailFooterSection projectId="p1" settings={settings} />, { wrapper: Wrapper });
}

describe('EmailFooterSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders eyebrow + title + every form field', () => {
    renderSection();
    expect(screen.getByText('Email footer')).toBeTruthy();
    expect(screen.getByText('Brand footer + compliance')).toBeTruthy();
    expect(screen.getByLabelText('Brand logo URL')).toBeTruthy();
    expect(screen.getByLabelText('Tagline')).toBeTruthy();
    expect(screen.getByLabelText('Facebook')).toBeTruthy();
    expect(screen.getByLabelText('Instagram')).toBeTruthy();
    expect(screen.getByLabelText('X')).toBeTruthy();
    expect(screen.getByLabelText('LinkedIn')).toBeTruthy();
    expect(screen.getByLabelText('YouTube')).toBeTruthy();
    expect(screen.getByLabelText('TikTok')).toBeTruthy();
    expect(screen.getByLabelText('Mailing address (required)')).toBeTruthy();
  });

  it('shows the mailing-address-required banner when mailingAddress is empty', () => {
    renderSection({ mailingAddress: null });
    expect(screen.getByTestId('mailing-address-banner')).toBeTruthy();
    expect(screen.getByTestId('mailing-address-banner').textContent).toMatch(
      /Mailing address required/,
    );
  });

  it('hides the mailing-address banner when address is set', () => {
    renderSection({ mailingAddress: '115 Main, Buford, GA 30518' });
    expect(screen.queryByTestId('mailing-address-banner')).toBeNull();
  });

  it('pre-fills inputs from the loaded settings', () => {
    renderSection({
      brandLogoUrl: 'https://cdn.acme.com/logo.png',
      brandTagline: 'Lifecycle email on autopilot.',
      brandSocials: { facebook: 'https://facebook.com/acme' },
      mailingAddress: '115 Main',
    });
    expect((screen.getByLabelText('Brand logo URL') as HTMLInputElement).value).toBe(
      'https://cdn.acme.com/logo.png',
    );
    expect((screen.getByLabelText('Tagline') as HTMLInputElement).value).toBe(
      'Lifecycle email on autopilot.',
    );
    expect((screen.getByLabelText('Facebook') as HTMLInputElement).value).toBe(
      'https://facebook.com/acme',
    );
    expect((screen.getByLabelText('Mailing address (required)') as HTMLTextAreaElement).value).toBe(
      '115 Main',
    );
  });

  it('live preview reflects typed tagline + address', () => {
    renderSection({ mailingAddress: '115 Main' });
    const tagline = screen.getByLabelText('Tagline') as HTMLInputElement;
    fireEvent.change(tagline, { target: { value: 'Hello world' } });
    const preview = screen.getByTestId('email-footer-preview');
    expect(preview.textContent).toMatch(/Hello world/);
    expect(preview.textContent).toMatch(/115 Main/);
  });

  it('Save button calls updateSettings with empty-string→null normalization', async () => {
    vi.mocked(updateSettings).mockResolvedValue(baseSettings);
    renderSection({ mailingAddress: '115 Main' });
    const tagline = screen.getByLabelText('Tagline') as HTMLInputElement;
    fireEvent.change(tagline, { target: { value: 'Saved tagline' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledTimes(1);
    });
    const callArgs = vi.mocked(updateSettings).mock.calls[0];
    expect(callArgs[0]).toBe('p1');
    expect(callArgs[1].brandTagline).toBe('Saved tagline');
    // brandLogoUrl was empty in form → submitted as null
    expect(callArgs[1].brandLogoUrl).toBeNull();
    // brandSocials all-empty → submitted as null
    expect(callArgs[1].brandSocials).toBeNull();
  });

  it('Suggest button pre-fills empty fields only — never overwrites founder input', async () => {
    vi.mocked(getFooterSuggestions).mockResolvedValue({
      brandLogoUrl: 'https://cdn.acme.com/logo.png',
      brandTagline: 'Scraped tagline',
      brandSocials: { facebook: 'https://facebook.com/acme' },
      mailingAddress: '999 Scraped, Town, ST 99999',
    });
    // Pre-existing tagline must NOT be overwritten.
    renderSection({ brandTagline: 'Existing — keep me', mailingAddress: null });

    fireEvent.click(screen.getByRole('button', { name: /Suggest from website/ }));
    await waitFor(() => {
      expect(getFooterSuggestions).toHaveBeenCalledWith('p1');
    });
    // Tagline preserved (founder-set), logo filled (was empty).
    await waitFor(() => {
      expect((screen.getByLabelText('Brand logo URL') as HTMLInputElement).value).toBe(
        'https://cdn.acme.com/logo.png',
      );
    });
    expect((screen.getByLabelText('Tagline') as HTMLInputElement).value).toBe('Existing — keep me');
    expect((screen.getByLabelText('Mailing address (required)') as HTMLTextAreaElement).value).toBe(
      '999 Scraped, Town, ST 99999',
    );
  });

  it('Suggest button shows "no new suggestions" message when scrape returns nothing', async () => {
    vi.mocked(getFooterSuggestions).mockResolvedValue({
      brandLogoUrl: null,
      brandTagline: null,
      brandSocials: {},
      mailingAddress: null,
    });
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /Suggest from website/ }));
    await waitFor(() => {
      expect(screen.getByText(/No new suggestions/)).toBeTruthy();
    });
  });

  it('surfaces save errors to the founder', async () => {
    vi.mocked(updateSettings).mockRejectedValue(new Error('Server kaboom'));
    renderSection({ mailingAddress: '115 Main' });
    fireEvent.change(screen.getByLabelText('Tagline'), { target: { value: 'Trigger save' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => {
      expect(screen.getByText(/Server kaboom/)).toBeTruthy();
    });
  });

  it('PATCHes only footer keys — no frequency/timing/autopilot keys in the DTO', async () => {
    vi.mocked(updateSettings).mockResolvedValue(baseSettings);
    renderSection({ mailingAddress: '115 Main' });
    fireEvent.change(screen.getByLabelText('Tagline'), { target: { value: 'Saved tagline' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledTimes(1);
    });
    const dto = vi.mocked(updateSettings).mock.calls[0]?.[1] ?? {};
    const keys = Object.keys(dto).sort();
    expect(keys).toEqual(['brandLogoUrl', 'brandSocials', 'brandTagline', 'mailingAddress'].sort());
    // Confirm no settings-level keys bleed in
    expect(dto).not.toHaveProperty('autoSendEnabled');
    expect(dto).not.toHaveProperty('frequencyPreset');
    expect(dto).not.toHaveProperty('deadlineHours');
  });

  it('renders exactly one section-level heading (h2) — no duplicate header', () => {
    const { container } = renderSection();
    const h2s = container.querySelectorAll('h2');
    expect(h2s).toHaveLength(1);
    expect(h2s[0].textContent).toMatch(/Brand footer \+ compliance/);
  });
});
