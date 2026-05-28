/**
 * AssistantNameSection — render + interaction smoke.
 *
 * Mounts the component against a mocked auth-client and confirms the
 * eyebrow, input, validation, and save flow wire through. The backend
 * round-trip is covered by services/api specs; this test only asserts
 * the React surface.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Project } from '@/lib/auth-client';

vi.mock('@/lib/auth-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/auth-client')>();
  return {
    ...actual,
    getProjects: vi.fn(),
    updateProjectDetails: vi.fn(),
  };
});

const { getProjects, updateProjectDetails } = await import('@/lib/auth-client');
const { AssistantNameSection } = await import('./assistant-name-section');

const sampleProject: Project = {
  id: 'p1',
  name: 'Acme',
  timezone: 'UTC',
  status: 'active',
  founderId: 'f1',
  createdAt: '2026-05-01T00:00:00Z',
  updatedAt: '2026-05-01T00:00:00Z',
  homepageUrl: null,
  assistantName: 'Reese',
};

function renderSection() {
  return render(
    <MemoryRouter>
      <AssistantNameSection projectId="p1" />
    </MemoryRouter>,
  );
}

describe('AssistantNameSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders eyebrow + title + input pre-filled from getProjects', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    renderSection();
    expect(screen.getByText('Your AI')).toBeTruthy();
    expect(screen.getByText('Name your revenue manager')).toBeTruthy();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
  });

  it('shows the live preview line in the dock placeholder format', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    renderSection();
    await waitFor(() => {
      expect(screen.getByText(/Tell Reese what to do/)).toBeTruthy();
    });
  });

  it('Save button is disabled until the input is dirty and valid', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    renderSection();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
    const save = screen.getByRole('button', { name: /Save name/ }) as HTMLButtonElement;
    // Same as current value → disabled
    expect(save.disabled).toBe(true);
    // Type a new valid name → enabled
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Morgan' } });
    expect(save.disabled).toBe(false);
  });

  it('Save calls updateProjectDetails with trimmed name + shows confirmation', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    vi.mocked(updateProjectDetails).mockResolvedValue({
      ...sampleProject,
      assistantName: 'Morgan',
    });
    renderSection();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: '  Morgan  ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save name/ }));
    await waitFor(() => {
      expect(updateProjectDetails).toHaveBeenCalledWith('p1', { assistantName: 'Morgan' });
    });
    expect(screen.getByText(/your AI is now Morgan/)).toBeTruthy();
  });

  it('disables Save when the name fails the character regex', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    renderSection();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
    // `!` is outside the [A-Za-z0-9 -] character class → invalid.
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Bad!' } });
    const save = screen.getByRole('button', { name: /Save name/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it('falls back to "Reese" when getProjects returns no match for projectId', async () => {
    vi.mocked(getProjects).mockResolvedValue([]);
    renderSection();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
  });

  it('surfaces save errors', async () => {
    vi.mocked(getProjects).mockResolvedValue([sampleProject]);
    vi.mocked(updateProjectDetails).mockRejectedValue(new Error('boom'));
    renderSection();
    await waitFor(() => {
      expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Reese');
    });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Morgan' } });
    fireEvent.click(screen.getByRole('button', { name: /Save name/ }));
    await waitFor(() => {
      expect(screen.getByText(/boom/)).toBeTruthy();
    });
  });
});
