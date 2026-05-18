import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, createEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ChatContextProvider } from '@/lib/chat-context';
import { ChatLauncherProvider } from '@/lib/chat-launcher';
import { ChatSlideOver } from './ChatSlideOver';

// ── Pointer event helpers ────────────────────────────────────────────────────
//
// JSDOM ships a PointerEvent constructor since v16, but `fireEvent.pointer*`
// only forwards the second-arg `EventInit` dict if the underlying event
// class accepts those keys. `clientY` lands on `MouseEventInit`, which the
// PointerEvent constructor inherits — but Testing Library's `fireEvent.
// pointerDown` synthesises a generic `Event`, not a `PointerEvent`, so the
// dict's `clientY` is dropped. We construct a real PointerEvent via
// `createEvent.pointer*` so `clientY` survives end-to-end.
function dispatchPointer(
  el: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: { clientY: number; pointerId?: number },
): void {
  const evt = createEvent[
    type === 'pointerdown' ? 'pointerDown' : type === 'pointermove' ? 'pointerMove' : 'pointerUp'
  ](el, {
    clientY: init.clientY,
    pointerId: init.pointerId ?? 1,
    bubbles: true,
    cancelable: true,
  });
  // Force-set clientY in case the underlying jsdom event class doesn't honour
  // the EventInit.clientY (some jsdom versions reset it to 0).
  Object.defineProperty(evt, 'clientY', { value: init.clientY, configurable: true });
  fireEvent(el, evt);
}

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

// Mock chat-client
vi.mock('@/lib/chat-client', () => ({
  getApiUrl: () => 'http://localhost:54676/api',
  getActiveSession: vi.fn(),
  createSession: vi.fn(),
  postConfirmation: vi.fn(),
}));

// Mock useChatStream to control messages easily
vi.mock('@/hooks/useChatStream', () => ({
  useChatStream: vi.fn(),
}));

// Mock viewport hooks so each test can independently flip the mobile bottom-
// sheet variant on/off and simulate the iOS Safari virtual keyboard.
vi.mock('@/lib/viewport', () => ({
  useIsBelow: vi.fn(),
  useVisualViewport: vi.fn(),
}));

const { getActiveSession, createSession, postConfirmation } = await import('@/lib/chat-client');
const { useChatStream } = await import('@/hooks/useChatStream');
const { useIsBelow, useVisualViewport } = await import('@/lib/viewport');

const mockSend = vi.fn();
const mockClearMessages = vi.fn();
const mockClearConfirmation = vi.fn();
const mockHydrate = vi.fn();

function defaultStreamState(overrides: Partial<ReturnType<typeof useChatStream>> = {}) {
  return {
    messages: [],
    isStreaming: false,
    error: null,
    pendingConfirmation: null,
    send: mockSend,
    clearMessages: mockClearMessages,
    clearConfirmation: mockClearConfirmation,
    hydrate: mockHydrate,
    ...overrides,
  };
}

function renderSlideOver(open = true, onOpenChange = vi.fn()) {
  vi.mocked(useChatStream).mockReturnValue(defaultStreamState());
  vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    id: 'session-1',
    projectId: 'proj-1',
    title: null,
  });

  _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

  return render(
    <MemoryRouter>
      <ChatLauncherProvider>
        <ChatContextProvider>
          <ChatSlideOver open={open} onOpenChange={onOpenChange} mobileInputMode="inside" />
        </ChatContextProvider>
      </ChatLauncherProvider>
    </MemoryRouter>,
  );
}

