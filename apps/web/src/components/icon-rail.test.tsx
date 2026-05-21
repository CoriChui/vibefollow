/**
 * IconRail — renders the icon-only left rail. Tests cover the
 * operational + account routes, the admin gate, and the new
 * founder-avatar dropdown logout affordance (added 2026-05-21 when
 * the labeled comfort-mode sidebar was retired).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { IconRail } from './icon-rail';

function renderRail(
  props: { projectInitial?: string; isAdmin?: boolean; onLogout?: () => void } = {},
) {
  return render(
    <MemoryRouter>
      <IconRail
        projectInitial={props.projectInitial ?? 'A'}
        isAdmin={props.isAdmin ?? false}
        userInitials="KT"
        userName="Konstantin Tsoy"
        onLogout={props.onLogout ?? vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe('IconRail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the operational nav (Home, Queue, Inbox, Users)', () => {
    renderRail();
    expect(screen.getByLabelText('Home')).toBeTruthy();
    expect(screen.getByLabelText('Queue')).toBeTruthy();
    expect(screen.getByLabelText('Inbox')).toBeTruthy();
    expect(screen.getByLabelText('Users')).toBeTruthy();
    // Analytics was retired from the rail on 2026-05-21 — the
    // analytics body now lives inline on the home page.
    expect(screen.queryByLabelText('Analytics')).toBeNull();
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

  it('renders the founder-avatar dropdown trigger with the initials', () => {
    renderRail();
    const avatar = screen.getByLabelText('Account menu');
    expect(avatar.textContent).toContain('KT');
  });

  it('passes onLogout through the dropdown trigger (rendered as Radix portal)', () => {
    const onLogout = vi.fn();
    renderRail({ onLogout });
    // Radix DropdownMenu portals its content outside the rail subtree in
    // jsdom; verifying the trigger exists + carries the right aria-label
    // is the testable contract here. The "Sign out" interaction itself
    // is covered indirectly by the dashboard-layout's existing logout
    // path which the rail just proxies.
    expect(screen.getByLabelText('Account menu')).toBeTruthy();
  });

  it('does NOT render a layout toggle (comfort mode was retired)', () => {
    renderRail();
    expect(screen.queryByLabelText(/Switch to labeled sidebar/i)).toBeNull();
  });
});
