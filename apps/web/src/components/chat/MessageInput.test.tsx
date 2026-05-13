/**
 * MessageInput tests for the gpt-4o-transcribe path.
 *
 * The previous Web Speech API path was replaced by a MediaRecorder +
 * fetch-SSE pipeline. jsdom doesn't ship either, so we install minimal
 * mocks for MediaRecorder, navigator.mediaDevices.getUserMedia, and
 * window.fetch (returning a hand-built ReadableStream of SSE events).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MessageInput } from './MessageInput';

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// ── Mock MediaRecorder ───────────────────────────────────────────────────────
let lastRecorder: MockMediaRecorder | null = null;

class MockMediaRecorder {
  mimeType: string;
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    lastRecorder = this;
  }
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    this.state = 'inactive';
    // Hand over a tiny synthetic audio chunk so the resulting Blob is
    // non-empty (the component skips upload on size === 0).
    this.ondataavailable?.({
      data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }),
    });
    this.onstop?.();
  }
  static isTypeSupported(_: string): boolean {
    return true;
  }
}

// ── Mock getUserMedia ────────────────────────────────────────────────────────
function installMediaMocks() {
  Object.defineProperty(window, 'MediaRecorder', {
    value: MockMediaRecorder,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      }),
    },
    configurable: true,
  });
}
function uninstallMediaMocks() {
  // Best-effort tear-down — jsdom tolerates leaving these defined.
  try {
    delete (window as unknown as { MediaRecorder?: unknown }).MediaRecorder;
  } catch {
    // ignore
  }
  lastRecorder = null;
}

// ── Mock fetch returning an SSE stream ───────────────────────────────────────
function makeSseStream(events: Array<{ event: string; data: Record<string, unknown> }>) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) {
        controller.enqueue(
          encoder.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`),
        );
      }
      controller.close();
    },
  });
}

function installFetchMock(events: Array<{ event: string; data: Record<string, unknown> }>) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    body: makeSseStream(events),
  } as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('MessageInput — server-side dictation', () => {
  beforeEach(() => {
    installMediaMocks();
  });

  afterEach(() => {
    uninstallMediaMocks();
    vi.unstubAllGlobals();
  });

  it('renders the mic button when MediaRecorder is available', () => {
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.getByRole('button', { name: /start dictation/i })).toBeInTheDocument();
  });

  it('hides the mic button when MediaRecorder is not available', () => {
    // Remove MediaRecorder so the support check fails on mount.
    delete (window as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.queryByRole('button', { name: /start dictation/i })).not.toBeInTheDocument();
  });

  it('clicking the mic starts recording and flips aria-pressed', async () => {
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    const mic = screen.getByRole('button', { name: /start dictation/i });
    expect(mic).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(mic);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /stop dictation/i })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
    expect(lastRecorder?.state).toBe('recording');
  });

  it('stopping recording uploads to /chat/transcribe and appends the final text', async () => {
    const fetchMock = installFetchMock([
      { event: 'delta', data: { delta: 'hello ' } },
      { event: 'delta', data: { delta: 'world' } },
      { event: 'done', data: { text: 'hello world' } },
    ]);

    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;

    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /stop dictation/i })).toBeInTheDocument(),
    );
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /stop dictation/i }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:4730/api/chat/transcribe',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    await waitFor(() => {
      expect(textarea.value).toBe('hello world');
    });
  });

  it('renders streaming interim text while transcribing', async () => {
    installFetchMock([
      { event: 'delta', data: { delta: 'partial transcript' } },
      // Deliberately no `done` — interim should still be visible.
    ]);

    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /stop dictation/i })).toBeInTheDocument(),
    );
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /stop dictation/i }));
    });

    await waitFor(() => {
      // The stream-only fallback path appends aggregate to the textarea
      // when `done` is missing; verify the textarea contains the aggregate.
      const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;
      expect(textarea.value).toBe('partial transcript');
    });
  });

  it('surfaces an error from an SSE error event', async () => {
    installFetchMock([
      { event: 'error', data: { message: 'Transcription provider auth failed.' } },
    ]);

    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /stop dictation/i })).toBeInTheDocument(),
    );
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /stop dictation/i }));
    });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Transcription provider auth failed');
    });
  });

  it('hand-typed text submits via Send and does NOT trigger a transcribe call', () => {
    const fetchMock = installFetchMock([]);
    const onSubmit = vi.fn();
    render(<MessageInput onSubmit={onSubmit} disabled={false} />);
    const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'list users' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    expect(onSubmit).toHaveBeenCalledWith('list users');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
