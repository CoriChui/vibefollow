/**
 * useWizardState — server-backed onboarding state (refactored 2026-05-26
 * from per-device localStorage scratch). These tests cover the new
 * contract: hydration from `getOnboardingState`, step bumps via
 * `advanceOnboarding`, in-memory session fields that survive refetch,
 * and the `projectMissing` short-circuit when the backend returns a
 * 404 on a stale `arm.activeProjectId`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const getOnboardingState = vi.fn();
const advanceOnboarding = vi.fn();
const isProjectNotFoundError = vi.fn((err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; status?: number };
  return e.code === 'project_not_found' || e.status === 404;
});

vi.mock('./onboarding-state-client', () => ({
  getOnboardingState: (...args: unknown[]) => getOnboardingState(...args),
  advanceOnboarding: (...args: unknown[]) => advanceOnboarding(...args),
  isProjectNotFoundError: (err: unknown) => isProjectNotFoundError(err),
}));

const { useWizardState } = await import('./use-wizard-state');

const SAMPLE_STATE = {
  project: {
    id: 'proj-1',
    name: 'Acme',
    timezone: 'Asia/Tashkent',
    status: 'active',
    homepageUrl: 'https://acme.io',
    onboardingCompletedStep: 2,
  },
  onboardingCompletedStep: 2,
  productFacts: { facts: { product_name: 'Acme' } },
  domain: null,
};

describe('useWizardState (server-backed)', () => {
  beforeEach(() => {
    getOnboardingState.mockReset();
    advanceOnboarding.mockReset();
  });

  it('hydrates scratch from getOnboardingState on mount', async () => {
    getOnboardingState.mockResolvedValue(SAMPLE_STATE);
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.state.highestStep).toBe(2);
    });
    expect(result.current.state.scratch.projectName).toBe('Acme');
    expect(result.current.state.scratch.projectTimezone).toBe('Asia/Tashkent');
    expect(result.current.state.scratch.homepageUrl).toBe('https://acme.io');
    expect(result.current.state.scratch.productFacts).toEqual({ product_name: 'Acme' });
  });

  it('does NOT touch localStorage for scratch persistence', async () => {
    getOnboardingState.mockResolvedValue(SAMPLE_STATE);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(getOnboardingState).toHaveBeenCalledWith('proj-1');
    });
    const scratchWrites = setItem.mock.calls.filter(([k]) =>
      String(k).startsWith('arm.onboarding.'),
    );
    expect(scratchWrites).toEqual([]);
    setItem.mockRestore();
  });

  it('setStep fires advanceOnboarding and updates local state optimistically', async () => {
    getOnboardingState.mockResolvedValue({ ...SAMPLE_STATE, onboardingCompletedStep: 1 });
    advanceOnboarding.mockResolvedValue({ ...SAMPLE_STATE.project, onboardingCompletedStep: 3 });
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.state.highestStep).toBe(1);
    });
    act(() => {
      result.current.setStep(3);
    });
    expect(result.current.state.highestStep).toBe(3);
    await waitFor(() => {
      expect(advanceOnboarding).toHaveBeenCalledWith('proj-1', 3);
    });
  });

  it('setStep never regresses highestStep below current value', async () => {
    getOnboardingState.mockResolvedValue({ ...SAMPLE_STATE, onboardingCompletedStep: 4 });
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.state.highestStep).toBe(4);
    });
    act(() => {
      result.current.setStep(2);
    });
    expect(result.current.state.highestStep).toBe(4);
  });

  it('patchScratch keeps session-only fields (apiKeyToken) across refetch', async () => {
    getOnboardingState.mockResolvedValue(SAMPLE_STATE);
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.state.scratch.projectName).toBe('Acme');
    });
    act(() => {
      result.current.patchScratch({ apiKeyToken: 'tok_one_time_42' });
    });
    expect(result.current.state.scratch.apiKeyToken).toBe('tok_one_time_42');
    // Re-fetch (e.g. step navigation): server doesn't return apiKeyToken
    // (it's one-time / never persisted), but the hook keeps it.
    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.state.scratch.apiKeyToken).toBe('tok_one_time_42');
  });

  it('surfaces projectMissing when the backend returns project_not_found', async () => {
    const notFoundErr = Object.assign(new Error('Project not found'), {
      code: 'project_not_found',
      status: 404,
    });
    getOnboardingState.mockRejectedValue(notFoundErr);
    const { result } = renderHook(() => useWizardState('stale-id'));
    await waitFor(() => {
      expect(result.current.state.projectMissing).toBe(true);
    });
    expect(result.current.state.highestStep).toBe(0);
  });

  it('falls back to default empty state on a non-404 fetch error', async () => {
    getOnboardingState.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.state.projectMissing).toBeUndefined();
    expect(result.current.state.highestStep).toBe(0);
  });

  it('reset() is a no-op (server state cannot be wiped from the client)', async () => {
    getOnboardingState.mockResolvedValue(SAMPLE_STATE);
    const { result } = renderHook(() => useWizardState('proj-1'));
    await waitFor(() => {
      expect(result.current.state.highestStep).toBe(2);
    });
    act(() => {
      result.current.reset();
    });
    expect(result.current.state.highestStep).toBe(2);
    expect(result.current.state.scratch.projectName).toBe('Acme');
  });
});
