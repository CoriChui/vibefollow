import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ProjectSettings } from '@/lib/settings-client';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

// Mock settings-client
vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  sendTestEmail: vi.fn(),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const settingsClientMock = await import('@/lib/settings-client');
const { Settings } = await import('./settings');

function makeSettings(overrides: Partial<ProjectSettings> = {}): ProjectSettings {
  return {
    frequencyPreset: 'balanced',
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
    fromAddress: 'hello@example.com',
    replyTo: null,
    smtpConfigured: false,
    ...overrides,
  };
}

describe('Settings route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('form pre-filled from GET', () => {
    it('pre-fills from address from loaded settings', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ fromAddress: 'from@myapp.com' }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const fromInput = screen.getByLabelText('From address') as HTMLInputElement;
        expect(fromInput.value).toBe('from@myapp.com');
      });
    });

    it('pre-fills deadline hours from loaded settings', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ deadlineHours: 6 }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const deadlineInput = screen.getByLabelText('Deadline hours') as HTMLInputElement;
        expect(deadlineInput.value).toBe('6');
      });
    });

    it('checks auto-send checkbox when autoSendEnabled is true', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ autoSendEnabled: true }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const checkbox = screen.getByLabelText('Auto-send enabled') as HTMLInputElement;
        expect(checkbox.checked).toBe(true);
      });
    });

    it('selects the correct frequency preset radio', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ frequencyPreset: 'conservative' }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const conservativeRadio = screen.getByDisplayValue('conservative') as HTMLInputElement;
        expect(conservativeRadio.checked).toBe(true);
      });
    });
  });

  describe('PATCH submission', () => {
    it('calls updateSettings when Save is clicked', async () => {
      const user = userEvent.setup();
      const settings = makeSettings();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(settings);
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(settings);

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Save settings')).toBeInTheDocument();
      });

      const saveBtn = screen.getByLabelText('Save settings');
      await user.click(saveBtn);

      await waitFor(() => {
        expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ frequencyPreset: 'balanced' }),
        );
      });
    });
  });

  describe('SMTP password field', () => {
    it('renders SMTP password as type="password"', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({
          smtpConfigured: true,
          smtpHostMasked: 'smtp.e****',
          smtpUserMasked: 'no****',
        }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const passInput = screen.getByLabelText('SMTP password') as HTMLInputElement;
        expect(passInput.type).toBe('password');
      });
    });

    it('SMTP password field has an empty value — never pre-filled from server', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({
          smtpConfigured: true,
          smtpHostMasked: 'smtp.e****',
          smtpUserMasked: 'no****',
        }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const passInput = screen.getByLabelText('SMTP password') as HTMLInputElement;
        // write-only: always empty on load, never shows existing password
        expect(passInput.value).toBe('');
      });
    });
  });

  describe('validation errors', () => {
    it('surfaces error message from failed updateSettings call', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(
        new Error('Deadline hours must be between 1 and 72'),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Save settings')).toBeInTheDocument();
      });

      const saveBtn = screen.getByLabelText('Save settings');
      await user.click(saveBtn);

      await waitFor(() => {
        expect(screen.getByText('Deadline hours must be between 1 and 72')).toBeInTheDocument();
      });
    });
  });
});
