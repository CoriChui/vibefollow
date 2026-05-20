/**
 * IconRail — renders the icon-only chat-first rail. Tests cover the
 * core surface (every nav link present + tooltipped), the admin gate,
 * and the comfort-mode toggle.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { IconRail } from './icon-rail';

const setChatFirstUiMode = vi.fn();

vi.mock('../lib/auth-context', () => ({
  useAuth: () => ({ setChatFirstUiMode }),
}));

function renderRail(props: { projectInitial?: string; isAdmin?: boolean } = {}) {
  return render(
    <MemoryRouter>
      <IconRail projectInitial={props.projectInitial ?? 'A'} isAdmin={props.isAdmin ?? false} />
    </MemoryRouter>,
  );
}

describe('IconRail', () => {
  beforeEach(() => {
    setChatFirstUiMode.mockReset();
    setChatFirstUiMode.mockResolvedValue(false);
  });

  it('renders the operational nav (Dashboard, Queue, Inbox, Users, Analytics)', () => {
    renderRail();
    expect(screen.getByLabelText('Dashboard')).toBeTruthy();
    expect(screen.getByLabelText('Queue')).toBeTruthy();
    expect(screen.getByLabelText('Inbox')).toBeTruthy();
    expect(screen.getByLabelText('Users')).toBeTruthy();
    expect(screen.getByLabelText('Analytics')).toBeTruthy();
  });

  it('renders the account zone (Billing, Settings, Documentation)', () => {
    renderRail();
    expect(screen.getByLabelText('Billing')).toBeTruthy();
    expect(screen.getByLabelText('Settings')).toBeTruthy();
    expect(screen.getByLabelText('Documentation')).toBeTruthy();
  });

  it('shows Documentation as an external link with target=_blank', () => {
    renderRail();
    const docs = screen.getByLabelText('Documentation') as HTMLAnchorElement;
    expect(docs.tagName).toBe('A');
    expect(docs.target).toBe('_blank');
    expect(docs.href).toBe('https://docs.vibefollow.com/');
  });

  it('renders the project switcher with the project initial', () => {
    renderRail({ projectInitial: 'Z' });
    const switcher = screen.getByLabelText('Switch project');
    expect(switcher.textContent).toContain('Z');
  });

  it('hides Admin · COGS when isAdmin=false', () => {
    renderRail({ isAdmin: false });
    expect(screen.queryByLabelText('Admin · COGS')).toBeNull();
  });

  it('shows Admin · COGS when isAdmin=true', () => {
    renderRail({ isAdmin: true });
    expect(screen.getByLabelText('Admin · COGS')).toBeTruthy();
  });

  it('clicking the ← toggle calls setChatFirstUiMode(false)', async () => {
    renderRail();
    const toggle = screen.getByLabelText('Switch to labeled sidebar');
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(setChatFirstUiMode).toHaveBeenCalledWith(false);
    });
  });

  it('swallows errors from setChatFirstUiMode rather than crashing the UI', async () => {
    setChatFirstUiMode.mockRejectedValueOnce(new Error('boom'));
    renderRail();
    const toggle = screen.getByLabelText('Switch to labeled sidebar');
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(setChatFirstUiMode).toHaveBeenCalled();
    });
    // No re-throw, rail still on screen.
    expect(screen.getByLabelText('Primary navigation')).toBeTruthy();
  });
});
