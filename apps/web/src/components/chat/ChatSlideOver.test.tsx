import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ChatContextProvider } from '@/lib/chat-context';
import { ChatSlideOver } from './ChatSlideOver';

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

const { getActiveSession, createSession, postConfirmation } = await import('@/lib/chat-client');
const { useChatStream } = await import('@/hooks/useChatStream');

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
      <ChatContextProvider>
        <ChatSlideOver open={open} onOpenChange={onOpenChange} />
      </ChatContextProvider>
    </MemoryRouter>,
  );
}

describe('ChatSlideOver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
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
        <ChatContextProvider>
          <ChatSlideOver open={false} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
        <ChatContextProvider>
          <ChatSlideOver open={true} onOpenChange={vi.fn()} />
        </ChatContextProvider>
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