describe('ChatSlideOver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    // Default: render the desktop variant (md+) so existing assertions
    // against the right-anchored slide-over continue to pass. The mobile
    // variant tests below explicitly flip this to `true`.
    vi.mocked(useIsBelow).mockReturnValue(false);
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
  });

  it('renders when open=true', async () => {
    renderSlideOver(true);
    await waitFor(() => {
      expect(screen.getByLabelText('Chat message input')).toBeInTheDocument();
    });
  });

  it('does not render content when open=false', () => {
    vi.mocked(useChatStream).mockReturnValue(defaultStreamState());
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={false} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText('Chat message input')).not.toBeInTheDocument();
  });

  it('New chat button clears messages and creates a new session', async () => {
    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({ messages: [{ id: 'm1', role: 'user', text: 'hello', toolCalls: [] }] }),
    );
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });
    vi.mocked(createSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-2',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Start new chat')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('Start new chat'));

    await waitFor(() => {
      expect(mockClearMessages).toHaveBeenCalled();
      expect(createSession).toHaveBeenCalledWith('proj-1');
    });
  });

  it('shows yellow cap-exceeded banner on 429 error', async () => {
    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({
        error: { code: 'cap_exceeded', message: 'Monthly chat budget reached.' },
      }),
    );
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Monthly chat budget reached — comes back next month/i),
      ).toBeInTheDocument();
    });
  });

  it('disables input while streaming', async () => {
    vi.mocked(useChatStream).mockReturnValue(defaultStreamState({ isStreaming: true }));
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      const input = screen.getByLabelText('Chat message input');
      expect(input).toBeDisabled();
    });
  });

  it('shows confirmation banner when pendingConfirmation is set', async () => {
    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({
        pendingConfirmation: {
          toolUseId: 'tool-1',
          toolName: 'af_pause_user',
          args: { mode: 'single', userId: 'user-xyz' },
          token: 'tok.abc',
        },
      }),
    );
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('confirmation-banner')).toBeInTheDocument();
    });
    expect(screen.getByText(/pause user user-xyz/i)).toBeInTheDocument();
  });

  it('calls postConfirmation and send on Confirm click', async () => {
    vi.mocked(postConfirmation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    mockSend.mockResolvedValue(undefined);

    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({
        pendingConfirmation: {
          toolUseId: 'tool-1',
          toolName: 'af_pause_user',
          args: { mode: 'single', userId: 'user-xyz' },
          token: 'tok.abc',
        },
      }),
    );
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('confirmation-confirm-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('confirmation-confirm-btn'));

    await waitFor(() => {
      expect(postConfirmation).toHaveBeenCalledWith('session-1', 'tok.abc');
      expect(mockClearConfirmation).toHaveBeenCalled();
      expect(mockSend).toHaveBeenCalledWith(
        'session-1',
        'Yes, please proceed with the action.',
        expect.anything(),
      );
    });
  });

  it('calls clearConfirmation and send Cancel on Dismiss click', async () => {
    mockSend.mockResolvedValue(undefined);

    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({
        pendingConfirmation: {
          toolUseId: 'tool-1',
          toolName: 'af_pause_user',
          args: { mode: 'single', userId: 'user-xyz' },
          token: 'tok.abc',
        },
      }),
    );
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });

    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');

    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('confirmation-cancel-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('confirmation-cancel-btn'));

    await waitFor(() => {
      expect(mockClearConfirmation).toHaveBeenCalled();
      expect(mockSend).toHaveBeenCalledWith('session-1', 'Cancel that action.', expect.anything());
    });
  });
});

// ── Mobile bottom-sheet variant (M4 — chat sheet) ───────────────────────────
//
// At <md the chat surface ships as a bottom sheet instead of a right-anchored
// slide-over. The sheet defaults to half-height, the drag-handle toggles to
// full-height on tap, drag-down past the threshold dismisses the sheet, the
// backdrop tap also dismisses (Radix Dialog's `onPointerDownOutside`), and
// the composer tracks the iOS Safari visual viewport so the OS keyboard
// never occludes it.

