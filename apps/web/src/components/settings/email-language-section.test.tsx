/**
 * EmailLanguageSection — render + interaction smoke.
 *
 * Mounts the component against mocked settings hooks and confirms it (a)
 * reflects the current `settings.language` (defaulting to `en` when null)
 * and (b) calls `updateSettings` with the chosen BCP-47 code when the
 * founder picks a different language. The end-to-end PATCH path is covered
 * by services/api specs; this test only asserts the React surface.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectSettings } from '@/lib/settings-client';

const mutate = vi.fn();
let mockLanguage: string | null = null;

vi.mock('@/lib/hooks/settings', () => ({
  useSettings: () => ({ data: { language: mockLanguage } as Partial<ProjectSettings> }),
  useUpdateSettings: () => ({ mutate, isPending: false }),
}));

const { EmailLanguageSection } = await import('./email-language-section');

describe('EmailLanguageSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLanguage = null;
  });

  it('renders the section header + helper note', () => {
    render(<EmailLanguageSection projectId="p1" />);
    expect(screen.getByText('Email language')).toBeTruthy();
    expect(screen.getByText('Language your emails are written in')).toBeTruthy();
    expect(
      screen.getByText(/Emails \(subject, greeting, body\) are written in this language/),
    ).toBeTruthy();
  });

  it('defaults the displayed value to English when language is null', () => {
    mockLanguage = null;
    render(<EmailLanguageSection projectId="p1" />);
    expect(screen.getByLabelText('Email language').textContent).toMatch(/English/);
  });

  it('reflects the current language from useSettings', () => {
    mockLanguage = 'ru';
    render(<EmailLanguageSection projectId="p1" />);
    expect(screen.getByLabelText('Email language').textContent).toMatch(/Русский/);
  });

  it('calls updateSettings with the chosen BCP-47 code on change', async () => {
    mockLanguage = 'en';
    const user = userEvent.setup();
    render(<EmailLanguageSection projectId="p1" />);

    // Radix Select is a custom listbox, not a native <select>.
    const select = screen.getByRole('combobox', { name: /email language/i });
    await user.click(select);
    const option = await screen.findByRole('option', { name: /^Español$/ });
    await user.click(option);

    await waitFor(() => {
      expect(mutate).toHaveBeenCalledTimes(1);
    });
    expect(mutate.mock.calls[0][0]).toEqual({ language: 'es' });
  });
});
