/**
 * VoiceFineTuneSection — single-header + render smoke.
 *
 * Verifies the section renders exactly one h2 (from SettingsSection) and no
 * duplicate bespoke inner header after the Task 4 migration.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/voice-fine-tune-client', () => ({
  getVoiceFineTune: vi.fn().mockResolvedValue({
    profile: null,
    sampleCount: null,
    analyzedAt: null,
  }),
  uploadVoiceCorpus: vi.fn(),
  clearVoiceFineTune: vi.fn(),
  parseCsv: vi.fn().mockReturnValue([]),
}));

const { VoiceFineTuneSection } = await import('./voice-fine-tune-section');

describe('VoiceFineTuneSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders exactly one section-level heading (h2) — no duplicate header', async () => {
    const { container } = render(<VoiceFineTuneSection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText(/No voice profile trained yet/)).toBeTruthy();
    });
    const h2s = container.querySelectorAll('h2');
    expect(h2s).toHaveLength(1);
    expect(h2s[0].textContent).toMatch(/Train the AI on your past emails/);
  });

  it('renders the eyebrow and description from SettingsSection', () => {
    render(<VoiceFineTuneSection projectId="p1" />);
    expect(screen.getByText('Voice fine-tune')).toBeTruthy();
    expect(screen.getByText(/Scale plan feature/)).toBeTruthy();
  });

  it('renders the CSV upload file input', async () => {
    render(<VoiceFineTuneSection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByLabelText('Upload CSV of past emails')).toBeTruthy();
    });
  });
});
