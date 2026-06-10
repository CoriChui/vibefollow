/**
 * useVoiceRecording — unit tests for the click-to-toggle interface.
 *
 * jsdom lacks both `getUserMedia` and `MediaRecorder`, so we stub them
 * at the top of each test run. The strategy keeps tests deterministic:
 *
 *   - `navigator.mediaDevices.getUserMedia` resolves immediately with a
 *     fake stream whose single track has a no-op `stop()`.
 *   - A fake `MediaRecorder` class replaces `globalThis.MediaRecorder`.
 *     Its `stop()` synchronously fires `this.onstop?.()` with no chunks,
 *     so `blob.size === 0` and the hook returns to 'idle' without any
 *     network fetch.
 *   - `globalThis.fetch` is stubbed to a rejected promise in `beforeEach`
 *     so it can never accidentally hang if a chunk sneaks through.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useVoiceRecording } from './useVoiceRecording';

// ── Fake MediaStream ────────────────────────────────────────────────────────
function makeFakeStream(): MediaStream {
  return {
    getTracks: () => [{ stop: vi.fn() }],
    getAudioTracks: () => [],
    getVideoTracks: () => [],
  } as unknown as MediaStream;
}

// ── Fake MediaRecorder ──────────────────────────────────────────────────────
class FakeMediaRecorder {
  static isTypeSupported = (_: string): boolean => false;

  state: string = 'inactive';
  mimeType: string = '';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? '';
  }

  start(): void {
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    // Fire onstop synchronously with zero chunks so blob.size === 0 and
    // the hook transitions idle → idle without hitting fetch.
    this.onstop?.();
  }
}

// ── Module-level saved originals ────────────────────────────────────────────
let originalMediaDevices: MediaDevices | undefined;
let originalMediaRecorder: typeof MediaRecorder | undefined;
let originalFetch: typeof fetch;

beforeEach(() => {
  // --- getUserMedia ---
  originalMediaDevices = globalThis.navigator.mediaDevices;
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    value: {
      getUserMedia: vi.fn().mockResolvedValue(makeFakeStream()),
    },
    writable: true,
    configurable: true,
  });

  // --- MediaRecorder ---
  originalMediaRecorder = globalThis.MediaRecorder as typeof MediaRecorder | undefined;
  globalThis.MediaRecorder = FakeMediaRecorder as unknown as typeof MediaRecorder;

  // --- fetch (guard against accidental transcription network call) ---
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn().mockRejectedValue(new Error('fetch must not be called in unit tests'));
});

afterEach(() => {
  if (originalMediaDevices !== undefined) {
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      value: originalMediaDevices,
      writable: true,
      configurable: true,
    });
  }
  if (originalMediaRecorder !== undefined) {
    globalThis.MediaRecorder = originalMediaRecorder;
  }
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('useVoiceRecording — toggle()', () => {
  it('starts recording on first toggle (idle → recording)', async () => {
    const onTranscript = vi.fn();
    const { result } = renderHook(() => useVoiceRecording({ onTranscript }));

    expect(result.current.phase).toBe('idle');

    await act(async () => {
      result.current.toggle();
    });

    await waitFor(() => {
      expect(result.current.phase).toBe('recording');
    });
  });

  it('stops recording on second toggle and returns to idle (empty chunks → idle)', async () => {
    const onTranscript = vi.fn();
    const { result } = renderHook(() => useVoiceRecording({ onTranscript }));

    // First toggle: idle → recording.
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.phase).toBe('recording'));

    // Second toggle: recording → stop (our fake recorder fires onstop
    // with no chunks, so blob.size === 0 → phase returns to idle).
    await act(async () => {
      result.current.toggle();
    });

    await waitFor(() => {
      expect(result.current.phase).not.toBe('recording');
    });

    // Should land at idle because blob.size === 0.
    expect(result.current.phase).toBe('idle');

    // Fetch must not have been called (zero-size blob short-circuits
    // the transcribe path).
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rapid double-toggle (toggle again before getUserMedia resolves) cancels cleanly and stays idle', async () => {
    // Make getUserMedia take a tick so we can toggle a second time
    // while `isArmedRef` is true (still arming).
    let resolveStream!: (s: MediaStream) => void;
    const streamPromise = new Promise<MediaStream>((res) => {
      resolveStream = res;
    });
    (
      globalThis.navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(streamPromise);

    const onTranscript = vi.fn();
    const { result } = renderHook(() => useVoiceRecording({ onTranscript }));

    // First toggle: arms the async start (getUserMedia is pending).
    act(() => {
      result.current.toggle();
    });

    // While still arming, toggle again — should cancel via cancelledRef.
    act(() => {
      result.current.toggle();
    });

    // Now let getUserMedia resolve — the async path should detect
    // cancelledRef and bail without touching phase.
    await act(async () => {
      resolveStream(makeFakeStream());
      // Flush microtask queue so the async `start()` continuation runs.
      await Promise.resolve();
    });

    // Phase must remain idle — cancelled before recording began.
    expect(result.current.phase).toBe('idle');

    // getUserMedia was called (the arm happened) but fetch was not.
    expect(globalThis.navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