describe('ChatSlideOver — mobile bottom sheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    // Render the mobile variant.
    vi.mocked(useIsBelow).mockReturnValue(true);
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
    vi.mocked(useChatStream).mockReturnValue(defaultStreamState());
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  it('renders the drag-handle and starts in half-height snap state', async () => {
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const handle = await screen.findByTestId('chat-sheet-drag-handle');
    expect(handle).toBeInTheDocument();
    expect(handle).toHaveAttribute('aria-expanded', 'false');
    // The sheet wrapper inherits the half-height snap point — verified via
    // the `data-snap` marker the component writes to its SheetContent.
    const sheet = document.getElementById('chat-slide-over');
    expect(sheet).not.toBeNull();
    expect(sheet?.getAttribute('data-snap')).toBe('half');
  });

  it('drag-handle tap expands the sheet to full-height', async () => {
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const handle = await screen.findByTestId('chat-sheet-drag-handle');
    // Synthesise a pointer-down → pointer-up at the same y so the delta is
    // 0 (below the drag threshold) — the handler treats this as a tap and
    // toggles snap state.
    dispatchPointer(handle, 'pointerdown', { clientY: 100 });
    dispatchPointer(handle, 'pointerup', { clientY: 100 });
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    const sheet = document.getElementById('chat-slide-over');
    expect(sheet?.getAttribute('data-snap')).toBe('full');
  });

  it('composer dodges the keyboard when visualViewport.height shrinks', async () => {
    // Simulate iOS Safari opening the virtual keyboard: window.innerHeight
    // stays at 812 but visualViewport.height collapses to 412 → 400px of
    // OS-keyboard occlusion. The composer must translate up by that much
    // so it stays above the keyboard.
    Object.defineProperty(window, 'innerHeight', {
      value: 812,
      writable: true,
      configurable: true,
    });
    vi.mocked(useVisualViewport).mockReturnValue({ height: 412, offsetTop: 0 });
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const composer = await screen.findByTestId('chat-composer');
    expect(composer).toBeInTheDocument();
    expect(composer.getAttribute('style') ?? '').toMatch(/translateY\(-400px\)/);
    expect(composer.getAttribute('data-keyboard-inset')).toBe('400');
  });

  it('composer is in its natural position when the keyboard is closed', async () => {
    Object.defineProperty(window, 'innerHeight', {
      value: 812,
      writable: true,
      configurable: true,
    });
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const composer = await screen.findByTestId('chat-composer');
    // No translate is applied — the composer sits at its natural footer
    // position inside the sheet body.
    expect(composer.getAttribute('style') ?? '').not.toMatch(/translateY/);
    expect(composer.hasAttribute('data-keyboard-inset')).toBe(false);
  });

  it('Send button is always visible at the WCAG 44px touch floor', async () => {
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={vi.fn()} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const sendBtn = await screen.findByRole('button', { name: /send message/i });
    expect(sendBtn).toBeInTheDocument();
    // Class chain carries the `h-11` (44px) touch target.
    expect(sendBtn.className).toMatch(/h-11/);
  });

  it('backdrop click dismisses the sheet on mobile (does not preventDefault)', async () => {
    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={onOpenChange} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    await screen.findByTestId('chat-sheet-drag-handle');
    // Radix's Dialog Root listens for ESC and bubbles onOpenChange(false).
    // Use ESC as a stand-in for "outside dismiss" — JSDOM-friendly and
    // exercises the same code path (no `e.preventDefault()` on the
    // interaction-outside handler at <md so Radix fires close).
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('drag-down past threshold dismisses the sheet (half → closed)', async () => {
    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={onOpenChange} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const handle = await screen.findByTestId('chat-sheet-drag-handle');
    dispatchPointer(handle, 'pointerdown', { clientY: 100 });
    dispatchPointer(handle, 'pointermove', { clientY: 100 + 80 });
    dispatchPointer(handle, 'pointerup', { clientY: 100 + 80 });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('drag-up past threshold expands half → full (does not dismiss)', async () => {
    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver open={true} onOpenChange={onOpenChange} mobileInputMode="inside" />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
    const handle = await screen.findByTestId('chat-sheet-drag-handle');
    dispatchPointer(handle, 'pointerdown', { clientY: 200 });
    dispatchPointer(handle, 'pointermove', { clientY: 200 - 80 });
    dispatchPointer(handle, 'pointerup', { clientY: 200 - 80 });
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

// ── Mobile dock-anchored variant (new chat-dock pattern) ────────────────────
//
// `mobileInputMode='dock-anchored'` hides the in-sheet composer at <md so
// the persistent `<MobileChatDock>` (outside the sheet tree) is the active
// input. The sheet renders message history only. Snap points shrink to
// [0.6, 0.95] so the dock peek is always visible underneath the sheet.

describe('ChatSlideOver — mobile dock-anchored', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    vi.mocked(useIsBelow).mockReturnValue(true);
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
    vi.mocked(useChatStream).mockReturnValue(defaultStreamState());
    vi.mocked(getActiveSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      projectId: 'proj-1',
      title: null,
    });
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  function renderDockAnchored(onOpenChange = vi.fn()) {
    return render(
      <MemoryRouter>
        <ChatLauncherProvider>
          <ChatContextProvider>
            <ChatSlideOver
              open={true}
              onOpenChange={onOpenChange}
              mobileInputMode="dock-anchored"
            />
          </ChatContextProvider>
        </ChatLauncherProvider>
      </MemoryRouter>,
    );
  }

  it('does NOT render the in-sheet composer (the dock owns input)', async () => {
    renderDockAnchored();
    // The drag handle is still rendered (the sheet is still draggable),
    // so wait on it to be sure the sheet has mounted before asserting
    // the absence of the composer.
    await screen.findByTestId('chat-sheet-drag-handle');
    expect(screen.queryByTestId('chat-composer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Chat message input')).not.toBeInTheDocument();
  });

  it('still renders the conversation history surface', async () => {
    vi.mocked(useChatStream).mockReturnValue(
      defaultStreamState({
        messages: [{ id: 'm1', role: 'user', text: 'hello dock', toolCalls: [] }],
      }),
    );
    renderDockAnchored();
    expect(await screen.findByText('hello dock')).toBeInTheDocument();
  });

  it('uses the smaller 0.6 / 0.95 snap points so the dock peek stays visible', async () => {
    renderDockAnchored();
    await screen.findByTestId('chat-sheet-drag-handle');
    const sheet = document.getElementById('chat-slide-over');
    // Half-height snap maps to 60dvh in dock-anchored mode (vs 50dvh in
    // `inside` mode). The Sheet primitive writes `height: 60dvh` inline.
    expect(sheet?.getAttribute('style') ?? '').toMatch(/60dvh/);
  });

  it('expanding flips the snap from 0.6 to 0.95 (still leaves dock peek)', async () => {
    renderDockAnchored();
    const handle = await screen.findByTestId('chat-sheet-drag-handle');
    // Tap to expand.
    dispatchPointer(handle, 'pointerdown', { clientY: 100 });
    dispatchPointer(handle, 'pointerup', { clientY: 100 });
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    const sheet = document.getElementById('chat-slide-over');
    expect(sheet?.getAttribute('style') ?? '').toMatch(/95dvh/);
  });
});
