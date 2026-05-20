import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { CommandPalette } from './command-palette';

const navigate = vi.fn();
const submit = vi.fn();
const openChat = vi.fn();

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => navigate,
  };
});

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ submit, openChat }),
}));

function openPalette() {
  // Cmd+K (Mac) — emulate platform detection via Object.defineProperty
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value: 'MacIntel',
  });
  fireEvent.keyDown(document, { key: 'k', metaKey: true });
}

describe('CommandPalette', () => {
  beforeEach(() => {
    navigate.mockReset();
    submit.mockReset();
    openChat.mockReset();
  });

  it('opens on Cmd+K and renders the page list', async () => {
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );

    act(() => {
      openPalette();
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Command palette input')).toBeTruthy();
      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Queue')).toBeTruthy();
    });
  });

  it('filters pages by query', async () => {
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );
    act(() => {
      openPalette();
    });

    const input = await screen.findByLabelText('Command palette input');
    fireEvent.change(input, { target: { value: 'analy' } });

    await waitFor(() => {
      expect(screen.getByText('Analytics')).toBeTruthy();
      expect(screen.queryByText('Billing')).toBeNull();
    });
  });

  it('selecting a page calls navigate with the route', async () => {
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );
    act(() => {
      openPalette();
    });

    const input = await screen.findByLabelText('Command palette input');
    fireEvent.change(input, { target: { value: 'queue' } });

    const queueRow = await screen.findByText('Queue');
    fireEvent.click(queueRow);

    expect(navigate).toHaveBeenCalledWith('/projects/queue');
  });

  it('opens external Documentation in a new tab', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );
    act(() => {
      openPalette();
    });

    const input = await screen.findByLabelText('Command palette input');
    fireEvent.change(input, { target: { value: 'docs' } });

    const docsRow = await screen.findByText('Documentation');
    fireEvent.click(docsRow);

    expect(openSpy).toHaveBeenCalledWith('https://docs.vibefollow.com', '_blank', 'noopener');
    openSpy.mockRestore();
  });

  it('falls back to "Ask AI" when no matches and input length >= 4', async () => {
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );
    act(() => {
      openPalette();
    });

    const input = await screen.findByLabelText('Command palette input');
    fireEvent.change(input, { target: { value: 'zxqzxq' } });

    const ask = await screen.findByText(/Ask: “zxqzxq”/);
    expect(ask).toBeTruthy();
    fireEvent.click(ask);

    expect(submit).toHaveBeenCalledWith('zxqzxq');
    expect(openChat).toHaveBeenCalled();
  });

  it('arrow keys cycle the highlight; enter selects', async () => {
    render(
      <MemoryRouter>
        <CommandPalette />
      </MemoryRouter>,
    );
    act(() => {
      openPalette();
    });

    await screen.findByLabelText('Command palette input');

    // First page (Dashboard) highlighted by default. Arrow down → Queue.
    act(() => {
      fireEvent.keyDown(document, { key: 'ArrowDown' });
    });
    act(() => {
      fireEvent.keyDown(document, { key: 'Enter' });
    });
    expect(navigate).toHaveBeenCalledWith('/projects/queue');
  });
});
