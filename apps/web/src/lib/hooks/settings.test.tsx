/**
 * settings hooks — thin TanStack-Query wrappers around the settings
 * client. The hooks are mostly cache-key wiring; the test confirms each
 * one calls through to the client and invalidates the right query keys
 * on success.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ProjectSettings } from '@/lib/settings-client';

vi.mock('@/lib/settings-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/settings-client')>();
  return {
    ...actual,
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    uploadAvatar: vi.fn(),
    removeAvatar: vi.fn(),
    sendTestEmail: vi.fn(),
  };
});

const settingsClient = await import('@/lib/settings-client');
const { useSettings, useUpdateSettings, useUploadAvatar, useRemoveAvatar, useSendTestEmail } =
  await import('./settings');

function makeWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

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

describe('settings hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('useSettings', () => {
    it('skips fetch when projectId is null', () => {
      const client = makeClient();
      renderHook(() => useSettings(null), { wrapper: makeWrapper(client) });
      expect(settingsClient.getSettings).not.toHaveBeenCalled();
    });

    it('calls getSettings with the projectId when set', async () => {
      vi.mocked(settingsClient.getSettings).mockResolvedValue(baseSettings);
      const client = makeClient();
      const { result } = renderHook(() => useSettings('p1'), { wrapper: makeWrapper(client) });
      await waitFor(() => {
        expect(result.current.data).toBeDefined();
      });
      expect(settingsClient.getSettings).toHaveBeenCalledWith('p1');
    });
  });

  describe('useUpdateSettings', () => {
    it('calls updateSettings + invalidates settings + drafts on success', async () => {
      vi.mocked(settingsClient.updateSettings).mockResolvedValue(baseSettings);
      const client = makeClient();
      const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useUpdateSettings('p1'), {
        wrapper: makeWrapper(client),
      });
      await result.current.mutateAsync({ brandTagline: 'New tagline' });
      expect(settingsClient.updateSettings).toHaveBeenCalledWith('p1', {
        brandTagline: 'New tagline',
      });
      // Both settings + drafts query keys invalidated.
      const calls = invalidateSpy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
      expect(calls.some((k) => k?.includes('settings'))).toBe(true);
      expect(calls.some((k) => k?.includes('drafts'))).toBe(true);
    });
  });

  describe('useUploadAvatar', () => {
    it('calls uploadAvatar + invalidates settings on success', async () => {
      vi.mocked(settingsClient.uploadAvatar).mockResolvedValue({
        updatedAt: '2026-05-28T00:00:00Z',
      });
      const client = makeClient();
      const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useUploadAvatar('p1'), { wrapper: makeWrapper(client) });
      const file = new File(['x'], 'avatar.png', { type: 'image/png' });
      await result.current.mutateAsync(file);
      expect(settingsClient.uploadAvatar).toHaveBeenCalledWith('p1', file);
      const calls = invalidateSpy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
      expect(calls.some((k) => k?.includes('settings'))).toBe(true);
    });
  });

  describe('useRemoveAvatar', () => {
    it('calls removeAvatar + invalidates settings on success', async () => {
      vi.mocked(settingsClient.removeAvatar).mockResolvedValue();
      const client = makeClient();
      const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useRemoveAvatar('p1'), { wrapper: makeWrapper(client) });
      await result.current.mutateAsync();
      expect(settingsClient.removeAvatar).toHaveBeenCalledWith('p1');
      const calls = invalidateSpy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
      expect(calls.some((k) => k?.includes('settings'))).toBe(true);
    });
  });

  describe('useSendTestEmail', () => {
    it('calls sendTestEmail and does NOT invalidate anything', async () => {
      vi.mocked(settingsClient.sendTestEmail).mockResolvedValue();
      const client = makeClient();
      const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useSendTestEmail('p1'), { wrapper: makeWrapper(client) });
      await result.current.mutateAsync();
      expect(settingsClient.sendTestEmail).toHaveBeenCalledWith('p1');
      // Test emails don't mutate persistent state — no invalidation expected.
      expect(invalidateSpy).not.toHaveBeenCalled();
    });
  });
});
