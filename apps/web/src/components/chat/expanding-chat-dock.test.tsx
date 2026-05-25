/**
 * ExpandingChatDock — basic surface tests. The chat-stream / session
 * plumbing it shares with ChatSlideOver is exercised in
 * ChatSlideOver's own suite + the network-mocked e2e for chat; this
 * file focuses on the dock-specific UX: three states, expand on
 * launcher.open, Esc to collapse.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';

// ── localStorage shim — jsdom doesn't bring its own and the dock
//    reads from it during the hydrate effect. ──────────────────────────────
const _store: Record<string, string> = {};
const _shim = {
  getItem: (k: string): string | null => _store[k] ?? null,
  setItem: (k: string, v: string): void => {
    _store[k] = v;
  },
  removeItem: (k: string): void => {
    delete _store[k];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) delete _store[k];
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _shim,
  writable: true,
  configurable: true,
});

// Mock chat-stream — return an inert object so the dock renders.
vi.mock('@/hooks/useChatStream', () => ({
  useChatStream: () => ({
    messages: [],
    isStreaming: false,
    error: null,
    pendingConfirmation: null,
    send: vi.fn(),
    hydrate: vi.fn(),
    clearMessages: vi.fn(),
    clearConfirmation: vi.fn(),
  }),
}));

vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

// Mock chat-client so the hydrate-on-expand effect is a no-op.
vi.mock('@/lib/chat-client', () => ({
  createSession: vi.fn(),
  getActiveSession: vi.fn().mockResolvedValue(null),
  getSession: vi.fn(),
  postConfirmation: vi.fn(),
}));

// Mock chat-launcher with a controllable open state.
const launcherState = { open: false };
const setOpen = vi.fn((next: boolean) => {
  launcherState.open = next;
});
const registerSubmit = vi.fn();
// Mock the voice-recording hook — MediaRecorder + SSE aren't in jsdom.
vi.mock('@/hooks/useVoiceRecording', () => ({
  useVoiceRecording: () => ({
    phase: 'idle',
    interim: '',
    elapsedMs: 0,
    error: null,
    bind: {
      onMouseDown: vi.fn(),
      onMouseUp: vi.fn(),
      onMouseLeave: vi.fn(),
      onTouchStart: vi.fn(),
      onTouchEnd: vi.fn(),
      onTouchCancel: vi.fn(),
    },
    resetError: vi.fn(),
  }),
}));

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({
    open: launcherState.open,
    setOpen,
    toggle: vi.fn(),
    openChat: () => setOpen(true),
    registerSubmit,
    submit: vi.fn(),
  }),
}));

const { ExpandingChatDock } = await import('./expanding-chat-dock');

describe('ExpandingChatDock', () => {
  beforeEach(() => {
    launcherState.open = false;
    setOpen.mockClear();
    registerSubmit.mockClear();
  });

  it('renders in the collapsed state by default', () => {
    render(<ExpandingChatDock />);
    const dock = screen.getByTestId('expanding-chat-dock');
    expect(dock.getAttribute('data-state')).toBe('collapsed');
  });

  it('expands when launcher.open becomes true', async () => {
    const { rerender } = render(<ExpandingChatDock />);
    expect(screen.getByTestId('expanding-chat-dock').getAttribute('data-state')).toBe('collapsed');

    act(() => {
      launcherState.open = true;
    });
    rerender(<ExpandingChatDock />);

    await waitFor(() => {
      expect(screen.getByTestId('expanding-chat-dock').getAttribute('data-state')).toBe('expanded');
    });
  });

  it('Esc collapses from expanded state', async () => {
    launcherState.open = true;
    render(<ExpandingChatDock />);

    await waitFor(() => {
      expect(screen.getByTestId('expanding-chat-dock').getAttribute('data-state')).toBe('expanded');
    });

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(setOpen).toHaveBeenCalledWith(false);
  });

  it('registers a submit handler with the launcher on mount', () => {
    render(<ExpandingChatDock />);
    expect(registerSubmit).toHaveBeenCalled();
    // First registered with a function, then null on unmount.
    expect(typeof registerSubmit.mock.calls[0]?.[0]).toBe('function');
  });

  it('mic is press-and-hold (no plain click handler in post-2026-05-21 flow)', () => {
    render(<ExpandingChatDock />);
    // Hold-to-talk: clicking the mic shouldn't fire setOpen — the hook's
    // onPhaseChange does that when recording actually starts. The
    // useVoiceRecording hook is mocked elsewhere; here we just confirm
    // the button is labeled for press-and-hold.
    const mic = screen.getByLabelText('Press and hold to dictate a message');
    expect(mic).toBeTruthy();
    fireEvent.click(mic);
    expect(setOpen).not.toHaveBeenCalled();
  });

  it('mic sits to the right of the message input (Claude/ChatGPT convention)', () => {
    // Regression for the 2026-05-25 founder ask: previously the dock's
    // hold-to-talk mic sat to the LEFT of the textarea, off-axis from
    // every popular chat app. The mic should now follow the input in
    // DOM order so visual scan reads left→right as "type … mic".
    render(<ExpandingChatDock />);
    const textarea = screen.getByRole('textbox');
    const mic = screen.getByLabelText('Press and hold to dictate a message');
    expect(textarea).toBeTruthy();
    expect(mic).toBeTruthy();
    // compareDocumentPosition: bit 4 ("FOLLOWING") set on `b` means a
    // precedes b in the document. So textarea.compareDocumentPosition(mic)
    // & 4 → mic follows textarea.
    expect(textarea.compareDocumentPosition(mic) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
